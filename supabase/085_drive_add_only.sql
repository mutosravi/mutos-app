-- 085: whoever holds a drive may only ADD data to it (30 Dec 2026, Ravi: "They can only add a new folder with project
-- details or if something else added, they cannot change or modify the existing data").
-- Admin, co-admin and managers (is_staff) still change, move, copy, rename and delete lines. A holder can add new
-- lines (a new folder with its data), never a copy of an existing line, and cannot change a line once it is there.
-- Everyone on People keeps reading every drive (008's select policies), so they can see where data is.
-- The SQL editor and the server (no sign-in) are not limited. Run after 068 (any later file fine). Safe to run again.

create or replace function public.drive_items_add_only() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('request.jwt.claims', true), '') = '' or public.is_staff() then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if new.from_item is not null then raise exception 'Only the admin or a manager can copy data that is already on a drive. You can add new data.'; end if;
    return new;
  end if;
  raise exception 'Only the admin or a manager can change data that is already on a drive. You can add new data.';
end $$;
drop trigger if exists drive_items_add_only on public.drive_items;
create trigger drive_items_add_only before insert or update or delete on public.drive_items
  for each row execute function public.drive_items_add_only();
