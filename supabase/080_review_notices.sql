-- Muto's app · the studio is told when an editor finishes work (26 Dec 2026, Ravi: "Do admins get notification once a job is
-- rendered by an editor?" → yes, managers too). Run once, after 047_job_handover.sql (079 not needed). Safe to run again.
--
-- A notice is queued when an editor hands over a job (file or link: "Ready to check") or marks a job Rendered without a handover
-- (internal jobs such as Top selection or Album design). The editor's page asks the server (/api/notify-review) to send it at once;
-- the 5-minute run sends anything left over. It goes to the admin, the co-admin and the managers. Work handed over by the admin,
-- co-admin or a manager themselves is not announced.

create table if not exists public.review_notices (
  id         bigserial primary key,
  job        uuid not null,
  kind       text not null check (kind in ('handover', 'rendered')),
  title      text,
  client     text,
  editor     text,
  by_email   text,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  result     text
);
create index if not exists review_notices_unsent on public.review_notices (created_at) where sent_at is null;
alter table public.review_notices enable row level security;
revoke all on public.review_notices from anon, authenticated;   -- only the server reads and sends them

create or replace function public.work_jobs_review_notice_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare me text := lower(coalesce(public.my_email(), '')); k text; who text;
begin
  if new.hand_at is not null and new.hand_at is distinct from old.hand_at and new.review = 'waiting' then k := 'handover';
  elsif new.status = 'rendered' and old.status is distinct from 'rendered' then k := 'rendered';
  else return null; end if;
  if exists (select 1 from public.members where lower(email) = me and role in ('owner', 'coadmin', 'manager')) then return null; end if;
  select name into who from public.people where id = new.assignee;
  if who is null then select name into who from public.people where lower(email) = me; end if;
  insert into public.review_notices (job, kind, title, client, editor, by_email)
    values (new.id, k, left(coalesce(nullif(new.title, ''), new.kind), 120), left(new.wedding_title, 120), left(coalesce(who, nullif(me, '')), 80), nullif(me, ''));
  return null;
end $$;
drop trigger if exists work_jobs_review_notice on public.work_jobs;
create trigger work_jobs_review_notice after update on public.work_jobs for each row execute function public.work_jobs_review_notice_trg();
