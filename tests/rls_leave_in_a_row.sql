-- Test for supabase/091_leave_in_a_row.sql (after pg_stub, schema and all files to 068; loads 064, 065, 089, 091 itself).
\set ON_ERROR_STOP 1
\i supabase/064_att_fix_day.sql
\i supabase/065_manager_attendance.sql
\i supabase/089_att_rules_2027.sql
\i supabase/091_leave_in_a_row.sql
\i supabase/091_leave_in_a_row.sql
insert into members values ('o@x.com','owner',null,'Ravi',now()),('e@x.com','staff',null,'Emp',now()) on conflict do nothing;
-- weekly off = today's weekday, so today + 1 … today + 6 are working days (and today + 7, + 14 are offs)
insert into employees (email, name, monthly_salary, weekly_off) values ('e@x.com', 'Rishu', 20000, extract(dow from today_ist())::int) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
create or replace function pg_temp.err(q text) returns text language plpgsql as $$
begin execute q; return ''; exception when others then return sqlerrm; end $$;
grant execute on function pg_temp.err(text) to authenticated;

set role authenticated; set request.jwt.claims = '{"email":"e@x.com"}';
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, leave_type) values (''leave'', today_ist(), ''fever'', ''sick'')') like 'Leave must be asked at least a day before%', 'same-day leave (sick too) needs Emergency');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, reason, leave_type, emergency) values (''leave'', today_ist(), ''high fever'', ''sick'', true)') = '', 'same-day sick leave as an emergency is taken');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, day_to, reason) values (''leave'', today_ist() + 1, today_ist() + 1, ''x'')') = '', '1 day, asked the day before: taken');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, day_to, reason) values (''leave'', today_ist() + 3, today_ist() + 5, ''trip'')') like 'A leave of 3 to 5 days in a row needs 20 days notice%', '3 days in a row without 20 days notice: refused');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, day_to, reason) values (''leave'', today_ist() + 2, today_ist() + 3, ''x'')') like 'A leave of 3 to 5 days%', '2 days next to a leave already asked (today+1) = 3 in a row: refused');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, day_to, reason) values (''leave'', today_ist() + 8, today_ist() + 14, ''wedding'')') = '', '6 days in a row (the off day in between not counted): approval only, no 20 days notice');
select pg_temp.check(pg_temp.err('insert into att_requests (kind, day, day_to, reason) values (''leave'', today_ist() + 25, today_ist() + 27, ''trip'')') = '', '3 days in a row with 20+ days notice: taken');
select pg_temp.check(att_leave_stretch('e@x.com', today_ist() + 15, today_ist() + 15) = 7, 'a day after a weekly off next to that 6-day leave joins it (7 in a row)');
