-- 051 · Photos in 2 or more camera folders (1 Dec 2026, Ravi: "There are some cards of photos with 2 or more folders due to file
-- numbering limit. Give an option to tick extra folder while marking card copy to feed file details correctly.")
-- Run after 048 (or later). Safe to run again. card_copy gets an optional 8th argument p_parts = [{"name": "100CANON", "files": 9999,
-- "size": "180 GB"}, {"name": "101CANON", "files": 1240}]: 2-20 folders, each needs its files; the photos (or, without photos +
-- videos, the files) = their sum; kept on the copy (card_copies.parts) and written in the drive line's note and the card's history.
-- Calls without it work exactly as before.

alter table public.card_copies add column if not exists parts jsonb check (parts is null or jsonb_typeof(parts) = 'array');

drop function if exists public.card_copy(uuid, uuid, text, int, text, jsonb, jsonb);
create or replace function public.card_copy(p_card uuid, p_drive uuid, p_folder text, p_files int, p_size text, p_items jsonb, p_split jsonb default null, p_parts jsonb default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare k public.cards; d public.drives; first_drive uuid; is_bk boolean; it jsonb; ids uuid[] := '{}'; nid uuid; label text;
  ph int; vd int; phs text; vds text; split_txt text; parts jsonb; pt jsonb; pn int; psum int := 0; parts_txt text;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or the manager can mark a card copied.'); end if;
  select * into k from public.cards where id = p_card; if not found then return jsonb_build_object('error', 'Unknown card.'); end if;
  if k.data not in ('hold', 'single') then return jsonb_build_object('error', k.code || ' has nothing waiting to be copied.'); end if;
  select * into d from public.drives where id = p_drive;
  if d.id is null then return jsonb_build_object('error', 'Pick the drive it was copied to.'); end if;
  if d.status <> 'in_use' then return jsonb_build_object('error', d.name || ' is marked ' || replace(d.status, '_', ' ') || '.'); end if;
  -- photos in 2+ camera folders (100CANON, 101CANON … when the file numbers run out): each folder's files, the total is their sum
  if p_parts is not null and jsonb_typeof(p_parts) = 'array' and jsonb_array_length(p_parts) > 0 then
    if jsonb_array_length(p_parts) < 2 or jsonb_array_length(p_parts) > 20 then return jsonb_build_object('error', 'Write 2 to 20 camera folders (or untick "more than one folder").'); end if;
    parts := '[]';
    for pt in select * from jsonb_array_elements(p_parts) loop
      begin pn := nullif(trim(coalesce(pt ->> 'files', '')), '')::int; exception when others then pn := null; end;
      if coalesce(pn, 0) < 1 then return jsonb_build_object('error', 'Each camera folder needs its number of files.'); end if;
      parts := parts || jsonb_build_object('name', coalesce(nullif(left(trim(coalesce(pt ->> 'name', '')), 40), ''), 'Folder ' || (jsonb_array_length(parts) + 1)), 'files', pn,
        'size', nullif(left(trim(coalesce(pt ->> 'size', '')), 20), ''));
      psum := psum + pn;
    end loop;
    select string_agg((x ->> 'name') || ' ' || (x ->> 'files') || coalesce(' (' || (x ->> 'size') || ')', ''), ' + ') into parts_txt from jsonb_array_elements(parts) x;
    if p_split is not null and jsonb_typeof(p_split) = 'object' then p_split := jsonb_set(p_split, '{photos}', to_jsonb(psum)); else p_files := psum; end if;
  end if
;
  if p_split is not null and jsonb_typeof(p_split) = 'object' then
    begin ph := nullif(p_split ->> 'photos', '')::int; vd := nullif(p_split ->> 'videos', '')::int;
    exception when others then return jsonb_build_object('error', 'Photos and videos must be numbers.'); end;
    if coalesce(ph, 0) < 1 or coalesce(vd, 0) < 1 then return jsonb_build_object('error', 'Write how many photos AND how many videos were copied (count them on the drive).'); end if;
    phs := nullif(left(trim(coalesce(p_split ->> 'photo_size', '')), 20), ''); vds := nullif(left(trim(coalesce(p_split ->> 'video_size', '')), 20), '');
    p_files := ph + vd;
    split_txt := ph || ' photos' || coalesce(' (' || phs || ')', '') || ' + ' || vd || ' videos' || coalesce(' (' || vds || ')', '');
  end if;
  if coalesce(p_files, 0) < 1 then return jsonb_build_object('error', 'Write how many files were copied (count them on the drive).'); end if;
  if coalesce(trim(p_folder), '') = '' then return jsonb_build_object('error', 'Write the folder on the drive.'); end if;
  is_bk := k.data = 'single';
  if is_bk then
    select drive into first_drive from public.card_copies where card = k.id and cycle = k.cycle and not card_copies.backup order by at desc limit 1;
    if first_drive = d.id then return jsonb_build_object('error', 'The backup must be on a different drive from the first copy.'); end if;
  end if;
  label := 'from card ' || k.code || ' · ' || trim(p_folder) || ' · ' || coalesce(split_txt, p_files || ' files') || coalesce(' · folders ' || parts_txt, '');
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then p_items := jsonb_build_array(jsonb_build_object('title', 'Card ' || k.code)); end if;
  for it in select * from jsonb_array_elements(p_items) loop
    insert into public.drive_items (drive, wedding_key, title, what, size_label, note)
      values (d.id, nullif(left(it ->> 'wedding_key', 200), ''), left(coalesce(nullif(trim(it ->> 'title'), ''), 'Card ' || k.code), 160), case when is_bk then 'backup' else 'raw' end, nullif(trim(p_size), ''), left(label, 300))
      returning id into nid;
    ids := ids || nid;
  end loop;
  insert into public.card_copies (card, cycle, backup, drive, drive_name, folder, files, size_label, items, by_email, photos, videos, photo_size, video_size, parts)
    values (k.id, k.cycle, is_bk, d.id, d.name, left(trim(p_folder), 200), p_files, nullif(left(trim(p_size), 20), ''), ids, public.my_email(), ph, vd, phs, vds, parts);
  perform set_config('mutos.quiet', '1', true);
  update public.cards set data = case when is_bk then 'copied' else 'single' end, data_since = null where id = k.id;
  perform set_config('mutos.quiet', '', true);
  perform public.card_note(k.id, case when is_bk then 'Backup copied to ' else 'Copied to ' end || d.name || ' / ' || trim(p_folder) || ' (' || coalesce(split_txt, p_files || ' files') || coalesce(', ' || nullif(trim(p_size), ''), '') || coalesce('; folders ' || parts_txt, '') || ')' || case when is_bk then '. Safe: two copies.' else '. Single copy: safe to format, backup pending.' end);
  perform public.drive_note(d.id, (case when is_bk then 'Backup from card ' else 'Copied from card ' end) || k.code || ' into ' || trim(p_folder));
  return jsonb_build_object('ok', true, 'backup', is_bk, 'files', p_files);
end $$;
revoke all on function public.card_copy(uuid, uuid, text, int, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.card_copy(uuid, uuid, text, int, text, jsonb, jsonb, jsonb) to authenticated;
