-- 082 (29 Dec 2026, Ravi: a public page for new leads, no login — portfolio, packages and "Build your quote"; decided on the
-- "Muto's lead page designs" canvas: estimate only, never a quotation; prices shown as "Starting from"; GST extra; 30 % off
-- Engagement / Sangeet / Reception when booked with a Wedding; "12 years · 500+ weddings"). Run after 050 and 054 (any later
-- file is fine); safe to run again.
--   · sale_items.web: shown on the lead page (default yes; the extra-hour line no).
--   · 30 % clubbing discount set on the Engagement/Sangeet/Reception items that have none yet (also used by the Sales desk).
--   · leads.estimate: what the lead picked on the page and what it came to (worked out here, never taken from the page).
--   · web_posts: the portfolio (photos, reels, trailers, full videos, pre-weddings, Khat); written by the studio in the app.
--   · web_page(): everything the page shows, for anyone (no login): business details, counts, the price list, live posts.
--   · web_enquiry(p): the lead's "Send to Muto's" → a lead in Sales desk → Leads (source website) with the estimate;
--     the same phone with an open enquiry adds to it instead. Limits: 3 a day per phone, 60 an hour in all, a hidden
--     honeypot field must be empty.
--   · lead_notices: queued for the Worker, which tells admin / co-admin / managers on their phones.

alter table public.sale_items add column if not exists web boolean not null default true;
update public.sale_items set web = false where category = 'Extra' and web;
update public.sale_items set club_disc = 30
 where category = 'Function' and coalesce(club_disc, 0) = 0;

alter table public.leads add column if not exists estimate jsonb;

update public.sales_settings set data = jsonb_build_object(
    'web_bio', 'Wedding photography is a responsibility.',
    'web_weddings', '500+', 'web_years', '12') || data
 where id = 1;

-- ── the portfolio ───────────────────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.web_posts (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('photos', 'reel', 'trailer', 'full', 'prewed', 'khat')),
  title       text not null check (length(trim(title)) between 1 and 120),        -- usually the couple
  func        text check (length(func) <= 60),                                     -- Haldi, Wedding…
  place       text check (length(place) <= 80),
  caption     text check (length(caption) <= 2000),
  photos      jsonb not null default '[]' check (jsonb_typeof(photos) = 'array'),   -- [{ src, w, h }] in order, first = cover
  video_url   text check (video_url is null or video_url ~ '^https://'),
  duration    text check (length(duration) <= 12),
  wedding_key text check (length(wedding_key) <= 200),
  shot_on     date,
  pinned      boolean not null default false,
  status      text not null default 'live' check (status in ('draft', 'live', 'hidden')),
  created_by  text not null default public.my_email(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists web_posts_live on public.web_posts (status, kind, pinned desc, created_at desc);
alter table public.web_posts enable row level security;
drop policy if exists wp_read on public.web_posts;
create policy wp_read on public.web_posts for select to authenticated using (public.is_staff());
drop policy if exists wp_write on public.web_posts;
create policy wp_write on public.web_posts for all to authenticated using (public.is_staff()) with check (public.is_staff());
revoke all on public.web_posts from anon;
grant select, insert, update, delete on public.web_posts to authenticated;

-- ── what the page shows ─────────────────────────────────────────────────────────────────────────────────────────────
create or replace function public.web_page() returns jsonb
  language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'studio', (select jsonb_build_object(
        'name', coalesce(data->>'name', 'Muto''s'), 'phone', data->>'phone', 'instagram', data->>'instagram',
        'address', data->>'address', 'website', data->>'website', 'bio', data->>'web_bio',
        'weddings', data->>'web_weddings', 'years', data->>'web_years') from public.sales_settings where id = 1),
    'items', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'tier', tier, 'category', category,
        'price', price, 'team', team, 'deliverables', deliverables, 'hours', hours, 'club', club_disc) order by sort, name)
      from public.sale_items where active and web), '[]'),
    'posts', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'title', title, 'func', func, 'place', place,
        'caption', caption, 'photos', photos, 'video', video_url, 'duration', duration, 'pinned', pinned,
        'at', coalesce(shot_on, created_at::date)) order by pinned desc, created_at desc)
      from (select * from public.web_posts where status = 'live' order by pinned desc, created_at desc limit 400) p), '[]'),
    'counts', coalesce((select jsonb_object_agg(kind, n) from (select kind, count(*) n from public.web_posts where status = 'live' group by kind) k), '{}'));
$$;
revoke all on function public.web_page() from public;
grant execute on function public.web_page() to anon, authenticated;

-- ── the lead's estimate → Leads ─────────────────────────────────────────────────────────────────────────────────────
create table if not exists public.lead_notices (
  id         bigserial primary key,
  lead       uuid not null references public.leads(id),
  name       text,
  summary    text,
  total      numeric,
  created_at timestamptz not null default now(),
  sent_at    timestamptz,
  result     text
);
alter table public.lead_notices enable row level security;
revoke all on public.lead_notices from anon, authenticated;

create or replace function public.web_enquiry(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  nm text := left(trim(coalesce(p->>'name', '')), 120);
  ph text := right(regexp_replace(coalesce(p->>'phone', ''), '\D', '', 'g'), 10);
  v_tier text := case when p->>'tier' = 'premium' then 'premium' else 'standard' end;
  fns jsonb := '[]'; lines jsonb := '[]'; f jsonb; it public.sale_items; ev text; cat text;
  total numeric := 0; amt numeric; club numeric; has_wed boolean := false; addon text; nf int := 0;
  lid uuid; existing uuid; summary text;
begin
  if coalesce(p->>'hp', '') <> '' then return jsonb_build_object('ok', true); end if;           -- a bot filled the hidden box
  if length(nm) < 2 then raise exception 'Please write your name.'; end if;
  if ph !~ '^[6-9][0-9]{9}$' then raise exception 'Please write a 10-digit mobile number.'; end if;
  if (select count(*) from public.leads where source = 'website' and created_at > now() - interval '1 hour') >= 60
     or (select count(*) from public.lead_notices n join public.leads l on l.id = n.lead
          where right(regexp_replace(coalesce(l.phone, ''), '\D', '', 'g'), 10) = ph and n.created_at > now() - interval '1 day') >= 3 then
    raise exception 'We already have your request. Our team will call you soon.';
  end if;
  -- functions: wedding → Wedding package, engagement / sangeet / reception → Function, anything else → Short event (5 hours)
  for f in select * from jsonb_array_elements(coalesce(p->'functions', '[]')) loop
    exit when nf >= 12;
    ev := lower(trim(coalesce(f->>'event', '')));
    continue when ev = '';
    if ev = 'wedding' then has_wed := true; end if;
    nf := nf + 1;
  end loop;
  if nf = 0 then raise exception 'Please pick at least one function.'; end if;
  nf := 0;
  for f in select * from jsonb_array_elements(coalesce(p->'functions', '[]')) loop
    exit when nf >= 12;
    ev := lower(trim(coalesce(f->>'event', '')));
    continue when ev = '';
    nf := nf + 1;
    cat := case when ev = 'wedding' then 'Wedding' when ev in ('engagement', 'sangeet', 'reception') then 'Function' else 'Short event' end;
    select * into it from public.sale_items where active and web and category = cat and tier = v_tier order by sort limit 1;
    amt := coalesce(it.price, 0); club := 0;
    if has_wed and cat = 'Function' and coalesce(it.club_disc, 0) > 0 then club := round(amt * it.club_disc / 100); end if;
    total := total + amt - club;
    fns := fns || jsonb_build_object('event', initcap(ev), 'date', nullif(left(coalesce(f->>'date', ''), 10), ''), 'place', nullif(left(trim(coalesce(f->>'place', '')), 80), ''),
                          'slot', case when f->>'slot' in ('Morning', 'Evening', 'Full day') then f->>'slot' end);
    lines := lines || jsonb_build_object('name', initcap(ev), 'item', it.name, 'amount', amt, 'club', club);
  end loop;
  for addon in select jsonb_array_elements_text(coalesce(p->'addons', '[]')) limit 20 loop
    select * into it from public.sale_items where active and web and id::text = addon and category not in ('Wedding', 'Function', 'Short event');
    continue when it.id is null;
    total := total + it.price;
    lines := lines || jsonb_build_object('name', it.name, 'item', it.name, 'amount', it.price, 'club', 0);
  end loop;
  summary := (select string_agg(x->>'event', ', ') from jsonb_array_elements(fns) x);

  select id into existing from public.leads
   where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = ph and status in ('new', 'contacted', 'quoted')
   order by created_at desc limit 1;
  if existing is not null then
    update public.leads set estimate = jsonb_build_object('tier', v_tier, 'lines', lines, 'total', total, 'at', now()),
           functions = case when status = 'new' then fns else functions end, updated_at = now()
     where id = existing;
    insert into public.lead_log (lead, kind, what, by_email)
      values (existing, 'note', 'Sent a new estimate from the website: ' || initcap(v_tier) || ' · ' || coalesce(summary, '') || ' · ₹' || to_char(total, 'FM99,99,99,999') || ' + GST', 'website');
    lid := existing;
  else
    insert into public.leads (name, phone, source, source_note, occasion, functions, notes, status, next_follow, estimate, created_by)
      values (nm, ph, 'website', 'Lead page estimate', 'wedding', fns, nullif(left(trim(coalesce(p->>'note', '')), 2000), ''), 'new',
              (now() at time zone 'Asia/Kolkata')::date, jsonb_build_object('tier', v_tier, 'lines', lines, 'total', total, 'at', now()), 'website')
      returning id into lid;
  end if;
  insert into public.lead_notices (lead, name, summary, total) values (lid, nm, initcap(v_tier) || ' · ' || coalesce(summary, ''), total);
  return jsonb_build_object('ok', true, 'total', total);
end $$;
revoke all on function public.web_enquiry(jsonb) from public;
grant execute on function public.web_enquiry(jsonb) to anon, authenticated;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'web_posts') then
    execute 'alter publication supabase_realtime add table public.web_posts';
  end if;
end $$;
