-- 070 · Co-admin, and shooters' money only for the admin and the co-admin (23 Dec 2026, Ravi: "I don't want managers to see
-- shooters price and bill and also want to give that access to one of the managers … He still should not have access to give
-- logins to manager or admin"; decided: the co-admin can do everything the admin can, except logins).
-- Run after 069. Safe to run again.
--
-- Co-admin = members.role 'coadmin'. my_role() reports him as 'owner', so every rule and function that lets the admin do
-- something lets him do it too. Logins (the members table) look at the real role: only the real admin adds, changes or
-- removes a login, and only the admin makes someone co-admin.
--
-- Shooter rates (rateShort, rateFull, rateShortKit, rateFullKit) leave the shooters / assistants records and live in docs
-- collection 'rates' (one row per person record), readable only by the admin and the co-admin, like 'seasons' (payouts).
-- The app (shim.js) puts them back on the records for those two. Each person's bill moves from crew_feed (which managers and
-- supervisors can read) into crew_bills (the admin, the co-admin, and the person himself). Bill requests: admin + co-admin.

alter table public.members drop constraint if exists members_role_check;
alter table public.members add constraint members_role_check
  check (role in ('owner', 'coadmin', 'manager', 'crew', 'gear', 'staff', 'accountant', 'kiosk', 'supervisor'));

create or replace function public.my_real_role() returns text
  language sql stable security definer set search_path = public as $$
  select role from public.members where email = public.my_email() $$;

create or replace function public.my_role() returns text
  language sql stable security definer set search_path = public as $$
  select case role when 'coadmin' then 'owner' else role end from public.members where email = public.my_email() $$;

create or replace function public.is_true_owner() returns boolean
  language sql stable as $$ select coalesce(public.my_real_role() = 'owner', false) $$;

-- logins: only the real admin manages them (never another admin row)
drop policy if exists members_insert on public.members;
create policy members_insert on public.members for insert to authenticated
  with check (public.is_true_owner() and role <> 'owner');
drop policy if exists members_update on public.members;
create policy members_update on public.members for update to authenticated
  using (public.is_true_owner() and role <> 'owner') with check (public.is_true_owner() and role <> 'owner');
drop policy if exists members_delete on public.members;
create policy members_delete on public.members for delete to authenticated
  using (public.is_true_owner() and role <> 'owner');

-- the co-admin counts as studio desk for cards, and is named "co-admin" in the card history
create or replace function public.person_is_desk(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.people pp join public.members m on m.email = pp.email where pp.id = p and m.role in ('owner', 'coadmin', 'manager', 'supervisor')) $$;
create or replace function public.role_word(e text) returns text language sql stable security definer set search_path = public as $$
  select case (select role from public.members where email = e) when 'owner' then 'admin' when 'coadmin' then 'co-admin' when 'manager' then 'manager' when 'supervisor' then 'supervisor' else null end $$;

-- board data: payouts ('seasons') and rates ('rates') only for the admin and the co-admin
drop policy if exists docs_select on public.docs;
create policy docs_select on public.docs for select to authenticated
  using (public.is_staff() and (collection not in ('seasons', 'rates') or public.is_owner()));
drop policy if exists docs_insert on public.docs;
create policy docs_insert on public.docs for insert to authenticated
  with check (public.is_staff() and (collection not in ('seasons', 'rates') or public.is_owner()));
drop policy if exists docs_update on public.docs;
create policy docs_update on public.docs for update to authenticated
  using (public.is_staff() and (collection not in ('seasons', 'rates') or public.is_owner()))
  with check (public.is_staff() and (collection not in ('seasons', 'rates') or public.is_owner()));
drop policy if exists docs_delete on public.docs;
create policy docs_delete on public.docs for delete to authenticated
  using (public.is_staff() and (collection not in ('seasons', 'rates') or public.is_owner()));

-- the supervisor read every collection (012): payouts and rates no longer
drop policy if exists docs_sup_select on public.docs;
do $$ begin
  if exists (select 1 from pg_proc where proname = 'is_supervisor') then
    execute $p$create policy docs_sup_select on public.docs for select to authenticated using (public.is_supervisor() and collection not in ('seasons', 'rates'))$p$;
  end if;
end $$;

-- move the rates out of the people records (once), and keep them out whoever saves a record
insert into public.docs (collection, id, data)
select 'rates', d.id, r.v
  from public.docs d
  cross join lateral (select jsonb_strip_nulls(jsonb_build_object('rateShort', d.data -> 'rateShort', 'rateFull', d.data -> 'rateFull',
                                                                  'rateShortKit', d.data -> 'rateShortKit', 'rateFullKit', d.data -> 'rateFullKit')) as v) r
 where d.collection in ('shooters', 'assistants') and r.v <> '{}'::jsonb
   and (jsonb_typeof(d.data -> 'rateShort') = 'number' or jsonb_typeof(d.data -> 'rateFull') = 'number'
        or jsonb_typeof(d.data -> 'rateShortKit') = 'number' or jsonb_typeof(d.data -> 'rateFullKit') = 'number')
on conflict (collection, id) do nothing;

create or replace function public.docs_no_rates() returns trigger language plpgsql as $$
begin
  if new.collection in ('shooters', 'assistants') then
    new.data := new.data - 'rateShort' - 'rateFull' - 'rateShortKit' - 'rateFullKit';
  end if;
  return new;
end $$;
drop trigger if exists docs_no_rates on public.docs;
create trigger docs_no_rates before insert or update on public.docs for each row execute function public.docs_no_rates();
update public.docs set data = data
 where collection in ('shooters', 'assistants') and data ?| array['rateShort', 'rateFull', 'rateShortKit', 'rateFullKit'];

-- each person's bill: the admin, the co-admin, and the person himself
create table if not exists public.crew_bills (
  person_key text primary key,
  data       jsonb not null,
  updated_at timestamptz not null default now()
);
drop trigger if exists crew_bills_touch on public.crew_bills;
create trigger crew_bills_touch before update on public.crew_bills for each row execute function public.touch_updated_at();
alter table public.crew_bills enable row level security;
revoke all on public.crew_bills from anon;
grant select, insert, update, delete on public.crew_bills to authenticated;
drop policy if exists crew_bills_select on public.crew_bills;
create policy crew_bills_select on public.crew_bills for select to authenticated
  using (public.is_owner() or (public.my_role() = 'crew' and person_key = public.my_person_key()));
drop policy if exists crew_bills_write on public.crew_bills;
create policy crew_bills_write on public.crew_bills for all to authenticated
  using (public.is_owner()) with check (public.is_owner());
update public.crew_feed set data = data - 'bill' where data ? 'bill';

-- bill requests: the admin and the co-admin (managers no longer)
do $$ begin
  if to_regclass('public.bill_requests') is not null then
    execute 'drop policy if exists bill_requests_select on public.bill_requests';
    execute $p$create policy bill_requests_select on public.bill_requests for select to authenticated
      using (public.is_owner() or (public.my_role() = 'crew' and person_key = public.my_person_key()))$p$;
  end if;
end $$;
