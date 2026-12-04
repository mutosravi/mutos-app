-- 058 (4 Dec 2026, Ravi: "always consider the file number and size in such cases and never mark backup until both tallies").
-- Run after 051 (any later file fine; safe to run again).
-- A card was copied, used AGAIN without a handover or a new note, and copied again: the app took the second copy as the backup of the
-- first, though it held different footage. Now:
--   • card_copy marks a copy as the BACKUP only when its files and size tally with the first copy of the same round
--     (photos + videos: each count, and each size when the first copy has them; sizes are compared to the precision typed:
--     "100 GB" = "100.3 GB", "1.2 TB" = "1180 GB", "100 GB" <> "101 GB"). Otherwise it refuses and says what differs.
--   • every copy needs its size (so the next copy can be checked).
--   • card_reused(card, why): "Used again" — whoever has the card (or the admin / manager) says it was used again after being
--     copied: a new round starts, the card goes red (hold: do not format) and the last round's notes are carried over (same shoot;
--     the admin can move them). The copy form's "New footage (card was used again)" does this, then records the copy as the
--     first copy of the new round.

-- size text → GB (decimal, as Finder shows): "120 GB", "1.2 TB", "800 MB", "120gb", "1,5 TB"
create or replace function public.card_gb(t text) returns numeric language sql immutable as $$
  select case when m is null then null else replace(m[1], ',', '.')::numeric * case lower(m[2]) when 'tb' then 1000 when 'mb' then 0.001 else 1 end end
  from (select regexp_match(coalesce(t, ''), '([0-9]+(?:[.,][0-9]+)?)\s*(tb|gb|mb)', 'i') m) x $$;
-- how exact the typed size is, in GB: "100 GB" → 1, "100.35 GB" → 0.01, "1.2 TB" → 100
create or replace function public.card_gb_step(t text) returns numeric language sql immutable as $$
  select case when m is null then null else power(10::numeric, -coalesce(length(split_part(replace(m[1], ',', '.'), '.', 2)), 0)) * case lower(m[2]) when 'tb' then 1000 when 'mb' then 0.001 else 1 end end
  from (select regexp_match(coalesce(t, ''), '([0-9]+(?:[.,][0-9]+)?)\s*(tb|gb|mb)', 'i') m) x $$;
-- two sizes tally when they differ by no more than the rounding of the less exact one
create or replace function public.card_size_same(a text, b text) returns boolean language sql immutable as $$
  select public.card_gb(a) is not null and public.card_gb(b) is not null
     and abs(public.card_gb(a) - public.card_gb(b)) <= greatest(public.card_gb_step(a), public.card_gb_step(b)) / 2 + 0.000001 $$;
create or replace function public.card_gb_text(t text) returns text language sql immutable as $$ select coalesce(nullif(trim(t), ''), 'no size') $$;

-- what does not tally between the first copy f and this one (null = everything tallies)
create or replace function public.card_tally_miss(f public.card_copies, p_files int, p_size text, ph int, vd int, phs text, vds text) returns text
  language plpgsql immutable as $$
declare m text[] := '{}';
begin
  if f.photos is not null and f.videos is not null and ph is not null and vd is not null then
    if f.photos <> ph then m := m || ('photos ' || ph || ' here, ' || f.photos || ' in the first copy'); end if;
    if f.videos <> vd then m := m || ('videos ' || vd || ' here, ' || f.videos || ' in the first copy'); end if;
    if f.photo_size is not null and f.video_size is not null then
      if not public.card_size_same(f.photo_size, phs) then m := m || ('photos size ' || public.card_gb_text(phs) || ' here, ' || f.photo_size || ' in the first copy'); end if;
      if not public.card_size_same(f.video_size, vds) then m := m || ('videos size ' || public.card_gb_text(vds) || ' here, ' || f.video_size || ' in the first copy'); end if;
    elsif f.size_label is not null and not public.card_size_same(f.size_label, p_size) then
      m := m || ('size ' || public.card_gb_text(p_size) || ' here, ' || f.size_label || ' in the first copy');
    end if;
  else
    if f.files <> p_files then m := m || ('files ' || p_files || ' here, ' || f.files || ' in the first copy'); end if;
    if f.size_label is not null and not public.card_size_same(f.size_label, p_size) then
      m := m || ('size ' || public.card_gb_text(p_size) || ' here, ' || f.size_label || ' in the first copy'); end if;
  end if;
  return case when array_length(m, 1) is null then null else array_to_string(m, '; ') end;
end $$;

create or replace function public.card_copy(p_card uuid, p_drive uuid, p_folder text, p_files int, p_size text, p_items jsonb, p_split jsonb default null, p_parts jsonb default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare k public.cards; d public.drives; f public.card_copies; miss text; size_note text := ''; first_drive uuid; is_bk boolean; it jsonb; ids uuid[] := '{}'; nid uuid; label text;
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
  if coalesce(trim(p_size), '') = '' or public.card_gb(p_size) is null then return jsonb_build_object('error', 'Write the size as the drive shows it (e.g. 120 GB).'); end if;
  if coalesce(trim(p_folder), '') = '' then return jsonb_build_object('error', 'Write the folder on the drive.'); end if;
  is_bk := k.data = 'single';
  if is_bk then
    select drive into first_drive from public.card_copies where card = k.id and cycle = k.cycle and not card_copies.backup order by at desc limit 1;
    if first_drive = d.id then return jsonb_build_object('error', 'The backup must be on a different drive from the first copy.'); end if;
    -- 058: a backup only when its files and size tally with the first copy (4 Dec 2026, Ravi: "never mark backup until both tallies")
    select * into f from public.card_copies where card = k.id and cycle = k.cycle and not card_copies.backup order by at desc limit 1;
    if f.id is not null then
      miss := public.card_tally_miss(f, p_files, p_size, ph, vd, phs, vds);
      if miss is not null then
        return jsonb_build_object('error', 'Not marked as backup: ' || miss || '. Count again on the drive. If the card was used again after the first copy, choose "New footage".', 'mismatch', true);
      end if;
      if f.size_label is null then size_note := ' (size not checked: the first copy has no size)'; end if;
    end if;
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
  perform public.card_note(k.id, case when is_bk then 'Backup copied to ' else 'Copied to ' end || d.name || ' / ' || trim(p_folder) || ' (' || coalesce(split_txt, p_files || ' files') || coalesce(', ' || nullif(trim(p_size), ''), '') || coalesce('; folders ' || parts_txt, '') || ')' || case when is_bk then '. Files and size tally with the first copy' || size_note || '. Safe: two copies.' else '. Single copy: safe to format, backup pending.' end);
  perform public.drive_note(d.id, (case when is_bk then 'Backup from card ' else 'Copied from card ' end) || k.code || ' into ' || trim(p_folder));
  return jsonb_build_object('ok', true, 'backup', is_bk, 'files', p_files);
end $$;
revoke all on function public.card_copy(uuid, uuid, text, int, text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.card_copy(uuid, uuid, text, int, text, jsonb, jsonb, jsonb) to authenticated;

create or replace function public.card_reused(p_card uuid, p_why text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare k public.cards; me uuid := public.my_person(); old int; n int;
begin
  select * into k from public.cards where id = p_card; if not found then return jsonb_build_object('error', 'Unknown card.'); end if;
  if not ((k.holder is not null and k.holder = me) or public.is_staff()) then return jsonb_build_object('error', 'Only whoever has ' || k.code || ' (or the admin / manager) can say it was used again.'); end if;
  if k.data not in ('single', 'copied') then return jsonb_build_object('error', case when k.data = 'hold' then k.code || ' is already red: its footage is not copied yet.' else k.code || ' is empty: write what is on it instead.' end); end if;
  old := k.cycle;
  perform set_config('mutos.quiet', '1', true);
  update public.cards set data = 'hold', data_since = now(), cycle = cycle + 1 where id = k.id;
  perform set_config('mutos.quiet', '', true);
  insert into public.card_uses (card, cycle, used, event_id, shoot, wedding, media, style, camera, note, by_email, by_person)
    select card, old + 1, true, event_id, shoot, wedding, media, style, camera, left('Used again' || coalesce(': ' || nullif(trim(p_why), ''), ''), 200), public.my_email(), me
    from public.card_uses where card = k.id and cycle = old and used;
  get diagnostics n = row_count;
  perform public.card_note(k.id, 'Used again by ' || public.me_label() || coalesce(' (' || left(nullif(trim(p_why), ''), 200) || ')', '') ||
    ': new footage, not copied yet. Round ' || (old + 1) || ' started; do not format.' || case when n > 0 then ' Same shoot as before (' || n || ' note' || case when n > 1 then 's' else '' end || ' carried over).' else '' end);
  return jsonb_build_object('ok', true, 'cycle', old + 1, 'notes', n);
end $$;
revoke all on function public.card_reused(uuid, text) from public, anon;
grant execute on function public.card_reused(uuid, text) to authenticated;
