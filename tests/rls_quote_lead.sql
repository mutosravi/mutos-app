-- Test for supabase/061_quote_makes_lead.sql (after pg_stub, schema and every file up to 060; it loads 061 itself).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;

-- before 061: two quotations with no enquiry (one booked), one cancelled
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into parties (name, phone) values ('Old Open', '9000000001'), ('Old Booked', '9000000002'), ('Old Gone', '9000000003');
insert into sales_docs (kind, party, title, lines) select 'quotation', id, name, '[{"name":"Wedding (Standard)","event":"Wedding","date":"2099-02-02","qty":1,"rate":100}]' from parties where name like 'Old %';
select sales_book((select id from sales_docs where title = 'Old Booked'), 'Old Booked');
update sales_docs set status = 'cancelled', cancel_why = 'typo' where title = 'Old Gone';
select pg_temp.check(not exists (select 1 from leads), 'before 061: no enquiries');
reset role;
\i supabase/061_quote_makes_lead.sql
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((select status from leads where name = 'Old Open') = 'quoted' and (select lead from sales_docs where title = 'Old Open') = (select id from leads where name = 'Old Open')
  and (select next_follow from leads where name = 'Old Open') is null, 'one-time: an earlier quotation got its enquiry (quoted, no follow-up date)');
select pg_temp.check((select status from leads where name = 'Old Booked') = 'booked', 'one-time: a booked quotation made a Booked enquiry');
select pg_temp.check(not exists (select 1 from leads where name = 'Old Gone'), 'one-time: a cancelled quotation made none');
reset role; \i supabase/061_quote_makes_lead.sql
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((select count(*) from leads) = 2, 'safe to run again: no second enquiries');

-- a new party, a new quotation → a new enquiry
insert into parties (name, phone, email, state) values ('Mr Arora', '+91 98765 22222', 'arora@x.com', 'Uttar Pradesh');
insert into sales_docs (kind, party, title, lines) select 'quotation', id, 'Arora', '[{"name":"Haldi (Standard)","event":"Haldi","date":"2099-03-01","slot":"Morning","place":"Home","qty":1,"rate":50000},{"name":"Wedding (Standard)","event":"Wedding","tbc":true,"date":"2099-03-02","qty":1,"rate":90000},{"name":"Album 30 sheets","qty":1,"rate":20000}]' from parties where name = 'Mr Arora';
select pg_temp.check((select status || '|' || source || '|' || occasion || '|' || assigned_to || '|' || email from leads where name = 'Mr Arora') = 'quoted|other|wedding|m@x.com|arora@x.com', 'a quotation for a new party makes an enquiry: quoted, from whoever made it');
select pg_temp.check((select jsonb_array_length(functions) from leads where name = 'Mr Arora') = 2 and (select functions -> 0 ->> 'place' from leads where name = 'Mr Arora') = 'Home'
  and (select functions -> 1 ->> 'date' from leads where name = 'Mr Arora') is null, 'its functions come from the quotation (the album is not a function; a date to confirm stays empty)');
select pg_temp.check((select next_follow from leads where name = 'Mr Arora') = current_date + 3 and (select quote_doc from leads where name = 'Mr Arora') = (select id from sales_docs where title = 'Arora'), 'follow-up in 3 days; the enquiry points at the quotation');
select pg_temp.check(exists (select 1 from lead_log where lead = (select id from leads where name = 'Mr Arora') and kind = 'quote'), 'the timeline shows the quotation');
-- a second quotation (a revision) for the same mobile joins the same enquiry
insert into parties (name, phone) values ('Arora ji', '9876522222');
insert into sales_docs (kind, party, title, lines) select 'quotation', id, 'Arora 2', '[{"name":"Wedding (Premium)","event":"Wedding","qty":1,"rate":150000}]' from parties where name = 'Arora ji';
select pg_temp.check((select count(*) from leads where name like '%Arora%') = 1 and (select lead from sales_docs where title = 'Arora 2') = (select id from leads where name = 'Mr Arora'), 'a revision with the same mobile joins the open enquiry, no duplicate');
-- the client booked before: a new quotation makes a "repeat" enquiry (the booked one is not open)
insert into sales_docs (kind, party, title, lines) select 'quotation', id, 'Old Booked again', '[{"name":"Birthday","event":"Birthday party","qty":1,"rate":30000}]' from parties where name = 'Old Booked';
select pg_temp.check((select source || '|' || occasion from leads where quote_doc = (select id from sales_docs where title = 'Old Booked again')) = 'repeat|birthday', 'a returning client: new enquiry, source repeat, kind birthday');
-- a quotation made from an enquiry keeps it; bills make none
insert into leads (name, phone) values ('Mehra', '9000000009');
insert into sales_docs (kind, party, title, lead, lines) select 'quotation', p.id, 'Mehra', l.id, '[]' from (select id from parties where name = 'Old Open') p, (select id from leads where name = 'Mehra') l;
select pg_temp.check((select lead from sales_docs where title = 'Mehra') = (select id from leads where name = 'Mehra'), 'a quotation made from an enquiry stays on it');
insert into sales_docs (kind, party, title, lines) select 'invoice', id, 'Bill', '[{"name":"Frame","qty":1,"rate":100}]' from parties where name = 'Mr Arora';
select pg_temp.check((select lead from sales_docs where title = 'Bill') is null and (select count(*) from leads) = 5, 'a bill makes no enquiry');
