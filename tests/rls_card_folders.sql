-- Test for supabase/051_card_folders.sql (after pg_stub, schema and every file up to 050, then 051).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('shrey@x.com','crew','shrey','Shrey',now()) on conflict do nothing;
update people set email = 'shrey@x.com' where name = 'Shrey';
insert into people (name, email) values ('Manager', 'm@x.com');
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
insert into drives (name, kind, size_label) values ('M 5', 'SSD', '2 TB'), ('Dibba 2', 'HDD', '4 TB');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into cards (code) values ('C01'), ('C02'), ('C03');
select card_give(array(select id from cards order by code), (select id from people where name = 'Shrey'));
set request.jwt.claims = '{"email":"shrey@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
select card_use((select id from cards where code = 'C01'), true, 'e1', 'Sharma Haldi', 'Sharma', 'both', 'candid', null, null);
select card_use((select id from cards where code = 'C02'), true, 'e1', 'Sharma Haldi', 'Sharma', 'photo', 'candid', null, null);
select card_use((select id from cards where code = 'C03'), true, 'e1', 'Sharma Haldi', 'Sharma', 'photo', 'cine', null, null);
select card_give(array(select id from cards order by code), null);
set request.jwt.claims = '{"email":"m@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
-- a photo card in two camera folders: the files are their sum
select pg_temp.check((card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'M 5'), 'Sharma/Haldi', 1, '240 GB', '[{"title":"Sharma · Haldi"}]', null, '[{"name":"100CANON","files":9999}]')) ->> 'error' like 'Write 2 to 20%', 'one folder only: refused (untick it)');
select pg_temp.check((card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'M 5'), 'Sharma/Haldi', 1, '240 GB', '[{"title":"Sharma · Haldi"}]', null, '[{"name":"100CANON","files":9999},{"name":"101CANON","files":""}]')) ->> 'error' like '%needs its number of files%', 'a folder without its files: refused');
select set_config('t.r', card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'M 5'), 'Sharma/Haldi', 1, '240 GB', '[{"title":"Sharma · Haldi"}]', null, '[{"name":" 100CANON ","files":9999,"size":"180 GB"},{"name":"101CANON","files":"1240","size":"60 GB"}]')::text, false);
select pg_temp.check((current_setting('t.r')::jsonb ->> 'files')::int = 11239, 'copied: files = 9999 + 1240 = 11239 (the number typed in the files box does not count)');
select pg_temp.check((select files || '|' || (parts -> 0 ->> 'name') || '|' || (parts -> 1 ->> 'files') || '|' || jsonb_array_length(parts) from card_copies where card = (select id from cards where code = 'C02')) = '11239|100CANON|1240|2', 'the copy keeps each folder (name tidied) and its files');
select pg_temp.check((select note from drive_items where title = 'Sharma · Haldi') like '%11239 files · folders 100CANON 9999 (180 GB) + 101CANON 1240 (60 GB)%', 'the drive line lists the camera folders');
select pg_temp.check(exists (select 1 from card_log where card = (select id from cards where code = 'C02') and what like 'Copied to M 5 / Sharma/Haldi (11239 files, 240 GB; folders 100CANON 9999 (180 GB) + 101CANON 1240 (60 GB))%'), 'the card history too');
-- photos + videos card: the folders are the photos
select set_config('t.r', card_copy((select id from cards where code = 'C01'), (select id from drives where name = 'M 5'), 'Sharma/Haldi/Both', 0, '400 GB', '[{"title":"Sharma · Haldi both"}]', '{"photos": 5, "videos": 86, "photo_size": "190 GB", "video_size": "210 GB"}', '[{"name":"100CANON","files":9999},{"name":"101CANON","files":500}]')::text, false);
select pg_temp.check((select photos || '/' || videos || '/' || files from card_copies where card = (select id from cards where code = 'C01')) = '10499/86/10585', 'photos + videos: photos = the folders'' sum (10499), files = photos + videos');
-- the old calls still work (six and seven arguments)
select card_copy((select id from cards where code = 'C03'), (select id from drives where name = 'M 5'), 'Sharma/Cine', 800, '100 GB', '[{"title":"Sharma · Cine"}]');
select pg_temp.check((select files::text || '|' || coalesce(parts::text, '-') from card_copies where card = (select id from cards where code = 'C03')) = '800|-', 'one folder as before: no folders kept');
-- backup of the folder card: same folders again
select set_config('t.r', card_copy((select id from cards where code = 'C02'), (select id from drives where name = 'Dibba 2'), 'Sharma/Haldi', 1, '240 GB', '[{"title":"Sharma · Haldi"}]', null, '[{"name":"100CANON","files":9999},{"name":"101CANON","files":1240}]')::text, false);
select pg_temp.check((current_setting('t.r')::jsonb ->> 'backup')::boolean and (select data from cards where code = 'C02') = 'copied', 'backup with the same folders: the card is copied');
