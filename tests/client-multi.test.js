// One Gmail on two or more bookings (26 Dec 2026, supabase/078_client_list_dates.sql): the client's page opens on the booking with
// the next coming function (else the latest one) and shows the bookings as cards. Run: node tests/client-multi.test.js
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', 'public'), MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const day = o => new Date(Date.now() + 330 * 60000 + o * 864e5).toISOString().slice(0, 10);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const B = [
  { token: 't-old', title: 'Sharma wedding', first: day(-40), last: day(-38), next: null, functions: 2 },
  { token: 't-far', title: 'Gupta reception', first: day(30), last: day(30), next: day(30), functions: 1 },
  { token: 't-soon', title: 'Verma wedding', first: day(-1), last: day(4), next: day(2), functions: 3 }];
const fnsOf = t => [{ id: t + '-1', name: 'Function of ' + t, date: (B.find(b => b.token === t) || {}).first || day(1) }];
let opened = [];
function handle(email, d) {
  if (d.op === 'session') return email ? { email } : null;
  if (d.op !== 'rpc') return { data: [], error: null };
  if (d.fn === 'client_list') return { data: email === 'two@gmail.com' ? B : B.slice(0, 1).map(b => ({ token: b.token, title: b.title })), error: null };
  if (d.fn === 'client_after') return { data: { open: true, total: 100, paid: 100, deliveries: [
    { id: 'd1', title: 'Wedding trailer', status: 'waiting' }, { id: 'd2', title: 'Reel 1', status: 'editing' },
    { id: 'd3', title: 'Raw JPGs', status: 'delivered' }, { id: 'd6', title: 'Album selection', status: 'delivered', hidden: true }, { id: 'd4', title: 'Edited photos', status: 'uploading' },
    { id: 'd5', title: 'Full Video (Haldi)', status: 'ready', link: 'https://example.com/x', has_link: true }] }, error: null };
  if (d.fn === 'client_get') { opened.push(d.args.p_token); return { data: { title: (B.find(b => b.token === d.args.p_token) || {}).title, functions: fnsOf(d.args.p_token), answers: {} }, error: null }; }
  return { data: null, error: null };
}
const server = http.createServer((q, s) => { let p = decodeURIComponent(q.url.split('?')[0]); const f = path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); } s.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
(async () => {
  await new Promise(r => server.listen(8813, r));
  const browser = await chromium.launch();
  const as = async email => { const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } }); await ctx.exposeBinding('__mockCall', (src, d) => handle(email, d)); await ctx.addInitScript(MOCK); const pg = await ctx.newPage(); pg.errs = []; pg.on('pageerror', e => pg.errs.push(String(e))); return pg; };
  const p = await as('two@gmail.com');
  await p.goto('http://localhost:8813/client.html'); await p.waitForSelector('#pick .wp');
  ok(opened[0] === 't-soon', 'opens the booking with the next coming function (' + opened[0] + ')');
  const cards = await p.$$eval('#pick .wp', a => a.map(x => [x.querySelector('b').textContent, x.classList.contains('on'), x.textContent]));
  ok(cards.length === 3 && cards[0][0] === 'Verma wedding' && cards[0][1] && cards[1][0] === 'Gupta reception' && cards[2][0] === 'Sharma wedding', 'bookings as cards: coming soonest first, the one over last; the open one marked (' + cards.map(c => c[0]).join(', ') + ')');
  await p.screenshot({ path: (process.env.SHOTS || '.') + '/client-multi.png' });
  ok(/Next/.test(cards[0][2]) && /Over/.test(cards[2][2]), 'cards show "Next …" and "Over"');
  opened = []; await p.click('#pick .wp:has-text("Sharma wedding")'); await p.waitForFunction(() => /k=t-old/.test(location.search)); await p.waitForSelector('#pick .wp.on');
  ok(opened[0] === 't-old' && (await p.textContent('#pick .wp.on b')) === 'Sharma wedding', 'tapping a card opens that booking');
  B[1].next = null; B[2].next = null; opened = [];
  await p.goto('http://localhost:8813/client.html'); await p.waitForSelector('#pick .wp');
  ok(opened[0] === 't-far', 'all over: opens the latest booking (' + opened[0] + ')');
  const one = await as('one@gmail.com'); opened = [];
  await one.goto('http://localhost:8813/client.html'); await one.waitForFunction(() => document.querySelector('#list') && document.querySelector('#list').children.length > 0 || /function/i.test(document.body.textContent));
  ok(!(await one.$('#pick .wp')) && opened[0] === 't-old', 'a single booking: no cards, works as before (also without 078 dates)');
  { const q = await as('two@gmail.com'); await q.goto('http://localhost:8813/client.html'); await q.waitForSelector('.dls .dl', { state: 'attached' });
    const order = await q.$$eval('.dls .dl b', a => a.map(x => x.textContent));
    ok(order.join('|') === 'Full Video (Haldi)|Edited photos|Raw JPGs|Wedding trailer|Reel 1|Album selection' && /Team only/.test(await q.textContent('#dl-team')) && /2 of 5 ready/.test(await q.textContent('[data-open="deliv"]')), 'deliveries: ready, uploading, delivered first, then the rest; a team-only row (studio preview) sits apart under "Team only" and is not counted (' + order.join(', ') + ')'); }
  ok(!p.errs.length && !one.errs.length, 'no page errors ' + p.errs.concat(one.errs).join(' | '));
  await browser.close(); server.close();
  console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
})();
