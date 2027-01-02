// Sales desk, end to end (public/sales.html + bill.html, rules of supabase/041_sales.sql mirrored by a small fake).
// Admin adds a bank account → makes a quotation from the board's functions → books it (bill) → records a payment →
// an expense → a GST invoice to another state → the family opens the share link → a payment is cancelled.
// Run: node tests/sales.test.js        (SHOTS=<folder> for screenshots)
const path = require('path'), fs = require('fs'), http = require('http'), crypto = require('crypto'), vm = require('vm'); const { chromium } = require('playwright');
process.chdir(path.resolve(__dirname, '..'));
const ROOT = path.resolve('public'), SHOTS = process.env.SHOTS || ''; const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomUUID(), now = () => new Date().toISOString();
const istDay = (n = 0) => new Date(Date.now() + 330 * 60000 + n * 864e5).toISOString().slice(0, 10);
const sb = { window: {} }; vm.runInNewContext(fs.readFileSync('public/sales-core.js', 'utf8'), sb); const SC = sb.window.MutosSales;

// ── data ──
const T = { members: new Map(), docs: new Map(), sales_settings: new Map(), sales_series: new Map(), sale_items: new Map(), parties: new Map(), sales_docs: new Map(), bank_accounts: new Map(), money_txns: new Map(), sales_log: new Map(), leads: new Map(), lead_log: new Map() };
const bookCalls = [];
const OWNER = 'o@x.com', MGR = 'm@x.com', SUP = 's@x.com';
[[OWNER, 'owner'], [MGR, 'manager'], [SUP, 'supervisor']].forEach(([email, role]) => T.members.set(email, { email, role }));
T.sales_settings.set(1, { id: 1, data: { name: "Muto's Films", state: 'Uttar Pradesh', address: 'Gomti Nagar, Lucknow', pay_terms: '30% Booking Amount; 60% Before Event; 10% During Final Delivery', quote_days: 15, terms: '4- Short Event … maximum 5 hours' } });
[['quotation', 'MTF2026-', 27245], ['invoice', 'MF/SL/26-27/', 157], ['gst_invoice', 'MF/G/26-27/', 21], ['purchase', 'PUR-', 1], ['in', 'IN-', 231], ['out', 'OUT-', 82], ['expense', 'EXP-', 341], ['transfer', 'TR-', 1]].forEach(([kind, prefix, next]) => T.sales_series.set(kind, { kind, prefix, next }));
[['Wedding (Standard)', 'standard', 'Wedding', 180000, null], ['Engagement/Sangeet/Reception (Standard)', 'standard', 'Function', 55000, null, 50], ['Short Event (Standard)', 'standard', 'Short event', 15000, 5],
 ['Wedding (Premium)', 'premium', 'Wedding', 260000, null], ['Short Event (Premium)', 'premium', 'Short event', 24000, 5], ['Album 50 Sheets', null, 'Album', 20000, null], ['Corporate event', null, 'Event', 10000, null]].forEach(([name, tier, category, price, hours, club], i) => {
  const id = uid(); T.sale_items.set(id, { id, name, tier, category, price, hours, club_disc: club == null ? null : club, unit: 'SSN', gst_rate: 18, team: tier ? '1 Candid Photographer, 1 Cinematographer' : null, deliverables: tier ? '25 Edited photographs' : null, active: true, sort: i });
});
[{ id: 'ev-haldi', name: 'Sharma Haldi', wedding: 'Sharma', date: istDay(30), slot: 'Morning', eventType: 'short', location: 'Home, Gomti Nagar' },
 { id: 'ev-wed', name: 'Sharma Wedding', wedding: 'Sharma', date: istDay(31), slot: 'Evening', location: 'Taj, Lucknow' }].forEach(x => T.docs.set('events/' + x.id, { collection: 'events', id: x.id, data: Object.assign({ status: 'confirmed', assignments: [] }, x) }));

// ── rules (same as 041_sales.sql) ──
const role = e => (T.members.get(e) || {}).role, staff = e => ['owner', 'manager'].includes(role(e));
const next = k => { const s = T.sales_series.get(k); const n = s.prefix + s.next; s.next++; return n; };
const log = (e, what) => { const id = T.sales_log.size + 1; T.sales_log.set(id, { id, at: now(), by_email: e, what }); };
const paidOf = id => [...T.money_txns.values()].filter(m => m.status === 'ok').reduce((a, m) => a + (m.alloc || []).filter(x => x.doc === id).reduce((b, x) => b + Number(x.amount), 0), 0);
function docRules(n, old, e) {
  const tiers = new Set((n.lines || []).map(l => l.tier).filter(Boolean)); if (tiers.size > 1) return 'Standard and Premium packages cannot be on one bill.';
  const home = T.sales_settings.get(1).data.state, p = T.parties.get(n.party) || {};
  n.supply_state = n.supply_state || p.state || home;
  const xc = SC.calc(n.lines, n.kind, n.supply_state.toLowerCase() === home.toLowerCase(), { v: n.extra_disc, mode: n.extra_disc_mode }); if (xc.extraErr) return xc.extraErr;
  const { extra, extraErr, before, ...tt } = xc; Object.assign(n, tt, { extra_disc_amt: extra });
  n.paid = paidOf(n.id); if (n.paid > n.total + 0.5) return 'Already paid more: the bill cannot be less than that.';
  if (old && old.status === 'cancelled') return 'This one is cancelled.';
  if (n.status === 'cancelled' && !String(n.cancel_why || '').trim()) return 'Write why it is cancelled.';
  if (n.status === 'cancelled' && n.paid > 0) return 'Payments are linked to it.';
  return null;
}
function moneyRules(n, old) {
  if (old && old.status === 'cancelled') return 'This payment is cancelled.';
  if (n.status === 'cancelled' && !String(n.cancel_why || '').trim()) return 'Write why it is cancelled.';
  if (n.kind === 'expense' && !String(n.category || '').trim()) return 'Pick what the expense was for.';
  let tot = 0;
  for (const a of n.alloc || []) { const d = T.sales_docs.get(a.doc); if (!d || d.party !== n.party) return 'Bill belongs to another party.'; tot += Number(a.amount); }
  if (tot > n.amount + 0.001) return 'Linked bills add up to more than the payment.';
  return null;
}
function recount() { for (const d of T.sales_docs.values()) { d.paid = paidOf(d.id); if (d.paid > d.total + 0.5) return 'More than the bill ' + d.number + ' would be paid.'; } return null; }
// leads (050): same rules as the SQL triggers
const llog = (lead, kind, what, e) => { const id = T.lead_log.size + 1; T.lead_log.set(id, { id, lead, kind, what, by_email: e, at: now() }); };
const LW = { new: 'Back to New', contacted: 'Contacted', quoted: 'Quoted', booked: 'Booked' };
function leadStatus(l, st, e, extra) { const was = l.status; Object.assign(l, extra || {}, { status: st, updated_at: now() }); if (st !== was) llog(l.id, st === 'lost' ? 'lost' : 'status', (st === 'lost' ? 'Lost: ' + l.lost_reason : LW[st]) + (was === 'lost' ? ' (opened again)' : ''), e); }
function handle(e, d) {
  if (d.op === 'session') return e ? { id: 'u-' + e, email: e, user_metadata: { full_name: e } } : null;
  if (d.op === 'signout' || d.op === 'signin') return { data: null, error: null };
  if (d.op === 'rpc') {
    if (d.fn === 'sales_doc_view') {
      const x = [...T.sales_docs.values()].find(y => y.token === d.args.p_token && y.kind !== 'purchase');
      if (!x || x.status === 'cancelled') return { data: { error: 'This link is not valid any more.' }, error: null };
      const p = T.parties.get(x.party), s = T.sales_settings.get(1).data;
      return { data: Object.assign({}, x, { party: { name: p.name, gstin: p.gstin, address: p.address, state: p.state }, company: Object.assign({}, s, { gstin: x.kind === 'gst_invoice' ? s.gstin : null }),
        banks: [...T.bank_accounts.values()].filter(b => b.on_bills && b.active && b.kind === 'bank').map(b => ({ name: b.name, bank: b.bank, acc_no: b.acc_no, ifsc: b.ifsc, upi: b.upi })) }), error: null };
    }
    if (d.fn === 'sales_book') {   // 049 (simplified; the SQL itself is tested in rls_booking.sql)
      const a = d.args, q = T.sales_docs.get(a.p_doc);
      if (!staff(e)) return { data: { error: 'Only the admin or the manager can book.' }, error: null };
      if (!q || !['quotation', 'invoice', 'gst_invoice'].includes(q.kind) || q.status === 'cancelled') return { data: { error: 'Put a quotation or a sales bill on the board.' }, error: null };
      const ttl = String(a.p_title || q.title || '').trim(), wk = a.p_key || q.wedding_key || 'w:' + ttl.toLowerCase(); const made = [], linked = [], tbc = [];
      bookCalls.push(JSON.parse(JSON.stringify(a)));
      q.lines = q.lines.map((l, i) => {
        if (a.p_only && !a.p_only.includes(i)) return l;
        if (l.ev && T.docs.has('events/' + l.ev)) { linked.push({ i, id: l.ev }); return l; }
        if (!String(l.event || '').trim()) return l;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(l.date || '') || l.tbc) { tbc.push({ i, event: l.event }); return l; }
        const nm = ttl + ' ' + l.event.trim();
        const ex = [...T.docs.values()].find(x => x.collection === 'events' && x.data.date === l.date && String(x.data.wedding || '').toLowerCase() === ttl.toLowerCase() && x.data.name.toLowerCase().includes(l.event.toLowerCase()));
        if (ex) { linked.push({ i, id: ex.id }); return Object.assign({}, l, { ev: ex.id }); }
        const id = 'b' + uid().slice(0, 8);
        T.docs.set('events/' + id, { collection: 'events', id, data: { id, name: nm, wedding: ttl, date: l.date, slot: l.slot || 'Evening', eventType: l.type || (/wedding/i.test(nm) ? 'full' : 'short'), coverage: l.coverage || '', location: l.place || '', contactName: a.p_contact_name || '', contactPhone: a.p_contact_phone || '', status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [], bookedFrom: q.id, ...(a.p_occasion && a.p_occasion !== 'wedding' ? { occasion: a.p_occasion } : {}) } });
        made.push({ i, id, name: nm, date: l.date }); return Object.assign({}, l, { ev: id });
      });
      if (q.kind !== 'quotation' && !made.length && !linked.length && ![...T.docs.values()].some(x => x.collection === 'events' && String(x.data.wedding || '').toLowerCase() === ttl.toLowerCase()))
        return { data: null, error: { message: 'Give at least one function a name and a date, so the client shows on the board.' } };   // 090
      if (q.kind !== 'quotation') { const pt = T.parties.get(q.party); if (pt && !pt.wedding_key) pt.wedding_key = wk; }
      Object.assign(q, { wedding_key: wk, title: q.title || ttl, booked_at: q.booked_at || now(), booked_by: q.booked_by || e });
      if (q.lead && T.leads.get(q.lead)) { leadStatus(T.leads.get(q.lead), 'booked', e, { wedding_key: wk, next_follow: null, next_note: null }); llog(q.lead, 'booked', 'Booked from quotation ' + q.number, e); }
      log(e, 'Booked quotation ' + q.number);
      return { data: { ok: true, key: wk, title: ttl, made, linked, tbc, login: !!(a.p_emails && a.p_emails.length) }, error: null };
    }
    return { data: null, error: { message: 'no rpc ' + d.fn } };
  }
  const t = T[d.table]; if (!t) return { data: d.single ? null : [], error: null };
  const match = r => d.filters.every(([op, c, v]) => op === 'eq' ? r[c] === v || String(r[c]) === String(v) : op === 'in' ? v.includes(r[c]) : true);
  const isSales = d.table !== 'docs' && d.table !== 'members';
  if (d.op === 'select') {
    if (isSales && !staff(e)) return { data: d.single ? null : [], error: null };
    if (d.table === 'docs' && !['owner', 'manager', 'supervisor'].includes(role(e))) return { data: [], error: null };
    let rows = [...t.values()].filter(match);
    if (d.table === 'members') rows = rows.filter(r => r.email === e);
    if (d.table === 'docs') rows = rows.map(r => ({ collection: r.collection, id: r.id, data: r.data }));
    if (d.table === 'sales_log' || d.table === 'lead_log') rows.sort((a, b) => b.id - a.id);
    if (d.range) rows = rows.slice(d.range[0], d.range[1] + 1); if (d.limit) rows = rows.slice(0, d.limit);
    rows = JSON.parse(JSON.stringify(rows.slice(0, 1000)));
    return { data: d.single ? rows[0] || null : rows, error: null };
  }
  if (!staff(e)) return { data: null, error: { message: 'new row violates row-level security policy' } };
  if (d.op === 'insert') {
    const out = [];
    for (const r0 of d.rows) {
      const r = JSON.parse(JSON.stringify(r0)), id = uid();
      if (d.table === 'parties') { if (r.gstin && !/^[0-9]{2}[A-Z0-9]{13}$/.test(r.gstin)) return { data: null, error: { message: 'violates check constraint "parties_gstin_check"' } }; Object.assign(r, { id, opening: r.opening || 0, kind: r.kind || 'customer', active: true, created_by: e, created_at: now() }); }
      else if (d.table === 'bank_accounts') Object.assign(r, { id, kind: r.kind || 'bank', opening: Number(r.opening) || 0, opening_on: r.opening_on || istDay(), active: true, sort: 0, created_at: now() });
      else if (d.table === 'sale_items') Object.assign(r, { id, active: true, sort: 99 });
      else if (d.table === 'sales_docs') {
        Object.assign(r, { id, number: r.number || next(r.kind), token: uid().replace(/-/g, ''), status: 'open', paid: 0, created_by: e, created_at: now(), doc_date: r.doc_date || istDay(), booked_at: null });
        if (r.kind === 'quotation') r.lines = (r.lines || []).map(l => { const x = Object.assign({}, l); delete x.ev; return x; });   // 049: a new quotation never carries shoot links
        const m = docRules(r, null, e); if (m) { T.sales_series.get(r.kind).next--; return { data: null, error: { message: m } }; }
        if (r.from_doc && T.sales_docs.get(r.from_doc) && T.sales_docs.get(r.from_doc).kind === 'quotation') T.sales_docs.get(r.from_doc).status = 'converted';
        log(e, 'Made ' + r.kind + ' ' + r.number + ' · ₹' + r.total);
        if (T.auto061 && r.kind === 'quotation' && !r.lead && r.party) {   // 061: a quotation always has an enquiry (the client's open one, else a new one)
          const pa = T.parties.get(r.party), l10 = x => String(x || '').replace(/\D/g, '').slice(-10);
          const open = [...T.leads.values()].filter(l => ['new', 'contacted', 'quoted'].includes(l.status) && (l.party === r.party || (l10(pa.phone).length === 10 && l10(l.phone) === l10(pa.phone))));
          if (open.length) r.lead = open[open.length - 1].id;
          else {
            const lid = uid(), fns = (r.lines || []).filter(x => x.event).map(x => ({ event: x.event, date: x.tbc ? undefined : x.date, slot: x.slot, place: x.place }));
            T.leads.set(lid, { id: lid, name: pa.name, phone: pa.phone || null, source: 'other', source_note: 'From quotation ' + r.number, occasion: 'wedding', functions: fns, status: 'new', party: pa.id,
              assigned_to: e, next_follow: istDay(3), next_note: 'Follow up on quotation ' + r.number, created_by: e, created_at: now(), updated_at: now() });
            llog(lid, 'status', 'Enquiry added (other: From quotation ' + r.number + ')', e); r.lead = lid;
          }
        }
        if (r.lead && r.kind === 'quotation' && T.leads.get(r.lead)) { const l = T.leads.get(r.lead); l.quote_doc = id; l.party = l.party || r.party; if (['new', 'contacted'].includes(l.status)) leadStatus(l, 'quoted', e); llog(l.id, 'quote', 'Quotation ' + r.number + ' · ₹' + r.total, e); }
      } else if (d.table === 'money_txns') {
        Object.assign(r, { id, number: r.number || next(r.kind), status: 'ok', created_by: e, created_at: now(), alloc: r.alloc || [], txn_date: r.txn_date || istDay() });
        const m = moneyRules(r, null); if (m) return { data: null, error: { message: m } };
        t.set(id, r); const m2 = recount(); if (m2) { t.delete(id); recount(); return { data: null, error: { message: m2 } }; }
        log(e, 'Recorded ' + r.kind + ' ' + r.number + ' · ₹' + r.amount);
      } else if (d.table === 'leads') {
        Object.assign(r, { id, status: r.status || 'new', source: r.source || 'other', occasion: r.occasion || 'wedding', functions: r.functions || [], created_by: e, created_at: now(), updated_at: now() });
        llog(id, 'status', 'Enquiry added (' + r.source + (r.source_note ? ': ' + r.source_note : '') + ')', e);
      } else if (d.table === 'lead_log') {
        if (!['note', 'call', 'whatsapp', 'meeting', 'follow'].includes(r.kind)) return { data: null, error: { message: 'new row violates row-level security policy' } };
        Object.assign(r, { id: T.lead_log.size + 1, by_email: e, at: now() }); t.set(r.id, r); out.push(r);
        const l = T.leads.get(r.lead); if (l && ['call', 'whatsapp', 'meeting'].includes(r.kind)) { l.last_contact_at = now(); if (l.status === 'new') leadStatus(l, 'contacted', e); }
        continue;
      } else return { data: null, error: { message: 'not allowed in this test: insert ' + d.table } };
      t.set(id, r); out.push(r);
    }
    return { data: d.single ? JSON.parse(JSON.stringify(out[0])) : JSON.parse(JSON.stringify(out)), error: null };
  }
  if (d.op === 'update') {
    const rows = [...t.values()].filter(match); const out = [];
    for (const r of rows) {
      const n = Object.assign(JSON.parse(JSON.stringify(r)), d.rows[0]);
      if (d.table === 'sales_docs') { n.kind = r.kind; n.token = r.token; n.booked_at = r.booked_at; n.booked_by = r.booked_by; const m = docRules(n, r, e); if (m) return { data: null, error: { message: m } }; log(e, (n.status === 'cancelled' ? 'Cancelled ' : 'Changed ') + n.kind + ' ' + n.number); }
      if (d.table === 'money_txns') { n.kind = r.kind; const m = moneyRules(n, r); if (m) return { data: null, error: { message: m } }; const keep = JSON.parse(JSON.stringify(r)); Object.assign(r, n); const m2 = recount(); if (m2) { Object.assign(r, keep); recount(); return { data: null, error: { message: m2 } }; } log(e, (n.status === 'cancelled' ? 'Cancelled ' : 'Changed ') + n.kind + ' ' + n.number + (n.cancel_why ? ': ' + n.cancel_why : '')); out.push(r); continue; }
      if (d.table === 'leads') { if (n.status === 'lost' && !n.lost_reason) return { data: null, error: { message: 'Say why it was lost' } }; if (n.status !== 'lost') { n.lost_reason = null; n.lost_note = null; } const st = n.status; n.status = r.status; Object.assign(r, n); leadStatus(r, st, e); out.push(r); continue; }
      if (d.table === 'sales_docs' && n.kind === 'quotation' && n.lead && n.lead !== r.lead && T.leads.get(n.lead)) { const l = T.leads.get(n.lead); l.quote_doc = n.id; l.party = l.party || n.party; if (['new', 'contacted'].includes(l.status)) leadStatus(l, 'quoted', e); llog(l.id, 'quote', 'Quotation ' + n.number, e); }   // 050 sales_docs_lead on update
      if (d.table === 'sales_docs' && n.status === 'cancelled' && r.status !== 'cancelled' && !r.booked_at && n.lost_reason && n.lead && T.leads.get(n.lead) && !['booked', 'lost'].includes(T.leads.get(n.lead).status)) leadStatus(T.leads.get(n.lead), 'lost', e, { lost_reason: n.lost_reason, lost_note: 'Quotation ' + n.number + ': ' + n.cancel_why, next_follow: null });
      if (d.table === 'sales_series' && role(e) !== 'owner') return { data: null, error: { message: 'permission denied' } };
      Object.assign(r, n); out.push(r);
    }
    return { data: d.single ? JSON.parse(JSON.stringify(out[0] || null)) : null, error: null };
  }
  return { data: null, error: { message: 'not allowed in this test: ' + d.op + ' ' + d.table } };
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((q, s) => { let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
(async () => {
  await new Promise(r => server.listen(8849, r));
  const B = 'http://localhost:8849', b = await chromium.launch(), errs = [];
  async function as(email, vp) {
    const ctx = await b.newContext({ viewport: vp || { width: 1280, height: 900 }, acceptDownloads: true });
    await ctx.route(/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr/, r => r.abort());
    await ctx.exposeBinding('__mockCall', (src, d) => handle(email, d));
    await ctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
    await ctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
    const p = await ctx.newPage(); p.on('pageerror', x => errs.push((email || 'anon') + ': ' + x)); p.on('popup', pp => pp.close().catch(() => {}));
    return p;
  }
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n), fullPage: true }); };
  const toastHas = (p, re) => p.waitForFunction(r => new RegExp(r).test(document.getElementById('toast').textContent), re.source, { timeout: 8000 });
  const D = (kind, nth = 0) => [...T.sales_docs.values()].filter(x => x.kind === kind)[nth];
  const top = p => p.locator('.sheet-bg').last();

  const o = await as(OWNER);
  await o.goto(B + '/sales.html'); await o.waitForSelector('#h-collect');
  ok(/Add your bank accounts/.test(await o.textContent('#tab-home')), 'Sales desk opens for the admin: asks to add accounts first');

  // a bank account with today's balance, printed on bills
  await o.click('#tab-home [data-new="account"]'); await o.waitForSelector('#ba-name');
  await o.fill('#ba-name', 'HDFC Current'); await o.fill('#ba-open', '100000'); await o.fill('#ba-bank', 'HDFC Bank'); await o.fill('#ba-no', '50200012344521'); await o.fill('#ba-ifsc', 'hdfc0001234'); await o.check('#ba-bills');
  await o.click('#ba-save'); await toastHas(o, /Saved/);
  ok(/₹1,00,000/.test(await o.textContent('#h-cash')), 'the account shows on Home: cash + bank ₹1,00,000');

  // quotation for the board's client, lines from the board
  await o.click('#tab-home [data-new="quotation"]'); await o.waitForSelector('#de-party');
  await o.fill('#de-party', 'Mr Sharma'); await o.dispatchEvent('#de-party', 'input');
  ok(await o.isVisible('#de-ph-l'), 'a new name asks for the phone');
  await o.fill('#de-phone', '9876543210'); await o.fill('#de-client', 'Sharma');
  await o.click('#de-fill'); await o.waitForSelector('#de-lines [data-i="1"]');
  const names = await o.$$eval('#de-lines [data-k="name"]', xs => xs.map(x => x.value).filter(Boolean));
  ok(names.join('|') === 'Short Event (Standard)|Wedding (Standard)', 'Fill from the board: Haldi → Short Event, Wedding → Wedding (Standard) (' + names.join(', ') + ')');
  ok(await o.inputValue('#de-lines [data-i="0"] [data-k="hours"]') === '5' && /Gomti/.test(await o.inputValue('#de-lines [data-i="0"] [data-k="place"]')), 'the short event gets 5 hours and the venue from the board');
  await o.fill('#de-lines [data-i="1"] [data-k="disc"]', '10');
  ok(/₹1,77,000/.test(await o.textContent('#de-tot')), 'the total updates as you type: 15,000 + 1,80,000 less 10 % = 1,77,000');
  await o.click('#de-save'); await toastHas(o, /Made quotation MTF2026-27245/);
  const q = D('quotation');
  ok(q && q.total === 177000 && q.lines.length === 2 && q.wedding_key === 'w:sharma', 'quotation MTF2026-27245 saved (₹1,77,000, linked to the Sharma client)');
  ok([...T.parties.values()].some(p => p.name === 'Mr Sharma' && p.phone === '9876543210' && p.wedding_key === 'w:sharma'), 'the new party is added with phone and client link');
  await o.waitForSelector('.preview .mdoc');
  ok(/QUOTATION/.test(await o.textContent('.preview')) && /50200012344521/.test(await o.textContent('.preview')) && /One Lakh Seventy Seven Thousand Rupees Only/.test(await o.textContent('.preview')), 'the preview shows the quotation, the bank to pay and the amount in words');
  ok(await o.$$eval('.preview .dlv li', x => x.map(li => li.textContent).join('|')) === '50 Edited photographs · Haldi, Wedding' && !/Deliverables:/.test(await o.textContent('.preview')),
    'two functions: one Deliverables list, items added up (25 + 25 = 50 Edited photographs · Haldi, Wedding) (053)');
  ok(/5 hours/.test(await o.textContent('.preview .terms')), 'the quotation prints the terms (the Settings default when it has none)');
  ok(/30% Booking Amount\s*₹53,100/.test(await o.textContent('.preview .plan')) && /10% During Final Delivery\s*₹17,700/.test(await o.textContent('.preview .plan')) && await o.$$eval('.preview .tr:not(.th):not(.tf)', x => x.length) === 2 && /HOURS/.test(await o.textContent('.preview .tr.th')) && !/Signature|signatory/i.test(await o.textContent('.preview')),
    'design G: one row per event with hours, payment terms with each instalment (30% of 1,77,000 = 53,100), no signature');
  await shot(o, 'sales-quote.png');

  // booked → bill
  await o.click('#dv-bill'); await o.waitForSelector('#de-save');
  await o.click('#de-save'); await toastHas(o, /Made bill MF\/SL\/26-27\/157/);
  const inv = D('invoice');
  ok(inv && inv.total === 177000 && inv.from_doc === q.id && T.sales_docs.get(q.id).status === 'converted', 'bill MF/SL/26-27/157 made from it; the quotation is now Booked');

  // payment against the bill
  await o.click('#dv-pay'); await o.waitForSelector('#pf-amt');
  ok(await o.inputValue('#pf-amt') === '177000', 'Record payment starts with the balance');
  await o.fill('#pf-amt', '50000'); await o.click('#pf-auto'); await o.fill('#pf-ref', 'UTR998877');
  await o.click('#pf-save'); await toastHas(o, /IN-231/);
  ok(T.sales_docs.get(inv.id).paid === 50000, 'the bill shows ₹50,000 paid');
  await o.click('.bnav .tab[data-tab="home"]'); await o.waitForSelector('#h-cash');
  ok(/₹1,50,000/.test(await o.textContent('#h-cash')) && /₹1,27,000/.test(await o.textContent('#h-collect')), 'Home: bank ₹1,50,000 and ₹1,27,000 to collect');

  // an expense
  await o.click('#tab-home [data-new="expense"]'); await o.waitForSelector('#pf-cat');
  await o.fill('#pf-amt', '3000'); await o.click('#pf-save'); await toastHas(o, /What was it for/);
  await o.fill('#pf-cat', 'Transportation & Travel'); await o.click('#pf-save'); await toastHas(o, /EXP-341/);
  await o.waitForSelector('#h-cash');
  ok(/₹1,47,000/.test(await o.textContent('#h-cash')), 'an expense takes it down to ₹1,47,000');
  await shot(o, 'sales-dashboard.png');

  // GST invoice to a company in Delhi
  await o.click('.bnav .tab[data-tab="gst"]'); await o.waitForSelector('#g-csv');
  await o.click('#tab-gst [data-new="gst_invoice"]'); await o.waitForSelector('#de-state');
  await o.fill('#de-party', 'Grand Hotel Pvt Ltd'); await o.dispatchEvent('#de-party', 'input'); await o.fill('#de-state', 'Delhi'); await o.dispatchEvent('#de-state', 'input');
  await o.fill('#de-lines [data-i="0"] [data-k="name"]', 'Corporate event'); await o.dispatchEvent('#de-lines [data-i="0"] [data-k="name"]', 'change');
  await o.waitForFunction(() => document.querySelector('#de-lines [data-k="rate"]').value === '10000');
  ok(/IGST/.test(await o.textContent('#de-tot')) && /₹11,800/.test(await o.textContent('#de-tot')), 'GST invoice to Delhi: IGST 18 % added (₹11,800)');
  await o.click('#de-save'); await toastHas(o, /MF\/G\/26-27\/21/);
  const g = D('gst_invoice');
  ok(g && g.igst === 1800 && g.cgst === 0 && g.total === 11800, 'saved as MF/G/26-27/21 with IGST');
  await o.click('.mutos-pageback, .sheet-bg .x, #dv-copyas').catch(() => {});
  await o.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
  await o.click('.bnav .tab[data-tab="gst"]'); await o.waitForSelector('#tab-gst .tbl');
  ok(/MF\/G\/26-27\/21/.test(await o.textContent('#tab-gst')) && !/MF\/SL/.test(await o.textContent('#tab-gst .tbl')), 'the GST view lists only GST invoices');

  // Standard and Premium cannot be mixed
  await o.click('.bnav .tab[data-tab="bills"]'); await o.click('#tab-bills [data-k="quotation"]'); await o.click('#tab-bills [data-new="quotation"]'); await o.waitForSelector('#de-party');
  await o.fill('#de-party', 'Mr Sharma');
  await o.fill('#de-lines [data-i="0"] [data-k="name"]', 'Wedding (Premium)'); await o.dispatchEvent('#de-lines [data-i="0"] [data-k="name"]', 'change');
  await o.click('#de-add'); await o.fill('#de-lines [data-i="1"] [data-k="name"]', 'Short Event (Standard)'); await o.dispatchEvent('#de-lines [data-i="1"] [data-k="name"]', 'change');
  ok(await o.waitForFunction(() => /cannot be on one bill/.test((document.getElementById('de-tot') || {}).textContent || ''), null, { timeout: 5000 }).then(() => true, () => false), 'mixing Standard and Premium shows a warning');
  await o.click('#de-save'); await toastHas(o, /cannot be on one bill/);
  ok([...T.sales_docs.values()].filter(x => x.kind === 'quotation').length === 1, 'and is not saved');
  await o.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));

  // the family opens the share link (no sign-in)
  const fam = await as(null, { width: 390, height: 844 });
  await fam.goto(B + '/bill.html?t=' + inv.token); await fam.waitForSelector('.mdoc');
  const ft = await fam.textContent('.mdoc');
  ok(/MF\/SL\/26-27\/157/.test(ft) && /Received/.test(ft) && /₹1,27,000/.test(ft) && /HDFC0001234/.test(ft), 'the family opens the bill link: number, received, balance ₹1,27,000 and the bank to pay');
  ok(!/GSTIN/.test(ft), 'a plain bill shows no GSTIN');
  ok(await fam.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'the bill fits a phone screen');
  ok(await fam.evaluate(() => { const r = x => parseFloat(getComputedStyle(document.querySelector(x)).borderTopLeftRadius); return r('.mdoc .p1 .pg') > 40 && r('.mdoc .p2 .pg') <= 6; }), 'on a phone too, only page 1 has the arched top; page 2 keeps its straight frame');
  await shot(fam, 'sales-bill-phone.png');
  { // printing (5 Dec 2026, Ravi: no browser footer, every page complete): each page is a whole A4 leaf, nothing cut, even from a phone
    const pp = await fam.evaluate(() => { window.MutosSales.paper(true); const H = 297 * 96 / 25.4, W = 210 * 96 / 25.4;
      return [...document.querySelectorAll('.mdoc .leaf')].map(l => { const z = +l.style.getPropertyValue('--z') || 1, r = l.getBoundingClientRect(); return { w: r.width * (r.width < W * 0.9 ? z : 1), h: l.offsetHeight * z, fits: l.scrollHeight <= l.clientHeight + 1, z, tr: !!l.querySelector('.tr.th') && getComputedStyle(l.querySelector('.tr.th')).display !== 'none' }; }); });
    const css = await fam.evaluate(() => [...document.styleSheets].map(x => { try { return [...x.cssRules].map(r => r.cssText).join(' '); } catch (e) { return ''; } }).join(' '));
    ok(pp.length === 2 && pp.every(x => Math.abs(x.h - 297 * 96 / 25.4) < 3 && x.fits) && pp[0].tr && /size: a4; margin: 0(px)?;/i.test(css),
      'print: two full A4 pages (page margin 0, so no URL / date / page number lines), each with its whole frame, the A4 table layout even on a phone');
    await fam.evaluate(() => window.MutosSales.paper(false)); }
  { // Download PDF (5 Dec 2026, Ravi): a real .pdf with the same two A4 pages
    const [dl] = await Promise.all([fam.waitForEvent('download', { timeout: 30000 }), fam.click('#pdf')]);
    const fp = await dl.path(); if (process.env.KEEP_PDF) fs.copyFileSync(fp, process.env.KEEP_PDF); const buf = fs.readFileSync(fp), pages = (buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    ok(/^Bill MF-SL-26-27-157 - .+\.pdf$/.test(dl.suggestedFilename()) && buf.slice(0, 5).toString() === '%PDF-' && pages === 2 && buf.length > 30000,
      '"Download PDF" saves "Bill <number> - <party>.pdf" with the two A4 pages (' + pages + ' pages, ' + Math.round(buf.length / 1024) + ' KB)'); }
  await fam.goto(B + '/bill.html?t=nope'); await fam.waitForSelector('.msg');
  ok(/not valid/.test(await fam.textContent('.msg')), 'a wrong link shows nothing');

  // parties: who owes what
  await o.click('.bnav .tab[data-tab="parties"]'); await o.click('#tab-parties [data-v="collect"]');
  ok(/Mr Sharma/.test(await o.textContent('#tab-parties')) && /₹1,39,000/.test(await o.textContent('#tab-parties')) === false && /₹1,27,000/.test(await o.textContent('#tab-parties')), 'Parties → To collect: Mr Sharma ₹1,27,000');
  await o.click('.mb-side [data-go="invoices"]'); await o.waitForSelector('#tab-bills .mt'); await shot(o, 'sales-invoices.png');
  ok(/[?&]tab=invoices/.test(o.url()), 'the address keeps the page (?tab=invoices)');
  await o.reload(); await o.waitForSelector('#tab-bills h1');
  ok(/Sales Invoices/.test(await o.textContent('#tab-bills h1')) && await o.isVisible('#tab-bills'), 'reload stays on Sales Invoices, not the Dashboard');
  ok(/Sales Invoices/.test(await o.textContent('#tab-bills h1')) && /MF\/SL\/26-27\/157/.test(await o.textContent('#tab-bills .mt')) && /Due In/.test(await o.textContent('#tab-bills .mt')), 'Sales Invoices: myBillBook-style table (Date · Number · Party Name · Due In · Amount · Status)');

  // cancel the payment: reason needed, bill and bank go back
  await o.click('.bnav .tab[data-tab="money"]'); await o.waitForSelector('#tab-money [data-txn]');
  const pay = [...T.money_txns.values()].find(x => x.kind === 'in');
  await o.click('#tab-money [data-txn="' + pay.id + '"]'); await o.click('#tx-cancel'); await o.waitForSelector('#aw-go');
  await o.click('#aw-go'); await toastHas(o, /Write why/);
  await o.fill('#aw-why', 'cheque bounced'); await o.click('#aw-go'); await toastHas(o, /Cancelled/);
  ok(T.money_txns.get(pay.id).status === 'cancelled' && T.sales_docs.get(inv.id).paid === 0, 'payment cancelled: the bill is unpaid again');
  await o.click('.mb-side [data-go="bank"]'); await o.waitForSelector('#tab-bank .bank');
  ok(/₹97,000/.test(await o.textContent('#tab-bank .bank')), 'and HDFC is back to ₹97,000 (1,00,000 − 3,000)');
  // statements (9 Dec 2026, Ravi: "download statement in any account, bank accounts or cash, also the overall statement")
  { const XLSX = require('vm').runInNewContext(fs.readFileSync(process.env.XLSX_JS || 'xlsx.full.min.js', 'utf8') + ';XLSX', {});
    await o.click('#bk-stmt'); await o.waitForSelector('#st-acc');
    ok(await o.inputValue('#st-acc') === '' && /opening/.test(await o.textContent('#st-sum')), 'Cash & Bank → Statement opens on "All accounts" with opening / in / out / closing');
    await o.click('[data-per="all"]');
    const [dl] = await Promise.all([o.waitForEvent('download'), o.click('#st-xlsx')]);
    const wb = XLSX.read(fs.readFileSync(await dl.path()), { type: 'buffer' });
    const rows = n => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 });
    const allR = rows('All accounts'), hd = wb.SheetNames.find(n => /HDFC/.test(n));
    ok(/^Statement - All accounts - .*\.xlsx$/.test(dl.suggestedFilename()) && wb.SheetNames[0] === 'Summary' && hd, 'Excel: Summary, All accounts and one sheet per account (' + wb.SheetNames.join(', ') + ')');
    const close = r => r[r.length - 1][r[0].length - 1];
    ok(close(rows(hd)) === 97000 && !JSON.stringify(rows(hd)).includes('IN-231'), 'HDFC sheet closes at 97,000 and leaves out the cancelled IN-231');
    ok(rows('Summary').some(r => r[0] === 'All accounts') && typeof close(allR) === 'number', 'the overall statement has a closing balance and a line in the Summary');
    await o.click('#st-x');
    const hdfc = [...T.bank_accounts.values()].find(x => /HDFC/.test(x.name));
    await o.click('#tab-bank [data-bank="' + hdfc.id + '"]'); await o.click('#bk-st'); await o.waitForSelector('#st-acc');
    ok(await o.inputValue('#st-acc') === hdfc.id, 'an account\'s own Statement button starts on that account');
    await o.click('[data-per="all"]');
    const [dp] = await Promise.all([o.waitForEvent('download'), o.click('#st-pdf')]);
    const pdf = fs.readFileSync(await dp.path());
    ok(pdf.slice(0, 4).toString() === '%PDF' && /HDFC/.test(dp.suggestedFilename()), 'PDF statement of HDFC downloads (' + dp.suggestedFilename() + ', ' + pdf.length + ' bytes)');
    await o.click('#st-x'); }
  ok([...T.sales_log.values()].some(l => /Cancelled in IN-231: cheque bounced/.test(l.what)), 'the cancel is in Activity with its reason');

  // a payment recorded from the party (not from the bill) is set against the oldest bill by itself
  await o.click('.mb-side [data-go="payin"]'); await o.click('#tab-money [data-new="in"]'); await o.waitForSelector('#pf-party');
  await o.fill('#pf-party', 'Mr Sharma'); await o.dispatchEvent('#pf-party', 'change');
  await o.fill('#pf-amt', '20000'); await o.waitForSelector('#pf-autonote');
  ok(await o.inputValue('#pf-bills [data-al]') === '20000', 'payment from the party: ₹20,000 filled against the open bill as the amount is typed');
  await o.click('#pf-save'); await toastHas(o, /IN-232/);
  ok(T.sales_docs.get(inv.id).paid === 20000, '… and saved against it (the bill shows ₹20,000 paid)');


  // the manager can work here; the supervisor cannot open it
  const m = await as(MGR); await m.goto(B + '/sales.html?tab=bills'); await m.waitForSelector('#bq');
  ok(/MF\/SL\/26-27\/157/.test(await m.textContent('#tab-bills')), 'the manager sees the bills');
  const s = await as(SUP); await s.goto(B + '/sales.html'); await s.waitForURL('**/board.html**', { timeout: 8000 }).catch(() => {});
  ok(/board\.html/.test(s.url()), 'the supervisor is sent back to the board');

  // ── link parties to board clients (043): deliveries open when the client's bills are 90 % paid ──
  { const sp = [...T.parties.values()].find(p => p.name === 'Mr Sharma'); sp.wedding_key = null; sp.phone = '98765 43210'; }   // as if moved from myBillBook: not linked
  await o.goto(B + '/sales.html?tab=parties&link=1'); await o.waitForSelector('#lk-list');
  const lk = await o.textContent('#lk-list');
  ok(/Sharma/.test(lk) && /Mr Sharma/.test(lk) && /of ₹/.test(lk), 'Link to board clients: Sharma (not linked) with "Mr Sharma" suggested by name, with what its bills say');
  await o.click('#lk-list [data-lk]'); await toastHas(o, /Linked Mr Sharma/);
  ok([...T.parties.values()].find(p => p.name === 'Mr Sharma').wedding_key === 'w:sharma', 'one tap links the party to the client');
  await o.click('[data-lv="done"]'); await o.waitForSelector('#lk-list [data-unlk]');
  ok(/Mr Sharma/.test(await o.textContent('#lk-list')) && /paid/.test(await o.textContent('#lk-list')), 'Linked shows the client with its party and how much of its bills is paid');
  await o.click('#lk-done');
  { // a party whose name shares nothing with the client is found by any part of it ("kk thukral" → "Dr. K.K. Thukral")
    const sp = [...T.parties.values()].find(p => p.name === 'Mr Sharma'); sp.wedding_key = null;
    const th = Object.assign({}, sp, { id: crypto.randomUUID(), name: 'Dr. K.K. Thukral', phone: '99887 76655', wedding_key: null }); T.parties.set(th.id, th);
    await o.goto(B + '/sales.html?tab=parties&link=1'); await o.waitForSelector('#lk-list .lk-other');
    const row = '#lk-list .lk-row[data-q*="sharma"] ';
    await o.fill(row + '.lk-other', 'kk thukral'); await o.waitForSelector(row + '.lk-res .lk-pick');
    ok(/Dr\. K\.K\. Thukral/.test(await o.textContent(row + '.lk-res')), 'Other party: "kk thukral" finds "Dr. K.K. Thukral" (dots and "Dr" do not matter)');
    await o.fill(row + '.lk-other', '7665'); await o.waitForSelector(row + '.lk-res .lk-pick');
    ok(/Thukral/.test(await o.textContent(row + '.lk-res')), '… and so does part of its phone number');
    await o.click(row + '.lk-res .lk-pick'); await toastHas(o, /Linked Dr\. K\.K\. Thukral/);
    ok(T.parties.get(th.id).wedding_key === 'w:sharma', 'one tap links it');
    sp.wedding_key = 'w:sharma';
  }

  // ── Booked → the shoots on the board (29 Nov 2026, Ravi; 049) ──
  await o.goto(B + '/sales.html'); await o.waitForSelector('#h-collect');
  await o.click('#tab-home [data-new="quotation"]'); await o.waitForSelector('#de-party');
  await o.fill('#de-party', 'Mrs Verma'); await o.dispatchEvent('#de-party', 'input'); await o.fill('#de-phone', '9811100000');
  const setLine = async (i, item, ev, date) => {
    const L = '#de-lines [data-i="' + i + '"] ';
    await o.fill(L + '[data-k="name"]', item); await o.dispatchEvent(L + '[data-k="name"]', 'change'); await sleep(80);
    await o.fill(L + '[data-k="event"]', ev); if (date) await o.fill(L + '[data-k="date"]', date);
  };
  await setLine(0, 'Short Event (Standard)', 'Haldi', istDay(40));
  await o.click('#de-lines [data-i="0"] details.bd summary');
  ok(await o.inputValue('#de-lines [data-i="0"] [data-k="coverage"]') === '1+1' && await o.inputValue('#de-lines [data-i="0"] [data-k="type"]') === 'short', 'quotation line "For the shoot board": coverage from the package\'s team (1+1) and Short event, filled by themselves');
  await o.selectOption('#de-lines [data-i="0"] [data-k="slot"]', 'Morning');
  await o.click('#de-add'); await setLine(1, 'Wedding (Standard)', 'Wedding', istDay(41)); await o.fill('#de-lines [data-i="1"] [data-k="place"]', 'Taj Lucknow');
  await o.click('#de-add'); await setLine(2, 'Short Event (Standard)', 'Sangeet', '');
  await o.click('#de-lines [data-i="2"] details.bd summary').catch(() => {}); await o.check('#de-lines [data-i="2"] [data-k="tbc"]');
  await o.click('#de-save'); await toastHas(o, /Made quotation/);
  const vq = [...T.sales_docs.values()].find(x => x.kind === 'quotation' && T.parties.get(x.party).name === 'Mrs Verma');
  ok(vq.lines[1].type === 'full' && vq.lines[0].slot === 'Morning' && vq.lines[2].tbc === true, 'saved with slot, full / short and "date not fixed yet"');
  await o.waitForSelector('#dv-book');
  ok(await o.$('#dv-lost') && /Make bill/.test(await o.textContent('#dv-bill')), 'an open quotation: "✓ Booked: put on the board", "Make bill", "Lost…"');
  { // Share with team (5 Dec 2026, Ravi): the same message as the client's, to any chat; Download PDF and Print are there too
    await o.evaluate(() => { window.__opened = []; window.open = u => { window.__opened.push(u); return null; }; });
    await o.click('#dv-wa'); await o.click('#dv-team');
    const [toC, toT] = await o.evaluate(() => window.__opened);
    const m = u => decodeURIComponent(u.split('?text=')[1] || '');
    ok(/^https:\/\/wa\.me\/\d+\?text=/.test(toC) && /^https:\/\/wa\.me\/\?text=/.test(toT) && m(toC) === m(toT) && /quotation/i.test(m(toT)) && await o.$('#dv-pdf') && await o.$('#dv-print'),
      '"Share with team" opens WhatsApp with the SAME message as the client\'s, with no number (pick any chat); "Download PDF" and "Print" are there'); }
  await o.click('#dv-book'); await o.waitForSelector('#bk-client');
  ok(await o.inputValue('#bk-client') === 'Verma' && /New client on the board/.test(await o.textContent('#bk-match')) && /date to confirm/.test(await o.textContent('.sheet')), 'Book: client "Verma" (from Mrs Verma), new on the board; the Sangeet shows "date to confirm"');
  await o.fill('#bk-client', 'Sharma'); await o.dispatchEvent('#bk-client', 'input');
  ok(/Already on the board with 2 shoots/.test(await o.textContent('#bk-match')), 'typing an existing client says it will be added to that client (same-day functions linked)');
  await o.fill('#bk-client', 'Verma'); await o.dispatchEvent('#bk-client', 'input');
  await o.fill('#bk-mail', 'fam.verma@gmail.com'); await o.click('#bk-go'); await o.waitForSelector('#bk-done');
  ok(/2 shoots put on the board · 1 date to confirm/.test(await o.textContent('#bk-done')) && /fam\.verma@gmail\.com/.test(await o.textContent('#bk-done')), 'Booked ✓: "2 shoots put on the board · 1 date to confirm", the family can sign in');
  const vev = [...T.docs.values()].filter(x => x.collection === 'events' && x.data.wedding === 'Verma');
  ok(vev.length === 2 && vev.some(x => x.data.name === 'Verma Haldi' && x.data.slot === 'Morning' && x.data.coverage === '1+1') && vev.some(x => x.data.name === 'Verma Wedding' && x.data.location === 'Taj Lucknow' && x.data.eventType === 'full') && bookCalls[0].p_emails[0] === 'fam.verma@gmail.com' && bookCalls[0].p_contact_phone === '9811100000',
    'on the board: Verma Haldi (Morning, 1+1) and Verma Wedding (Taj Lucknow, full day); contact and family Gmail sent along');
  ok(await o.$('#bk-adv'), '… with "Record the advance" next');
  await o.click('#bk-close'); await o.waitForSelector('.bd-tbc');
  ok(/On the board/.test(await o.textContent('.sheet')) && /✓ Verma Haldi/.test(await o.textContent('.sheet')) && /date to confirm/.test(await o.textContent('.bd-tbc')), 'the quotation shows what is on the board and the Sangeet waiting for a date');
  await o.click('.mutos-pageback, #dv-x, .sheet-bg .x').catch(() => {});
  await o.goto(B + '/sales.html'); await o.waitForSelector('#h-collect');
  ok(/Dates to confirm/.test(await o.textContent('#tab-home')) && /Verma · Sangeet/.test(await o.textContent('#tab-home')), 'Home: "Dates to confirm · Verma · Sangeet"');
  await o.click('[data-tbcrow]'); await o.waitForSelector('[data-tbcdate="2"]');
  await o.fill('[data-tbcdate="2"]', istDay(39)); await o.click('[data-tbcgo="2"]'); await toastHas(o, /1 shoot put on the board/);
  ok([...T.docs.values()].some(x => x.collection === 'events' && x.data.name === 'Verma Sangeet' && x.data.date === istDay(39)) && bookCalls[1].p_only.join() === '2', 'date fixed → the Sangeet goes on the board (only that line)');
  // the board moves the Haldi: the quotation says it differs
  [...T.docs.values()].find(x => x.collection === 'events' && x.data.name === 'Verma Haldi').data.date = istDay(43);
  await o.goto(B + '/sales.html?tab=bills'); await o.waitForSelector('#bq'); await o.click('[data-k="quotation"]'); await o.click('[data-v="booked"]');
  await o.click('[data-doc="' + vq.id + '"]'); await o.waitForSelector('.bd-diff');
  ok(/date on the board/.test(await o.textContent('.bd-diff')), 'the board moved the Haldi: the quotation says "Differs: date on the board …"');
  // lost
  await o.goto(B + '/sales.html'); await o.waitForSelector('#h-collect');
  await o.click('#tab-home [data-new="quotation"]'); await o.waitForSelector('#de-party');
  await o.fill('#de-party', 'Mr Rao'); await o.dispatchEvent('#de-party', 'input'); await setLine(0, 'Wedding (Standard)', 'Wedding', istDay(60));
  await o.click('#de-save'); await toastHas(o, /Made quotation/); await o.waitForSelector('#dv-lost');
  await o.click('#dv-lost'); await o.waitForSelector('#ls-go'); await o.click('#ls-go'); await toastHas(o, /Pick why/);
  await o.click('[data-r="price"]'); await o.fill('#ls-note', 'cheaper studio'); await o.click('#ls-go'); await toastHas(o, /Marked lost/);
  const rq = [...T.sales_docs.values()].find(x => x.kind === 'quotation' && T.parties.get(x.party).name === 'Mr Rao');
  ok(rq.status === 'cancelled' && rq.lost_reason === 'price' && rq.cancel_why === 'Lost: price · cheaper studio', 'Lost…: reason (price) and note kept');
  await o.goto(B + '/sales.html?tab=bills'); await o.waitForSelector('#bq'); await o.click('[data-k="quotation"]'); await o.click('[data-v="lost"]');
  ok(/Lost · price/.test(await o.textContent('#blist')) && !/Verma/.test(await o.textContent('#blist')), 'Quotations → Lost lists it ("Lost · price")');

  const ph = await as(OWNER, { width: 390, height: 844 }); await ph.goto(B + '/sales.html'); await ph.waitForSelector('#h-collect');
  ok(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the Sales desk is not wider than the screen');
  ok(await ph.evaluate(() => [...document.querySelectorAll('.mb-card b')].every(b => b.scrollWidth <= b.clientWidth + 1)), 'phone: every amount fits inside its tile');
  await shot(ph, 'sales-dashboard-phone.png');
  await ph.click('#mb-more'); await ph.waitForSelector('.mb-side [data-go="payin"]', { state: 'visible' }); await ph.click('.mb-side [data-go="payin"]');
  await ph.waitForSelector('#tab-money h1'); ok(/Payment In/.test(await ph.textContent('#tab-money h1')) && !(await ph.evaluate(() => document.body.classList.contains('mb-open'))), 'phone: ☰ Menu opens the full menu; Payment In opens and the menu closes');
  ok(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: the list page is not wider than the screen');
  await ph.click('.mb-bottom [data-go="home"]'); await ph.waitForSelector('#h-collect');
  await ph.click('#tab-home [data-new="quotation"]'); await ph.waitForSelector('#de-party');
  ok(await ph.evaluate(() => document.querySelector('.sheet').scrollWidth <= document.querySelector('.sheet').clientWidth + 1), 'phone: the quotation editor fits the screen');
  await sleep(600); await shot(ph, 'sales-editor-phone.png');

  // ── Leads (050): an enquiry → follow-ups → quotation → booked; another lost; numbers ──
  const L = await as(MGR); await L.goto(B + '/sales.html?tab=leads'); await L.waitForSelector('#ld-new');
  ok(/Nothing to follow up today/.test(await L.textContent('#tab-leads')), 'Leads tab opens on "Needs you" (nothing yet)');
  await L.click('#ld-new'); await L.waitForSelector('#le-name');
  await L.fill('#le-name', 'Kapoor (Rohan & Priya)'); await L.fill('#le-phone', '9811100000'); await L.dispatchEvent('#le-phone', 'input');
  ok(/Already known/.test(await L.textContent('#le-dupe')) && /party Mrs Verma/.test(await L.textContent('#le-dupe')) && /client on the board: Verma/.test(await L.textContent('#le-dupe')), 'same phone as Mrs Verma: "Already known: party Mrs Verma · client on the board: Verma"');
  await L.fill('#le-phone', '9811122222'); await L.dispatchEvent('#le-phone', 'input');
  ok(!(await L.textContent('#le-dupe')).trim(), 'a new number: no warning');
  await L.selectOption('#le-src', 'referral'); await L.fill('#le-srcn', 'Sharma family');
  await L.fill('#le-fns [data-fi="0"] [data-f="event"]', 'Haldi'); await L.fill('#le-fns [data-fi="0"] [data-f="date"]', istDay(30));
  ok(/1 shoot/.test(await L.textContent('#le-fns [data-fi="0"] .fn-day')) && /Sharma Haldi/.test(await L.textContent('#le-fns [data-fi="0"] .fn-day')), 'a date already busy on the board: "1 shoot (Sharma Haldi)"');
  await L.click('#le-addf'); await L.fill('#le-fns [data-fi="1"] [data-f="event"]', 'Wedding'); await L.fill('#le-fns [data-fi="1"] [data-f="date"]', istDay(70)); await L.selectOption('#le-fns [data-fi="1"] [data-f="slot"]', 'Evening'); await L.fill('#le-fns [data-fi="1"] [data-f="place"]', 'Clarks');
  ok(/free on the board/.test(await L.textContent('#le-fns [data-fi="1"] .fn-day')), 'a free date: "✓ free on the board"');
  await L.fill('#le-budget', '3,50,000'); await L.click('#le-save'); await toastHas(L, /Enquiry added/);
  const kl = [...T.leads.values()].find(x => /Kapoor/.test(x.name));
  ok(kl && kl.status === 'new' && kl.budget === 350000 && kl.functions.length === 2 && kl.functions[1].slot === 'Evening' && kl.next_follow === istDay() && kl.assigned_to === MGR, 'saved: new, budget 3,50,000, 2 functions, follow up today, followed up by the manager');
  await L.waitForSelector('#lv-wa');
  ok(/Referral: Sharma family/.test(await L.textContent('.sheet')) && /follow up today/.test(await L.textContent('#lv-fnow')), 'the enquiry: source, "follow up today"');
  await L.click('[data-lk="call"]'); await L.fill('#lv-note', 'Wants candid + drone; will meet Saturday'); await L.click('#lv-addn'); await toastHas(L, /Added/);
  await L.waitForSelector('#lv-log [data-ll]');
  ok(kl.status === 'contacted' && /📞 Wants candid \+ drone/.test(await L.textContent('#lv-log')) && /Contacted/.test(await L.textContent('#lv-log')), 'a call written down: contacted by itself; both in the timeline');
  await L.click('[data-fd="3"]'); await toastHas(L, /Follow-up on/);
  ok(kl.next_follow === istDay(3), '"In 3 days" sets the next follow-up');
  await L.waitForSelector('#lv-quote'); await L.click('#lv-quote'); await L.waitForSelector('#de-party');
  ok(await L.inputValue('#de-party') === 'Kapoor (Rohan & Priya)' && /For the enquiry from Kapoor/.test(await L.textContent('.sheet')), 'Make quotation: a party is made for them, the editor says it is for the enquiry');
  ok(await L.inputValue('#de-lines [data-i="0"] [data-k="name"]') === 'Short Event (Standard)' && await L.inputValue('#de-lines [data-i="1"] [data-k="name"]') === 'Wedding (Standard)' && await L.inputValue('#de-lines [data-i="1"] [data-k="event"]') === 'Wedding', 'lines from the enquiry\'s functions: Haldi → Short Event, Wedding → Wedding (Standard)');
  await L.click('#de-save'); await toastHas(L, /Made quotation/);
  const kq = [...T.sales_docs.values()].find(x => x.lead === kl.id);
  ok(kq && kl.status === 'quoted' && kl.quote_doc === kq.id && T.parties.get(kl.party).phone === '9811122222', 'saved: the quotation knows its enquiry; the enquiry is quoted');
  await L.waitForSelector('#dv-book');
  ok(/Enquiry/.test(await L.textContent('.sheet')) && /quoted/.test(await L.textContent('.sheet')), 'the quotation links back to the enquiry');
  await L.click('#dv-book'); await L.waitForSelector('#bk-go'); await L.click('#bk-go'); await L.waitForSelector('#bk-done');
  ok(kl.status === 'booked' && kl.wedding_key && !kl.next_follow, 'booked: the enquiry is booked, no more follow-ups');
  // another lost by hand
  await L.goto(B + '/sales.html?tab=leads'); await L.waitForSelector('#ld-new');
  await L.click('#ld-new'); await L.waitForSelector('#le-name'); await L.fill('#le-name', 'Bansal'); await L.selectOption('#le-src', 'instagram'); await L.click('#le-save'); await toastHas(L, /Enquiry added/);
  await L.waitForSelector('#lv-lost'); await L.click('#lv-lost'); await L.waitForSelector('#ll-go');
  await L.click('[data-r="price"]'); await L.fill('#ll-note', 'budget 1.5 L'); await L.click('#ll-go'); await toastHas(L, /Marked lost/);
  const bl = [...T.leads.values()].find(x => x.name === 'Bansal');
  ok(bl.status === 'lost' && bl.lost_reason === 'price' && bl.lost_note === 'budget 1.5 L', 'Lost…: reason and note');
  await L.goto(B + '/sales.html?tab=leads'); await L.waitForSelector('#ld-views');
  await L.click('[data-lv="all"]');
  ok(/Kapoor/.test(await L.textContent('#ld-list')) && /Bansal/.test(await L.textContent('#ld-list')) && /Booked/.test(await L.textContent('#ld-list')), 'All: both, with their state');
  // someone else makes another quotation while this enquiry is open (3 Dec 2026, Ravi: "a quotation for a lead which I cant see"):
  // the change is kept and read once the window closes (it used to be dropped while a window was open)
  await L.goto(B + '/sales.html?lead=' + kl.id); await L.waitForSelector('#lv-x');
  const firstQ = T.sales_docs.get(kl.quote_doc).number;
  const ins = handle(OWNER, { op: 'insert', table: 'sales_docs', rows: [{ kind: 'quotation', party: kl.party, lead: kl.id, title: 'Kapoor', lines: [{ name: 'Wedding (Standard)', event: 'Wedding', qty: 1, rate: 200000, gst: 0 }] }] });
  const q2 = [...T.sales_docs.values()].find(x => x.lead === kl.id && x.number !== firstQ);
  ok(!ins.error && q2 && kl.quote_doc === q2.id, 'the owner makes a second quotation for the same enquiry (' + (q2 && q2.number) + ')');
  await L.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  ok(!(await L.textContent('.sheet')).includes(q2.number), 'while the enquiry window is open it does not jump');
  await L.click('#lv-x'); await L.waitForTimeout(1500);   // no reload: the page reads the change by itself once the window is closed
  await L.click('[data-lv="all"]'); await L.click('#ld-list [data-lead="' + kl.id + '"]'); await L.waitForSelector('#lv-x');
  ok((await L.textContent('.sheet')).includes('Quotation ' + q2.number) && (await L.textContent('.sheet')).includes(firstQ), 'the enquiry shows the new quotation, and the first one under "Also"');
  await L.click('#lv-x');
  // a quotation made from the Quotations page (no enquiry) for the same client: listed on the enquiry with Link (4 Dec 2026, Ravi)
  const ins3 = handle(OWNER, { op: 'insert', table: 'sales_docs', rows: [{ kind: 'quotation', party: kl.party, title: 'Kapoor', lines: [{ name: 'Wedding (Premium)', event: 'Wedding', qty: 1, rate: 300000, gst: 0 }] }] });
  const q3 = [...T.sales_docs.values()].find(x => !x.lead && x.party === kl.party && x.kind === 'quotation');
  ok(!ins3.error && q3, 'a quotation for Kapoor without the enquiry (' + (q3 && q3.number) + ')');
  await L.goto(B + '/sales.html?lead=' + kl.id); await L.waitForSelector('#lv-x');
  ok(await L.isVisible('#lv-stray') && (await L.textContent('#lv-stray')).includes(q3.number), 'the enquiry lists it under "Quotations for this client, not linked to this enquiry"');
  await L.click('#lv-stray [data-qlink="' + q3.id + '"]'); await toastHas(L, /Linked to this enquiry/);
  await L.waitForSelector('#lv-x');
  ok(q3.lead === kl.id && (await L.textContent('.sheet')).includes('Quotation ' + q3.number) && !(await L.$('#lv-stray')), 'Link: it belongs to the enquiry now and shows as its quotation');
  await L.click('#lv-x');
  await L.click('#ld-nums'); await L.waitForSelector('#ln-src');
  const nt = await L.textContent('.sheet');
  ok(/Referral/.test(nt) && /Instagram/.test(nt) && /50%/.test(nt) && /Price/.test(await L.textContent('#ln-lost')), 'Numbers: by source (Referral booked, Instagram lost), 50% of decided booked, lost reasons');
  await L.goto(B + '/sales.html'); await L.waitForSelector('#h-collect');
  ok(await L.$('#h-newlead'), 'Sales Home: "＋ Enquiry"');
  const ldp = await as(MGR, { width: 390, height: 844 }); await ldp.goto(B + '/sales.html?lead=' + kl.id); await ldp.waitForSelector('#lv-edit');
  ok(await ldp.evaluate(() => document.querySelector('.sheet').scrollWidth <= document.querySelector('.sheet').clientWidth + 1), 'phone: ?lead= opens the enquiry, and it fits the screen');
  await shot(ldp, 'sales-lead-phone.png');
  // a quotation for a brand-new party goes to Leads by itself (061, 10 Dec 2026, Ravi)
  T.auto061 = true;
  await L.goto(B + '/sales.html?tab=quotation'); await L.waitForSelector('#tab-bills [data-new="quotation"]');
  await L.click('#tab-bills [data-new="quotation"]'); await L.waitForSelector('#de-party');
  await L.fill('#de-party', 'Mr Tandon'); await L.dispatchEvent('#de-party', 'input'); await L.waitForSelector('#de-phone', { state: 'visible' }); await L.fill('#de-phone', '9822233333');
  await L.fill('#de-lines [data-i="0"] [data-k="name"]', 'Wedding (Standard)'); await L.dispatchEvent('#de-lines [data-i="0"] [data-k="name"]', 'change');
  await L.click('#de-save'); await toastHas(L, /added to Leads/);
  const tl = [...T.leads.values()].find(x => x.name === 'Mr Tandon');
  ok(tl && tl.status === 'quoted' && tl.phone === '9822233333' && tl.assigned_to === MGR && tl.next_follow === istDay(3), 'a quotation for a new party: "added to Leads" — quoted, the mobile, followed up by the maker in 3 days');
  await L.goto(B + '/sales.html?tab=leads'); await L.waitForSelector('#ld-views'); await L.click('[data-lv="open"]');
  ok((await L.textContent('#tab-leads')).includes('Mr Tandon'), 'it is in Leads → Open');
  T.auto061 = false;

  // ── overall discount on a quotation (052): ₹ / % / final amount, carried to the bill, printed ──
  await L.goto(B + '/sales.html?tab=quotation'); await L.waitForSelector('#tab-bills [data-new="quotation"]');
  await L.click('#tab-bills [data-new="quotation"]'); await L.waitForSelector('#de-party');
  await L.fill('#de-party', 'Mr Sharma');
  await L.fill('#de-lines [data-i="0"] [data-k="name"]', 'Wedding (Standard)'); await L.dispatchEvent('#de-lines [data-i="0"] [data-k="name"]', 'change');
  await L.waitForFunction(() => /1,80,000/.test(document.getElementById('de-tot').textContent));
  await L.fill('#de-xd', '5000');
  ok(/Overall discount/.test(await L.textContent('#de-tot')) && /₹1,75,000/.test(await L.textContent('#de-tot')), 'overall discount ₹5,000: total 1,75,000 as you type');
  await L.selectOption('#de-xdm', 'pct'); await L.fill('#de-xd', '10');
  ok(/₹1,62,000/.test(await L.textContent('#de-tot')) && /18,000(\.00)? off/.test(await L.textContent('#de-xdn')), '10 % off: 18,000 off, total 1,62,000');
  await L.selectOption('#de-xdm', 'total'); await L.fill('#de-xd', '200000');
  ok(/More than the total/.test(await L.textContent('#de-xdn')), 'a final amount above the total is flagged');
  await L.click('#de-save'); await toastHas(L, /Overall discount/);
  await L.fill('#de-xd', '1,70,000');
  ok(/₹1,70,000/.test(await L.textContent('#de-tot')) && /10,000(\.00)? off/.test(await L.textContent('#de-xdn')), 'final amount 1,70,000: 10,000 off');
  await L.click('#de-save'); await toastHas(L, /Made quotation/);
  const xq = [...T.sales_docs.values()].filter(x => x.kind === 'quotation').pop();
  ok(xq.total === 170000 && xq.extra_disc === 170000 && xq.extra_disc_mode === 'total' && xq.extra_disc_amt === 10000, 'saved: total 1,70,000, overall discount 10,000');
  await L.waitForSelector('.preview .mdoc');
  ok(/Overall discount/.test(await L.textContent('.preview')) && /One Lakh Seventy Thousand Rupees Only/.test(await L.textContent('.preview')), 'the quotation shows the overall discount');
  await L.click('#dv-bill'); await L.waitForSelector('#de-save');
  ok(await L.inputValue('#de-xd') === '170000' && await L.inputValue('#de-xdm') === 'total', 'Make bill carries the overall discount');
  await L.click('#de-save'); await toastHas(L, /Made bill/);
  ok([...T.sales_docs.values()].filter(x => x.kind === 'invoice').pop().total === 170000, 'the bill is 1,70,000 too');

  // ── clubbed bookings (054): Engagement/Sangeet/Reception gets its % with a Wedding on the bill; one trailer ──
  await L.goto(B + '/sales.html?tab=quotation'); await L.waitForSelector('#tab-bills [data-new="quotation"]');
  await L.click('#tab-bills [data-new="quotation"]'); await L.waitForSelector('#de-party');
  await L.fill('#de-party', 'Mr Sharma');
  await L.fill('#de-lines [data-i="0"] [data-k="name"]', 'Engagement/Sangeet/Reception (Standard)'); await L.dispatchEvent('#de-lines [data-i="0"] [data-k="name"]', 'change');
  await L.waitForFunction(() => /55,000/.test(document.getElementById('de-tot').textContent));
  ok(await L.inputValue('#de-lines [data-i="0"] [data-k="disc"]') === '', 'Sangeet alone: no clubbing discount');
  await L.click('#de-add'); await L.fill('#de-lines [data-i="1"] [data-k="name"]', 'Wedding (Standard)'); await L.dispatchEvent('#de-lines [data-i="1"] [data-k="name"]', 'change');
  await L.waitForFunction(() => /2,07,500/.test(document.getElementById('de-tot').textContent));
  ok(await L.inputValue('#de-lines [data-i="0"] [data-k="disc"]') === '50' && /clubbed with Wedding/.test(await L.textContent('#de-lines [data-i="0"]')), 'with a Wedding line the Sangeet gets 50% by itself (55,000 → 27,500; total 2,07,500)');
  await L.click('#de-lines [data-rm="1"]');
  await L.waitForFunction(() => /55,000/.test(document.getElementById('de-tot').textContent) && !/2,07,500/.test(document.getElementById('de-tot').textContent));
  ok(await L.inputValue('#de-lines [data-i="0"] [data-k="disc"]') === '', 'Wedding removed: the clubbing discount comes off');
  await L.click('#de-add'); await L.fill('#de-lines [data-i="1"] [data-k="name"]', 'Wedding (Standard)'); await L.dispatchEvent('#de-lines [data-i="1"] [data-k="name"]', 'change');
  await L.waitForFunction(() => /2,07,500/.test(document.getElementById('de-tot').textContent));
  await L.fill('#de-lines [data-i="0"] [data-k="disc"]', '40'); await L.fill('#de-lines [data-i="0"] [data-k="deliverables"]', '1 Trailer video, 50 Edited photographs');
  await L.fill('#de-lines [data-i="1"] [data-k="deliverables"]', '1 Trailer video, 100 Edited photographs');
  await L.click('#de-save'); await toastHas(L, /Made quotation/);
  const cq = [...T.sales_docs.values()].filter(x => x.kind === 'quotation').pop();
  ok(cq.lines[0].disc === 40 && !cq.lines[0].club && cq.total === 213000, 'a % typed by hand stays (40% → total 2,13,000)');
  await L.waitForSelector('.preview .dlv');
  const dlv = await L.$$eval('.preview .dlv li', x => x.map(li => li.textContent));
  ok(dlv.includes('1 Trailer video') && dlv.some(t => /150 Edited photographs/.test(t)), 'one trailer for the booking, photos added up (' + dlv.join(' | ') + ')');

  { // 090 (2 Jan 2027, Ravi: "I made a sales invoice but no client was added and linked"): a bill with no client puts itself on the board
    const inv0 = [...T.sales_docs.values()].filter(x => x.kind === 'invoice').pop();
    const pid = uid(); T.parties.set(pid, Object.assign({}, T.parties.get(inv0.party), { id: pid, name: 'Mr Kohli', phone: '9811122233', wedding_key: null }));
    const did = uid(); T.sales_docs.set(did, Object.assign(JSON.parse(JSON.stringify(inv0)), { id: did, number: 'MF/SL/26-27/999', party: pid, wedding_key: null, title: null, booked_at: null, token: uid(), paid: 0,
      lines: [{ name: 'Wedding (Standard)', qty: 1, rate: 150000, gst: 0 }, { name: 'Album 30 sheets', qty: 1, rate: 20000, gst: 0 }] }));
    await L.goto(B + '/sales.html?doc=' + did); await L.waitForSelector('#dv-board');
    await L.click('#dv-board'); await L.waitForSelector('#bk-lines');
    ok(await L.inputValue('#bk-client') === 'Kohli' && await L.inputValue('.bk-ln[data-i="0"] [data-bf="event"]') === 'Wedding' && await L.inputValue('.bk-ln[data-i="1"] [data-bf="event"]') === '',
      'bill → Put on the board: client "Kohli", the Wedding line offered as a function, the album left as an item');
    await L.click('#bk-go'); await L.waitForFunction(() => !document.getElementById('bk-err').hidden);
    ok(/at least one function a name and a date/.test(await L.textContent('#bk-err')) && !T.sales_docs.get(did).wedding_key, 'no date on any function: refused, the reason shown in the window');
    await L.fill('.bk-ln[data-i="0"] [data-bf="date"]', istDay(30)); await L.click('#bk-go'); await L.waitForSelector('#bk-done');
    const kd = T.sales_docs.get(did), kev = [...T.docs.values()].filter(x => x.collection === 'events' && x.data.wedding === 'Kohli');
    ok(kev.length === 1 && kev[0].data.date === istDay(30) && kd.wedding_key === 'w:kohli' && T.parties.get(pid).wedding_key === 'w:kohli' && kd.lines[0].ev === kev[0].id && !kd.lines[1].event && kd.total === inv0.total,
      'Kohli Wedding is on the board, the bill and the party are linked to the client, the album stays an item, the total is unchanged');
    ok(/On the board ✓/.test(await L.textContent('.sheet')) && !(await L.$('#bk-adv')), '"On the board ✓" (no "Record the advance" for a bill)');
    await L.click('#bk-close'); await L.waitForSelector('.sheet h4');
    ok(!(await L.$('#dv-nolink')) && /✓ Kohli Wedding/.test(await L.textContent('.sheet')), 'the bill no longer says "not linked" and shows what is on the board');
  }

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); server.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
