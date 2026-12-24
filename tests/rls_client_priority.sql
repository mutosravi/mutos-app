-- Test for supabase/075_client_priority.sql (after all files to 068; loads 069–075 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/074_work_deliveries.sql
\i supabase/075_client_priority.sql
\i supabase/075_client_priority.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into members values ('o@x.com','owner',null,'Owner',now()),('ed@x.com','staff',null,'Ed',now()),('cr@x.com','crew','Cr','Cr',now()) on conflict do nothing;
insert into people (code, name, email, active) values ('M901', 'Ed', 'ed@x.com', true) on conflict do nothing;
set role authenticated;
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((public.client_priority_set(array['w:b','w:a','w:c']) ->> 'ok') = 'true', 'the admin saves an order');
select pg_temp.check((select string_agg(wedding_key, ',' order by rank) from client_priority) = 'w:b,w:a,w:c', 'ranks follow the order sent');
select pg_temp.check((public.client_priority_set(array['w:a','w:a']) ->> 'error') like '%twice%', 'a client listed twice is refused');
select public.client_priority_set(array['w:c','w:b','w:a']);
select pg_temp.check((select string_agg(wedding_key, ',' order by rank) from client_priority) = 'w:c,w:b,w:a', 'dragging again rewrites the order');
set request.jwt.claims = '{"email":"ed@x.com"}';
select pg_temp.check((select count(*) from client_priority) = 3, 'an editor on People reads the order (his jobs follow it)');
select pg_temp.check((public.client_priority_set(array['w:a']) ->> 'error') like 'Only the admin%', 'an editor cannot change it');
set request.jwt.claims = '{"email":"cr@x.com"}';
select pg_temp.check((select count(*) from client_priority) = 0, 'a crew login not on People sees nothing');
do $$ begin
  begin insert into public.client_priority values ('w:z', 1); raise exception 'FAIL direct insert allowed';
  exception when insufficient_privilege then raise notice 'PASS no direct writes'; end;
end $$;
reset role;
