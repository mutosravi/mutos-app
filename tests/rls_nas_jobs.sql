-- Test for supabase/067_nas_jobs.sql (after pg_stub, schema and all files to 066; loads 067 itself).
\set ON_ERROR_STOP 1
\i supabase/067_nas_jobs.sql
\i supabase/067_nas_jobs.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('s@x.com','supervisor',null,'Sup',now()),('c@x.com','crew','raju','Raju',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;
select pg_temp.check(nas_path(' /Clients//Sharma/ ../Vendor/ ') = 'Clients/Sharma/Vendor', 'the NAS folder is tidied (no "..", no empty parts)');

set role authenticated;
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((nas_job_add('https://drive.google.com/drive/folders/VENDOR0001', 'Sharma Haldi (vendor)', 'all', 'Clients/Sharma')) ->> 'ok' = 'true', 'a manager sends a download to the NAS');
select pg_temp.check((nas_job_add('https://wetransfer.com/x', 'X')) ->> 'error' like 'This is not a Google Drive link%', 'only Google Drive links');
select pg_temp.check((nas_job_add('https://drive.google.com/drive/folders/A', 'X', 'all', 'a/../b')) ->> 'error' like 'A folder name cannot%', '".." in the folder is refused');
select pg_temp.check((nas_job_add('https://drive.google.com/drive/folders/A', 'X', 'raw')) ? 'error', 'what must be all / photos / videos');
select pg_temp.check((select state = 'queued' and path = 'Clients/Sharma' and by_email = 'm@x.com' from nas_jobs where name = 'Sharma Haldi (vendor)'), 'it waits for the NAS, with its folder and who sent it');
select pg_temp.check(pg_temp.refused($$insert into nas_jobs (link, name, by_email) values ('https://drive.google.com/x', 'n', 'm@x.com')$$), 'nobody writes the table directly');
select pg_temp.check(pg_temp.refused($$update nas_jobs set state = 'done'$$), 'nobody changes a job directly');
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((nas_job_add('https://drive.google.com/drive/folders/A', 'X')) ->> 'error' like 'Only the admin or a manager%', 'the supervisor cannot send to the NAS');
select pg_temp.check((select count(*) from nas_jobs) = 0, 'and does not see the NAS downloads');
set request.jwt.claims = '{"email":"c@x.com"}';
select pg_temp.check((select count(*) from nas_jobs) = 0, 'crew see nothing');

-- the buttons
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((select count(*) from nas_jobs) = 1, 'the admin sees the download');
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'pause')) ->> 'ok' = 'true', 'Pause while it waits: paused straight away (call)');
select pg_temp.check((select state from nas_jobs limit 1) = 'paused', 'Pause while it waits: paused straight away');
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'resume')) ->> 'ok' = 'true', 'Resume: waits for the NAS again (call)');
select pg_temp.check((select state from nas_jobs limit 1) = 'queued', 'Resume: waits for the NAS again');
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'clear')) ->> 'error' like 'Stop it first%', 'a waiting download cannot be cleared');
reset role;
update nas_jobs set state = 'run', beat_at = now();   -- the NAS took it (the Worker does this with the service key)
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'pause')) ->> 'ok' = 'true', 'Pause while running: asks the NAS (want = pause), the NAS answers (call)');
select pg_temp.check((select state = 'run' and want = 'pause' from nas_jobs limit 1), 'Pause while running: asks the NAS (want = pause), the NAS answers');
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'resume')) ->> 'error' like '%already running%', 'Resume while running: says it is already running');
reset role;
update nas_jobs set state = 'part', want = null, failed = '[{"name":"BIG.MOV","why":"limit"}]';
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((nas_job_registered((select id from nas_jobs limit 1), '{"drive":"NAS","path":"Clients/Sharma"}')) ->> 'ok' = 'true', 'Add to Drive register is remembered on the download (call)');
select pg_temp.check((select registered ->> 'drive' from nas_jobs limit 1) = 'NAS', 'Add to Drive register is remembered on the download');
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'resume')) ->> 'ok' = 'true', '"Try the missing again" = back in the queue (call)');
select pg_temp.check((select state = 'queued' and err is null from nas_jobs limit 1), '"Try the missing again" = back in the queue');
reset role; update nas_jobs set state = 'done';
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'clear')) ->> 'ok' = 'true', 'a finished download can be cleared (call)');
select pg_temp.check((select cleared from nas_jobs limit 1), 'a finished download can be cleared');
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((nas_job_set((select id from nas_jobs limit 1), 'resume')) ->> 'error' like 'Only the admin%', 'the supervisor cannot use the buttons');
reset role;
\echo ALL NAS CHECKS DONE
