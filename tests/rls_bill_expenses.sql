-- Test for supabase/072_bill_expenses.sql (after all files to 068; loads 069–072 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/072_bill_expenses.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('rx@x.com','crew','rex','Rex',now()),('mx@x.com','manager',null,'Mgr',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
set role authenticated;
set request.jwt.claims = '{"email":"rx@x.com"}';
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"fuel","amount":450,"season":"S1-2026"}')) ->> 'ok' = 'true', 'a team member asks for a fuel expense');
select pg_temp.check((select kind || exp_what || amount::int from bill_requests) = 'expensefuel450', 'stored as an expense with what and amount');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"travel","amount":300,"event_id":"e1","note":"auto to venue"}')) ->> 'ok' = 'true', 'one for a shoot, with a note');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"fuel"}')) ->> 'error' = 'Type the amount.', 'the amount is needed');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"fuel","amount":-5}')) ->> 'error' = 'Type the amount.', 'and must be more than zero');
select pg_temp.check((bill_request_add('{"kind":"expense","exp_what":"fuel","amount":50}')) ->> 'error' like 'Pick the date%', 'the date is needed');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2099-01-01","exp_what":"fuel","amount":50}')) ->> 'error' like 'Only expenses already made%', 'no future expenses');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"party","amount":50}')) ->> 'error' like 'Pick what%', 'what it was for comes from the list');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"other","amount":50}')) ->> 'error' like 'Write what%', '"Other" needs a note');
select pg_temp.check((bill_request_add('{"kind":"expense","ev_date":"2026-11-20","exp_what":"stay","amount":500000}')) ->> 'error' like 'That amount is too high%', 'a very large amount is refused');
select pg_temp.check((bill_request_add('{"kind":"full","event_id":"e1"}')) ->> 'ok' = 'true', 'other requests still work');
set request.jwt.claims = '{"email":"mx@x.com"}';
select pg_temp.check((select count(*) from bill_requests) = 0, 'a manager sees no expenses');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((select count(*) from bill_requests where kind = 'expense') = 2, 'the admin sees them');
select pg_temp.check((bill_request_decide((select id from bill_requests where exp_what = 'fuel'), true, null, 'Expense ₹450')) ->> 'ok' = 'true', 'and approves one');
reset role;
