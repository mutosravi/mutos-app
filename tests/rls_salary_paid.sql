-- Test for supabase/066_salary_paid.sql (after pg_stub, schema and all files to 063; loads 064, 065 and 066 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
\i supabase/065_manager_attendance.sql
\i supabase/066_salary_paid.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('a@x.com','accountant',null,'Acc',now()),('e@x.com','staff',null,'Emp',now()),('f@x.com','staff',null,'Other',now()) on conflict do nothing;
insert into employees (email, name, monthly_salary) values ('e@x.com', 'Rishu', 20000), ('f@x.com', 'Neha', 18000), ('m@x.com', 'Mohit', 30000) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;

set role authenticated;
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 15000, today_ist() - 2, 'bank', 'UTR123', 'first part')) ->> 'ok' = 'true', 'the admin marks part of Rishu''s November salary paid');
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 0, today_ist(), 'bank')) ->> 'error' like 'Enter the amount%', 'an amount is required');
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 100, today_ist() + 1, 'bank')) ? 'error', 'a future date is refused');
select pg_temp.check((salary_paid_add('e@x.com', '2026-13', 100, today_ist(), 'bank')) ? 'error', 'a wrong month is refused');
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 100, today_ist(), 'paytm')) ? 'error', 'an unknown mode is refused');
select pg_temp.check((salary_paid_add('nobody@x.com', '2026-11', 100, today_ist(), 'cash')) ? 'error', 'someone not on the employee list is refused');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 5000, today_ist(), 'upi', 'UPI9')) ->> 'ok' = 'true', 'a manager marks the rest paid');
select pg_temp.check((salary_paid_add('m@x.com', '2026-11', 30000, today_ist(), 'bank')) ->> 'error' like 'You cannot mark your own%', 'a manager cannot mark his own salary paid');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 100, today_ist(), 'cash')) ->> 'error' like 'Only the admin or a manager%', 'the accountant cannot mark salaries paid');
select pg_temp.check((select count(*) from salary_payments) = 2, 'the accountant sees the payments');
set request.jwt.claims = '{"email":"e@x.com"}';
select pg_temp.check((salary_paid_add('e@x.com', '2026-11', 100, today_ist(), 'cash')) ? 'error', 'an employee cannot mark his own salary paid');
select pg_temp.check((select sum(amount) from salary_payments) = 20000, 'Rishu sees his own payments (₹20,000)');
set request.jwt.claims = '{"email":"f@x.com"}';
select pg_temp.check((select count(*) from salary_payments) = 0, 'another employee sees none of them');
select pg_temp.check(pg_temp.refused($$insert into salary_payments (email, month, amount, paid_on, by_email) values ('f@x.com', '2026-11', 99999, current_date, 'f@x.com')$$), 'nobody writes the table directly');
reset role;
select pg_temp.check((select count(*) from att_log where what like 'Salary paid: Rishu · Nov 2026 · ₹15,000 on %(bank UTR123)') = 1, 'the attendance log has the payment');

-- removing: whoever added it (same day) or the admin, with a reason; the row stays, marked removed
set role authenticated; set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((salary_paid_cancel((select id from salary_payments where ref = 'UPI9'), 'wrong')) ? 'error', 'the accountant cannot remove a payment');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((salary_paid_cancel((select id from salary_payments where ref = 'UPI9'), '')) ->> 'error' like 'Write why%', 'a reason is required');
select pg_temp.check((salary_paid_cancel((select id from salary_payments where ref = 'UPI9'), 'paid twice by mistake')) ->> 'ok' = 'true', 'the manager removes the payment he added today');
select pg_temp.check((salary_paid_cancel((select id from salary_payments where ref = 'UTR123'), 'x')) ? 'error', 'but not one the admin added');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((salary_paid_cancel((select id from salary_payments where ref = 'UPI9'), 'again')) ->> 'error' = 'Already removed.', 'a removed payment cannot be removed twice');
reset role;
select pg_temp.check((select count(*) from salary_payments) = 2 and (select cancel_why from salary_payments where ref = 'UPI9') = 'paid twice by mistake', 'the removed payment is kept, with its reason');
select pg_temp.check((select count(*) from att_log where what like 'Salary payment removed: Rishu · 2026-11 · ₹5,000 · Why: paid twice by mistake') = 1, 'the removal is in the log');
select 'ALL SALARY PAID CHECKS PASSED';
