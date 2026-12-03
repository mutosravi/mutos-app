-- Test for supabase/053_merge_deliverables.sql (after pg_stub, schema and every file up to 052; this test loads 053 itself).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into client_links (token, wedding_key, title, emails) values ('11111111-1111-1111-1111-111111111111', 'w:sharma', 'Sharma', '{fam@gmail.com}'),
  ('22222222-2222-2222-2222-222222222222', 'w:verma', 'Verma', '{v@gmail.com}');

set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into parties (name, wedding_key) values ('Mr Sharma', 'w:sharma'), ('Mr Verma', 'w:verma');
-- before 053: one row per function
insert into sales_docs (kind, party, wedding_key, lines) select 'invoice', id, 'w:sharma',
  '[{"name":"Short Event (Standard)","event":"Haldi","qty":1,"rate":15000,"deliverables":"25 Edited photographs, 1 Reel"},
    {"name":"Wedding (Standard)","event":"Wedding","qty":1,"rate":180000,"deliverables":"1 Trailer video (1080p), 100 Edited photographs, All raw data"}]' from parties where name = 'Mr Sharma';
insert into sales_docs (kind, party, wedding_key, lines) select 'invoice', id, 'w:verma',
  '[{"name":"Short Event (Standard)","event":"Mehndi","qty":1,"rate":15000,"deliverables":"25 Edited photographs"},
    {"name":"Wedding (Standard)","event":"Wedding","qty":1,"rate":180000,"deliverables":"100 Edited photographs"}]' from parties where name = 'Mr Verma';
select pg_temp.check((select count(*) from client_deliveries where wedding_key = 'w:sharma') = 5, 'before 053: one row per function (5 for Sharma)');
reset role;
update client_deliveries set status = 'editing' where title = 'Wedding: 100 Edited photographs' and wedding_key = 'w:verma';   -- Verma's are being worked on

\i supabase/053_merge_deliverables.sql

select pg_temp.check((select array_agg(title order by sort) from client_deliveries where wedding_key = 'w:sharma')
  = array['125 Edited photographs (Haldi, Wedding)', 'Haldi: 1 Reel', 'Wedding: 1 Trailer video (1080p)', 'Wedding: All raw data'], 'once: Sharma''s list merged (25 + 100 Edited photographs · Haldi, Wedding), the rest as before');
select pg_temp.check((select count(*) from client_deliveries where wedding_key = 'w:verma') = 2, 'a bill whose rows the studio already works on is left as it is');

set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
-- a new bill: merged from the start; plural / case / dots do not matter; a new function adds up and names it
insert into parties (name, wedding_key) values ('Mr Kapoor', 'w:kapoor');
insert into sales_docs (kind, party, wedding_key, lines) select 'invoice', id, 'w:kapoor',
  '[{"name":"Short Event (Standard)","event":"Haldi","qty":1,"rate":15000,"deliverables":"1 Full length video (1080p); 25 edited photograph."},
    {"name":"Engagement (Standard)","event":"Sangeet","qty":1,"rate":55000,"deliverables":"1 Full Length Video (1080p), 50 Edited Photographs"},
    {"name":"Album 50 Sheets","qty":1,"rate":20000}]' from parties where name = 'Mr Kapoor';
select pg_temp.check((select array_agg(title order by sort) from client_deliveries where wedding_key = 'w:kapoor')
  = array['2 Full length video (1080p) (Haldi, Sangeet)', '75 Edited Photographs (Haldi, Sangeet)'], 'new bill: one row per kind of deliverable, numbers added up, functions named');
update sales_docs set lines = lines || '[{"name":"Wedding (Standard)","event":"Wedding","qty":1,"rate":180000,"deliverables":"100 Edited photographs, 1 Trailer video"}]'::jsonb
 where wedding_key = 'w:kapoor';
select pg_temp.check((select array_agg(title order by sort) from client_deliveries where wedding_key = 'w:kapoor')
  = array['2 Full length video (1080p) (Haldi, Sangeet)', '175 Edited photographs (Haldi, Sangeet, Wedding)', 'Wedding: 1 Trailer video'], 'adding the Wedding: the untouched merged row becomes 175 (… Wedding); the trailer is its own row');
select pg_temp.check((select array_agg(title order by n) from sales_deliv_titles('[{"event":"A","deliverables":"All raw data"},{"event":"B","deliverables":"All raw data"},{"event":"C","deliverables":"2 Reels"}]'))
  = array['All raw data (A, B)', 'C: 2 Reels'], 'an item without a number is named once with its functions');
reset role;
select 'ALL PASS' as result;
