-- Test for supabase/083_change_gmail.sql (after pg_stub, schema and all files to 068; loads 069, 070 and 083 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/083_change_gmail.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('old@x.com','staff',null,'Vaseem',now()),('f@x.com','staff',null,'Neha',now()),('sv@x.com','supervisor',null,'Sup',now()) on conflict do nothing;
set request.jwt.claims = '{"email":"o@x.com"}';
insert into people (id, name, email, active) values (gen_random_uuid(), 'Vaseem', 'old@x.com', true), (gen_random_uuid(), 'Neha', 'f@x.com', true);
insert into employees (email, name, monthly_salary) values ('old@x.com', 'Vaseem', 20000), ('f@x.com', 'Neha', 18000);
insert into att_punch (email, day, kind) values ('old@x.com', today_ist() - 1, 'in'), ('old@x.com', today_ist() - 1, 'out');
insert into att_requests (email, kind, day) values ('old@x.com', 'leave', today_ist() + 3);
insert into payslips values ('2026-10', 'old@x.com', '{"net": 20000}');
insert into holidays (day, name, only_for) values (today_ist() + 5, 'Off', array['old@x.com']);
insert into payroll_runs (month, status, data) values ('2026-12', 'draft', '{"adjust": {"old@x.com": {"amount": 500}}}');
insert into push_subs (endpoint, person_key, p256dh, auth) values ('https://e/1', 'email:old@x.com', 'k', 'a');
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;

set role authenticated;
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check(change_gmail('old@x.com', 'new@x.com') ->> 'error' like 'Only the admin%', 'a manager cannot change a Gmail');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(change_gmail('old@x.com', 'f@x.com') ->> 'error' like '%already on the attendance list%', 'the new Gmail of another employee is refused');
select pg_temp.check(change_gmail('old@x.com', 'bad') ->> 'error' like 'Check the new Gmail%', 'a wrong Gmail is refused');
-- People was changed first (as Ravi did): the desk made a plain staff login for the new Gmail
reset role;
update people set email = 'new@x.com' where email = 'old@x.com';
insert into members values ('new@x.com','staff',null,'Vaseem',now());
set role authenticated;
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(change_gmail('Old@x.com ', 'new@x.com') ->> 'ok' = 'true', 'the admin moves Vaseem to the new Gmail');
reset role;
select pg_temp.check((select count(*) from employees where email = 'new@x.com') = 1 and not exists (select 1 from employees where email = 'old@x.com'), 'attendance entry moved');
select pg_temp.check((select count(*) from att_punch where email = 'new@x.com') = 2, 'taps moved');
select pg_temp.check((select count(*) from att_requests where email = 'new@x.com') = 1, 'requests moved');
select pg_temp.check((select count(*) from payslips where email = 'new@x.com') = 1, 'payslips moved');
select pg_temp.check((select only_for from holidays limit 1) = array['new@x.com'], 'holiday list moved');
select pg_temp.check((select data->'adjust' ? 'new@x.com' and not data->'adjust' ? 'old@x.com' from payroll_runs where month = '2026-12'), 'draft salary adjustment moved');
select pg_temp.check((select count(*) from members where email in ('old@x.com','new@x.com')) = 1 and (select role from members where email = 'new@x.com') = 'staff', 'one login, on the new Gmail');
select pg_temp.check((select person_key from push_subs) = 'email:new@x.com', 'phone notices follow');
select pg_temp.check(exists (select 1 from att_log where what like 'Gmail changed: old@x.com → new@x.com%'), 'logged');
set role authenticated;
set request.jwt.claims = '{"email":"new@x.com"}';
select pg_temp.check((select count(*) from employees) = 1, 'Vaseem sees his attendance with the new Gmail');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(change_gmail('new@x.com', 'sv@x.com') ->> 'error' like '%already has its own login (supervisor)%', 'a Gmail with another login is refused');
-- from the SQL editor (no sign-in at all), as Ravi runs it
reset role;
select set_config('request.jwt.claims', '', false);
select pg_temp.check(change_gmail('new@x.com', 'newer@x.com') ->> 'ok' = 'true', 'the SQL editor (no sign-in) moves it too, requests included');
select pg_temp.check((select count(*) from att_requests where email = 'newer@x.com') = 1 and (select count(*) from employees where email = 'newer@x.com') = 1, 'requests and attendance moved from the SQL editor');
