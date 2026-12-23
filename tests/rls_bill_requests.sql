-- Test for supabase/069_bill_requests.sql (after pg_stub, schema and all files to 068; loads 069 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/069_bill_requests.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('s@x.com','supervisor',null,'Sup',now()),
  ('r@x.com','crew','ravi','Ravi',now()),('a@x.com','crew','aman','Aman',now()),('st@x.com','staff',null,'Office',now()) on conflict do nothing;
insert into docs (collection, id, data) values
  ('events', 'b-ev1', '{"name":"Sharma Haldi","date":"2026-11-20","slot":"Morning","eventType":"short","assignments":[{"memberId":"b-s1","gearIds":[]}],"assistantIds":["b-a1"]}'),
  ('events', 'b-ev2', '{"name":"Gone shoot","date":"2026-11-20","slot":"Evening","status":"cancelled","assignments":[]}'),
  ('shooters', 'b-s1', '{"name":"Ravi"}'), ('assistants', 'b-a1', '{"name":"Aman"}') on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated, anon;

set role authenticated;
set request.jwt.claims = '{"email":"r@x.com"}';
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"b-ev1","season":"S1-2026","name":"Ravi","amount":2000}')) ->> 'ok' = 'true', 'a shooter asks to make a short event full');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"b-ev1","season":"S1-2026"}')) ->> 'error' like 'Already sent%', 'the same request twice is refused');
select pg_temp.check((bill_request_add('{"kind":"switch","event_id":"b-ev1"}')) ->> 'error' like 'Pick who%', 'a switch needs who did it');
select pg_temp.check((bill_request_add('{"kind":"switch","event_id":"b-ev1","other_key":"aman","other_name":"Aman"}')) ->> 'ok' = 'true', 'a switch with Aman');
select pg_temp.check((bill_request_add('{"kind":"not_done"}')) ->> 'error' like 'Pick the shoot%', 'a shoot is required');
select pg_temp.check((bill_request_add('{"kind":"add","ev_name":"Verma Mehndi"}')) ? 'error', 'a typed shoot needs a date');
select pg_temp.check((bill_request_add(jsonb_build_object('kind','add','ev_name','Future','ev_date',(current_date + 3)::text,'ev_type','short'))) ->> 'error' like 'Only shoots already done%', 'a future shoot cannot be added');
select pg_temp.check((bill_request_add('{"kind":"add","ev_name":"Verma Mehndi","ev_date":"2026-11-02"}')) ->> 'error' like 'Pick short or full%', 'short or full is required');
select pg_temp.check((bill_request_add('{"kind":"add","ev_name":"Verma Mehndi","ev_date":"2026-11-02","ev_type":"full","ev_slot":"Evening","rec_id":"b-s1"}')) ->> 'ok' = 'true', 'a typed shoot not on the board');
select pg_temp.check((bill_request_add('{"kind":"wrong"}')) ? 'error', 'an unknown kind is refused');
select pg_temp.check((bill_request_add('{"kind":"kit","event_id":"b-ev1","note":"brought my A7S3"}')) ->> 'ok' = 'true', 'a shooter says he brought his own kit');
select pg_temp.check((select kit from bill_requests where kind = 'kit'), 'stored as own kit');
select pg_temp.check((bill_request_add('{"kind":"kit"}')) ->> 'error' like 'Pick the shoot%', 'own kit needs the shoot');
select pg_temp.check((bill_request_add('{"kind":"accept","season":"S1-2026","amount":12000}')) ->> 'ok' = 'true', 'he accepts his bill');
select pg_temp.check((select status from bill_requests where kind = 'accept') = 'approved', 'an accepted bill needs no approval');
select pg_temp.check((select count(*) from bill_requests) = 5, 'he sees his own requests');
select pg_temp.check(jsonb_array_length(bill_day_shoots('2026-11-20')) = 1, 'the day''s shoots leave out cancelled ones');
select pg_temp.check((bill_day_shoots('2026-11-20') -> 0 -> 'team') @> '[{"name":"Ravi"},{"name":"Aman"}]', 'with the team''s names');
select pg_temp.check(pg_temp.refused($$insert into bill_requests (person_key, kind) values ('ravi', 'full')$$), 'nobody writes the table directly');
select pg_temp.check(pg_temp.refused($$update bill_requests set status = 'approved'$$), 'nor approves his own');
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'switch'), true)) ->> 'error' like 'Only the admin%', 'a shooter cannot approve');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((select count(*) from bill_requests) = 0, 'another crew member sees none of them');
select pg_temp.check((bill_request_withdraw((select id from bill_requests limit 1))) ? 'error', 'and cannot withdraw them');
set request.jwt.claims = '{"email":"st@x.com"}';
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"b-ev1"}')) ->> 'error' like 'Only a team member%', 'an office login cannot send bill requests');
select pg_temp.check(jsonb_array_length(bill_day_shoots('2026-11-20')) = 0, 'nor list the day''s shoots');
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((select count(*) from bill_requests) = 0, 'the supervisor sees no bills');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((select count(*) from bill_requests) = 5, 'a manager sees every request');
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'switch'), true)) ->> 'error' like 'Only the admin%', 'a manager cannot approve');
set request.jwt.claims = '{"email":"r@x.com"}';
select pg_temp.check((bill_request_withdraw((select id from bill_requests where kind = 'switch'))) ->> 'ok' = 'true', 'he withdraws the switch');
select pg_temp.check((bill_request_withdraw((select id from bill_requests where kind = 'switch'))) ->> 'error' like '%already answered%', 'only once');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'full'), false, '  ')) ->> 'error' like 'Write why%', 'a decline needs a reason');
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'full'), false, 'It ended by 3 pm')) ->> 'ok' = 'true', 'the admin declines with a reason');
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'add'), true, null, 'New shoot Verma Mehndi')) ->> 'ok' = 'true', 'the admin approves the added shoot');
select pg_temp.check((bill_request_decide((select id from bill_requests where kind = 'add'), true)) ->> 'error' like 'Already%', 'a decided request stays decided');
select pg_temp.check((select applied from bill_requests where kind = 'add') = 'New shoot Verma Mehndi' and (select decided_by from bill_requests where kind = 'add') = 'o@x.com', 'what was changed and who approved are kept');
set request.jwt.claims = '{"email":"r@x.com"}';
select pg_temp.check((select why from bill_requests where kind = 'full') = 'It ended by 3 pm', 'he sees why it was declined');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"b-ev1"}')) ->> 'ok' = 'true', 'after a decline he may ask again');
reset role;
set role anon;
select pg_temp.check(pg_temp.refused($$select bill_day_shoots('2026-11-20')$$), 'no sign-in, no access');
reset role;
