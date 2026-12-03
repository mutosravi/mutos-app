-- Test for supabase/055_client_apply_on_save.sql (after pg_stub, schema and all files up to 054, WITH 055).
\set ON_ERROR_STOP 1
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
insert into members (email, role) values ('o@x.com', 'owner') on conflict do nothing;
insert into docs (collection, id, data) values ('events', 'a1', '{"id":"a1","name":"Kapoor Haldi","date":"2027-01-10","slot":"Morning","callTime":"09:00","location":"TBC"}');
insert into client_links (token, wedding_key, title, emails) values ('22222222-2222-2222-2222-222222222222', 'w:kapoor', 'Kapoor', '{kfam@gmail.com}');
insert into client_feed (wedding_key, data) values ('w:kapoor', '{"functions":[{"id":"a1"}]}');
set role authenticated; set request.jwt.claims = '{"email":"kfam@gmail.com"}';
select pg_temp.check((select (client_save('22222222-2222-2222-2222-222222222222', '{"a1":{"time":"11:00","venue":"Hotel Clarks","address":"Hazratganj"}}', false) ->> 'ok')::boolean), 'the family saves (no Send)');
reset role;
select pg_temp.check((select data ->> 'location' from docs where id = 'a1') = 'TBC', 'a plain save does not touch the board by itself (the page or the cron applies it)');
set role authenticated; set request.jwt.claims = '{"email":"kfam@gmail.com"}';
select pg_temp.check((client_apply_now('22222222-2222-2222-2222-222222222222') ->> 'applied')::int = 1, 'Done on a card → client_apply_now applies it');
reset role;
select pg_temp.check((select data ->> 'location' from docs where id = 'a1') = 'Hotel Clarks, Hazratganj' and (select data ->> 'callTime' from docs where id = 'a1') = '10:30' and (select data ->> 'date' from docs where id = 'a1') = '2027-01-10', 'on the board without Send: venue, report time 10:30 (start − 30 min); date untouched');
-- the studio editing the form does not apply
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
select pg_temp.check((client_apply_now('22222222-2222-2222-2222-222222222222') ->> 'applied')::int = 0, 'the studio previewing / editing: nothing applied by itself');
select pg_temp.check(not has_function_privilege('authenticated', 'public.client_apply_pending()', 'execute'), 'nobody in the app can run the cron function');
reset role;
-- the family changed something and closed the page: the cron applies it after 3 minutes
update client_itinerary set data = '{"a1":{"time":"12:00","venue":"Taj","address":"Gomti Nagar"}}', updated_by = 'kfam@gmail.com', updated_at = now() - interval '1 minute', applied_at = now() - interval '10 minutes' where wedding_key = 'w:kapoor';
select pg_temp.check((client_apply_pending() ->> 'forms')::int = 0, 'nothing yet');
select pg_temp.check((select data ->> 'location' from docs where id = 'a1') = 'Hotel Clarks, Hazratganj', 'still typing (saved 1 minute ago): left alone');
update client_itinerary set updated_at = now() - interval '4 minutes', applied_at = now() - interval '10 minutes' where wedding_key = 'w:kapoor';
select pg_temp.check((client_apply_pending() ->> 'forms')::int = 1, 'the cron finds one form');
select pg_temp.check((select data ->> 'location' from docs where id = 'a1') = 'Taj, Gomti Nagar' and (select data ->> 'callTime' from docs where id = 'a1') = '11:30', 'saved 4 minutes ago and not applied: the cron puts it on the board');
select pg_temp.check((client_apply_pending() ->> 'forms')::int = 0, 'applied once only');
update client_itinerary set updated_by = 'o@x.com', updated_at = now() - interval '5 minutes', applied_at = null where wedding_key = 'w:kapoor';
select pg_temp.check((client_apply_pending() ->> 'forms')::int = 0, 'a studio edit is never applied by the cron');
