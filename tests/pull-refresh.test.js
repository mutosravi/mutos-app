// Pull down to refresh in the Home Screen app (26 Dec 2026, Ravi). public/config.js. Run: node tests/pull-refresh.test.js
const fs = require('fs'), path = require('path'); const { chromium, devices } = require('playwright');
process.chdir(path.resolve(__dirname, '..'));
const cfg = fs.readFileSync('public/config.js', 'utf8');
const page = (standalone, extra) => '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">' +
  '<div id="list" style="height:200px;overflow:auto"><div style="height:800px">list</div></div><input id="box"><div style="height:1600px">page</div>' + (extra || '') +
  '<script>' + (standalone ? 'window.MUTOS_TEST_STANDALONE = 1;' : '') + 'window.MUTOS_NAV = { reload: async () => { window.__reloads = (window.__reloads || 0) + 1; } };</script><script>' + cfg + '</script></body></html>';
(async () => {
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const b = await chromium.launch();
  const open = async (standalone, extra) => { const p = await (await b.newContext(devices['iPhone 13'])).newPage(); await p.setContent(page(standalone, extra)); p.cdp = await p.context().newCDPSession(p); return p; };
  const swipe = async (p, x, y, dy) => {
    const t = (type, yy) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y: yy }] });
    await t('touchStart', y); for (let i = 1; i <= 10; i++) await t('touchMove', y + dy * i / 10); await t('touchEnd', y + dy); await p.waitForTimeout(60);
  };
  const n = p => p.evaluate(() => window.__reloads || 0);
  let p = await open(true);
  await swipe(p, 200, 400, 200);
  ok(await n(p) === 1, 'at the top, pulling down far enough reloads (through the safe reload)');
  await p.waitForTimeout(1300);
  await swipe(p, 200, 400, 80); await p.waitForTimeout(300);
  ok(await n(p) === 1 && await p.evaluate(() => getComputedStyle(document.getElementById('mutos-ptr')).opacity) === '0', 'a short pull does nothing and the circle goes away');
  await p.evaluate(() => window.scrollTo(0, 300)); await swipe(p, 200, 400, 200);
  ok(await n(p) === 1, 'scrolled down the page: no reload (the page just scrolls)');
  await p.evaluate(() => window.scrollTo(0, 0)); await p.evaluate(() => { document.getElementById('list').scrollTop = 200; });
  await swipe(p, 100, 100, 200);
  ok(await n(p) === 1, 'a list scrolled down inside the page: pulling scrolls the list, no reload');
  await p.evaluate(() => document.getElementById('box').focus()); await swipe(p, 200, 400, 200);
  ok(await n(p) === 1, 'while typing in a box: no reload');
  p = await open(true, '<div class="sheet-bg"></div>'); await swipe(p, 200, 400, 200);
  ok(await n(p) === 0, 'a window is open: no reload');
  p = await open(false); await swipe(p, 200, 400, 200);
  ok(await n(p) === 0 && !(await p.$('#mutos-ptr')), 'in a browser tab (not the Home Screen app): left to the browser\'s own pull to refresh');
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
