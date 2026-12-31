-- 086: rental vendors billed in Billing & payouts (31 Dec 2026, Ravi: "Some of the shooters are also vendors, can we make bill in
-- billing and payments (of all other vendors too)"; decided: a shooter who rents gear gets ONE bill (shoots + gear rent + expenses);
-- other vendors get a bill of their own, paid in full at once; an approved bill's rent also goes into the Sales desk as a purchase
-- bill for that vendor, and marking it paid records the Payment Out; vendors who are shooters see it on their Bill tab).
-- pay_bills gains:
--   rent_from    the first rental day this person's bills count (set on his first bill; earlier rent was settled before the app)
--   rent_total   the gear rent inside the bill
--   purchase_doc the Sales desk purchase bill made for that rent (only when 041 is installed)
--   one_part     a vendor-only bill (person_key 'vendor:<name>'): paid in full, one part (i1)
--   paid_txns    { part: money_txns id } = the Payment Out recorded when a part was ticked paid
-- pay_bill_make(key, name, upto, total, note, rent_from): 'vendor:<name>' keys only for the admin / co-admin.
-- pay_bill_decide(id, approve, why, lines, total, rent): rent = { vendor, total, lines: [{ name, desc, qty, rate }] } → purchase bill.
-- pay_bill_paid(id, part, paid, account): the rent share of that part (50 / 25 / 25, or all of it on a vendor bill) as a Payment Out
-- from the account picked, set against the purchase bill; unticking cancels that payment. pay_bill_cancel also cancels the purchase.
-- Run after 077 (and 041 for the Sales desk part; any later file fine). Safe to run again.

alter table public.pay_bills add column if not exists rent_from date;
alter table public.pay_bills add column if not exists rent_total numeric not null default 0;
alter table public.pay_bills add column if not exists purchase_doc uuid;
alter table public.pay_bills add column if not exists one_part boolean not null default false;
alter table public.pay_bills add column if not exists paid_txns jsonb not null default '{}'::jsonb;

drop function if exists public.pay_bill_make(text, text, date, numeric, text);
create or replace function public.pay_bill_make(p_key text, p_name text, p_upto date, p_total numeric default null, p_note text default null, p_rent_from date default null) returns jsonb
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
  if k like 'vendor:%' and length(trim(substr(k, 8))) = 0 then return jsonb_build_object('error', 'Pick the vendor.'); end if;
  if p_upto is null then return jsonb_build_object('error', 'Pick the last date of the bill.'); end if;
  if p_upto > (now() at time zone 'Asia/Kolkata')::date then return jsonb_build_object('error', 'A bill can only go up to today.'); end if;
  if p_rent_from is not null and p_rent_from > p_upto then return jsonb_build_object('error', '"Rent from" is after the last date of the bill.'); end if;
  if length(coalesce(p_note, '')) > 300 then return jsonb_build_object('error', 'Keep the note under 300 letters.'); end if;
  if exists (select 1 from public.pay_bills where person_key = k and status = 'pending') then
    return jsonb_build_object('error', 'A bill is already waiting for Muto''s. Wait for it, or withdraw it first.');
  end if;
  if not public.is_owner() then
    select count(*) into waiting from public.bill_requests where person_key = k and status = 'pending' and kind <> 'accept';
    if waiting > 0 then return jsonb_build_object('error', waiting || ' correction request' || case when waiting = 1 then ' is' else 's are' end || ' still waiting. Make the bill after Muto''s answers, or withdraw them.'); end if;
  end if;
  insert into public.pay_bills (person_key, name, upto, asked_total, note, rent_from, one_part)
    values (k, left(coalesce(p_name, k), 80), p_upto, p_total, nullif(trim(coalesce(p_note, '')), ''), p_rent_from, k like 'vendor:%')
    returning * into r;
  return jsonb_build_object('ok', true, 'id', r.id);
end $$;

-- the vendor's party in the Sales desk (same name, vendor or both), made if missing
create or replace function public.pay_bill_vendor_party(p_name text) returns uuid
  language plpgsql security definer set search_path = public as $$
declare pid uuid; nm text := left(trim(p_name), 120);
begin
  select id into pid from public.parties where lower(trim(name)) = lower(nm) and kind in ('vendor', 'both') order by active desc, created_at limit 1;
  if pid is null then
    select id into pid from public.parties where lower(trim(name)) = lower(nm) order by active desc, created_at limit 1;
    if pid is not null then update public.parties set kind = 'both' where id = pid and kind = 'customer'; end if;
  end if;
  if pid is null then insert into public.parties (name, kind, notes) values (nm, 'vendor', 'Gear rental vendor (from Billing & payouts)') returning id into pid; end if;
  return pid;
end $$;
revoke all on function public.pay_bill_vendor_party(text) from public, anon, authenticated;

drop function if exists public.pay_bill_decide(uuid, boolean, text, jsonb, numeric);
create or replace function public.pay_bill_decide(p_id uuid, p_approve boolean, p_why text default null, p_lines jsonb default null, p_total numeric default null, p_rent jsonb default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills; n int; rent numeric := round(coalesce((p_rent ->> 'total')::numeric, 0), 2); doc uuid; pid uuid; ls jsonb;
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
  if rent < 0 then return jsonb_build_object('error', 'The rent in this bill is below zero (corrections only). Fix the rental days first.'); end if;
  select coalesce(max(no), 0) + 1 into n from public.pay_bills where person_key = r.person_key;
  if rent > 0 and to_regclass('public.sales_docs') is not null then
    if coalesce(trim(p_rent ->> 'vendor'), '') = '' then return jsonb_build_object('error', 'No vendor name for the rent.'); end if;
    pid := public.pay_bill_vendor_party(p_rent ->> 'vendor');
    select coalesce(jsonb_agg(jsonb_build_object('name', left(coalesce(x ->> 'name', 'Gear rent'), 120), 'desc', left(coalesce(x ->> 'desc', ''), 500),
             'qty', greatest(coalesce((x ->> 'qty')::numeric, 1), 0), 'rate', coalesce((x ->> 'rate')::numeric, 0), 'disc', 0, 'gst', 0)), '[]'::jsonb)
      into ls from jsonb_array_elements(coalesce(p_rent -> 'lines', '[]'::jsonb)) x;
    if jsonb_array_length(ls) = 0 then ls := jsonb_build_array(jsonb_build_object('name', 'Gear rent', 'qty', 1, 'rate', rent, 'disc', 0, 'gst', 0)); end if;
    insert into public.sales_docs (kind, party, lines, notes)
      values ('purchase', pid, ls, left('Gear rent · bill ' || n || ' of ' || coalesce(r.name, r.person_key) || ' up to ' || to_char(r.upto, 'DD Mon YYYY') || ' (Billing & payouts)', 300))
      returning id into doc;
  end if;
  update public.pay_bills set status = 'approved', no = n, lines = p_lines, total = round(p_total, 2), why = nullif(left(trim(coalesce(p_why, '')), 300), ''),
         rent_total = greatest(rent, 0), purchase_doc = doc, decided_by = public.my_email(), decided_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'no', n, 'purchase', doc);
end $$;

drop function if exists public.pay_bill_paid(uuid, text, boolean);
create or replace function public.pay_bill_paid(p_id uuid, p_part text, p_paid boolean, p_account uuid default null) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills; share numeric; tx uuid; pid uuid; old_tx uuid;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin marks bills paid.'); end if;
  if p_part not in ('i1', 'i2', 'i3') then return jsonb_build_object('error', 'Pick the part.'); end if;
  select * into r from public.pay_bills where id = p_id for update;
  if r.id is null or r.status <> 'approved' then return jsonb_build_object('error', 'Only an approved bill can be paid.'); end if;
  if r.one_part and p_part <> 'i1' then return jsonb_build_object('error', 'A vendor bill is paid in full at once.'); end if;
  share := case when r.one_part then r.rent_total
                when p_part = 'i1' then round(r.rent_total * 0.5) when p_part = 'i2' then round(r.rent_total * 0.25)
                else r.rent_total - round(r.rent_total * 0.5) - round(r.rent_total * 0.25) end;
  if p_paid then
    if (r.paid ? p_part) then return jsonb_build_object('error', 'This part is already marked paid.'); end if;
    if r.purchase_doc is not null and share > 0 then
      if p_account is null then return jsonb_build_object('error', 'Pick the account the rent was paid from (Sales desk).'); end if;
      select party into pid from public.sales_docs where id = r.purchase_doc;
      insert into public.money_txns (kind, amount, account, party, mode, note, alloc)
        values ('out', share, p_account, pid, 'Bank', left('Gear rent · bill ' || r.no || ' of ' || coalesce(r.name, r.person_key) || case when r.one_part then '' else ' · part ' || substr(p_part, 2) end, 300),
                jsonb_build_array(jsonb_build_object('doc', r.purchase_doc, 'amount', share)))
        returning id into tx;
    end if;
  else
    old_tx := nullif(r.paid_txns ->> p_part, '')::uuid;
    if old_tx is not null then update public.money_txns set status = 'cancelled', cancel_why = 'Bill part unticked in Billing & payouts' where id = old_tx and status = 'ok'; end if;
  end if;
  update public.pay_bills set
      paid = case when p_paid
        then paid || jsonb_build_object(p_part, jsonb_build_object('on', to_char((now() at time zone 'Asia/Kolkata')::date, 'YYYY-MM-DD'), 'by', public.my_email()))
        else paid - p_part end,
      paid_txns = case when p_paid and tx is not null then paid_txns || jsonb_build_object(p_part, tx) when not p_paid then paid_txns - p_part else paid_txns end
   where id = p_id;
  return jsonb_build_object('ok', true, 'txn', tx);
end $$;

create or replace function public.pay_bill_cancel(p_id uuid, p_why text) returns jsonb
  language plpgsql security definer set search_path = public as $$
declare r public.pay_bills;
begin
  if not public.is_owner() then return jsonb_build_object('error', 'Only the admin can cancel a bill.'); end if;
  if length(trim(coalesce(p_why, ''))) = 0 then return jsonb_build_object('error', 'Write why the bill is cancelled. The team member sees it.'); end if;
  select * into r from public.pay_bills where id = p_id for update;
  if r.id is null then return jsonb_build_object('error', 'Bill not found.'); end if;
  if r.status <> 'approved' then return jsonb_build_object('error', 'Only an approved bill can be cancelled (this one is ' || r.status || ').'); end if;
  if coalesce(r.paid, '{}'::jsonb) <> '{}'::jsonb then
    return jsonb_build_object('error', 'Part of this bill is marked paid, so it stays. Untick the paid part first if it was ticked by mistake; otherwise fix the shoots and the next bill gets a correction line.');
  end if;
  if r.purchase_doc is not null then
    update public.sales_docs set status = 'cancelled', cancel_why = left('Bill ' || r.no || ' cancelled in Billing & payouts: ' || trim(p_why), 200) where id = r.purchase_doc and status <> 'cancelled';
  end if;
  update public.pay_bills set status = 'cancelled', cancel_why = left(trim(p_why), 300), cancelled_by = public.my_email(), cancelled_at = now() where id = p_id;
  return jsonb_build_object('ok', true, 'no', r.no);
end $$;

revoke all on function public.pay_bill_make(text, text, date, numeric, text, date), public.pay_bill_decide(uuid, boolean, text, jsonb, numeric, jsonb),
  public.pay_bill_paid(uuid, text, boolean, uuid), public.pay_bill_cancel(uuid, text) from public, anon;
grant execute on function public.pay_bill_make(text, text, date, numeric, text, date), public.pay_bill_decide(uuid, boolean, text, jsonb, numeric, jsonb),
  public.pay_bill_paid(uuid, text, boolean, uuid), public.pay_bill_cancel(uuid, text) to authenticated;
