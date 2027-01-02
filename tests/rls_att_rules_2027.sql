-- Test for supabase/089_att_rules_2027.sql (after pg_stub, schema and all files to 068; loads 064, 065, 089 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
\i supabase/065_manager_attendance.sql
\i supabase/089_att_rules_2027.sql
\i supabase/089_att_rules_2027.sql
insert into members values ('o@x.com','owner',null,'Ravi',now()),('mg@x.com','manager',null,'Tushar',now()),('e@x.com','staff',null,'Emp',now()) on conflict do nothing;
insert into employees (email, name, monthly_salary) values ('e@x.com', 'Rishu', 20000) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return ''; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to authenticated;

set role authenticated;
set request.jwt.claims = '{"email":"e@x.com"}';
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason) values (''leave'', today_ist() + 5, ''trip'')') like 'Leave must be asked at least 20 days before%', 'planned leave under 20 days is refused');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason) values (''leave'', today_ist() + 20, ''trip'')') = '', 'planned leave 20 days ahead is taken');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, emergency) values (''leave'', today_ist(), ''x'', true)') = 'Write what the emergency is.', 'an emergency needs what happened');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, emergency) values (''leave'', today_ist(), ''father in hospital'', true)') = '', 'same-day emergency leave is taken (waits for approval)');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, leave_type) values (''leave'', today_ist(), ''fever'', ''sick'')') = '', 'sick leave today is taken');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, leave_type) values (''leave'', today_ist() - 1, ''fever'', ''sick'')') like 'Sick leave for a past day%', 'sick leave for a past day needs Emergency');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, leave_type) values (''leave'', today_ist() + 30, ''x'', ''vacation'')') <> '', 'unknown leave type refused');
select pg_temp.check((select count(*) from att_requests where email = 'e@x.com' and status = 'pending') = 3, 'three requests waiting');
set request.jwt.claims = '{"email":"mg@x.com"}';
select pg_temp.check(pg_temp.err('update att_requests set status = ''approved'' where emergency') = '', 'a manager approves the emergency');
select pg_temp.check(pg_temp.err('update att_requests set emergency = true, status = ''approved'' where leave_type = ''sick''') like 'A manager can only approve or decline%', 'a manager cannot change the type or emergency');
select pg_temp.check((select count(*) from att_log where what like 'Approved by manager: emergency planned leave request of Rishu%') = 1, 'the log says emergency');
reset role;
select pg_temp.check((select data_type from information_schema.columns where table_name = 'employees' and column_name = 'end_time') = 'time without time zone', 'employees.end_time');
