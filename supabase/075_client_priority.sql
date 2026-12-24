-- 075 · Client priority on the Work desk (24 Dec 2026, Ravi: "Client's delivery tab list must be rearrangeable by team to create a
-- priority list of tasks"; decided: the team drags whole clients; editors see their jobs in this order).
-- Run after 074. Safe to run again.

create table if not exists public.client_priority (
  wedding_key text primary key,
  rank        int not null,
  updated_by  text,
  updated_at  timestamptz not null default now()
);
alter table public.client_priority enable row level security;
revoke all on public.client_priority from anon, authenticated;
grant select on public.client_priority to authenticated;

-- the desk and anyone on People (editors sort their jobs by it); it holds only client keys and their place
drop policy if exists cpri_read on public.client_priority;
create policy cpri_read on public.client_priority for select to authenticated
  using (public.is_desk() or exists (select 1 from public.people p where lower(p.email) = lower(public.my_email()) and p.active));

-- the page sends the whole order of past clients, top first; each key takes its place (1, 2, 3…)
create or replace function public.client_priority_set(p_keys text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare i int;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager can change the priority.'); end if;
  if p_keys is null or array_length(p_keys, 1) is null then return jsonb_build_object('error', 'No clients to order.'); end if;
  if array_length(p_keys, 1) > 2000 then return jsonb_build_object('error', 'Too many clients at once.'); end if;
  if (select count(distinct k) from unnest(p_keys) k) <> array_length(p_keys, 1) then return jsonb_build_object('error', 'A client is listed twice.'); end if;
  for i in 1 .. array_length(p_keys, 1) loop
    insert into public.client_priority (wedding_key, rank, updated_by, updated_at) values (p_keys[i], i, public.my_email(), now())
      on conflict (wedding_key) do update set rank = excluded.rank, updated_by = excluded.updated_by, updated_at = now()
      where client_priority.rank is distinct from excluded.rank;
  end loop;
  return jsonb_build_object('ok', true, 'n', array_length(p_keys, 1));
end $$;
revoke all on function public.client_priority_set(text[]) from public, anon;
grant execute on function public.client_priority_set(text[]) to authenticated;

-- a renamed client keeps its place (031's client_rename moves wedding_key in its own list of tables; this follows it)
create or replace function public.client_priority_follow() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.wedding_key is distinct from old.wedding_key and not exists (select 1 from public.client_priority where wedding_key = new.wedding_key) then
    update public.client_priority set wedding_key = new.wedding_key where wedding_key = old.wedding_key;
  end if;
  return new;
end $$;
drop trigger if exists client_priority_follow on public.client_links;
create trigger client_priority_follow after update of wedding_key on public.client_links for each row execute function public.client_priority_follow();

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') and not exists (
    select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'client_priority') then
    alter publication supabase_realtime add table public.client_priority;
  end if;
end $$;
