-- Muto's app · Attendance for managers (15 Dec 2026, Ravi: "Show all tabs related to attendance to managers as well";
-- decided: managers see everything there, salaries included, and may approve / decline leave and corrections, correct a day,
-- and mark holidays). Run once, after 064_att_fix_day.sql. Safe to run again.
-- Stays with the admin only: advances, locking a month, payslips, employee setup (salary, timings), office settings.
-- A manager never decides his own request and never corrects his own day.

-- 1. reading: every attendance / salary table (is_payroll was admin + accountant)
create or replace function public.is_payroll() returns boolean
  language sql stable as $$ select coalesce(public.my_role() in ('owner', 'accountant', 'manager'), false) $$;

-- 1b. but NOT people's private details (address, UPI, ID): those stay admin + accountant + the person (as before 065)
drop policy if exists pp_select on public.people_private;
create policy pp_select on public.people_private for select to authenticated
  using (public.my_role() in ('owner', 'accountant') or person = public.my_person());

-- 2. requests: a manager decides leave and corrections (not advances, not his own); only status and reply change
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
  end if;
  if tg_op = 'UPDATE' then
    if not public.is_owner() then
      if public.my_role() <> 'manager' then raise exception 'Only the admin or a manager can decide requests.'; end if;
      if old.kind = 'advance' then raise exception 'Only Ravi decides advances.'; end if;
      if old.email = public.my_email() then raise exception 'You cannot decide your own request. Ask Ravi.'; end if;
      if old.status <> 'pending' then raise exception 'This request is already decided.'; end if;
      if new.status not in ('approved', 'declined') then raise exception 'Approve or decline it.'; end if;
      if old.day is distinct from new.day or old.day_to is distinct from new.day_to or old.kind is distinct from new.kind or old.email is distinct from new.email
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
        initcap(new.status) || ' by ' || case when public.is_owner() then 'admin' else 'manager' end || ': ' || new.kind || ' request of ' || coalesce((select name from public.employees where email = new.email), new.email)
        || coalesce(' for ' || to_char(new.day, 'DD Mon YYYY'), '') || coalesce(' · reply: ' || nullif(new.note, ''), ''));
    end if;
  end if;
  return new;
end $$;
drop policy if exists req_update on public.att_requests;
create policy req_update on public.att_requests for update to authenticated
  using (public.is_owner() or public.my_role() = 'manager') with check (public.is_owner() or public.my_role() = 'manager');

-- 3. holidays: the admin or a manager
drop policy if exists hol_write on public.holidays;
create policy hol_write on public.holidays for all to authenticated
  using (public.is_owner() or public.my_role() = 'manager') with check (public.is_owner() or public.my_role() = 'manager');

-- 4. correct a day (064's att_fix_day): the admin or a manager (not his own day); the log says who
create or replace function public.att_fix_day(p_email text, p_day date, p_set jsonb, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  e public.employees; k text; v text; n int := 0; parts text[] := '{}'; oldv text; t timestamptz; tin timestamptz;
  word jsonb := '{"in":"check-in","lunch_out":"lunch break","lunch_in":"back from lunch","out":"check-out"}';
  prev timestamptz; kk text;
begin
  if not (public.is_owner() or public.my_role() = 'manager') then return jsonb_build_object('error', 'Only the admin or a manager can correct attendance.'); end if;
  if not public.is_owner() and lower(p_email) = public.my_email() then return jsonb_build_object('error', 'You cannot correct your own attendance. Ask Ravi.'); end if;
  if coalesce(btrim(p_why), '') = '' then return jsonb_build_object('error', 'Write why you are correcting this day.'); end if;
  select * into e from public.employees where email = lower(p_email);
  if not found then return jsonb_build_object('error', 'This person is not on the employee list.'); end if;
  if p_day is null or p_day > public.today_ist() then return jsonb_build_object('error', 'Pick today or an earlier day.'); end if;
  if public.month_locked(p_day) then return jsonb_build_object('error', 'That month''s salary is already locked.'); end if;
  if p_set is null or jsonb_typeof(p_set) <> 'object' or p_set = '{}'::jsonb then return jsonb_build_object('error', 'Nothing to change.'); end if;
  for k, v in select key, coalesce(value #>> '{}', '') from jsonb_each(p_set) loop
    if k not in ('in', 'lunch_out', 'lunch_in', 'out') then return jsonb_build_object('error', 'Unknown entry: ' || k); end if;
    if v <> '' and v !~ '^([01]?\d|2[0-3]):[0-5]\d$' then return jsonb_build_object('error', 'Write the time like 19:30.'); end if;
  end loop;

  -- the check-in that will stand (to place a check-out after midnight on the next day)
  if p_set ? 'in' then tin := case when coalesce(p_set->>'in', '') = '' then null else (p_day + (p_set->>'in')::time)::timestamp at time zone 'Asia/Kolkata' end;
  else select at into tin from public.att_punch where email = e.email and day = p_day and kind = 'in' order by by_fix desc, at asc limit 1; end if;

  for k, v in select key, coalesce(value #>> '{}', '') from jsonb_each(p_set) loop
    select string_agg(to_char(at at time zone 'Asia/Kolkata', 'HH12:MI am'), ', ' order by at) into oldv
      from public.att_punch where email = e.email and day = p_day and kind = k;
    if v = '' then
      delete from public.att_punch where email = e.email and day = p_day and kind = k;
      if oldv is not null then parts := parts || ((word->>k) || ' ' || oldv || ' → removed'); n := n + 1; end if;
    else
      t := (p_day + v::time)::timestamp at time zone 'Asia/Kolkata';
      if k <> 'in' and tin is not null and t < tin then t := t + interval '1 day'; end if;   -- after midnight
      delete from public.att_punch where email = e.email and day = p_day and kind = k and by_fix;
      insert into public.att_punch (email, day, kind, at, by_fix) values (e.email, p_day, k, t, true);
      parts := parts || ((word->>k) || ' ' || coalesce(oldv, 'none') || ' → ' || to_char(t at time zone 'Asia/Kolkata', 'HH12:MI am'));
      n := n + 1;
    end if;
  end loop;

  -- the day must still run in order: check-in, lunch break, back from lunch, check-out
  prev := null;
  foreach kk in array array['in', 'lunch_out', 'lunch_in', 'out'] loop
    select at into t from public.att_punch where email = e.email and day = p_day and kind = kk
      order by by_fix desc, case when kk = 'out' then at end desc, at asc limit 1;
    if t is not null then
      if prev is not null and t < prev then raise exception 'The times are not in order (check-in, lunch, back from lunch, check-out). Nothing was changed.'; end if;
      prev := t;
    end if;
  end loop;

  if n > 0 then
    insert into public.att_log (by_email, what) values (public.my_email(),
      'Attendance corrected by ' || case when public.is_owner() then 'admin' else 'manager ' || public.my_email() end || ' for ' || e.name || ' on ' || to_char(p_day, 'DD Mon YYYY') || ': ' || array_to_string(parts, '; ') || ' · Why: ' || btrim(p_why));
  end if;
  return jsonb_build_object('ok', true, 'changed', n);
end $$;
revoke all on function public.att_fix_day(text, date, jsonb, text) from public, anon;
grant execute on function public.att_fix_day(text, date, jsonb, text) to authenticated;
