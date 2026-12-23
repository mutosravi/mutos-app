-- 069 · Shooters' bill requests (23 Dec 2026, Ravi: "all shooters billing needs to be done … in app only").
-- Run after 068 (any later file fine). Safe to run again.
-- A crew login (shooter or assistant) checks his season bill on crew.html (Bill tab, built from his crew_feed page) and asks for
-- corrections; only the admin (owner) approves. Approving is done from the admin's board, which first corrects the board
-- (switch / remove / full / extra short / add), then records the decision here with bill_request_decide.
--   kind not_done   I didn't do this shoot            (event_id)
--        switch     Someone else did it instead of me (event_id, other_key = that person's page key)
--        full       This short event was full for me  (event_id; only short events)
--        extra      The full event ran over: +1 short (event_id; only full events, also ones made full)
--        add        I did a shoot not on my bill      (event_id of a board shoot, or ev_name/ev_slot typed; rec_id = which of
--                   my roles; ev_type short/full; other_key = the person I replaced, optional)
--        kit        I brought my own kit to this shoot (event_id; shooters; paid at his own-kit rates when set)
--        accept     My bill is correct                (season, amount = the total he saw; recorded as approved at once)

create table if not exists public.bill_requests (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  person_key  text not null,
  name        text,
  by_email    text not null default public.my_email(),
  kind        text not null check (kind in ('not_done', 'switch', 'full', 'extra', 'add', 'accept')),
  season      text,
  event_id    text,
  ev_date     date,
  ev_name     text check (ev_name is null or length(ev_name) <= 120),
  ev_slot     text,
  ev_type     text check (ev_type is null or ev_type in ('short', 'full')),
  rec_id      text,
  other_key   text,
  other_name  text,
  note        text check (note is null or length(note) <= 300),
  amount      numeric,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  why         text check (why is null or length(why) <= 300),
  applied     text,
  decided_by  text,
  decided_at  timestamptz
);
-- own kit (23 Dec 2026, Ravi: "few of the shooters work both as operator and with own kit and prices are different")
alter table public.bill_requests add column if not exists kit boolean not null default false;
alter table public.bill_requests drop constraint if exists bill_requests_kind_check;
alter table public.bill_requests add constraint bill_requests_kind_check check (kind in ('not_done', 'switch', 'full', 'extra', 'add', 'kit', 'accept'));
create index if not exists bill_requests_person on public.bill_requests (person_key, created_at desc);
create index if not exists bill_requests_status on public.bill_requests (status, created_at);

alter table public.bill_requests enable row level security;
revoke insert, update, delete on public.bill_requests from authenticated, anon;
grant select on public.bill_requests to authenticated;
drop policy if exists bill_requests_select on public.bill_requests;
create policy bill_requests_select on public.bill_requests for select to authenticated
  using (public.is_staff() or (public.my_role() = 'crew' and person_key = public.my_person_key()));

-- the crew member sends a request
create or replace function public.bill_request_add(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  k text := public.my_person_key(); r public.bill_requests; kd text := p ->> 'kind'; ev text := nullif(trim(coalesce(p ->> 'event_id', '')), '');
  nm text := nullif(trim(coalesce(p ->> 'ev_name', '')), ''); dt date; tp text := nullif(p ->> 'ev_type', '');
begin
  if public.my_role() is distinct from 'crew' or k is null then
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

-- the crew member takes back a request that is still waiting
create or replace function public.bill_request_withdraw(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.bill_requests;
begin
  select * into r from public.bill_requests where id = p_id;
  if r.id is null or r.person_key is distinct from public.my_person_key() or public.my_role() is distinct from 'crew' then
    return jsonb_build_object('error', 'Not your request.');
  end if;
  if r.status <> 'pending' then return jsonb_build_object('error', 'Muto''s already answered this request.'); end if;
  update public.bill_requests set status = 'withdrawn', decided_at = now(), decided_by = public.my_email() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- the admin's answer (the board change is made by the admin's board just before this call)
create or replace function public.bill_request_decide(p_id uuid, p_approve boolean, p_why text default null, p_applied text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.bill_requests;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin approves bill requests.'); end if;
  select * into r from public.bill_requests where id = p_id for update;
  if r.id is null then return jsonb_build_object('error', 'Request not found.'); end if;
  if r.status <> 'pending' then return jsonb_build_object('error', 'Already ' || r.status || '.'); end if;
  if not p_approve and length(trim(coalesce(p_why, ''))) = 0 then return jsonb_build_object('error', 'Write why it is declined. The team member sees it.'); end if;
  update public.bill_requests set status = case when p_approve then 'approved' else 'declined' end,
         why = nullif(trim(coalesce(p_why, '')), ''), applied = left(p_applied, 300), decided_by = public.my_email(), decided_at = now()
   where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- the board's shoots on one day, for "Add a shoot" (names of the team only: no money, no client phone)
create or replace function public.bill_day_shoots(p_date date) returns jsonb
  language sql stable security definer set search_path = public as $$
  select case when public.my_role() in ('crew', 'owner', 'manager') then coalesce(jsonb_agg(x order by x ->> 'slot', x ->> 'name'), '[]'::jsonb) else '[]'::jsonb end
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

grant execute on function public.bill_request_add(jsonb) to authenticated;
grant execute on function public.bill_request_withdraw(uuid) to authenticated;
grant execute on function public.bill_request_decide(uuid, boolean, text, text) to authenticated;
grant execute on function public.bill_day_shoots(date) to authenticated;
revoke execute on function public.bill_request_add(jsonb), public.bill_request_withdraw(uuid), public.bill_request_decide(uuid, boolean, text, text), public.bill_day_shoots(date) from public, anon;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'bill_requests') then
    execute 'alter publication supabase_realtime add table public.bill_requests';
  end if;
end $$;
