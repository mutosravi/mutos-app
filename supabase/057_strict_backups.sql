-- 057 (4 Dec 2026, Ravi: "I never marked backup or copy of 'sidhharth jaunpur events' in nas but it is showing backed up in nas";
-- "one traditional video card was already copied and second card was also copied of same style"). Run after 033 (any later file fine; safe to run again).
-- Two different cards of the same function and style made drive lines with the SAME name ("Client · Wedding (Video traditional)"),
-- and a line on another drive with the same name was taken as a backup. Now only a real link counts as another copy:
--   • a line copied / backed up / moved from it (from_item), or
--   • the other copy of the SAME card in the SAME round.
-- The Cards page now also puts the card's number on every new line ("… (Video traditional) · C07"), so two cards never share a name.
-- This file: drive_line_has_copy (the "last copy" warning when data is deleted from a drive) without the same-name rule, and
-- card_use_edit (moving a note to another shoot) keeps the card number on the lines it renames.

create or replace function public.drive_line_has_copy(p_item uuid, p_skip uuid[]) returns boolean
  language sql stable security definer set search_path = public as $$
  with l as (select * from public.drive_items where id = p_item)
  select exists (
    select 1 from public.drive_items x, l
    where x.id <> l.id and not (x.id = any(p_skip)) and (x.removed_at is null or x.moved_to is not null)
      and (x.from_item = l.id or x.id = l.from_item
           or (x.from_item is not null and x.from_item = l.from_item)))
  or exists (   -- another copy of the same card round still on a drive
    select 1 from public.card_copies c0 join public.cards k on k.id = c0.card and c0.cycle = k.cycle
    join public.card_copies c1 on c1.card = c0.card and c1.cycle = c0.cycle and c1.id <> c0.id
    where p_item = any(c0.items)
      and exists (select 1 from public.drive_items y where y.id = any(c1.items) and not (y.id = any(p_skip)) and (y.removed_at is null or y.moved_to is not null))) $$;
revoke all on function public.drive_line_has_copy(uuid, uuid[]) from public, anon;

create or replace function public.card_use_edit(p_use uuid, p_event text, p_shoot text, p_wedding text, p_new_title text, p_old_title text, p_wedding_key text, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare u public.card_uses; k public.cards; n_used int; ids uuid[]; moved int := 0; txt text;
begin
  if not public.is_staff() then return jsonb_build_object('error', 'Only the admin or the manager can move a card''s note to another shoot.'); end if;
  select * into u from public.card_uses where id = p_use; if not found then return jsonb_build_object('error', 'This note is gone.'); end if;
  if not u.used then return jsonb_build_object('error', 'This note says the card was not used.'); end if;
  if coalesce(trim(p_shoot), '') = '' then return jsonb_build_object('error', 'Pick the shoot.'); end if;
  if coalesce(trim(p_why), '') = '' then return jsonb_build_object('error', 'Write why (e.g. "team wrote the wrong function").'); end if;
  if nullif(trim(p_event), '') is not distinct from u.event_id and trim(p_shoot) = coalesce(u.shoot, '') then return jsonb_build_object('error', 'That is already the shoot on this note.'); end if;
  select * into k from public.cards where id = u.card;
  txt := k.code || ': moved from ' || coalesce(u.shoot, '?') || ' to ' || trim(p_shoot) || ' by ' || public.me_label() || ' (' || left(trim(p_why), 200) || ')';
  -- the old shoot's history keeps a line saying where the footage went
  if u.event_id is not null then
    insert into public.client_log (event_id, wedding, shoot, card, kind, what) values (u.event_id, u.wedding, u.shoot, k.id, 'card', left(txt, 600));
  end if;
  update public.card_uses set event_id = nullif(left(trim(p_event), 100), ''), shoot = left(trim(p_shoot), 160), wedding = nullif(left(trim(p_wedding), 160), '') where id = p_use;
  -- the drive lines made from this card's copies in that round follow the note
  select count(*) into n_used from public.card_uses where card = k.id and cycle = u.cycle and used;
  select coalesce(array_agg(x), '{}') into ids from public.card_copies cc, unnest(cc.items) x where cc.card = k.id and cc.cycle = u.cycle;
  if coalesce(array_length(ids, 1), 0) > 0 and coalesce(trim(p_new_title), '') <> '' then
    -- lines named with the card's number (057) keep it: "<new title> · C07"
    update public.drive_items set title = left(left(trim(p_new_title), 150) || case when title like '% · ' || k.code then ' · ' || k.code else '' end, 160),
        wedding_key = nullif(left(trim(coalesce(p_wedding_key, '')), 200), '')
      where id = any(ids) and removed_at is null and (n_used = 1 or title = trim(p_old_title) or title = left(left(trim(p_old_title), 150) || ' · ' || k.code, 160));
    get diagnostics moved = row_count;
  end if;
  -- a note from an earlier round is not "on the card" any more, so the trigger below would not reach the new shoot: write it here
  if u.cycle <> k.cycle and nullif(trim(p_event), '') is not null then
    insert into public.client_log (event_id, wedding, shoot, card, kind, what) values (left(trim(p_event), 100), nullif(trim(p_wedding), ''), trim(p_shoot), k.id, 'card',
      left(k.code || ': footage of round ' || u.cycle || ' moved here from ' || coalesce(u.shoot, '?') || ' by ' || public.me_label() || ' (' || left(trim(p_why), 200) || ')', 600));
  end if;
  -- the card's own log (and, through the trigger, the new shoot's history)
  perform public.card_note(k.id, 'Note moved from ' || coalesce(u.shoot, '?') || ' to ' || trim(p_shoot) || ' by ' || public.me_label() || ' (' || left(trim(p_why), 200) || ')'
    || case when moved > 0 then '. ' || moved || ' drive line' || case when moved > 1 then 's' else '' end || ' renamed.' else '' end);
  return jsonb_build_object('ok', true, 'drive_lines', moved);
end $$;
revoke all on function public.card_use_edit(uuid, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.card_use_edit(uuid, text, text, text, text, text, text, text) to authenticated;
