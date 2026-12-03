-- Test for supabase/052_overall_discount.sql (after pg_stub, schema and every file up to 051, WITH 052).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
create or replace function pg_temp.fails(q text) returns text language plpgsql as $$
begin execute q; return null; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
grant execute on function pg_temp.fails(text) to authenticated, anon;

set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into parties (name, state) values ('Mr Verma', 'Uttar Pradesh');
insert into parties (name, state) values ('Delhi Co', 'Delhi');
insert into sales_docs (kind, party, lines) select 'quotation', id,
  '[{"name":"Wedding (Standard)","tier":"standard","qty":1,"rate":180000},{"name":"Haldi","tier":"standard","qty":1,"rate":20000,"disc":10}]' from parties where name = 'Mr Verma';
select pg_temp.check((select total from sales_docs where kind = 'quotation') = 198000 and (select extra_disc_amt from sales_docs where kind = 'quotation') = 0, 'no overall discount: 1,80,000 + 18,000');

update sales_docs set extra_disc = 8000, extra_disc_mode = 'amt' where kind = 'quotation';
select pg_temp.check((select total from sales_docs where kind = 'quotation') = 190000 and (select discount from sales_docs where kind = 'quotation') = 10000
  and (select extra_disc_amt from sales_docs where kind = 'quotation') = 8000, '₹8,000 off: total 1,90,000, discount = 2,000 (line) + 8,000');

update sales_docs set extra_disc = 10, extra_disc_mode = 'pct' where kind = 'quotation';
select pg_temp.check((select total from sales_docs where kind = 'quotation') = 178200 and (select extra_disc_amt from sales_docs where kind = 'quotation') = 19800, '10 % off: 19,800 off, total 1,78,200');

update sales_docs set extra_disc = 175000, extra_disc_mode = 'total' where kind = 'quotation';
select pg_temp.check((select total from sales_docs where kind = 'quotation') = 175000 and (select extra_disc_amt from sales_docs where kind = 'quotation') = 23000, 'final amount 1,75,000: 23,000 off');

select pg_temp.check(pg_temp.fails($q$update sales_docs set extra_disc = 250000, extra_disc_mode = 'total' where kind = 'quotation'$q$) like '%more than the total%', 'a final amount above the total is refused');
select pg_temp.check(pg_temp.fails($q$update sales_docs set extra_disc = 120, extra_disc_mode = 'pct' where kind = 'quotation'$q$) like '%100 %%', 'more than 100 % is refused');
select pg_temp.check(pg_temp.fails($q$update sales_docs set extra_disc = 999999, extra_disc_mode = 'amt' where kind = 'quotation'$q$) like '%more than the bill%', '₹ more than the bill is refused');
select pg_temp.check(pg_temp.fails($q$update sales_docs set extra_disc = 5, extra_disc_mode = 'half' where kind = 'quotation'$q$) is not null, 'an unknown mode is refused');
select pg_temp.check(pg_temp.fails($q$update sales_docs set extra_disc_amt = 1 where kind = 'quotation'$q$) is null and (select extra_disc_amt from sales_docs where kind = 'quotation') = 23000, 'nobody types the ₹ it came to');

-- GST invoice: the discount comes off before GST, GST is on the discounted value
insert into sales_docs (kind, party, lines, extra_disc, extra_disc_mode) select 'gst_invoice', id,
  '[{"name":"Corporate shoot","qty":1,"rate":100000,"gst":18}]', 10000, 'amt' from parties where name = 'Mr Verma';
select pg_temp.check((select taxable from sales_docs where kind = 'gst_invoice') = 90000 and (select cgst + sgst from sales_docs where kind = 'gst_invoice') = 16200
  and (select total from sales_docs where kind = 'gst_invoice') = 106200, 'GST invoice ₹10,000 off: taxable 90,000 + GST 16,200 = 1,06,200');
insert into sales_docs (kind, party, lines, extra_disc, extra_disc_mode) select 'gst_invoice', id,
  '[{"name":"Corporate shoot","qty":1,"rate":100000,"gst":18},{"name":"Album","qty":1,"rate":20000,"gst":12}]', 130000, 'total' from parties where name = 'Delhi Co';
select pg_temp.check((select total from sales_docs where kind = 'gst_invoice' and supply_state = 'Delhi') = 130000
  and (select igst from sales_docs where kind = 'gst_invoice' and supply_state = 'Delhi') > 0, 'GST invoice with two rates: final amount 1,30,000 is met exactly (IGST outside the state)');

-- the share link shows it
select pg_temp.check((select (sales_doc_view(token) ->> 'extra_disc_amt')::numeric from sales_docs where kind = 'quotation') = 23000, 'the share link has the overall discount');
reset role;
select 'ALL PASS' as result;
