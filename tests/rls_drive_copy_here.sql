-- Test for supabase/068_drive_copy_here.sql (after pg_stub, schema and every file up to 067, then 068).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('shrey@x.com','crew','shrey','Shrey',now()) on conflict do nothing;
update people set email = 'shrey@x.com' where name = 'Shrey';
insert into people (name, email) values ('Ravi', 'o@x.com'), ('Manager', 'm@x.com');
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into drives (name, kind, size_label) values ('M 7', 'SSD', '2 TB'), ('Dibba 9', 'HDD', '4 TB');
insert into drive_items (drive, title, what, path, files, size_label) values
  ((select id from drives where name = 'M 7'), 'Gupta · Haldi', 'raw', 'Gupta/Haldi', 812, '120 GB'),
  ((select id from drives where name = 'M 7'), 'Gupta · Haldi cine', 'raw', 'Gupta/Haldi/Cine', 90, '300 GB'),
  ((select id from drives where name = 'Dibba 9'), 'Other', 'raw', 'Gupta', 1, '1 GB');
set role authenticated; set request.jwt.claims = '{"email":"shrey@x.com"}';
select pg_temp.check((drive_copy_here((select id from drives where name = 'M 7'), (select jsonb_agg(jsonb_build_object('id', id, 'path', 'X')) from drive_items where title like 'Gupta%'))) ? 'error', 'someone without the drive cannot copy on it');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((drive_copy_here((select id from drives where name = 'M 7'), jsonb_build_array(jsonb_build_object('id', (select id from drive_items where title = 'Gupta · Haldi'), 'path', 'Gupta/Haldi')))) ? 'error', 'a copy into the folder it is already in is refused');
select pg_temp.check((drive_copy_here((select id from drives where name = 'M 7'), jsonb_build_array(jsonb_build_object('id', (select id from drive_items where title = 'Other'), 'path', 'Y')))) ? 'error', 'a line from another drive is refused');
select pg_temp.check((drive_copy_here((select id from drives where name = 'M 7'), (select jsonb_agg(jsonb_build_object('id', id, 'path', case when title like '%cine' then '' else 'Spare/Haldi' end)) from drive_items where title like 'Gupta%'))) ? 'error'
  and (select count(*) from drive_items where path like 'Spare%') = 0, 'all or nothing: one line without a folder → nothing copied');
select set_config('t.r', drive_copy_here((select id from drives where name = 'M 7'),
  (select jsonb_agg(jsonb_build_object('id', id, 'path', 'Archive/' || path)) from drive_items where title like 'Gupta%'))::text, false);
select pg_temp.check((current_setting('t.r')::jsonb ->> 'done') = '2', 'two lines copied in one go');
select pg_temp.check((select count(*) from drive_items where drive = (select id from drives where name = 'M 7') and removed_at is null) = 4, 'the originals stay; 4 lines on M 7 now');
select pg_temp.check((select string_agg(c.path || '|' || c.what || '|' || c.files || '|' || c.size_label, ',' order by c.title) from drive_items c join drive_items o on o.id = c.from_item where c.drive = o.drive)
  = 'Archive/Gupta/Haldi|raw|812|120 GB,Archive/Gupta/Haldi/Cine|raw|90|300 GB', 'copies keep folder, type, files and size, linked to the original (from_item)');
reset role;
select pg_temp.check(not drive_line_has_copy((select id from drive_items where title = 'Gupta · Haldi' and path = 'Gupta/Haldi'), '{}'::uuid[]), 'a copy on the same drive is not a backup (still the only copy)');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check(exists (select 1 from drive_log where drive = (select id from drives where name = 'M 7') and what like 'Copied Gupta to another folder on this drive (not a backup) (2 items,%'), 'one line in the drive history');
reset role;
select set_config('mutos.quiet', '1', false); update drives set holder = (select id from people where name = 'Shrey') where name = 'M 7'; select set_config('mutos.quiet', '', false);
set role authenticated; set request.jwt.claims = '{"email":"shrey@x.com"}';
select pg_temp.check((drive_copy_here((select id from drives where name = 'M 7'), jsonb_build_array(jsonb_build_object('id', (select id from drive_items where title = 'Gupta · Haldi' and path = 'Gupta/Haldi'), 'path', 'Mine'))) ->> 'ok') = 'true', 'whoever holds the drive can copy on it');
reset role;
