-- Test for supabase/080_review_notices.sql (after all files to 068; loads 080 itself): the studio is told when an editor finishes work.
\set ON_ERROR_STOP 1
\i supabase/080_review_notices.sql
\i supabase/080_review_notices.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;
insert into members values ('rn-mgr@x.com','manager',null,'Mgr',now()), ('rn-ed@x.com','staff',null,'Saif',now()) on conflict do nothing;
insert into people (id, name, email, active) values ('a1000000-0000-0000-0000-00000000000a', 'Saif Edit', 'rn-ed@x.com', true);
set request.jwt.claims = '{"email":"rn-mgr@x.com"}';
insert into work_jobs (id, wedding_key, wedding_title, kind, title, assignee) values
  ('d1000000-0000-0000-0000-00000000000d', 'w:rn', 'Sharma Wedding', 'reel', 'Reel 2', 'a1000000-0000-0000-0000-00000000000a'),
  ('e1000000-0000-0000-0000-00000000000e', 'w:rn', 'Sharma Wedding', 'album', null, 'a1000000-0000-0000-0000-00000000000a'),
  ('f1000000-0000-0000-0000-00000000000f', 'w:rn', 'Sharma Wedding', 'trailer', 'Trailer', 'a1000000-0000-0000-0000-00000000000a');
set role authenticated; set request.jwt.claims = '{"email":"rn-ed@x.com"}';
select job_handover('d1000000-0000-0000-0000-00000000000d', 'https://drive.google.com/file/d/x/view', null, 'done');
update work_jobs set status = 'editing' where id = 'e1000000-0000-0000-0000-00000000000e';
update work_jobs set status = 'rendered', progress = 100 where id = 'e1000000-0000-0000-0000-00000000000e';
update work_jobs set progress = 90 where id = 'e1000000-0000-0000-0000-00000000000e';
reset role;
select pg_temp.check((select count(*) = 1 and min(kind) = 'handover' and min(title) = 'Reel 2' and min(client) = 'Sharma Wedding' and min(editor) = 'Saif Edit'
  from review_notices where job = 'd1000000-0000-0000-0000-00000000000d'), 'an editor''s handover queues one "ready to check" notice (with his name)');
select pg_temp.check((select count(*) = 1 and min(kind) = 'rendered' and min(title) = 'album' from review_notices where job = 'e1000000-0000-0000-0000-00000000000e'),
  'marking a job Rendered queues one notice; starting it or other edits queue nothing (no title → the kind)');
set role authenticated; set request.jwt.claims = '{"email":"rn-mgr@x.com"}';
select job_handover('f1000000-0000-0000-0000-00000000000f', 'https://drive.google.com/file/d/y/view', null, 'by the manager');
reset role;
select pg_temp.check(not exists (select 1 from review_notices where job = 'f1000000-0000-0000-0000-00000000000f'), 'work handed over by a manager is not announced');
set role authenticated; set request.jwt.claims = '{"email":"rn-ed@x.com"}';
do $$ begin perform 1 from review_notices; raise exception 'FAIL editors can read review_notices'; exception when insufficient_privilege then raise notice 'PASS nobody in the app can read the queue'; end $$;
reset role;
