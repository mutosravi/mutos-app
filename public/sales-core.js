// Sales desk helpers shared by sales.html (the desk) and bill.html (the share link). 041_sales.sql (+ 052) does the same sums on the
// server: a line = qty × rate, less disc % ; then the overall discount (052) before GST; GST only on a GST invoice (or a purchase line with GST), CGST + SGST in the home
// state, IGST outside; the total is rounded to the rupee.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const inr = (n, dec) => { const v = Number(n) || 0; return (v < 0 ? '−₹' : '₹') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: 2 }); };
  const KIND = { quotation: 'Quotation', invoice: 'Bill', gst_invoice: 'GST invoice', purchase: 'Purchase' };
  const TITLE = { quotation: 'QUOTATION / ESTIMATE', invoice: 'BILL OF SUPPLY', gst_invoice: 'TAX INVOICE', purchase: 'PURCHASE' };
  const TXN = { in: 'Payment in', out: 'Payment out', expense: 'Expense', transfer: 'Transfer' };

  function lineCalc(l, kind) {
    const q = l.qty === '' || l.qty == null ? 1 : Number(l.qty), r = Number(l.rate) || 0, d = Math.min(Math.max(Number(l.disc) || 0, 0), 100);
    const g = kind === 'gst_invoice' || (kind === 'purchase' && Number(l.gst) > 0) ? (l.gst === '' || l.gst == null ? 18 : Number(l.gst)) : 0;
    const amt = q * r, disc = amt * d / 100, taxable = amt - disc;
    return { qty: q, amt, disc, taxable, gst: g, tax: taxable * g / 100, total: taxable + taxable * g / 100 };
  }
  // same as sales_docs_rules() (041 + 052): sameState = the place of supply is the business's own state;
  // xd = the overall discount { v, mode: 'amt' ₹ off | 'pct' % off | 'total' final amount }, taken off before GST, spread over the lines
  function calc(lines, kind, sameState, xd) {
    let sub = 0, dis = 0, txb = 0, tx = 0;
    (lines || []).forEach(l => { const c = lineCalc(l, kind); sub += c.amt; dis += c.disc; txb += c.taxable; tx += c.tax; });
    const gross = txb + tx, v = xd ? Number(xd.v) || 0 : 0, mode = xd && xd.mode || 'amt';
    let x = 0, err = '';
    if (v > 0 && txb > 0) {
      if (mode === 'pct') { if (v > 100) err = 'More than 100 %'; else x = txb * v / 100; }
      else if (mode === 'total') { if (v > Math.round(gross)) err = 'More than the total before the discount (' + inr(Math.round(gross)) + ')'; else x = txb * (1 - v / gross); }
      else { if (v > txb + 0.005) err = 'More than the bill (' + inr(txb, true) + ')'; else x = v; }
      x = Math.min(r2(x), txb);
    }
    const f = txb > 0 ? (txb - x) / txb : 1;
    txb -= x; tx *= f; dis += x;
    const t = { subtotal: r2(sub), discount: r2(dis), extra: r2(x), extraErr: err, before: Math.round(gross), taxable: r2(txb), cgst: 0, sgst: 0, igst: 0 };
    if (tx > 0 && sameState === false) t.igst = r2(tx); else { t.cgst = r2(tx / 2); t.sgst = r2(tx / 2); }
    t.total = Math.round(txb + tx); t.round_off = r2(t.total - (t.taxable + t.cgst + t.sgst + t.igst));
    return t;
  }
  // the overall discount's words on a bill: "Overall discount (10 %)"
  const xdLabel = d => 'Overall discount' + (d.extra_disc_mode === 'pct' ? ' (' + Number(d.extra_disc) + ' %)' : '');

  // deliverables of all lines, merged (053's sales_deliv_titles does the same for the client's After shoot list):
  // the same item on several functions = one row, numbers added up, functions named → [{ text, fns, title }]
  const dKey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/([a-z]{3,})s\b/g, '$1').trim();
  function mergeDeliverables(lines) {
    const parts = [];
    (lines || []).forEach((l, li) => {
      const pre = String((String(l.event || '').trim()) || l.name || '').replace(/\s*\((standard|premium)\)\s*$/i, '').trim();
      String(l.deliverables || '').split(/\s*(?:[,;\n·]|\s-\s)\s*(?![^(]*\))/).forEach((raw, m) => {
        const part = String(raw || '').trim().replace(/^\.+|\.+$/g, ''); if (!part) return;
        const mm = part.match(/^(\d{1,6})\s/), num = mm ? Number(mm[1]) : null, rest = mm ? part.replace(/^\d{1,6}\s+/, '').trim() : part;
        parts.push({ pre, part, num, rest, k: dKey(rest), n: (li + 1) * 100 + m + 1 });
      });
    });
    const groups = new Map();
    parts.forEach(p => { if (!groups.has(p.k)) groups.set(p.k, []); groups.get(p.k).push(p); });
    return [...groups.values()].map(g => {
      const n = Math.min(...g.map(p => p.n)), allNum = g.every(p => p.num != null);
      const big = g.slice().sort((a, b) => (b.num == null ? -1 : b.num) - (a.num == null ? -1 : a.num) || a.n - b.n)[0];
      const text = g.length === 1 ? g[0].part : allNum ? g.reduce((a, p) => a + p.num, 0) + ' ' + big.rest : big.rest;
      const fns = []; g.slice().sort((a, b) => a.n - b.n).forEach(p => { if (p.pre && !fns.includes(p.pre)) fns.push(p.pre); });
      const title = (!fns.length ? text : fns.length === 1 ? fns[0] + ': ' + text
        : (text + ' (' + fns.join(', ') + ')').length <= 80 ? text + ' (' + fns.join(', ') + ')' : text + ' (' + fns.length + ' functions)').slice(0, 80);
      return { text, fns, title, n };
    }).sort((a, b) => a.n - b.n);
  }
  // ₹ in words, Indian style: "Two Lakh Forty Eight Thousand Rupees Only"
  function words(n) {
    n = Math.round(Number(n) || 0); if (!n) return 'Zero Rupees Only';
    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
    const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
    const parts = []; const cr = Math.floor(n / 1e7), lk = Math.floor(n / 1e5) % 100, th = Math.floor(n / 1e3) % 100, rest = n % 1000;
    if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
    return (n < 0 ? 'Minus ' : '') + parts.join(' ') + ' Rupees Only';
  }
  const day = d => { if (!d) return ''; const x = new Date(d + 'T00:00:00'); return isNaN(x) ? String(d) : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };

  // the printed quotation / bill: "Champagne & Rose" (Ravi, 3 Dec 2026): Muto's Studio logo, client name · phone (no couple name),
  // up to 3 functions as cards side by side, more as a list grouped by date; one merged "Deliveries" list; terms in full (the
  // document's own, else the Settings default); A4 when printed.
  const CSS = "@import url('https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,500;0,600;1,400&family=Great+Vibes&family=Nunito+Sans:wght@400;600;700&display=swap');" +
    '.mdoc{--ro:#A9786F;--mu:#8B7A6E;--ink:#3A302C;--ln:#E5D3BF;--ln2:#EFE3D5;--soft:#F7EEE6;background:#F4ECE2;padding:18px;max-width:820px;margin:0 auto;box-sizing:border-box;color:var(--ink);font:12px/1.5 "Nunito Sans",system-ui,sans-serif;border-radius:8px}' +
    '.mdoc *{box-sizing:border-box}.mdoc .pg{background:#FFFDF9;border:1px solid var(--ln);border-radius:180px 180px 6px 6px;padding:44px 44px 22px;display:flex;flex-direction:column;gap:18px}' +
    '.mdoc .sf{font-family:"EB Garamond",Georgia,serif}.mdoc .sc{font-family:"Great Vibes",cursive;color:var(--ro);font-weight:400}.mdoc .mu{color:var(--mu)}' +
    '.mdoc .hd{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center}.mdoc .hd img{width:240px;max-width:70%;height:auto;opacity:.9}' +
    '.mdoc .kind{font-family:"EB Garamond",serif;letter-spacing:.3em;color:var(--ro);font-size:13px;margin-top:10px}.mdoc .who{font-family:"EB Garamond",serif;font-size:18px;font-weight:600}' +
    '.mdoc .meta{display:flex;flex-wrap:wrap;justify-content:center;gap:4px 14px;font-size:11px;color:var(--mu)}' +
    '.mdoc .stamp{display:inline-block;border:2px solid #b23b3b;color:#b23b3b;border-radius:6px;padding:2px 10px;font-weight:800;letter-spacing:.1em;transform:rotate(-4deg)}' +
    '.mdoc .cards{display:grid;grid-template-columns:repeat(var(--n,3),minmax(0,1fr));border-top:1px solid var(--ln);border-bottom:1px solid var(--ln)}' +
    '.mdoc .card{padding:14px 12px;text-align:center;display:flex;flex-direction:column;gap:3px;border-right:1px solid var(--ln2)}.mdoc .card:last-child{border-right:0}' +
    '.mdoc .card .d{font-family:"EB Garamond",serif;font-style:italic;color:var(--ro);font-size:13.5px}.mdoc .card .n{font-family:"EB Garamond",serif;font-size:22px;font-weight:600;line-height:1.15}' +
    '.mdoc .card .x,.mdoc .row .x{font-size:11px;color:var(--mu)}.mdoc .card .p{font-family:"EB Garamond",serif;font-size:17px;font-weight:600;margin-top:4px}' +
    '.mdoc .list{border-top:1px solid var(--ln)}.mdoc .day{font-family:"EB Garamond",serif;font-style:italic;color:var(--ro);font-size:14.5px;text-align:center;padding:10px 0 2px}' +
    '.mdoc .row{display:flex;align-items:baseline;gap:14px;padding:8px 6px;border-bottom:1px solid var(--ln2);break-inside:avoid}.mdoc .row .n{width:170px;flex:none;font-family:"EB Garamond",serif;font-size:18px;font-weight:600;line-height:1.2}' +
    '.mdoc .row .x{flex:1}.mdoc .row .p{font-family:"EB Garamond",serif;font-size:15px;font-weight:600;white-space:nowrap;text-align:right}' +
    '.mdoc .two{display:flex;gap:26px;align-items:flex-start}.mdoc .two>*{flex:1;min-width:0}.mdoc .h{font-size:27px;line-height:1;margin-bottom:6px}' +
    '.mdoc .dlv{margin:0;padding:0;list-style:none;font-size:12px;line-height:1.65}.mdoc .dlv span{color:var(--mu)}' +
    '.mdoc .tot{background:var(--soft);border-radius:4px;padding:14px 18px;display:flex;flex-direction:column;gap:3px;font-size:12px}.mdoc .tot div{display:flex;justify-content:space-between;gap:10px}' +
    '.mdoc .tot .dis{color:var(--ro)}.mdoc .tot .big{border-top:1px solid #DCC4B4;margin-top:6px;padding-top:6px;align-items:baseline}.mdoc .tot .big b{font-family:"EB Garamond",serif;font-size:28px;font-weight:600}' +
    '.mdoc .tot .big span{font-family:"EB Garamond",serif;font-style:italic;font-size:16px}.mdoc .tot .bal b{font-size:22px}.mdoc .words{font-size:10px;color:var(--mu);text-align:right;display:block!important}' +
    '.mdoc .lab{font-family:"EB Garamond",serif;font-style:italic;font-size:15px;color:var(--ro)}.mdoc .info{font-size:11px;line-height:1.6}' +
    '.mdoc .terms{columns:2;column-gap:28px;font-size:9.5px;line-height:1.55;color:#574A44}.mdoc .terms div{break-inside:avoid;margin-bottom:4px}' +
    '.mdoc .sign{display:flex;justify-content:center;gap:60px;margin-top:10px;font-size:10px;color:var(--mu);text-align:center}.mdoc .sign .l{width:190px;height:36px;border-bottom:1px solid var(--ink);display:flex;align-items:flex-end;justify-content:center}' +
    '.mdoc .sign .sc{color:var(--ink);font-size:22px}.mdoc .ft{display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px 12px;font-size:10px;color:var(--mu);border-top:1px solid var(--ln2);padding-top:8px}' +
    '.mdoc .thanks{text-align:center;font-family:"EB Garamond",serif;font-style:italic;color:var(--mu);font-size:15px}' +
    '@media (max-width:600px){.mdoc{padding:8px}.mdoc .pg{border-radius:90px 90px 6px 6px;padding:30px 16px 16px;gap:14px}.mdoc .cards{grid-template-columns:1fr}.mdoc .card{border-right:0;border-bottom:1px solid var(--ln2)}' +
    '.mdoc .row{flex-wrap:wrap;gap:2px 10px}.mdoc .row .n{width:auto;flex:1}.mdoc .row .x{order:3;flex-basis:100%}.mdoc .two{flex-direction:column;gap:14px}.mdoc .terms{columns:1}.mdoc .sign{gap:20px}.mdoc .sign .l{width:140px}}' +
    '@media print{@page{size:A4;margin:10mm}body{background:#fff!important;padding:0!important}.mdoc{max-width:none;padding:0;background:#fff}.mdoc .pg{border-radius:120px 120px 6px 6px}.noprint{display:none!important}' +
    '.mdoc .two,.mdoc .tot,.mdoc .sign,.mdoc .card{break-inside:avoid}}';

  const TITLE2 = { quotation: 'QUOTATION', invoice: 'BILL OF SUPPLY', gst_invoice: 'TAX INVOICE', purchase: 'PURCHASE' };
  const LOGO = '/logo-studio.png';
  // the printable bill (d = a sales_docs row or sales_doc_view(); party = { name, phone, gstin, address, state }; co = settings)
  function docHtml(d, party, co, banks) {
    co = co || {}; party = party || {}; const gst = d.kind === 'gst_invoice', pur = d.kind === 'purchase', q = d.kind === 'quotation';
    const lines = d.lines || [];
    const wd = x => { if (!x) return ''; const t = new Date(x + 'T00:00:00'); return isNaN(t) ? String(x) : t.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' }); };
    const nm = l => String((String(l.event || '').trim()) || l.name || '').replace(/\s*\((standard|premium)\)\s*$/i, '').trim();
    const isFn = l => !!(String(l.event || '').trim() || l.date);
    const fns = lines.filter(isFn), items = lines.filter(l => !isFn(l));
    const detail = l => {
      const c = lineCalc(l, d.kind);
      const parts = [l.slot, l.place, l.hours ? l.hours + ' hours' : '', l.desc ? String(l.desc).replace(/\s*\n\s*/g, ', ') : ''];
      const tier = (String(l.name || '').match(/\((standard|premium)\)\s*$/i) || [])[1] || l.tier || '';   // the package, not its long name
      if (String(l.event || '').trim() && tier) parts.unshift(tier.charAt(0).toUpperCase() + tier.slice(1).toLowerCase());
      else if (String(l.event || '').trim() && l.name && nm({ name: l.name }) !== nm(l)) parts.unshift(String(l.name).trim());
      if (c.qty !== 1) parts.push(c.qty + (l.unit ? ' ' + l.unit : '') + ' × ' + inr(l.rate));
      if (Number(l.disc)) parts.push(Number(l.disc) + '% off');
      if (gst) parts.push('GST ' + c.gst + '%');
      return esc(parts.filter(Boolean).join(' · '));
    };
    const amt = l => { const c = lineCalc(l, d.kind); return inr(c.taxable + c.tax); };
    let body = '';
    if (fns.length && fns.length <= 3 && !items.length) {
      body = '<div class="cards" style="--n:' + fns.length + '">' + fns.map(l => '<div class="card"><div class="d">' + esc(l.date ? wd(l.date) : 'Date to be confirmed') + '</div><div class="n">' + esc(nm(l)) + '</div>' +
        '<div class="x">' + detail(l) + '</div><div class="p">' + amt(l) + '</div></div>').join('') + '</div>';
    } else {
      const groups = []; const byDay = new Map();
      fns.forEach(l => { const k = l.date || ''; if (!byDay.has(k)) { byDay.set(k, []); groups.push(k); } byDay.get(k).push(l); });
      groups.sort((a, b) => (a || '9999').localeCompare(b || '9999'));
      const row = l => '<div class="row"><div class="n">' + esc(nm(l)) + '</div><div class="x">' + detail(l) + '</div><div class="p">' + amt(l) + '</div></div>';
      body = '<div class="list">' + groups.map(k => '<div class="day">' + esc(k ? wd(k) : 'Date to be confirmed') + '</div>' + byDay.get(k).map(row).join('')).join('') +
        (items.length ? (fns.length ? '<div class="day">' + (pur ? 'Items' : 'Also included') + '</div>' : '') + items.map(row).join('') : '') + '</div>';
    }
    const dl = mergeDeliverables(lines), nFn = new Set(fns.map(nm)).size;
    const fnsOf = x => x.fns.length > 3 && x.fns.length === nFn ? 'all ' + nFn + ' functions' : x.fns.join(', ');
    const m2 = n => inr(n, Math.round(Number(n) * 100) % 100 !== 0);   // paise only when there are some
    const xa = Number(d.extra_disc_amt) || 0, ld = r2(Number(d.discount) - xa), bal = r2(d.total - (d.paid || 0));
    const trow = (k, v, cls) => '<div' + (cls ? ' class="' + cls + '"' : '') + '><span>' + k + '</span>' + (cls && /big/.test(cls) ? '<b>' + v + '</b>' : '<span>' + v + '</span>') + '</div>';
    const terms = pur ? (d.terms || '') : (d.terms || co.terms || ''), pay = pur ? (d.pay_terms || '') : (d.pay_terms || co.pay_terms || '');
    const tlines = String(terms).split(/\n+/).map(x => x.trim()).filter(Boolean);
    const bk = (banks || []).filter(Boolean);
    const coLine = [co.address, co.phone, co.email, co.website, co.udyam ? 'UDYAM ' + co.udyam : ''].filter(Boolean).map(esc).join(' · ');
    return '<div class="mdoc"><div class="pg">' +
      '<div class="hd"><img src="' + LOGO + '" alt="' + esc(co.name || "Muto's Studio") + '">' +
        '<div class="kind">' + TITLE2[d.kind] + '</div>' +
        '<div class="who">' + esc(party.name || '') + (party.phone ? ' · ' + esc(party.phone) : '') + '</div>' +
        ((party.address || party.gstin) ? '<div class="meta">' + [party.address, party.gstin ? 'GSTIN ' + party.gstin : ''].filter(Boolean).map(esc).join(' · ') + '</div>' : '') +
        '<div class="meta"><span>No. ' + esc(d.number) + '</span><span>' + day(d.doc_date) + '</span>' + (d.due_date ? '<span>' + (q ? 'Valid until ' : 'Due ') + day(d.due_date) + '</span>' : '') +
        (gst ? '<span>Place of supply ' + esc(d.supply_state || '') + '</span>' : '') + (d.title ? '<span>' + esc(d.title) + '</span>' : '') + '</div>' +
        (gst && co.gstin ? '<div class="meta"><b>' + esc(co.name || '') + ' · GSTIN ' + esc(co.gstin) + '</b></div>' : '') +
        (d.status === 'cancelled' ? '<div><span class="stamp">CANCELLED</span></div>' : '') + '</div>' +
      body +
      '<div class="two"><div>' + (dl.length ? '<div class="sc h">Deliveries</div><ul class="dlv">' + dl.map(x => '<li>' + esc(x.text) + (x.fns.length ? ' <span>· ' + esc(fnsOf(x)) + '</span>' : '') + '</li>').join('') + '</ul>' : '') + '</div>' +
        '<div class="tot">' + trow('Sub total', m2(d.subtotal)) + (ld > 0 ? '<div class="dis"><span>' + (xa ? 'Line discounts' : 'Discount') + '</span><span>− ' + m2(ld) + '</span></div>' : '') +
        (xa ? '<div class="dis"><span>' + xdLabel(d) + '</span><span>− ' + m2(xa) + '</span></div>' : '') +
        (gst ? trow('Taxable value', m2(d.taxable)) + (Number(d.igst) ? trow('IGST', m2(d.igst)) : trow('CGST', m2(d.cgst)) + trow('SGST', m2(d.sgst))) : '') +
        (Number(d.round_off) ? trow('Round off', m2(d.round_off)) : '') + trow('Total', m2(d.total), 'big') + '<span class="words">' + words(d.total) + '</span>' +
        (!q && Number(d.paid) ? trow('Received', m2(d.paid)) + trow('Balance', m2(bal), 'big bal') : '') +
        '</div></div>' +
      ((pay || (bk.length && !pur)) ? '<div class="two">' + (pay ? '<div class="info"><div class="lab">Payment</div>' + esc(pay).replace(/;\s*/g, ' · ') + '</div>' : '<div></div>') +
        (bk.length && !pur ? '<div class="info"><div class="lab">Pay to</div>' + bk.map(b => esc([b.bank || b.name, b.acc_no ? 'A/c ' + b.acc_no : '', b.ifsc ? 'IFSC ' + b.ifsc : '', b.upi ? 'UPI ' + b.upi : ''].filter(Boolean).join(' · '))).join('<br>') + '</div>' : '<div></div>') + '</div>' : '') +
      (d.notes ? '<div class="info"><div class="lab">Notes</div><div style="white-space:pre-line">' + esc(d.notes) + '</div></div>' : '') +
      (tlines.length ? '<div><div class="sc h">Terms &amp; conditions</div><div class="terms">' + tlines.map(t => '<div>' + esc(t.replace(/^(\d+)\s*[-.)]\s*/, '$1. ')) + '</div>').join('') + '</div></div>' : '') +
      (pur ? '' : '<div class="thanks">Thank you for trusting us with your story.</div>') +
      '<div class="sign">' + (q ? '<div><div class="l"></div>Accepted by the client</div>' : '') + '<div><div class="l"><span class="sc">' + esc(co.name || "Muto's Studio") + '</span></div>Authorised signatory</div></div>' +
      '<div class="ft"><span>' + coLine + '</span></div>' +
      '</div></div>';
  }
  window.MutosSales = { esc, r2, inr, KIND, TITLE, TXN, lineCalc, calc, xdLabel, mergeDeliverables, words, day, CSS, docHtml };
})();
