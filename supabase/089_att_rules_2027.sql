-- Muto's app · Attendance rules from 1 Jan 2027 (2 Jan 2027, Ravi). Run once, after 065_manager_attendance.sql. Safe to run again.
-- Leave requests: planned (asked at least 20 days before) or sick (today or later); same-day / late leave only with Emergency ticked,
-- which counts once the admin or a manager approves it. Pay rules (10:15 punch-in, 4th late = half day, early exit = half day,
-- 1 paid sick leave a month, carry forward, 5 leaves a year, double cut) are in public/payroll.js.
-- employees.end_time = the person's own end of day (check-out before it = half day); empty = start time + 8 h 45 min.

alter table public.att_requests add column if not exists leave_type text not null default 'planned';
alter table public.att_requests add column if not exists emergency boolean not null default false;
do $$ begin
  alter table public.att_requests add constraint att_requests_leave_type check (leave_type in ('planned', 'sick'));
exception when duplicate_object then null; end $$;
alter table public.employees add column if not exists end_time time;

create or replace function public.att_request_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare e public.employees; open_adv numeric;
begin
  if tg_op = 'INSERT' and not public.is_owner() then
    new.email := public.my_email(); new.status := 'pending'; new.decided_at := null; new.note := null; new.recovered := 0;
    select * into e from public.employees where email = new.email and active;
    if not found then raise exception 'You are not on the employee list.'; end if;
    if new.kind = 'advance' then
      if coalesce(new.amount, 0) <= 0 then raise exception 'Enter the amount.'; end if;
      select coalesce(sum(amount - recovered), 0) into open_adv from public.att_requests where email = new.email and kind = 'advance' and status in ('pending', 'approved');
      if open_adv + new.amount > e.monthly_salary then raise exception 'Advances can be up to one month''s salary (₹%). Available now: ₹%.', e.monthly_salary, greatest(e.monthly_salary - open_adv, 0); end if;
    end if;
    if new.kind in ('leave', 'fix') and new.day is null then raise exception 'Pick the date.'; end if;
    if new.kind in ('leave', 'fix') and public.month_locked(new.day) then raise exception 'That month''s salary is already locked.'; end if;
    -- 089 (rules from 1 Jan 2027): planned leave at least 20 days before; same day / late only as an emergency (the admin confirms by approving)
    if new.kind = 'leave' then
      new.leave_type := coalesce(new.leave_type, 'planned'); new.emergency := coalesce(new.emergency, false);
      if new.day_to is not null and new.day_to < new.day then raise exception '"To" is before "From".'; end if;
      if new.day >= date '2027-01-01' and not new.emergency then
        if new.leave_type = 'planned' and new.day < public.today_ist() + 20 then
          raise exception 'Leave must be asked at least 20 days before (for % or later). For an emergency, tick Emergency.', to_char(public.today_ist() + 20, 'DD Mon');
        end if;
        if new.leave_type = 'sick' and new.day < public.today_ist() then raise exception 'Sick leave for a past day: tick Emergency and write what happened.'; end if;
      end if;
      if new.emergency and length(btrim(coalesce(new.reason, ''))) < 5 then raise exception 'Write what the emergency is.'; end if;
    end if;
  end if;
  if tg_op = 'UPDATE' then
    if not public.is_owner() then
      if public.my_role() <> 'manager' then raise exception 'Only the admin or a manager can decide requests.'; end if;
      if old.kind = 'advance' then raise exception 'Only Ravi decides advances.'; end if;
      if old.email = public.my_email() then raise exception 'You cannot decide your own request. Ask Ravi.'; end if;
      if old.status <> 'pending' then raise exception 'This request is already decided.'; end if;
      if new.status not in ('approved', 'declined') then raise exception 'Approve or decline it.'; end if;
      if old.day is distinct from new.day or old.day_to is distinct from new.day_to or old.kind is distinct from new.kind or old.email is distinct from new.email
         or old.leave_type is distinct from new.leave_type or old.emergency is distinct from new.emergency
         or old.fix_kind is distinct from new.fix_kind or old.fix_time is distinct from new.fix_time or old.half is distinct from new.half
         or old.amount is distinct from new.amount or old.per_month is distinct from new.per_month or old.recovered is distinct from new.recovered
      then raise exception 'A manager can only approve or decline.'; end if;
      if old.kind in ('leave', 'fix') and public.month_locked(old.day) then raise exception 'That month''s salary is already locked.'; end if;
    end if;
    if new.status <> old.status then new.decided_at := now(); end if;
    -- an approved correction becomes a check-in entry
    if new.kind = 'fix' and new.status = 'approved' and old.status <> 'approved' then
      insert into public.att_punch (email, day, kind, at, by_fix)
      values (new.email, new.day, new.fix_kind, ((new.day + new.fix_time)::timestamp at time zone 'Asia/Kolkata'), true);
    end if;
    if new.status <> old.status then
      insert into public.att_log (by_email, what) values (public.my_email(),
        initcap(new.status) || ' by ' || case when public.is_owner() then 'admin' else 'manager' end || ': ' || case when new.kind = 'leave' then case when new.emergency then 'emergency ' else '' end || coalesce(new.leave_type, 'planned') || ' leave' else new.kind end || ' request of ' || coalesce((select name from public.employees where email = new.email), new.email)
        || coalesce(' for ' || to_char(new.day, 'DD Mon YYYY'), '') || coalesce(' · reply: ' || nullif(new.note, ''), ''));
    end if;
  end if;
  return new;
end $$;
