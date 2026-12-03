-- 053: deliverables of several functions are merged (3 Dec 2026, Ravi: "Also merge deliveries when multiple events are added";
-- decided: on the printed quotation / bill AND on the client's After shoot list). Run after 042 (049 picks it up too). Safe to run again.
-- One row per kind of deliverable: the same item written on several functions is one row, numbers added up, functions named:
--   Haldi "25 Edited photographs" + Wedding "100 Edited photographs"  →  "125 Edited photographs (Haldi, Wedding)"
--   a deliverable of one function only keeps 042's title  →  "Wedding: 1 Trailer video (1080p)"
-- Items are the same when their words match (case, punctuation and a plural "s" ignored) after the leading number.
-- public/sales-core.js mergeDeliverables() does the same in the page (the printed bill).

create or replace function public.sales_deliv_key(p text) returns text language sql immutable as $$
  select trim(regexp_replace(regexp_replace(lower(coalesce(p, '')), '[^a-z0-9]+', ' ', 'g'), '([a-z]{3,})s\M', '\1', 'g'))
$$;

create or replace function public.sales_deliv_titles(p_lines jsonb) returns table (title text, n int)
  language sql immutable set search_path = public as $$
  with parts as (
    select q.pre, r.part, (l.n * 100 + p.m)::int as n,
           nullif(substring(r.part from '^(\d{1,6})\s'), '')::numeric as num,
           case when r.part ~ '^\d{1,6}\s' then trim(regexp_replace(r.part, '^\d{1,6}\s+', '')) else r.part end as rest
    from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) with ordinality l(x, n)
    cross join lateral (select trim(regexp_replace(coalesce(nullif(trim(l.x ->> 'event'), ''), l.x ->> 'name', ''), '\s*\((standard|premium)\)\s*$', '', 'i')) as pre) q
    cross join lateral regexp_split_to_table(coalesce(l.x ->> 'deliverables', ''), '\s*([,;\n·]|\s-\s)\s*(?![^(]*\))') with ordinality p(raw, m)
    cross join lateral (select btrim(trim(p.raw), '.') as part) r
    where r.part <> ''
  ), keyed as (select *, public.sales_deliv_key(rest) as k from parts where public.sales_deliv_key(rest) <> '' or rest <> ''),
  grp as (
    select k, min(n) as n, count(*) as cnt,
           case when count(num) = count(*) then sum(num) end as total,
           (array_agg(rest order by num desc nulls last, n))[1] as rest,
           (array_agg(part order by n))[1] as part1,
           (select array_agg(f.pre order by f.fn) from (select pre, min(n) as fn from keyed k2 where k2.k = keyed.k and k2.pre <> '' group by pre) f) as fns
      from keyed group by k
  ), txt as (
    select n, cnt, coalesce(fns, '{}') as fns,
           case when cnt = 1 then part1 when total is not null then total::text || ' ' || rest else rest end as t
      from grp
  )
  select left(case
           when cardinality(fns) = 0 then t
           when cardinality(fns) = 1 then fns[1] || ': ' || t
           when length(t || ' (' || array_to_string(fns, ', ') || ')') <= 80 then t || ' (' || array_to_string(fns, ', ') || ')'
           else t || ' (' || cardinality(fns) || ' functions)' end, 80) as title, n::int
    from txt where length(t) > 0 order by n
$$;

-- once: lists made before 053 (one row per function) are merged — only where nobody has touched that bill's / quotation's rows yet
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
  raise notice 'deliverables merged for % quotation(s) / bill(s)', n;
end $do$;
