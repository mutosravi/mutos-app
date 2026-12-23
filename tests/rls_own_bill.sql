-- Test for supabase/071_own_bill.sql (after all files to 068; loads 069, 070 and 071 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/071_own_bill.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('mm@x.com','manager','manu','Manu',now()),('m2@x.com','manager',null,'Other',now()),
  ('r@x.com','crew','ravi','Ravi',now()) on conflict do nothing;
insert into docs (collection, id, data) values
  ('shooters', 'o-m1', '{"name":"Manu","email":"mm@x.com"}'), ('shooters', 'o-m2', '{"name":"Manu Drone","email":"mm@x.com"}'), ('shooters', 'o-r1', '{"name":"Ravi"}'),
  ('events', 'o-past', '{"name":"Old Haldi","date":"2026-11-20","slot":"Morning","eventType":"short","assignments":[{"memberId":"o-m1","gearIds":[]},{"memberId":"o-r1","gearIds":[]}],"assistantIds":[]}'),
  ('events', 'o-past2', '{"name":"Old Mehndi","date":"2026-11-21","slot":"Evening","eventType":"short","assignments":[{"memberId":"o-r1","gearIds":[]}],"assistantIds":[]}'),
  ('events', 'o-next', '{"name":"Next Wedding","date":"2099-01-10","slot":"Evening","eventType":"full","assignments":[{"memberId":"o-m1","gearIds":[]}],"assistantIds":[]}')
  on conflict do nothing;
insert into crew_bills (person_key, data) values ('manu', '{"seasons":[{"id":"S1-2026","total":5000}]}'), ('ravi', '{"seasons":[]}') on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;

set role authenticated;
set request.jwt.claims = '{"email":"mm@x.com"}';
select pg_temp.check((select count(*) from crew_bills) = 1 and (select person_key from crew_bills) = 'manu', 'a manager who shoots reads only his own bill');
select pg_temp.check((select count(*) from docs where collection = 'rates') = 0, 'still no rates');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"o-past","season":"S1-2026"}')) ->> 'ok' = 'true', 'he sends a bill request');
select pg_temp.check((select count(*) from bill_requests) = 1, 'and sees it');
select pg_temp.check((bill_request_withdraw((select id from bill_requests limit 1))) ->> 'ok' = 'true', 'and can withdraw it');
select pg_temp.check(jsonb_array_length(bill_day_shoots('2026-11-20')) = 1, 'Add a shoot lists the day');
select pg_temp.check(cardinality(my_board_ids()) = 2, 'his board records: by name and by Gmail (' || array_to_string(my_board_ids(), ',') || ')');
-- the extra rule
select pg_temp.check(pg_temp.refused($$update docs set data = jsonb_set(data, '{eventType}', '"full"') where collection = 'events' and id = 'o-past'$$), 'he cannot make his own past shoot full');
select pg_temp.check(pg_temp.refused($$update docs set data = jsonb_set(data, '{assignments}', '[{"memberId":"o-r1","gearIds":[]}]') where id = 'o-past'$$), 'nor take himself off it');
select pg_temp.check(pg_temp.refused($$update docs set data = jsonb_set(data, '{assignments}', data->'assignments' || '[{"memberId":"o-m2","gearIds":[]}]') where id = 'o-past2'$$), 'nor add himself to a past shoot');
select pg_temp.check(pg_temp.refused($$delete from docs where collection = 'events' and id = 'o-past'$$), 'nor delete it');
select pg_temp.check(pg_temp.refused($$insert into docs (collection, id, data) values ('events', 'o-new', '{"name":"Back","date":"2026-11-25","assignments":[{"memberId":"o-m1"}]}')$$), 'nor put a new past shoot with himself');
update docs set data = jsonb_set(data, '{notes}', '"venue changed"') where collection = 'events' and id = 'o-past';
select pg_temp.check((select data ->> 'notes' from docs where id = 'o-past') = 'venue changed', 'notes on his past shoot are fine');
update docs set data = jsonb_set(data, '{eventType}', '"full"') where collection = 'events' and id = 'o-past2';
select pg_temp.check((select data ->> 'eventType' from docs where id = 'o-past2') = 'full', 'other people''s past shoots are fine');
update docs set data = jsonb_set(data, '{eventType}', '"short"') where collection = 'events' and id = 'o-next';
select pg_temp.check((select data ->> 'eventType' from docs where id = 'o-next') = 'short', 'his coming shoots are fine');
set request.jwt.claims = '{"email":"m2@x.com"}';
select pg_temp.check((select count(*) from crew_bills) = 0, 'a manager not on the crew list sees no bill');
update docs set data = jsonb_set(data, '{eventType}', '"full"') where collection = 'events' and id = 'o-past';
select pg_temp.check((select data ->> 'eventType' from docs where id = 'o-past') = 'full', 'another manager may correct Manu''s past shoot');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"o-past"}')) ->> 'error' like 'Only a team member%', 'and sends no bill requests');
set request.jwt.claims = '{"email":"r@x.com"}';
select pg_temp.check((select count(*) from crew_bills) = 1 and (select person_key from crew_bills) = 'ravi', 'the crew member still reads his own');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((select count(*) from crew_bills) = 2, 'the admin reads all');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"o-past"}')) ? 'error', 'the admin sends none');
reset role;
