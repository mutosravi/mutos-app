-- 084: mark a day by hand, or give relief (30 Dec 2026, Ravi: "I can mark half day, absent, on shoot, present, etc. and vice
-- versa. I can give relief from Late, half day, etc. So originally it shows same but relieved by Ravi, Tushar, etc.").
-- att_marks: one active mark per person and day (older ones stay, cancelled, as history).
--   set_status = present / half / absent / shoot / leave → the day counts as that (payroll.js), shown "marked by <name>"
--   relief     = the day keeps what it was (Late 40 min, Half day, Short day, No check-out) but is paid as a full day and
--                a late does not count towards "3 lates = ½ day", shown "relieved by <name>"
-- att_mark_day(email, day, status, relief, why) = admin / co-admin / managers (never on their own day), not a future day,
-- not a locked salary month, reason required; status null + relief false = back to normal. Every change goes in att_log.
-- Run after 065 (any later file fine). Safe to run again.

create table if not exists public.att_marks (
  id           uuid primary key default gen_random_uuid(),
  email        text not null,
  day          date not null,
  set_status   text check (set_status in ('present', 'half', 'absent', 'shoot', 'leave')),
  relief       boolean not null default false,
  why          text not null check (length(why) between 1 and 200),
  by_email     text not null,
  by_name      text not null,
  created_at   timestamptz not null default now(),
  cancelled_at timestamptz,
  cancelled_by text
);
create index if not exists att_marks_day on public.att_marks (email, day) where cancelled_at is null;
alter table public.att_marks enable row level security;
drop policy if exists att_marks_select on public.att_marks;
create policy att_marks_select on public.att_marks for select to authenticated using (email = public.my_email() or public.is_payroll());
revoke all on public.att_marks from anon, authenticated;
grant select on public.att_marks to authenticated;

create or replace function public.att_mark_day(p_email text, p_day date, p_status text, p_relief boolean, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare e text := lower(trim(coalesce(p_email, ''))); emp public.employees; who text; old public.att_marks; what text;
begin
  if not (public.is_owner() or public.my_role() = 'manager') then return jsonb_build_object('error', 'Only the admin or a manager can mark attendance.'); end if;
  if not public.is_owner() and e = public.my_email() then return jsonb_build_object('error', 'You cannot mark your own attendance. Ask Ravi.'); end if;
  select * into emp from public.employees where email = e;
  if not found then return jsonb_build_object('error', 'This person is not on the attendance list.'); end if;
  if p_day is null or p_day > public.today_ist() then return jsonb_build_object('error', 'Pick a day up to today.'); end if;
  if emp.joined is not null and p_day < emp.joined then return jsonb_build_object('error', emp.name || ' had not joined yet on that day.'); end if;
  if public.month_locked(p_day) then return jsonb_build_object('error', 'That month''s salary is already locked.'); end if;
  if p_status is not null and p_status not in ('present', 'half', 'absent', 'shoot', 'leave') then return jsonb_build_object('error', 'Pick present, half day, absent, on shoot or paid leave.'); end if;
  if p_status is not null and coalesce(p_relief, false) then return jsonb_build_object('error', 'Pick a new status OR relief, not both.'); end if;
  if length(trim(coalesce(p_why, ''))) = 0 then return jsonb_build_object('error', 'Write why.'); end if;
  select * into old from public.att_marks where email = e and day = p_day and cancelled_at is null order by created_at desc limit 1;
  if p_status is null and not coalesce(p_relief, false) and old.id is null then return jsonb_build_object('error', 'This day has no mark to remove.'); end if;
  if old.id is not null and old.set_status is not distinct from p_status and old.relief = coalesce(p_relief, false) then
    return jsonb_build_object('error', 'This day is already marked like that.'); end if;
  who := coalesce((select name from public.people where email = public.my_email() limit 1),
                  (select display_name from public.members where email = public.my_email()), public.my_email());
  update public.att_marks set cancelled_at = now(), cancelled_by = public.my_email() where email = e and day = p_day and cancelled_at is null;
  if p_status is not null or coalesce(p_relief, false) then
    insert into public.att_marks (email, day, set_status, relief, why, by_email, by_name)
    values (e, p_day, p_status, coalesce(p_relief, false), left(trim(p_why), 200), public.my_email(), who);
  end if;
  what := case when p_status is not null then 'marked ' || replace(p_status, 'half', 'half day')
               when coalesce(p_relief, false) then 'relief given' else 'back to normal' end;
  insert into public.att_log (by_email, what) values (public.my_email(),
    'Attendance of ' || emp.name || ' on ' || to_char(p_day, 'DD Mon YYYY') || ': ' || what || ' by ' || who || ' · Why: ' || left(trim(p_why), 200));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.att_mark_day(text, date, text, boolean, text) from public, anon;
grant execute on function public.att_mark_day(text, date, text, boolean, text) to authenticated;
