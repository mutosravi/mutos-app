-- Test for supabase/070_coadmin_private_rates.sql (after all files to 069; it puts rates on a record first, then loads 070 itself).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('c@x.com','manager',null,'Co',now()),
  ('s@x.com','supervisor',null,'Sup',now()),('r@x.com','crew','ravi','Ravi',now()),('a@x.com','crew','aman','Aman',now()) on conflict do nothing;
insert into docs (collection, id, data) values
  ('shooters', 'k-s1', '{"name":"Ravi","role":"Cine","rateShort":2000,"rateFull":3500,"rateShortKit":3000}'),
  ('assistants', 'k-a1', '{"name":"Aman","rateShort":800,"rateFull":null}'),
  ('shooters', 'k-s2', '{"name":"Vikas","rateShort":null}') on conflict do nothing;
insert into crew_feed (person_key, name, data) values ('ravi', 'Ravi', '{"name":"Ravi","shoots":[],"bill":{"seasons":[]}}') on conflict do nothing;
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/070_coadmin_private_rates.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;

select pg_temp.check((select data from docs where collection = 'rates' and id = 'k-s1') = '{"rateShort":2000,"rateFull":3500,"rateShortKit":3000}', 'Ravi''s rates moved to the rates collection');
select pg_temp.check((select data from docs where collection = 'rates' and id = 'k-a1') = '{"rateShort":800}', 'empty rates are left out');
select pg_temp.check(not exists (select 1 from docs where collection = 'rates' and id = 'k-s2'), 'nobody without a rate gets a rates row');
select pg_temp.check(not exists (select 1 from docs where collection in ('shooters', 'assistants') and data ?| array['rateShort', 'rateFull', 'rateShortKit']), 'the people records no longer hold rates');
select pg_temp.check((select data ->> 'role' from docs where collection = 'shooters' and id = 'k-s1') = 'Cine', 'everything else on the record stays');
select pg_temp.check(not exists (select 1 from crew_feed where data ? 'bill'), 'bills left the crew pages');

set role authenticated;
-- the admin makes a manager co-admin
set request.jwt.claims = '{"email":"o@x.com"}';
update members set role = 'coadmin' where email = 'c@x.com';
select pg_temp.check((select role from members where email = 'c@x.com') = 'coadmin', 'the admin makes a manager co-admin');
select pg_temp.check((select count(*) from docs where collection = 'rates') = 2, 'the admin sees the rates');
update docs set data = data || '{"rateShort":2500}' where collection = 'shooters' and id = 'k-s1';
select pg_temp.check(not (select data ? 'rateShort' from docs where id = 'k-s1' and collection = 'shooters'), 'a rate saved on a person record is dropped');

-- the co-admin: everything the admin can, except logins
set request.jwt.claims = '{"email":"c@x.com"}';
select pg_temp.check(my_role() = 'owner' and is_owner() and is_staff() and not is_true_owner(), 'the co-admin counts as admin, but is not the real admin');
select pg_temp.check((select count(*) from docs where collection = 'rates') = 2, 'the co-admin sees the rates');
insert into docs (collection, id, data) values ('rates', 'k-s2', '{"rateShort":1500}');
select pg_temp.check((select (data ->> 'rateShort')::int from docs where collection = 'rates' and id = 'k-s2') = 1500, 'and sets them');
insert into docs (collection, id, data) values ('seasons', 'S1-2026', '{"closedOn":"","paid":{}}') on conflict (collection, id) do nothing;
select pg_temp.check((select count(*) from docs where collection = 'seasons') >= 1, 'and the payouts');
select pg_temp.check((select count(*) from members) >= 6, 'he sees the logins list');
select pg_temp.check(pg_temp.refused($$insert into members (email, role) values ('new@x.com', 'manager')$$), 'but cannot add a login');
select pg_temp.check(pg_temp.refused($$insert into members (email, role) values ('new2@x.com', 'crew')$$) , 'not even a team login');
update members set role = 'coadmin' where email = 'm@x.com';
select pg_temp.check((select role from members where email = 'm@x.com') = 'manager', 'cannot make another manager co-admin');
delete from members where email = 's@x.com';
select pg_temp.check(exists (select 1 from members where email = 's@x.com'), 'cannot remove a login');
update members set role = 'manager' where email = 'c@x.com';
reset role;
select pg_temp.check((select role from members where email = 'c@x.com') = 'coadmin', 'cannot change his own login either');
select pg_temp.check(role_word('c@x.com') = 'co-admin', 'named co-admin in the card history');

set role authenticated;
set request.jwt.claims = '{"email":"c@x.com"}';
insert into crew_bills (person_key, data) values ('ravi', '{"seasons":[{"id":"S1-2026","total":9000}]}') on conflict (person_key) do update set data = excluded.data;
select pg_temp.check((select count(*) from crew_bills) = 1, 'the co-admin writes the team''s bills');
select pg_temp.check((bill_request_decide(gen_random_uuid(), true)) ->> 'error' = 'Request not found.', 'and may answer bill requests');

-- a manager: no rates, no payouts, no bills
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((select count(*) from docs where collection in ('rates', 'seasons')) = 0, 'a manager sees no rates and no payouts');
select pg_temp.check((select count(*) from docs where collection = 'shooters') = 2, 'but still the crew list');
select pg_temp.check(pg_temp.refused($$insert into docs (collection, id, data) values ('rates', 'k-x', '{"rateShort":1}')$$), 'and cannot write rates');
select pg_temp.check((select count(*) from crew_bills) = 0, 'sees no bills');
select pg_temp.check(pg_temp.refused($$insert into crew_bills (person_key, data) values ('aman', '{}')$$), 'cannot write bills');
select pg_temp.check((bill_request_decide(gen_random_uuid(), true)) ->> 'error' like 'Only the admin%', 'cannot answer bill requests');
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((select count(*) from docs where collection = 'rates') + (select count(*) from crew_bills) = 0, 'the supervisor sees no money either');

-- the team member: only his own bill
set request.jwt.claims = '{"email":"r@x.com"}';
select pg_temp.check((select (data #>> '{seasons,0,total}')::int from crew_bills) = 9000, 'a team member reads his own bill');
select pg_temp.check(pg_temp.refused($$insert into crew_bills (person_key, data) values ('ravi', '{}') on conflict (person_key) do update set data = excluded.data$$), 'and cannot change it');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((select count(*) from crew_bills) = 0, 'another team member sees none');
reset role;
