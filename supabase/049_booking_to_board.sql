-- 049 · A booked quotation puts the shoots on the board (29 Nov 2026, Ravi: "Quotation integrates with shoot board … Once it is
-- converted … all the shoots take their space with all the details in shoot board"; agreed plan: shoots at BOOKING, not at the bill).
-- Run after 048 (needs 041; uses 035/042 for the family's deliveries and 004/005 for the family login when they are there). Safe to run again.
--
--  • quotation sent  → its dated functions show on the board as pencilled (sales_pencils(): no crew, nobody blocked; gone when booked,
--                      lost, cancelled or past "valid till")
--  • Booked          → sales_book(): every dated function becomes a shoot on the board (or is linked to the client's shoot that is
--                      already there: same client, same day, same function), the line remembers its shoot (lines[i].ev), functions
--                      without a date wait as "date to confirm"; the party and the quotation get the client; the family's Gmail
--                      (optional) gets a login; the deliverables go on the family's After shoot list
--  • bill            → money only (nothing on the board changes)
--  • cancelled after booking → its shoots are flagged "booking cancelled?" on the board, never deleted by themselves
--  • lost            → lost_reason (price / date taken / went elsewhere / no reply / other)

alter table public.sales_docs add column if not exists booked_at timestamptz;
alter table public.sales_docs add column if not exists booked_by text;
alter table public.sales_docs add column if not exists lost_reason text check (lost_reason is null or lost_reason in ('price', 'date taken', 'went elsewhere', 'no reply', 'other'));

-- the shoot's name on the board: "Sharma Haldi" (the client's name, then the function)
create or replace function public.sales_shoot_name(p_title text, p_event text) returns text language sql immutable as $$
  select case when coalesce(trim(p_event), '') = '' then trim(p_title)
              when lower(trim(p_event)) like lower(trim(p_title)) || '%' then trim(p_event)
              else trim(p_title) || ' ' || trim(p_event) end
$$;

-- the family's login: their Gmail(s) on the client's link (004/005), added to any already there
create or replace function public.sales_book_login(p_key text, p_title text, p_phone text, p_emails text[]) returns void
  language plpgsql security definer set search_path = public as $$
declare em text[];
begin
  em := coalesce((select array_agg(lower(trim(x))) from unnest(coalesce(p_emails, '{}')) x where trim(x) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'), '{}');
  if cardinality(em) = 0 or to_regclass('public.client_links') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'client_links' and column_name = 'emails') then return; end if;
  insert into public.client_links (wedding_key, title, phone, emails) values (p_key, left(p_title, 120), nullif(trim(p_phone), ''), em)
  on conflict (wedding_key) do update set emails = (select array(select distinct x from unnest(public.client_links.emails || excluded.emails) x)),
    phone = coalesce(public.client_links.phone, excluded.phone), active = true;
end $$;
revoke all on function public.sales_book_login(text, text, text, text[]) from public, anon, authenticated;

-- book a quotation (admin / manager). p_key = an existing client's key on the board ('w:<name>') to add to, else the client is p_title.
-- p_only = line numbers (0 = first) to do now (later: a date fixed, a function added); null = every line.
create or replace function public.sales_book(p_doc uuid, p_title text, p_key text default null, p_occasion text default null,
    p_contact_name text default null, p_contact_phone text default null, p_emails text[] default null, p_only int[] default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare d public.sales_docs; ttl text; wk text; occ text; i int := -1; l jsonb; nl jsonb := '[]'; ev text; dt text; nm text; found_id text;
  made jsonb := '[]'; linked jsonb := '[]'; tbc jsonb := '[]'; slot text; typ text; cov text; evd jsonb; em text[];
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or the manager can book.'); end if;
  select * into d from public.sales_docs where id = p_doc;
  if d.id is null or d.kind <> 'quotation' then return jsonb_build_object('error', 'Book from a quotation.'); end if;
  if d.status = 'cancelled' then return jsonb_build_object('error', 'This quotation is cancelled or lost.'); end if;
  ttl := left(trim(coalesce(nullif(p_title, ''), d.title, '')), 120);
  if ttl = '' then return jsonb_build_object('error', 'Write the client''s name for the board.'); end if;
  wk := coalesce(nullif(trim(p_key), ''), d.wedding_key, 'w:' || lower(ttl));
  if wk like 'w:%' then   -- the client's name exactly as on the board (its shoots carry it)
    ttl := coalesce((select data ->> 'wedding' from public.docs where collection = 'events' and lower(trim(data ->> 'wedding')) = substr(wk, 3) limit 1), ttl);
  end if;
  occ := case when p_occasion in ('engagement', 'anniversary', 'birthday', 'event', 'other') then p_occasion else null end;
  for l in select * from jsonb_array_elements(d.lines) loop
    i := i + 1;
    if p_only is not null and not (i = any(p_only)) then nl := nl || jsonb_build_array(l); continue; end if;
    ev := nullif(l ->> 'ev', '');
    if ev is not null and exists (select 1 from public.docs where collection = 'events' and id = ev) then
      linked := linked || jsonb_build_array(jsonb_build_object('i', i, 'id', ev)); nl := nl || jsonb_build_array(l); continue;
    end if;
    nm := coalesce(nullif(trim(l ->> 'event'), ''), '');
    if nm = '' then nl := nl || jsonb_build_array(l - 'ev'); continue; end if;   -- an add-on line (album, extra hour): not a shoot
    dt := nullif(l ->> 'date', '');
    if dt is null or dt !~ '^\d{4}-\d{2}-\d{2}$' or coalesce((l ->> 'tbc')::boolean, false) then
      tbc := tbc || jsonb_build_array(jsonb_build_object('i', i, 'event', nm)); nl := nl || jsonb_build_array(l - 'ev'); continue;
    end if;
    nm := public.sales_shoot_name(ttl, nm);
    -- already on the board? same client, same day, same function
    select id into found_id from public.docs
     where collection = 'events' and coalesce(data ->> 'status', '') <> 'cancelled' and data ->> 'date' = dt
       and lower(trim(coalesce(data ->> 'wedding', ''))) = lower(ttl)
       and (lower(data ->> 'name') = lower(nm) or lower(data ->> 'name') like '%' || lower(trim(l ->> 'event')) || '%')
     limit 1;
    if found_id is not null then
      linked := linked || jsonb_build_array(jsonb_build_object('i', i, 'id', found_id));
      nl := nl || jsonb_build_array(l || jsonb_build_object('ev', found_id)); found_id := null; continue;
    end if;
    slot := case when l ->> 'slot' in ('Morning', 'Evening', 'Full day') then l ->> 'slot' else 'Evening' end;
    typ := case when l ->> 'type' in ('full', 'short') then l ->> 'type' when nm ~* 'wedding|shaadi|phera|vivah' then 'full' else 'short' end;
    cov := left(coalesce(nullif(trim(l ->> 'coverage'), ''), ''), 30);
    ev := substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
    evd := jsonb_build_object('id', ev, 'name', left(nm, 120), 'wedding', ttl, 'date', dt, 'slot', slot, 'eventType', typ, 'coverage', cov,
      'tier', case when lower(coalesce(l ->> 'tier', '')) = 'premium' then 'Premium' else 'Standard' end,
      'location', left(coalesce(l ->> 'place', ''), 200), 'status', 'confirmed', 'callTime', '', 'mapLink', '', 'notes', '',
      'contactName', left(coalesce(nullif(trim(p_contact_name), ''), ''), 80), 'contactPhone', left(coalesce(nullif(trim(p_contact_phone), ''), ''), 30),
      'assignments', '[]'::jsonb, 'equipmentIds', '[]'::jsonb, 'assistantIds', '[]'::jsonb, 'bookedFrom', d.id::text);
    if occ is not null then evd := evd || jsonb_build_object('occasion', occ); end if;
    insert into public.docs (collection, id, data) values ('events', ev, evd);
    made := made || jsonb_build_array(jsonb_build_object('i', i, 'id', ev, 'name', nm, 'date', dt));
    nl := nl || jsonb_build_array(l || jsonb_build_object('ev', ev));
  end loop;
  update public.sales_docs set lines = nl, wedding_key = wk, title = coalesce(nullif(title, ''), ttl),
         booked_at = coalesce(booked_at, now()), booked_by = coalesce(booked_by, public.my_email())
   where id = d.id;
  update public.parties set wedding_key = wk where id = d.party and coalesce(wedding_key, '') = '';
  -- the family's login (Gmail), when given
  em := coalesce((select array_agg(lower(trim(x))) from unnest(coalesce(p_emails, '{}')) x where trim(x) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'), '{}');
  perform public.sales_book_login(wk, ttl, p_contact_phone, em);
  -- the deliverables on the family's After shoot list (042's rule: "<function>: <deliverable>", never twice)
  if to_regclass('public.client_deliveries') is not null and to_regprocedure('public.sales_deliv_titles(jsonb)') is not null then
    insert into public.client_deliveries (wedding_key, kind, title, sort, from_doc)
    select wk, 'bill', t.title, least(coalesce((select max(sort) from public.client_deliveries where wedding_key = wk), -1) + (row_number() over (order by t.n))::int, 32000), d.id
      from public.sales_deliv_titles(nl) t
     where not exists (select 1 from public.client_deliveries c where c.wedding_key = wk and lower(c.title) = lower(t.title));
  end if;
  insert into public.sales_log (what, ref_kind, ref_id) values ('Booked quotation ' || d.number || ': ' || jsonb_array_length(made) || ' new shoot(s) on the board'
    || case when jsonb_array_length(linked) > 0 then ', ' || jsonb_array_length(linked) || ' already there' else '' end
    || case when jsonb_array_length(tbc) > 0 then ', ' || jsonb_array_length(tbc) || ' date(s) to confirm' else '' end, 'doc', d.id);
  return jsonb_build_object('ok', true, 'key', wk, 'title', ttl, 'made', made, 'linked', linked, 'tbc', tbc, 'login', cardinality(em) > 0);
end $$;
revoke all on function public.sales_book(uuid, text, text, text, text, text, text[], int[]) from public, anon;
grant execute on function public.sales_book(uuid, text, text, text, text, text, text[], int[]) to authenticated;

-- pencilled dates for the board: open quotations (not booked, not past "valid till"), their functions from today on. No money.
create or replace function public.sales_pencils() returns jsonb
  language sql stable security definer set search_path = public as $$
  select case when not public.is_desk() then '[]'::jsonb else coalesce(jsonb_agg(x order by x ->> 'date'), '[]'::jsonb) end
    from (select jsonb_build_object('doc', d.id, 'number', d.number, 'client', coalesce(nullif(d.title, ''), p.name), 'event', l ->> 'event',
                 'date', l ->> 'date', 'slot', coalesce(l ->> 'slot', ''), 'place', coalesce(l ->> 'place', ''), 'till', d.due_date) as x
            from public.sales_docs d join public.parties p on p.id = d.party, jsonb_array_elements(d.lines) l
           where d.kind = 'quotation' and d.status = 'open' and d.booked_at is null
             and (d.due_date is null or d.due_date >= (now() at time zone 'Asia/Kolkata')::date)
             and coalesce(l ->> 'event', '') <> '' and coalesce(l ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$'
             and l ->> 'date' >= to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD')) s
$$;
revoke all on function public.sales_pencils() from public, anon;
grant execute on function public.sales_pencils() to authenticated;

-- a booked quotation cancelled (or lost) later: its shoots are flagged for the studio to decide; untouched deliverables go
create or replace function public.sales_booking_cancel() returns trigger
  language plpgsql security definer set search_path = public as $$
declare l jsonb;
begin
  if new.kind <> 'quotation' or new.booked_at is null or not (new.status = 'cancelled' and old.status <> 'cancelled') then return null; end if;
  for l in select * from jsonb_array_elements(new.lines) loop
    if coalesce(l ->> 'ev', '') <> '' then
      update public.docs set data = data || jsonb_build_object('bookingCancelled', jsonb_build_object('doc', new.number, 'why', coalesce(new.cancel_why, ''), 'at', now()))
       where collection = 'events' and id = l ->> 'ev';
    end if;
  end loop;
  if to_regclass('public.client_deliveries') is not null then
    delete from public.client_deliveries c where c.from_doc = new.id and c.status = 'waiting' and c.link is null and c.note is null;
  end if;
  return null;
end $$;
drop trigger if exists sales_booking_cancel on public.sales_docs;
create trigger sales_booking_cancel after update of status on public.sales_docs for each row execute function public.sales_booking_cancel();

-- booked_at / booked_by are only set by sales_book (nobody types them); a new quotation never carries old shoot links
-- (SECURITY INVOKER on purpose: current_user is then the caller, and the owner of sales_book inside it)
create or replace function public.sales_booked_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.booked_at := null; new.booked_by := null;
    if new.kind = 'quotation' then new.lines := coalesce((select jsonb_agg(x - 'ev') from jsonb_array_elements(new.lines) x), '[]'::jsonb); end if;
  elsif current_user in ('authenticated', 'anon') and (new.booked_at is distinct from old.booked_at or new.booked_by is distinct from old.booked_by) then
    new.booked_at := old.booked_at; new.booked_by := old.booked_by;
  end if;
  return new;
end $$;
drop trigger if exists sales_booked_guard on public.sales_docs;
create trigger sales_booked_guard before insert or update on public.sales_docs for each row execute function public.sales_booked_guard();
