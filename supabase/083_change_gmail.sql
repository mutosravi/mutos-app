-- 083: change a person's Gmail everywhere at once (29 Dec 2026, Ravi: "I changed Vaseem's gmail id in people but it is
-- still showing his past id in attendance and he cant see attendance option").
-- Attendance, salary and the login are kept by Gmail (employees, att_punch, att_requests, payslips, salary_payments,
-- holidays, draft payroll, members, phone sign-ups), so changing it on People alone left them on the old Gmail.
-- change_gmail(old, new) moves all of them to the new Gmail. Only the real admin (or the SQL editor).
-- Locked salary months stay exactly as they were locked (their saved rows keep the old Gmail; nothing reads them by Gmail).
-- Run after 070 (any later file fine). Safe to run again.

create or replace function public.change_gmail(p_old text, p_new text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare o text := lower(trim(coalesce(p_old, ''))); n text := lower(trim(coalesce(p_new, '')));
  mo public.members; mn public.members; c jsonb := '{}'::jsonb; k int;
begin
  if coalesce(current_setting('request.jwt.claims', true), '') <> '' and not public.is_true_owner() then
    return jsonb_build_object('error', 'Only the admin can change a Gmail.'); end if;
  if o = '' or n = '' then return jsonb_build_object('error', 'Write both the old and the new Gmail.'); end if;
  if n !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return jsonb_build_object('error', 'Check the new Gmail: ' || n); end if;
  if o = n then return jsonb_build_object('error', 'The old and new Gmail are the same.'); end if;

  -- the new Gmail must not already belong to someone else
  if exists (select 1 from public.employees where email = n) then
    return jsonb_build_object('error', n || ' is already on the attendance list. Remove that entry first.'); end if;
  if exists (select 1 from public.people where email = n) and exists (select 1 from public.people where email = o) then
    return jsonb_build_object('error', n || ' already belongs to another person on People.'); end if;
  select * into mo from public.members where email = o;
  select * into mn from public.members where email = n;
  if mn.email is not null and mo.email is not null and not (mn.role = 'staff' and mn.person_key is null) then
    return jsonb_build_object('error', n || ' already has its own login (' || mn.role || '). Remove it in Team logins first.'); end if;
  if mo.role = 'owner' then return jsonb_build_object('error', 'The admin''s own Gmail cannot be changed here.'); end if;

  -- from the SQL editor there is no sign-in: act as the admin so the attendance rules (att_request_rules) let the move through
  if coalesce(current_setting('request.jwt.claims', true), '') = '' then
    perform set_config('request.jwt.claims', jsonb_build_object('email', (select email from public.members where role = 'owner' limit 1))::text, true);
  end if;

  update public.people set email = n where email = o; get diagnostics k = row_count; c := c || jsonb_build_object('people', k);
  update public.employees set email = n where email = o; get diagnostics k = row_count; c := c || jsonb_build_object('attendance', k);
  update public.att_punch set email = n where email = o; get diagnostics k = row_count; c := c || jsonb_build_object('taps', k);
  update public.att_requests set email = n where email = o; get diagnostics k = row_count; c := c || jsonb_build_object('requests', k);
  update public.payslips set email = n where email = o; get diagnostics k = row_count; c := c || jsonb_build_object('payslips', k);
  if to_regclass('public.salary_payments') is not null then
    execute 'update public.salary_payments set email = $2 where email = $1' using o, n; get diagnostics k = row_count; c := c || jsonb_build_object('salary_paid', k);
  end if;
  update public.holidays set only_for = array_replace(only_for, o, n), ask_in = array_replace(ask_in, o, n)
   where (o = any(coalesce(only_for, '{}')) or o = any(ask_in)) and not public.month_locked(day);
  update public.payroll_runs set data = jsonb_set(data, '{adjust}', (data->'adjust') - o || jsonb_build_object(n, data->'adjust'->o))
   where status = 'draft' and data->'adjust' ? o;

  -- the login: keep the old login's role and crew link; a plain staff login made for the new Gmail is replaced
  if mo.email is not null then
    if mn.email is not null then delete from public.members where email = n; end if;
    update public.members set email = n where email = o;
    c := c || jsonb_build_object('login', mo.role);
  elsif mn.email is null and exists (select 1 from public.people where email = n and active) then
    insert into public.members (email, role, display_name) select n, 'staff', name from public.people where email = n limit 1;
    c := c || jsonb_build_object('login', 'staff (new)');
  end if;
  update public.push_subs set person_key = 'email:' || n where person_key = 'email:' || o;

  insert into public.att_log (by_email, what)
  values (coalesce(public.my_email(), 'sql editor'), 'Gmail changed: ' || o || ' → ' || n || ' (' || c::text || ')');
  return jsonb_build_object('ok', true, 'moved', c);
end $$;
revoke all on function public.change_gmail(text, text) from public, anon;
grant execute on function public.change_gmail(text, text) to authenticated;
