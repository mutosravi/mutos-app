-- Test for supabase/076_bill_request_reopen.sql (after all files to 068; loads 069–076 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/074_work_deliveries.sql
\i supabase/075_client_priority.sql
\i supabase/076_bill_request_reopen.sql
\i supabase/076_bill_request_reopen.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'M',now()),('cr@x.com','crew','Cr','Cr',now()) on conflict do nothing;
insert into bill_requests (id, person_key, name, by_email, kind, event_id, status) values
  ('00000000-0000-0000-0000-000000000001', 'Cr', 'Cr', 'cr@x.com', 'full', 'e1', 'pending'),
  ('00000000-0000-0000-0000-000000000002', 'Cr', 'Cr', 'cr@x.com', 'extra', 'e1', 'pending');
set role authenticated;
set request.jwt.claims = '{"email":"o@x.com"}';
select public.bill_request_decide('00000000-0000-0000-0000-000000000001', true, null, 'e1 billed as full for Cr');
select public.bill_request_decide('00000000-0000-0000-0000-000000000002', false, 'Did not run over', null);
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((public.bill_request_reopen('00000000-0000-0000-0000-000000000001') ->> 'error') like 'Only the admin%', 'a manager cannot reopen');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((public.bill_request_reopen('00000000-0000-0000-0000-000000000001', 'Was a short after all') ->> 'was') = 'approved', 'the admin reopens an approved request');
select pg_temp.check((select status = 'pending' and applied is null and decided_at is null and jsonb_array_length(history) = 1 and history -> 0 ->> 'applied' = 'e1 billed as full for Cr' and history -> 0 ->> 'reopen_why' = 'Was a short after all'
  from bill_requests where id = '00000000-0000-0000-0000-000000000001'), 'back to Waiting; the old decision is kept in history');
select pg_temp.check((public.bill_request_reopen('00000000-0000-0000-0000-000000000001') ->> 'error') like 'Only an approved or declined%', 'a waiting request cannot be reopened');
select pg_temp.check((public.bill_request_reopen('00000000-0000-0000-0000-000000000002') ->> 'ok') = 'true', 'a declined request reopens too');
select public.bill_request_decide('00000000-0000-0000-0000-000000000002', true, null, '+1 short');
select pg_temp.check((select status = 'approved' and jsonb_array_length(history) = 1 and history -> 0 ->> 'why' = 'Did not run over' from bill_requests where id = '00000000-0000-0000-0000-000000000002'), 'approved the second time; the decline stays in history');
reset role;
