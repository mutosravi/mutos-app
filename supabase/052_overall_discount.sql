-- 052: an overall (final) discount on a quotation / bill (3 Dec 2026, Ravi: "Add an option to give over all final discount on quotation").
-- Run after 041 (any later file is fine). Safe to run again.
--   extra_disc       what was typed (0 = none)
--   extra_disc_mode  'amt' = ₹ off · 'pct' = % off · 'total' = the final amount the client pays (the discount is worked out)
--   extra_disc_amt   the ₹ it came to (worked out here, nobody types it)
-- The overall discount is taken off BEFORE GST and spread over the lines by their value, so GST on a GST invoice is on the
-- discounted value. It is added into `discount` (line discounts + overall). sales-core.js calc() does the same sums.
alter table public.sales_docs add column if not exists extra_disc numeric not null default 0;
alter table public.sales_docs add column if not exists extra_disc_mode text not null default 'amt';
alter table public.sales_docs add column if not exists extra_disc_amt numeric not null default 0;
do $$ begin
  alter table public.sales_docs add constraint sales_docs_extra_disc_ok check (extra_disc >= 0 and extra_disc_mode in ('amt', 'pct', 'total'));
exception when duplicate_object then null; end $$;

create or replace function public.sales_docs_rules() returns trigger
  language plpgsql security definer set search_path = public as $$
declare l jsonb; q numeric; r numeric; d numeric; g numeric; amt numeric; disc numeric;
  sub numeric := 0; dis numeric := 0; txb numeric := 0; tx numeric := 0; gross numeric := 0; xd numeric := 0; f numeric := 1;
  home text; st text; tiers text[];
begin
  if tg_op = 'UPDATE' then
    new.id := old.id; new.kind := old.kind; new.token := old.token; new.created_by := old.created_by; new.created_at := old.created_at;
    if new.number is distinct from old.number and old.number <> '' and not public.is_owner() then new.number := old.number; end if;
    if old.status = 'cancelled' then raise exception 'This one is cancelled. Make a new one.'; end if;
    if new.status = 'cancelled' and coalesce(trim(new.cancel_why), '') = '' then raise exception 'Write why it is cancelled.'; end if;
    if new.status = 'cancelled' and old.paid > 0 then raise exception 'Payments are linked to it. Cancel or move those payments first.'; end if;
  else
    new.paid := 0; new.status := 'open'; new.cancel_why := null; new.created_by := public.my_email(); new.created_at := now();
    if coalesce(new.number, '') = '' then new.number := public.sales_next(new.kind); end if;
  end if;
  if jsonb_array_length(new.lines) > 200 then raise exception 'Too many lines.'; end if;
  select array_agg(distinct x ->> 'tier') into tiers from jsonb_array_elements(new.lines) x where coalesce(x ->> 'tier', '') <> '';
  if coalesce(array_length(tiers, 1), 0) > 1 then raise exception 'Standard and Premium packages cannot be on one bill.'; end if;
  home := coalesce((select data ->> 'state' from public.sales_settings where id = 1), 'Uttar Pradesh');
  st := coalesce(nullif(new.supply_state, ''), (select nullif(state, '') from public.parties where id = new.party), home);
  new.supply_state := st;
  for l in select * from jsonb_array_elements(new.lines) loop
    q := coalesce((l ->> 'qty')::numeric, 1); r := coalesce((l ->> 'rate')::numeric, 0); d := least(greatest(coalesce((l ->> 'disc')::numeric, 0), 0), 100);
    g := case when new.kind = 'gst_invoice' or (new.kind = 'purchase' and coalesce((l ->> 'gst')::numeric, 0) > 0) then coalesce((l ->> 'gst')::numeric, 18) else 0 end;
    if q <= 0 or r < 0 then raise exception 'Each line needs a quantity and a price.'; end if;
    amt := q * r; disc := amt * d / 100;
    sub := sub + amt; dis := dis + disc; txb := txb + amt - disc; tx := tx + (amt - disc) * g / 100;
  end loop;
  gross := txb + tx;
  -- the overall discount
  new.extra_disc := coalesce(new.extra_disc, 0); new.extra_disc_mode := coalesce(new.extra_disc_mode, 'amt');
  if new.extra_disc > 0 and txb > 0 then
    if new.extra_disc_mode = 'pct' then
      if new.extra_disc > 100 then raise exception 'The overall discount cannot be more than 100 %%.'; end if;
      xd := txb * new.extra_disc / 100;
    elsif new.extra_disc_mode = 'total' then
      if new.extra_disc > round(gross) then raise exception 'The final amount (₹%) is more than the total before the discount (₹%).', new.extra_disc, round(gross); end if;
      xd := txb * (1 - new.extra_disc / gross);
    else
      if new.extra_disc > txb + 0.005 then raise exception 'The overall discount (₹%) is more than the bill (₹%).', new.extra_disc, sales_round(txb); end if;
      xd := new.extra_disc;
    end if;
    xd := least(sales_round(xd), txb);
    f := (txb - xd) / txb;
  end if;
  new.extra_disc_amt := xd;
  txb := txb - xd; tx := tx * f; dis := dis + xd;
  new.subtotal := sales_round(sub); new.discount := sales_round(dis); new.taxable := sales_round(txb);
  if tx > 0 and lower(st) <> lower(home) then new.igst := sales_round(tx); new.cgst := 0; new.sgst := 0;
  else new.cgst := sales_round(tx / 2); new.sgst := sales_round(tx / 2); new.igst := 0; end if;
  new.round_off := round(txb + tx) - (new.taxable + new.cgst + new.sgst + new.igst);
  new.total := round(txb + tx);
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists sales_docs_rules on public.sales_docs;
create trigger sales_docs_rules before insert or update on public.sales_docs for each row execute function public.sales_docs_rules();

-- the share link shows the overall discount too, and the client's phone (the quotation prints "name · phone")
create or replace function public.sales_doc_view(p_token text) returns jsonb
  language plpgsql stable security definer set search_path = public as $$
declare d public.sales_docs; p public.parties; s jsonb; banks jsonb;
begin
  if coalesce(length(p_token), 0) < 20 then return jsonb_build_object('error', 'Not found.'); end if;
  select * into d from public.sales_docs where token = p_token and kind in ('quotation', 'invoice', 'gst_invoice');
  if d.id is null or d.status = 'cancelled' then return jsonb_build_object('error', 'This link is not valid any more. Please ask Muto''s.'); end if;
  select * into p from public.parties where id = d.party;
  select data into s from public.sales_settings where id = 1;
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'bank', bank, 'acc_no', acc_no, 'ifsc', ifsc, 'upi', upi) order by sort, name), '[]'::jsonb) into banks
    from public.bank_accounts where on_bills and active and kind = 'bank';
  return jsonb_build_object(
    'kind', d.kind, 'number', d.number, 'doc_date', d.doc_date, 'due_date', d.due_date, 'title', d.title, 'lines', d.lines,
    'subtotal', d.subtotal, 'discount', d.discount, 'taxable', d.taxable, 'cgst', d.cgst, 'sgst', d.sgst, 'igst', d.igst,
    'extra_disc', d.extra_disc, 'extra_disc_mode', d.extra_disc_mode, 'extra_disc_amt', d.extra_disc_amt,
    'round_off', d.round_off, 'total', d.total, 'paid', case when d.kind = 'quotation' then 0 else d.paid end,
    'terms', d.terms, 'pay_terms', d.pay_terms, 'notes', d.notes, 'supply_state', d.supply_state, 'status', d.status,
    'party', jsonb_build_object('name', p.name, 'phone', p.phone, 'gstin', p.gstin, 'address', p.address, 'state', p.state),
    'company', (s - 'quote_days') || jsonb_build_object('gstin', case when d.kind = 'gst_invoice' then s ->> 'gstin' end), 'banks', banks);
end $$;
revoke all on function public.sales_doc_view(text) from public;
grant execute on function public.sales_doc_view(text) to anon, authenticated;
