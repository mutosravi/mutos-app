-- 067 (17 Dec 2026, Ravi: "How can I build a system to download directly on NAS?" … "NAS is in my office and I am at home" … DS923+).
-- Run after 008 (any later file fine; safe to run again).
-- "Send to NAS" in the Downloader: the job waits here; the Muto's NAS helper (a small container on the office Synology, public/nas/)
-- asks the Worker for the next job (/api/nas/next, with its own key), downloads the files straight onto the NAS and reports progress
-- (/api/nas/progress). The app only reads this table; changes go through the functions below (admin / manager), the helper's
-- changes through the Worker (service key).

create table if not exists public.nas_jobs (
  id          uuid primary key default gen_random_uuid(),
  link        text not null check (link ~* '^https://(drive|docs)\.google\.com/' and length(link) <= 2000),
  name        text not null check (length(name) between 1 and 200),
  what        text not null default 'all' check (what in ('all', 'photos', 'videos')),
  path        text not null default '' check (length(path) <= 300),   -- folder inside the NAS download folder
  state       text not null default 'queued' check (state in ('queued', 'run', 'paused', 'stopped', 'done', 'part', 'error')),
  want        text check (want in ('pause', 'stop')),                  -- asked from the app while it runs
  count       int not null default 0,
  total       bigint not null default 0,
  bytes       bigint not null default 0,
  done        int not null default 0,
  already     int not null default 0,
  failed      jsonb not null default '[]',
  err         text,
  cur         text,
  speed       bigint not null default 0,
  by_email    text not null,
  created_at  timestamptz not null default now(),
  started_at  timestamptz,
  finished_at timestamptz,
  beat_at     timestamptz,                                             -- the helper's last report
  cleared     boolean not null default false,
  registered  jsonb                                                    -- { drive, path } once on the Drive register
);
create index if not exists nas_jobs_open on public.nas_jobs (created_at) where not cleared;
alter table public.nas_jobs enable row level security;
drop policy if exists nas_select on public.nas_jobs;
create policy nas_select on public.nas_jobs for select to authenticated using (public.is_staff());
revoke all on public.nas_jobs from anon, authenticated;
grant select on public.nas_jobs to authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then grant all on public.nas_jobs to service_role; end if; end $$;

-- a folder inside the NAS download folder: "Clients/Sharma/Vendor" (no "..", no leading / trailing slashes)
create or replace function public.nas_path(p text) returns text language sql immutable as $$
  select coalesce(array_to_string(array(
    select trim(s) from unnest(string_to_array(replace(coalesce(p, ''), '\', '/'), '/')) s
    where trim(s) <> '' and trim(s) not in ('.', '..')), '/'), '')
$$;

create or replace function public.nas_job_add(p_link text, p_name text, p_what text default 'all', p_path text default '') returns jsonb
  language plpgsql security definer set search_path = public as $$
declare id uuid; n int;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager can send downloads to the NAS.'); end if;
  if coalesce(p_link, '') !~* '^https://(drive|docs)\.google\.com/' then return jsonb_build_object('error', 'This is not a Google Drive link.'); end if;
  if length(trim(coalesce(p_name, ''))) = 0 then return jsonb_build_object('error', 'The download has no name.'); end if;
  if coalesce(p_what, 'all') not in ('all', 'photos', 'videos') then return jsonb_build_object('error', 'Pick everything, only photos or only videos.'); end if;
  if coalesce(p_path, '') ~ '(^|/)\.\.(/|$)' then return jsonb_build_object('error', 'A folder name cannot be "..".'); end if;
  select count(*) into n from public.nas_jobs where state in ('queued', 'run');
  if n >= 50 then return jsonb_build_object('error', 'There are already 50 downloads waiting for the NAS. Let some finish first.'); end if;
  insert into public.nas_jobs (link, name, what, path, by_email)
    values (trim(p_link), left(trim(p_name), 200), coalesce(p_what, 'all'), left(public.nas_path(p_path), 300), public.my_email())
    returning nas_jobs.id into id;
  return jsonb_build_object('ok', true, 'id', id);
end $$;

-- the app's buttons: pause / resume / stop / clear
create or replace function public.nas_job_set(p_id uuid, p_action text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare j public.nas_jobs;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager.'); end if;
  select * into j from public.nas_jobs where id = p_id for update;
  if not found then return jsonb_build_object('error', 'Unknown download.'); end if;
  if p_action = 'pause' then
    if j.state = 'run' then update public.nas_jobs set want = 'pause' where id = p_id;
    elsif j.state = 'queued' then update public.nas_jobs set state = 'paused' where id = p_id;
    else return jsonb_build_object('error', 'This download is not running.'); end if;
  elsif p_action = 'stop' then
    if j.state = 'run' then update public.nas_jobs set want = 'stop' where id = p_id;
    elsif j.state in ('queued', 'paused') then update public.nas_jobs set state = 'stopped', want = null where id = p_id;
    else return jsonb_build_object('error', 'This download has already ended.'); end if;
  elsif p_action = 'resume' then
    if j.state in ('paused', 'stopped', 'error', 'part') then update public.nas_jobs set state = 'queued', want = null, err = null, cleared = false where id = p_id;
    else return jsonb_build_object('error', 'This download is ' || case j.state when 'run' then 'already running' when 'queued' then 'already waiting for the NAS' else 'finished' end || '.'); end if;
  elsif p_action = 'clear' then
    if j.state in ('run', 'queued') then return jsonb_build_object('error', 'Stop it first, then clear it.'); end if;
    update public.nas_jobs set cleared = true where id = p_id;
  else return jsonb_build_object('error', 'Unknown action.'); end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.nas_job_registered(p_id uuid, p_reg jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or a manager.'); end if;
  update public.nas_jobs set registered = p_reg where id = p_id;
  if not found then return jsonb_build_object('error', 'Unknown download.'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.nas_job_add(text, text, text, text), public.nas_job_set(uuid, text), public.nas_job_registered(uuid, jsonb) from public, anon;
grant execute on function public.nas_job_add(text, text, text, text), public.nas_job_set(uuid, text), public.nas_job_registered(uuid, jsonb) to authenticated;

-- live updates for the ⬇ panel
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'nas_jobs') then
    alter publication supabase_realtime add table public.nas_jobs;
  end if;
end $$;
