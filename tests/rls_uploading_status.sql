-- Test for supabase/063_uploading_status.sql (after pg_stub, schema and every file up to 062; it loads 063 itself, twice).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
insert into client_deliveries (wedding_key, title) values ('w:test', 'Edited Photos');
do $$ begin update client_deliveries set status = 'uploading' where title = 'Edited Photos'; raise exception 'FAIL uploading allowed before 063'; exception when check_violation then raise notice 'PASS before 063 there is no Uploading'; end $$;
\i supabase/063_uploading_status.sql
\i supabase/063_uploading_status.sql
update client_deliveries set status = 'uploading' where title = 'Edited Photos';
select pg_temp.check((select status from client_deliveries where title = 'Edited Photos') = 'uploading', 'a delivery can be Uploading (safe to run twice)');
select pg_temp.check((select count(*) from pg_constraint where conname like 'client_deliveries%status%') = 1, 'one status rule, the old one replaced');
do $$ begin update client_deliveries set status = 'lost' where title = 'Edited Photos'; raise exception 'FAIL odd status kept'; exception when check_violation then raise notice 'PASS other words are still refused'; end $$;
