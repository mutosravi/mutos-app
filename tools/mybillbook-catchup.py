# myBillBook catch-up: brings what was entered in myBillBook after the first move into the Sales desk, and makes the
# app's account and party balances equal myBillBook's. The output holds client names and money: give it to Ravi only,
# never commit it.
#   python3 -I tools/mybillbook-catchup.py <mybillbook-catchup.json> <out.sql> [--undo-doubles '<sales_log line of a run>']
# The JSON is read from Ravi's signed-in myBillBook page (browser pane): rows = DayBook API rows
# {date dd-mm-yyyy, name, type, no, total, in, out, bal, cancelled, acc T/R/H/C}, parties = the page's party cache
# {name, phone, type customer/supplier, gst, bal (+ to collect, − to pay)}, accounts = [{code, alias, bal}], cash_total.
# Everything is decided inside the database (the script cannot see the app), so the same file is safe to run twice:
#   · entries are matched by COUNT, not by number (9 Dec 2026: myBillBook's numbers and the app's own numbers overlap, e.g. the
#     app's IN-257 was Rakshita's ₹1,00,000 while myBillBook's IN-257 is another client): for each kind + party (or expense
#     category) + date + amount, the app gets only as many entries as myBillBook has, whatever their numbers;
#   · same number with another amount for the same party and date = edited in myBillBook: reported, not added;
#   · --undo-doubles: instead of adding, cancels the entries a run added (its sales_log line) where the app now has MORE
#     entries than myBillBook for that kind + party + date + amount (nothing is deleted; cancelled with a reason);
#   · a bill with the same number but another party is kept as "MBB <number>";
#   · new parties are made (matched first by name, then by the last 10 digits of the phone);
#   · payments are set against the party's oldest unpaid bills;
#   · at the end each account's and each party's opening is moved so the balances equal myBillBook's today.
import json, re, sys

src, out = sys.argv[1], sys.argv[2]
undo = sys.argv[sys.argv.index('--undo-doubles') + 1] if '--undo-doubles' in sys.argv else None
d = json.load(open(src))
q = lambda s: 'null' if s is None or s == '' else "'" + str(s).replace("'", "''") + "'"
def ymd(s):
    m = re.fullmatch(r'(\d{2})-(\d{2})-(\d{4})', s or ''); return f'{m[3]}-{m[2]}-{m[1]}' if m else None
KIND = {'sales_invoice': 'bill', 'purchase_record': 'purchase', 'payment_in': 'in', 'payment_out': 'out', 'expense': 'expense'}
ADD_BLOCK = r"""  -- bills and purchases first (by date), then the money
  for r in select * from mbb_rows where kind in ('invoice', 'gst_invoice', 'purchase') order by d, seq loop
    pid := (select id from pmap where name = r.pname);
    select * into ex from public.sales_docs where kind = r.kind and number = r.num;
    if ex.id is not null and ex.party is distinct from pid then
      if r.cancelled then continue; end if;
      insert into mbb_report (what, detail) values ('Same number, other party in the app: added as MBB ' || r.num, r.pname || ' · ₹' || r.amount);
      r.num := 'MBB ' || r.num;
      select * into ex from public.sales_docs where kind = r.kind and number = r.num;
    end if;
    if ex.id is not null then
      if r.cancelled and ex.status <> 'cancelled' then
        if ex.paid > 0 then insert into mbb_report (what, detail) values ('Cancelled in myBillBook but paid in the app: left as it is', r.num || ' · ' || r.pname);
        else update public.sales_docs set status = 'cancelled', cancel_why = 'Cancelled in myBillBook' where id = ex.id;
             insert into mbb_report (what, detail) values ('Cancelled (as in myBillBook)', r.num || ' · ' || r.pname); end if;
      elsif not r.cancelled and ex.status <> 'cancelled' and abs(ex.total - round(r.amount)) > 1 then
        -- edited in myBillBook after it was brought over (25 Dec 2026: Faria ₹2,12,000 → ₹1,60,000): a bill this tool made
        -- (one "As per myBillBook" line) follows myBillBook; a bill the team built in the app is only reported
        if coalesce(ex.notes, '') like '%myBillBook%' and jsonb_array_length(ex.lines) = 1 and coalesce(ex.lines -> 0 ->> 'name', '') like 'As per myBillBook%'
           and coalesce(ex.paid, 0) <= round(r.amount) then
          update public.sales_docs set lines = jsonb_set(lines, '{0,rate}', to_jsonb(r.amount)) where id = ex.id;
          insert into mbb_report (what, detail) values ('Total changed in myBillBook: updated', r.num || ' · ' || r.pname || ' · ₹' || ex.total || ' → ₹' || r.amount);
        else
          insert into mbb_report (what, detail) values ('Total differs: app kept, check it', r.num || ' · ' || r.pname || ' · app ₹' || ex.total || ' / myBillBook ₹' || r.amount);
        end if;
      else insert into mbb_report (what, detail) values ('Already in the app', r.kind); end if;
      continue;
    end if;
    if r.cancelled then continue; end if;
    -- counted, not numbered: the app gets only as many bills of this party, date, kind and total as myBillBook has
    if (select count(*) from public.sales_docs where kind = r.kind and party = pid and doc_date = r.d and abs(total - round(r.amount)) <= 1 and status <> 'cancelled')
       >= (select count(*) from mbb_rows m join pmap pm on pm.name = m.pname where m.kind = r.kind and pm.id = pid and m.d = r.d and abs(round(m.amount) - round(r.amount)) <= 1 and not m.cancelled) then
      insert into mbb_report (what, detail) values ('Already in the app under another number: skipped', r.num || ' · ' || r.pname || ' · ₹' || r.amount);
      continue;
    end if;
    while exists (select 1 from public.sales_docs where kind = r.kind and number = r.num) loop r.num := 'MBB ' || r.num; end loop;
    insert into public.sales_docs (kind, number, doc_date, party, lines, notes)
      values (r.kind, r.num, r.d, pid,
              jsonb_build_array(jsonb_build_object('name', 'As per myBillBook ' || case when r.kind = 'purchase' then 'purchase bill ' else 'bill ' end || r.num, 'qty', 1, 'rate', r.amount,
                'unit', case when r.kind = 'purchase' then 'PCS' else 'SSN' end) || case when r.kind = 'gst_invoice' then jsonb_build_object('gst', 0, 'desc', 'Total includes GST, as billed in myBillBook') else '{}'::jsonb end),
              'From myBillBook catch-up (' || to_char(now(), 'DD Mon YYYY') || ').');
    insert into mbb_report (what, detail) values ('Added ' || case r.kind when 'purchase' then 'purchase bill' when 'gst_invoice' then 'GST invoice' else 'bill' end, r.d || ' · ' || r.num || ' · ' || r.pname || ' · ₹' || r.amount);
  end loop;

  for r in select * from mbb_rows where kind in ('in', 'out', 'expense') order by d, seq loop
    pid := case when r.kind = 'expense' then null else (select id from pmap where name = r.pname) end;
    ac := (amap ->> r.acc)::uuid;
    num := r.num;
    select * into ex from public.money_txns where kind = r.kind and number = num;
    if ex.id is not null and abs(ex.amount - r.amount) >= 0.01 and ex.txn_date = r.d and ex.party is not distinct from pid and ex.status = 'ok' then
      insert into mbb_report (what, detail) values ('Amount differs: app kept, check it', num || ' · ' || coalesce(r.pname, '') || ' · app ₹' || ex.amount || ' / myBillBook ₹' || r.amount);
      continue;
    end if;
    -- counted, not numbered: as many entries of this kind, party (or expense category), date and amount as myBillBook has
    if (select count(*) from public.money_txns where kind = r.kind and status = 'ok' and txn_date = r.d and abs(amount - r.amount) < 0.01
          and case when r.kind = 'expense' then lower(coalesce(category, '')) = lower(coalesce(nullif(left(r.pname, 60), ''), 'Other')) else party is not distinct from pid end)
       >= (select count(*) from mbb_rows m left join pmap pm on pm.name = m.pname where m.kind = r.kind and m.d = r.d and abs(m.amount - r.amount) < 0.01
          and case when r.kind = 'expense' then lower(m.pname) = lower(r.pname) else pm.id is not distinct from pid end) then
      insert into mbb_report (what, detail) values (case when ex.id is not null and abs(ex.amount - r.amount) < 0.01 then 'Already in the app' else 'Already in the app under another number: skipped' end,
        r.num || ' · ' || coalesce(r.pname, '') || ' · ₹' || r.amount);
      continue;
    end if;
    while exists (select 1 from public.money_txns where kind = r.kind and number = num) loop num := case when num like 'MBB %' then num || '·' else 'MBB ' || r.num end; end loop;
    alloc := '[]'; left_ := r.amount;
    if pid is not null then
      for ex in select s.* from public.sales_docs s where s.party = pid and s.status <> 'cancelled' and s.total - s.paid > 0.004
                  and s.kind = any(case when r.kind = 'in' then array['invoice', 'gst_invoice'] else array['purchase'] end)
                order by s.doc_date, s.number loop
        exit when left_ <= 0.004;
        x := round(least(left_, ex.total - ex.paid), 2);
        alloc := alloc || jsonb_build_array(jsonb_build_object('doc', ex.id, 'amount', x)); left_ := round(left_ - x, 2);
      end loop;
    end if;
    insert into public.money_txns (kind, number, txn_date, amount, account, party, category, mode, note, alloc)
      values (r.kind, num, r.d, r.amount, ac, pid, case when r.kind = 'expense' then coalesce(nullif(left(r.pname, 60), ''), 'Other') end,
              case when r.acc = 'C' then 'Cash' else 'Bank' end, 'From myBillBook', alloc);
    insert into mbb_report (what, detail) values ('Added ' || case r.kind when 'in' then 'payment in' when 'out' then 'payment out' else 'expense' end,
      r.d || ' · ' || num || ' · ' || coalesce(r.pname, '') || ' · ₹' || r.amount);
  end loop;

"""
UNDO_BLOCK = r"""  -- undo doubles: the entries that run added where the app now has more than myBillBook (same kind, party or category, date, amount)
  select max(at) into run_at from public.sales_log where what = __RUN__;
  if run_at is null then raise exception 'That catch-up run (%) is not in this database. Nothing was changed.', __RUN__; end if;
  for k in select m.kind, m.d, m.amount, case when m.kind = 'expense' then lower(coalesce(nullif(left(m.pname, 60), ''), 'Other')) end cat,
                  case when m.kind <> 'expense' then pm.id end pid, count(*) n
             from mbb_rows m left join pmap pm on pm.name = m.pname where m.kind in ('in', 'out', 'expense') group by 1, 2, 3, 4, 5 loop
    for ex in select t.id, t.number, t.amount from public.money_txns t
                where t.kind = k.kind and t.status = 'ok' and t.txn_date = k.d and abs(t.amount - k.amount) < 0.01 and t.created_at = run_at
                  and case when k.kind = 'expense' then lower(coalesce(t.category, '')) = k.cat else t.party is not distinct from k.pid end
                order by (t.number like 'MBB %') desc, t.number desc
                limit greatest(0, (select count(*) from public.money_txns u where u.kind = k.kind and u.status = 'ok' and u.txn_date = k.d and abs(u.amount - k.amount) < 0.01
                  and case when k.kind = 'expense' then lower(coalesce(u.category, '')) = k.cat else u.party is not distinct from k.pid end) - k.n) loop
      update public.money_txns set status = 'cancelled', cancel_why = 'Double entry: it was already in the app (myBillBook catch-up)' where id = ex.id;
      insert into mbb_report (what, detail) values ('Double entry cancelled', k.d || ' · ' || ex.number || ' · ' || coalesce((select name from public.parties where id = k.pid), k.cat, '') || ' · ₹' || ex.amount);
    end loop;
  end loop;
  for k in select m.kind, m.d, round(m.amount) amount, pm.id pid, count(*) n from mbb_rows m join pmap pm on pm.name = m.pname
            where m.kind in ('invoice', 'gst_invoice', 'purchase') and not m.cancelled group by 1, 2, 3, 4 loop
    for ex in select s.id, s.number, s.total, s.paid from public.sales_docs s
                where s.kind = k.kind and s.party = k.pid and s.doc_date = k.d and abs(s.total - k.amount) <= 1 and s.status <> 'cancelled' and s.created_at = run_at
                order by (s.number like 'MBB %') desc, s.number desc
                limit greatest(0, (select count(*) from public.sales_docs u where u.kind = k.kind and u.party = k.pid and u.doc_date = k.d and abs(u.total - k.amount) <= 1 and u.status <> 'cancelled') - k.n) loop
      if ex.paid > 0 then
        insert into mbb_report (what, detail) values ('Double bill, but payments are set against it: check it', k.d || ' · ' || ex.number || ' · ₹' || ex.total);
      else
        update public.sales_docs set status = 'cancelled', cancel_why = 'Double entry: it was already in the app (myBillBook catch-up)' where id = ex.id;
        insert into mbb_report (what, detail) values ('Double bill cancelled', k.d || ' · ' || ex.number || ' · ' || (select name from public.parties where id = k.pid) || ' · ₹' || ex.total);
      end if;
    end loop;
  end loop;

"""
rows = []
for r in d['rows']:
    k = KIND.get(r['type'])
    if not k: continue                                   # quotations, proformas, add / reduce money: not moved (balances cover them)
    no = str(r['no']).strip()
    if k == 'bill': kind, num = ('gst_invoice' if no.startswith('MF/G/') else 'invoice'), no
    elif k == 'purchase': kind, num = 'purchase', 'PUR-' + no
    else: kind, num = k, {'in': 'IN-', 'out': 'OUT-', 'expense': 'EXP-'}[k] + no
    amt = r['total'] if k in ('bill', 'purchase') else (r['in'] if k == 'in' else r['out'])
    if amt <= 0 and k not in ('bill', 'purchase'): continue
    rows.append((ymd(r['date']), kind, num, (r['name'] or '').strip()[:120], round(amt, 2), r['acc'], bool(r['cancelled'])))
GST = re.compile(r'^[0-9]{2}[A-Z0-9]{13}$')
parties = [(p['name'].strip()[:120], re.sub(r'\D', '', p.get('phone') or '')[-10:], 'vendor' if p.get('type') == 'supplier' else 'customer',
            (p.get('gst') or '').strip().upper() if GST.match((p.get('gst') or '').strip().upper()) else '', round(p['bal'], 2)) for p in d['parties']]
acc = {a['code']: (a['alias'], round(a['bal'], 2)) for a in d['accounts']}
cash = round(d['cash_total'] - sum(a['bal'] for a in d['accounts']), 2)
at = d['at']
L = [f"-- myBillBook catch-up ({at}): new bills, purchases, payments and expenses since the first move, then balances = myBillBook's.",
     '-- Run in the Supabase SQL editor (after 041 and the first myBillBook move). Safe to run again: what is already in the app is skipped.',
     '-- It ends with one table: what it did, then the balances (app vs myBillBook) to check.',
     'begin;',
     'drop table if exists mbb_rows; create temp table mbb_rows (seq int, d date, kind text, num text, pname text, amount numeric, acc text, cancelled boolean);',
     'drop table if exists mbb_parties; create temp table mbb_parties (name text, phone text, kind text, gstin text, bal numeric);',
     'drop table if exists mbb_acc; create temp table mbb_acc (code text, alias text, bal numeric);',
     'drop table if exists mbb_report; create temp table mbb_report (seq serial, what text, n int default 1, detail text);']
for i in range(0, len(rows), 200):
    L.append('insert into mbb_rows values ' + ',\n'.join(f"({i + j}, {q(r[0])}, {q(r[1])}, {q(r[2])}, {q(r[3])}, {r[4]}, {q(r[5])}, {'true' if r[6] else 'false'})" for j, r in enumerate(rows[i:i + 200])) + ';')
for i in range(0, len(parties), 200):
    L.append('insert into mbb_parties values ' + ',\n'.join(f"({q(p[0])}, {q(p[1])}, {q(p[2])}, {q(p[3])}, {p[4]})" for p in parties[i:i + 200]) + ';')
L.append('insert into mbb_acc values ' + ', '.join(f"({q(k)}, {q(v[0])}, {v[1]})" for k, v in acc.items()) + f", ('C', 'Cash', {cash});")
L.append(r"""
do $$
declare
  r record; p record; a record; ac uuid; pid uuid; did uuid; ex record; alloc jsonb; left_ numeric; x numeric; num text;
  amap jsonb := '{}'; app_bal numeric; diff numeric; run_at timestamptz; k record;
begin
  if to_regclass('public.money_txns') is null then raise exception 'Run 041_sales.sql first.'; end if;
  if not exists (select 1 from public.sales_log where what like 'Moved from myBillBook%') then
    raise exception 'The first myBillBook move has not been run in this database. Nothing was changed.';
  end if;
  -- the four accounts: Cash, and the three banks by their myBillBook names (else by a word of the name)
  for a in select * from mbb_acc loop
    select b.id into ac from public.bank_accounts b
     where b.name not like 'myBillBook (before%'
       and (case when a.code = 'C' then b.kind = 'cash'
                 else b.kind = 'bank' and (lower(b.name) = lower(a.alias)
                   or (a.code = 'T' and b.name ilike '%tushar%') or (a.code = 'R' and b.name ilike '%ravi%') or (a.code = 'H' and b.name ilike '%hdfc%')) end)
     order by (lower(b.name) = lower(a.alias)) desc, b.active desc, b.created_at limit 1;
    if ac is null then raise exception 'Could not find the account "%" in the Sales desk (Cash & Bank). Nothing was changed.', a.alias; end if;
    amap := amap || jsonb_build_object(a.code, ac);
  end loop;

  -- parties: by name, else by phone (last 10 digits, only when one party has it), else a new one
  create temp table if not exists pmap (name text primary key, id uuid); delete from pmap;
  for p in select name, max(phone) phone, max(kind) kind, max(gstin) gstin from (
             select name, phone, kind, gstin from mbb_parties union all
             select distinct pname, '', case when kind in ('out', 'purchase') then 'vendor' else 'customer' end, '' from mbb_rows where kind <> 'expense' and pname <> '') u
           group by name loop
    select id into pid from public.parties where lower(trim(name)) = lower(trim(p.name))
      order by active desc, (select count(*) from public.sales_docs s where s.party = parties.id) desc, created_at limit 1;
    if pid is null and length(coalesce(p.phone, '')) = 10 then
      select min(id::text)::uuid into pid from public.parties where right(regexp_replace(coalesce(phone, ''), '\D', '', 'g'), 10) = p.phone
        having count(*) = 1;
    end if;
    if pid is null then
      insert into public.parties (name, kind, phone, gstin, notes, created_by)
        values (p.name, coalesce(nullif(p.kind, ''), 'customer'), nullif(p.phone, ''), nullif(p.gstin, ''), 'From myBillBook catch-up', 'myBillBook catch-up')
        returning id into pid;
      insert into mbb_report (what, detail) values ('New party', p.name);
    end if;
    insert into pmap values (p.name, pid) on conflict (name) do nothing;
  end loop;

__BODY__  -- entries the team typed ONLY in the app (more of that kind + party / category + date + amount than myBillBook has, from the
  -- first myBillBook day on): kept, listed, and their effect is kept in the balances below (myBillBook may simply be behind)
  create temp table if not exists app_only (id uuid primary key, acc uuid, acc2 uuid, party uuid, eff_acc numeric, eff_party numeric); delete from app_only;
  for k in select t.kind, t.txn_date d, t.amount, case when t.kind = 'expense' then lower(coalesce(t.category, '')) end cat, case when t.kind <> 'expense' then t.party end pid, count(*) n
             from public.money_txns t where t.status = 'ok' and t.txn_date >= (select min(d) from mbb_rows) group by 1, 2, 3, 4, 5 loop
    for ex in select t.* from public.money_txns t where t.kind = k.kind and t.status = 'ok' and t.txn_date = k.d and t.amount = k.amount
                and case when k.kind = 'expense' then lower(coalesce(t.category, '')) = k.cat else t.party is not distinct from k.pid end
                and not exists (select 1 from mbb_rows m left join pmap pm on pm.name = m.pname where m.kind = t.kind and m.num = t.number and m.d = t.txn_date
                                  and (t.kind = 'expense' or pm.id is not distinct from t.party))
              order by (coalesce(t.note, '') like '%myBillBook%'), t.created_at desc
              limit greatest(0, k.n - (select count(*) from mbb_rows m left join pmap pm on pm.name = m.pname where m.kind = k.kind and m.d = k.d and abs(m.amount - k.amount) < 0.01
                and case when k.kind = 'expense' then lower(coalesce(nullif(left(m.pname, 60), ''), 'Other')) = k.cat else pm.id is not distinct from k.pid end)) loop
      insert into app_only values (ex.id, ex.account, ex.to_account, ex.party,
        case when ex.kind = 'in' then ex.amount else -ex.amount end,
        case when ex.kind = 'in' then -ex.amount when ex.kind in ('out', 'expense') then ex.amount else 0 end) on conflict do nothing;
      insert into mbb_report (what, detail) values ('In the app only, not in myBillBook: kept (add it in myBillBook too, or cancel it in the app)',
        ex.txn_date || ' · ' || ex.number || ' · ' || coalesce((select name from public.parties where id = ex.party), ex.category, ex.kind) || ' · ₹' || ex.amount);
    end loop;
  end loop;
  for k in select s.kind, s.doc_date d, round(s.total) amount, s.party pid, count(*) n from public.sales_docs s
             where s.kind in ('invoice', 'gst_invoice', 'purchase') and s.status <> 'cancelled' and s.doc_date >= (select min(d) from mbb_rows) group by 1, 2, 3, 4 loop
    for ex in select s.* from public.sales_docs s where s.kind = k.kind and s.party = k.pid and s.doc_date = k.d and round(s.total) = k.amount and s.status <> 'cancelled'
                and not exists (select 1 from mbb_rows m join pmap pm on pm.name = m.pname where m.kind = s.kind and m.num = s.number and pm.id = s.party and not m.cancelled)
              order by (coalesce(s.notes, '') like '%myBillBook%'), s.created_at desc
              limit greatest(0, k.n - (select count(*) from mbb_rows m join pmap pm on pm.name = m.pname where m.kind = k.kind and pm.id = k.pid and m.d = k.d and abs(round(m.amount) - k.amount) <= 1 and not m.cancelled)) loop
      insert into app_only values (ex.id, null, null, ex.party, 0, case when ex.kind = 'purchase' then -ex.total else ex.total end) on conflict do nothing;
      insert into mbb_report (what, detail) values ('In the app only, not in myBillBook: kept (add it in myBillBook too, or cancel it in the app)',
        ex.doc_date || ' · ' || ex.number || ' · ' || (select name from public.parties where id = ex.party) || ' · ₹' || ex.total);
    end loop;
  end loop;

  -- accounts: move the opening so today's balance = myBillBook's (+ what is in the app only)
  for a in select * from mbb_acc loop
    ac := (amap ->> a.code)::uuid;
    select b.opening + coalesce((select sum(case when m.kind = 'in' then m.amount when m.kind = 'transfer' and m.to_account = b.id then m.amount else -m.amount end)
              from public.money_txns m where m.status = 'ok' and m.txn_date >= b.opening_on and (m.account = b.id or (m.kind = 'transfer' and m.to_account = b.id))), 0)
      into app_bal from public.bank_accounts b where b.id = ac;
    diff := round(a.bal + coalesce((select sum(eff_acc) from app_only where acc = ac), 0) + coalesce((select sum(-eff_acc) from app_only where acc2 = ac), 0) - app_bal, 2);
    if abs(diff) >= 0.01 then
      update public.bank_accounts set opening = opening + diff where id = ac;
      insert into mbb_report (what, detail) values ('Account balance set to myBillBook''s', a.alias || ': ₹' || app_bal || ' → ₹' || (app_bal + diff) || ' (opening ' || case when diff > 0 then '+' else '' end || diff || ')');
    end if;
  end loop;

  -- parties: move the opening so each balance = myBillBook's (several myBillBook parties of one name are added up)
  for p in select m.id, sum(b.bal) bal from (select distinct on (name) name, id from pmap) m join (select name, sum(bal) bal from mbb_parties group by name) b on b.name = m.name group by m.id loop
    select x.opening
         + coalesce((select sum(total) from public.sales_docs where party = x.id and kind in ('invoice', 'gst_invoice') and status <> 'cancelled'), 0)
         - coalesce((select sum(total) from public.sales_docs where party = x.id and kind = 'purchase' and status <> 'cancelled'), 0)
         - coalesce((select sum(amount) from public.money_txns where party = x.id and kind = 'in' and status = 'ok'), 0)
         + coalesce((select sum(amount) from public.money_txns where party = x.id and kind in ('out', 'expense') and status = 'ok'), 0)
      into app_bal from public.parties x where x.id = p.id;
    diff := round(p.bal + coalesce((select sum(eff_party) from app_only where party = p.id), 0) - app_bal, 2);
    if abs(diff) >= 0.01 then
      update public.parties set opening = opening + diff where id = p.id;
      insert into mbb_report (what, detail) values ('Party balance set to myBillBook''s', (select name from public.parties where id = p.id) || ': ₹' || app_bal || ' → ₹' || (app_bal + diff));
    end if;
  end loop;

  -- the app's next numbers continue after myBillBook's
  update public.sales_series s set next = greatest(s.next, coalesce((select max(substr(mr.num, length(s.prefix) + 1)::bigint) + 1 from mbb_rows mr
     where mr.kind = s.kind and s.prefix <> '' and left(mr.num, length(s.prefix)) = s.prefix and substr(mr.num, length(s.prefix) + 1) ~ '^[0-9]{1,9}$'), 1))
   where s.kind in ('invoice', 'gst_invoice', 'purchase', 'in', 'out', 'expense');
  insert into public.sales_log (what, by_email) values (__LABEL__, 'myBillBook catch-up');
end $$;
""")
L.append("insert into mbb_report (what, detail) select 'Check: ' || check_this, 'app ₹' || round(app, 2) || ' · myBillBook ₹' || mybillbook from (select 'Cash + bank' as check_this, sum(b.opening + coalesce((select sum(case when m.kind = 'in' then m.amount when m.kind = 'transfer' and m.to_account = b.id then m.amount else -m.amount end) from public.money_txns m where m.status = 'ok' and m.txn_date >= b.opening_on and (m.account = b.id or (m.kind = 'transfer' and m.to_account = b.id))), 0)) as app,"
         f" {d['cash_total']} as mybillbook from public.bank_accounts b where b.active"
         " union all select 'To collect', sum(bal) filter (where bal > 0), " + str(d['to_collect']) + " from (select p.opening + coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind in ('invoice','gst_invoice') and d.status <> 'cancelled'), 0) - coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind = 'purchase' and d.status <> 'cancelled'), 0) - coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind = 'in' and m.status = 'ok'), 0) + coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind in ('out','expense') and m.status = 'ok'), 0) as bal from public.parties p) x"
         " union all select 'To pay', -sum(bal) filter (where bal < 0), " + str(d['to_pay']) + " from (select p.opening + coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind in ('invoice','gst_invoice') and d.status <> 'cancelled'), 0) - coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind = 'purchase' and d.status <> 'cancelled'), 0) - coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind = 'in' and m.status = 'ok'), 0) + coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind in ('out','expense') and m.status = 'ok'), 0) as bal from public.parties p) x) c;")
L.append('commit;')
L.append("select what, sum(n) as how_many, string_agg(detail, E'\\n' order by seq) filter (where what <> 'Already in the app') as details from mbb_report group by what order by min(seq);")
label = ('myBillBook catch-up ' + at) if not undo else ('myBillBook catch-up ' + at + ': doubles of "' + undo + '" cancelled')
sql = '\n'.join(L) + '\n'
sql = sql.replace('__BODY__', UNDO_BLOCK.replace('__RUN__', q(undo)) if undo else ADD_BLOCK).replace('__LABEL__', q(label))
if undo: sql = sql.replace('-- myBillBook catch-up (', '-- Undo double entries of a myBillBook catch-up, then balances = myBillBook\'s again (', 1)
open(out, 'w').write(sql)
print('rows', len(rows), {k: sum(1 for r in rows if r[1] == k) for k in ('invoice', 'gst_invoice', 'purchase', 'in', 'out', 'expense')}, 'parties', len(parties), 'cash', cash, file=sys.stderr)
