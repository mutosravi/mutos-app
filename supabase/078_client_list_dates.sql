-- 078 · A client with two or more bookings on one Gmail (26 Dec 2026, Ravi: "2 weddings back to back … share both with the
-- client with same gmail ids"): client_list() also gives each booking's dates, so the client's page opens on the booking with
-- the next coming function (or the latest one when all are over) and shows the bookings as cards.
-- Run after 005 (any later file fine). Safe to run again.
create or replace function public.client_list() returns jsonb
  language sql stable security definer set search_path = public as $$
  with d as (
    select l.token, l.title, l.created_at,
           (select array_agg(x ->> 'date' order by x ->> 'date') from jsonb_array_elements(coalesce(f.data -> 'functions', '[]'::jsonb)) x
             where coalesce(x ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$') ds
      from public.client_links l left join public.client_feed f on f.wedding_key = l.wedding_key
     where l.active and public.my_email() <> '' and public.my_email() = any(l.emails))
  select coalesce(jsonb_agg(jsonb_build_object('token', token, 'title', title,
           'first', ds[1], 'last', ds[array_length(ds, 1)], 'functions', coalesce(array_length(ds, 1), 0),
           'next', (select min(x) from unnest(ds) x where x >= to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')))
         order by created_at), '[]'::jsonb)
  from d $$;
revoke all on function public.client_list() from public, anon;
grant execute on function public.client_list() to authenticated;
