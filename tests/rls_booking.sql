-- Test for supabase/049_booking_to_board.sql (after pg_stub, schema and every file up to 048, then 049).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('s@x.com','supervisor',null,'Sup',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;
-- Verma is already on the board (the supervisor entered the Haldi)
insert into docs (collection, id, data) values ('events', 'vh1', '{"id":"vh1","name":"Verma Haldi","wedding":"Verma","date":"2099-02-13","slot":"Morning","status":"confirmed","assignments":[{"memberId":"x"}]}');

set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into parties (name, phone) values ('Mr Verma', '9876500011'), ('Mrs Gupta', '9876500022');
insert into sales_docs (kind, party, title, due_date, lines) select 'quotation', id, 'Verma', '2099-01-01',
  '[{"name":"Short Event (Standard)","event":"Haldi","date":"2099-02-13","slot":"Morning","qty":1,"rate":15000,"deliverables":"1 Reel"},
    {"name":"Wedding (Standard)","event":"Wedding","date":"2099-02-14","slot":"Evening","place":"Taj Lucknow","coverage":"3+3+Dr","qty":1,"rate":180000,"deliverables":"1 Trailer video, 100 Edited photographs"},
    {"name":"Engagement/Sangeet/Reception (Standard)","event":"Sangeet","tbc":true,"qty":1,"rate":55000},
    {"name":"Album 30 sheets","qty":1,"rate":20000,"ev":"vh1"}]' from parties where name = 'Mr Verma';
select pg_temp.check((select lines -> 3 ? 'ev' from sales_docs where title = 'Verma') = false, 'a new quotation never carries shoot links (copied lines are cleaned)');
-- pencilled on the board while it is only quoted
select pg_temp.check((select count(*) from jsonb_array_elements(sales_pencils()) x where x ->> 'client' = 'Verma') = 2
  and (select x ->> 'number' from jsonb_array_elements(sales_pencils()) x where x ->> 'event' = 'Wedding') like 'MTF%', 'quoted: Haldi and Wedding are pencilled (the Sangeet has no date, the album is not a shoot)');
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check(jsonb_array_length(sales_pencils()) = 2, 'the supervisor sees the pencilled dates too (no money in them)');
select pg_temp.check(sales_book((select id from sales_docs where title = 'Verma'), 'Verma') ->> 'error' like 'Only the admin%', 'only the admin or the manager can book');
reset role;
select pg_temp.check(not exists (select 1 from docs where collection = 'events' and id <> 'vh1'), '… and nothing went on the board');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
update sales_docs set booked_at = now() where title = 'Verma';
select pg_temp.check((select booked_at from sales_docs where title = 'Verma') is null, 'nobody can mark it booked by hand');

-- Booked
select set_config('t.r', sales_book((select id from sales_docs where title = 'Verma'), 'Verma', null, null, 'Mr Verma', '9876500011', '{fam.verma@gmail.com}')::text, false);
select pg_temp.check((current_setting('t.r')::jsonb ->> 'key') = 'w:verma' and jsonb_array_length(current_setting('t.r')::jsonb -> 'made') = 1
  and jsonb_array_length(current_setting('t.r')::jsonb -> 'linked') = 1 and jsonb_array_length(current_setting('t.r')::jsonb -> 'tbc') = 1,
  'booked: 1 new shoot (Wedding), 1 already on the board (the supervisor''s Haldi), 1 date to confirm (Sangeet)');
reset role;
select pg_temp.check((select count(*) from docs where collection = 'events' and data ->> 'wedding' = 'Verma') = 2, 'no duplicate Haldi: the existing shoot is linked');
select pg_temp.check((select data ->> 'name' || '|' || (data ->> 'date') || '|' || (data ->> 'slot') || '|' || (data ->> 'location') || '|' || (data ->> 'coverage') || '|' || (data ->> 'eventType') || '|' || (data ->> 'contactPhone') || '|' || (data ->> 'status')
  from docs where collection = 'events' and data ->> 'name' = 'Verma Wedding') = 'Verma Wedding|2099-02-14|Evening|Taj Lucknow|3+3+Dr|full|9876500011|confirmed', 'the Wedding shoot on the board: name, date, slot, venue, coverage, full day, contact, confirmed');
select pg_temp.check((select (data -> 'assignments') = '[]'::jsonb and data ->> 'bookedFrom' is not null from docs where collection = 'events' and data ->> 'name' = 'Verma Wedding'), 'no crew yet; it knows which quotation booked it');
select pg_temp.check((select lines -> 0 ->> 'ev' = 'vh1' and lines -> 1 ->> 'ev' is not null and not (lines -> 2 ? 'ev') and not (lines -> 3 ? 'ev') from sales_docs where title = 'Verma'), 'each line remembers its shoot');
select pg_temp.check((select wedding_key from sales_docs where title = 'Verma') = 'w:verma' and (select wedding_key from parties where name = 'Mr Verma') = 'w:verma' and (select booked_by from sales_docs where title = 'Verma') = 'm@x.com', 'the quotation and the party are linked to the client; booked by the manager');
select pg_temp.check((select emails from client_links where wedding_key = 'w:verma') = '{fam.verma@gmail.com}', 'the family''s Gmail gets a login');
select pg_temp.check((select array_agg(title order by sort) from client_deliveries where wedding_key = 'w:verma') = array['Haldi: 1 Reel', 'Wedding: 1 Trailer video', 'Wedding: 100 Edited photographs'], 'the deliverables are on the family''s After shoot list');
select pg_temp.check(exists (select 1 from sales_log where what like 'Booked quotation % 1 new shoot(s) on the board, 1 already there, 1 date(s) to confirm'), 'Activity says what happened');
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
select pg_temp.check(not exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'client' = 'Verma'), 'booked: no longer pencilled');

-- the Sangeet date is fixed later; booking again only does that line
update sales_docs set lines = jsonb_set(lines, '{2}', (lines -> 2) - 'tbc' || '{"date":"2099-02-12","place":"Clarks"}') where title = 'Verma';
select set_config('t.r', sales_book((select id from sales_docs where title = 'Verma'), 'Verma', null, null, null, null, null, '{2}')::text, false);
select pg_temp.check(jsonb_array_length(current_setting('t.r')::jsonb -> 'made') = 1 and (current_setting('t.r')::jsonb -> 'made' -> 0 ->> 'name') = 'Verma Sangeet', 'date fixed: the Sangeet goes on the board');
reset role;
select pg_temp.check((select count(*) from docs where collection = 'events' and data ->> 'wedding' = 'Verma') = 3 and (select booked_at from sales_docs where title = 'Verma') is not null, 'nothing doubled; still booked');
select pg_temp.check((select count(*) from client_deliveries where wedding_key = 'w:verma') = 3, 'the deliverables are not added twice');

-- the bill changes nothing on the board
set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into sales_docs (kind, party, wedding_key, from_doc, lines) select 'invoice', party, wedding_key, id, lines from sales_docs where title = 'Verma';
reset role;
select pg_temp.check((select count(*) from docs where collection = 'events' and data ->> 'wedding' = 'Verma') = 3 and (select status from sales_docs where title = 'Verma' and kind = 'quotation') = 'converted', 'the bill: money only, the board is unchanged');

-- a new client with a name that already exists only by phone: booked as its own client; Gupta for an engagement
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into sales_docs (kind, party, lines) select 'quotation', id, '[{"name":"Short Event (Standard)","event":"Ring ceremony","date":"2099-03-01","qty":1,"rate":15000}]' from parties where name = 'Mrs Gupta';
select set_config('t.r', sales_book((select id from sales_docs where party = (select id from parties where name = 'Mrs Gupta')), 'Gupta', null, 'engagement')::text, false);
reset role;
select pg_temp.check((select data ->> 'occasion' || '|' || (data ->> 'eventType') || '|' || (data ->> 'slot') from docs where collection = 'events' and data ->> 'name' = 'Gupta Ring ceremony') = 'engagement|short|Evening', 'an engagement client: kind kept, a short event, Evening when no slot was given');

-- lost and cancelled
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into parties (name) values ('Mr Rao');
insert into sales_docs (kind, party, title, lines) select 'quotation', id, 'Rao', '[{"name":"Wedding (Standard)","event":"Wedding","date":"2099-04-01","qty":1,"rate":180000}]' from parties where name = 'Mr Rao';
select pg_temp.check(exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'client' = 'Rao'), 'Rao pencilled');
update sales_docs set status = 'cancelled', cancel_why = 'Lost: price', lost_reason = 'price' where title = 'Rao';
select pg_temp.check(not exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'client' = 'Rao') and (select lost_reason from sales_docs where title = 'Rao') = 'price', 'lost (price): the pencil goes');
-- Gupta cancels after booking: the shoot is flagged, not deleted
update sales_docs set status = 'cancelled', cancel_why = 'Family postponed' where party = (select id from parties where name = 'Mrs Gupta');
reset role;
select pg_temp.check((select data -> 'bookingCancelled' ->> 'why' from docs where collection = 'events' and data ->> 'name' = 'Gupta Ring ceremony') = 'Family postponed', 'a booked quotation cancelled: its shoot stays on the board, flagged "booking cancelled?" with the reason');
-- an expired quotation is not pencilled
set role authenticated; set request.jwt.claims = '{"email":"o@x.com"}';
insert into sales_docs (kind, party, title, due_date, lines) select 'quotation', id, 'Old', current_date - 1, '[{"name":"Wedding (Standard)","event":"Wedding","date":"2099-05-01","qty":1,"rate":1}]' from parties where name = 'Mr Rao';
select pg_temp.check(not exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'client' = 'Old'), 'past "valid till": not pencilled');
