-- 061: a quotation always has an enquiry (Leads).
-- Ravi, 10 Dec 2026: "I created a quotation for a new party which must add to leads automatically".
-- Run after 050 (any later file is fine). Safe to run again.
--
--  • A NEW quotation saved without an enquiry is joined to the client's open enquiry (new / contacted / quoted) with the
--    same party or the same last 10 digits of the mobile (the newest one when there are several). When there is none, a
--    new enquiry is made from the party: name, mobile, email, the functions on the quotation (event, date, slot, place),
--    kind of client from the line names, source "repeat" when the party already had a bill or a booked quotation (else
--    "other", note "From quotation <number>": the team sets the real source), assigned to whoever made the quotation and a
--    follow-up 3 days later. 050's trigger then marks it quoted and writes the timeline as for any quotation.
--  • One-time: every quotation already made without an enquiry (not cancelled) gets one the same way, oldest first;
--    a booked or billed one makes the enquiry Booked. No follow-up date on these (they would all fall due at once).

create or replace function public.sales_quote_lead(p_party uuid, p_lines jsonb, p_number text, p_doc_date date, p_by text, p_follow boolean)
  returns uuid language plpgsql security definer set search_path = public as $$
declare p public.parties; lid uuid; ph text; fns jsonb; txt text; occ text; src text;
begin
  select * into p from public.parties where id = p_party;
  if not found then return null; end if;
  ph := right(regexp_replace(coalesce(p.phone, ''), '\D', '', 'g'), 10);
  select l.id into lid from public.leads l
   where l.status in ('new', 'contacted', 'quoted')
     and (l.party = p.id or (length(ph) = 10 and right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10) = ph))
   order by l.updated_at desc limit 1;
  if lid is not null then return lid; end if;

  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
           'event', left(coalesce(nullif(trim(x ->> 'event'), ''), x ->> 'name'), 80),
           'date', case when coalesce(x ->> 'tbc', '') not in ('true', '1') and (x ->> 'date') ~ '^\d{4}-\d{2}-\d{2}$' then x ->> 'date' end,
           'slot', nullif(x ->> 'slot', ''), 'place', left(nullif(trim(x ->> 'place'), ''), 120)))), '[]'::jsonb)
    into fns from jsonb_array_elements(coalesce(p_lines, '[]')) x
   where nullif(trim(x ->> 'event'), '') is not null;
  select lower(string_agg(coalesce(x ->> 'event', '') || ' ' || coalesce(x ->> 'name', ''), ' ')) into txt
    from jsonb_array_elements(coalesce(p_lines, '[]')) x;
  txt := coalesce(txt, '');
  occ := case when txt ~ 'wedding|shaadi|vivah|phera|haldi|mehndi|sangeet' then 'wedding'
              when txt ~ 'engagement|roka|sagan|ring' then 'engagement'
              when txt ~ 'anniversary' then 'anniversary'
              when txt ~ 'birthday|bday' then 'birthday'
              when txt ~ 'event|corporate|launch|conference' then 'event'
              else 'wedding' end;
  src := case when exists (select 1 from public.sales_docs d where d.party = p.id and d.status <> 'cancelled'
                            and (d.kind in ('invoice', 'gst_invoice') or (d.kind = 'quotation' and d.booked_at is not null))) then 'repeat' else 'other' end;
  insert into public.leads (name, phone, email, source, source_note, occasion, functions, city, party, wedding_key, assigned_to, next_follow, next_note, created_by)
  values (left(p.name, 120), left(nullif(p.phone, ''), 20), left(nullif(p.email, ''), 120), src,
          left('From quotation ' || coalesce(nullif(p_number, ''), ''), 200), occ, fns, left(nullif(p.state, ''), 80), p.id, p.wedding_key,
          nullif(p_by, ''),
          case when p_follow then greatest(coalesce(p_doc_date, current_date), current_date) + 3 end,
          case when p_follow then left('Follow up on quotation ' || coalesce(nullif(p_number, ''), ''), 200) end,
          coalesce(nullif(p_by, ''), 'quotation'))
  returning id into lid;
  return lid;
end $$;
revoke all on function public.sales_quote_lead(uuid, jsonb, text, date, text, boolean) from public, anon, authenticated;

create or replace function public.sales_docs_new_lead() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'quotation' and new.lead is null and new.party is not null then
    new.lead := public.sales_quote_lead(new.party, new.lines, new.number, new.doc_date, coalesce(public.my_email(), new.created_by), true);
  end if;
  return new;
end $$;
-- BEFORE triggers run in name order: after sales_docs_rules (number given) and sales_docs_zpaid
drop trigger if exists sales_docs_zzlead on public.sales_docs;
create trigger sales_docs_zzlead before insert on public.sales_docs for each row execute function public.sales_docs_new_lead();

-- one-time: quotations made before this file
do $$
declare d record; lid uuid; n int := 0;
begin
  for d in select * from public.sales_docs where kind = 'quotation' and lead is null and party is not null and status <> 'cancelled' order by created_at loop
    lid := public.sales_quote_lead(d.party, d.lines, d.number, d.doc_date, d.created_by, false);
    if lid is null then continue; end if;
    update public.sales_docs set lead = lid where id = d.id;   -- 050's trigger: quote_doc, quoted, timeline
    if d.booked_at is not null or d.status = 'converted' then
      update public.leads set status = 'booked', wedding_key = coalesce(d.wedding_key, wedding_key), next_follow = null, next_note = null
       where id = lid and status <> 'booked';
    end if;
    n := n + 1;
  end loop;
  raise notice '061: % quotation(s) given an enquiry', n;
end $$;
