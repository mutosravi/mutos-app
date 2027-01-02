-- Muto's app · A sales bill puts its client on the board (2 Jan 2027, Ravi: "I made a sales invoice but no client was added and linked
-- and his name is also not showing in client's list"). Run once, after 049_booking_to_board.sql. Safe to run again.
-- sales_book (049) now also takes an invoice / GST invoice: its functions become board shoots (no crew), the bill and its party get the
-- client, the client's Gmail login and the deliverables follow, exactly as a booked quotation. A bill must leave at least one shoot for
-- that client on the board (the Clients list is made from board shoots); lines without a date wait as "date to confirm".

create or replace function public.sales_book(p_doc uuid, p_title text, p_key text default null, p_occasion text default null,
    p_contact_name text default null, p_contact_phone text default null, p_emails text[] default null, p_only int[] default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare d public.sales_docs; ttl text; wk text; occ text; i int := -1; l jsonb; nl jsonb := '[]'; ev text; dt text; nm text; found_id text;
  made jsonb := '[]'; linked jsonb := '[]'; tbc jsonb := '[]'; slot text; typ text; cov text; evd jsonb; em text[];
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or the manager can book.'); end if;
  select * into d from public.sales_docs where id = p_doc;
  if d.id is null or d.kind not in ('quotation', 'invoice', 'gst_invoice') then return jsonb_build_object('error', 'Put a quotation or a sales bill on the board.'); end if;
  if d.status = 'cancelled' then return jsonb_build_object('error', case when d.kind = 'quotation' then 'This quotation is cancelled or lost.' else 'This bill is cancelled.' end); end if;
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
  -- 090: a bill must leave the client on the board (the Clients list comes from board shoots)
  if d.kind <> 'quotation' and jsonb_array_length(made) = 0 and jsonb_array_length(linked) = 0
     and not exists (select 1 from public.docs where collection = 'events' and lower(trim(coalesce(data ->> 'wedding', ''))) = lower(ttl)) then
    raise exception 'Give at least one function a name and a date, so the client shows on the board.';
  end if;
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
  insert into public.sales_log (what, ref_kind, ref_id) values (case when d.kind = 'quotation' then 'Booked quotation ' else 'Put bill on the board ' end || d.number || ': ' || jsonb_array_length(made) || ' new shoot(s) on the board'
    || case when jsonb_array_length(linked) > 0 then ', ' || jsonb_array_length(linked) || ' already there' else '' end
    || case when jsonb_array_length(tbc) > 0 then ', ' || jsonb_array_length(tbc) || ' date(s) to confirm' else '' end, 'doc', d.id);
  return jsonb_build_object('ok', true, 'key', wk, 'title', ttl, 'made', made, 'linked', linked, 'tbc', tbc, 'login', cardinality(em) > 0);
end $$;
revoke all on function public.sales_book(uuid, text, text, text, text, text, text[], int[]) from public, anon;
grant execute on function public.sales_book(uuid, text, text, text, text, text, text[], int[]) to authenticated;
