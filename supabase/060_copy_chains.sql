-- 060 (6 Dec 2026, Ravi: "SC Srivastava is copied in M2, NAS and SC Srivastava HDD but when checked in M2 it only shows backup in
-- NAS"): the HDD copy was made FROM the NAS copy, so it was linked to the NAS line and not to the M2 line. Copies of copies count
-- now. Run after 057 (any later file is fine). Safe to run again.
--   · drive_line_family(item): every line joined to it by from_item links (any number of steps, both ways, also through a line that
--     was later removed or moved) or by belonging to the same card round (card_copies of one card and one cycle).
--   · drive_line_has_copy (057's, redefined): the "last copy" check when data is deleted uses that family; only a line on ANOTHER
--     drive that stays (live, or moved = the data is listed elsewhere) counts.
-- The app's drive badges, the Backup by client view and the daily Excel use the same rule (drives-ui.js family(), worker/logs.js).

create or replace function public.drive_line_family(p_item uuid) returns setof uuid
  language sql stable security definer set search_path = public as $$
  with recursive edges(a, b) as (
      select id, from_item from public.drive_items where from_item is not null
    union all
      select r.first, x from (select c.card, c.cycle, (array_agg(i order by c.at, i))[1] as first, array_agg(i) as all_items
                               from public.card_copies c, unnest(c.items) i group by c.card, c.cycle) r, unnest(r.all_items) x
      where x <> r.first),
  fam(id) as (
      select p_item
    union
      select case when e.a = f.id then e.b else e.a end from fam f join edges e on e.a = f.id or e.b = f.id)
  select id from fam where id <> p_item $$;
revoke all on function public.drive_line_family(uuid) from public, anon;
grant execute on function public.drive_line_family(uuid) to authenticated;

create or replace function public.drive_line_has_copy(p_item uuid, p_skip uuid[]) returns boolean
  language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.drive_items x, public.drive_items l
    where l.id = p_item and x.id in (select public.drive_line_family(p_item))
      and x.drive <> l.drive and not (x.id = any(coalesce(p_skip, '{}')))
      and (x.removed_at is null or x.moved_to is not null)) $$;
revoke all on function public.drive_line_has_copy(uuid, uuid[]) from public, anon;
