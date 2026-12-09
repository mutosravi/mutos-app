// Statements of Cash & Bank (9 Dec 2026, Ravi: "Give an option to download statement in any account, bank accounts or cash,
// also the overall statement as well"). One account or all of them (overall), for a period, as Excel (.xlsx: Summary + the
// statement, and for "all" one sheet per account too) or PDF. Balances follow the same rule as the Cash & Bank page
// (bankBal): an account starts from the balance typed on its "as on" day and only payments on or after that day move it;
// cancelled entries are left out. A transfer between two of the studio's accounts moves nothing in the overall statement.
(function () {
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const dmy = s => s ? String(s).slice(8, 10) + '-' + String(s).slice(5, 7) + '-' + String(s).slice(0, 4) : '';
  const TXN = { in: 'Payment in', out: 'Payment out', expense: 'Expense', transfer: 'Transfer' };
  // effect of one entry on one account
  const eff = (t, id) => t.account === id ? (t.kind === 'in' ? Number(t.amount) : -Number(t.amount)) : (t.kind === 'transfer' && t.to_account === id ? Number(t.amount) : 0);
  const order = (a, b) => String(a.txn_date).localeCompare(String(b.txn_date)) || String(a.created_at || '').localeCompare(String(b.created_at || '')) || String(a.number || '').localeCompare(String(b.number || ''));

  // build({ banks, txns, who(t), nameOf(id), from, to, account }) → { from, to, accounts: [part], all: part|null }
  // part = { b, name, start, open, inn, out, close, rows: [{ t, date, number, type, who, account, mode, ref, note, inn, out, bal }] }
  function build(o) {
    const to = o.to || '9999-12-31', from = o.from || '0000-01-01';
    const ok = o.txns.filter(t => t.status === 'ok');
    const pick = o.account ? o.banks.filter(b => b.id === o.account) : o.banks.slice();
    const part = b => {
      const start = from > b.opening_on ? from : b.opening_on;
      let open = Number(b.opening) || 0;
      ok.forEach(t => { if (t.txn_date >= b.opening_on && t.txn_date < start) open += eff(t, b.id); });
      let bal = open, inn = 0, out = 0;
      const rows = ok.filter(t => (t.account === b.id || t.to_account === b.id) && t.txn_date >= start && t.txn_date <= to).sort(order).map(t => {
        const v = r2(eff(t, b.id)); bal += v; if (v > 0) inn += v; else out -= v;
        return row(t, v > 0 ? v : 0, v < 0 ? -v : 0, r2(bal));
      });
      return { b, name: b.name, start, open: r2(open), inn: r2(inn), out: r2(out), close: r2(bal), rows };
    };
    const row = (t, i, x, bal) => ({ t, date: t.txn_date, number: t.number || '', type: TXN[t.kind] || t.kind, who: o.who(t) || '',
      account: t.kind === 'transfer' ? o.nameOf(t.account) + ' → ' + o.nameOf(t.to_account) : o.nameOf(t.account), mode: t.mode || '', ref: t.ref || '',
      note: (t.note && t.note !== 'From myBillBook' ? t.note : '') || '', inn: r2(i), out: r2(x), bal });
    const accounts = pick.map(part);
    let all = null;
    if (!o.account) {
      const ids = new Set(o.banks.map(b => b.id)), starts = Object.fromEntries(accounts.map(a => [a.b.id, a.start]));
      const open = r2(accounts.reduce((s, a) => s + a.open, 0));
      let bal = open, inn = 0, out = 0;
      const seen = ok.filter(t => (ids.has(t.account) || ids.has(t.to_account)) && t.txn_date <= to &&
        ((ids.has(t.account) && t.txn_date >= starts[t.account]) || (t.kind === 'transfer' && ids.has(t.to_account) && t.txn_date >= starts[t.to_account]))).sort(order);
      const rows = seen.map(t => {
        // only the side(s) that fall inside each account's own window count, so the overall total = the sum of the accounts
        let v = 0;
        if (ids.has(t.account) && t.txn_date >= starts[t.account]) v += eff(t, t.account);
        if (t.kind === 'transfer' && ids.has(t.to_account) && t.txn_date >= starts[t.to_account]) v += eff(t, t.to_account);
        v = r2(v); bal += v; if (v > 0) inn += v; else out -= v;
        return row(t, v > 0 ? v : 0, v < 0 ? -v : 0, r2(bal));
      });
      all = { b: null, name: 'All accounts', start: from, open, inn: r2(inn), out: r2(out), close: r2(bal), rows };
    }
    return { from: o.from || '', to: o.to || '', accounts, all };
  }

  const head = all => ['Date', 'Number', 'Type', 'Party / for', ...(all ? ['Account'] : []), 'Mode', 'Ref', 'Note', 'Money in', 'Money out', 'Balance'];
  function sheetRows(p, all) {
    const blank = n => Array(n).fill('');
    const w = head(all).length;
    return [head(all),
      [dmy(p.start === '0000-01-01' ? '' : p.start), '', 'Opening balance', ...blank(w - 4), p.open],
      ...p.rows.map(r => [dmy(r.date), r.number, r.type, r.who, ...(all ? [r.account] : []), r.mode, r.ref, r.note, r.inn || '', r.out || '', r.bal]),
      ['', '', 'Total', ...blank(w - 6), p.inn, p.out, ''],
      ['', '', 'Closing balance', ...blank(w - 4), p.close]];
  }
  const period = s => (s.from ? dmy(s.from) : 'start') + ' to ' + (s.to ? dmy(s.to) : 'today');
  // Excel: Summary, then the statement (all accounts: the overall one first, then one sheet per account)
  function xlsx(s, business) {
    const sum = [['Account', 'From', 'Opening balance', 'Money in', 'Money out', 'Closing balance'],
      ...s.accounts.map(a => [a.name, dmy(a.start), a.open, a.inn, a.out, a.close]),
      ...(s.all ? [['All accounts', '', s.all.open, s.all.inn, s.all.out, s.all.close]] : []),
      [], [(business || "Muto's") + ' · statement ' + period(s)], ['An account starts on the day its balance was typed; cancelled entries are left out.']];
    const sheets = [{ name: 'Summary', rows: sum }];
    if (s.all) sheets.push({ name: 'All accounts', rows: sheetRows(s.all, true) });
    s.accounts.forEach(a => sheets.push({ name: a.name, rows: sheetRows(a, false) }));
    return window.MutosXlsx.write(sheets);
  }
  // PDF (jsPDF, plain text: the built-in font has no ₹, so amounts are Indian-grouped numbers)
  const num = v => v === '' || v == null ? '' : (v < 0 ? '-' : '') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pdf(s, business) {
    const J = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
    const W = 210, M = 12; let y = 0;
    const one = s.all || s.accounts[0];
    const title = () => { J.setFont('helvetica', 'bold'); J.setFontSize(14); J.text((business || "Muto's") + ' · Statement', M, 16); J.setFont('helvetica', 'normal'); J.setFontSize(9.5);
      J.text((s.all ? 'All accounts (cash and bank)' : one.name) + '  ·  ' + period(s) + '  ·  made ' + dmy(new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)), M, 22); y = 30; };
    const cols = [{ k: 'date', w: 19 }, { k: 'number', w: 22 }, { k: 'who', w: s.all ? 50 : 76 }, ...(s.all ? [{ k: 'account', w: 26 }] : []), { k: 'inn', w: 27, r: 1 }, { k: 'out', w: 27, r: 1 }, { k: 'bal', w: 0, r: 1 }];
    cols[cols.length - 1].w = W - 2 * M - cols.slice(0, -1).reduce((a, c) => a + c.w, 0);
    const label = { date: 'Date', number: 'Number', who: 'Party / details', account: 'Account', inn: 'Money in', out: 'Money out', bal: 'Balance' };
    const line = (vals, bold, shade) => {
      if (y > 282) { J.addPage(); y = 14; line(label, true, true); }
      if (shade) { J.setFillColor(242, 236, 230); J.rect(M, y - 4, W - 2 * M, 6, 'F'); }
      J.setFont('helvetica', bold ? 'bold' : 'normal'); J.setFontSize(8.5);
      let x = M;
      cols.forEach(c => { let t = String(vals[c.k] == null ? '' : vals[c.k]); while (t && J.getTextWidth(t) > c.w - 1.5) t = t.slice(0, -2) + '…';
        J.text(t, c.r ? x + c.w - 1 : x + 0.5, y, c.r ? { align: 'right' } : undefined); x += c.w; });
      y += 5.2;
    };
    title();
    // summary per account
    J.setFont('helvetica', 'bold'); J.setFontSize(9); J.text('Summary', M, y); y += 5;
    const sc = [62, 30, 30, 30, 34];
    const srow = (v, b) => { J.setFont('helvetica', b ? 'bold' : 'normal'); J.setFontSize(8.5); let x = M; v.forEach((t, i) => { J.text(String(t), i ? x + sc[i] - 1 : x + 0.5, y, i ? { align: 'right' } : undefined); x += sc[i]; }); y += 5; };
    srow(['Account', 'Opening', 'Money in', 'Money out', 'Closing'], true);
    s.accounts.forEach(a => srow([a.name, num(a.open), num(a.inn), num(a.out), num(a.close)]));
    if (s.all) srow(['All accounts', num(s.all.open), num(s.all.inn), num(s.all.out), num(s.all.close)], true);
    y += 4;
    const body = p => {
      J.setFont('helvetica', 'bold'); J.setFontSize(10); if (y > 270) { J.addPage(); y = 14; } J.text(p.name, M, y); y += 6;
      line(label, true, true);
      line({ date: p.start === '0000-01-01' ? '' : dmy(p.start), who: 'Opening balance', bal: num(p.open) }, true);
      p.rows.forEach(r => line({ date: dmy(r.date), number: r.number, who: [r.type, r.who, r.note].filter(Boolean).join(' · '), account: r.account, inn: r.inn ? num(r.inn) : '', out: r.out ? num(r.out) : '', bal: num(r.bal) }));
      line({ who: 'Total', inn: num(p.inn), out: num(p.out) }, true);
      line({ who: 'Closing balance', bal: num(p.close) }, true, true);
      y += 4;
    };
    body(one);
    const n = J.getNumberOfPages();
    for (let i = 1; i <= n; i++) { J.setPage(i); J.setFont('helvetica', 'normal'); J.setFontSize(7.5); J.setTextColor(140); J.text('Page ' + i + ' of ' + n, W - M, 292, { align: 'right' }); J.setTextColor(0); }
    return J.output('blob');
  }
  window.MutosStatement = { build, xlsx, pdf, sheetRows, dmy };
})();
