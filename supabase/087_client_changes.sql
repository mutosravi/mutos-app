-- 087 (2 Jan 2027, Ravi: "Clients are sharing changes request which I can see and can mark read but the editors I guess are
-- unable to see. Editors must see changes request with every details which clients shared on a job he was assigned for and
-- changes have come even after sent to client."). Run after 079 (and 044, 047). Safe to run again.
--
--   · client_requests.delivery / .job: a client's request can be about one of their photos & films. The client picks it on their
--     page ("Changes to photos / films" or "Ask for changes" on the service); the request is tied to that service and to its job
--     (work_jobs.delivery, else the client's job with the same title). The studio can tie any request (also older ones) to a job
--     with client_request_link(id, job), or untie it.
--   · The editor of that job sees every such request, with what the client wrote, the date and Muto's answer, on My work
--     (my_job_requests()), whatever the job's status: also after it was sent or marked final.
--   · The editor's phone is told (job_notices kind 'changes'; the same 5-minute run as new jobs).
--   · Reopening the job ("Changes asked", next round) stays with the studio.

alter table public.client_requests add column if not exists delivery uuid;
alter table public.client_requests add column if not exists job uuid;
alter table public.client_requests add column if not exists linked_by text;
alter table public.client_requests add column if not exists linked_at timestamptz;
create index if not exists client_requests_job on public.client_requests (job) where job is not null;

alter table public.job_notices add column if not exists kind text not null default 'new';
alter table public.job_notices add column if not exists note text;

-- the job that does a client's service: linked by the desk (047), else the client's job with the same title
create or replace function public.client_delivery_job(p_delivery uuid) returns uuid
  language sql stable security definer set search_path = public as $$
  select coalesce(
    (select j.id from public.work_jobs j where j.delivery = p_delivery order by (j.status = 'final'), j.created_at desc limit 1),
    (select j.id from public.work_jobs j join public.client_deliveries d on d.id = p_delivery
      where j.wedding_key = d.wedding_key and lower(trim(coalesce(nullif(j.title, ''), ''))) = lower(trim(d.title))
      order by (j.status = 'final'), j.created_at desc limit 1))
$$;
revoke all on function public.client_delivery_job(uuid) from public, anon, authenticated;

-- the client asks for something more, or for changes to one of their photos & films
create or replace function public.client_request(p_token uuid, p_what text, p_note text, p_delivery uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare l public.client_links; n int; nid uuid; d public.client_deliveries; what text := trim(coalesce(p_what, '')); jid uuid;
begin
  select * into l from public.client_links where token = p_token and active;
  if l.wedding_key is null then return jsonb_build_object('error', 'This page is not active. Please ask Muto''s.'); end if;
  if not (public.my_email() <> '' and public.my_email() = any(l.emails)) then return jsonb_build_object('error', 'Only the client''s registered Gmail can ask for a service.'); end if;
  if p_delivery is not null then
    select * into d from public.client_deliveries x where x.id = p_delivery and wedding_key = l.wedding_key and not coalesce(hidden, false);
    if d.id is null then return jsonb_build_object('error', 'Pick which of your photos & films this is about.'); end if;
    if length(trim(coalesce(p_note, ''))) < 5 then return jsonb_build_object('error', 'Write what you would like us to change.'); end if;
    what := 'Changes: ' || d.title;
    jid := public.client_delivery_job(d.id);
  end if;
  if length(what) < 2 then return jsonb_build_object('error', 'Pick what you would like.'); end if;
  select count(*) into n from public.client_requests where wedding_key = l.wedding_key and status in ('new', 'seen');
  if n >= 8 then return jsonb_build_object('error', 'Muto''s is still looking at your earlier requests. Please wait or call us.'); end if;
  insert into public.client_requests (wedding_key, what, note, by_email, delivery, job, linked_by, linked_at)
    values (l.wedding_key, left(what, 80), nullif(left(trim(coalesce(p_note, '')), 500), ''), public.my_email(), d.id, jid,
            case when jid is not null then 'client' end, case when jid is not null then now() end)
    returning client_requests.id into nid;
  return jsonb_build_object('ok', true, 'id', nid, 'job', jid is not null);
end $$;
revoke all on function public.client_request(uuid, text, text, uuid) from public, anon;
grant execute on function public.client_request(uuid, text, text, uuid) to authenticated;

-- pages opened before this update still call the 3-argument version
create or replace function public.client_request(p_token uuid, p_what text, p_note text) returns jsonb
  language sql security definer set search_path = public as $$ select public.client_request(p_token, p_what, p_note, null::uuid) $$;
revoke all on function public.client_request(uuid, text, text) from public, anon;
grant execute on function public.client_request(uuid, text, text) to authenticated;

-- admin / manager: tie a request to one of that client's jobs (the editor then sees it), or untie it (null)
create or replace function public.client_request_link(p_id uuid, p_job uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.client_requests; j public.work_jobs;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager can send a request to an editor.'); end if;
  select * into r from public.client_requests where id = p_id;
  if r.id is null then return jsonb_build_object('error', 'Unknown request.'); end if;
  if p_job is not null then
    select * into j from public.work_jobs where id = p_job;
    if j.id is null or j.wedding_key is distinct from r.wedding_key then return jsonb_build_object('error', 'That job is not for this client.'); end if;
    if j.assignee is null then return jsonb_build_object('error', 'Nobody is assigned to that job yet. Assign an editor first.'); end if;
  end if;
  update public.client_requests set job = p_job, linked_by = case when p_job is null then null else public.my_email() end,
         linked_at = case when p_job is null then null else now() end where id = p_id;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.client_request_link(uuid, uuid) from public, anon;
grant execute on function public.client_request_link(uuid, uuid) to authenticated;

-- the editor: every client request tied to a job assigned to me, with what the client wrote and Muto's answer
create or replace function public.my_job_requests() returns jsonb
  language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'job', r.job, 'what', r.what, 'note', r.note, 'status', r.status, 'reply', r.reply,
           'at', r.at, 'service', d.title, 'link', d.link) order by r.at desc), '[]'::jsonb)
    from public.client_requests r join public.work_jobs j on j.id = r.job left join public.client_deliveries d on d.id = r.delivery
   where public.my_person() is not null and j.assignee = public.my_person()
$$;
revoke all on function public.my_job_requests() from public, anon;
grant execute on function public.my_job_requests() to authenticated;

-- tell the editor's phone when a request reaches his job
create or replace function public.client_requests_notice_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare j public.work_jobs;
begin
  if new.job is null or new.status in ('done', 'declined') then return null; end if;
  if tg_op = 'UPDATE' and old.job is not distinct from new.job then return null; end if;
  select * into j from public.work_jobs where id = new.job;
  if j.id is null or j.assignee is null then return null; end if;
  insert into public.job_notices (job, person, title, client, due, by_email, kind, note)
    values (j.id, j.assignee, left(coalesce(nullif(j.title, ''), j.kind), 120), left(j.wedding_title, 120), j.due, nullif(lower(coalesce(public.my_email(), '')), ''),
            'changes', left(coalesce(new.note, new.what), 300));
  return null;
end $$;
drop trigger if exists client_requests_notice on public.client_requests;
create trigger client_requests_notice after insert or update of job on public.client_requests for each row execute function public.client_requests_notice_trg();
