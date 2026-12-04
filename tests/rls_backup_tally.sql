-- Test for supabase/058_backup_tally.sql (after pg_stub, schema and all files up to 057, WITH 058).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('shrey@x.com','crew','shrey','Shrey',now()) on conflict do nothing;
update people set email = 'shrey@x.com' where name = 'Shrey';
insert into people (name, email) values ('Ravi', 'o@x.com'), ('Manager', 'm@x.com');
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
select pg_temp.check(card_size_same('100 GB', '100.3 GB') and card_size_same('1.2 TB', '1180 GB') and card_size_same('120gb', '120 GB') and not card_size_same('100 GB', '101 GB') and not card_size_same('100.35 GB', '100.5 GB') and not card_size_same('100 GB', null), 'sizes tally to the precision typed');
insert into drives (name, kind, size_label) values ('M 2', 'SSD', '2 TB'), ('NAS', 'NAS', '40 TB');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into cards (code) values ('C07'), ('C08');
select card_give(array(select id from cards order by code), (select id from people where name = 'Shrey'));
set request.jwt.claims = '{"email":"shrey@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
select card_use(id, true, 'e1', 'Jaunpur Haldi', 'Jaunpur', 'video', 'cine', null, null) from cards;
select card_give(array(select id from cards order by code), null);
set request.jwt.claims = '{"email":"m@x.com"}';
select card_answer(array(select id from card_moves where status = 'pending'), true);
select pg_temp.check((card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'M 2'), 'Jaunpur/Haldi', 812, null, '[{"title":"Jaunpur · Haldi (Video cine) · C07"}]')) ->> 'error' like '%size%', 'every copy needs its size');
select card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'M 2'), 'Jaunpur/Haldi', 812, '100 GB', '[{"title":"Jaunpur · Haldi (Video cine) · C07"}]');
-- the card was used again (no handover, no note) and copied again: different numbers → not a backup
select set_config('t.r', card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'NAS'), 'Jaunpur/Haldi', 1240, '160 GB', '[{"title":"Jaunpur · Haldi (Video cine) · C07"}]')::text, false);
select pg_temp.check((current_setting('t.r')::jsonb ->> 'mismatch') = 'true' and current_setting('t.r') like '%files 1240 here, 812 in the first copy%' and current_setting('t.r') like '%size 160 GB here, 100 GB in the first copy%', 'files and size differ: refused, it says both');
select pg_temp.check((select data from cards where code = 'C07') = 'single' and (select count(*) from card_copies where card = (select id from cards where code = 'C07')) = 1, 'nothing recorded; C07 still amber');
select pg_temp.check((card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'NAS'), 'Jaunpur/Haldi', 812, '104 GB', '[]')) ->> 'error' like '%size 104 GB here, 100 GB%', 'same files but another size: still refused');
-- "New footage": used again → new round, red, notes carried over; then the copy is the first copy of round 2
set request.jwt.claims = '{"email":"shrey@x.com"}';
select pg_temp.check((card_reused((select id from cards where code = 'C07'), null)) ? 'error', 'someone who does not have the card cannot say it');
set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check((card_reused((select id from cards where code = 'C07'), 'shot more of the Haldi') ->> 'notes')::int = 1, 'used again: the Haldi note carried over');
select pg_temp.check((select data || ':' || cycle from cards where code = 'C07') = 'hold:2', 'C07 red (do not format), round 2');
select card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'NAS'), 'Jaunpur/Haldi 2', 1240, '160 GB', '[{"title":"Jaunpur · Haldi (Video cine) · C07"}]');
select pg_temp.check((select data from cards where code = 'C07') = 'single' and (select backup from card_copies where card = (select id from cards where code = 'C07') and cycle = 2) = false, 'the second copy is the FIRST copy of round 2 (amber), not a backup');
-- a real backup: same files, size typed a bit more exactly
select card_copy((select id from cards where code = 'C07'), (select id from drives where name = 'M 2'), 'Backup/Haldi 2', 1240, '160.2 GB', '[]');
select pg_temp.check((select data from cards where code = 'C07') = 'copied' and exists (select 1 from card_log where card = (select id from cards where code = 'C07') and what like '%tally with the first copy%'), 'files 1240 = 1240, 160.2 GB ≈ 160 GB: backup, green, logged');
-- photos + videos: each count must tally
select card_copy((select id from cards where code = 'C08'), (select id from drives where name = 'M 2'), 'Jaunpur/Haldi Both', 0, '274 GB', '[]', '{"photos":1240,"videos":86,"photo_size":"64 GB","video_size":"210 GB"}');
select pg_temp.check((card_copy((select id from cards where code = 'C08'), (select id from drives where name = 'NAS'), 'B', 0, '274 GB', '[]', '{"photos":1240,"videos":85,"photo_size":"64 GB","video_size":"210 GB"}')) ->> 'error' like '%videos 85 here, 86%', 'one video short: refused');
select pg_temp.check((card_copy((select id from cards where code = 'C08'), (select id from drives where name = 'NAS'), 'B', 0, '274 GB', '[]', '{"photos":1240,"videos":86,"photo_size":"64 GB","video_size":"210 GB"}')) ->> 'backup' = 'true', 'all four tally: backup');
