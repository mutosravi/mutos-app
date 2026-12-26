-- Test for supabase/078_client_list_dates.sql (after all files to 068; loads 078 itself): one Gmail on two bookings.
\set ON_ERROR_STOP 1
\i supabase/078_client_list_dates.sql
insert into members values ('m2@x.com','manager',null,'Mgr',now()) on conflict do nothing;
create or replace function pg_temp.check(ok boolean, label text) returns void language plpgsql as $$
begin if ok then raise notice 'PASS %', label; else raise exception 'FAIL %', label; end if; end $$;
grant execute on function pg_temp.check(boolean, text) to authenticated;
insert into client_links (wedding_key, title, emails) values ('w:one', 'Sharma wedding', '{two@gmail.com}'), ('w:two', 'Verma wedding', '{two@gmail.com,other@gmail.com}');
insert into client_feed (wedding_key, data) values
  ('w:one', '{"functions":[{"id":"a","date":"2026-11-02"},{"id":"b","date":"2026-11-01"}]}'),
  ('w:two', jsonb_build_object('functions', jsonb_build_array(jsonb_build_object('id','c','date', to_char(now() at time zone 'Asia/Kolkata' - interval '1 day','YYYY-MM-DD')),
                                                              jsonb_build_object('id','d','date', to_char(now() at time zone 'Asia/Kolkata' + interval '3 day','YYYY-MM-DD')))));
set role authenticated; set request.jwt.claims = '{"email":"two@gmail.com"}';
select pg_temp.check(jsonb_array_length(client_list()) = 2, 'one Gmail sees both bookings');
select pg_temp.check((select x ->> 'first' = '2026-11-01' and x ->> 'last' = '2026-11-02' and x -> 'next' = 'null'::jsonb and (x ->> 'functions')::int = 2
  from jsonb_array_elements(client_list()) x where x ->> 'title' = 'Sharma wedding'), 'a booking that is over: first and last date, no next');
select pg_temp.check((select x ->> 'next' = to_char(now() at time zone 'Asia/Kolkata' + interval '3 day','YYYY-MM-DD')
  from jsonb_array_elements(client_list()) x where x ->> 'title' = 'Verma wedding'), 'a coming booking gives its next function date');
set request.jwt.claims = '{"email":"other@gmail.com"}';
select pg_temp.check(jsonb_array_length(client_list()) = 1, 'another Gmail sees only its own booking');
set request.jwt.claims = '{"email":"nobody@gmail.com"}';
select pg_temp.check(jsonb_array_length(client_list()) = 0, 'a Gmail on no booking sees none');
reset role;
