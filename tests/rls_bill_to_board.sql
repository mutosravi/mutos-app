-- Test for supabase/090_bill_to_board.sql (after pg_stub, schema and all files to 068; loads 090 itself).
\set ON_ERROR_STOP 1
\i supabase/090_bill_to_board.sql
\i supabase/090_bill_to_board.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return ''; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to authenticated;

set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into parties (name, phone) values ('Mr Kohli', '9876500033');
insert into sales_docs (kind, party, lines) select 'invoice', id,
  '[{"name":"Wedding (Standard)","qty":1,"rate":150000,"deliverables":"1 Trailer video, 100 Edited photographs"},{"name":"Album 30 sheets","qty":1,"rate":20000}]' from parties where name = 'Mr Kohli';
select pg_temp.check(pg_temp.err($$select sales_book((select id from sales_docs where kind = 'invoice'), 'Kohli')$$) like 'Give at least one function a name and a date%', 'a bill with no function date: refused (the client would not show)');
select pg_temp.check((select wedding_key is null from sales_docs where kind = 'invoice'), '… and nothing changed');
update sales_docs set lines = jsonb_set(lines, '{0}', lines -> 0 || '{"event":"Wedding","date":"2099-03-10","slot":"Evening"}') where kind = 'invoice';
select set_config('t.r', sales_book((select id from sales_docs where kind = 'invoice'), 'Kohli', null, null, 'Mr Kohli', '9876500033', '{kohli@gmail.com}')::text, false);
select pg_temp.check(current_setting('t.r')::jsonb ->> 'key' = 'w:kohli' and jsonb_array_length(current_setting('t.r')::jsonb -> 'made') = 1, 'the bill puts 1 shoot on the board');
select pg_temp.check((select wedding_key = 'w:kohli' and booked_at is not null and lines -> 0 ->> 'ev' is not null and total = 170000 from sales_docs where kind = 'invoice'), 'the bill is linked to the client, its line knows the shoot, the total is unchanged');
select pg_temp.check((select wedding_key from parties where name = 'Mr Kohli') = 'w:kohli', 'the party gets the client');
reset role;
select pg_temp.check((select data ->> 'name' || '|' || (data ->> 'eventType') from docs where collection = 'events' and data ->> 'wedding' = 'Kohli') = 'Kohli Wedding|full', 'Kohli Wedding is on the board (full)');
select pg_temp.check((select count(*) from client_deliveries where wedding_key = 'w:kohli') >= 2, 'the bill''s deliverables are on the client''s After shoot');
select pg_temp.check((select 'kohli@gmail.com' = any(emails) from client_links where wedding_key = 'w:kohli'), 'the client''s Gmail login');
select pg_temp.check((select what from sales_log where what like 'Put bill on the board%' limit 1) like 'Put bill on the board MF/SL/%', 'logged as a bill');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
-- a second bill of an existing client with no dates is fine (the client is already on the board)
insert into sales_docs (kind, party, lines) select 'invoice', id, '[{"name":"Album 30 sheets","qty":1,"rate":20000}]' from parties where name = 'Mr Kohli';
select pg_temp.check(sales_book((select id from sales_docs where kind = 'invoice' and total = 20000), 'Kohli') ->> 'ok' = 'true', 'a later bill of a client already on the board links without dates');
insert into sales_docs (kind, party, lines) select 'purchase', id, '[{"name":"x","qty":1,"rate":100}]' from parties where name = 'Mr Kohli';
select pg_temp.check(sales_book((select id from sales_docs where kind = 'purchase'), 'Kohli') ->> 'error' like 'Put a quotation or a sales bill%', 'a purchase cannot go on the board');
