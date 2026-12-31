-- Test for supabase/086_vendor_bills.sql (after all files to 068; loads 069–077 and 086 itself).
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
\i supabase/086_vendor_bills.sql
\i supabase/086_vendor_bills.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('vk@x.com','crew','vikas','Vikas',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into bank_accounts (id, name, opening, opening_on) values ('00000000-0000-0000-0000-00000000ac01', 'HDFC Current', 100000, current_date - 30);

set role authenticated;
set request.jwt.claims = '{"email":"vk@x.com"}';
select pg_temp.check(pay_bill_make('vendor:Lens House', 'Lens House', current_date, 1000, null, null) ->> 'error' = 'You can only make your own bill.', 'a team member cannot make a vendor bill');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(pay_bill_make('vendor:Lens House', 'Lens House', current_date - 1, 2000, null, current_date) ->> 'error' like '"Rent from" is after%', 'rent from after the last date is refused');
select (pay_bill_make('vendor:Lens House', 'Lens House', current_date, 2000, null, current_date - 5) ->> 'id') as vb \gset
select pg_temp.check((select one_part and rent_from = current_date - 5 from pay_bills where id = :'vb'), 'a vendor bill: one part, rent from kept');
select pg_temp.check((pay_bill_decide(:'vb', true, null, '[{"k":"r:x|vq1","kind":"rent","amt":2000}]'::jsonb, 2000,
  '{"vendor":"Lens House","total":2000,"lines":[{"name":"Sony 70-200","desc":"10 Dec, 11 Dec","qty":2,"rate":1000}]}'::jsonb)) ->> 'ok' = 'true', 'the admin approves it with its rent');
select pg_temp.check((select d.kind = 'purchase' and d.total = 2000 and p.name = 'Lens House' and p.kind = 'vendor' from pay_bills b join sales_docs d on d.id = b.purchase_doc join parties p on p.id = d.party where b.id = :'vb'),
  'a purchase bill of ₹2,000 for a new vendor party "Lens House" in the Sales desk');
select pg_temp.check(pay_bill_paid(:'vb', 'i2', true, null) ->> 'error' = 'A vendor bill is paid in full at once.', 'a vendor bill has no 25 % parts');
select pg_temp.check(pay_bill_paid(:'vb', 'i1', true, null) ->> 'error' like 'Pick the account%', 'paying the rent needs the account');
select pg_temp.check(pay_bill_paid(:'vb', 'i1', true, '00000000-0000-0000-0000-00000000ac01') ->> 'ok' = 'true', 'paid in full from HDFC Current');
select pg_temp.check((select t.kind = 'out' and t.amount = 2000 and t.status = 'ok' and d.paid = 2000 from pay_bills b join money_txns t on t.id = (b.paid_txns ->> 'i1')::uuid join sales_docs d on d.id = b.purchase_doc where b.id = :'vb'),
  'a Payment Out of ₹2,000 set against the purchase bill (it shows paid)');
select pg_temp.check(pay_bill_paid(:'vb', 'i1', false, null) ->> 'ok' = 'true', 'unticked');
select pg_temp.check((select t.status = 'cancelled' and d.paid = 0 from money_txns t, pay_bills b join sales_docs d on d.id = b.purchase_doc where b.id = :'vb' and t.kind = 'out' and t.amount = 2000), 'unticking cancels the Payment Out');
select pg_temp.check(pay_bill_cancel(:'vb', 'wrong vendor') ->> 'ok' = 'true', 'the unpaid vendor bill is cancelled');
select pg_temp.check((select d.status = 'cancelled' from pay_bills b join sales_docs d on d.id = b.purchase_doc where b.id = :'vb'), 'its purchase bill is cancelled too');
-- a shooter who rents gear: one bill, 50 / 25 / 25; the rent share of each part goes out
select (pay_bill_make('vikas', 'Vikas', current_date, 5000, null, current_date - 3) ->> 'id') as sb \gset
select pg_temp.check((pay_bill_decide(:'sb', true, null, '[{"k":"e|r","kind":"shoot","amt":3000},{"k":"r:y|vq2","kind":"rent","amt":2000}]'::jsonb, 5000, '{"vendor":"Vikas","total":2000,"lines":[]}'::jsonb)) ->> 'ok' = 'true', 'a shooter-vendor bill approved (₹3,000 shoots + ₹2,000 rent)');
select pg_temp.check((select not one_part and rent_total = 2000 from pay_bills where id = :'sb'), 'paid in 3 parts, rent ₹2,000 inside');
select pg_temp.check(pay_bill_paid(:'sb', 'i2', true, '00000000-0000-0000-0000-00000000ac01') ->> 'ok' = 'true', 'the 25 % part ticked');
select pg_temp.check((select t.amount = 500 from pay_bills b join money_txns t on t.id = (b.paid_txns ->> 'i2')::uuid where b.id = :'sb'), 'its Payment Out is the rent share: ₹500 (25 % of ₹2,000)');
set request.jwt.claims = '{"email":"vk@x.com"}';
select pg_temp.check((select count(*) from pay_bills) = 1, 'the shooter sees only his own bill, not vendor bills');
