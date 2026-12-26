-- Test for supabase/079_job_notices.sql (after all files to 068; loads 079 itself): a notice is queued when a job gets an editor.
\set ON_ERROR_STOP 1
\i supabase/079_job_notices.sql
\i supabase/079_job_notices.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;
insert into members values ('jn-mgr@x.com','manager',null,'Mgr',now()) on conflict do nothing;
insert into people (id, name, email, active) values
  ('a0000000-0000-0000-0000-00000000000a', 'Saif Edit', 'jn-saif@x.com', true),
  ('b0000000-0000-0000-0000-00000000000b', 'Imran Edit', 'jn-imran@x.com', true),
  ('c0000000-0000-0000-0000-00000000000c', 'Mgr Self', 'jn-mgr@x.com', true);
set role authenticated; set request.jwt.claims = '{"email":"jn-mgr@x.com"}';
insert into work_jobs (id, wedding_key, wedding_title, kind, title, assignee, due)
  values ('d0000000-0000-0000-0000-00000000000d', 'w:jn', 'Sharma Wedding', 'reel', 'Reel 2', 'a0000000-0000-0000-0000-00000000000a', '2027-01-05');
insert into work_jobs (id, wedding_key, wedding_title, kind) values ('e0000000-0000-0000-0000-00000000000e', 'w:jn', 'Sharma Wedding', 'trailer');
reset role;
select pg_temp.check((select count(*) = 1 and min(title) = 'Reel 2' and min(client) = 'Sharma Wedding' and min(due) = '2027-01-05' and min(by_email) = 'jn-mgr@x.com'
  from job_notices where job = 'd0000000-0000-0000-0000-00000000000d'), 'a new job with an editor queues one notice (title, client, due, who gave it)');
select pg_temp.check(not exists (select 1 from job_notices where job = 'e0000000-0000-0000-0000-00000000000e'), 'a job with nobody on it queues nothing');
set role authenticated; set request.jwt.claims = '{"email":"jn-mgr@x.com"}';
update work_jobs set assignee = 'b0000000-0000-0000-0000-00000000000b' where id = 'e0000000-0000-0000-0000-00000000000e';
update work_jobs set note = 'only a note', due = '2027-01-09' where id = 'e0000000-0000-0000-0000-00000000000e';
update work_jobs set assignee = 'b0000000-0000-0000-0000-00000000000b' where id = 'e0000000-0000-0000-0000-00000000000e';
reset role;
select pg_temp.check((select count(*) = 1 and min(person::text) = 'b0000000-0000-0000-0000-00000000000b' and min(title) = 'trailer' from job_notices where job = 'e0000000-0000-0000-0000-00000000000e'),
  'giving a job to an editor queues one notice; other edits and the same editor again queue nothing (no title → the kind)');
set role authenticated; set request.jwt.claims = '{"email":"jn-mgr@x.com"}';
update work_jobs set assignee = 'a0000000-0000-0000-0000-00000000000a' where id = 'e0000000-0000-0000-0000-00000000000e';
update work_jobs set assignee = 'c0000000-0000-0000-0000-00000000000c' where id = 'd0000000-0000-0000-0000-00000000000d';
update work_jobs set status = 'final' where id = 'e0000000-0000-0000-0000-00000000000e';
update work_jobs set assignee = 'b0000000-0000-0000-0000-00000000000b' where id = 'e0000000-0000-0000-0000-00000000000e';
reset role;
select pg_temp.check((select count(*) = 2 from job_notices where job = 'e0000000-0000-0000-0000-00000000000e'), 'moved to another editor: he is told; a finished job moved is not announced');
select pg_temp.check(not exists (select 1 from job_notices where person = 'c0000000-0000-0000-0000-00000000000c'), 'nobody is told about a job he gave himself');
set role authenticated; set request.jwt.claims = '{"email":"jn-saif@x.com"}';
do $$ begin perform 1 from job_notices; raise exception 'FAIL editors can read job_notices'; exception when insufficient_privilege then raise notice 'PASS nobody in the app can read the queue'; end $$;
reset role;
