-- 068 (19 Dec 2026, Ravi: "Copy can also be done on the same drive"). Run after 034 (any later file fine; safe to run again).
-- drive_copy_here(drive, moves [{id, path}]): copies of lines in another folder of the SAME drive, in one go (all or nothing,
-- one line in the drive's history). Whoever may edit the drive (can_drive). A same-drive copy is NOT a backup: no card changes,
-- and the copies count as one family with the original (from_item), so another drive is still needed for "backed up".

create or replace function public.drive_copy_here(p_drive uuid, p_moves jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare d public.drives; m jsonb; it public.drive_items; nid uuid; np text; n int := 0; total int; folders text;
begin
  select * into d from public.drives where id = p_drive;
  if d.id is null then return jsonb_build_object('error', 'Unknown drive.'); end if;
  if d.status <> 'in_use' then return jsonb_build_object('error', d.name || ' is marked ' || replace(d.status, '_', ' ') || '.'); end if;
  if not public.can_drive(d.id) then return jsonb_build_object('error', 'Only the studio or whoever has the drive can copy on it.'); end if;
  if jsonb_typeof(p_moves) <> 'array' or jsonb_array_length(p_moves) = 0 then return jsonb_build_object('error', 'Pick the folders.'); end if;
  total := jsonb_array_length(p_moves);
  if total > 20000 then return jsonb_build_object('error', 'Too many at once.'); end if;
  if (select count(distinct i.id) from jsonb_array_elements(p_moves) x join public.drive_items i on i.id = (x ->> 'id')::uuid
      where i.drive = d.id and i.removed_at is null) <> total then
    return jsonb_build_object('error', 'Some of these are no longer on ' || d.name || '. Open the drive again and retry.'); end if;
  for m in select * from jsonb_array_elements(p_moves) loop
    np := public.drive_path(m ->> 'path');
    if np is null then return jsonb_build_object('error', 'Every item needs a folder to go to.'); end if;
    if np = (select public.drive_path(i.path) from public.drive_items i where i.id = (m ->> 'id')::uuid) then
      return jsonb_build_object('error', 'Pick another folder: a copy cannot go into the folder it is already in.'); end if;
  end loop;
  begin
    perform set_config('mutos.quiet', '1', true);
    for m in select * from jsonb_array_elements(p_moves) loop
      select * into it from public.drive_items where id = (m ->> 'id')::uuid;
      np := public.drive_path(m ->> 'path');
      insert into public.drive_items (drive, wedding_key, title, what, size_label, files, path, note, from_item, no_backup, no_backup_why)
        values (d.id, it.wedding_key, it.title, it.what, it.size_label, it.files, np, it.note, it.id, it.no_backup, it.no_backup_why)
        returning id into nid;
      perform set_config('mutos.quiet', '1', true);
      update public.drive_items set path = np where id = nid;
      n := n + 1;
    end loop;
    perform set_config('mutos.quiet', '', true);
  exception when others then
    perform set_config('mutos.quiet', '', true);
    return jsonb_build_object('error', 'Nothing was copied: ' || sqlerrm);
  end;
  select string_agg(distinct split_part(coalesce(i.path, i.title), '/', 1), ', ') into folders
    from jsonb_array_elements(p_moves) x join public.drive_items i on i.id = (x ->> 'id')::uuid;
  perform public.drive_note(d.id, left('Copied ' || folders || ' to another folder on this drive (not a backup)', 400) || ' (' || n || ' item' || case when n = 1 then '' else 's' end || ', ' || public.me_label() || ')');
  return jsonb_build_object('ok', true, 'done', n);
end $$;
revoke all on function public.drive_copy_here(uuid, jsonb) from public, anon;
grant execute on function public.drive_copy_here(uuid, jsonb) to authenticated;
