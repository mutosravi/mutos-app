-- 088 (2 Jan 2027, Ravi: "One person selects photos to be edited which needs to be assigned though app only and whichever photos
-- he selects can be uploaded on that job which goes to client's folder in drive and it must be linked to edited photos job. Once
-- edited photos job is assigned to someone, he can easily see and download those selected photos."; decided: linking by hand;
-- sometimes the editor selects himself; RAW files are fine; the selector or admin / manager upload; both "upload" and "mark where it
-- is" (a drive in the register)). Run after 079 (047 for the job columns it uses). Safe to run again.
--
--   · A selection is a job of kind 'top' (shown as "Photo selection"), assigned like any job.
--   · Any other job (Edited Photos / LR edit, album …) can take its photos from a selection: work_jobs.sel_job (picked by hand by the
--     admin / a manager with job_sel_link) — or sel_self: the editor of that job selects himself, on his own job.
--   · The selection itself sits on the job where it was done (the 'top' job, or the editing job in sel_self mode):
--       sel_folder (Google Drive folder made by the app: Muto's deliveries › client › Selected for editing › job), sel_files, sel_bytes,
--       or sel_place (where it is: "M 5 › Sharma › Selected", a drive in the register), sel_at, sel_by, sel_note.
--     job_sel_set(job, …) = the person the job is assigned to, or the admin / a manager. A 'top' job turns Rendered (= done).
--   · job_sel_info(job) = for the editing job's editor, the selector and the studio: where the selected photos are, and who may add them.
--     The Worker uses it for the upload folder (/api/deliver/sel-*) and for "Download all" (/api/dl/list { job }).
--   · The editing job's editor is told on his phone when the selection is ready (job_notices kind 'sel').

alter table public.work_jobs add column if not exists sel_job uuid;
alter table public.work_jobs add column if not exists sel_self boolean not null default false;
alter table public.work_jobs add column if not exists sel_folder text;
alter table public.work_jobs add column if not exists sel_files int;
alter table public.work_jobs add column if not exists sel_bytes bigint;
alter table public.work_jobs add column if not exists sel_place text;
alter table public.work_jobs add column if not exists sel_note text;
alter table public.work_jobs add column if not exists sel_at timestamptz;
alter table public.work_jobs add column if not exists sel_by text;
create index if not exists work_jobs_sel_job on public.work_jobs (sel_job) where sel_job is not null;

alter table public.job_notices add column if not exists kind text not null default 'new';
alter table public.job_notices add column if not exists note text;

-- nobody writes the selection columns by hand: only the functions below (inside mutos.sel) and the server (no sign-in)
create or replace function public.work_jobs_sel_guard() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('mutos.sel', true), '') = '1' or coalesce(current_setting('request.jwt.claims', true), '') = ''
     or coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb ->> 'role' = 'service_role' then return new; end if;
  if tg_op = 'INSERT' then
    if new.sel_job is not null or new.sel_self or new.sel_folder is not null or new.sel_place is not null or new.sel_at is not null then
      if not public.is_staff() then raise exception 'Only the admin or a manager can link a photo selection.'; end if;
    end if;
    return new;
  end if;
  if row(new.sel_folder, new.sel_files, new.sel_bytes, new.sel_place, new.sel_note, new.sel_at, new.sel_by)
     is distinct from row(old.sel_folder, old.sel_files, old.sel_bytes, old.sel_place, old.sel_note, old.sel_at, old.sel_by) then
    raise exception 'Add the selected photos with Upload or Mark where they are.';
  end if;
  if row(new.sel_job, new.sel_self) is distinct from row(old.sel_job, old.sel_self) and not public.is_staff() then
    raise exception 'Only the admin or a manager can link a photo selection.';
  end if;
  return new;
end $$;
drop trigger if exists work_jobs_sel_guard on public.work_jobs;
create trigger work_jobs_sel_guard before insert or update on public.work_jobs for each row execute function public.work_jobs_sel_guard();

-- the job that holds the selection for a job (itself for a 'top' job or sel_self, else its linked selection)
create or replace function public.job_sel_source(p_job uuid) returns uuid
  language sql stable security definer set search_path = public as $$
  select case when j.kind = 'top' or j.sel_self then j.id else j.sel_job end from public.work_jobs j where j.id = p_job
$$;
revoke all on function public.job_sel_source(uuid) from public, anon, authenticated;

-- admin / manager: which selection a job takes its photos from: a Photo selection job of the same client, the editor himself, or none
create or replace function public.job_sel_link(p_job uuid, p_sel uuid, p_self boolean) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare j public.work_jobs; s public.work_jobs;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager can link a photo selection.'); end if;
  select * into j from public.work_jobs where id = p_job;
  if j.id is null then return jsonb_build_object('error', 'Unknown job.'); end if;
  if j.kind = 'top' then return jsonb_build_object('error', 'This job is the photo selection itself. Link it from the editing job.'); end if;
  if p_sel is not null then
    select * into s from public.work_jobs where id = p_sel;
    if s.id is null or s.kind <> 'top' then return jsonb_build_object('error', 'Pick a Photo selection job.'); end if;
    if s.wedding_key is distinct from j.wedding_key then return jsonb_build_object('error', 'That photo selection is for another client.'); end if;
  end if;
  perform set_config('mutos.sel', '1', true);
  update public.work_jobs set sel_job = p_sel, sel_self = coalesce(p_self, false) and p_sel is null where id = p_job;
  perform set_config('mutos.sel', '', true);
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.job_sel_link(uuid, uuid, boolean) from public, anon;
grant execute on function public.job_sel_link(uuid, uuid, boolean) to authenticated;

-- where a job's selected photos are, for whoever may see them (editor of the job, the selector, the studio)
create or replace function public.job_sel_info(p_job uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare j public.work_jobs; s public.work_jobs; me uuid := public.my_person(); src uuid; sees boolean; sets boolean; who text;
begin
  select * into j from public.work_jobs where id = p_job;
  if j.id is null then return jsonb_build_object('error', 'Unknown job.'); end if;
  src := public.job_sel_source(p_job);
  if src is not null then select * into s from public.work_jobs where id = src; end if;
  sees := public.is_desk() or (me is not null and (j.assignee = me or s.assignee = me
          or exists (select 1 from public.work_jobs x where x.sel_job = p_job and x.assignee = me)));
  if not sees then return jsonb_build_object('error', 'Only the people on this job can see its selected photos.'); end if;
  sets := s.id is not null and (public.is_staff() or (me is not null and s.assignee = me));
  select name into who from public.people where id = s.assignee;
  return jsonb_build_object('job', j.id, 'kind', j.kind, 'client', j.wedding_title, 'wedding_key', j.wedding_key,
    'mode', case when j.kind = 'top' then 'top' when j.sel_self then 'self' when j.sel_job is not null then 'job' else null end,
    'src', s.id, 'src_title', coalesce(nullif(s.title, ''), case when s.kind = 'top' then 'Photo selection' else s.kind end), 'src_status', s.status,
    'selector', who, 'folder', s.sel_folder, 'files', s.sel_files, 'bytes', s.sel_bytes, 'place', s.sel_place, 'note', s.sel_note,
    'at', s.sel_at, 'by', s.sel_by, 'can_set', coalesce(sets, false),
    'for', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'title', coalesce(nullif(x.title, ''), x.kind), 'editor', p.name) order by x.created_at)
                     from public.work_jobs x left join public.people p on p.id = x.assignee where x.sel_job = s.id), '[]'::jsonb));
end $$;
revoke all on function public.job_sel_info(uuid) from public, anon;
grant execute on function public.job_sel_info(uuid) to authenticated;

-- add the selected photos: p_mode 'drive' (after an upload: the server already put the folder on the job; adds the files),
-- 'place' (where they are on a drive), or 'clear' (admin / manager: start again)
create or replace function public.job_sel_set(p_job uuid, p_mode text, p_files int, p_bytes bigint, p_place text, p_note text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare j public.work_jobs; me uuid := public.my_person(); mail text := lower(coalesce(public.my_email(), '')); x record;
begin
  select * into j from public.work_jobs where id = p_job;
  if j.id is null then return jsonb_build_object('error', 'Unknown job.'); end if;
  if not (j.kind = 'top' or j.sel_self) then return jsonb_build_object('error', 'This job has no photo selection of its own. Use its Photo selection job.'); end if;
  if not (public.is_staff() or (me is not null and j.assignee = me)) then return jsonb_build_object('error', 'Only the person doing this selection, the admin or a manager can add the photos.'); end if;
  perform set_config('mutos.sel', '1', true);
  if p_mode = 'clear' then
    if not public.is_staff() then perform set_config('mutos.sel', '', true); return jsonb_build_object('error', 'Only the admin or a manager can clear a selection.'); end if;
    update public.work_jobs set sel_folder = null, sel_files = null, sel_bytes = null, sel_place = null, sel_note = null, sel_at = null, sel_by = null where id = p_job;
    perform set_config('mutos.sel', '', true);
    return jsonb_build_object('ok', true);
  elsif p_mode = 'drive' then
    if j.sel_folder is null then perform set_config('mutos.sel', '', true); return jsonb_build_object('error', 'Nothing was uploaded for this selection yet.'); end if;
    update public.work_jobs set sel_files = coalesce(sel_files, 0) + greatest(0, least(coalesce(p_files, 0), 1000000)),
           sel_bytes = coalesce(sel_bytes, 0) + greatest(0, coalesce(p_bytes, 0)),
           sel_note = coalesce(nullif(left(trim(coalesce(p_note, '')), 300), ''), sel_note), sel_at = now(), sel_by = mail where id = p_job;
  elsif p_mode = 'place' then
    if length(trim(coalesce(p_place, ''))) < 3 then perform set_config('mutos.sel', '', true); return jsonb_build_object('error', 'Pick the drive and folder where the selected photos are.'); end if;
    update public.work_jobs set sel_place = left(trim(p_place), 300), sel_files = case when p_files > 0 then p_files else sel_files end,
           sel_note = coalesce(nullif(left(trim(coalesce(p_note, '')), 300), ''), sel_note), sel_at = now(), sel_by = mail where id = p_job;
  else
    perform set_config('mutos.sel', '', true); return jsonb_build_object('error', 'Upload the photos or mark where they are.');
  end if;
  perform set_config('mutos.sel', '', true);
  if j.kind = 'top' and j.status in ('todo', 'editing', 'changes') then update public.work_jobs set status = 'rendered' where id = p_job; end if;
  -- the editors who take their photos from this selection are told (not the person who added them)
  for x in select w.id, w.assignee, w.title, w.kind, w.wedding_title, w.due from public.work_jobs w
            where w.assignee is not null and (w.sel_job = p_job or (w.id = p_job and w.sel_self)) and w.status <> 'final' loop
    if x.assignee is distinct from me then
      insert into public.job_notices (job, person, title, client, due, by_email, kind, note)
        values (x.id, x.assignee, left(coalesce(nullif(x.title, ''), x.kind), 120), left(x.wedding_title, 120), x.due, nullif(mail, ''), 'sel',
                case when p_mode = 'place' then 'On ' || left(trim(p_place), 200) else coalesce(p_files, 0) || ' photos on Google Drive' end);
    end if;
  end loop;
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.job_sel_set(uuid, text, int, bigint, text, text) from public, anon;
grant execute on function public.job_sel_set(uuid, text, int, bigint, text, text) to authenticated;
