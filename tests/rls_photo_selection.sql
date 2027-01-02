-- Test for supabase/088_photo_selection.sql (after all files to 068; loads 079 and 088 itself): a Photo selection job, linked by hand
-- to the Edited Photos job; the selector (or admin / manager) adds the photos; the editor sees where they are and is told.
\set ON_ERROR_STOP 1
\i supabase/079_job_notices.sql
\i supabase/088_photo_selection.sql
\i supabase/088_photo_selection.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;

insert into members values ('ps-mgr@x.com','manager',null,'Mgr',now()) on conflict do nothing;
insert into people (id, name, email, active) values
  ('a2000000-0000-0000-0000-00000000000a', 'Tushar Sel', 'ps-sel@x.com', true),
  ('b2000000-0000-0000-0000-00000000000b', 'Imran Edit', 'ps-ed@x.com', true),
  ('c2000000-0000-0000-0000-00000000000c', 'Saif Other', 'ps-oth@x.com', true);
set request.jwt.claims = '{"email":"ps-mgr@x.com"}';
insert into work_jobs (id, wedding_key, wedding_title, kind, title, assignee, status) values
  ('e2000000-0000-0000-0000-000000000001', 'w:ps', 'Kapoor', 'top', null, 'a2000000-0000-0000-0000-00000000000a', 'todo'),
  ('e2000000-0000-0000-0000-000000000002', 'w:ps', 'Kapoor', 'lr', 'Edited Photos', 'b2000000-0000-0000-0000-00000000000b', 'todo'),
  ('e2000000-0000-0000-0000-000000000003', 'w:other', 'Other', 'top', null, 'a2000000-0000-0000-0000-00000000000a', 'todo'),
  ('e2000000-0000-0000-0000-000000000004', 'w:ps', 'Kapoor', 'album', 'Album', 'c2000000-0000-0000-0000-00000000000c', 'todo');
reset request.jwt.claims;
delete from job_notices;

-- linking is by hand, by the studio
set role authenticated; set request.jwt.claims = '{"email":"ps-ed@x.com"}';
select pg_temp.check((select public.job_sel_link('e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', false) ? 'error'), 'an editor cannot link a selection');
do $$ begin update work_jobs set sel_job = 'e2000000-0000-0000-0000-000000000001' where id = 'e2000000-0000-0000-0000-000000000002'; raise exception 'should fail'; exception when others then if sqlerrm = 'should fail' then raise; end if; end $$;
select pg_temp.check(true, 'an editor cannot write sel_job himself');
set request.jwt.claims = '{"email":"ps-mgr@x.com"}';
select pg_temp.check((select public.job_sel_link('e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000003', false) ->> 'error' like '%another client%'), 'a selection of another client is refused');
select pg_temp.check((select public.job_sel_link('e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000004', false) ->> 'error' like 'Pick a Photo selection%'), 'only a Photo selection job can be linked');
select pg_temp.check((select public.job_sel_link('e2000000-0000-0000-0000-000000000002', 'e2000000-0000-0000-0000-000000000001', false) ? 'ok'), 'the manager links the selection to Edited Photos');
reset role;
select pg_temp.check((select sel_job = 'e2000000-0000-0000-0000-000000000001' and not sel_self from work_jobs where id = 'e2000000-0000-0000-0000-000000000002'), 'stored on the editing job');

-- the editor sees it waiting; another editor does not see it
set role authenticated; set request.jwt.claims = '{"email":"ps-ed@x.com"}';
select pg_temp.check((select i ->> 'mode' = 'job' and i ->> 'selector' = 'Tushar Sel' and i ->> 'folder' is null and i ->> 'place' is null and not (i ->> 'can_set')::boolean
  from (select public.job_sel_info('e2000000-0000-0000-0000-000000000002') i) q), 'Imran sees "waiting for Tushar" and cannot add the photos');
set request.jwt.claims = '{"email":"ps-oth@x.com"}';
select pg_temp.check((select public.job_sel_info('e2000000-0000-0000-0000-000000000002') ? 'error'), 'Saif (not on it) cannot see it');
do $$ begin update work_jobs set sel_place = 'x' where id = 'e2000000-0000-0000-0000-000000000004'; raise exception 'should fail'; exception when others then if sqlerrm = 'should fail' then raise; end if; end $$;
select pg_temp.check(true, 'nobody writes the selection columns by hand');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'place', 0, 0, 'M 5 › Kapoor', null) ? 'error'), 'someone else cannot add photos to Tushar''s selection');

-- the selector marks where they are; the editor is told and sees it
set request.jwt.claims = '{"email":"ps-sel@x.com"}';
select pg_temp.check((select (public.job_sel_info('e2000000-0000-0000-0000-000000000001') ->> 'can_set')::boolean), 'Tushar may add the photos');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'place', 0, 0, 'x', null) ->> 'error' like 'Pick the drive%'), 'a place needs a drive and folder');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'place', 412, 0, 'M 5 › Kapoor › Selected', 'RAW only') ? 'ok'), 'Tushar marks: on M 5 › Kapoor › Selected, 412 photos');
reset role;
select pg_temp.check((select status = 'rendered' and sel_by = 'ps-sel@x.com' and sel_files = 412 from work_jobs where id = 'e2000000-0000-0000-0000-000000000001'), 'the selection job turns Rendered (done)');
select pg_temp.check((select count(*) = 1 and min(kind) = 'sel' and min(note) like 'On M 5%' from job_notices where person = 'b2000000-0000-0000-0000-00000000000b'), 'Imran''s phone is told');
set role authenticated; set request.jwt.claims = '{"email":"ps-ed@x.com"}';
select pg_temp.check((select i ->> 'place' = 'M 5 › Kapoor › Selected' and (i ->> 'files')::int = 412 and i ->> 'note' = 'RAW only' from (select public.job_sel_info('e2000000-0000-0000-0000-000000000002') i) q), 'Imran sees where the 412 photos are');
reset role;

-- uploaded to Drive: the server puts the folder on the job (no sign-in), then the selector counts what arrived
set request.jwt.claims = '{"role":"service_role"}';
update work_jobs set sel_folder = 'FOLDER-sel-1' where id = 'e2000000-0000-0000-0000-000000000001';
set role authenticated; set request.jwt.claims = '{"email":"ps-sel@x.com"}';
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'drive', 100, 3000000000, null, null) ? 'ok'), 'after an upload the files are counted');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'drive', 20, 600000000, null, null) ? 'ok'), 'a second upload adds to it');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000001', 'clear', 0, 0, null, null) ? 'error'), 'only the studio clears a selection');
set request.jwt.claims = '{"email":"ps-ed@x.com"}';
select pg_temp.check((select i ->> 'folder' = 'FOLDER-sel-1' and (i ->> 'files')::int = 532 and (i ->> 'bytes')::bigint = 3600000000 from (select public.job_sel_info('e2000000-0000-0000-0000-000000000002') i) q), 'Imran sees the Drive folder and the count');
reset role;

-- the editor selects himself
set role authenticated; set request.jwt.claims = '{"email":"ps-mgr@x.com"}';
select pg_temp.check((select public.job_sel_link('e2000000-0000-0000-0000-000000000004', null, true) ? 'ok'), 'the manager sets "the editor selects himself" on the album job');
set request.jwt.claims = '{"email":"ps-oth@x.com"}';
select pg_temp.check((select (public.job_sel_info('e2000000-0000-0000-0000-000000000004') ->> 'mode') = 'self' and (public.job_sel_info('e2000000-0000-0000-0000-000000000004') ->> 'can_set')::boolean), 'Saif may add his own selection');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000004', 'place', 0, 0, 'Dibba 2 › Kapoor › Album picks', null) ? 'ok'), 'Saif marks his own selection');
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000002', 'place', 0, 0, 'Dibba 2 › x', null) ? 'error'), 'an editing job with a linked selection has none of its own');
reset role;
select pg_temp.check((select status = 'todo' from work_jobs where id = 'e2000000-0000-0000-0000-000000000004'), 'an editing job is not marked done by its selection');
select pg_temp.check((select count(*) = 0 from job_notices where person = 'c2000000-0000-0000-0000-00000000000c'), 'nobody is told about his own selection');
set role authenticated; set request.jwt.claims = '{"email":"ps-mgr@x.com"}';
select pg_temp.check((select public.job_sel_set('e2000000-0000-0000-0000-000000000004', 'clear', 0, 0, null, null) ? 'ok'), 'the manager clears it');
reset role;
select pg_temp.check((select sel_place is null and sel_at is null from work_jobs where id = 'e2000000-0000-0000-0000-000000000004'), 'cleared');
