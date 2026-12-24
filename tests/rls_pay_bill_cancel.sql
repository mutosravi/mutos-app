-- Test for supabase/077_pay_bill_cancel.sql (after all files to 068; loads 069–077 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/074_work_deliveries.sql
\i supabase/075_client_priority.sql
\i supabase/076_bill_request_reopen.sql
\i supabase/077_pay_bill_cancel.sql
\i supabase/077_pay_bill_cancel.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into members values ('o@x.com','owner',null,'Owner',now()),('rx@x.com','crew','rex','Rex',now()),('mx@x.com','manager',null,'Mgr',now()) on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"email":"o@x.com"}';
select pay_bill_make('rex', 'Rex', current_date - 1, 5000, null);
select pay_bill_decide((select id from pay_bills where person_key = 'rex' and status = 'pending'), true, null, '[{"k":"e1|r1","amt":5000}]', 5000);
select pg_temp.check((select status from pay_bills where no = 1 and person_key = 'rex') = 'approved', 'bill 1 approved');
set request.jwt.claims = '{"email":"mx@x.com"}';
select pg_temp.check((pay_bill_cancel((select id from pay_bills where no = 1), 'wrong date')) ->> 'error' like 'Only the admin%', 'a manager cannot cancel');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((pay_bill_cancel((select id from pay_bills where no = 1), '  ')) ->> 'error' like 'Write why%', 'a reason is needed');
select pay_bill_paid((select id from pay_bills where no = 1), 'i1', true);
select pg_temp.check((pay_bill_cancel((select id from pay_bills where no = 1), 'wrong date')) ->> 'error' like 'Part of this bill is marked paid%', 'a bill with a part paid stays');
select pay_bill_paid((select id from pay_bills where no = 1), 'i1', false);
select pg_temp.check((pay_bill_cancel((select id from pay_bills where no = 1), 'Made up to the wrong date')) ->> 'ok' = 'true', 'the admin cancels it once nothing is paid');
select pg_temp.check((select status = 'cancelled' and cancel_why = 'Made up to the wrong date' and cancelled_by = 'o@x.com' and jsonb_array_length(lines) = 1 from pay_bills where no = 1), 'kept on record: cancelled, with the reason and its lines');
select pg_temp.check((pay_bill_cancel((select id from pay_bills where no = 1), 'again')) ->> 'error' like 'Only an approved bill%', 'cannot cancel twice');
select pg_temp.check((pay_bill_paid((select id from pay_bills where no = 1), 'i1', true)) ->> 'error' like 'Only an approved bill%', 'a cancelled bill cannot be paid');
set request.jwt.claims = '{"email":"rx@x.com"}';
select pg_temp.check((select cancel_why from pay_bills where no = 1) = 'Made up to the wrong date', 'the team member sees it cancelled with the reason');
select pg_temp.check((pay_bill_make('rex', 'Rex', current_date, 5000, null)) ->> 'ok' = 'true', 'he can make a new bill');
reset role;
