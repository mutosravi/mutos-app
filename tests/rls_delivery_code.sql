-- Test for supabase/059_delivery_code.sql (after pg_stub, schema and every file up to 058, then 059).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into client_links (token, wedding_key, title, emails, deliveries_open) values ('22222222-2222-2222-2222-222222222222', 'w:kapoor', 'Kapoor', '{kfam@gmail.com}', false);
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into client_deliveries (wedding_key, title, status, link, code, sort) values
  ('w:kapoor', 'Kwikpic Face Recognition (Full access)', 'ready', 'https://kwikpic.in/g/full', 'F1X9', 0),
  ('w:kapoor', 'Kwikpic Face Recognition (Partial access)', 'ready', 'https://kwikpic.in/g/part', 'P2Y8', 1);
select pg_temp.check(client_after('22222222-2222-2222-2222-222222222222') -> 'deliveries' -> 0 ->> 'code' = 'F1X9', 'the studio sees the code');
reset role;
select pg_temp.check(not exists (select 1 from pg_constraint where conname = 'client_deliveries_code_len' and not convalidated), 'code length rule in place');
do $$ begin begin insert into client_deliveries (wedding_key, title, code) values ('w:kapoor', 'Too long', repeat('x', 41)); raise exception 'FAIL a 41-character code was kept';
  exception when check_violation then raise notice 'PASS a code over 40 characters is refused'; end; end $$;
set role authenticated; set request.jwt.claims = '{"email":"kfam@gmail.com"}';
select pg_temp.check((client_after('22222222-2222-2222-2222-222222222222') -> 'deliveries' -> 1 ->> 'code') is null, 'family: no code while the links are closed');
set request.jwt.claims = '{"email":"o@x.com"}';
select client_deliveries_set_open('w:kapoor', true);
set request.jwt.claims = '{"email":"kfam@gmail.com"}';
select pg_temp.check(client_after('22222222-2222-2222-2222-222222222222') -> 'deliveries' -> 1 ->> 'code' = 'P2Y8', 'family: links open → the code comes with the link');
set request.jwt.claims = '{"email":"o@x.com"}';
update client_deliveries set expires_on = (now() at time zone 'Asia/Kolkata')::date - 1 where code = 'P2Y8';
set request.jwt.claims = '{"email":"kfam@gmail.com"}';
select pg_temp.check((client_after('22222222-2222-2222-2222-222222222222') -> 'deliveries' -> 1 ->> 'code') is null, 'family: after "Download till" the code goes with the link');
reset role;
