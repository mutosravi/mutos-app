-- Test for supabase/087_client_changes.sql (after all files to 068; loads 069–079 and 087 itself):
-- a client's change request on a service reaches that job's editor (also after the job was sent), with a phone notice.
\set ON_ERROR_STOP 1
\i supabase/069_bill_requests.sql
\i supabase/070_coadmin_private_rates.sql
\i supabase/071_own_bill.sql
\i supabase/072_bill_expenses.sql
\i supabase/073_pay_bills.sql
\i supabase/074_work_deliveries.sql
\i supabase/075_client_priority.sql
\i supabase/076_bill_request_reopen.sql
\i supabase/077_pay_bill_cancel.sql
\i supabase/079_job_notices.sql
\i supabase/087_client_changes.sql
\i supabase/087_client_changes.sql
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;

insert into members values ('cc-mgr@x.com','manager',null,'Mgr',now()) on conflict do nothing;
insert into people (id, name, email, active) values
  ('a1000000-0000-0000-0000-00000000000a', 'Saif Edit', 'cc-saif@x.com', true),
  ('b1000000-0000-0000-0000-00000000000b', 'Imran Edit', 'cc-imran@x.com', true);
insert into client_links (token, wedding_key, title, emails) values ('21111111-1111-1111-1111-111111111111', 'w:cc', 'Kapoor', '{cc-fam@gmail.com}'),
  ('22222222-2222-2222-2222-222222222222', 'w:other', 'Other', '{cc-oth@gmail.com}');
insert into client_deliveries (id, wedding_key, title, status, link, sort) values
  ('d1000000-0000-0000-0000-000000000001', 'w:cc', 'Reel 1', 'delivered', 'https://x.com/r1', 0),
  ('d1000000-0000-0000-0000-000000000002', 'w:cc', 'Edited Photos', 'ready', 'https://x.com/p', 1),
  ('d1000000-0000-0000-0000-000000000003', 'w:cc', 'Team copy', 'ready', null, 2),
  ('d1000000-0000-0000-0000-000000000004', 'w:other', 'Reel 1', 'ready', null, 0);
update client_deliveries set hidden = true where id = 'd1000000-0000-0000-0000-000000000003';
set request.jwt.claims = '{"email":"cc-mgr@x.com"}';
insert into work_jobs (id, wedding_key, wedding_title, kind, title, assignee, status, delivery) values
  ('e1000000-0000-0000-0000-000000000001', 'w:cc', 'Kapoor', 'reel', 'Reel 1', 'a1000000-0000-0000-0000-00000000000a', 'sent', 'd1000000-0000-0000-0000-000000000001'),
  ('e1000000-0000-0000-0000-000000000002', 'w:cc', 'Kapoor', 'lr', 'Edited Photos', 'b1000000-0000-0000-0000-00000000000b', 'final', null),
  ('e1000000-0000-0000-0000-000000000003', 'w:cc', 'Kapoor', 'album', 'Album', null, 'todo', null);
delete from job_notices;
reset request.jwt.claims;

-- the client asks for changes on Reel 1 (job tied by work_jobs.delivery) and on Edited Photos (job found by the same title)
set role authenticated; set request.jwt.claims = '{"email":"cc-fam@gmail.com"}';
select pg_temp.check((select (public.client_request('21111111-1111-1111-1111-111111111111', 'x', 'Use the song we sent on WhatsApp', 'd1000000-0000-0000-0000-000000000001') ->> 'job')::boolean), 'a change request on Reel 1 is tied to its job');
select pg_temp.check((select public.client_request('21111111-1111-1111-1111-111111111111', 'x', 'Photo 112 softer', 'd1000000-0000-0000-0000-000000000002') ? 'ok'), 'a change request on Edited Photos is accepted');
select pg_temp.check((select public.client_request('21111111-1111-1111-1111-111111111111', 'x', 'ok', 'd1000000-0000-0000-0000-000000000001') ? 'error'), 'a change request needs a few words');
select pg_temp.check((select public.client_request('21111111-1111-1111-1111-111111111111', 'x', 'Please change', 'd1000000-0000-0000-0000-000000000003') ? 'error'), 'a team-only service cannot be picked');
select pg_temp.check((select public.client_request('21111111-1111-1111-1111-111111111111', 'x', 'Please change', 'd1000000-0000-0000-0000-000000000004') ? 'error'), 'another client''s service cannot be picked');
select pg_temp.check((select public.client_request('21111111-1111-1111-1111-111111111111', 'Extra album', 'Two more') ? 'ok'), 'the old 3-argument call still works');
reset role;
select pg_temp.check((select what = 'Changes: Reel 1' and job = 'e1000000-0000-0000-0000-000000000001' and linked_by = 'client' from client_requests where delivery = 'd1000000-0000-0000-0000-000000000001'), 'stored as "Changes: Reel 1" with the job');
select pg_temp.check((select job = 'e1000000-0000-0000-0000-000000000002' from client_requests where delivery = 'd1000000-0000-0000-0000-000000000002'), 'Edited Photos found its job by title (also a final job)');
select pg_temp.check((select count(*) = 2 from job_notices where kind = 'changes'), 'each editor''s phone gets a notice');
select pg_temp.check((select note = 'Use the song we sent on WhatsApp' and person = 'a1000000-0000-0000-0000-00000000000a' from job_notices where job = 'e1000000-0000-0000-0000-000000000001'), 'the notice carries what the client wrote');

-- the editor sees it, the other editor does not see his; the client table stays closed to editors
set role authenticated; set request.jwt.claims = '{"email":"cc-saif@x.com"}';
select pg_temp.check((select jsonb_array_length(public.my_job_requests()) = 1 and public.my_job_requests() -> 0 ->> 'note' = 'Use the song we sent on WhatsApp' and public.my_job_requests() -> 0 ->> 'service' = 'Reel 1'), 'Saif sees the Reel 1 request with the words and the service');
select pg_temp.check((select count(*) = 0 from client_requests), 'editors cannot read the whole request list');
select pg_temp.check((select public.client_request_link((select id from client_requests where what = 'Extra album'), 'e1000000-0000-0000-0000-000000000001') ? 'error'), 'an editor cannot tie requests');
reset role;

-- the manager ties the old-style request to a job: the editor then sees it and is told
set role authenticated; set request.jwt.claims = '{"email":"cc-mgr@x.com"}';
select pg_temp.check((select public.client_request_link((select id from client_requests where what = 'Extra album'), 'e1000000-0000-0000-0000-000000000003') ->> 'error' like 'Nobody is assigned%'), 'a job with no editor is refused');
select pg_temp.check((select public.client_request_link((select id from client_requests where what = 'Extra album'), 'e1000000-0000-0000-0000-000000000002') ? 'ok'), 'the manager sends the request to Imran''s job');
reset role;
select pg_temp.check((select count(*) = 2 from job_notices where kind = 'changes' and person = 'b1000000-0000-0000-0000-00000000000b'), 'Imran is told');
set role authenticated; set request.jwt.claims = '{"email":"cc-imran@x.com"}';
select pg_temp.check((select jsonb_array_length(public.my_job_requests()) = 2), 'Imran sees both requests on his job');
reset role;
set role authenticated; set request.jwt.claims = '{"email":"cc-mgr@x.com"}';
select pg_temp.check((select public.client_request_link((select id from client_requests where what = 'Extra album'), null) ? 'ok'), 'untie');
select pg_temp.check((select public.client_request_link((select id from client_requests where what = 'Extra album'), gen_random_uuid()) ? 'error'), 'an unknown job is refused');
reset role;
set role authenticated; set request.jwt.claims = '{"email":"cc-imran@x.com"}';
select pg_temp.check((select jsonb_array_length(public.my_job_requests()) = 1), 'after untying Imran sees one');
reset role;
