-- Test for supabase/054_clubbed_bookings.sql (after pg_stub, schema and every file up to 053; this test loads 054 itself).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into client_links (token, wedding_key, title, emails) values ('11111111-1111-1111-1111-111111111111', 'w:sharma', 'Sharma', '{fam@gmail.com}');
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into parties (name, wedding_key) values ('Mr Sharma', 'w:sharma');
insert into sales_docs (kind, party, wedding_key, lines) select 'invoice', id, 'w:sharma',
  '[{"name":"Engagement/Sangeet/Reception (Standard)","event":"Sangeet","qty":1,"rate":55000,"deliverables":"1 Trailer video (1080p), 50 Edited photographs"},
    {"name":"Wedding (Standard)","event":"Wedding","qty":1,"rate":180000,"deliverables":"1 Trailer video (1080p), 100 Edited photographs, 2 Reels"},
    {"name":"Engagement/Sangeet/Reception (Standard)","event":"Reception","qty":1,"rate":55000,"deliverables":"1 Trailer video (1080p), 2 Reels"}]' from parties where name = 'Mr Sharma';
select pg_temp.check((select count(*) from client_deliveries where title like '3 Trailer%') = 1, 'before 054: the trailers add up (3 Trailer video)');
reset role;

\i supabase/054_clubbed_bookings.sql

select pg_temp.check((select array_agg(title order by sort) from client_deliveries where wedding_key = 'w:sharma')
  = array['1 Trailer video (1080p)', '150 Edited photographs (Sangeet, Wedding)', '4 Reels (Wedding, Reception)'], 'once: one trailer for the booking; photos and reels still add up');
select pg_temp.check((select array_agg(title order by n) from sales_deliv_titles('[{"event":"Wedding","deliverables":"1 Trailer"}]')) = array['Wedding: 1 Trailer'], 'a trailer of one function keeps its function');
update sales_settings set data = data || '{"once_deliv":"Trailer, Reels"}' where id = 1;
select pg_temp.check((select array_agg(title order by n) from sales_deliv_titles('[{"event":"A","deliverables":"2 Reels"},{"event":"B","deliverables":"3 Reels"}]')) = array['3 Reels'], 'the list in Settings is used: Reels once = the biggest count (3)');
select pg_temp.check((select count(*) from information_schema.columns where table_name = 'sale_items' and column_name = 'club_disc') = 1, 'price-list items have a clubbing discount %');
select pg_temp.check((select data ->> 'once_deliv' from sales_settings where id = 1) = 'Trailer, Reels', 'running 054 again keeps the Settings list');
\i supabase/054_clubbed_bookings.sql
select pg_temp.check((select data ->> 'once_deliv' from sales_settings where id = 1) = 'Trailer, Reels', 'safe to run again');
select 'ALL PASS' as result;
