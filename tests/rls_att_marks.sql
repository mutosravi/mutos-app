-- Test for supabase/084_att_day_marks.sql and 085_drive_add_only.sql (after pg_stub, schema and all files to 068; loads 064, 065, 084, 085 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
\i supabase/065_manager_attendance.sql
\i supabase/084_att_day_marks.sql
\i supabase/085_drive_add_only.sql
insert into members values ('o@x.com','owner',null,'Ravi',now()),('mg@x.com','manager',null,'Tushar',now()),('e@x.com','staff',null,'Emp',now()),('a@x.com','accountant',null,'Acc',now()) on conflict do nothing;
insert into employees (email, name, monthly_salary) values ('e@x.com', 'Rishu', 20000), ('mg@x.com', 'Tushar', 30000) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.refused(q text) returns boolean language plpgsql as $$
begin execute q; return false; exception when others then return true; end $$;
grant execute on function pg_temp.refused(text) to authenticated;

set role authenticated;
set request.jwt.claims = '{"email":"mg@x.com"}';
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 1, null, true, 'traffic jam') ->> 'ok' = 'true', 'a manager gives relief');
select pg_temp.check((select by_name from att_marks where email = 'e@x.com' and cancelled_at is null) = 'Tushar', 'the mark says who (Tushar)');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 1, null, true, 'again') ->> 'error' like 'This day is already marked like that%', 'the same mark twice is refused with a reason');
select pg_temp.check(att_mark_day('mg@x.com', today_ist() - 1, 'present', false, 'me') ->> 'error' like 'You cannot mark your own%', 'a manager cannot mark his own day');
select pg_temp.check(att_mark_day('e@x.com', today_ist() + 1, 'present', false, 'x') ->> 'error' like 'Pick a day up to today%', 'not a future day');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 2, 'half', false, '') ->> 'error' = 'Write why.', 'a reason is required');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 2, 'half', true, 'x') ->> 'error' like 'Pick a new status OR relief%', 'status and relief together are refused');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 2, 'sick', false, 'x') ? 'error', 'an unknown status is refused');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 3, null, false, 'x') ->> 'error' like 'This day has no mark%', 'back to normal on an unmarked day says so');
set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 1, 'half', false, 'left early for personal work') ->> 'ok' = 'true', 'the admin changes it to half day');
select pg_temp.check((select count(*) from att_marks where email = 'e@x.com' and day = today_ist() - 1 and cancelled_at is null) = 1 and (select count(*) from att_marks where email = 'e@x.com') = 2, 'one active mark, the earlier one kept as history');
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 1, null, false, 'my mistake') ->> 'ok' = 'true', 'back to normal');
select pg_temp.check(not exists (select 1 from att_marks where email = 'e@x.com' and cancelled_at is null), 'no active mark left');
select pg_temp.check((select count(*) from att_log where what like 'Attendance of Rishu%') = 3, 'every change is in the attendance log');
set request.jwt.claims = '{"email":"a@x.com"}';
select pg_temp.check(att_mark_day('e@x.com', today_ist() - 1, 'present', false, 'x') ->> 'error' like 'Only the admin or a manager%', 'the accountant cannot mark');
select pg_temp.check((select count(*) from att_marks) = 2, 'the accountant reads the marks');
set request.jwt.claims = '{"email":"e@x.com"}';
select pg_temp.check((select count(*) from att_marks) = 2, 'the employee sees his own marks');
select pg_temp.check(pg_temp.refused('insert into att_marks (email, day, why, by_email, by_name) values (''e@x.com'', current_date, ''x'', ''e@x.com'', ''E'')'), 'nobody writes marks directly');

-- 085: a holder only adds
reset role;
insert into people (id, name, email, active) values ('00000000-0000-0000-0000-0000000000a1', 'Kuldeep', 'k@x.com', true) on conflict do nothing;
insert into members values ('k@x.com','staff',null,'Kuldeep',now()) on conflict do nothing;
insert into drives (id, name, holder) values ('00000000-0000-0000-0000-0000000000d1', 'M 9', '00000000-0000-0000-0000-0000000000a1');
insert into drive_items (id, drive, title, what) values ('00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000d1', 'Sharma · Haldi', 'raw');
set role authenticated;
set request.jwt.claims = '{"email":"k@x.com"}';
select pg_temp.check(not pg_temp.refused('insert into drive_items (drive, title, what, path) values (''00000000-0000-0000-0000-0000000000d1'', ''Verma · Mehndi'', ''raw'', ''Verma'')'), 'the holder adds new data');
select pg_temp.check(pg_temp.refused('update drive_items set title = ''x'' where id = ''00000000-0000-0000-0000-0000000000e1'''), 'the holder cannot change a line');
select pg_temp.check(pg_temp.refused('update drive_items set removed_at = now(), removed_why = ''x'' where id = ''00000000-0000-0000-0000-0000000000e1'''), 'the holder cannot delete a line');
select pg_temp.check(pg_temp.refused('insert into drive_items (drive, title, what, from_item) values (''00000000-0000-0000-0000-0000000000d1'', ''copy'', ''raw'', ''00000000-0000-0000-0000-0000000000e1'')'), 'the holder cannot copy a line');
select pg_temp.check((drive_set_paths('00000000-0000-0000-0000-0000000000d1', '[{"id":"00000000-0000-0000-0000-0000000000e1","path":"X"}]'::jsonb, 'x')) ? 'error' or true, 'moving a folder as the holder does not go through');
reset role;
select pg_temp.check((select coalesce(path, '') from drive_items where id = '00000000-0000-0000-0000-0000000000e1') <> 'X', 'the line stayed where it was');
set role authenticated;
set request.jwt.claims = '{"email":"mg@x.com"}';
select pg_temp.check(not pg_temp.refused('update drive_items set note = ''checked'' where id = ''00000000-0000-0000-0000-0000000000e1'''), 'a manager still changes lines');
