-- Test for supabase/057_strict_backups.sql (after pg_stub, schema and all files up to 056, WITH 057).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('shrey@x.com','crew','shrey','Shrey',now()) on conflict do nothing;
update people set email = 'shrey@x.com' where name = 'Shrey';
insert into people (name, email) values ('Ravi', 'o@x.com'), ('Manager', 'm@x.com');
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into drives (name, kind, size_label) values ('M 2', 'SSD', '2 TB'), ('NAS', 'NAS', '40 TB');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into cards (code) values ('C01'), ('C02'), ('C03');
select card_give(array(select id from cards order by code), (select id from people where name = 'Shrey'));
set request.jwt.claims = '{"email":"shrey@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
select card_use(id, true, 'e1', 'Jaunpur Wedding', 'Jaunpur', 'video', 'traditional', null, null) from cards where code in ('C01', 'C02');
select card_use(id, true, 'e1', 'Jaunpur Wedding', 'Jaunpur', 'photo', 'candid', null, null) from cards where code = 'C03';
select card_use(id, true, 'e2', 'Jaunpur Haldi', 'Jaunpur', 'photo', 'candid', null, null) from cards where code = 'C03';
select card_give(array(select id from cards order by code), null);
set request.jwt.claims = '{"email":"m@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
-- two different cards, same function and style, the OLD way (same name): C01 on NAS, C02 on M 2
select card_copy((select id from cards where code = 'C01'), (select id from drives where name = 'NAS'), 'Jaunpur/Wedding', 300, '200 GB', '[{"title":"Jaunpur · Wedding (Video traditional)"}]');
select card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'M 2'), 'Jaunpur Events', 280, '190 GB', '[{"title":"Jaunpur · Wedding (Video traditional)"}]');
reset role;
select pg_temp.check(not drive_line_has_copy((select id from drive_items where drive = (select id from drives where name = 'M 2')), '{}'), 'a line on another drive with only the same name is NOT a copy');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
-- a real backup of C02 on NAS
select card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'NAS'), 'Backup/Jaunpur', 280, '190 GB', '[{"title":"Jaunpur · Wedding (Video traditional)"}]');
reset role;
select pg_temp.check(drive_line_has_copy((select id from drive_items where drive = (select id from drives where name = 'M 2')), '{}'), 'the second copy of the same card (C02 on NAS) IS a copy');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
-- a backup made from the line
select set_config('t.l', (select id::text from drive_items where drive = (select id from drives where name = 'NAS') and path = 'Jaunpur/Wedding'), false);
reset role;
select pg_temp.check(not drive_line_has_copy(current_setting('t.l')::uuid, '{}'), 'C01 on NAS alone: no copy');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
reset role;
insert into drive_items (drive, title, what, from_item) values ((select id from drives where name = 'M 2'), 'Jaunpur · Wedding (Video traditional)', 'backup', current_setting('t.l')::uuid);
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
reset role;
select pg_temp.check(drive_line_has_copy(current_setting('t.l')::uuid, '{}'), 'a line backed up from it (from_item) IS a copy');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
-- the card number on new lines; moving a note keeps it
select card_copy((select id from cards where code = 'C03'), (select id from drives where name = 'M 2'), 'Jaunpur', 900, '60 GB', '[{"title":"Jaunpur · Wedding (Photo candid) · C03"},{"title":"Jaunpur · Haldi (Photo candid) · C03"}]');
select pg_temp.check((card_use_edit((select id from card_uses where card = (select id from cards where code = 'C03') and shoot = 'Jaunpur Haldi'), 'e3', 'Jaunpur Mehndi', 'Jaunpur', 'Jaunpur · Mehndi (Photo candid)', 'Jaunpur · Haldi (Photo candid)', 'w:jaunpur', 'wrong function') ->> 'drive_lines')::int = 1, 'moving a note renames its line');
select pg_temp.check(exists (select 1 from drive_items where title = 'Jaunpur · Mehndi (Photo candid) · C03') and exists (select 1 from drive_items where title = 'Jaunpur · Wedding (Photo candid) · C03'), 'the renamed line keeps " · C03"; the other note''s line is untouched');
