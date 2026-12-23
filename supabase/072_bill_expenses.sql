-- 072 · Expenses on a team member's bill (23 Dec 2026, Ravi: "add an option to add expenses done by shooter which he can mention in
-- his bill"). Run after 071. Safe to run again.
--
-- A team member asks for an expense from his Bill tab (date, what it was for, amount, note, optionally the shoot). Only the admin
-- (or co-admin) approves; the admin's board then writes it into that season's payout record ('seasons' docs: admin + co-admin
-- only), so it is added to his bill total, the 3 parts and Billing & payouts. The admin can also add or remove an expense in a
-- person's bill directly. Managers never see the amounts.

alter table public.bill_requests add column if not exists exp_what text;
alter table public.bill_requests drop constraint if exists bill_requests_exp_what_check;
alter table public.bill_requests add constraint bill_requests_exp_what_check check (exp_what is null or exp_what in ('travel', 'fuel', 'food', 'stay', 'parking', 'gear', 'other'));
-- own-kit requests (in 069 since 23 Dec; repeated here for databases that ran an earlier 069)
alter table public.bill_requests add column if not exists kit boolean not null default false;
alter table public.bill_requests drop constraint if exists bill_requests_kind_check;
alter table public.bill_requests add constraint bill_requests_kind_check check (kind in ('not_done', 'switch', 'full', 'extra', 'add', 'kit', 'expense', 'accept'));

create or replace function public.bill_request_add(p jsonb) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare
  k text := public.my_person_key(); r public.bill_requests; kd text := p ->> 'kind'; ev text := nullif(trim(coalesce(p ->> 'event_id', '')), '');
  nm text := nullif(trim(coalesce(p ->> 'ev_name', '')), ''); dt date; tp text := nullif(p ->> 'ev_type', ''); amt numeric;
begin
  if k is null or public.my_role() = 'owner' then
    return jsonb_build_object('error', 'Only a team member signed in with his own Gmail can send bill requests.');
  end if;
  if kd is null or kd not in ('not_done', 'switch', 'full', 'extra', 'add', 'kit', 'expense', 'accept') then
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
  if kd = 'expense' then
    if dt is null then return jsonb_build_object('error', 'Pick the date of the expense.'); end if;
    if dt > (now() at time zone 'Asia/Kolkata')::date then return jsonb_build_object('error', 'Only expenses already made.'); end if;
    if coalesce(p ->> 'exp_what', '') not in ('travel', 'fuel', 'food', 'stay', 'parking', 'gear', 'other') then return jsonb_build_object('error', 'Pick what the expense was for.'); end if;
    begin amt := nullif(p ->> 'amount', '')::numeric; exception when others then amt := null; end;
    if amt is null or amt <= 0 then return jsonb_build_object('error', 'Type the amount.'); end if;
    if amt > 200000 then return jsonb_build_object('error', 'That amount is too high for one expense. Split it or talk to Muto''s.'); end if;
    if p ->> 'exp_what' = 'other' and length(trim(coalesce(p ->> 'note', ''))) = 0 then return jsonb_build_object('error', 'Write what the expense was for.'); end if;
    if length(coalesce(p ->> 'note', '')) > 300 then return jsonb_build_object('error', 'Keep the note under 300 letters.'); end if;
    if (select count(*) from public.bill_requests where person_key = k and status = 'pending') >= 40 then
      return jsonb_build_object('error', '40 requests are already waiting. Wait for Muto''s to answer them first.');
    end if;
    insert into public.bill_requests (person_key, name, kind, season, event_id, ev_date, ev_name, rec_id, note, amount, exp_what)
      values (k, left(p ->> 'name', 80), 'expense', p ->> 'season', ev, dt, nm, nullif(p ->> 'rec_id', ''), nullif(trim(coalesce(p ->> 'note', '')), ''), round(amt, 2), p ->> 'exp_what')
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

grant execute on function public.bill_request_add(jsonb) to authenticated;
revoke execute on function public.bill_request_add(jsonb) from public, anon;
