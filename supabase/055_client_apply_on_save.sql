-- 055 (3 Dec 2026, Ravi: "When a client fills his details and itinerary it must go directly to board"; decided: every save, not
-- only Send; dates and functions the family adds still wait for the studio, because they change crew and gear). Run after 054
-- (needs 017 / 036's client_apply).
-- Before: the family's venue, address, map, start time (→ report time) and notes reached the board only when they pressed Send.
-- Now also:
--   • client_apply_now(token): the family's page calls it when they close a function card (Done) or tap Save, right after saving.
--   • client_apply_pending(): the Worker's 5-minute cron applies any form the FAMILY saved (not the studio) at least 3 minutes ago
--     and not applied since, so a family that just closes the page is covered too. Waiting 3 minutes keeps half-typed venues
--     ("Taj Ma…") off the board and out of the crew's change notices while they are still typing.
-- What is applied is exactly what Send applies (client_apply: venue, address, map, notes, report time; never date, slot, crew, gear).

alter table public.client_itinerary add column if not exists applied_at timestamptz;

create or replace function public.client_apply_now(p_token uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare l public.client_links; n int;
begin
  select * into l from public.client_links where token = p_token and active;
  if not found then return jsonb_build_object('error', 'This page is not active.'); end if;
  -- only the family's own saves go to the board by themselves (the studio's edits of the form never did)
  if not (public.my_email() <> '' and public.my_email() = any(l.emails)) then return jsonb_build_object('ok', true, 'applied', 0); end if;
  n := public.client_apply(l.wedding_key);
  update public.client_itinerary set applied_at = now() where wedding_key = l.wedding_key;
  return jsonb_build_object('ok', true, 'applied', n);
end $$;
revoke all on function public.client_apply_now(uuid) from public, anon;
grant execute on function public.client_apply_now(uuid) to authenticated;

create or replace function public.client_apply_pending() returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; k int := 0;
begin
  for r in select i.wedding_key from public.client_itinerary i join public.client_links l on l.wedding_key = i.wedding_key and l.active
           where i.updated_by is not null and i.updated_by = any(l.emails)
             and i.updated_at < now() - interval '3 minutes' and i.updated_at > now() - interval '30 days'
             and (i.applied_at is null or i.applied_at < i.updated_at)
           order by i.updated_at limit 50 loop
    n := n + public.client_apply(r.wedding_key); k := k + 1;
    update public.client_itinerary set applied_at = now() where wedding_key = r.wedding_key;
  end loop;
  return jsonb_build_object('forms', k, 'shoots', n);
end $$;
revoke all on function public.client_apply_pending() from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant execute on function public.client_apply_pending() to service_role; end if; end $$;
