-- Test for supabase/082_lead_page.sql (after all files to 068; loads 082 itself): the public lead page.
\set ON_ERROR_STOP 1
\i supabase/082_lead_page.sql
insert into members values ('m2@x.com','manager',null,'Mgr',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to anon, authenticated;
select pg_temp.check((select club_disc from sale_items where name = 'Engagement/Sangeet/Reception (Standard)') = 30, 'Engagement/Sangeet/Reception get 30 % with a Wedding');
select pg_temp.check(not (select web from sale_items where category = 'Extra' limit 1), 'the extra-hour line is not on the page');
insert into web_posts (kind, title, func, status, created_by) values ('trailer', 'Devika & Sarthak', 'Wedding', 'live', 'x'), ('reel', 'Draft one', null, 'draft', 'x');
set role anon; set request.jwt.claims = '{}';
select pg_temp.check((web_page()->'studio'->>'weddings') = '500+' and (web_page()->'studio'->>'years') = '12', 'anyone sees "12 years · 500+ weddings"');
select pg_temp.check(jsonb_array_length(web_page()->'posts') = 1, 'only live posts are on the page');
select pg_temp.check(jsonb_array_length(web_page()->'items') >= 6, 'the price list is on the page');
do $$ begin perform 1 from web_posts; raise exception 'FAIL anon read posts'; exception when insufficient_privilege then raise notice 'PASS no one reads the posts table directly'; end $$;
select pg_temp.check((web_enquiry('{"name":"Priya","phone":"+91 98765 43210","tier":"standard","functions":[{"event":"wedding","date":"2027-02-10"},{"event":"reception"},{"event":"haldi"}]}'::jsonb)->>'total')::numeric = 180000 + 55000 * 0.7 + 15000,
  'estimate worked out on the server: wedding + reception at 30 % off + haldi = ₹2,33,500');
do $$ begin perform web_enquiry('{"name":"Xy","phone":"12345","functions":[{"event":"wedding"}]}'::jsonb); raise exception 'FAIL bad phone';
  exception when raise_exception then if sqlerrm like '%10-digit%' then raise notice 'PASS a wrong phone number is refused'; else raise exception 'FAIL phone: %', sqlerrm; end if; end $$;
do $$ begin perform web_enquiry('{"name":"Priya","phone":"9876543210","functions":[]}'::jsonb); raise exception 'FAIL no functions';
  exception when raise_exception then raise notice 'PASS no function picked is refused'; end $$;
select pg_temp.check((web_enquiry('{"name":"Bot","phone":"9876500000","hp":"x","functions":[{"event":"wedding"}]}'::jsonb)->>'ok')::boolean, 'a bot (hidden box filled) gets ok but nothing is saved');
select pg_temp.check((web_enquiry('{"name":"Priya","phone":"9876543210","tier":"premium","functions":[{"event":"sangeet"}]}'::jsonb)->>'total')::numeric = 70000, 'no Wedding picked: no clubbing discount (Premium Sangeet ₹70,000)');
reset role;
select pg_temp.check((select count(*) from leads where source = 'website') = 1, 'the same phone adds to its open enquiry instead of a second lead');
select pg_temp.check((select count(*) from leads where phone = '9876500000') = 0, 'nothing saved for the bot');
select pg_temp.check((select estimate->>'tier' from leads where source = 'website') = 'premium' and (select count(*) from lead_log l join leads d on d.id = l.lead where d.source = 'website' and l.what like 'Sent a new estimate%') = 1, 'the newer estimate replaces the old one, the timeline says so');
select pg_temp.check((select count(*) from lead_notices) = 2, 'the studio is told each time');
set role anon;
select web_enquiry('{"name":"Priya","phone":"9876543210","functions":[{"event":"wedding"}]}'::jsonb);
do $$ declare refused text; begin
  begin perform web_enquiry('{"name":"Priya","phone":"9876543210","functions":[{"event":"wedding"}]}'::jsonb); exception when others then refused := sqlerrm; end;
  perform pg_temp.check(refused like 'We already have your request%', 'a 4th send in a day from one phone is refused: ' || coalesce(refused, 'not refused'));
end $$;
reset role;
set role authenticated; set request.jwt.claims = '{"email":"m2@x.com"}';
select pg_temp.check((select count(*) from web_posts) = 2, 'the studio sees drafts too');
insert into web_posts (kind, title) values ('photos', 'Amrit & Stuti');
select pg_temp.check((select created_by from web_posts where title = 'Amrit & Stuti') = 'm2@x.com', 'a manager posts');
reset role;
