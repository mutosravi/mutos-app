-- 071 · A manager (or supervisor / gear manager) who also shoots sees his own bill (23 Dec 2026, Ravi: "how does a manager who
-- is also a shooter sees his bill?" → yes, with the extra rule). Run after 070. Safe to run again.
--
-- The admin's board links every login whose Gmail is the Login Gmail on a shooter / assistant to that name (members.person_key;
-- the role does not change). A bill and bill requests can be read by the admin, the co-admin and the person they belong to,
-- whatever his role; he sends requests like the rest of the team. Other people's bills and all rates stay hidden from him.
-- Extra rule: a manager or supervisor cannot change his own past shoots on the board (short/full, being on it, the date, bill
-- corrections, deleting, or adding himself to a past shoot): that goes to the admin as a bill request ("My bill").

create or replace function public.bill_request_add(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  k text := public.my_person_key(); r public.bill_requests; kd text := p ->> 'kind'; ev text := nullif(trim(coalesce(p ->> 'event_id', '')), '');
  nm text := nullif(trim(coalesce(p ->> 'ev_name', '')), ''); dt date; tp text := nullif(p ->> 'ev_type', '');
begin
  if k is null or public.my_role() = 'owner' then
    return jsonb_build_object('error', 'Only a team member signed in with his own Gmail can send bill requests.');
  end if;
  if kd is null or kd not in ('not_done', 'switch', 'full', 'extra', 'add', 'kit', 'accept') then
    return jsonb_build_object('error', 'Pick what to correct.');
  end if;
  begin dt := nullif(p ->> 'ev_date', '')::date; exception when others then return jsonb_build_object('error', 'The date is not valid.'); end;
  if kd = 'accept' then
    if coalesce(p ->> 'season', '') = '' then return jsonb_build_object('error', 'No season picked.'); end if;
    insert into public.bill_requests (person_key, name, kind, season, amount, status, decided_by, decided_at, applied)
      values (k, left(p ->> 'name', 80), 'accept', p ->> 'season', nullif(p ->> 'amount', '')::numeric, 'approved', public.my_email(), now(), 'Bill accepted')
      returning * into r;
    return jsonb_build_object('ok', true, 'id', r.id);
  end if;
  if kd <> 'add' and ev is null then return jsonb_build_object('error', 'Pick the shoot.'); end if;
  if kd = 'add' and ev is null and (nm is null or dt is null) then return jsonb_build_object('error', 'Type the shoot''s name and date, or pick it from the list.'); end if;
  if kd = 'add' and dt is not null and dt > (now() at time zone 'Asia/Kolkata')::date then return jsonb_build_object('error', 'Only shoots already done can be added.'); end if;
  if kd = 'switch' and coalesce(p ->> 'other_key', '') = '' then return jsonb_build_object('error', 'Pick who did it instead of you.'); end if;
  if kd = 'add' and (tp is null) then return jsonb_build_object('error', 'Pick short or full.'); end if;
  if length(coalesce(p ->> 'note', '')) > 300 then return jsonb_build_object('error', 'Keep the note under 300 letters.'); end if;
  if ev is not null and exists (select 1 from public.bill_requests where person_key = k and status = 'pending' and kind = kd and event_id = ev) then
    return jsonb_build_object('error', 'Already sent for this shoot. Wait for Muto''s to answer.');
  end if;
  if (select count(*) from public.bill_requests where person_key = k and status = 'pending') >= 40 then
    return jsonb_build_object('error', '40 requests are already waiting. Wait for Muto''s to answer them first.');
  end if;
  insert into public.bill_requests (person_key, name, kind, season, event_id, ev_date, ev_name, ev_slot, ev_type, rec_id, other_key, other_name, note, amount, kit)
    values (k, left(p ->> 'name', 80), kd, p ->> 'season', ev, dt, nm, nullif(p ->> 'ev_slot', ''), tp, nullif(p ->> 'rec_id', ''),
            nullif(p ->> 'other_key', ''), left(nullif(p ->> 'other_name', ''), 80), nullif(trim(coalesce(p ->> 'note', '')), ''), nullif(p ->> 'amount', '')::numeric,
            coalesce((p ->> 'kit')::boolean, false) or kd = 'kit')
    returning * into r;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.bill_request_withdraw(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.bill_requests;
begin
  select * into r from public.bill_requests where id = p_id;
  if r.id is null or r.person_key is distinct from public.my_person_key() then
    return jsonb_build_object('error', 'Not your request.');
  end if;
  if r.status <> 'pending' then return jsonb_build_object('error', 'Muto''s already answered this request.'); end if;
  update public.bill_requests set status = 'withdrawn', decided_at = now(), decided_by = public.my_email() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.bill_day_shoots(p_date date) returns jsonb
  language sql stable security definer set search_path = public as $$
  select case when public.my_role() in ('owner', 'manager') or public.my_person_key() is not null then coalesce(jsonb_agg(x order by x ->> 'slot', x ->> 'name'), '[]'::jsonb) else '[]'::jsonb end
  from (
    select jsonb_build_object('id', e.id, 'name', e.data ->> 'name', 'slot', e.data ->> 'slot', 'type', coalesce(e.data ->> 'eventType', 'short'),
      'team', coalesce((select jsonb_agg(jsonb_build_object('name', s.data ->> 'name', 'id', s.id))
                 from public.docs s
                where s.collection in ('shooters', 'assistants')
                  and (s.id in (select a ->> 'memberId' from jsonb_array_elements(coalesce(e.data -> 'assignments', '[]'::jsonb)) a)
                       or s.id in (select jsonb_array_elements_text(coalesce(e.data -> 'assistantIds', '[]'::jsonb))))), '[]'::jsonb)) as x
      from public.docs e
     where e.collection = 'events' and e.data ->> 'date' = to_char(p_date, 'YYYY-MM-DD') and coalesce(e.data ->> 'status', '') <> 'cancelled'
  ) q $$;

drop policy if exists crew_bills_select on public.crew_bills;
create policy crew_bills_select on public.crew_bills for select to authenticated
  using (public.is_owner() or (person_key is not null and person_key = public.my_person_key()));
drop policy if exists bill_requests_select on public.bill_requests;
create policy bill_requests_select on public.bill_requests for select to authenticated
  using (public.is_owner() or (person_key is not null and person_key = public.my_person_key()));

-- his own board records: the name he is linked to, and every record carrying his Gmail
create or replace function public.my_board_ids() returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(d.id), '{}') from public.docs d
   where d.collection in ('shooters', 'assistants')
     and ((public.my_person_key() is not null and lower(trim(d.data ->> 'name')) = public.my_person_key())
          or (public.my_email() <> '' and lower(d.data ->> 'email') = public.my_email())) $$;

create or replace function public.ev_people(e jsonb) returns text[] language sql immutable as $$
  select coalesce(array_agg(distinct x), '{}') from (
    select a ->> 'memberId' as x from jsonb_array_elements(coalesce(e -> 'assignments', '[]'::jsonb)) a
    union all select jsonb_array_elements_text(coalesce(e -> 'assistantIds', '[]'::jsonb))) q where x is not null $$;

create or replace function public.docs_own_past_guard() returns trigger language plpgsql security definer set search_path = public as $$
declare
  mine text[]; today text := to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD');
  o jsonb := case when tg_op = 'INSERT' then null else old.data end;
  n jsonb := case when tg_op = 'DELETE' then null else new.data end;
  col text := case when tg_op = 'DELETE' then old.collection else new.collection end;
  past boolean; was text[]; now_ text[]; mo text[]; mn text[];
begin
  if col <> 'events' or coalesce(public.my_real_role(), '') not in ('manager', 'supervisor') then return coalesce(new, old); end if;
  past := coalesce(o ->> 'date', '9999') < today or coalesce(n ->> 'date', '9999') < today;
  if not past then return coalesce(new, old); end if;
  mine := public.my_board_ids();
  if cardinality(mine) = 0 then return coalesce(new, old); end if;
  was := case when o is null then '{}' else public.ev_people(o) end;
  now_ := case when n is null then '{}' else public.ev_people(n) end;
  mo := array(select unnest(was) intersect select unnest(mine));
  mn := array(select unnest(now_) intersect select unnest(mine));
  if cardinality(mo) = 0 and cardinality(mn) = 0 then return coalesce(new, old); end if;
  if o is null or n is null
     or (select array_agg(x order by x) from unnest(mo) x) is distinct from (select array_agg(x order by x) from unnest(mn) x)
     or (o -> 'eventType') is distinct from (n -> 'eventType')
     or (o -> 'billAdj') is distinct from (n -> 'billAdj')
     or (o -> 'date') is distinct from (n -> 'date')
     or (o -> 'status') is distinct from (n -> 'status') then
    raise exception 'Changes to your own past shoot go to the admin: use My bill.' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists docs_own_past_guard on public.docs;
create trigger docs_own_past_guard before insert or update or delete on public.docs for each row execute function public.docs_own_past_guard();
