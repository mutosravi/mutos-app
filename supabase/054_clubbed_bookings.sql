-- 054: clubbed bookings (3 Dec 2026, Ravi: "When a event like sangeet, engagement and reception clubbed with a wedding package, the trailer
-- also gets a single one, not 2 or 3 for all. Also, there gets a clubbing discount on such events.")
-- Run after 053. Safe to run again.
--  1. Deliverables given ONCE per booking: Sales settings `once_deliv` (comma list, default "Trailer"). When several functions list
--     such an item, the merged row keeps the biggest single count and names no functions: "1 Trailer video (1080p)", not
--     "3 Trailer video (1080p) (Engagement, Sangeet, Wedding)". sales-core.js mergeDeliverables() does the same on the print.
--  2. Clubbing discount: `sale_items.club_disc` = % off that item when the quotation / bill also has a Wedding line
--     (set per item in Items; the editor puts it on the line by itself and takes it off when the Wedding goes; decided: short
--     events get none unless an item is given a %). Only the page applies it; totals stay those of 041 / 052.

alter table public.sale_items add column if not exists club_disc numeric;
do $$ begin
  alter table public.sale_items add constraint sale_items_club_ok check (club_disc is null or (club_disc >= 0 and club_disc <= 100));
exception when duplicate_object then null; end $$;
update public.sales_settings set data = data || jsonb_build_object('once_deliv', 'Trailer') where id = 1 and not (data ? 'once_deliv');

-- the words of the "once per booking" list, as keys
create or replace function public.sales_once_keys() returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(k) filter (where k <> ''), '{}') from (
    select public.sales_deliv_key(x) as k
      from regexp_split_to_table(coalesce((select data ->> 'once_deliv' from public.sales_settings where id = 1), 'Trailer'), '\s*[,;\n]\s*') x) s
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
  ), keyed as (select *, public.sales_deliv_key(rest) as k from parts),
  grp as (
    select k, min(n) as n, count(*) as cnt,
           exists (select 1 from unnest(public.sales_once_keys()) o where o <> '' and (' ' || k || ' ') like ('% ' || o || ' %')) as once,
           case when count(num) = count(*) then sum(num) end as total,
           max(num) as most,
           (array_agg(rest order by num desc nulls last, n))[1] as rest,
           (array_agg(part order by n))[1] as part1,
           (select array_agg(f.pre order by f.fn) from (select pre, min(n) as fn from keyed k2 where k2.k = keyed.k and k2.pre <> '' group by pre) f) as fns
      from keyed group by k
  ), txt as (
    select n, cnt, once, coalesce(fns, '{}') as fns,
           case when cnt = 1 then part1
                when once then coalesce(most::text || ' ', '') || rest
                when total is not null then total::text || ' ' || rest else rest end as t
      from grp
  )
  select left(case
           when cardinality(fns) = 0 then t
           when cardinality(fns) = 1 then fns[1] || ': ' || t
           when once then t
           when length(t || ' (' || array_to_string(fns, ', ') || ')') <= 80 then t || ' (' || array_to_string(fns, ', ') || ')'
           else t || ' (' || cardinality(fns) || ' functions)' end, 80) as title, n::int
    from txt where length(t) > 0 order by n
$$;
grant execute on function public.sales_deliv_titles(jsonb) to authenticated;

-- once: lists made before 054 ("2 Trailer video (Sangeet, Wedding)") are redone — only where nobody has touched that bill's / quotation's rows yet
do $do$
declare r record; wk text; base int; first int; n int := 0;
begin
  if to_regclass('public.client_deliveries') is null then return; end if;
  for r in select d.* from public.sales_docs d
            where exists (select 1 from public.client_deliveries c where c.from_doc = d.id)
              and not exists (select 1 from public.client_deliveries c where c.from_doc = d.id and (c.status <> 'waiting' or c.link is not null or c.note is not null))
            order by (d.kind = 'quotation') desc, d.doc_date, d.created_at loop
    select c.wedding_key into wk from public.client_deliveries c where c.from_doc = r.id limit 1;
    if exists (select 1 from public.client_deliveries c where c.from_doc = r.id and lower(c.title) not in (select lower(t.title) from public.sales_deliv_titles(r.lines) t)) then
      select min(sort) into first from public.client_deliveries where from_doc = r.id;
      delete from public.client_deliveries c where c.from_doc = r.id and lower(c.title) not in (select lower(t.title) from public.sales_deliv_titles(r.lines) t);
      select coalesce(max(sort), -1) + 1 into base from public.client_deliveries where wedding_key = wk;
      insert into public.client_deliveries (wedding_key, kind, title, sort, from_doc)
      select wk, 'bill', t.title, least(base + (row_number() over (order by t.n))::int - 1, 32000), r.id
        from public.sales_deliv_titles(r.lines) t
       where not exists (select 1 from public.client_deliveries c where c.wedding_key = wk and lower(c.title) = lower(t.title));
      -- keep the bill's order, where its rows were
      update public.client_deliveries c set sort = least(first + o.i - 1, 32000)
        from (select t.title, row_number() over (order by t.n)::int as i from public.sales_deliv_titles(r.lines) t) o
       where c.from_doc = r.id and lower(c.title) = lower(o.title);
      n := n + 1;
    end if;
  end loop;
  raise notice 'deliverable lists redone for % quotation(s) / bill(s)', n;
end $do$;
