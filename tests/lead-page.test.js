// The public lead page (29 Dec 2026, supabase/082_lead_page.sql, public/studio.html): portfolio by kind of work, packages
// ("Starting from"), Build your quote (estimate only, 30 % off Engagement / Sangeet / Reception with a Wedding, GST extra).
// Run: node tests/lead-page.test.js
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', 'public'), MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
const ITEMS = [
  { id: 'w1', name: 'Wedding (Standard)', tier: 'standard', category: 'Wedding', price: 180000, team: '2 Candid Photographers', deliverables: '1 Trailer video' },
  { id: 'f1', name: 'Engagement/Sangeet/Reception (Standard)', tier: 'standard', category: 'Function', price: 55000, club: 30 },
  { id: 's1', name: 'Short Event (Standard)', tier: 'standard', category: 'Short event', price: 15000, hours: 5, team: '1 Candid Photographer, 1 Cinematographer' },
  { id: 'w2', name: 'Wedding (Premium)', tier: 'premium', category: 'Wedding', price: 260000 },
  { id: 'f2', name: 'Engagement/Sangeet/Reception (Premium)', tier: 'premium', category: 'Function', price: 70000, club: 30 },
  { id: 's2', name: 'Short Event (Premium)', tier: 'premium', category: 'Short event', price: 24000 },
  { id: 'p1', name: 'Pre-wedding Film', tier: 'standard', category: 'Pre-wedding', price: 40000, deliverables: '4 Sessions' },
  { id: 'a1', name: 'Drone Service', tier: null, category: 'Add-on', price: 8000 },
  { id: 'al', name: 'Album 30 Sheets', tier: null, category: 'Album', price: 12000 }];
const POSTS = [
  { id: 'po1', kind: 'trailer', title: 'Devika & Sarthak', func: 'Wedding', place: 'Lucknow', video: 'https://youtu.be/dQw4w9WgXcQ', duration: '3:12', photos: [], pinned: true },
  { id: 'po2', kind: 'photos', title: 'Amrit & Stuti', func: 'Haldi', caption: 'Turmeric and laughter', photos: [{ src: '/icon-512.png' }, { src: '/icon-192.png' }, { src: '/icon-180.png' }] },
  { id: 'po3', kind: 'reel', title: 'Heema & Aditya', func: 'Sangeet', video: 'https://www.youtube.com/shorts/abcdefghijk', photos: [] }];
let sent = [], pings = 0;
function handle(d) {
  if (d.op === 'session') return null;
  if (d.op !== 'rpc') return { data: [], error: null };
  if (d.fn === 'web_page') return { data: { studio: { name: "Muto's Studio", phone: '8601668617', instagram: 'mutosstudio', bio: 'Wedding photography is a responsibility.', weddings: '500+', years: '12' }, items: ITEMS, posts: POSTS }, error: null };
  if (d.fn === 'web_enquiry') { sent.push(d.args.p); return { data: { ok: true, total: 233500 }, error: null }; }
  return { data: null, error: null };
}
const server = http.createServer((q, s) => {
  if (q.url.startsWith('/api/notify-lead')) { pings++; s.writeHead(200, { 'content-type': 'application/json' }); return s.end('{}'); }
  const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); return s.end(); }
  s.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s);
});
(async () => {
  await new Promise(r => server.listen(8815, r));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.exposeBinding('__mockCall', (src, d) => handle(d)); await ctx.addInitScript(MOCK);
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(String(e)));
  await p.route(/i\.ytimg\.com|youtube/, r => r.fulfill({ status: 204, body: '' }));
  await p.goto('http://localhost:8815/studio.html'); await p.waitForSelector('.prof');
  await p.screenshot({ path: (process.env.SHOTS || '.') + '/lead-feed.png', fullPage: true });
  const stats = await p.textContent('.stats');
  ok(/3\s*posts/.test(stats) && /500\+\s*weddings/.test(stats) && /12\s*years/.test(stats), 'profile: 3 posts · 500+ weddings · 12 years');
  const tabs = await p.$$eval('.tab', a => a.map(x => x.textContent));
  ok(tabs.join('|') === 'All|Trailers1|Reels1|Full videos|Photos1|Pre-weddings|Khat', 'tabs in the agreed order with counts: ' + tabs.join('|'));
  ok((await p.$$eval('.rows h2', a => a.map(x => x.textContent))).join('|') === 'Trailers|Reels|Photos', 'All: one row per kind that has posts');
  await p.click('.tab[data-cat="photos"]'); await p.waitForSelector('.grid.c3 .card');
  ok((await p.$$('.grid.c3 .card')).length === 1 && /Edited photographs/.test(await p.textContent('.one > p')), 'Photos tab: 3-column grid');
  await p.click('.tab[data-cat="khat"]'); ok(/coming soon/.test(await p.textContent('.one')), 'an empty kind says coming soon');
  await p.click('.tab[data-cat="photos"]'); await p.click('.grid .card'); await p.waitForSelector('.post');
  ok((await p.textContent('#count')) === '1 / 3' && /Turmeric/.test(await p.textContent('.post .cap')), 'a photos post: swipe through 1 / 3, caption');
  await p.goto('http://localhost:8815/studio.html#p/po1'); await p.waitForSelector('.post');
  ok(/youtube-nocookie\.com\/embed\/dQw4w9WgXcQ/.test(await p.getAttribute('.vid iframe', 'src')), 'a trailer plays from YouTube');
  await p.goto('http://localhost:8815/studio.html#packages'); await p.waitForSelector('.pk');
  let pk = await p.textContent('#view');
  ok(/from ₹1\.8L/.test(pk) && /30% off with a Wedding/.test(pk) && /GST extra/.test(pk) && !/₹1,80,000/.test(pk), 'packages: "Starting from" prices, clubbing note, GST extra');
  await p.click('.seg [data-tier="premium"]'); pk = await p.textContent('#view');
  ok(/from ₹2\.6L/.test(pk), 'Premium switch');
  await p.goto('http://localhost:8815/studio.html#quote'); await p.waitForSelector('#qf');
  ok((await p.getAttribute('[data-qtier="premium"]', 'aria-checked')) === 'true', 'the package picked on Packages carries into the quote');
  await p.click('[data-qtier="standard"]');
  for (const k of ['wedding', 'reception', 'haldi']) await p.click('[data-fn="' + k + '"]');
  let est = await p.textContent('.est');
  ok(/₹2,33,500/.test(est) && /Clubbed with Wedding · 30% off/.test(est) && /−₹16,500/.test(est), 'estimate: Wedding + Reception at 30 % off + Haldi = ₹2,33,500');
  await p.click('[data-fn="wedding"]'); est = await p.textContent('.est');
  ok(/₹70,000/.test(est) && /Add the Wedding to get 30%/.test(await p.textContent('#qf')), 'no Wedding: no discount, a hint to add it');
  await p.click('[data-fn="wedding"]'); await p.fill('[data-at="wedding"][data-f="date"]', '2027-02-10'); await p.click('[data-add="a1"]');
  ok(/Team\s*2 people: 1 candid photographer, 1 cinematographer/i.test(await p.textContent('.fn:has([data-fn="haldi"]) .sf')) && !(await p.$('.fn:has([data-fn="wedding"]) .sf')),
    'a short function shows its team (2 people) and a time slot; the Wedding does not');
  await p.fill('#q-name', 'Priya Sharma'); await p.fill('#q-phone', '9876543210'); await p.click('#q-send');
  ok(/Pick Morning or Evening for Haldi/.test(await p.textContent('#q-err')), 'Send without a time slot for Haldi says so');
  await p.click('[data-slot="haldi"][data-v="Evening"]');
  ok(/Evening · up to 5 hours/.test(await p.textContent('.fn:has([data-fn="haldi"]) .sf')), 'Evening picked · up to 5 hours of coverage');
  await p.fill('#q-name', ''); await p.fill('#q-phone', '');
  await p.screenshot({ path: (process.env.SHOTS || '.') + '/lead-quote.png', fullPage: true });
  ok(await p.isHidden('#topq'), 'no second Get a quote button on the quote page');
  await p.click('#q-send'); ok(/your name/.test(await p.textContent('#q-err')), 'Send without a name says why');
  await p.fill('#q-name', 'Priya Sharma'); await p.fill('#q-phone', '98765 43210'); await p.click('#q-send');
  await p.waitForSelector('.done');
  ok(sent.length === 1 && sent[0].phone === '9876543210' && sent[0].tier === 'standard' && sent[0].functions.map(f => f.event).join(',') === 'haldi,wedding,reception'
    && sent[0].functions[1].date === '2027-02-10' && sent[0].functions[0].slot === 'Evening' && sent[0].addons.join() === 'a1', 'Send: functions, date, add-ons and phone go to web_enquiry');
  ok(/Thank you, Priya/.test(await p.textContent('.done')) && /₹2,33,500 \+ GST/.test(await p.textContent('.done')) && /wa\.me\/918601668617/.test(await p.getAttribute('.done .wa', 'href')), 'thanks with the estimate and WhatsApp');
  await p.waitForTimeout(200); ok(pings === 1, 'the studio is pinged at once');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390), 'no sideways scroll on a phone');
  await p.screenshot({ path: (process.env.SHOTS || '.') + '/lead-page.png' });
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await browser.close(); server.close();
  console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
})();
