-- Test for supabase/050_leads.sql (after pg_stub, schema and every file up to 049, then 050).
\set ON_ERROR_STOP 1
insert into members values ('o@x.com','owner',null,'Owner',now()),('m@x.com','manager',null,'Partner',now()),('s@x.com','supervisor',null,'Sup',now()),('c@x.com','crew','p1','Crew',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated, anon;

set role authenticated; set request.jwt.claims = '{"email":"m@x.com"}';
insert into leads (name, phone, source, source_note, occasion, functions, city, budget, assigned_to, next_follow)
values ('Kapoor', ' 9876511111 ', 'instagram', 'reel of Sharma wedding', 'wedding',
        '[{"event":"Haldi","date":"2099-06-10","slot":"Morning"},{"event":"Wedding","date":"2099-06-11","place":"Taj"},{"event":"Sangeet"}]', 'Lucknow', 300000, 'm@x.com', current_date);
select pg_temp.check((select status || '|' || phone || '|' || created_by from leads where name = 'Kapoor') = 'new|9876511111|m@x.com', 'a new enquiry: status new, phone tidied, made by the manager');
select pg_temp.check((select what from lead_log where lead = (select id from leads where name = 'Kapoor')) = 'Enquiry added (instagram: reel of Sharma wedding)', 'its timeline starts by itself');
-- pencilled on the board (the supervisor too, no money)
set request.jwt.claims = '{"email":"s@x.com"}';
select pg_temp.check((select count(*) from jsonb_array_elements(sales_pencils()) x where x ->> 'kind' = 'lead' and x ->> 'client' = 'Kapoor') = 2
  and not exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ? 'budget'), 'dated functions of an open enquiry are pencilled (the Sangeet has no date); no money');
select pg_temp.check(not exists (select 1 from leads), 'the supervisor cannot read leads');
do $$ begin insert into leads (name) values ('Sneaky'); raise exception 'FAIL the supervisor added a lead'; exception when insufficient_privilege then raise notice 'PASS the supervisor cannot add leads'; end $$;
set request.jwt.claims = '{"email":"c@x.com"}';
select pg_temp.check(jsonb_array_length(sales_pencils()) = 0 and not exists (select 1 from lead_log), 'crew see nothing');
set request.jwt.claims = '{"email":"m@x.com"}';

-- a WhatsApp in the log = contacted
insert into lead_log (lead, kind, what, by_email) select id, 'whatsapp', 'Sent the booklet', 'someone@else.com' from leads where name = 'Kapoor';
select pg_temp.check((select status from leads where name = 'Kapoor') = 'contacted' and (select last_contact_at from leads where name = 'Kapoor') is not null, 'a WhatsApp logged: contacted, last contact noted');
select pg_temp.check((select by_email from lead_log where what = 'Sent the booklet') = 'm@x.com', 'the log always says who really wrote it');
select pg_temp.check(exists (select 1 from lead_log where kind = 'status' and what = 'Contacted'), 'the status change is in the timeline');
do $$ begin insert into lead_log (lead, kind, what) select id, 'booked', 'fake' from leads where name = 'Kapoor'; raise exception 'FAIL a fake booked line'; exception when insufficient_privilege then raise notice 'PASS only notes / calls / WhatsApps / meetings / follow-ups can be written by hand'; end $$;
do $$ begin update lead_log set what = 'changed' where what = 'Sent the booklet'; raise exception 'FAIL changed'; exception when insufficient_privilege then raise notice 'PASS the log cannot be changed'; end $$;
do $$ begin delete from leads; raise exception 'FAIL deleted'; exception when insufficient_privilege then raise notice 'PASS leads cannot be deleted'; end $$;
do $$ begin update leads set status = 'lost' where name = 'Kapoor'; raise exception 'FAIL lost without reason'; exception when raise_exception then raise notice 'PASS lost needs a reason'; end $$;

-- quotation from the lead → quoted; the pencil now comes from the quotation, not the enquiry
insert into parties (name, phone) values ('Mr Kapoor', '9876511111');
insert into sales_docs (kind, party, title, lead, lines) select 'quotation', p.id, 'Kapoor', l.id,
  '[{"name":"Wedding (Standard)","event":"Wedding","date":"2099-06-11","slot":"Evening","qty":1,"rate":180000}]' from parties p, leads l where p.name = 'Mr Kapoor' and l.name = 'Kapoor';
select pg_temp.check((select status from leads where name = 'Kapoor') = 'quoted' and (select quote_doc is not null and party is not null from leads where name = 'Kapoor'), 'quotation made: quoted, linked to the quotation and the party');
select pg_temp.check(exists (select 1 from lead_log where kind = 'quote' and what like 'Quotation MTF% · ₹1,80,000'), 'the timeline names the quotation and its total');
select pg_temp.check(not exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'kind' = 'lead') and exists (select 1 from jsonb_array_elements(sales_pencils()) x where x ->> 'kind' = 'quote' and x ->> 'client' = 'Kapoor'), 'pencil: the quotation, no longer the enquiry');
-- booked through 049 → booked
select sales_book((select id from sales_docs where title = 'Kapoor'), 'Kapoor');
select pg_temp.check((select status || '|' || wedding_key from leads where name = 'Kapoor') = 'booked|w:kapoor' and (select next_follow from leads where name = 'Kapoor') is null, 'booked: the lead is booked, knows its board client, no more follow-up');

-- a lost quotation loses its lead with the same reason
insert into leads (name, phone, source) values ('Bansal', '9876522222', 'referral');
insert into parties (name) values ('Bansal');
insert into sales_docs (kind, party, title, lead, lines) select 'quotation', p.id, 'Bansal', l.id, '[{"name":"Wedding (Standard)","event":"Wedding","qty":1,"rate":1}]' from parties p, leads l where p.name = 'Bansal' and l.name = 'Bansal';
update sales_docs set status = 'cancelled', cancel_why = 'Lost: went elsewhere', lost_reason = 'went elsewhere' where title = 'Bansal';
select pg_temp.check((select status || '|' || lost_reason from leads where name = 'Bansal') = 'lost|went elsewhere', 'quotation lost: the lead is lost, same reason');
-- opened again
update leads set status = 'contacted' where name = 'Bansal';
select pg_temp.check((select lost_reason is null from leads where name = 'Bansal') and exists (select 1 from lead_log where what = 'Contacted (opened again)'), 'opened again: the reason clears, the timeline says so');
-- lost by hand
update leads set status = 'lost', lost_reason = 'no reply', lost_note = 'three calls' where name = 'Bansal';
select pg_temp.check(exists (select 1 from lead_log where kind = 'lost' and what = 'Lost: no reply · three calls'), 'lost by hand: reason and note in the timeline');
reset role;
