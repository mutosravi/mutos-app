-- Test for supabase/073_pay_bills.sql (after all files to 068; loads 069–073 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/073_pay_bills.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('rx@x.com','crew','rex','Rex',now()),('qy@x.com','crew','quinn','Quinn',now()),('mx@x.com','manager',null,'Mgr',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;
set role authenticated;
set request.jwt.claims = '{"email":"rx@x.com"}';
select pg_temp.check((pay_bill_make(null, 'Rex', '2099-01-01', 100)) ->> 'error' like 'A bill can only go up to today%', 'no bill into the future');
select pg_temp.check((pay_bill_make('quinn', 'Rex', current_date, 100)) ->> 'error' like 'You can only make your own%', 'only his own bill');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"e1"}')) ->> 'ok' = 'true', '(a correction waiting)');
select pg_temp.check((pay_bill_make(null, 'Rex', current_date, 5000)) ->> 'error' like '1 correction request is still waiting%', 'no bill while a correction waits');
select pg_temp.check((bill_request_withdraw((select id from bill_requests limit 1))) ->> 'ok' = 'true', '(withdrawn)');
select pg_temp.check((pay_bill_make(null, 'Rex', current_date, 5000, 'till today')) ->> 'ok' = 'true', 'he makes his bill up to today');
select pg_temp.check((pay_bill_make(null, 'Rex', current_date, 5000)) ->> 'error' like 'A bill is already waiting%', 'one bill waiting at a time');
select pg_temp.check((select count(*) from pay_bills) = 1 and (select status from pay_bills) = 'pending', 'he sees it waiting');
select pg_temp.check(pg_temp.refused($$update pay_bills set total = 99999$$) or (select total from pay_bills) is null, 'he cannot write the bill himself');
select pg_temp.check((pay_bill_decide((select id from pay_bills), true, null, '[{"k":"e1|r1","amt":5000}]', 5000)) ->> 'error' like 'Only the admin%', 'nor approve it');
select pg_temp.check((pay_bill_paid((select id from pay_bills), 'i1', true)) ->> 'error' like 'Only the admin%', 'nor mark it paid');
set request.jwt.claims = '{"email":"qy@x.com"}';
select pg_temp.check((select count(*) from pay_bills) = 0, 'another team member does not see it');
set request.jwt.claims = '{"email":"mx@x.com"}';
select pg_temp.check((select count(*) from pay_bills) = 0, 'a manager does not see bills');
select pg_temp.check((pay_bill_make('rex', 'Rex', current_date, 1)) ->> 'error' like 'Only a team member%', 'nor makes them');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((select count(*) from pay_bills) = 1, 'the admin sees it');
select pg_temp.check((pay_bill_decide((select id from pay_bills), false, '')) ->> 'error' like 'Write why%', 'declining needs a reason');
select pg_temp.check((pay_bill_decide((select id from pay_bills), true, null, '[]', 0)) ->> 'error' like 'Nothing to bill%', 'approving needs lines');
select pg_temp.check((pay_bill_decide((select id from pay_bills), true, null, '[{"k":"e1|r1","kind":"shoot","amt":3000},{"k":"x:a","kind":"exp","amt":450}]', 3450)) ->> 'no' = '1', 'approved as bill 1 with the lines worked out by the board');
select pg_temp.check((select total from pay_bills) = 3450 and jsonb_array_length((select lines from pay_bills)) = 2, 'frozen: total and lines');
select pg_temp.check((pay_bill_decide((select id from pay_bills), true, null, '[{"k":"z","amt":1}]', 1)) ->> 'error' like 'Already%', 'an approved bill cannot change');
select pg_temp.check((pay_bill_paid((select id from pay_bills), 'i1', true)) ->> 'ok' = 'true', 'the admin ticks the 50% part paid');
select pg_temp.check((select paid ? 'i1' from pay_bills), 'kept with the date');
select pg_temp.check((pay_bill_paid((select id from pay_bills), 'i1', false)) ->> 'ok' = 'true', 'and can take the tick back');
select pg_temp.check(not (select paid ? 'i1' from pay_bills), '(tick gone)');
select pg_temp.check((pay_bill_make('rex', 'Rex', current_date, 100)) ->> 'ok' = 'true', 'the admin makes a bill for him too');
select pg_temp.check((pay_bill_decide((select id from pay_bills where status = 'pending'), true, null, '[{"k":"e2|r1","kind":"shoot","amt":100}]', 100)) ->> 'no' = '2', 'bill 2');
set request.jwt.claims = '{"email":"rx@x.com"}';
select pg_temp.check((select count(*) from pay_bills where status = 'approved') = 2, 'he sees both bills');
select pg_temp.check((pay_bill_make(null, 'Rex', current_date, 10)) ->> 'ok' = 'true', '(another bill)');
select pg_temp.check((pay_bill_withdraw((select id from pay_bills where status = 'pending'))) ->> 'ok' = 'true', 'he can withdraw a waiting bill');
reset role;
