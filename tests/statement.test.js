// node tests/statement.test.js — Cash & Bank statements (public/sales-statement.js) + the browser xlsx copy = worker/xlsx.js
const fs = require('fs'), vm = require('vm'), path = require('path');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const ctx = { window: {}, console, TextEncoder, TextDecoder }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/xlsx-lite.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/sales-statement.js'), 'utf8'), ctx);
const S = ctx.window.MutosStatement;
const banks = [{ id: 'C', name: 'Cash', kind: 'cash', opening: 1000, opening_on: '2026-11-01' }, { id: 'H', name: 'HDFC', kind: 'bank', opening: 5000, opening_on: '2026-11-10' }];
const t = (id, kind, d, amt, acc, to, status) => ({ id, kind, txn_date: d, amount: amt, account: acc, to_account: to || null, status: status || 'ok', number: id, created_at: d + 'T10:00:00Z' });
const txns = [t('IN-1', 'in', '2026-11-05', 500, 'C'), t('EXP-1', 'expense', '2026-11-08', 200, 'H'),   // before HDFC's day: not counted
  t('IN-2', 'in', '2026-11-12', 3000, 'H'), t('TR-1', 'transfer', '2026-11-15', 400, 'C', 'H'), t('OUT-1', 'out', '2026-12-02', 700, 'H'),
  t('IN-3', 'in', '2026-12-03', 9999, 'C', null, 'cancelled')];
const nameOf = id => (banks.find(b => b.id === id) || {}).name;
const who = x => x.kind === 'transfer' ? nameOf(x.account) + ' → ' + nameOf(x.to_account) : 'party';
const all = S.build({ banks, txns, who, nameOf, from: '', to: '2026-12-09', account: null });
const C = all.accounts.find(a => a.b.id === 'C'), H = all.accounts.find(a => a.b.id === 'H');
ok(C.close === 1000 + 500 - 400 && H.close === 5000 + 3000 + 400 - 700, 'each account: typed balance + its entries from its own day (Cash ' + C.close + ', HDFC ' + H.close + '); the HDFC expense before its day and the cancelled entry are left out');
ok(all.all.close === C.close + H.close && all.all.open === 6000 && !all.all.rows.some(r => r.number === 'IN-3'), 'overall = sum of the accounts; it opens at 6,000 (both typed balances)');
const tr = all.all.rows.find(r => r.number === 'TR-1');
ok(tr.inn === 0 && tr.out === 0 && tr.account === 'Cash → HDFC', 'a transfer between two own accounts moves nothing in the overall statement');
const dec = S.build({ banks, txns, who, nameOf, from: '2026-12-01', to: '2026-12-31', account: 'H' });
ok(dec.accounts.length === 1 && dec.all === null && dec.accounts[0].open === 8400 && dec.accounts[0].out === 700 && dec.accounts[0].close === 7700, 'one account for December: opening 8,400 (all before 1 Dec), out 700, closing 7,700');
const rows = S.sheetRows(dec.accounts[0], false);
ok(rows[1][2] === 'Opening balance' && rows[1][rows[0].length - 1] === 8400 && rows[rows.length - 1][2] === 'Closing balance' && rows[2][0] === '02-12-2026', 'sheet rows: opening, entries (dd-mm-yyyy), total, closing');
// the browser copy of the Excel writer is the worker's, word for word
(async () => {
  const w = await import(path.join(__dirname, '../worker/xlsx.js'));
  const sheets = [{ name: 'Summary', rows: [['a', 'b'], [1, 'x & <y>']] }, { name: 'Two', rows: [] }];
  const a = Buffer.from(w.writeXlsx(sheets)), b = Buffer.from(ctx.window.MutosXlsx.write(sheets));
  ok(a.equals(b), 'public/xlsx-lite.js writes the same bytes as worker/xlsx.js');
  const XLSX = vm.runInNewContext(fs.readFileSync(process.env.XLSX_JS || 'xlsx.full.min.js', 'utf8') + ';XLSX', {});
  const wb = XLSX.read(Buffer.from(S.xlsx(all, "Muto's Films")), { type: 'buffer' });
  ok(wb.SheetNames.join('|') === 'Summary|All accounts|Cash|HDFC', 'Excel sheets: ' + wb.SheetNames.join(', '));
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})();
