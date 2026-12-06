-- Test for supabase/060_copy_chains.sql (after pg_stub, schema and all files up to 059, WITH 060).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
insert into drives (name, kind, size_label) values ('M 2', 'SSD', '2 TB'), ('NAS', 'NAS', '40 TB'), ('SC HDD', 'HDD', '1 TB'), ('Other', 'HDD', '1 TB');
insert into drive_items (drive, title, what, path) select id, 'SC Srivastava · Haldi', 'raw', 'SC Srivastava/Haldi' from drives where name = 'M 2';
insert into drive_items (drive, title, what, path, from_item) select (select id from drives where name = 'NAS'), title, 'backup', 'Backup/SC Srivastava/Haldi', id from drive_items where title = 'SC Srivastava · Haldi' and what = 'raw';
insert into drive_items (drive, title, what, path, from_item) select (select id from drives where name = 'SC HDD'), title, 'backup', 'SC Srivastava/Haldi', id from drive_items where drive = (select id from drives where name = 'NAS');
insert into drive_items (drive, title, what, path) select id, 'Someone else · Haldi', 'raw', 'X' from drives where name = 'Other';
create temp view ln as select d.name dn, i.id from drive_items i join drives d on d.id = i.drive;
select pg_temp.check((select count(*) from drive_line_family((select id from ln where dn = 'M 2'))) = 2, 'M 2''s line: its family is the NAS copy AND the HDD copy made from the NAS copy');
select pg_temp.check(drive_line_has_copy((select id from ln where dn = 'M 2'), array[(select id from ln where dn = 'NAS')]), 'deleting M 2 and NAS together: the HDD copy still counts, so M 2 is not the last copy');
select pg_temp.check(not drive_line_has_copy((select id from ln where dn = 'M 2'), array[(select id from ln where dn = 'NAS'), (select id from ln where dn = 'SC HDD')]), '… with NAS and HDD both going, M 2 IS the last copy');
update drive_items set removed_at = now(), removed_why = 'deleted' where id = (select id from ln where dn = 'NAS');
select pg_temp.check(drive_line_has_copy((select id from ln where dn = 'M 2'), '{}'), 'the NAS copy deleted later: M 2 and the HDD are still copies of each other (the link goes through the removed line)');
select pg_temp.check(drive_line_has_copy((select id from ln where dn = 'SC HDD'), '{}'), '… seen from the HDD too');
select pg_temp.check(not drive_line_has_copy((select id from ln where dn = 'Other'), '{}'), 'an unrelated line on another drive is not a copy');
