-- Muto's app · Leave in a row (2 Jan 2027, Ravi: no yearly total; 1–2 days any day before; 3–5 days in a row = 20 days notice, once a
-- year (a 2nd long leave can be approved but every day is cut double); more than 5 in a row = approval only, days after the 5th cut
-- double, sick included; a weekly off / holiday in between joins the days). Run once, after 089_att_rules_2027.sql. Safe to run again.
-- The pay side is in public/payroll.js (stretches, RULES27).

-- leave days in a row around a request: its own working days (not the weekly off, not a holiday for them) plus leave already asked
-- (pending / approved) right next to it, with only offs / holidays in between
create or replace function public.att_leave_stretch(p_email text, p_from date, p_to date, p_half boolean default false) returns numeric
  language plpgsql stable security definer set search_path = public as $$
declare e public.employees; d date; n numeric := 0; k int;
  free boolean; lv boolean;
begin
  select * into e from public.employees where email = lower(p_email);
  if not found then return 0; end if;
  for d in select generate_series(p_from, least(p_to, p_from + 60), interval '1 day')::date loop
    if extract(dow from d) <> e.weekly_off and not exists (select 1 from public.holidays h where h.day = d and (h.only_for is null or e.email = any(h.only_for))) then n := n + 1; end if;
  end loop;
  if p_half and p_from = p_to and n > 0 then n := 0.5; end if;
  foreach k in array array[-1, 1] loop
    d := case when k < 0 then p_from - 1 else p_to + 1 end;
    for i in 1..60 loop
      free := extract(dow from d) = e.weekly_off or exists (select 1 from public.holidays h where h.day = d and (h.only_for is null or e.email = any(h.only_for)));
      lv := exists (select 1 from public.att_requests r where r.email = e.email and r.kind = 'leave' and r.status in ('pending', 'approved') and d between r.day and coalesce(r.day_to, r.day));
      if lv and not free then n := n + coalesce((select case when r.half then 0.5 else 1 end from public.att_requests r where r.email = e.email and r.kind = 'leave' and r.status in ('pending', 'approved') and d between r.day and coalesce(r.day_to, r.day) limit 1), 1);
      elsif not free then exit; end if;
      d := d + k;
    end loop;
  end loop;
  return n;
end $$;
revoke all on function public.att_leave_stretch(text, date, date, boolean) from public, anon;
grant execute on function public.att_leave_stretch(text, date, date, boolean) to authenticated;

create or replace function public.att_request_rules() returns trigger language plpgsql security definer set search_path = public as $$
declare e public.employees; open_adv numeric; n numeric;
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
    -- 091 (Ravi, 2 Jan 2027): leave asked at least a day before (same day / past only as an emergency); a stretch of 3 to 5 leave
    -- days in a row (weekly off / holiday in between joins; next to leave already asked counts too) needs 20 days notice; longer: approval only
    if new.kind = 'leave' then
      new.leave_type := coalesce(new.leave_type, 'planned'); new.emergency := coalesce(new.emergency, false);
      if new.day_to is not null and new.day_to < new.day then raise exception '"To" is before "From".'; end if;
      if new.day >= date '2027-01-01' and not new.emergency then
        if new.day <= public.today_ist() then
          raise exception 'Leave must be asked at least a day before. For an emergency today, tick Emergency and write what happened.';
        end if;
        n := public.att_leave_stretch(new.email, new.day, coalesce(new.day_to, new.day), new.half);
        if n >= 3 and n <= 5 and new.day < public.today_ist() + 20 then
          raise exception 'A leave of 3 to 5 days in a row needs 20 days notice (for % or later). For an emergency, tick Emergency.', to_char(public.today_ist() + 20, 'DD Mon');
        end if;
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
