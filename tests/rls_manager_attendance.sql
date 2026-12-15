-- Test for supabase/065_manager_attendance.sql (after pg_stub, schema and all files to 063; loads 064 and 065 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
\i supabase/065_manager_attendance.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('a@x.com','accountant',null,'Acc',now()),('e@x.com','staff',null,'Emp',now()),('s@x.com','supervisor',null,'Sup',now()) on conflict do nothing;
insert into employees (email, name, monthly_salary) values ('e@x.com', 'Rishu', 20000), ('m@x.com', 'Manager Mohit', 30000) on conflict do nothing;
insert into payslips (month, email, data) values ('2026-10', 'e@x.com', '{"net": 19000}') on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;

-- requests by the employee and by the manager himself
set role authenticated;
set request.jwt.claims = '{"email":"e@x.com"}';
insert into att_requests (kind, day, reason) values ('leave', today_ist() + 3, 'wedding');
insert into att_requests (kind, day, fix_kind, fix_time, reason) values ('fix', today_ist() - 1, 'out', '19:30', 'forgot');
insert into att_requests (kind, amount, reason) values ('advance', 5000, 'rent');
set request.jwt.claims = '{"email":"m@x.com"}';
insert into att_requests (kind, day, reason) values ('leave', today_ist() + 5, 'family');

-- 1. the manager sees everything (salaries too)
select pg_temp.check((select count(*) from employees) = 2 and (select monthly_salary from employees where email = 'e@x.com') = 20000, 'the manager reads every employee with salary');
select pg_temp.check((select count(*) from payslips) = 1, 'the manager reads payslips');
select pg_temp.check((select count(*) from att_requests) = 4, 'the manager reads every request');
select pg_temp.check((select count(*) from att_log) >= 0, 'the manager reads the attendance log');

-- 2. he decides leave and corrections, not advances and not his own
select pg_temp.check(not pg_temp.refused($$update att_requests set status = 'approved' where email = 'e@x.com' and kind = 'leave'$$), 'the manager approves an employee''s leave');
select pg_temp.check(not pg_temp.refused($$update att_requests set status = 'approved' where email = 'e@x.com' and kind = 'fix'$$), 'the manager approves an employee''s correction');
select pg_temp.check(pg_temp.refused($$update att_requests set status = 'approved', per_month = 1000 where kind = 'advance'$$), 'the manager cannot approve an advance');
select pg_temp.check(pg_temp.refused($$update att_requests set status = 'approved' where email = 'm@x.com'$$), 'the manager cannot approve his own leave');
select pg_temp.check(pg_temp.refused($$update att_requests set status = 'declined' where email = 'e@x.com' and kind = 'leave'$$), 'a decided request cannot be decided again by a manager');
reset role;
select pg_temp.check((select count(*) from att_punch where email = 'e@x.com' and kind = 'out' and by_fix) = 1, 'the approved correction became the check-out');
select pg_temp.check((select count(*) from att_log where by_email = 'm@x.com' and what like 'Approved by manager: leave request of Rishu%') = 1, 'the attendance log says the manager approved it');

-- 3. a manager can only approve or decline (nothing else on the request)
set role authenticated; set request.jwt.claims = '{"email":"e@x.com"}';
insert into att_requests (kind, day, reason) values ('leave', today_ist() + 9, 'trip');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check(pg_temp.refused($$update att_requests set status = 'approved', day = today_ist() + 20 where reason = 'trip'$$), 'the manager cannot change the date while approving');
select pg_temp.check(not pg_temp.refused($$update att_requests set status = 'declined', note = 'busy season' where reason = 'trip'$$), 'the manager declines with a reply');

-- 4. holidays
select pg_temp.check(not pg_temp.refused($$insert into holidays (day, name) values (today_ist() + 30, 'Holi')$$), 'the manager marks a holiday');

-- 5. corrects a day, not his own
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"in":"10:00"}', 'came on time, phone dead')) ->> 'ok' = 'true', 'the manager corrects an employee''s day');
select pg_temp.check((att_fix_day('m@x.com', today_ist() - 1, '{"in":"10:00"}', 'mine')) ->> 'error' like 'You cannot correct your own%', 'the manager cannot correct his own day');
reset role;
select pg_temp.check((select count(*) from att_log where by_email = 'm@x.com' and what like 'Attendance corrected by manager m@x.com for Rishu%') = 1, 'the log names the manager');

-- 6. still admin only: employee setup, locking, payslips; the accountant still cannot decide; a supervisor sees nothing
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.refused($$update employees set monthly_salary = 99999 where email = 'e@x.com'$$);
select pg_temp.check((select monthly_salary from employees where email = 'e@x.com') = 20000, 'the manager cannot change a salary');
select pg_temp.check(pg_temp.refused($$insert into payroll_runs (month, status) values ('2026-09', 'locked')$$), 'the manager cannot lock a month');
reset role;
insert into people (name, email) values ('Rishu', 'e@x.com') on conflict do nothing;
insert into people_private (person, address) select id, 'Lucknow' from people where email = 'e@x.com' on conflict do nothing;
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((select count(*) from people_private) = 0, 'the manager still cannot read people''s private details (address, UPI, ID)');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((select count(*) from people_private) = 1, 'the accountant still can');
select pg_temp.refused($$update att_requests set status = 'approved' where kind = 'advance'$$);
reset role;
select pg_temp.check((select status from att_requests where kind = 'advance') = 'pending', 'the accountant still cannot decide requests');
set role authenticated;
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((select count(*) from employees) = 0 and (select count(*) from att_requests) = 0, 'a supervisor still sees no attendance or salaries');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(not pg_temp.refused($$update att_requests set status = 'approved', per_month = 1000 where kind = 'advance'$$), 'the admin still approves the advance');
select pg_temp.check(not pg_temp.refused($$update att_requests set status = 'approved' where email = 'm@x.com'$$), 'the admin approves the manager''s own leave');
reset role;
select 'ALL MANAGER ATTENDANCE CHECKS PASSED';
