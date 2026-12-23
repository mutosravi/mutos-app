-- Test for supabase/074_work_deliveries.sql (after all files to 068; loads 069–074 itself).
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/074_work_deliveries.sql
\i supabase/074_work_deliveries.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.t(l jsonb) returns text language sql as $$ select string_agg(title, ' | ' order by n) from public.sales_deliv_titles(l) $$;
select pg_temp.t('[{"event":"Haldi","deliverables":"1 Reel, 1 Full video"},{"event":"Mehndi","deliverables":"1 Reel, 1 Full video"},{"event":"Wedding","deliverables":"1 Reel, 1 Full Video, 1 Trailer video (1080p), 300 Edited photos"}]') as titles \gset
\echo :titles
select pg_temp.check(:'titles' like 'Reel 1 | Reel 2 | Reel 3%', 'three reels on three functions: Reel 1, Reel 2, Reel 3');
select pg_temp.check(:'titles' like '%Full video (Haldi)%' and :'titles' like '%Full video (Mehndi)%' and :'titles' like '%Full Video (Wedding)%', 'a full video per function');
select pg_temp.check(:'titles' like '%Wedding: 1 Trailer video (1080p)%', 'the trailer once');
select pg_temp.check(:'titles' like '%Wedding: 300 Edited photos%', 'photos are not split');
select pg_temp.check(pg_temp.t('[{"name":"Album","deliverables":"3 Albums (30 sheets)"}]') = 'Album 1 (30 sheets) | Album 2 (30 sheets) | Album 3 (30 sheets)', '3 albums: Album 1, 2, 3 (' || pg_temp.t('[{"name":"Album","deliverables":"3 Albums (30 sheets)"}]') || ')');
select pg_temp.check(pg_temp.t('[{"event":"Wedding","deliverables":"20 Reels"}]') = 'Wedding: 20 Reels', 'more than 12 stays one row');
select pg_temp.check(pg_temp.t('[{"event":"Wedding","deliverables":"2 Pendrives, 40 sheets album"}]') like 'Pendrive 1 | Pendrive 2%', 'two pendrives split');
-- client_after: due date never sent, hidden rows not for the client
insert into members values ('o@x.com','owner',null,'Owner',now()),('fam@x.com','crew',null,'Fam',now()) on conflict do nothing;
delete from members where email = 'fam@x.com';
insert into client_links (wedding_key, title, emails, token) values ('w:zed', 'Zed', array['fam@x.com'], gen_random_uuid()) on conflict do nothing;
insert into client_deliveries (wedding_key, title, status, due_on, sort) values ('w:zed', 'Reel 1', 'waiting', '2027-01-10', 0);
insert into client_deliveries (wedding_key, title, status, hidden, sort) values ('w:zed', 'Photo selection', 'waiting', true, 1);
select token as ztok from client_links where wedding_key = 'w:zed' \gset
set role authenticated;
set request.jwt.claims = '{"email":"fam@x.com"}';
select pg_temp.check(jsonb_array_length((client_after(:'ztok')) -> 'deliveries') = 1, 'the client does not see a hidden row');
select pg_temp.check(not ((client_after(:'ztok')) -> 'deliveries' -> 0 ? 'due_on'), 'nor the studio''s due date');
select pg_temp.check((select count(*) from client_deliveries) = 0, 'nor the table');
select pg_temp.check((job_add_delivery('w:zed', 'Teaser')) ->> 'error' like 'Only the studio%', 'a client cannot add jobs');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(jsonb_array_length((client_after(:'ztok')) -> 'deliveries') = 2, 'the studio sees both');
select pg_temp.check((job_add_delivery('w:zed', 'Teaser', false)) ->> 'ok' = 'true', 'a job not in After shoot is added there');
select pg_temp.check((select hidden from client_deliveries where title = 'Teaser'), '(hidden when "Show to client" is off)');
select pg_temp.check((job_add_delivery('w:zed', 'reel 1')) ->> 'id' = (select id::text from client_deliveries where title = 'Reel 1'), 'the same title gives back the row that is there');
select pg_temp.check((select count(*) from after_defaults) >= 12, 'default services are there');
insert into after_defaults (title, sort) values ('Pendrive', 99);
select pg_temp.check(exists (select 1 from after_defaults where title = 'Pendrive'), 'the admin adds a default');
reset role;
