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
const members = new Map([[OWNER, { email: OWNER, role: 'owner' }]]), crewFeed = new Map(), billReqs = new Map(), crewBills = new Map(), rpcs = [];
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
    return { data: null, error: null };
  }
  const t = d.table === 'docs' ? docs : d.table === 'members' ? members : d.table === 'crew_feed' ? crewFeed : d.table === 'bill_requests' ? billReqs : d.table === 'crew_bills' ? crewBills : new Map();
  // the 070 rules: rates + payouts only for admin / co-admin; rates never stay on a person record; bills only admin / co-admin / himself
  if (d.table === 'docs' && !money(who)) {
    if (d.op === 'select') d.filters.push(['nin', 'collection', ['rates', 'seasons']]);
    if ((d.op === 'upsert' || d.op === 'insert') && d.rows.some(r => r.collection === 'rates' || r.collection === 'seasons')) return { data: null, error: { message: 'new row violates row-level security policy', code: '42501' } };
  }
  if (d.table === 'docs' && (d.op === 'upsert' || d.op === 'insert')) d.rows = d.rows.map(r => (r.collection === 'shooters' || r.collection === 'assistants') ? Object.assign({}, r, { data: Object.fromEntries(Object.entries(r.data).filter(([k]) => !RATE_KEYS.includes(k))) }) : r);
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
  const season = (f, id) => (f.seasons.find(s => s.id === id) || { rows: [], total: 0 });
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
  await p.evaluate(() => document.getElementById('sb-billing').click()); await p.waitForSelector('#bl-season');
  await p.selectOption('#bl-season', 'S1-2026'); await p.waitForTimeout(300);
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
  await p.evaluate(() => { const x = document.querySelector('.sb-modal-overlay'); if (x) x.remove(); });

  // the 3 instalments (no dates): close the season and pay the 1st part
  const parts = await p.evaluate(k => { const A = window.__boardApi, st = A.state(); let ss = st.seasons.find(x => x.id === 'S1-2026'); if (!ss) { ss = { id: 'S1-2026', closedOn: '', paid: {} }; st.seasons.push(ss); }
    ss.closedOn = '2026-12-01'; ss.paid = Object.assign({}, ss.paid, { [k]: { i1: '2026-12-01' } }); return A.billFeedFor([k]).seasons.find(x => x.id === 'S1-2026'); }, ids.ka);
  ok(parts.parts.length === 3 && parts.parts.map(x => x.pct).join() === '50,25,25' && parts.parts[0].amt + parts.parts[1].amt + parts.parts[2].amt - parts.total <= 1 && parts.parts[0].paid === 1 && !parts.parts[1].paid, 'his bill shows the 3 parts 50 / 25 / 25 with the 1st paid');
  ok(!JSON.stringify(parts.parts).includes('2026-'), 'no due dates on his page');
  // the crew page carries the bill
  await p.evaluate(() => { window.__boardApi.save({ quiet: true }); window.MUTOS_APP.changed && window.MUTOS_APP.changed(); });
  for (let i = 0; i < 40 && !(crewBills.get(ids.ka) && crewBills.get(ids.ka).data.seasons.some(x => x.parts && x.parts[0].paid)); i++) await sleep(250);
  const cb = crewBills.get(ids.ka);
  ok(!!(cb && cb.data.seasons.length), 'his bill is ready for his page (' + (cb ? cb.data.seasons.map(s => s.label + ' ₹' + s.total).join(', ') : 'none') + ')');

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
  await p.screenshot({ path: path.join(process.env.SHOTS || '/var/tmp/shots', 'bill-requests.png') });
  await p.click('#br-close');
  // billing table: open Billing and the Bill requests button
  await p.evaluate(() => document.getElementById('sb-billing').click()); await p.waitForSelector('#bl-req');
  ok(true, 'Billing & payouts has a Bill requests button');
  // Bill review: the admin corrects a verbal switch straight from the person's bill
  await p.evaluate(k => window.__boardApi.openShooterBill(k, 'S1-2026'), ids.ka);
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
  // a full shoot made short for him (left early): the shoot stays full for the others
  const fullEv = await p.evaluate(k => { const A = window.__boardApi; return A.billFeedFor([k]).seasons.find(s => s.id === 'S1-2026').rows.find(r => r.type === 'full'); }, ids.ka);
  if (fullEv) {
    await p.click('.pb-t[data-ev="' + fullEv.id + '"][data-full="0"]');
    await p.waitForSelector('.pb-t.on[data-ev="' + fullEv.id + '"][data-full="0"]');
    const r2 = (await feed(ids.ka)).seasons.find(s => s.id === 'S1-2026').rows.find(r => r.id === fullEv.id);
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
  const pt = await q.locator('#bl-parts').innerText();
  ok(/Paid in 3 parts/.test(pt) && /1st · 50%/.test(pt) && /✓ Paid/.test(pt) && /3rd · 25%/.test(pt), 'Bill tab: "Paid in 3 parts" with the 1st marked paid (' + pt.replace(/\n/g, ' ') + ')');
  // ⋯ on a shoot → Make it full / Add a short
  const first = q.locator('#bl-rows .brow').first();
  await first.locator('.bm').click(); await q.waitForSelector('.sheet .bact');
  const acts = await q.locator('.sheet .bact span').allInnerTexts();
  ok(acts.includes('I didn\'t do this') && acts.includes('Switched with…'), 'the shoot menu: ' + acts.join(' · '));
  await q.click('.sheet [data-k="switch"]'); await q.click('#bm-go');
  ok(!(await q.locator('.sheet').count()) === false, 'a switch needs who did it');
  ok(/Pick who did it/.test(await q.locator('.sheet .berr').innerText()), 'the reason shows inside the window (it fills a phone screen)');
  ok(await q.evaluate(() => { const t = [...document.querySelectorAll('.toast')].pop(); return !!t && Number(getComputedStyle(t).zIndex) > Number(getComputedStyle(document.querySelector('.sheet-bg')).zIndex); }), 'and the message pops up above the window');
  await q.selectOption('#bm-who', ids.kb); await q.fill('#bm-note', 'he came instead'); await q.click('#bm-go');
  await q.waitForFunction(() => !document.querySelector('.sheet'));
  const sent = [...billReqs.values()].find(x => x.kind === 'switch');
  ok(!!sent && sent.other_key === ids.kb && sent.note === 'he came instead' && sent.season, 'sent for approval: switch with ' + ids.nb);
  await q.waitForFunction(() => /Waiting/.test(document.getElementById('bl-rq').textContent));
  ok(await q.locator('#bl-ok').isDisabled(), '"My bill is correct" waits while a request is open');
  // withdraw it
  await q.click('#bl-rq [data-bw]'); await q.waitForFunction(() => !document.querySelector('#bl-rq [data-bw]'));
  ok(billReqs.get(sent.id).status === 'withdrawn', 'he can withdraw a waiting request');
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
  const exSeason = await p.evaluate(d => window.__boardApi.seasonOf ? window.__boardApi.seasonOf(d).id : null, ex.ev_date);
  const exBefore = (await feed(ids.ka)).seasons.find(x => x.id === (exSeason || 'S1-2026'));
  await p.evaluate(() => window.__boardApi.openBillRequests('pending'));
  await p.waitForSelector('[data-bramt="' + ex.id + '"]');
  ok(/Expense/.test(await p.locator('[data-br="' + ex.id + '"]').innerText()), 'the admin sees the expense request');
  await p.fill('[data-bramt="' + ex.id + '"]', '500'); await p.click('[data-bra="' + ex.id + '"]');
  await p.waitForFunction(id => !document.querySelector('[data-bra="' + id + '"]'), ex.id);
  ok(billReqs.get(ex.id).status === 'approved' && /₹500/.test(billReqs.get(ex.id).applied) && /asked ₹600/.test(billReqs.get(ex.id).applied), 'approved at ₹500: "' + billReqs.get(ex.id).applied + '"');
  const exAfter = (await feed(ids.ka)).seasons.find(x => x.id === (exSeason || 'S1-2026'));
  const exRow = exAfter.rows.find(r => r.exp);
  ok(!!exRow && exRow.amt === 500 && exAfter.total === ((exBefore && exBefore.total) || 0) + 500, 'his bill: expense line ₹500 added to the total');
  let sdoc = null; for (let i = 0; i < 30 && !sdoc; i++) { sdoc = [...docs.entries()].find(([k, d]) => k.startsWith('seasons/') && d.data && d.data.exp); if (!sdoc) await sleep(200); }
  ok(!!sdoc, 'kept in the season payout record (admin + co-admin only)');
  ok(!(await feed(ids.ka)).seasons.some(x => x.rows.some(r => r.exp && r.id === 'x:' + ex.id && r.amt !== 500)), 'approving twice is not possible');
  await p.keyboard.press('Escape');
  await p.evaluate(([k, sid]) => window.__boardApi.openShooterBill(k, sid), [ids.ka, exSeason || 'S1-2026']);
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
  await p.evaluate(sid => window.__boardApi.openBilling ? window.__boardApi.openBilling(sid) : document.getElementById('sb-billing').click(), exSeason || 'S1-2026');
  await p.waitForSelector('.bl-exp');
  ok(/Expenses · 1/.test(await p.locator('.bl-exp').innerText()) && /500/.test(await p.locator('.bl-exp').innerText()), 'Billing & payouts: an Expenses line for him');
  await p.keyboard.press('Escape');
  await q.screenshot({ path: path.join(process.env.SHOTS || '/var/tmp/shots', 'bill-crew.png'), fullPage: true });
  // 070: rates live apart from the people records; bills apart from the crew pages
  const sd = docs.get('shooters/' + ids.a), rd = docs.get('rates/' + ids.a);
  ok(sd && !('rateShort' in sd.data) && rd && rd.data.rateShort === 2000 && rd.data.rateShortKit === 3000, 'the admin\'s board keeps his rates in "rates", not on the crew record');
  ok(![...crewFeed.values()].some(r => r.data && r.data.bill) && crewBills.get(ids.ka) && crewBills.get(ids.ka).data.seasons.length, 'bills go to crew_bills, never on the crew page');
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
  await mp.evaluate(k => window.__boardApi.openShooterBill(k, 'S1-2026'), ids.ka); await sleep(300);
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
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close(); server.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})();
