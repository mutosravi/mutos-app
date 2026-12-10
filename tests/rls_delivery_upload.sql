-- Test for supabase/062_delivery_upload.sql (after pg_stub, schema and every file up to 061; it loads 062 itself, twice).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
\i supabase/062_delivery_upload.sql
\i supabase/062_delivery_upload.sql
insert into client_deliveries (wedding_key, title) values ('w:test', 'Edited Photos');
select pg_temp.check((select upload_files = 0 and folder_id is null and uploaded_at is null from client_deliveries where title = 'Edited Photos'), 'a service starts with no folder and 0 files (safe to run twice)');
update client_deliveries set folder_id = '1AbC_def-GhIjKlMnOpQ', upload_files = 320, uploaded_at = now() where title = 'Edited Photos';
select pg_temp.check((select folder_id from client_deliveries where title = 'Edited Photos') = '1AbC_def-GhIjKlMnOpQ', 'a Drive folder id is kept');
do $$ begin update client_deliveries set folder_id = 'x'' or 1=1' where title = 'Edited Photos'; raise exception 'FAIL odd folder id kept'; exception when check_violation then raise notice 'PASS only real Drive folder ids'; end $$;
do $$ begin update client_deliveries set upload_files = -1 where title = 'Edited Photos'; raise exception 'FAIL negative count'; exception when check_violation then raise notice 'PASS the file count never goes below 0'; end $$;
