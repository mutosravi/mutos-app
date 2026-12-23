-- 073 · Bills till date instead of seasons (23 Dec 2026, Ravi: "Do the total billing of anyone till date and not season wise …
-- he generates it till date and approve it till then and the rest dates get added in next bill"; decided: paid 50 / 25 / 25 per
-- bill, every earlier shoot is still unbilled, both the team member and the admin can make a bill, any time).
-- Run after 072. Safe to run again.
--
-- A bill = every shoot and approved expense of a person not on an approved bill yet, dated up to the day picked (never the
-- future), plus correction lines for shoots already billed whose amount changed since. The team member (or the admin for
-- him) asks for it; only the admin / co-admin approves. The admin's board works the lines out again at approval and the bill
-- is frozen with those lines (later board edits become corrections on the next bill). Paid in 3 parts (50 / 25 / 25) per bill.

create table if not exists public.pay_bills (
  id          uuid primary key default gen_random_uuid(),
  person_key  text not null,
  name        text,
  no          int,
  upto        date not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'withdrawn')),
  asked_total numeric,
  total       numeric,
  lines       jsonb not null default '[]'::jsonb,
  note        text check (note is null or length(note) <= 300),
  why         text check (why is null or length(why) <= 300),
  paid        jsonb not null default '{}'::jsonb,
  made_by     text not null default public.my_email(),
  made_at     timestamptz not null default now(),
  decided_by  text,
  decided_at  timestamptz
);
create index if not exists pay_bills_person on public.pay_bills (person_key, made_at desc);
create unique index if not exists pay_bills_one_waiting on public.pay_bills (person_key) where status = 'pending';
create unique index if not exists pay_bills_no on public.pay_bills (person_key, no) where no is not null;

alter table public.pay_bills enable row level security;
revoke insert, update, delete on public.pay_bills from authenticated, anon;
grant select on public.pay_bills to authenticated;
drop policy if exists pay_bills_select on public.pay_bills;
create policy pay_bills_select on public.pay_bills for select to authenticated
  using (public.is_owner() or (public.my_person_key() is not null and person_key = public.my_person_key()));

-- ask for a bill: the team member for himself, or the admin for anyone (p_key)
create or replace function public.pay_bill_make(p_key text, p_name text, p_upto date, p_total numeric default null, p_note text default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare k text; r public.pay_bills; waiting int;
begin
  if public.is_owner() then k := nullif(trim(coalesce(p_key, '')), '');
  else
    k := public.my_person_key();
    if k is null then return jsonb_build_object('error', 'Only a team member signed in with his own Gmail can make a bill.'); end if;
    if p_key is not null and p_key <> k then return jsonb_build_object('error', 'You can only make your own bill.'); end if;
  end if;
  if k is null then return jsonb_build_object('error', 'Pick the person.'); end if;
  if p_upto is null then return jsonb_build_object('error', 'Pick the last date of the bill.'); end if;
  if p_upto > (now() at time zone 'Asia/Kolkata')::date then return jsonb_build_object('error', 'A bill can only go up to today.'); end if;
  if length(coalesce(p_note, '')) > 300 then return jsonb_build_object('error', 'Keep the note under 300 letters.'); end if;
  if exists (select 1 from public.pay_bills where person_key = k and status = 'pending') then
    return jsonb_build_object('error', 'A bill is already waiting for Muto''s. Wait for it, or withdraw it first.');
  end if;
  if not public.is_owner() then
    select count(*) into waiting from public.bill_requests where person_key = k and status = 'pending' and kind <> 'accept';
    if waiting > 0 then return jsonb_build_object('error', waiting || ' correction request' || case when waiting = 1 then ' is' else 's are' end || ' still waiting. Make the bill after Muto''s answers, or withdraw them.'); end if;
  end if;
  insert into public.pay_bills (person_key, name, upto, asked_total, note)
    values (k, left(coalesce(p_name, k), 80), p_upto, p_total, nullif(trim(coalesce(p_note, '')), ''))
    returning * into r;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

create or replace function public.pay_bill_withdraw(p_id uuid) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills;
begin
  select * into r from public.pay_bills where id = p_id;
  if r.id is null or (not public.is_owner() and r.person_key is distinct from public.my_person_key()) then return jsonb_build_object('error', 'Not your bill.'); end if;
  if r.status <> 'pending' then return jsonb_build_object('error', 'Muto''s already answered this bill.'); end if;
  update public.pay_bills set status = 'withdrawn', decided_by = public.my_email(), decided_at = now() where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

-- the admin's answer; on approval the board sends the lines it worked out (they are frozen with the bill)
create or replace function public.pay_bill_decide(p_id uuid, p_approve boolean, p_why text default null, p_lines jsonb default null, p_total numeric default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills; n int;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin approves bills.'); end if;
  select * into r from public.pay_bills where id = p_id for update;
  if r.id is null then return jsonb_build_object('error', 'Bill not found.'); end if;
  if r.status <> 'pending' then return jsonb_build_object('error', 'Already ' || r.status || '.'); end if;
  if not p_approve then
    if length(trim(coalesce(p_why, ''))) = 0 then return jsonb_build_object('error', 'Write why it is declined. The team member sees it.'); end if;
    update public.pay_bills set status = 'declined', why = left(trim(p_why), 300), decided_by = public.my_email(), decided_at = now() where id = p_id;
    return jsonb_build_object('ok', true);
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then return jsonb_build_object('error', 'Nothing to bill up to this date.'); end if;
  if p_total is null then return jsonb_build_object('error', 'No total.'); end if;
  select coalesce(max(no), 0) + 1 into n from public.pay_bills where person_key = r.person_key;
  update public.pay_bills set status = 'approved', no = n, lines = p_lines, total = round(p_total, 2), why = nullif(left(trim(coalesce(p_why, '')), 300), ''),
         decided_by = public.my_email(), decided_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'no', n);
end $$;

-- the admin ticks a part paid (i1 = 50 %, i2 = 25 %, i3 = 25 %) or takes the tick back
create or replace function public.pay_bill_paid(p_id uuid, p_part text, p_paid boolean) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin marks bills paid.'); end if;
  if p_part not in ('i1', 'i2', 'i3') then return jsonb_build_object('error', 'Pick the part.'); end if;
  select * into r from public.pay_bills where id = p_id for update;
  if r.id is null or r.status <> 'approved' then return jsonb_build_object('error', 'Only an approved bill can be paid.'); end if;
  update public.pay_bills set paid = case when p_paid
      then paid || jsonb_build_object(p_part, jsonb_build_object('on', to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD'), 'by', public.my_email()))
      else paid - p_part end
   where id = p_id;
  return jsonb_build_object('ok', true);
end $$;

grant execute on function public.pay_bill_make(text, text, date, numeric, text) to authenticated;
grant execute on function public.pay_bill_withdraw(uuid) to authenticated;
grant execute on function public.pay_bill_decide(uuid, boolean, text, jsonb, numeric) to authenticated;
grant execute on function public.pay_bill_paid(uuid, text, boolean) to authenticated;
revoke execute on function public.pay_bill_make(text, text, date, numeric, text), public.pay_bill_withdraw(uuid),
  public.pay_bill_decide(uuid, boolean, text, jsonb, numeric), public.pay_bill_paid(uuid, text, boolean) from public, anon;
