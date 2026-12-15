-- Muto's app · The admin corrects a day's attendance himself (15 Dec 2026, Ravi: "How to edit attendance or in and out of staff?" → yes).
-- Run once, after 013_undo_punch.sql (any later file is fine). Safe to run again.
--
-- att_fix_day(email, day, set, why): ONLY the admin (role owner). `set` = { in | lunch_out | lunch_in | out: 'HH:MM' | '' }:
--   'HH:MM' = that entry becomes this time (India time; a check-out earlier than the check-in is after midnight, the next day),
--             saved as a correction (by_fix, wins over what was tapped, shown as "corrected"), earlier corrections of it removed;
--   ''      = that entry is removed for the day (taps and corrections), e.g. a lunch break tapped by mistake.
-- A reason is required; a locked salary month and future days are refused; the times must run in order.
-- One attendance-log line says who, whose day, old → new and why.
create or replace function public.att_fix_day(p_email text, p_day date, p_set jsonb, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  e public.employees; k text; v text; n int := 0; parts text[] := '{}'; oldv text; t timestamptz; tin timestamptz;
  word jsonb := '{"in":"check-in","lunch_out":"lunch break","lunch_in":"back from lunch","out":"check-out"}';
  prev timestamptz; kk text;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin can correct attendance.'); end if;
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
      'Attendance corrected by admin for ' || e.name || ' on ' || to_char(p_day, 'DD Mon YYYY') || ': ' || array_to_string(parts, '; ') || ' · Why: ' || btrim(p_why));
  end if;
  return jsonb_build_object('ok', true, 'changed', n);
end $$;
revoke all on function public.att_fix_day(text, date, jsonb, text) from public, anon;
grant execute on function public.att_fix_day(text, date, jsonb, text) to authenticated;
