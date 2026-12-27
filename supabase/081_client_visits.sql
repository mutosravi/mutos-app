-- 081 (27 Dec 2026, Ravi: "Can i see login history of clients?" → when each client opens their page). Run after 005 (any later
-- file is fine); safe to run again.
--   · client_visits: one row each time a client's registered Gmail opens their page (client.html), at most one per Gmail per
--     booking every 30 minutes, so refreshing or coming back from the background is not counted again. The studio's own
--     preview never counts. Read: admin / co-admin / managers (is_staff); nobody writes it except client_visit().
--   · client_visit(token, device): called by client.html once the page has loaded. device = a short label like "iPhone · app".

create table if not exists public.client_visits (
  id          bigserial primary key,
  wedding_key text not null check (length(wedding_key) between 1 and 200),
  email       text not null,
  device      text check (length(device) <= 60),
  at          timestamptz not null default now()
);
create index if not exists client_visits_w on public.client_visits (wedding_key, at desc);
create index if not exists client_visits_e on public.client_visits (wedding_key, email, at desc);
alter table public.client_visits enable row level security;
drop policy if exists cvis_read on public.client_visits;
create policy cvis_read on public.client_visits for select to authenticated using (public.is_staff());
revoke all on public.client_visits from anon, authenticated;
grant select on public.client_visits to authenticated;

create or replace function public.client_visit(p_token uuid, p_device text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare l public.client_links; me text := public.my_email(); last timestamptz;
begin
  select * into l from public.client_links where token = p_token and active;
  if l.wedding_key is null then return jsonb_build_object('ok', false); end if;
  if me = '' or not (me = any(l.emails)) then return jsonb_build_object('ok', false); end if;   -- the studio's preview is not a visit
  select max(at) into last from public.client_visits where wedding_key = l.wedding_key and email = me;
  if last is not null and last > now() - interval '30 minutes' then return jsonb_build_object('ok', true, 'counted', false); end if;
  insert into public.client_visits (wedding_key, email, device)
    values (l.wedding_key, me, nullif(left(regexp_replace(trim(coalesce(p_device, '')), '[^A-Za-z0-9 ·./()+-]', '', 'g'), 60), ''));
  return jsonb_build_object('ok', true, 'counted', true);
end $$;
revoke all on function public.client_visit(uuid, text) from public, anon;
grant execute on function public.client_visit(uuid, text) to authenticated;

-- a renamed client keeps its visits (031's client_rename moves the other tables; this follows it)
create or replace function public.client_visits_follow() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.wedding_key is distinct from old.wedding_key then
    update public.client_visits set wedding_key = new.wedding_key where wedding_key = old.wedding_key;
  end if;
  return new;
end $$;
drop trigger if exists client_visits_follow on public.client_links;
create trigger client_visits_follow after update of wedding_key on public.client_links for each row execute function public.client_visits_follow();
