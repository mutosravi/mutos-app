// The board side of booking from the Sales desk (29 Nov 2026, Ravi; supabase/049_booking_to_board.sql): quoted-but-not-booked
// functions show as pencilled cards; a shoot whose booking was cancelled says so and can be kept.
// Run: node tests/booking-board.test.js <backup.json>
const path = require('path'), fs = require('fs'), http = require('http'); const { chromium } = require('playwright');
process.chdir(path.resolve(__dirname, '..'));
const ROOT = path.resolve('public'), OWNER = 'o@x.com', docs = new Map(), sleep = ms => new Promise(r => setTimeout(r, ms));
const bk = JSON.parse(fs.readFileSync(process.argv[2]));
bk.events.forEach(e => docs.set('events/' + e.id, { collection: 'events', id: e.id, data: e })); bk.shooters.forEach(e => docs.set('shooters/' + e.id, { collection: 'shooters', id: e.id, data: e })); bk.equipment.forEach(e => docs.set('gear/' + e.id, { collection: 'gear', id: e.id, data: e }));
(bk.assistants || []).forEach(e => docs.set('assistants/' + e.id, { collection: 'assistants', id: e.id, data: e }));
const day = n => new Date(Date.now() + 330 * 60000 + n * 864e5).toISOString().slice(0, 10);
docs.set('events/bk1', { collection: 'events', id: 'bk1', data: { id: 'bk1', name: 'Gupta Ring ceremony', wedding: 'Gupta', date: day(236), slot: 'Evening', coverage: '1+1', location: 'Clarks', status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [], bookedFrom: 'q-gupta', bookingCancelled: { doc: 'MTF2026-27300', why: 'Family postponed', at: '2026-11-29T10:00:00Z' } } });
const leadsT = new Map([['l1', { id: 'l1', status: 'contacted', next_follow: day(-1), assigned_to: OWNER }], ['l2', { id: 'l2', status: 'new', next_follow: null, assigned_to: OWNER }], ['l3', { id: 'l3', status: 'new', next_follow: day(5), assigned_to: OWNER }]]);
let pencils = [{ kind: 'lead', lead: 'l9', client: 'Kapoor', event: 'Haldi', date: day(235), slot: 'Morning', place: '', status: 'new' }, { kind: 'quote', doc: 'q-rao', number: 'MTF2026-27301', client: 'Rao', event: 'Wedding', date: day(235), slot: 'Evening', place: 'Taj Lucknow', till: day(14) }];
const members = new Map([[OWNER, { email: OWNER, role: 'owner' }]]);
function handle(d) {
  if (d.op === 'session') return { id: 'u1', email: OWNER, user_metadata: {} };
  if (d.op === 'rpc') return d.fn === 'sales_pencils' ? { data: pencils, error: null } : { data: null, error: { message: 'no rpc ' + d.fn } };
  const t = d.table === 'docs' ? docs : d.table === 'members' ? members : d.table === 'leads' ? leadsT : new Map();
  const match = r => d.filters.every(([op, c, v]) => op === 'eq' ? r[c] === v : op === 'in' ? v.includes(r[c]) : true);
  if (d.op === 'select') { let rows = [...t.values()].filter(match); if (d.range) rows = rows.slice(d.range[0], d.range[1] + 1); return { data: d.single ? rows[0] || null : rows, error: null }; }
  if (d.op === 'upsert') { d.rows.forEach(r => { if (d.table === 'docs') t.set(r.collection + '/' + r.id, r); }); return { data: null, error: null }; }
  return { data: null, error: null };
}
const server = http.createServer((q, s) => { const p = q.url.split('?')[0], f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html' }); s.end(fs.readFileSync(f)); });
(async () => {
  await new Promise(r => server.listen(8811, r));
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|cdn\.jsdelivr/, r => r.abort());
  await ctx.exposeBinding('__mockCall', (src, d) => handle(d)); await ctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8')); await ctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} });
  const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(String(e)));
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  await p.goto('http://localhost:8811/board.html#board'); await p.waitForFunction(() => window.__boardApi, null, { timeout: 20000 });
  const pc = '#sec-' + day(235) + ' .sb-pencil-card:not(.lead)', pl = '#sec-' + day(235) + ' .sb-pencil-card.lead';
  await p.waitForSelector(pc, { timeout: 10000 }).catch(() => {});
  ok(!!(await p.$(pc)), 'a quoted (not booked) function gets its date on the board with a pencilled card');
  const t = await p.textContent(pc);
  ok(/Quoted · not booked/.test(t) && /Rao · Wedding/.test(t) && /Evening · Taj Lucknow/.test(t) && /MTF2026-27301/.test(t) && /valid till/.test(t), 'it says Quoted · not booked, client · function, slot · venue, the quotation and its last day');
  ok(await p.getAttribute(pc + ' .sb-pencil-go', 'href') === '/sales.html?doc=q-rao', '"Open the quotation ›" goes to it on the Sales desk');
  await p.waitForSelector(pl, { timeout: 5000 }).catch(() => {});
  ok(!!(await p.$(pl)) && /Enquiry · not quoted yet/.test(await p.textContent(pl)) && /Kapoor · Haldi/.test(await p.textContent(pl)) && await p.getAttribute(pl + ' .sb-pencil-go', 'href') === '/sales.html?lead=l9', 'an enquiry with that date (no quotation yet): "✎ Enquiry · not quoted yet", Open the enquiry ›');
  ok(/✎ 1 enquiry/.test(await p.textContent('#sec-' + day(235) + ' .sb-date-count')), 'the date head counts it apart: "✎ 1 enquiry"');
  ok(/✎ 1 quoted/.test(await p.textContent('#sec-' + day(235) + ' .sb-date-count')) && /0 shoots/.test(await p.textContent('#sec-' + day(235) + ' .sb-date-count')), 'the date head: 0 shoots · ✎ 1 quoted (a pencil is not a shoot)');
  ok(!(await p.evaluate(() => window.__boardApi.state().events.some(e => /Rao/.test(e.name)))), 'nothing is added to the board\'s shoots (no crew, nobody blocked)');
  if (process.env.SHOTS) await (await p.$('#sec-' + day(235))).screenshot({ path: process.env.SHOTS + '/pencil-card.png', timeout: 8000, animations: 'disabled' }).catch(() => {});
  // a search hides the pencils
  // booked (or lost) → it leaves the board on the next read
  // Home → Needs you: follow-ups due (050)
  await p.goto('http://localhost:8811/board.html'); await p.waitForSelector('[data-need="leads"]', { timeout: 10000 }).catch(() => {});
  const nl = await p.$('[data-need="leads"]');
  ok(!!nl && /2/.test(await nl.textContent()) && /Follow-ups due/.test(await nl.textContent()) && /1 yours · enquiries to call back · 1 new/.test(await nl.textContent()), 'Home → Needs you: "2 Follow-ups due · 1 yours · enquiries to call back · 1 new" (the one next week is not counted)');
  await p.goto('http://localhost:8811/board.html#board'); await p.waitForFunction(() => window.__boardApi, null, { timeout: 20000 }); await p.waitForSelector(pc, { timeout: 10000 }).catch(() => {});
  pencils = []; await p.evaluate(() => window.MUTOS_PENCILS.load()); await sleep(300);
  ok(!(await p.$(pc)) && !(await p.$('#sec-' + day(235))), 'once booked or lost the pencil (and its empty date) is gone');
  // a booking cancelled after the shoot was on the board
  const ban = '#card-bk1 .sb-banner.booking';
  ok(!!(await p.$(ban)) && /Booking cancelled\? Quotation MTF2026-27300: Family postponed/.test(await p.textContent(ban)), 'a shoot whose booking was cancelled: "Booking cancelled? Quotation …: Family postponed" (not deleted by itself)');
  await p.click(ban + ' [data-action="keepbooking"]'); await sleep(600);
  ok(!(await p.$(ban)) && !(await p.evaluate(() => window.__boardApi.state().events.find(e => e.id === 'bk1').bookingCancelled)) && !docs.get('events/bk1').data.bookingCancelled && docs.get('events/bk1').data.bookedFrom === 'q-gupta', '"Keep the shoot": the warning goes and is saved; the shoot still knows its quotation');
  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 2).join(' | '));
  await b.close(); server.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
