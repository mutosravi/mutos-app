-- Test for supabase/081_client_visits.sql (after all files to 068; loads 081 itself): when clients open their page.
\set ON_ERROR_STOP 1
\i supabase/081_client_visits.sql
insert into members values ('m2@x.com','manager',null,'Mgr',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;
insert into client_links (wedding_key, title, emails) values ('w:vis', 'Rao wedding', '{priya@gmail.com,arjun@gmail.com}');
select token as tok from client_links where wedding_key = 'w:vis' \gset
set role authenticated; set request.jwt.claims = '{"email":"priya@gmail.com"}';
select pg_temp.check((client_visit(:'tok'::uuid, 'iPhone · app') ->> 'counted')::boolean, 'the client opens the page: counted');
select pg_temp.check(not (client_visit(:'tok'::uuid, 'iPhone · app') ->> 'counted')::boolean, 'opened again within 30 minutes: not counted twice');
select pg_temp.check(not exists (select 1 from client_visits), 'a client cannot read the visits');
do $$ begin insert into client_visits (wedding_key, email) values ('w:vis', 'fake@gmail.com'); raise exception 'FAIL a client wrote a visit'; exception when insufficient_privilege then raise notice 'PASS nobody writes visits directly'; end $$;
set request.jwt.claims = '{"email":"arjun@gmail.com"}';
select pg_temp.check((client_visit(:'tok'::uuid, 'Android <script>') ->> 'counted')::boolean, 'the other Gmail of the client is counted on its own');
set request.jwt.claims = '{"email":"m2@x.com"}';
select pg_temp.check(not (client_visit(:'tok'::uuid, 'Mac') ->> 'ok')::boolean, 'the studio''s preview is not a visit');
select pg_temp.check((select count(*) from client_visits where wedding_key = 'w:vis') = 2, 'the manager reads the visits (2)');
select pg_temp.check((select device from client_visits where email = 'arjun@gmail.com') = 'Android script', 'the device label is cleaned');
set request.jwt.claims = '{"email":"stranger@gmail.com"}';
select pg_temp.check(not (client_visit(:'tok'::uuid, null) ->> 'ok')::boolean, 'a Gmail not on the booking is not counted');
reset role;
update client_visits set at = now() - interval '31 minutes';
set role authenticated; set request.jwt.claims = '{"email":"priya@gmail.com"}';
select pg_temp.check((client_visit(:'tok'::uuid, 'iPhone') ->> 'counted')::boolean, 'after 30 minutes it counts again');
reset role;
update client_links set wedding_key = 'w:vis2' where wedding_key = 'w:vis';
select pg_temp.check((select count(*) from client_visits where wedding_key = 'w:vis2') = 3, 'a renamed client keeps its visits');
