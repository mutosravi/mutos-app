-- Muto's app · "New job for you" on the editor's phone (26 Dec 2026, Ravi: "Notify editors when a job is assigned").
-- Run once, after 007_work_desk.sql (any later file is fine). Safe to run again.
--
-- Whenever a job gets an editor (a new job with an assignee, or a job given to another editor), this trigger queues a notice.
-- The desk asks the server (/api/notify-jobs) to send queued notices at once; the 5-minute run sends anything left over.
-- One message per editor: "New job: Reel 2 · Sharma" or "3 new jobs for you". Finished jobs (final) are not announced,
-- and nobody is told about a job they gave to themselves.

create table if not exists public.job_notices (
  id         bigserial primary key,
  job        uuid not null,
  person     uuid not null,
  title      text,
  client     text,
  due        date,
  by_email   text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  result     text
);
create index if not exists job_notices_unsent on public.job_notices (created_at) where sent_at is null;
alter table public.job_notices enable row level security;
revoke all on public.job_notices from anon, authenticated;   -- only the server reads and sends them

create or replace function public.work_jobs_notice_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare me text := lower(coalesce(public.my_email(), '')); who text;
begin
  if new.assignee is null or new.status = 'final' then return null; end if;
  if tg_op = 'UPDATE' and old.assignee is not distinct from new.assignee then return null; end if;
  select lower(coalesce(email, '')) into who from public.people where id = new.assignee;
  if who <> '' and who = me then return null; end if;   -- gave it to himself
  insert into public.job_notices (job, person, title, client, due, by_email)
    values (new.id, new.assignee, left(coalesce(nullif(new.title, ''), new.kind), 120), left(new.wedding_title, 120), new.due, nullif(me, ''));
  return null;
end $$;
drop trigger if exists work_jobs_notice on public.work_jobs;
create trigger work_jobs_notice after insert or update of assignee on public.work_jobs for each row execute function public.work_jobs_notice_trg();
