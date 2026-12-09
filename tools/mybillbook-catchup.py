# myBillBook catch-up: brings what was entered in myBillBook after the first move into the Sales desk, and makes the
# app's account and party balances equal myBillBook's. The output holds client names and money: give it to Ravi only,
# never commit it.
#   python3 -I tools/mybillbook-catchup.py <mybillbook-catchup.json> <out.sql>
# The JSON is read from Ravi's signed-in myBillBook page (browser pane): rows = DayBook API rows
# {date dd-mm-yyyy, name, type, no, total, in, out, bal, cancelled, acc T/R/H/C}, parties = the page's party cache
# {name, phone, type customer/supplier, gst, bal (+ to collect, − to pay)}, accounts = [{code, alias, bal}], cash_total.
# Everything is decided inside the database (the script cannot see the app), so the same file is safe to run twice:
#   · a bill / payment / expense whose number is already in the app is skipped (same amount) or reported (different);
#   · a payment the team already typed in the app under ANOTHER number (same kind, party, date, amount, account) is skipped;
#   · a bill with the same number but another party is kept as "MBB <number>";
#   · new parties are made (matched first by name, then by the last 10 digits of the phone);
#   · payments are set against the party's oldest unpaid bills;
#   · at the end each account's and each party's opening is moved so the balances equal myBillBook's today.
import json, re, sys

src, out = sys.argv[1], sys.argv[2]
d = json.load(open(src))
q = lambda s: 'null' if s is None or s == '' else "'" + str(s).replace("'", "''") + "'"
def ymd(s):
    m = re.fullmatch(r'(\d{2})-(\d{2})-(\d{4})', s or ''); return f'{m[3]}-{m[2]}-{m[1]}' if m else None
KIND = {'sales_invoice': 'bill', 'purchase_record': 'purchase', 'payment_in': 'in', 'payment_out': 'out', 'expense': 'expense'}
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
  amap jsonb := '{}'; app_bal numeric; diff numeric; used uuid[] := '{}'; hit uuid;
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

  -- bills and purchases first (by date), then the money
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
        insert into mbb_report (what, detail) values ('Total differs: app kept, check it', r.num || ' · ' || r.pname || ' · app ₹' || ex.total || ' / myBillBook ₹' || r.amount);
      else insert into mbb_report (what, detail) values ('Already in the app', r.kind); end if;
      continue;
    end if;
    if r.cancelled then continue; end if;
    -- typed in the app under another number? same party, date, kind and total
    -- (only a bill made in the app itself, not one from myBillBook, and each one stands for one myBillBook bill)
    select id into hit from public.sales_docs where kind = r.kind and party = pid and doc_date = r.d and abs(total - round(r.amount)) <= 1 and status <> 'cancelled'
      and number not like 'MBB %' and number not in (select mr.num from mbb_rows mr) and coalesce(notes, '') not like '%myBillBook%' and not (id = any(used)) limit 1;
    if hit is not null then used := used || hit;
      insert into mbb_report (what, detail) values ('Already in the app under another number: skipped', r.num || ' · ' || r.pname || ' · ₹' || r.amount);
      continue;
    end if;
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
    if ex.id is not null then
      if abs(ex.amount - r.amount) < 0.01 then insert into mbb_report (what, detail) values ('Already in the app', r.kind); continue; end if;
      num := 'MBB ' || r.num;                        -- the app used this number for another entry
      select * into ex from public.money_txns where kind = r.kind and number = num;
      if ex.id is not null then insert into mbb_report (what, detail) values ('Already in the app', r.kind); continue; end if;
    end if;
    select id into hit from public.money_txns where kind = r.kind and status = 'ok' and txn_date = r.d and abs(amount - r.amount) < 0.01
                 and account = ac and party is not distinct from pid
                 and (r.kind <> 'expense' or lower(coalesce(category, '')) = lower(r.pname))
                 and number not like 'MBB %' and number not like 'with %' and number not in (select mr.num from mbb_rows mr)
                 and coalesce(note, '') not like '%myBillBook%' and not (id = any(used)) limit 1;
    if hit is not null then used := used || hit;
      insert into mbb_report (what, detail) values ('Already in the app under another number: skipped', r.num || ' · ' || coalesce(r.pname, '') || ' · ₹' || r.amount);
      continue;
    end if;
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

  -- accounts: move the opening so today's balance = myBillBook's
  for a in select * from mbb_acc loop
    ac := (amap ->> a.code)::uuid;
    select b.opening + coalesce((select sum(case when m.kind = 'in' then m.amount when m.kind = 'transfer' and m.to_account = b.id then m.amount else -m.amount end)
              from public.money_txns m where m.status = 'ok' and m.txn_date >= b.opening_on and (m.account = b.id or (m.kind = 'transfer' and m.to_account = b.id))), 0)
      into app_bal from public.bank_accounts b where b.id = ac;
    diff := round(a.bal - app_bal, 2);
    if abs(diff) >= 0.01 then
      update public.bank_accounts set opening = opening + diff where id = ac;
      insert into mbb_report (what, detail) values ('Account balance set to myBillBook''s', a.alias || ': ₹' || app_bal || ' → ₹' || a.bal || ' (opening ' || case when diff > 0 then '+' else '' end || diff || ')');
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
    diff := round(p.bal - app_bal, 2);
    if abs(diff) >= 0.01 then
      update public.parties set opening = opening + diff where id = p.id;
      insert into mbb_report (what, detail) values ('Party balance set to myBillBook''s', (select name from public.parties where id = p.id) || ': ₹' || app_bal || ' → ₹' || p.bal);
    end if;
  end loop;

  -- the app's next numbers continue after myBillBook's
  update public.sales_series s set next = greatest(s.next, coalesce((select max(substr(mr.num, length(s.prefix) + 1)::bigint) + 1 from mbb_rows mr
     where mr.kind = s.kind and s.prefix <> '' and left(mr.num, length(s.prefix)) = s.prefix and substr(mr.num, length(s.prefix) + 1) ~ '^[0-9]{1,9}$'), 1))
   where s.kind in ('invoice', 'gst_invoice', 'purchase', 'in', 'out', 'expense');
  insert into public.sales_log (what, by_email) values ('myBillBook catch-up """ + at + r"""', 'myBillBook catch-up');
end $$;
""")
L.append("insert into mbb_report (what, detail) select 'Check: ' || check_this, 'app ₹' || round(app, 2) || ' · myBillBook ₹' || mybillbook from (select 'Cash + bank' as check_this, sum(b.opening + coalesce((select sum(case when m.kind = 'in' then m.amount when m.kind = 'transfer' and m.to_account = b.id then m.amount else -m.amount end) from public.money_txns m where m.status = 'ok' and m.txn_date >= b.opening_on and (m.account = b.id or (m.kind = 'transfer' and m.to_account = b.id))), 0)) as app,"
         f" {d['cash_total']} as mybillbook from public.bank_accounts b where b.active"
         " union all select 'To collect', sum(bal) filter (where bal > 0), " + str(d['to_collect']) + " from (select p.opening + coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind in ('invoice','gst_invoice') and d.status <> 'cancelled'), 0) - coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind = 'purchase' and d.status <> 'cancelled'), 0) - coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind = 'in' and m.status = 'ok'), 0) + coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind in ('out','expense') and m.status = 'ok'), 0) as bal from public.parties p) x"
         " union all select 'To pay', -sum(bal) filter (where bal < 0), " + str(d['to_pay']) + " from (select p.opening + coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind in ('invoice','gst_invoice') and d.status <> 'cancelled'), 0) - coalesce((select sum(total) from public.sales_docs d where d.party = p.id and d.kind = 'purchase' and d.status <> 'cancelled'), 0) - coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind = 'in' and m.status = 'ok'), 0) + coalesce((select sum(amount) from public.money_txns m where m.party = p.id and m.kind in ('out','expense') and m.status = 'ok'), 0) as bal from public.parties p) x) c;")
L.append('commit;')
L.append("select what, sum(n) as how_many, string_agg(detail, E'\\n' order by seq) filter (where what <> 'Already in the app') as details from mbb_report group by what order by min(seq);")
open(out, 'w').write('\n'.join(L) + '\n')
print('rows', len(rows), {k: sum(1 for r in rows if r[1] == k) for k in ('invoice', 'gst_invoice', 'purchase', 'in', 'out', 'expense')}, 'parties', len(parties), 'cash', cash, file=sys.stderr)
