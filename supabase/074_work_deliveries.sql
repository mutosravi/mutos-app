-- 074 · Work desk deliveries (24 Dec 2026, Ravi): studio-only due dates, numbered After shoot rows, editable default services,
-- jobs made from a client's After shoot rows, and "Show to client". Run after 073 (needs 035, 042, 047, 054, 059). Safe to run again.
--
-- · client_deliveries.due_on: the studio's due date, typed by hand; never sent to the client (client_after lists its fields).
-- · client_deliveries.hidden: a row the client does not see (internal work such as photo selection); the team still sees it.
-- · Bills: "3 Reels" on a bill becomes Reel 1, Reel 2, Reel 3 (a count of 2 to 12, not photos / pages / minutes); a full video is one
--   row per function, "Full Video (Haldi)". Once-per-booking items (054) stay one row. Lists nobody has touched yet are redone once.
-- · after_defaults: the studio's default services list, edited inside After shoot (admin / manager); only a pick list.
-- · job_add_delivery(): a job typed in Jobs that is not in the client's After shoot is added there too and linked.
-- · Old jobs with no link are linked to the one After shoot row with the same title.
-- bill requests failed live with "column kit does not exist" (069 was run before the own-kit column was added to it)
alter table public.bill_requests add column if not exists kit boolean not null default false;


alter table public.client_deliveries add column if not exists due_on date;
alter table public.client_deliveries add column if not exists hidden boolean not null default false;

-- "Reels (30-60 sec)" + 2 → "Reel 2 (30-60 sec)"
create or replace function public.sales_deliv_num(p_rest text, p_i int) returns text language sql immutable as $$
  select regexp_replace(trim(regexp_replace(p_rest, '\s*\(.*$', '')), '([^sS])[sS]$', '\1') || ' ' || p_i ||
         coalesce(' ' || substring(p_rest from '\(.*$'), '')
$$;

create or replace function public.sales_deliv_titles(p_lines jsonb) returns table (title text, n int)
  language sql stable security definer set search_path = public as $$
  with parts as (
    select q.pre, r.part, (l.n * 100 + p.m)::int as n,
           nullif(substring(r.part from '^(\d{1,6})\s'), '')::numeric as num,
           case when r.part ~ '^\d{1,6}\s' then trim(regexp_replace(r.part, '^\d{1,6}\s+', '')) else r.part end as rest
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality l(x, n)
    cross join lateral (select trim(regexp_replace(coalesce(nullif(trim(l.x ->> 'event'), ''), l.x ->> 'name', ''), '\s*\((standard|premium)\)\s*$', '', 'i')) as pre) q
    cross join lateral regexp_split_to_table(coalesce(l.x ->> 'deliverables', ''), '\s*([,;\n·]|\s-\s)\s*(?![^(]*\))') with ordinality p(raw, m)
    cross join lateral (select btrim(trim(p.raw), '.') as part) r
    where r.part <> ''
  ), keyed as (select *, public.sales_deliv_key(rest) as k, (public.sales_deliv_key(rest) ~ '(^| )full (video|film|length)') as isfull from parts),
  -- a full video: one row per function, "Full Video (Haldi)"
  fulls as (select pre, min(n) as n, (array_agg(rest order by n))[1] as rest from keyed where isfull group by k, pre),
  grp as (
    select k, min(n) as n, count(*) as cnt,
           exists (select 1 from unnest(public.sales_once_keys()) o where o <> '' and (' ' || k || ' ') like ('% ' || o || ' %')) as once,
           case when count(num) = count(*) then sum(num) end as total,
           max(num) as most,
           (array_agg(rest order by num desc nulls last, n))[1] as rest,
           (array_agg(part order by n))[1] as part1,
           (select array_agg(f.pre order by f.fn) from (select pre, min(n) as fn from keyed k2 where k2.k = keyed.k and k2.pre <> '' group by pre) f) as fns
      from keyed where not isfull group by k
  ), txt as (
    select n, cnt, once, total, rest, coalesce(fns, '{}') as fns,
           (not once and total is not null and total = trunc(total) and total between 2 and 12
            and regexp_replace(rest, '\s*\(.*$', '') !~* '(photo|picture|image|\mpic|page|sheet|minute|\mmin\M|hour|\mhr|\msec)') as split,
           case when cnt = 1 then part1
                when once then coalesce(most::text || ' ', '') || rest
                when total is not null then total::text || ' ' || rest else rest end as t
      from grp
  ), out1 as (
    select left(public.sales_deliv_num(rest, g.i), 80) as title, (n::bigint * 100 + g.i) as n
      from txt cross join lateral generate_series(1, total::int) g(i) where split
    union all
    select left(case
             when cardinality(fns) = 0 then t
             when cardinality(fns) = 1 then fns[1] || ': ' || t
             when once then t
             when length(t || ' (' || array_to_string(fns, ', ') || ')') <= 80 then t || ' (' || array_to_string(fns, ', ') || ')'
             else t || ' (' || cardinality(fns) || ' functions)' end, 80), n::bigint * 100
      from txt where not split and length(t) > 0
    union all
    select left(rest || case when pre <> '' then ' (' || pre || ')' else '' end, 80), n::bigint * 100 from fulls where length(rest) > 0
  )
  select title, (row_number() over (order by n))::int from out1 order by n
$$;
grant execute on function public.sales_deliv_titles(jsonb) to authenticated;

-- once: lists nobody has touched yet (status waiting, no link, no note, no job, no due date) are redone with the rule above
do $do$
declare r record; wk text; base int; first int; cnt int := 0;
begin
  for r in select d.* from public.sales_docs d
            where exists (select 1 from public.client_deliveries c where c.from_doc = d.id)
              and not exists (select 1 from public.client_deliveries c where c.from_doc = d.id
                               and (c.status <> 'waiting' or c.link is not null or c.note is not null or c.job is not null or c.due_on is not null
                                    or exists (select 1 from public.work_jobs j where j.delivery = c.id)))
            order by (d.kind = 'quotation') desc, d.doc_date, d.created_at loop
    select c.wedding_key into wk from public.client_deliveries c where c.from_doc = r.id limit 1;
    if exists (select 1 from public.client_deliveries c where c.from_doc = r.id and lower(c.title) not in (select lower(t.title) from public.sales_deliv_titles(r.lines) t))
       or exists (select 1 from public.sales_deliv_titles(r.lines) t where not exists (select 1 from public.client_deliveries c where c.wedding_key = wk and lower(c.title) = lower(t.title))) then
      select min(sort) into first from public.client_deliveries where from_doc = r.id;
      delete from public.client_deliveries c where c.from_doc = r.id and lower(c.title) not in (select lower(t.title) from public.sales_deliv_titles(r.lines) t);
      select coalesce(max(sort), -1) + 1 into base from public.client_deliveries where wedding_key = wk;
      insert into public.client_deliveries (wedding_key, kind, title, sort, from_doc)
      select wk, 'bill', t.title, least(base + t.n - 1, 32000), r.id
        from public.sales_deliv_titles(r.lines) t
       where not exists (select 1 from public.client_deliveries c where c.wedding_key = wk and lower(c.title) = lower(t.title));
      update public.client_deliveries c set sort = least(coalesce(first, 0) + o.n - 1, 32000)
        from public.sales_deliv_titles(r.lines) o where c.from_doc = r.id and lower(c.title) = lower(o.title);
      cnt := cnt + 1;
    end if;
  end loop;
  raise notice 'deliverable lists redone for % quotation(s) / bill(s)', cnt;
end $do$;

create or replace function public.client_after(p_token uuid) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare l public.client_links; fam boolean; m jsonb; isopen boolean; tot numeric; pd numeric; today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into l from public.client_links where token = p_token and active;
  if l.wedding_key is null then return jsonb_build_object('error', 'This page is not active. Please ask Muto''s.'); end if;
  fam := public.my_email() <> '' and public.my_email() = any(l.emails);
  if not (fam or public.is_desk()) then return jsonb_build_object('error', 'Only the family''s registered Gmail can see this.'); end if;
  m := public.client_money_of(l.wedding_key); isopen := (m ->> 'open')::boolean; tot := (m ->> 'total')::numeric; pd := (m ->> 'paid')::numeric;
  return jsonb_build_object(
    'open', isopen, 'by_hand', (m ->> 'by_hand')::boolean, 'total', tot, 'paid', pd, 'source', m ->> 'source',
    'need', case when tot > 0 then greatest(ceil(tot * 0.9) - pd, 0) else null end,
    'can_claim', fam and ((m ->> 'has_package')::boolean or (m ->> 'bills')::int > 0),
    'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'hidden', coalesce(d.hidden, false), 'kind', d.kind, 'status', d.status, 'note', d.note,
        'has_link', d.link is not null, 'expires_on', d.expires_on, 'expired', d.expires_on is not null and d.expires_on < today,
        'link', case when public.is_desk() or (isopen and (d.expires_on is null or d.expires_on >= today)) then d.link end,
        'code', case when public.is_desk() or (isopen and (d.expires_on is null or d.expires_on >= today)) then d.code end, 'at', d.updated_at) order by d.sort, d.created_at)
      from public.client_deliveries d where d.wedding_key = l.wedding_key and (public.is_desk() or not coalesce(d.hidden, false))), '[]'::jsonb),
    'claims', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'amount', x.amount, 'paid_on', x.paid_on, 'mode', x.mode, 'upi_ref', x.upi_ref,
        'status', x.status, 'why', x.why, 'at', x.at) order by x.at desc)
      from public.client_pay_claims x where x.wedding_key = l.wedding_key), '[]'::jsonb));
end $$;

-- the studio's default services (a pick list inside After shoot)
create table if not exists public.after_defaults (
  id         uuid primary key default gen_random_uuid(),
  title      text not null check (length(trim(title)) between 1 and 80),
  note       text check (note is null or length(note) <= 500),
  sort       int not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists after_defaults_title on public.after_defaults (lower(title));
alter table public.after_defaults enable row level security;
grant select, insert, update, delete on public.after_defaults to authenticated;
drop policy if exists after_defaults_read on public.after_defaults;
create policy after_defaults_read on public.after_defaults for select to authenticated using (public.is_desk());
drop policy if exists after_defaults_write on public.after_defaults;
create policy after_defaults_write on public.after_defaults for all to authenticated using (public.is_staff()) with check (public.is_staff());
insert into public.after_defaults (title, note, sort)
select * from (values
  ('Raw JPGs', 'These are the original photos straight from our cameras, unedited and unsorted. They may include blinks, blurred or repeated shots, test frames and moments caught mid-movement. Your edited photos are selected and colour-corrected separately. Please keep this folder as a complete backup of your day.', 0),
  ('Edited Photos', null, 1),
  ('Wedding Trailer', null, 2),
  ('Reels', null, 3),
  ('Full Video (Engagement)', null, 4),
  ('Full Video (Haldi)', null, 5),
  ('Full Video (Mehndi)', null, 6),
  ('Full Video (Wedding)', null, 7),
  ('Full Video (Reception)', null, 8),
  ('Photo Frames (16x24)', null, 9),
  ('Kwikpic Face Recognition (Full access)', 'Full access: the complete photo gallery on Kwikpic. For the client only; please do not forward this link. Open it, take a selfie, and Kwikpic also shows every photo you are in. Download any photo in full quality.', 10),
  ('Kwikpic Face Recognition (Partial access)', 'Partial access: share this link with your guests. Each guest takes a selfie and sees only the photos they appear in, not the full gallery. They can download their own photos.', 11)) v(title, note, sort)
 where not exists (select 1 from public.after_defaults);

-- a job typed in Jobs that is not in the client's After shoot: add it there (studio: admin, manager, supervisor) and give back its id
create or replace function public.job_add_delivery(p_key text, p_title text, p_show boolean default true) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare t text := left(trim(coalesce(p_title, '')), 80); d public.client_deliveries;
begin
  if not public.is_desk() then return jsonb_build_object('error', 'Only the studio adds jobs.'); end if;
  if coalesce(p_key, '') = '' then return jsonb_build_object('error', 'Pick the client.'); end if;
  if t = '' then return jsonb_build_object('error', 'Type what the job is.'); end if;
  select * into d from public.client_deliveries where wedding_key = p_key and lower(title) = lower(t) limit 1;
  if d.id is null then
    insert into public.client_deliveries (wedding_key, kind, title, sort, hidden)
      values (p_key, 'job', t, (select coalesce(max(sort), -1) + 1 from public.client_deliveries where wedding_key = p_key), not coalesce(p_show, true))
      returning * into d;
  end if;
  return jsonb_build_object('ok', true, 'id', d.id, 'title', d.title);
end $$;
revoke execute on function public.job_add_delivery(text, text, boolean) from public, anon;
grant execute on function public.job_add_delivery(text, text, boolean) to authenticated;

alter table public.work_jobs disable trigger user;
-- once: old jobs with no link → the one After shoot row of that client with the same title ("Reel · Haldi" style names are matched too)
update public.work_jobs j set delivery = x.did
  from (select j2.id as jid, min(c.id::text)::uuid as did, count(*) as n
          from public.work_jobs j2 join public.client_deliveries c on c.wedding_key = j2.wedding_key
           and lower(c.title) in (lower(coalesce(j2.title, '')), lower(coalesce(j2.title, '') || ' (' || coalesce(j2.fn_label, '') || ')'))
         where j2.delivery is null group by j2.id) x
 where j.id = x.jid and x.n = 1
   and not exists (select 1 from public.work_jobs o where o.delivery = x.did);
alter table public.work_jobs enable trigger user;
