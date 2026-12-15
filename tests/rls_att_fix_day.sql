-- Test for supabase/064_att_fix_day.sql (after pg_stub, schema and all files to 063; loads 064 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Mgr',now()),('a@x.com','accountant',null,'Acc',now()),('e@x.com','staff',null,'Emp',now()) on conflict do nothing;
insert into employees (email, name, monthly_salary) values ('e@x.com', 'Rishu', 20000) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.t(k text, d date) returns text language sql as $$
  select to_char(at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') from att_punch where email = 'e@x.com' and day = d and kind = k order by by_fix desc, at desc limit 1 $$;
grant execute on function pg_temp.t(text, date) to authenticated;
-- yesterday: in 10:05, lunch out 13:00 (tapped by mistake), out 14:02 (tapped by mistake instead of the evening)
insert into att_punch (email, day, kind, at) values
  ('e@x.com', today_ist() - 1, 'in', ((today_ist() - 1) + time '10:05')::timestamp at time zone 'Asia/Kolkata'),
  ('e@x.com', today_ist() - 1, 'lunch_out', ((today_ist() - 1) + time '13:00')::timestamp at time zone 'Asia/Kolkata'),
  ('e@x.com', today_ist() - 1, 'out', ((today_ist() - 1) + time '14:02')::timestamp at time zone 'Asia/Kolkata');

set role authenticated;
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"19:30"}', 'left late')) ->> 'error' like 'Only the admin%', 'a manager cannot correct attendance');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"19:30"}', 'left late')) ? 'error', 'the accountant cannot either');
set request.jwt.claims = '{"email":"e@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"19:30"}', 'left late')) ? 'error', 'the employee cannot correct his own day');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"19:30"}', '  ')) ->> 'error' like 'Write why%', 'a reason is required');
select pg_temp.check((att_fix_day('e@x.com', today_ist() + 1, '{"out":"19:30"}', 'x')) ? 'error', 'a future day is refused');
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"7:30 pm"}', 'x')) ->> 'error' like 'Write the time%', 'a badly written time is refused');
select pg_temp.check((att_fix_day('nobody@x.com', today_ist() - 1, '{"out":"19:30"}', 'x')) ? 'error', 'someone not on the employee list is refused');

select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"19:30","lunch_out":""}', 'forgot to check out, lunch tapped by mistake')) ->> 'changed' = '2', 'the admin sets the check-out and removes the lunch break');
reset role;
select pg_temp.check(pg_temp.t('out', today_ist() - 1) = to_char(today_ist() - 1, 'YYYY-MM-DD') || ' 19:30', 'the check-out is now 19:30');
select pg_temp.check((select by_fix from att_punch where email = 'e@x.com' and day = today_ist() - 1 and kind = 'out' order by by_fix desc limit 1), 'it is saved as a correction (shows "corrected", wins over the tap)');
select pg_temp.check(not exists (select 1 from att_punch where email = 'e@x.com' and day = today_ist() - 1 and kind = 'lunch_out'), 'the lunch break is gone');
select pg_temp.check((select count(*) from att_log where by_email = 'o@x.com' and what like 'Attendance corrected by admin for Rishu on %check-out 02:02 pm → 07:30 pm%lunch break 01:00 pm → removed%Why: forgot to check out%') = 1, 'one attendance-log line: whose day, old → new, why');

-- changing it again replaces the earlier correction (a later fix never hides behind an older, later time)
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"18:00"}', 'it was 6 pm')) ->> 'ok' = 'true', 'the admin changes it again');
reset role;
select pg_temp.check((select count(*) from att_punch where email = 'e@x.com' and day = today_ist() - 1 and kind = 'out' and by_fix) = 1 and pg_temp.t('out', today_ist() - 1) like '% 18:00', 'only the newest correction stays (18:00)');

-- after midnight
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 1, '{"out":"01:15"}', 'event ran late')) ->> 'ok' = 'true', 'a check-out at 1:15 am is accepted');
reset role;
select pg_temp.check(pg_temp.t('out', today_ist() - 1) = to_char(today_ist(), 'YYYY-MM-DD') || ' 01:15', 'and placed after midnight (the next day)');

-- out of order is refused and nothing changes
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
do $$ begin perform att_fix_day('e@x.com', today_ist() - 1, '{"lunch_in":"09:00"}', 'x'); raise exception 'FAIL out of order accepted'; exception when others then if sqlerrm like 'FAIL%' then raise; end if; raise notice 'PASS times out of order are refused (%)', sqlerrm; end $$;
reset role;
select pg_temp.check(not exists (select 1 from att_punch where email = 'e@x.com' and day = today_ist() - 1 and kind = 'lunch_in'), 'nothing was saved from the refused change');

-- a day with no taps at all (forgot to check in and out)
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 2, '{"in":"10:00","out":"19:00"}', 'phone was dead')) ->> 'changed' = '2', 'a day with no taps gets a check-in and a check-out');
reset role;
select pg_temp.check(pg_temp.t('in', today_ist() - 2) like '% 10:00' and pg_temp.t('out', today_ist() - 2) like '% 19:00', 'both are there');

-- a locked salary month is refused
insert into payroll_runs (month, status, locked_at) values (to_char(today_ist() - 40, 'YYYY-MM'), 'locked', now()) on conflict (month) do update set status = 'locked';
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((att_fix_day('e@x.com', today_ist() - 40, '{"in":"10:00"}', 'x')) ->> 'error' like '%locked%', 'a locked salary month cannot be changed');
reset role;
select 'ALL ATTENDANCE FIX CHECKS PASSED';
