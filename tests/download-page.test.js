// "Download all" in the browser (public/download.js, 11 Dec 2026): the folder tree is walked, saved into a folder on the computer
// (subfolders kept, files already there skipped on a second run, a dropped connection retried) or into ONE zip; photos / videos only.
// The Worker (/api/dl) is faked; the folder picker is the browser's private file system, the save window collects the zip.
// Run: node tests/download-page.test.js
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process'); const { chromium } = require('playwright');
(async () => {
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  // the service folder on "Drive": Raw data / IMG_1.JPG, Haldi / IMG_2.JPG, Haldi / C0001.MP4, Haldi / Candid / IMG_3.CR3
  const tree = { ROOT: { name: 'Raw data', folders: ['HALDI'], files: ['f1'] }, HALDI: { name: 'Haldi', folders: ['CANDID'], files: ['f2', 'v1'] }, CANDID: { name: 'Candid', folders: [], files: ['f3', 'bad'] } };
  const fileOf = { f1: ['IMG_1.JPG', 70000, 'image/jpeg'], f2: ['IMG_2.JPG', 50000, 'image/jpeg'], v1: ['C0001.MP4', 120000, 'video/mp4'], f3: ['IMG_3.CR3', 40000, 'image/x-canon-cr3'], bad: ['GONE.JPG', 100, 'image/jpeg'] };
  const bytes = id => Buffer.alloc(fileOf[id][1], id.charCodeAt(0) + id.length);
  const hits = {}; let dropOnce = new Set(['v1']), lists = 0, gone = true;
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1200, height: 900 } }), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('dialog', d => d.accept());
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await ctx.route('https://app.test/**', async route => {
    const rq = route.request(), u = new URL(rq.url());
    if (u.pathname === '/api/dl/list') {
      lists++; const body = JSON.parse(rq.postData() || '{}');
      if (rq.headers().authorization !== 'Bearer tok') return route.fulfill({ status: 401, json: { error: 'Sign in again.' } });
      const id = body.folder || 'ROOT', f = tree[id];
      if (body.folder && body.fsig !== 'sig-' + body.folder) return route.fulfill({ status: 403, json: { error: 'bad' } });
      return route.fulfill({ json: { src: 'a', name: f.name, folders: f.folders.map(x => ({ id: x, name: tree[x].name, sig: 'sig-' + x })), skipped: id === 'ROOT' ? [{ name: 'Notes', why: 'Google Docs file' }] : [],
        files: f.files.map(x => ({ name: fileOf[x][0], size: fileOf[x][1], mime: fileOf[x][2], url: '/api/dl/file/' + x })) } });
    }
    const fm = u.pathname.match(/^\/api\/dl\/file\/(\w+)$/);
    if (fm) {
      const id = fm[1]; hits[id] = (hits[id] || 0) + 1;
      if (id === 'bad' && gone) return route.fulfill({ status: 404, json: { error: 'This file is not on Google Drive any more.' } });
      if (dropOnce.has(id)) { dropOnce.delete(id); return route.abort('connectionreset'); }   // the connection drops: download.js tries again
      return route.fulfill({ status: 200, body: bytes(id), headers: { 'Content-Type': fileOf[id][2], 'Content-Length': String(fileOf[id][1]) } });
    }
    if (u.pathname === '/t.html') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><html><head><link rel="stylesheet" href="/app.css"></head><body><script src="/download.js"></script></body></html>' });
    const f = path.join(__dirname, '../public', u.pathname);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.js') ? 'text/javascript; charset=utf-8' : f.endsWith('.css') ? 'text/css' : 'text/html' });
  });
  await p.goto('https://app.test/t.html');
  await p.evaluate(() => {
    window.__c = { auth: { getSession: async () => ({ data: { session: { access_token: 'tok' } } }) } };
    // the folder picker → the browser's private file system (a real directory handle); the save window → bytes kept in memory
    window.showDirectoryPicker = async () => navigator.storage.getDirectory();
    window.__zip = [];
    window.showSaveFilePicker = async o => { window.__zipName = o.suggestedName; return { createWritable: async () => new WritableStream({ write(ch) { window.__zip.push(new Uint8Array(ch)); } }) }; };
    window.__open = () => MutosDownload.open({ c: window.__c, token: 'T', delivery: 'D', title: 'Raw data', link: 'https://drive.google.com/drive/folders/ROOT', toast: m => { window.__toast = m; } });
  });
  await p.evaluate(() => window.__open());
  await p.waitForSelector('#dl-folder');
  const segs = await p.$$eval('#dl-what [data-w]', bs => bs.map(b => b.dataset.w + ':' + b.querySelector('small').textContent));
  ok(segs.join('|') === 'all:5 · 280 KB|photos:4 · 160 KB|videos:1 · 120 KB', 'the whole tree is found: Everything / Only photos / Only videos with counts and sizes (' + segs.join('|') + ')');
  ok(await p.$eval('#dl-gd', a => a.href) === 'https://drive.google.com/drive/folders/ROOT' && /Google Docs/.test(await p.textContent('#mdl')), '"Open in Google Drive" stays; a Google Docs file is said to be left out');

  // 1. into a folder: subfolders kept, the dropped connection retried, the missing file reported
  await p.click('#dl-folder');
  await p.waitForSelector('#dl-again', { timeout: 30000 });
  const read = async () => p.evaluate(async () => {
    const out = {}; const walk = async (d, pre) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') await walk(h, pre + n + '/'); else out[pre + n] = (await h.getFile()).size; } };
    await walk(await navigator.storage.getDirectory(), ''); return out; });
  let got = await read();
  ok(got['Raw data/IMG_1.JPG'] === 70000 && got['Raw data/Haldi/IMG_2.JPG'] === 50000 && got['Raw data/Haldi/C0001.MP4'] === 120000 && got['Raw data/Haldi/Candid/IMG_3.CR3'] === 40000,
    'saved into "Raw data" with Haldi / Candid as they are on Drive: ' + Object.keys(got).join(', '));
  ok(hits.v1 === 2, 'the video whose connection dropped was fetched again and saved whole');
  ok(!('Raw data/Haldi/Candid/GONE.JPG' in got) && /1 did not download: GONE\.JPG/.test(await p.textContent('#dl-st')), 'a file Google cannot send is named, not saved as a broken file');
  // 2. again into the same folder: what is there is skipped, only the missing one is fetched
  gone = false; const before = Object.assign({}, hits);
  await p.click('#dl-again'); await p.click('#dl-folder');
  await p.waitForSelector('#dl-again', { timeout: 30000 });
  ok(['f1', 'f2', 'v1', 'f3'].every(k => hits[k] === before[k]) && hits.bad === before.bad + 1, 'started again: files already saved are skipped, only the missing one downloads');
  ok(/✓ Done: 1 files saved.*\(4 were there already\)/.test(await p.textContent('#dl-st')), 'says how many were already there: ' + (await p.textContent('#dl-st')).trim());

  // 3. one zip, only photos
  await p.click('#dl-again'); await p.click('#dl-what [data-w="photos"]'); await p.click('#dl-zip');
  await p.waitForSelector('#dl-again', { timeout: 30000 });
  const zipB64 = await p.evaluate(() => { const n = window.__zip.reduce((a, c) => a + c.length, 0), all = new Uint8Array(n); let o = 0; window.__zip.forEach(c => { all.set(c, o); o += c.length; }); let s = ''; for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000)); return btoa(s); });
  const zf = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mdl-')), 'z.zip'); fs.writeFileSync(zf, Buffer.from(zipB64, 'base64'));
  const listing = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); [print(i.filename, i.file_size) for i in z.infolist()]', zf]).toString().trim().split('\n');
  ok(listing[0] === 'None', 'the zip opens and every file checks out');
  ok(listing.slice(1).sort().join('|') === ['Raw data (photos)/Haldi/Candid/GONE.JPG 100', 'Raw data (photos)/Haldi/Candid/IMG_3.CR3 40000', 'Raw data (photos)/Haldi/IMG_2.JPG 50000', 'Raw data (photos)/IMG_1.JPG 70000'].join('|'),
    'only the photos, in one zip, folders kept: ' + listing.slice(1).join(', '));
  ok(await p.evaluate(() => window.__zipName) === 'Raw data (photos).zip' && /✓ Done/.test(await p.textContent('#dl-st')), 'named "Raw data (photos).zip"');
  // 4. a file Google cannot send while zipping: left out and named, the zip still opens
  gone = true; await p.evaluate(() => { window.__zip = []; });
  await p.click('#dl-again'); await p.click('#dl-what [data-w="all"]'); await p.click('#dl-zip');
  await p.waitForSelector('#dl-again', { timeout: 30000 });
  const z2 = await p.evaluate(() => { const n = window.__zip.reduce((a, c) => a + c.length, 0), all = new Uint8Array(n); let o = 0; window.__zip.forEach(c => { all.set(c, o); o += c.length; }); let s = ''; for (let i = 0; i < all.length; i += 0x8000) s += String.fromCharCode.apply(null, all.subarray(i, i + 0x8000)); return btoa(s); });
  fs.writeFileSync(zf, Buffer.from(z2, 'base64'));
  const l2 = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); [print(i.filename, i.file_size) for i in z.infolist()]', zf]).toString().trim().split('\n');
  ok(l2[0] === 'None' && l2.length === 5 && !l2.some(x => /GONE/.test(x)) && l2.some(x => /C0001\.MP4 120000/.test(x)), 'everything in one zip; the missing file left out, the zip still opens: ' + l2.slice(1).join(', '));
  ok(/4 files in the zip\. 1 did not download: GONE\.JPG\. Use Open in Google Drive/.test(await p.textContent('#dl-st')), 'and it is named: ' + (await p.textContent('#dl-st')).trim());
  ok(!errs.length, 'no page errors ' + errs.join(' '));

  // 5. a phone: no download in one go, Open in Google Drive stays
  const m = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true, isMobile: true }); const pm = await m.newPage();
  await m.route('https://app.test/**', r => { const u = new URL(r.request().url()); if (u.pathname === '/t.html') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body><script src="/download.js"></script></body>' }); return r.fulfill({ body: fs.readFileSync(path.join(__dirname, '../public', u.pathname)), contentType: 'text/javascript' }); });
  await pm.goto('https://app.test/t.html');
  await pm.evaluate(() => MutosDownload.open({ c: null, token: 'T', delivery: 'D', title: 'Raw data', link: 'https://drive.google.com/drive/folders/ROOT' }));
  ok(/works on a computer/.test(await pm.textContent('#mdl')) && await pm.$('#dl-gd') && !(await pm.$('#dl-folder')), 'on a phone: says to use a computer, Open in Google Drive stays');
  // 6. a browser without a save window (Safari, Firefox): the zip streams through the service worker as an ordinary download
  const http = require('http'), PUB = path.join(__dirname, '../public');
  const srv = http.createServer((q, r) => { const u = new URL(q.url, 'http://x');
    if (u.pathname === '/api/dl/list') { r.setHeader('Content-Type', 'application/json'); return r.end(JSON.stringify({ src: 'a', name: 'Raw', folders: [], skipped: [], files: [['A.JPG', 70000], ['B.MP4', 300000]].map(([n, z], i) => ({ name: n, size: z, mime: '', url: '/api/dl/file/' + i })) })); }
    const fm = u.pathname.match(/^\/api\/dl\/file\/(\d)$/); if (fm) { const z = fm[1] === '0' ? 70000 : 300000; r.setHeader('Content-Length', z); return r.end(Buffer.alloc(z, 65)); }
    if (u.pathname === '/t.html') { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return r.end('<!doctype html><body><script src="/download.js"></script></body>'); }
    const f = path.join(PUB, u.pathname); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); }
    r.setHeader('Content-Type', 'text/javascript; charset=utf-8'); r.end(fs.readFileSync(f)); });
  await new Promise(res => srv.listen(0, res));
  const sc = await b.newContext({ acceptDownloads: true }), ps = await sc.newPage();
  await ps.goto('http://localhost:' + srv.address().port + '/t.html');
  await ps.evaluate(() => { window.showSaveFilePicker = undefined; window.showDirectoryPicker = undefined; MutosDownload.open({ c: { auth: { getSession: async () => ({ data: { session: { access_token: 't' } } }) } }, token: 'T', delivery: 'D', title: 'Raw', link: '' }); });
  await ps.waitForSelector('#dl-zip');
  const [dl] = await Promise.all([ps.waitForEvent('download', { timeout: 20000 }), ps.click('#dl-zip')]);
  const dlp = await dl.path(); await ps.waitForSelector('#dl-again', { timeout: 20000 });
  const l3 = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(z.testzip()); [print(i.filename, i.file_size) for i in z.infolist()]', dlp]).toString().trim().split('\n');
  ok(!(await ps.$('#dl-folder')) && dl.suggestedFilename() === 'Raw.zip' && l3.join('|') === 'None|Raw/A.JPG 70000|Raw/B.MP4 300000', 'no save window: the zip comes as a normal download through the service worker (' + l3.slice(1).join(', ') + ')');
  srv.close();
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
