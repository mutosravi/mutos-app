-- 050 · Leads (enquiries) on the Sales desk (1 Dec 2026, Ravi: "Leads option with all required features in sales desk which also
-- integrates with sales desk and others"). Run after 049.
--  • leads      = one enquiry: who, where it came from, what kind of client, the functions asked about (dates may be unknown),
--                 budget, guests, notes, who follows it up and when next (next_follow = a date, not a status).
--  • status     = new → contacted → quoted → booked, or lost (with the same reasons as a lost quotation, 049). A call / WhatsApp /
--                 meeting written in its log makes a new lead "contacted" by itself.
--  • lead_log   = its timeline (notes, calls, WhatsApps, meetings, status changes, quotation made / booked / lost). Append-only.
--  • a quotation made from a lead (sales_docs.lead) moves it along by itself: quotation made → quoted (+ its party);
--    quotation booked (049's sales_book) → booked (+ the board client); quotation lost → lost with the same reason.
--  • sales_pencils() now also returns the dated functions of open enquiries with no quotation yet (kind 'lead'), so the board
--    shows "✎ Enquiry" on those dates. No money in them.
-- Only admin + manager (is_staff()), like the rest of the Sales desk. Nothing is deleted.

create table if not exists public.leads (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(trim(name)) between 1 and 120),
  phone           text check (length(phone) <= 20),
  email           text check (length(email) <= 120),
  source          text not null default 'other' check (source in ('instagram', 'whatsapp', 'website', 'referral', 'walk-in', 'call', 'vendor', 'wedding site', 'repeat', 'other')),
  source_note     text check (length(source_note) <= 200),            -- who referred, which post, which planner…
  occasion        text not null default 'wedding' check (occasion in ('wedding', 'engagement', 'anniversary', 'birthday', 'event', 'other')),
  functions       jsonb not null default '[]' check (jsonb_typeof(functions) = 'array'),   -- [{ event, date, slot, place }]
  city            text check (length(city) <= 80),
  budget          numeric check (budget is null or budget >= 0),
  guests          int check (guests is null or guests between 0 and 100000),
  notes           text check (length(notes) <= 2000),
  status          text not null default 'new' check (status in ('new', 'contacted', 'quoted', 'booked', 'lost')),
  lost_reason     text check (lost_reason is null or lost_reason in ('price', 'date taken', 'went elsewhere', 'no reply', 'other')),
  lost_note       text check (length(lost_note) <= 300),
  assigned_to     text check (length(assigned_to) <= 120),             -- Gmail of who follows it up
  next_follow     date,
  next_note       text check (length(next_note) <= 200),
  quote_doc       uuid references public.sales_docs(id),
  party           uuid references public.parties(id),
  wedding_key     text check (length(wedding_key) <= 200),
  last_contact_at timestamptz,
  created_by      text not null default public.my_email(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists leads_status on public.leads (status, next_follow);
create index if not exists leads_phone on public.leads (phone);

create table if not exists public.lead_log (
  id       bigserial primary key,
  lead     uuid not null references public.leads(id),
  at       timestamptz not null default now(),
  by_email text not null default public.my_email(),
  kind     text not null default 'note' check (kind in ('note', 'call', 'whatsapp', 'meeting', 'status', 'quote', 'booked', 'lost', 'follow')),
  what     text not null check (length(what) between 1 and 1000)
);
create index if not exists lead_log_lead on public.lead_log (lead, at);

alter table public.sales_docs add column if not exists lead uuid references public.leads(id);

-- ── rules ───────────────────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.leads_rules() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  new.name := trim(new.name);
  new.phone := nullif(trim(coalesce(new.phone, '')), '');
  new.email := nullif(lower(trim(coalesce(new.email, ''))), '');
  if new.status = 'lost' and new.lost_reason is null then raise exception 'Say why it was lost'; end if;
  if new.status <> 'lost' then new.lost_reason := null; new.lost_note := null; end if;
  if tg_op = 'INSERT' then
    new.created_by := public.my_email(); new.created_at := now();
  else
    new.created_by := old.created_by; new.created_at := old.created_at;
  end if;
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists leads_rules on public.leads;
create trigger leads_rules before insert or update on public.leads for each row execute function public.leads_rules();

-- the timeline writes itself for a new enquiry and every status change
create or replace function public.leads_log_trg() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.lead_log (lead, kind, what) values (new.id, 'status',
      'Enquiry added' || case when new.source <> 'other' then ' (' || new.source || coalesce(': ' || nullif(new.source_note, ''), '') || ')' else coalesce(' (' || nullif(new.source_note, '') || ')', '') end);
  elsif new.status is distinct from old.status then
    insert into public.lead_log (lead, kind, what) values (new.id, case when new.status = 'lost' then 'lost' else 'status' end,
      case new.status when 'new' then 'Back to New' when 'contacted' then 'Contacted' when 'quoted' then 'Quoted'
        when 'booked' then 'Booked' else 'Lost: ' || new.lost_reason || coalesce(' · ' || nullif(new.lost_note, ''), '') end
      || case when old.status = 'lost' then ' (opened again)' else '' end);
  end if;
  return null;
end $$;
drop trigger if exists leads_log_trg on public.leads;
create trigger leads_log_trg after insert or update on public.leads for each row execute function public.leads_log_trg();

-- a log line: by is always the signed-in person; a call / WhatsApp / meeting counts as contact (a new lead becomes contacted)
create or replace function public.lead_log_rules() returns trigger   -- security invoker on purpose: current_user is the caller
  language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then new.by_email := public.my_email(); new.at := now(); end if;
  new.what := trim(new.what);
  return new;
end $$;
drop trigger if exists lead_log_rules on public.lead_log;
create trigger lead_log_rules before insert on public.lead_log for each row execute function public.lead_log_rules();

create or replace function public.lead_log_contact() returns trigger
  language plpgsql security definer set search_path = public as $$
begin
  if new.kind in ('call', 'whatsapp', 'meeting') then
    update public.leads set last_contact_at = new.at, status = case when status = 'new' then 'contacted' else status end where id = new.lead;
  end if;
  return null;
end $$;
drop trigger if exists lead_log_contact on public.lead_log;
create trigger lead_log_contact after insert on public.lead_log for each row execute function public.lead_log_contact();

-- a quotation made from a lead moves it along: made → quoted, booked → booked, lost → lost (same reason)
create or replace function public.sales_docs_lead() returns trigger
  language plpgsql security definer set search_path = public as $$
declare l public.leads;
begin
  if new.lead is null or new.kind <> 'quotation' then return null; end if;
  select * into l from public.leads where id = new.lead;
  if not found then return null; end if;
  if tg_op = 'INSERT' or new.lead is distinct from old.lead then
    update public.leads set quote_doc = new.id, party = coalesce(party, new.party),
           status = case when status in ('new', 'contacted') then 'quoted' else status end where id = l.id;
    insert into public.lead_log (lead, kind, what) values (l.id, 'quote', 'Quotation ' || coalesce(nullif(new.number, ''), 'made') || ' · ₹' || to_char(new.total, 'FM99,99,99,990'));
    return null;
  end if;
  if new.booked_at is not null and old.booked_at is null then
    update public.leads set status = 'booked', wedding_key = coalesce(new.wedding_key, wedding_key), next_follow = null, next_note = null where id = l.id;
    insert into public.lead_log (lead, kind, what) values (l.id, 'booked', 'Booked from quotation ' || new.number || coalesce(' as ' || nullif(new.title, ''), ''));
  elsif new.status = 'cancelled' and old.status <> 'cancelled' and new.booked_at is null and new.lost_reason is not null and l.status not in ('booked', 'lost') then
    update public.leads set status = 'lost', lost_reason = new.lost_reason, lost_note = left('Quotation ' || new.number || ': ' || coalesce(new.cancel_why, ''), 300),
           next_follow = null, next_note = null where id = l.id;
  end if;
  return null;
end $$;
drop trigger if exists sales_docs_lead on public.sales_docs;
create trigger sales_docs_lead after insert or update on public.sales_docs for each row execute function public.sales_docs_lead();

-- pencilled dates on the board: open quotations (049) + open enquiries with no quotation yet. No money, no phone.
create or replace function public.sales_pencils() returns jsonb
  language sql stable security definer set search_path = public as $$
  select case when not public.is_desk() then '[]'::jsonb else coalesce(jsonb_agg(x order by x ->> 'date'), '[]'::jsonb) end
    from (select jsonb_build_object('kind', 'quote', 'doc', d.id, 'number', d.number, 'client', coalesce(nullif(d.title, ''), p.name), 'event', l ->> 'event',
                 'date', l ->> 'date', 'slot', coalesce(l ->> 'slot', ''), 'place', coalesce(l ->> 'place', ''), 'till', d.due_date) as x
            from public.sales_docs d join public.parties p on p.id = d.party, jsonb_array_elements(d.lines) l
           where d.kind = 'quotation' and d.status = 'open' and d.booked_at is null
             and (d.due_date is null or d.due_date >= (now() at time zone 'Asia/Kolkata')::date)
             and coalesce(l ->> 'event', '') <> '' and coalesce(l ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$'
             and l ->> 'date' >= to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD')
          union all
          select jsonb_build_object('kind', 'lead', 'lead', e.id, 'client', e.name, 'event', coalesce(nullif(f ->> 'event', ''), 'Enquiry'),
                 'date', f ->> 'date', 'slot', coalesce(f ->> 'slot', ''), 'place', coalesce(nullif(f ->> 'place', ''), e.city, ''), 'status', e.status)
            from public.leads e, jsonb_array_elements(e.functions) f
           where e.status in ('new', 'contacted') and e.quote_doc is null
             and coalesce(f ->> 'date', '') ~ '^\d{4}-\d{2}-\d{2}$'
             and f ->> 'date' >= to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD')) s
$$;
revoke all on function public.sales_pencils() from public, anon;
grant execute on function public.sales_pencils() to authenticated;

-- ── access: admin + manager only; nothing is deleted; the log is append-only ────────────────────────────────────────
alter table public.leads enable row level security;
alter table public.lead_log enable row level security;
revoke all on public.leads, public.lead_log from anon, authenticated;
drop policy if exists leads_staff on public.leads;
create policy leads_staff on public.leads for all to authenticated using (public.is_staff()) with check (public.is_staff());
drop policy if exists lead_log_read on public.lead_log;
create policy lead_log_read on public.lead_log for select to authenticated using (public.is_staff());
drop policy if exists lead_log_add on public.lead_log;
create policy lead_log_add on public.lead_log for insert to authenticated with check (public.is_staff() and kind in ('note', 'call', 'whatsapp', 'meeting', 'follow'));
grant select, insert, update on public.leads to authenticated;
grant select, insert on public.lead_log to authenticated;
grant usage, select on sequence public.lead_log_id_seq to authenticated;
