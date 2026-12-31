// Shooter billing in the app (23 Dec 2026, Ravi; 069): bill corrections on the board (made full, +1 short, switch, didn't do it,
// added shoots), the bill on each crew page, and the admin's Bill requests window.
// Run: node tests/bill.test.js <backup.json>
const path = require('path'), fs = require('fs');
process.chdir(path.resolve(__dirname, '..'));
const http = require('http'); const { chromium } = require('playwright');
const ROOT = path.resolve('public'); const OWNER = 'o@x.com';
const docs = new Map(); const sleep = ms => new Promise(r => setTimeout(r, ms));
const bk = JSON.parse(fs.readFileSync(process.argv[2]));
bk.events.forEach(e => docs.set('events/' + e.id, { collection: 'events', id: e.id, data: e }));
bk.shooters.forEach(e => docs.set('shooters/' + e.id, { collection: 'shooters', id: e.id, data: e }));
(bk.assistants || []).forEach(e => docs.set('assistants/' + e.id, { collection: 'assistants', id: e.id, data: e }));
(bk.equipment || []).forEach(e => docs.set('gear/' + e.id, { collection: 'gear', id: e.id, data: e }));
const members = new Map([[OWNER, { email: OWNER, role: 'owner' }]]), crewFeed = new Map(), billReqs = new Map(), crewBills = new Map(), payBills = new Map(), rpcs = [], purchases = new Map(), payOuts = new Map(), bankAccts = new Map([['acc1', { id: 'acc1', name: 'HDFC Current', active: true }]]);
const RATE_KEYS = ['rateShort', 'rateFull', 'rateShortKit', 'rateFullKit'];
const money = who => { const m = members.get(who); return !!m && (m.role === 'owner' || m.role === 'coadmin'); };
async function handle(d, who = OWNER) {
  if (d.op === 'session') return { id: who === OWNER ? 'u1' : 'u2', email: who, user_metadata: {} };
  await sleep(20);
  if (d.op === 'rpc') {
    rpcs.push(d);
    if (d.fn === 'bill_request_add') { const m = members.get(who), id = 'n' + (billReqs.size + 1);
      if (!m || !m.person_key || money(who)) return { data: { error: 'Only a team member signed in with his own Gmail can send bill requests.' }, error: null };
      const a = d.args.p; billReqs.set(id, Object.assign({ id, created_at: new Date().toISOString(), person_key: m.person_key, status: a.kind === 'accept' ? 'approved' : 'pending' }, a)); return { data: { ok: true, id }, error: null }; }
    if (d.fn === 'bill_request_withdraw') { const r = billReqs.get(d.args.p_id); r.status = 'withdrawn'; return { data: { ok: true }, error: null }; }
    if (d.fn === 'bill_day_shoots') { const day = [...docs.values()].filter(x => x.collection === 'events' && x.data.date === d.args.p_date && x.data.status !== 'cancelled');
      return { data: day.map(x => ({ id: x.id, name: x.data.name, slot: x.data.slot, type: x.data.eventType || 'short', team: [] })), error: null }; }
    if (d.fn === 'bill_request_decide') { const r = billReqs.get(d.args.p_id); if (!r || r.status !== 'pending') return { data: { error: 'Already decided.' }, error: null };
      if (!d.args.p_approve && !String(d.args.p_why || '').trim()) return { data: { error: 'Write why it is declined.' }, error: null };
      Object.assign(r, { status: d.args.p_approve ? 'approved' : 'declined', why: d.args.p_why, applied: d.args.p_applied, decided_at: new Date().toISOString() }); return { data: { ok: true }, error: null }; }
    if (d.fn === 'bill_request_reopen') { if (!money(who)) return { data: { error: 'Only the admin can change a decided request.' }, error: null }; const r = billReqs.get(d.args.p_id);   // 076
      if (!r || !['approved', 'declined'].includes(r.status)) return { data: { error: 'Only an approved or declined request can be reopened.' }, error: null };
      r.history = (r.history || []).concat([{ status: r.status, why: r.why, applied: r.applied, decided_at: r.decided_at, reopen_why: d.args.p_why }]); const was = r.status;
      Object.assign(r, { status: 'pending', why: null, applied: null, decided_at: null }); return { data: { ok: true, was }, error: null }; }
    // 073: bills till date (same rules as the SQL)
    if (d.fn === 'pay_bill_make') { const m = members.get(who) || {}, k = money(who) ? d.args.p_key : m.person_key;
      if (!k) return { data: { error: 'Only a team member signed in with his own Gmail can make a bill.' }, error: null };
      if (d.args.p_upto > new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)) return { data: { error: 'A bill can only go up to today.' }, error: null };
      if ([...payBills.values()].some(b => b.person_key === k && b.status === 'pending')) return { data: { error: 'A bill is already waiting for Muto\'s. Wait for it, or withdraw it first.' }, error: null };
      const w = [...billReqs.values()].filter(r => r.person_key === k && r.status === 'pending' && r.kind !== 'accept').length;
      if (!money(who) && w) return { data: { error: w + ' correction request' + (w === 1 ? ' is' : 's are') + ' still waiting. Make the bill after Muto\'s answers, or withdraw them.' }, error: null };
      if (/^vendor:/.test(k) && !money(who)) return { data: { error: 'You can only make your own bill.' }, error: null };
      const id = 'pb' + (payBills.size + 1); payBills.set(id, { id, person_key: k, name: d.args.p_name, upto: d.args.p_upto, asked_total: d.args.p_total, note: d.args.p_note, rent_from: d.args.p_rent_from || null, one_part: /^vendor:/.test(k), status: 'pending', lines: [], paid: {}, paid_txns: {}, made_by: who, made_at: new Date().toISOString() }); return { data: { ok: true, id }, error: null }; }
    if (d.fn === 'pay_bill_withdraw') { const b = payBills.get(d.args.p_id); if (!b || b.status !== 'pending') return { data: { error: 'Muto\'s already answered this bill.' }, error: null }; b.status = 'withdrawn'; return { data: { ok: true }, error: null }; }
    if (d.fn === 'pay_bill_decide') { if (!money(who)) return { data: { error: 'Only the admin approves bills.' }, error: null }; const b = payBills.get(d.args.p_id); if (!b || b.status !== 'pending') return { data: { error: 'Already decided.' }, error: null };
      if (!d.args.p_approve) { if (!String(d.args.p_why || '').trim()) return { data: { error: 'Write why it is declined.' }, error: null }; Object.assign(b, { status: 'declined', why: d.args.p_why, decided_at: new Date().toISOString() }); return { data: { ok: true }, error: null }; }
      if (!Array.isArray(d.args.p_lines) || !d.args.p_lines.length) return { data: { error: 'Nothing to bill up to this date.' }, error: null };
      const no = [...payBills.values()].filter(x => x.person_key === b.person_key && x.no).length + 1;
      const rent = d.args.p_rent || null, doc = rent && rent.total > 0 ? 'pur' + (purchases.size + 1) : null; if (doc) purchases.set(doc, { id: doc, vendor: rent.vendor, total: rent.total, lines: rent.lines, status: 'open' });   // 086
      Object.assign(b, { status: 'approved', no, lines: d.args.p_lines, total: d.args.p_total, rent_total: rent ? rent.total : 0, purchase_doc: doc, decided_at: new Date().toISOString() }); return { data: { ok: true, no, purchase: doc }, error: null }; }
    if (d.fn === 'pay_bill_cancel') { if (!money(who)) return { data: { error: 'Only the admin can cancel a bill.' }, error: null }; const b = payBills.get(d.args.p_id);   // 077
      if (!String(d.args.p_why || '').trim()) return { data: { error: 'Write why the bill is cancelled.' }, error: null };
      if (!b || b.status !== 'approved') return { data: { error: 'Only an approved bill can be cancelled.' }, error: null };
      if (Object.keys(b.paid || {}).length) return { data: { error: 'Part of this bill is marked paid, so it stays.' }, error: null };
      Object.assign(b, { status: 'cancelled', cancel_why: d.args.p_why, cancelled_at: new Date().toISOString() }); return { data: { ok: true, no: b.no }, error: null }; }
    if (d.fn === 'pay_bill_paid') { if (!money(who)) return { data: { error: 'Only the admin marks bills paid.' }, error: null }; const b = payBills.get(d.args.p_id);
      if (b.one_part && d.args.p_part !== 'i1') return { data: { error: 'A vendor bill is paid in full at once.' }, error: null };
      const share = b.one_part ? b.rent_total : d.args.p_part === 'i1' ? Math.round(b.rent_total * 0.5) : d.args.p_part === 'i2' ? Math.round(b.rent_total * 0.25) : b.rent_total - Math.round(b.rent_total * 0.5) - Math.round(b.rent_total * 0.25);
      if (d.args.p_paid && b.purchase_doc && share > 0) { if (!d.args.p_account) return { data: { error: 'Pick the account the rent was paid from (Sales desk).' }, error: null }; const tx = 'out' + (payOuts.size + 1); payOuts.set(tx, { id: tx, amount: share, account: d.args.p_account, doc: b.purchase_doc, status: 'ok' }); b.paid_txns = Object.assign({}, b.paid_txns, { [d.args.p_part]: tx }); }
      if (!d.args.p_paid && (b.paid_txns || {})[d.args.p_part]) { payOuts.get(b.paid_txns[d.args.p_part]).status = 'cancelled'; b.paid_txns = Object.assign({}, b.paid_txns); delete b.paid_txns[d.args.p_part]; }
      if (d.args.p_paid) b.paid = Object.assign({}, b.paid, { [d.args.p_part]: { on: new Date().toISOString().slice(0, 10) } }); else { b.paid = Object.assign({}, b.paid); delete b.paid[d.args.p_part]; } return { data: { ok: true }, error: null }; }
    return { data: null, error: null };
  }
  const t = d.table === 'docs' ? docs : d.table === 'members' ? members : d.table === 'crew_feed' ? crewFeed : d.table === 'bill_requests' ? billReqs : d.table === 'crew_bills' ? crewBills : d.table === 'pay_bills' ? payBills : d.table === 'bank_accounts' ? bankAccts : new Map();
  // the 070 rules: rates + payouts only for admin / co-admin; rates never stay on a person record; bills only admin / co-admin / himself
  if (d.table === 'docs' && !money(who)) {
    if (d.op === 'select') d.filters.push(['nin', 'collection', ['rates', 'seasons']]);
    if ((d.op === 'upsert' || d.op === 'insert') && d.rows.some(r => r.collection === 'rates' || r.collection === 'seasons')) return { data: null, error: { message: 'new row violates row-level security policy', code: '42501' } };
  }
  if (d.table === 'docs' && (d.op === 'upsert' || d.op === 'insert')) d.rows = d.rows.map(r => (r.collection === 'shooters' || r.collection === 'assistants') ? Object.assign({}, r, { data: Object.fromEntries(Object.entries(r.data).filter(([k]) => !RATE_KEYS.includes(k))) }) : r);
  if (d.table === 'pay_bills') { const m = members.get(who) || {}; if (d.op === 'select' && !money(who)) d.filters.push(['eq', 'person_key', m.person_key || '__none']); if (d.op !== 'select') return { data: null, error: { message: 'permission denied', code: '42501' } }; }
  if (d.table === 'crew_bills') { const m = members.get(who) || {}; if (d.op === 'select' && !money(who)) d.filters.push(['eq', 'person_key', m.person_key || '__none']); if (d.op !== 'select' && !money(who)) return { data: null, error: { message: 'row-level security', code: '42501' } }; }
  const match = r => d.filters.every(([op, c, v]) => op === 'eq' ? r[c] === v : op === 'neq' ? r[c] !== v : op === 'nin' ? !v.includes(r[c]) : op === 'gte' ? String(r[c]) >= v : Array.isArray(v) ? v.includes(r[c]) : true);
  if (d.op === 'select') { let rows = [...t.values()].filter(match); if (d.range) rows = rows.slice(d.range[0], d.range[1] + 1); return { data: d.single ? rows[0] || null : rows, error: null, count: rows.length }; }
  if (d.op === 'upsert') { d.rows.forEach(r => { const k = d.table === 'docs' ? r.collection + '/' + r.id : (r.email || r.person_key || r.id); t.set(k, r); }); return { data: null, error: null }; }
  if (d.op === 'delete') { [...t.entries()].forEach(([k, r]) => { if (match(r)) t.delete(k); }); return { data: null, error: null }; }
  if (d.op === 'update') { [...t.values()].forEach(r => { if (match(r)) Object.assign(r, d.rows[0]); }); return { data: null, error: null }; }
  return { data: null, error: null };
}
const server = http.createServer((q, s) => { let p = q.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { s.writeHead(404); s.end(); return; }
  s.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html' }); s.end(fs.readFileSync(f)); });
(async () => {
  await new Promise(r => server.listen(8797, r));
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.exposeBinding('__mockCall', (src, d) => handle(d));
  await ctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
  await ctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  await p.goto('http://localhost:8797/board.html#board');
  await p.waitForFunction(() => window.__boardApi && window.__boardApi.billApply, null, { timeout: 20000 });

  // two shooters with rates, three past shoots (November = season S1-2026)
  const ids = await p.evaluate(() => {
    const A = window.__boardApi, st = A.state();
    const people = st.shooters.filter(s => !/team/i.test(s.role || '') && !s.left);
    const a = people[0], b = people.find(x => A.normalizeName(x.name) !== A.normalizeName(a.name));
    a.rateShort = 2000; a.rateFull = 3500; b.rateShort = 1500; delete b.rateFull; a.email = 'a@x.com';
    const mk = (id, name, date, slot, type, who) => { const ev = A.cleanEvent({ id, name, date, slot, eventType: type, assignments: who.map(p => ({ memberId: p.id, gearIds: [] })), assistantIds: [] }); st.events.push(ev); return ev.id; };
    const e1 = mk('bt-e1', 'Bill Haldi', '2026-11-20', 'Morning', 'short', [a]);
    const e2 = mk('bt-e2', 'Bill Wedding', '2026-11-21', 'Evening', 'full', [a]);
    const e3 = mk('bt-e3', 'Bill Sangeet', '2026-11-22', 'Evening', 'short', [b]);
    A.save({ quiet: true });
    return { a: a.id, b: b.id, ka: A.normalizeName(a.name), kb: A.normalizeName(b.name), na: a.name, nb: b.name, e1, e2, e3 };
  });
  const feed = k => p.evaluate(k => window.__boardApi.billFeedFor([k]), k);
  const season = (f, id) => { const [a, b] = id === 'S1-2026' ? ['2026-11-01', '2026-12-31'] : ['0000', '9999'], rows = (f.unbilled || []).filter(r => r.date >= a && r.date <= b); return { rows, total: rows.reduce((n, r) => n + r.amt, 0) }; };
  let f = await feed(ids.ka), S = season(f, 'S1-2026');
  ok(S.rows.length === 2 && S.total === 5500, 'the bill lists his November shoots: short ₹2,000 + full ₹3,500 = ₹' + S.total);
  ok(f.roles.length >= 1 && f.roles[0].short === 2000 && f.roles[0].full === 3500, 'his roles carry their rates');
  ok(f.crew.some(([k]) => k === ids.kb) && !f.crew.some(([k]) => k === ids.ka), 'the switch list has the others, not himself');
  const apply = (r, dry) => p.evaluate(([r, dry]) => { const x = window.__boardApi.billApply(r, dry); return x; }, [r, dry]);
  // dry run (what the admin sees) changes nothing
  let r = await apply({ kind: 'full', person_key: ids.ka, event_id: ids.e1 }, true);
  ok(r.delta === 1500 && !r.err, 'Make it full: +₹1,500 for him (₹2,000 → ₹3,500)');
  f = await feed(ids.ka); ok(season(f, 'S1-2026').total === 5500, 'working out the change does not change the board');
  r = await apply({ kind: 'full', person_key: ids.ka, event_id: ids.e1 }, false);
  f = await feed(ids.ka); S = season(f, 'S1-2026');
  ok(S.total === 7000 && S.rows.find(x => x.id === ids.e1).made === 1, 'approved: Bill Haldi is billed full for him, marked "made full"');
  ok(await p.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).eventType, ids.e1) === 'short', 'the shoot itself stays a short event for everyone else');
  r = await apply({ kind: 'full', person_key: ids.ka, event_id: ids.e2 }, true);
  ok(!!r.err, 'a full event cannot be made full (' + r.err + ')');
  r = await apply({ kind: 'extra', person_key: ids.ka, event_id: ids.e3 }, true);
  ok(!!r.err, 'a shoot he is not on is refused');
  r = await apply({ kind: 'extra', person_key: ids.ka, event_id: ids.e2 }, false);
  ok(r.delta === 2000, 'Add a short on the full wedding: +₹2,000 (his short rate)');
  r = await apply({ kind: 'extra', person_key: ids.ka, event_id: ids.e1 }, false);
  f = await feed(ids.ka); S = season(f, 'S1-2026');
  ok(S.total === 11000 && S.rows.find(x => x.id === ids.e2).extra === 1, 'an event made full can get an extra short too: total ₹' + S.total);
  // the season billing table follows
  const bt = await p.evaluate(() => { const A = window.__boardApi; return null; });
  // switch: Bill Haldi was really done by B
  r = await apply({ kind: 'switch', person_key: ids.ka, event_id: ids.e1, other_key: ids.kb, other_name: ids.nb }, false);
  ok(!r.err && r.delta === -5500, 'Switched: ₹5,500 comes off his bill (full + extra short)');
  f = await feed(ids.ka); ok(!season(f, 'S1-2026').rows.some(x => x.id === ids.e1), 'Bill Haldi left his bill');
  let fb = await feed(ids.kb), SB = season(fb, 'S1-2026');
  ok(SB.rows.some(x => x.id === ids.e1 && x.full === 1), ids.nb + ' is on it now and keeps it billed full');
  // didn't do it
  r = await apply({ kind: 'not_done', person_key: ids.kb, event_id: ids.e3 }, false);
  ok(!r.err && r.delta === -1500, 'I didn\'t do this: −₹1,500 and he is off Bill Sangeet');
  ok(await p.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).assignments.length, ids.e3) === 0, 'nobody left on it (the admin is warned)');
  // add a shoot not on the board
  r = await apply({ kind: 'add', id: 'req-9', person_key: ids.ka, ev_name: 'Verma Mehndi', ev_date: '2026-11-25', ev_slot: 'Evening', ev_type: 'full', rec_id: ids.a, note: 'called me that morning' }, false);
  const nev = await p.evaluate(() => window.__boardApi.state().events.find(e => e.fromBill === 'req-9'));
  ok(!!nev && nev.eventType === 'full' && nev.assignments.some(x => x.memberId === ids.a) && nev.date === '2026-11-25', 'Add a shoot (not on the board): a new past shoot with him, marked from the bill');
  // add himself on an existing shoot, instead of someone
  r = await apply({ kind: 'add', person_key: ids.ka, event_id: ids.e1, ev_type: 'short', rec_id: ids.a, other_key: ids.kb, other_name: ids.nb }, false);
  ok(!r.err && r.other === ids.nb, 'Add a shoot instead of ' + ids.nb + ': he replaces him on Bill Haldi');
  fb = await feed(ids.kb); ok(!season(fb, 'S1-2026').rows.some(x => x.id === ids.e1), 'and it leaves ' + ids.nb + '\'s bill');

  // own kit: a second set of rates for shooters who also bring their own kit
  await p.evaluate(id => { const x = window.__boardApi.state().shooters.find(s => s.id === id); x.rateShortKit = 3000; x.rateFullKit = 5000; }, ids.a);
  r = await apply({ kind: 'kit', person_key: ids.ka, event_id: ids.e1 }, false);
  ok(!r.err && r.delta === 1000, 'I brought my own kit: Bill Haldi short ₹2,000 → own-kit short ₹3,000 (+₹1,000)');
  f = await feed(ids.ka); let kr = season(f, 'S1-2026').rows.find(x => x.id === ids.e1);
  ok(kr && kr.kit === 1 && kr.amt === 3000 && /own kit/.test(kr.role), 'his bill row says own kit at ₹3,000');
  ok(f.roles[0].kitShort === 3000 && f.roles[0].kitFull === 5000 && f.roles[0].shooter === 1, 'his roles carry the own-kit rates');
  r = await apply({ kind: 'kit', person_key: ids.ka, event_id: ids.e1 }, true);
  ok(!!r.err, 'marking it twice is refused');
  r = await apply({ kind: 'add', id: 'req-k', person_key: ids.ka, ev_name: 'Kit Test Ring', ev_date: '2026-11-27', ev_slot: 'Morning', ev_type: 'full', rec_id: ids.a, kit: true }, false);
  ok(!r.err && r.delta === 5000, 'Add a shoot with own kit: full at the own-kit rate ₹5,000');
  const kev = await p.evaluate(() => window.__boardApi.state().events.find(e => e.fromBill === 'req-k'));
  ok(kev && kev.assignments[0].ownKit === true, 'the new shoot marks him own kit');
  r = await apply({ kind: 'nokit', person_key: ids.ka, event_id: kev.id }, false);
  ok(r.delta === -1500, 'Bill review "Without own kit": back to his operator full rate (₹3,500)');
  r = await apply({ kind: 'kit', person_key: ids.kb, event_id: ids.e1 }, true);
  ok(!!r.err, 'someone not on the shoot cannot mark own kit');
  await p.setViewportSize({ width: 1280, height: 420 });
  await p.addStyleTag({ content: '#sb-active-modal .sb-modal { max-height: 300px !important; }' });
  await p.evaluate(() => document.getElementById('sb-billing').click()); await p.waitForSelector('#bl-req'); await p.waitForTimeout(300);
  const bl = await p.locator('.sb-modal table').first().innerText();
  ok(/own kit/.test(bl) && await p.locator('input.rate[data-f="rateShortKit"][data-id="' + ids.a + '"]').count() === 1, 'Billing & payouts: his own-kit shoots on their own row with own-kit rates');
  // editing a rate keeps the window where it was (Ravi: "always take page to the top")
  const scroller = await p.evaluate(() => { const ov = document.getElementById('sb-active-modal'); const els = [ov, ...ov.querySelectorAll('*')]; const i = els.findIndex(el => el.matches('.sb-edit-form') && el.scrollHeight > el.clientHeight + 20); if (i < 0) return -1; els[i].scrollTop = 120; return i; });
  if (scroller >= 0) {
    const before = await p.evaluate(i => { const ov = document.getElementById('sb-active-modal'); return [ov, ...ov.querySelectorAll('*')][i].scrollTop; }, scroller);
    const box = p.locator('input.rate[data-f="rateShortKit"][data-id="' + ids.a + '"]');
    await box.fill('3100'); await box.press('Tab');
    await p.waitForTimeout(300);
    const after = await p.evaluate(i => { const ov = document.getElementById('sb-active-modal'); return [ov, ...ov.querySelectorAll('*')][i].scrollTop; }, scroller);
    ok(before > 0 && Math.abs(after - before) < 2, 'Billing & payouts: changing a rate keeps the scroll (' + before + ' → ' + after + ')');
    ok(await p.evaluate(() => document.activeElement && document.activeElement.matches('input.rate')), 'and the cursor stays in the next rate box');
    await p.evaluate(id => { const x = window.__boardApi.state().shooters.find(s => s.id === id); x.rateShortKit = 3000; }, ids.a);
  } else ok(true, 'Billing window fits without scrolling here');
  await p.setViewportSize({ width: 1280, height: 900 });
  await p.evaluate(() => { const x = document.querySelector('.sb-modal-overlay'); if (x) x.remove(); document.querySelectorAll('style').forEach(st => { if (/max-height: 300px/.test(st.textContent)) st.remove(); }); });

  // the crew page carries what is not billed yet
  await p.evaluate(() => { window.__boardApi.save({ quiet: true }); window.MUTOS_APP.changed && window.MUTOS_APP.changed(); });
  for (let i = 0; i < 40 && !(crewBills.get(ids.ka) && crewBills.get(ids.ka).data.unbilled); i++) await sleep(250);
  const cb = crewBills.get(ids.ka);
  ok(!!(cb && cb.data.unbilled && cb.data.unbilled.length), 'his not-billed-yet list is ready for his page (' + (cb ? cb.data.unbilled.length + ' lines ₹' + cb.data.total : 'none') + ')');

  // the admin's window: approve one, decline one
  const now = new Date().toISOString();
  billReqs.set('q1', { id: 'q1', created_at: now, person_key: ids.ka, name: ids.na, kind: 'not_done', season: 'S1-2026', event_id: ids.e2, status: 'pending' });
  billReqs.set('q2', { id: 'q2', created_at: now, person_key: ids.ka, name: ids.na, kind: 'full', season: 'S1-2026', event_id: ids.e1, status: 'pending', note: 'went on till 6' });
  await p.evaluate(() => window.__boardApi.openBillRequests('pending'));
  await p.waitForSelector('#br-list .br-row');
  ok(await p.locator('#br-list .br-row').count() === 2, 'Bill requests lists the 2 waiting');
  const amt1 = await p.locator('.br-row[data-br="q1"] .br-amt').innerText();
  ok(/−₹5,500/.test(amt1), 'each shows what changes on his bill (' + amt1.replace(/\n/g, ' ') + ')');
  await p.click('[data-brd="q2"]'); await p.click('[data-brsend="q2"]');
  ok(billReqs.get('q2').status === 'pending', 'declining needs a reason');
  await p.fill('[data-brno="q2"] input', 'It ended by 3 pm'); await p.click('[data-brsend="q2"]');
  await p.waitForFunction(() => document.querySelectorAll('#br-list .br-row').length === 1);
  ok(billReqs.get('q2').status === 'declined' && billReqs.get('q2').why === 'It ended by 3 pm', 'declined with the reason');
  await p.click('[data-bra="q1"]');
  await p.waitForFunction(() => /No requests waiting/.test(document.getElementById('br-list').textContent));
  ok(billReqs.get('q1').status === 'approved' && /Removed/.test(billReqs.get('q1').applied || ''), 'approved: "' + billReqs.get('q1').applied + '"');
  ok(!(await p.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).assignments.length, ids.e2)), 'and the board changed: he is off Bill Wedding');
  await p.click('[data-brv="approved"]'); await p.waitForSelector('.br-st.approved');
  ok(true, 'the Approved list shows it');
  // change a decided request (076): Reopen undoes what it did on the bill and puts it back to Waiting
  const onE = id => p.evaluate(([id, k]) => { const st = window.__boardApi.state(), e = st.events.find(x => x.id === id); return e.assignments.filter(a => { const s2 = st.shooters.find(y => y.id === a.memberId); return s2 && s2.name.toLowerCase().includes(k.toLowerCase()); }).length; }, [id, ids.na]);
  await p.click('[data-brre="q1"]'); await p.waitForSelector('[data-brref="q1"]:not([hidden])');
  ok(/goes back on/.test(await p.locator('[data-brref="q1"]').innerText()), 'Reopen says what it undoes: "' + (await p.locator('[data-brref="q1"] .sb-manage-sub').innerText()) + '"');
  await p.fill('[data-brref="q1"] input', 'He did come'); await p.click('[data-brrego="q1"]');
  await p.waitForFunction(() => !document.querySelector('[data-brre="q1"]'));   // it leaves the Approved list; the window stays where it was
  await p.click('[data-brv="pending"]'); await p.waitForSelector('[data-bra="q1"]');
  ok(billReqs.get('q1').status === 'pending' && billReqs.get('q1').history[0].reopen_why === 'He did come' && await onE(ids.e2) === 1, 'reopened: back to Waiting, he is back on Bill Wedding, the old decision kept');
  await p.click('[data-brv="declined"]'); await p.waitForSelector('[data-brre="q2"]'); await p.click('[data-brre="q2"]'); await p.click('[data-brrego="q2"]');
  await p.waitForFunction(() => !document.querySelector('[data-brre="q2"]')); await p.click('[data-brv="pending"]'); await p.waitForSelector('[data-bra="q2"]');
  ok(billReqs.get('q2').status === 'pending', 'a declined request reopens too');
  ok(await p.locator('[data-brset="q2"]').count() === 1 && await p.locator('[data-brset="q1"]').count() === 0, 'approving a shoot request has an optional "Pay ₹" box (not for "didn\'t do it")');
  await p.fill('[data-brset="q2"]', '9000'); await p.click('[data-bra="q2"]'); await p.waitForFunction(() => !document.querySelector('[data-bra="q2"]'));
  { const set = await p.evaluate(id => Object.values(window.__boardApi.state().events.find(e => e.id === id).billAdj || {}).map(a => a.amt), ids.e1);
    ok(billReqs.get('q2').status === 'approved' && /paid ₹9,000 \(set by hand\)/.test(billReqs.get('q2').applied) && set.includes(9000), 'approved with a manual amount: ₹9,000 for that shoot (' + billReqs.get('q2').applied + ')'); }
  await p.click('[data-brv="approved"]'); await p.waitForSelector('[data-brre="q2"]'); await p.click('[data-brre="q2"]');
  ok(/short for/.test(await p.locator('[data-brref="q2"]').innerText()), 'reopening an approved "make it full" undoes it');
  await p.click('[data-brrego="q2"]'); await p.waitForFunction(() => !document.querySelector('[data-brre="q2"]')); await p.click('[data-brv="pending"]'); await p.waitForSelector('[data-brd="q2"]');
  { const adj = await p.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).billAdj || null, ids.e1);
    ok(!adj || !Object.values(adj).some(a => a.full || a.amt != null), 'the manual amount and the full are gone again'); }
  await p.click('[data-brd="q2"]'); await p.fill('[data-brno="q2"] input', 'It ended by 3 pm'); await p.click('[data-brsend="q2"]');
  await p.click('[data-bra="q1"]'); await p.waitForFunction(() => /No requests waiting/.test(document.getElementById('br-list').textContent));
  ok(billReqs.get('q1').status === 'approved' && billReqs.get('q2').status === 'declined' && await onE(ids.e2) === 0, 'decided again: approved, declined, and he is off Bill Wedding');
  await p.screenshot({ path: path.join(process.env.SHOTS || '/var/tmp/shots', 'bill-requests.png') });
  await p.click('#br-close');
  // billing table: open Billing and the Bill requests button
  await p.evaluate(() => document.getElementById('sb-billing').click()); await p.waitForSelector('#bl-req');
  ok(true, 'Billing & payouts has a Bill requests button');
  // Bill review: the admin corrects a verbal switch straight from the person's bill
  await p.evaluate(k => window.__boardApi.openShooterBill(k), ids.ka);
  await p.waitForSelector('.pb-type');
  const before = await feed(ids.ka);
  await p.screenshot({ path: path.join(process.env.SHOTS || '/var/tmp/shots', 'bill-person.png') });
  ok(await p.locator('.pb-t.on[data-ev="' + ids.e1 + '"][data-full="0"]').count() === 1, 'his bill: each shoot has a Short / Full switch (Bill Haldi on Short)');
  await p.click('.pb-t[data-ev="' + ids.e1 + '"][data-full="1"]');
  await p.waitForSelector('.pb-t.on[data-ev="' + ids.e1 + '"][data-full="1"]');
  const after = await feed(ids.ka);
  ok(season(after, 'S1-2026').total - season(before, 'S1-2026').total === 2000, 'Full: +₹2,000 straight away (own-kit rates), marked "board: short"');
  await p.click('.pb-t[data-ev="' + ids.e1 + '"][data-full="0"]');
  await p.waitForSelector('.pb-t.on[data-ev="' + ids.e1 + '"][data-full="0"]');
  ok(season(await feed(ids.ka), 'S1-2026').total === season(before, 'S1-2026').total, 'Short again undoes it');
  // an amount set by hand for one shoot (24 Dec 2026), and back to the rate
  { const row = season(before, 'S1-2026').rows.find(r => r.kind === 'shoot' && r.id === ids.e1);
    await p.selectOption('select.pb-act[data-ev="' + ids.e1 + '"]', 'set'); await p.waitForSelector('.pb-setin');
    await p.fill('.pb-setin', '7777'); await p.press('.pb-setin', 'Enter'); await p.waitForFunction(() => /set by hand/.test(document.querySelector('.sb-modal').textContent));
    const f1 = await feed(ids.ka), r1 = season(f1, 'S1-2026').rows.find(r => r.kind === 'shoot' && r.id === ids.e1);
    ok(r1.amt === 7777 && r1.manual === 1 && season(f1, 'S1-2026').total - season(before, 'S1-2026').total === 7777 - row.amt, 'Set amount by hand: Bill Haldi pays ₹7,777 instead of the rate, marked "set by hand"');
    await p.selectOption('select.pb-act[data-ev="' + ids.e1 + '"]', 'rate'); await p.waitForFunction(() => !/set by hand/.test(document.querySelector('.sb-modal').textContent));
    ok(season(await feed(ids.ka), 'S1-2026').total === season(before, 'S1-2026').total, 'Pay by the rate again puts it back'); }
  // a full shoot made short for him (left early): the shoot stays full for the others
  const fullEv = season(await feed(ids.ka), 'S1-2026').rows.find(r => r.kind === 'shoot' && r.type === 'full');
  if (fullEv) {
    await p.click('.pb-t[data-ev="' + fullEv.id + '"][data-full="0"]');
    await p.waitForSelector('.pb-t.on[data-ev="' + fullEv.id + '"][data-full="0"]');
    const r2 = season(await feed(ids.ka), 'S1-2026').rows.find(r => r.id === fullEv.id);
    ok(r2.full === 0 && r2.madeShort === 1 && r2.extra === 0, 'a full shoot can be billed short for him ("made short"), extra shorts drop');
    ok(await p.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).eventType, fullEv.id) === 'full', 'the shoot itself stays full');
    await p.click('.pb-t[data-ev="' + fullEv.id + '"][data-full="1"]');
  } else ok(false, 'a full shoot in his bill to test');
  // the crew member's Bill tab (crew.html)
  members.set('a@x.com', { email: 'a@x.com', role: 'crew', person_key: ids.ka });
  const ctx2 = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx2.exposeBinding('__mockCall', (src, d) => handle(d, 'a@x.com'));
  await ctx2.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
  await ctx2.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const q = await ctx2.newPage(); q.on('pageerror', e => errs.push('crew: ' + e));
  await q.goto('http://localhost:8797/crew.html');
  await q.waitForSelector('#nav-bill:not([hidden])', { timeout: 15000 });
  await q.click('#nav-bill');
  await q.waitForSelector('#bl-rows .brow');
  const tot = await q.locator('#bl-sum div').first().innerText();
  ok(/₹/.test(tot), 'Bill tab: his season total (' + tot.replace(/\n/g, ' ') + ')');
  ok(await q.locator('#bl-rq .brq').count() === 2, 'his answered requests are listed, with Muto\'s reason');
  ok(/It ended by 3 pm/.test(await q.locator('#bl-rq').innerText()), 'he sees why one was declined');
  ok(await q.locator('#bl-make').isVisible(), 'Bill tab: "Make my bill" is there');
  // ⋯ on a shoot → Make it full / Add a short
  await q.locator('#bl-rows button.bm[data-bm]').first().click(); await q.waitForSelector('.sheet .bact');
  const acts = await q.locator('.sheet .bact span').allInnerTexts();
  ok(acts.includes('I didn\'t do this') && acts.includes('Switched with…'), 'the shoot menu: ' + acts.join(' · '));
  await q.click('.sheet [data-k="switch"]'); await q.click('#bm-go');
  ok(!(await q.locator('.sheet').count()) === false, 'a switch needs who did it');
  ok(/Pick who did it/.test(await q.locator('.sheet .berr').innerText()), 'the reason shows inside the window (it fills a phone screen)');
  ok(await q.evaluate(() => { const t = [...document.querySelectorAll('.toast')].pop(); return !!t && Number(getComputedStyle(t).zIndex) > Number(getComputedStyle(document.querySelector('.sheet-bg')).zIndex); }), 'and the message pops up above the window');
  await q.selectOption('#bm-who', ids.kb); await q.fill('#bm-note', 'he came instead'); await q.click('#bm-go');
  await q.waitForFunction(() => !document.querySelector('.sheet'));
  const sent = [...billReqs.values()].find(x => x.kind === 'switch');
  ok(!!sent && sent.other_key === ids.kb && sent.note === 'he came instead' , 'sent for approval: switch with ' + ids.nb);
  await q.waitForFunction(() => /Waiting/.test(document.getElementById('bl-rq').textContent));
  await q.click('#bl-make'); await q.waitForSelector('#mb-go'); await q.click('#mb-go');
  { const bt = await q.locator('.sheet .berr').innerText(); ok(/correction request is still waiting/.test(bt), 'no bill while a correction request waits (' + bt + ')'); }
  await q.click('.sheet [data-x]');
  // withdraw it
  ok(await q.locator('#bl-rows [data-bw="' + sent.id + '"]').count() === 1 && /Cancel request/.test(await q.locator('#bl-rq').innerText()), 'a waiting request shows ✕ on its shoot row and "Cancel request" in the list');
  await q.click('#bl-rows [data-bw="' + sent.id + '"]'); await q.waitForFunction(() => !document.querySelector('#bl-rq [data-bw]'));
  ok(billReqs.get(sent.id).status === 'withdrawn', 'he cancels the waiting request from the shoot row');
  // add a shoot from the board's list of that day
  await q.click('#bl-add'); await q.waitForSelector('#as-d');
  await q.fill('#as-d', '2026-11-22'); await q.dispatchEvent('#as-d', 'change');
  await q.waitForSelector('.bpick[data-pi="0"]');
  await q.click('.bpick[data-pi="typed"]'); await q.fill('#as-n', 'Kapoor Cocktail');
  await q.click('#as-t [data-v="full"]');
  const am = await q.locator('#as-amt').innerText();
  ok(am === '₹3,500', 'the amount follows short / full (' + am + ')');
  ok(await q.locator('#as-kitf').isVisible(), 'a shooter can say Operator or Own kit');
  await q.click('#as-k [data-v="1"]');
  ok(await q.locator('#as-amt').innerText() === '₹5,000', 'Own kit: the own-kit full rate (₹5,000)');
  await q.click('#as-k [data-v="0"]');
  await q.click('#as-go'); await q.waitForFunction(() => !document.querySelector('.sheet'));
  const add = [...billReqs.values()].find(x => x.kind === 'add');
  ok(!!add && add.ev_name === 'Kapoor Cocktail' && add.ev_type === 'full' && add.ev_date === '2026-11-22' && add.amount === 3500, 'Add a shoot sent: Kapoor Cocktail, full, ₹3,500');
  // expenses (072): he asks, the admin approves (amount can be changed), it lands on his bill
  await q.click('#bl-exp'); await q.waitForSelector('#ex-go');
  await q.fill('#ex-a', '600'); await q.click('#ex-go');
  ok(/Pick what it was for/.test(await q.locator('.sheet .berr').innerText()), 'an expense needs what it was for');
  await q.click('#ex-w [data-v="other"]'); await q.click('#ex-go');
  ok(/Write what the expense/.test(await q.locator('.sheet .berr').innerText()), '"Other" needs a note');
  await q.click('#ex-w [data-v="fuel"]'); await q.fill('#ex-n', 'Bike to Lucknow venue'); await q.click('#ex-go');
  await q.waitForFunction(() => !document.querySelector('.sheet'));
  const ex = [...billReqs.values()].find(x => x.kind === 'expense');
  ok(!!ex && ex.exp_what === 'fuel' && ex.amount === 600 && ex.note === 'Bike to Lucknow venue' && /^\d{4}-\d\d-\d\d$/.test(ex.ev_date), 'expense sent: fuel ₹600 with a note');
  await q.waitForFunction(() => /Expense · Fuel · ₹600/.test(document.getElementById('bl-rq').textContent));
  ok(true, 'he sees it waiting in his requests');
  const exBefore = season(await feed(ids.ka), 'all');
  await p.evaluate(() => window.__boardApi.openBillRequests('pending'));
  await p.waitForSelector('[data-bramt="' + ex.id + '"]');
  ok(/Expense/.test(await p.locator('[data-br="' + ex.id + '"]').innerText()), 'the admin sees the expense request');
  await p.fill('[data-bramt="' + ex.id + '"]', '500'); await p.click('[data-bra="' + ex.id + '"]');
  await p.waitForFunction(id => !document.querySelector('[data-bra="' + id + '"]'), ex.id);
  ok(billReqs.get(ex.id).status === 'approved' && /₹500/.test(billReqs.get(ex.id).applied) && /asked ₹600/.test(billReqs.get(ex.id).applied), 'approved at ₹500: "' + billReqs.get(ex.id).applied + '"');
  const exAfter = season(await feed(ids.ka), 'all');
  const exRow = exAfter.rows.find(r => r.exp);
  ok(!!exRow && exRow.amt === 500 && exAfter.total === ((exBefore && exBefore.total) || 0) + 500, 'his bill: expense line ₹500 added to the total');
  let sdoc = null; for (let i = 0; i < 30 && !sdoc; i++) { sdoc = [...docs.entries()].find(([k, d]) => k.startsWith('seasons/') && d.data && d.data.exp); if (!sdoc) await sleep(200); }
  ok(!!sdoc, 'kept in the season payout record (admin + co-admin only)');
  ok(season(await feed(ids.ka), 'all').rows.filter(r => r.exp).length === 1, 'one expense line, approved once');
  await p.keyboard.press('Escape');
  await p.evaluate(k => window.__boardApi.openShooterBill(k), ids.ka);
  await p.waitForSelector('.pb-exp');
  ok(/Fuel/.test(await p.locator('.pb-exp').first().innerText()), 'the person\'s bill lists the expense');
  // the admin adds one himself
  await p.click('#pb-xadd'); await p.fill('#pb-xa', ''); await p.click('#pb-xsave');
  ok(/Type the amount/.test(await p.locator('#pb-xerr').innerText()), 'admin add: amount needed');
  await p.selectOption('#pb-xw', 'parking'); await p.fill('#pb-xa', '80'); await p.click('#pb-xsave');
  await p.waitForFunction(() => document.querySelectorAll('.pb-exp').length === 2);
  ok(true, 'the admin adds a parking expense straight to the bill');
  p.once('dialog', dg => dg.accept()); await p.locator('.pb-exp .pb-xdel').last().click();
  await p.waitForFunction(() => document.querySelectorAll('.pb-exp').length === 1);
  ok(true, 'and can remove one');
  await p.keyboard.press('Escape');
  await p.evaluate(() => window.__boardApi.openBilling()); await p.waitForSelector('#bl-req');
  ok(await p.locator('.bl-prof').count() > 0 && /not billed/i.test(await p.locator('.sb-modal table').first().innerText()), 'Billing & payouts: every person with what is not billed yet');
  await p.keyboard.press('Escape');
  // 073: bills till date. He makes his bill up to 30 Nov; the admin approves it; later dates stay for the next bill
  [...billReqs.values()].filter(x => x.status === 'pending').forEach(x => { x.status = 'declined'; x.why = 'test'; });
  await p.evaluate(() => window.MUTOS_APP._push());
  for (let i = 0; i < 20; i++) { await sleep(200); }
  const pre = await feed(ids.ka), preNov = pre.unbilled.filter(r => r.date <= '2026-11-30'), preLater = pre.unbilled.filter(r => r.date > '2026-11-30');
  await q.reload(); await q.waitForSelector('#nav-bill:not([hidden])', { timeout: 15000 }); await q.click('#nav-bill'); await q.waitForSelector('#bl-make');
  await q.click('#bl-make'); await q.waitForSelector('#mb-go');
  await q.fill('#mb-d', '2026-11-30'); await q.dispatchEvent('#mb-d', 'change');
  ok(/₹/.test(await q.locator('#mb-sum').innerText()) && /50%/.test(await q.locator('#mb-sum').innerText()), 'Make my bill: the total up to the day he picks, paid 50 · 25 · 25 (' + (await q.locator('#mb-sum').innerText()).replace(/\n/g, ' ') + ')');
  await q.click('#mb-go'); await q.waitForFunction(() => !document.querySelector('.sheet'));
  const pb = [...payBills.values()].find(b => b.person_key === ids.ka && b.status === 'pending');
  ok(!!pb && pb.upto === '2026-11-30', 'his bill is waiting for Muto\'s, up to 30 Nov');
  await q.waitForSelector('#bl-wait .bwait');
  ok(/Waiting for Muto/.test(await q.locator('#bl-wait').innerText()) && await q.locator('#bl-make').isDisabled(), 'he sees it waiting; no second bill meanwhile');
  await p.keyboard.press('Escape');
  await p.evaluate(k => window.__boardApi.openShooterBill(k), ids.ka); await p.waitForSelector('#pb-wok');
  await p.click('#pb-wok');
  for (let i = 0; i < 30 && payBills.get(pb.id).status !== 'approved'; i++) await sleep(150);
  const ab = payBills.get(pb.id), nov = Math.round(preNov.reduce((n, r) => n + r.amt, 0));
  ok(ab.status === 'approved' && ab.no === 1 && ab.lines.length === preNov.length && Math.round(ab.total) === nov, 'approved as Bill 1: ' + ab.lines.length + ' lines, ₹' + ab.total + ' (everything up to 30 Nov)');
  ok(ab.lines.every(l => l.k && l.date <= '2026-11-30' && typeof l.amt === 'number'), 'the lines are frozen with the bill');
  await p.waitForSelector('.pb-bill');
  const post = await feed(ids.ka);
  ok(!post.unbilled.some(r => r.date <= '2026-11-30') && post.unbilled.filter(r => r.date > '2026-11-30').length === preLater.length, 'not billed yet now has only the later dates (they go on the next bill)');
  ok(await p.locator('[data-bcancel="' + pb.id + '"]').count() === 1, 'an approved bill with nothing paid can be cancelled');
  await p.click('.pb-paid[data-part="i1"]');
  for (let i = 0; i < 30 && !(payBills.get(pb.id).paid || {}).i1; i++) await sleep(150);
  ok(!!payBills.get(pb.id).paid.i1, 'the admin ticks the 50% part paid');
  await p.waitForFunction(id => !document.querySelector('[data-bcancel="' + id + '"]'), pb.id);
  ok(true, 'once a part is paid, Cancel bill is gone');
  // a billed shoot changed later: a correction line on the next bill, Bill 1 stays the same
  const billedShoot = ab.lines.find(l => l.kind === 'shoot');
  const evId = billedShoot.k.split('|')[0], recId = billedShoot.k.split('|')[1];
  const wasFull = await p.evaluate(([e, r]) => { const A = window.__boardApi, ev = A.state().events.find(x => x.id === e); return ev.eventType === 'full' || !!(ev.billAdj && ev.billAdj[r] && ev.billAdj[r].full); }, [evId, recId]);
  const rr = await apply({ kind: wasFull ? 'unfull' : 'full', person_key: ids.ka, event_id: evId }, false);
  const corr = (await feed(ids.ka)).unbilled.find(r => r.kind === 'adj' && r.k === billedShoot.k);
  ok(!rr.err && !!corr && Math.round(corr.amt) === Math.round(rr.delta) && Math.round(payBills.get(pb.id).total) === nov, 'changing a billed shoot gives a correction line (' + (corr ? corr.amt : '?') + ') for the next bill; Bill 1 stays ₹' + nov);
  await apply({ kind: wasFull ? 'full' : 'unfull', person_key: ids.ka, event_id: evId }, false);
  ok(!(await feed(ids.ka)).unbilled.some(r => r.kind === 'adj'), 'putting it back removes the correction');
  await p.keyboard.press('Escape');
  // his page: Bill 1 with the 3 parts
  await p.evaluate(() => window.MUTOS_APP._push()); for (let i = 0; i < 15; i++) await sleep(200);
  await q.reload(); await q.waitForSelector('#nav-bill:not([hidden])', { timeout: 15000 }); await q.click('#nav-bill'); await q.waitForSelector('.bbill');
  const b1t = await q.locator('.bbill').first().innerText();
  ok(/Bill 1/.test(b1t) && /due/.test(b1t), 'his page lists Bill 1 (' + b1t.split('\n')[0] + ')');
  await q.locator('.bbill summary').first().click();
  ok(/✓ Paid/.test(await q.locator('.bbill .bparts').first().innerText()) && /50%/.test(await q.locator('.bbill .bparts').first().innerText()), 'with the 3 parts, the 1st paid');
  await q.screenshot({ path: path.join(process.env.SHOTS || '/var/tmp/shots', 'bill-crew.png'), fullPage: true });
  // 070: rates live apart from the people records; bills apart from the crew pages
  const sd = docs.get('shooters/' + ids.a), rd = docs.get('rates/' + ids.a);
  ok(sd && !('rateShort' in sd.data) && rd && rd.data.rateShort === 2000 && rd.data.rateShortKit === 3000, 'the admin\'s board keeps his rates in "rates", not on the crew record');
  ok(![...crewFeed.values()].some(r => r.data && r.data.bill) && crewBills.get(ids.ka) && crewBills.get(ids.ka).data.unbilled, 'bills go to crew_bills, never on the crew page');
  // a manager: no rates, no billing, no bills
  const MGR = 'm@x.com'; members.set(MGR, { email: MGR, role: 'manager' });
  const mctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await mctx.exposeBinding('__mockCall', (src, d) => handle(d, MGR));
  await mctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
  await mctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const mp = await mctx.newPage(); mp.on('pageerror', e => errs.push('manager: ' + e));
  await mp.goto('http://localhost:8797/board.html#board');
  await mp.waitForFunction(() => window.__boardApi && window.__boardApi.state().shooters.length, null, { timeout: 20000 });
  ok(await mp.evaluate(id => { const x = window.__boardApi.state().shooters.find(s => s.id === id); return x && x.rateShort == null && x.rateShortKit == null; }, ids.a), 'a manager\'s board has no rates');
  ok(await mp.evaluate(() => document.getElementById('sb-billing').hidden), 'Billing & payouts is hidden from a manager');
  await mp.evaluate(k => window.__boardApi.openShooterBill(k), ids.ka); await sleep(300);
  ok(!(await mp.locator('.pb-type').count()), 'a manager cannot open a bill');
  await mp.evaluate(id => { const x = window.__boardApi.state().shooters.find(s => s.id === id); x.phone = '9999999999'; window.__boardApi.save({ quiet: true }); }, ids.a);
  await sleep(1500);
  ok(docs.get('rates/' + ids.a).data.rateShort === 2000, 'a manager editing a shooter leaves his rates as they were');
  await mp.goto('http://localhost:8797/crew.html?p=' + encodeURIComponent(ids.ka)); await sleep(2500);
  ok(await mp.evaluate(() => document.getElementById('nav-bill').hidden), 'the crew preview shows a manager no Bill tab');
  await mctx.close();
  // the co-admin: billing and rates, but no logins
  const CO = 'c@x.com'; members.set(CO, { email: CO, role: 'coadmin' });
  const cctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await cctx.exposeBinding('__mockCall', (src, d) => handle(d, CO));
  await cctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
  await cctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const cp = await cctx.newPage(); cp.on('pageerror', e => errs.push('co-admin: ' + e));
  await cp.goto('http://localhost:8797/board.html#board');
  await cp.waitForFunction(() => window.__boardApi && window.__boardApi.state().shooters.length, null, { timeout: 20000 });
  const coR = await cp.evaluate(id => [window.__boardApi.state().shooters.find(s => s.id === id).rateShort, document.getElementById('sb-billing').hidden, window.__mutosRole], ids.a);
  ok(coR[0] === 2000 && !coR[1], 'the co-admin sees rates and Billing & payouts (' + JSON.stringify(coR) + ')');
  ok(/co-admin/.test(await cp.locator('#mutos-who').innerText()), 'his header says co-admin');
  await cp.evaluate(() => window.MUTOS_APP.openLogins()); await sleep(400);
  ok(!(await cp.locator('#lg-add').count()), 'Team logins does not open for the co-admin');
  await cctx.close();
  // 071: a manager who also shoots sees his own bill, and cannot change his own past shoots on the board
  const MS = 'ms@x.com'; members.set(MS, { email: MS, role: 'manager', person_key: ids.ka });
  const sctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await sctx.exposeBinding('__mockCall', (src, d) => handle(d, MS));
  await sctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
  await sctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const sp = await sctx.newPage(); sp.on('pageerror', e => errs.push('manager-shooter: ' + e));
  await sp.goto('http://localhost:8797/crew.html?me=1&tab=bill');
  await sp.waitForSelector('#bl-rows .brow', { timeout: 15000 });
  ok(!(await sp.locator('#pick').isVisible()) && /₹/.test(await sp.locator('#bl-sum').innerText()), 'a manager who shoots opens his own bill (My bill), not the preview');
  await sp.goto('http://localhost:8797/board.html#board');
  await sp.waitForFunction(() => window.__boardApi && window.__boardApi.state().events.length, null, { timeout: 20000 });
  const own = await sp.evaluate(id => { const A = window.__boardApi, ev = A.state().events.find(e => e.id === id); ev.eventType = ev.eventType === 'full' ? 'short' : 'full'; A.save({ quiet: true }); return ev.eventType; }, ids.e1);
  await sleep(1500);
  ok(docs.get('events/' + ids.e1).data.eventType !== own && await sp.evaluate(id => window.__boardApi.state().events.find(e => e.id === id).eventType, ids.e1) !== own, 'changing his own past shoot is put back on his board (My bill instead)');
  await sctx.close();
  // the admin makes a manager co-admin from Team logins
  members.set('m2@x.com', { email: 'm2@x.com', role: 'manager', display_name: 'Mohit' });
  p.on('dialog', d => d.accept());
  await p.evaluate(() => window.MUTOS_APP.openLogins()); await p.waitForSelector('.lg-co[data-e="m2@x.com"]');
  await p.click('.lg-co[data-e="m2@x.com"]'); await sleep(600);
  ok(members.get('m2@x.com').role === 'coadmin', 'Team logins: "Make co-admin" turns a manager into co-admin');
  // answering a request keeps the window where it was (24 Dec 2026, Ravi: "no glitch of going on top after every approval or decline")
  await p.evaluate(() => { document.querySelectorAll('#sb-active-modal').forEach(m => m.remove()); });
  const d0 = new Date(Date.now() + 5.5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
  for (let i = 1; i <= 24; i++) billReqs.set('sx' + i, { id: 'sx' + i, created_at: new Date(Date.now() - i * 60e3).toISOString(), person_key: ids.ka, name: ids.na, kind: 'expense', exp_what: 'food', ev_date: d0, amount: 100 + i, status: 'pending' });
  await p.evaluate(() => window.__boardApi.openBillRequests('pending')); await p.waitForSelector('[data-bra="sx12"]');
  const scrollOf = () => p.evaluate(() => { const els = ['#sb-active-modal', '#sb-active-modal .sb-modal', '#sb-active-modal .sb-modal-list'].map(x => document.querySelector(x)).filter(Boolean); return Math.max(...els.map(e => e.scrollTop)); });
  await p.locator('[data-bra="sx12"]').scrollIntoViewIfNeeded(); const top0 = await scrollOf();
  await p.click('[data-bra="sx12"]'); await p.waitForFunction(() => !document.querySelector('[data-bra="sx12"]')); await sleep(200);
  const top1 = await scrollOf();
  ok(top0 > 100 && Math.abs(top1 - top0) < 5, 'after Approve the list stays where it was (scroll ' + top0 + ' → ' + top1 + ')');
  await p.click('[data-brd="sx13"]'); await p.fill('[data-brno="sx13"] input', 'No bill'); await p.click('[data-brsend="sx13"]'); await p.waitForFunction(() => !document.querySelector('[data-brd="sx13"]')); await sleep(200);
  ok(Math.abs((await scrollOf()) - top0) < 60, 'after Decline too');
  // sort by shooter: requests grouped under each name, and a shooter filter
  billReqs.set('sy1', { id: 'sy1', created_at: new Date().toISOString(), person_key: 'aaron', name: 'Aaron', kind: 'expense', exp_what: 'food', ev_date: d0, amount: 50, status: 'pending' });
  await p.selectOption('#br-sort', 'name'); await p.waitForSelector('.br-grp');
  { const g = await p.$$eval('.br-grp b', x => x.map(e => e.textContent));
    ok(g[0] === 'Aaron' && g.length === 2 && /22 requests/.test(await p.locator('.br-grp').nth(1).innerText()), 'Shooter A–Z: requests under each name with the count (' + g.join(', ') + ')'); }
  await p.selectOption('#br-who', 'Aaron'); await p.waitForFunction(() => document.querySelectorAll('#br-list .br-row').length === 1);
  ok(/Aaron/.test(await p.locator('#br-list .br-row').innerText()), 'the shooter filter shows only his requests');
  await p.selectOption('#br-who', ''); await p.selectOption('#br-sort', 'time'); await p.waitForFunction(() => !document.querySelector('.br-grp'));
  ok(true, 'Oldest first again: no groups');
  // cancel an approved bill made by mistake (077): its shoots go back to "not billed yet"
  await p.keyboard.press('Escape');
  await p.evaluate(k => window.__boardApi.openShooterBill(k), ids.ka); await p.waitForSelector('#pb-make');
  const before2 = (await feed(ids.ka)).unbilled.length;
  await p.click('#pb-make');   // up to today: the expense approved above (yesterday) is on it
  for (let i = 0; i < 40 && ![...payBills.values()].some(x => x.person_key === ids.ka && x.no === 2 && x.status === 'approved'); i++) await sleep(150);
  const b2 = [...payBills.values()].find(x => x.person_key === ids.ka && x.no === 2);
  ok(b2 && b2.status === 'approved', 'admin made Bill 2 up to today');
  await p.waitForSelector('[data-bcancel="' + b2.id + '"]'); await p.click('[data-bcancel="' + b2.id + '"]');
  await p.click('[data-bcgo="' + b2.id + '"]'); await sleep(300);
  ok(b2.status === 'approved', 'cancelling needs a reason');
  await p.fill('[data-bcf="' + b2.id + '"] input', 'Wrong date'); await p.click('[data-bcgo="' + b2.id + '"]');
  for (let i = 0; i < 30 && b2.status !== 'cancelled'; i++) await sleep(150);
  await p.waitForSelector('.pb-gone');
  for (let i = 0; i < 40 && (await feed(ids.ka)).unbilled.length !== before2; i++) await sleep(200);   // his page is rebuilt a moment later
  ok(b2.status === 'cancelled' && b2.cancel_why === 'Wrong date' && (await feed(ids.ka)).unbilled.length === before2 && /Wrong date/.test(await p.locator('.pb-gone').textContent()), 'Bill 2 cancelled with the reason: its shoots are not billed yet again, and it is listed under Cancelled bills');
  // an added shoot asked as Full, approved as Short (24 Dec 2026)
  { await p.keyboard.press('Escape');
    const rec = await p.evaluate(n => { const st = window.__boardApi.state(); const x = st.shooters.find(y => y.name === n) || st.shooters.find(y => y.name.toLowerCase().includes(n.toLowerCase())); return x && x.id; }, ids.na);
    billReqs.set('sz1', { id: 'sz1', created_at: new Date().toISOString(), person_key: ids.ka, name: ids.na, kind: 'add', ev_name: 'Test Sangeet', ev_date: d0, ev_slot: 'Evening', ev_type: 'full', rec_id: rec, status: 'pending' });
    await p.evaluate(() => window.__boardApi.openBillRequests('pending')); await p.waitForSelector('[data-brtype="sz1"][data-v="full"].on');
    const a0 = await p.locator('.br-row[data-br="sz1"] .br-amtv').innerText();
    await p.click('[data-brtype="sz1"][data-v="short"]');
    const a1 = await p.locator('.br-row[data-br="sz1"] .br-amtv').innerText();
    ok(a0 !== a1 && /asked Full/.test(a1), 'an added shoot has Short / Full: switching shows the new amount (' + a0.replace(/\n/g, ' ') + ' → ' + a1.replace(/\n/g, ' ') + ')');
    await p.click('[data-bra="sz1"]'); await p.waitForFunction(() => !document.querySelector('[data-bra="sz1"]'));
    const ev = await p.evaluate(() => window.__boardApi.state().events.find(e => e.name === 'Test Sangeet'));
    ok(billReqs.get('sz1').status === 'approved' && ev && ev.eventType === 'short' && /approved as short \(asked full\)/.test(billReqs.get('sz1').applied), 'approved as Short: the new shoot is short ("' + billReqs.get('sz1').applied + '")'); }
  // Needs you shows the waiting requests on a freshly opened studio page (24 Dec 2026, Ravi: "I can't see bill request in needs you now")
  { const hp = await ctx.newPage(); await hp.goto('http://localhost:8797/board.html');
    await hp.waitForSelector('[data-need="billreq"]', { timeout: 30000 }).catch(() => null);
    const t = await hp.locator('[data-need="billreq"]').count() ? await hp.locator('[data-need="billreq"]').first().innerText() : '';
    ok(/Bills to approve/.test(t) && /\b2[0-9]\b/.test(t), 'Needs you: "Bills to approve" with the count on a fresh studio page (' + t.replace(/\n/g, ' ') + ')'); await hp.close(); }
  // 086 (31 Dec 2026, Ravi): rental vendors in Billing & payouts: a vendor of his own (one bill, paid in full) and a vendor who is a shooter (rent on his bill)
  { const dv1 = '2026-12-10', dv2 = '2026-12-11';
    await p.evaluate(([nb, d1, d2]) => { const A = window.__boardApi, st = A.state();
      st.equipment.push({ id: 'vq1', name: 'Test Lens', category: 'Lens', vendor: 'Lens House', rentRate: 1000, booked: [d1, d2], qty: 1 });
      st.equipment.push({ id: 'vq2', name: 'Test Gimbal', category: 'Gimbal', vendor: nb, rentRate: 500, booked: [d1], qty: 1 });
      st.equipment.push({ id: 'vq3', name: 'Test Light', category: 'Light', vendor: 'Glow Rentals', booked: [d1], qty: 1 });
      A.save({ quiet: true }); }, [ids.nb, dv1, dv2]);
    await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
    await p.evaluate(() => window.__boardApi.openBilling()); await p.waitForSelector('#bl-vendors');
    const vt = await p.locator('.bl-vrow[data-v="Lens House"]').innerText();
    ok(/2,000/.test(vt), 'Billing & payouts lists rental vendors: Lens House not billed ₹2,000 (' + vt.replace(/\s+/g, ' ') + ')');
    const gt = await p.locator('.bl-vrow[data-v="' + ids.nb + '"]').innerText();
    ok(new RegExp('with ' + ids.nb.split(' ')[0]).test(gt) && /same name/.test(gt), 'a vendor with a shooter\'s name goes on his bill (' + gt.replace(/\s+/g, ' ') + ')');
    ok(/rent not set/.test(await p.locator('.bl-vrow[data-v="Glow Rentals"]').innerText()), 'a vendor item without rent per day says "rent not set"');
    const fb = await feed(ids.kb);
    ok(fb.unbilled.some(l => l.kind === 'rent' && l.amt === 500 && /Gear rent/.test(l.role)), 'the shooter-vendor\'s own bill page has the gear rent line');
    // the vendor's own bill: first bill asks "Rent from", made and approved, purchase bill made, paid in full from an account
    await p.click('.bl-vrow[data-v="Lens House"] .bl-prof'); await p.waitForSelector('#pb-make');
    ok(/Vendor bill · Lens House/.test(await p.locator('.sb-modal').last().innerText()) && await p.locator('.pb-rent').count() === 2, 'Lens House: a vendor bill with its 2 rental days');
    await p.fill('#pb-rfrom', dv2); await p.dispatchEvent('#pb-rfrom', 'change');
    ok(/1 lines · ₹1,000/.test(await p.textContent('#pb-uptot')), '"Rent from" leaves out the rent before it (1 line, ₹1,000)');
    await p.click('#pb-make');
    let vb; for (let i = 0; i < 40 && !(vb = [...payBills.values()].find(x => x.person_key === 'vendor:Lens House' && x.status === 'approved')); i++) await sleep(150);
    ok(vb && vb.total === 1000 && vb.one_part && vb.rent_from === dv2 && vb.purchase_doc && purchases.get(vb.purchase_doc).total === 1000 && purchases.get(vb.purchase_doc).vendor === 'Lens House', 'vendor bill approved: ₹1,000, rent from ' + dv2 + ', purchase bill made for Lens House');
    await p.waitForSelector('[data-bill="' + vb.id + '"] .pb-paid');
    ok(await p.locator('[data-bill="' + vb.id + '"] .pb-paid').count() === 1 && /Full · ₹1,000/.test(await p.locator('[data-bill="' + vb.id + '"] .pb-parts').innerText()), 'a vendor bill is paid in one part (Full)');
    await p.click('[data-bill="' + vb.id + '"] .pb-paid');
    for (let i = 0; i < 30 && !(vb.paid || {}).i1; i++) await sleep(150);
    const tx = [...payOuts.values()].find(x => x.doc === vb.purchase_doc);
    ok(vb.paid.i1 && tx && tx.amount === 1000 && tx.account === 'acc1', 'ticking Paid records a Payment Out of ₹1,000 from HDFC Current against the purchase bill');
    const after = await p.evaluate(() => window.__boardApi.billItems(['vendor:Lens House']).lines.length);
    ok(after === 0, 'nothing of Lens House is left to bill (the day before "Rent from" stays out)');
    // 31 Dec 2026 (Ravi: "I am not getting option to edit rental bill or add any other date"): add a day, set an amount, change, take off
    await p.evaluate(d => { const st = window.__boardApi.state(); st.events.push(window.__boardApi.cleanEvent({ id: 'vq-ev', name: 'Lens Shoot', date: d, slot: 'Evening', eventType: 'short', assignments: [{ memberId: st.shooters[0].id, gearIds: ['vq1'] }], assistantIds: [] })); window.__boardApi.save({ quiet: true }); }, '2026-12-20');
    await p.click('#pb-back'); await p.waitForSelector('.bl-vrow[data-v="Lens House"] .bl-prof'); await p.click('.bl-vrow[data-v="Lens House"] .bl-prof'); await p.waitForSelector('#pb-unb');
    ok(/20 Dec/.test(await p.textContent('#pb-unb')) && /Test Lens/.test(await p.textContent('#pb-unb')), 'gear used on a shoot but not booked is listed: "Used on shoots, not on the bill"');
    await p.click('.pb-unb-add[data-d="2026-12-20"]'); await p.waitForSelector('.pb-rent[data-rk="r:2026-12-20|vq1"]');
    ok(await p.evaluate(() => window.__boardApi.state().equipment.find(e => e.id === 'vq1').booked.includes('2026-12-20')), 'Add to bill: the day is marked booked in Rentals and is on the bill (₹1,000)');
    await p.click('#pb-radd'); await p.fill('#pb-rd', '2026-12-22'); await p.fill('#pb-ra', '1500'); await p.click('#pb-rsave');
    await p.waitForSelector('.pb-rent[data-rk="r:2026-12-22|vq1"]');
    ok(/1,500/.test(await p.locator('[data-ramt="r:2026-12-22|vq1"]').innerText()) && /set by hand/.test(await p.locator('[data-ramt="r:2026-12-22|vq1"]').innerText()), '＋ Add rent day: another date with an amount set by hand (₹1,500)');
    await p.click('#pb-radd'); await p.fill('#pb-rd', '2026-12-22'); await p.click('#pb-rsave');
    ok(/already on/.test(await p.textContent('#pb-rerr')), 'adding the same day twice says it is already on the bill');
    await p.click('#pb-rcancel');
    await p.selectOption('.pb-ract[data-d="2026-12-20"][data-g="vq1"]', 'set'); await p.fill('.pb-rsetin', '800'); await p.click('.pb-rsetok');
    await p.waitForFunction(() => /800/.test((document.querySelector('[data-ramt="r:2026-12-20|vq1"]') || {}).textContent || ''));
    ok(await p.evaluate(() => window.__boardApi.state().equipment.find(e => e.id === 'vq1').rentAmt['2026-12-20']) === 800, '⋯ Set amount by hand: ₹800 for that day');
    await p.selectOption('.pb-ract[data-d="2026-12-22"][data-g="vq1"]', 'off');
    await p.waitForSelector('.pb-rent[data-rk="r:2026-12-22|vq1"]', { state: 'detached' });
    ok(!(await p.evaluate(() => window.__boardApi.state().equipment.find(e => e.id === 'vq1').booked.includes('2026-12-22'))), '⋯ Not taken: the day leaves the bill and Rentals');
    const lt = await p.evaluate(() => window.__boardApi.billItems(['vendor:Lens House']).total);
    ok(lt === 800, 'Lens House not billed now: ₹800 (' + lt + ')');
    // link the gimbal vendor away from the shooter → a vendor bill of its own
    await p.click('#pb-back'); await p.waitForSelector('select.bl-vlink');
    await p.selectOption('select.bl-vlink[data-v="' + ids.nb + '"]', '-'); await sleep(300);
    const fb2 = await feed(ids.kb);
    ok(!fb2.unbilled.some(l => l.kind === 'rent') && /1,000|500/.test(await p.locator('.bl-vrow[data-v="' + ids.nb + '"]').innerText()), '"Own vendor bill": the rent leaves the shooter\'s bill and shows on the vendor row');
  }
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close(); server.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
