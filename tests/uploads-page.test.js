// Uploads page (public/uploads.html, 10 Dec 2026): a folder with subfolders goes to Drive with the same tree, hidden files left
// out, files already there skipped, pieces + pause / resume, the count reported. The Worker and Google are faked.
// Run: node tests/uploads-page.test.js
const path = require('path'), fs = require('fs'), os = require('os'); const { chromium } = require('playwright');
(async () => {
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mup-')), root = path.join(tmp, 'Haldi');
  const put = (rel, n) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(n, 7)); };
  put('IMG_1.jpg', 700 * 1024); put('Candid/IMG_2.jpg', 600 * 1024); put('Candid/IMG_3.jpg', 300 * 1024); put('Traditional/IMG_4.jpg', 900 * 1024);
  put('.DS_Store', 10); put('Candid/empty.jpg', 0);
  const DEL = '11111111-1111-1111-1111-111111111111';
  const folders = new Map([['SVC', { name: 'Edited Photos', parent: 'CLIENT' }]]), files = [], got = new Map(); let fseq = 1, slow = 0, done = [], putReqs = 0, statusQs = 0, bytesIn = 0, badOff = 0;
  const pathOf = id => { const p = []; let x = id; while (folders.get(x)) { p.unshift(folders.get(x).name); x = folders.get(x).parent; } return p.join('/'); };
  files.push({ name: 'IMG_3.jpg', size: 300 * 1024, parent: null });   // already on Drive (from an earlier try)
  const b = await chromium.launch(), ctx = await b.newContext(), p = await ctx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(String(e))); p.on('dialog', d => d.accept());
  await p.addInitScript(([DEL]) => {
    const rows = { members: [{ email: 'o@x.com', role: 'owner', person_key: null, display_name: 'Ravi' }], client_deliveries: [{ id: DEL, wedding_key: 'w:sharma wedding', title: 'Edited Photos', upload_files: 0 }] };
    const q = t => { const f = []; const o = { select: () => o, eq: (k, v) => { f.push([k, v]); return o; }, maybeSingle: async () => ({ data: (rows[t] || []).find(r => f.every(([k, v]) => r[k] === v)) || null, error: null }) }; return o; };
    window.__mutosTestClient = { auth: { getSession: async () => ({ data: { session: { access_token: 'tok', user: { email: 'o@x.com', user_metadata: {} } } } }), onAuthStateChange: () => ({}) }, from: q };
  }, [DEL]);
  await ctx.route('https://fonts.googleapis.com/**', r => r.fulfill({ body: '' }));
  await ctx.route('https://up.test/**', async route => {   // Google's resumable upload: pieces with Content-Range, 308 until the last
    const rq = route.request(), id = rq.url().split('/').pop(), cr = rq.headers()['content-range'] || '', s = got.get(id);
    const C = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Range', 'Access-Control-Allow-Headers': 'Content-Range, Content-Type', 'Access-Control-Allow-Methods': 'PUT' };   // as Google sends them
    const route0 = route; route = { fulfill: o => route0.fulfill(Object.assign({}, o, { headers: Object.assign({}, C, o.headers || {}) })).catch(() => {}) };
    if (rq.method() === 'OPTIONS') return route.fulfill({ status: 204 });
    if (slow) await new Promise(r => setTimeout(r, slow));
    const st = cr.match(/^bytes \*\/(\d+)$/), pc = cr.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
    if (st) { statusQs++; return route.fulfill({ status: s.n >= s.size ? 200 : 308, headers: s.n ? { Range: 'bytes=0-' + (s.n - 1) } : {}, body: s.n >= s.size ? JSON.stringify({ id: 'X' + id }) : '' }); }
    putReqs++;
    const a = +pc[1], z = +pc[2]; if (a !== s.n) { badOff++; return route.fulfill({ status: 400, body: 'bad offset ' + a + ' want ' + s.n }); }
    bytesIn += z - a + 1;
    s.n = z + 1;
    if (s.n >= s.size) { files.push({ name: s.name, size: s.size, parent: s.folder }); return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'X' + id }) }); }
    return route.fulfill({ status: 308, headers: { Range: 'bytes=0-' + (s.n - 1) } });
  });
  await ctx.route('https://app.test/**', async route => {
    const u = new URL(route.request().url());
    if (u.pathname.startsWith('/api/deliver/')) {
      const body = JSON.parse(route.request().postData() || '{}');
      if (u.pathname === '/api/deliver/folder') {
        let at = 'SVC'; for (const name of body.path) { let id = [...folders.entries()].find(([, f]) => f.parent === at && f.name === name); id = id ? id[0] : (folders.set('F' + fseq, { name, parent: at }), 'F' + fseq++); at = id; }
        if (pathOf(at) === 'Edited Photos/Haldi/Candid') files.forEach(f => { if (!f.parent) f.parent = at; });
        return route.fulfill({ json: { id: at, sig: 'sig-' + at, files: files.filter(f => f.parent === at).map(f => ({ name: f.name, size: f.size })), link: 'https://drive.google.com/drive/folders/SVC' } });
      }
      if (u.pathname === '/api/deliver/file') { if (body.sig !== 'sig-' + body.folder) return route.fulfill({ status: 403, json: { error: 'bad sig' } }); const id = 'u' + (got.size + 1); got.set(id, { n: 0, size: body.size, name: body.name, folder: body.folder }); return route.fulfill({ json: { upload_url: 'https://up.test/' + id } }); }
      if (u.pathname === '/api/deliver/folder-done') { done.push(body.files); return route.fulfill({ json: { ok: true } }); }
      return route.fulfill({ status: 404, json: { error: 'no' } });
    }
    const f = path.join(__dirname, '../public', u.pathname === '/' ? 'index.html' : u.pathname);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({ body: fs.readFileSync(f), contentType: f.endsWith('.js') ? 'text/javascript; charset=utf-8' : f.endsWith('.css') ? 'text/css' : 'text/html; charset=utf-8' });
  });
  await p.goto('https://app.test/uploads.html?d=' + DEL + '&c=' + encodeURIComponent('Sharma Wedding') + '&f=' + encodeURIComponent('Haldi|Wedding'));
  await p.waitForSelector('#nb-dir');
  ok(/Muto's deliveries › Sharma Wedding › Edited Photos/.test(await p.textContent('#nb .crumb')) && await p.$$eval('#nb-fns option', o => o.map(x => x.value).join()) === 'Haldi,Wedding', 'opened from After shoot: client › service, the functions offered as folder names');
  await p.evaluate(() => { window.MutosDeliver.CHUNK = 256 * 1024; });
  await p.setInputFiles('#pick-dir', root);
  await p.waitForSelector('#nb-go');
  const sum = await p.textContent('#nb-sum');
  ok(/4 files/.test(sum) && /2 hidden or empty files left out/.test(sum) && /Folders: Haldi/.test(sum), 'a folder picked: 4 files, .DS_Store and the empty file left out (' + sum.replace(/\s+/g, ' ').trim() + ')');
  slow = 120;
  await p.click('#nb-go');
  await p.waitForFunction(() => window.__mutosUploading === 1 && /Uploading/.test(document.getElementById('jobs').textContent));
  ok(await p.evaluate(() => window.top.__mutosUploading) === 1 && /⬆ Uploading/.test(await p.title()), 'while uploading: the page says so (title) and tells the app (__mutosUploading)');
  await p.click('.uj-pause'); await p.waitForFunction(() => /Paused/.test(document.getElementById('jobs').textContent));
  await p.waitForTimeout(500); const at = putReqs; await p.waitForTimeout(600);
  ok(putReqs === at && await p.evaluate(() => window.__mutosUploading) === 0, 'Pause: nothing more is sent');
  slow = 0; await p.click('.uj-resume');
  await p.waitForFunction(() => /Done/.test(document.getElementById('jobs').textContent), null, { timeout: 30000 }).catch(async e => { console.log('JOBS:', await p.textContent('#jobs'), putReqs, statusQs, await p.evaluate(() => JSON.stringify(window.__dbg || null))); throw e; });
  const tree = files.filter(f => f.parent).map(f => pathOf(f.parent) + '/' + f.name + ':' + f.size).sort();
  ok(JSON.stringify(tree) === JSON.stringify(['Edited Photos/Haldi/Candid/IMG_2.jpg:614400', 'Edited Photos/Haldi/Candid/IMG_3.jpg:307200', 'Edited Photos/Haldi/IMG_1.jpg:716800', 'Edited Photos/Haldi/Traditional/IMG_4.jpg:921600']),
    'on Drive with the same tree: ' + tree.join(', '));
  ok(files.filter(f => f.name === 'IMG_3.jpg').length === 1 && /1 already on Drive/.test(await p.textContent('#jobs')), 'IMG_3 was already there (same name and size): skipped, not sent twice');
  ok(putReqs >= 8 && !badOff && bytesIn === (700 + 600 + 900) * 1024, 'big files went in pieces; after the pause each went on from its last confirmed piece: no byte sent twice (' + putReqs + ' pieces)');
  ok(done.join() === '3' && await p.evaluate(() => window.__mutosUploading) === 0 && !/Uploading/.test(await p.title()), 'finished: 3 new files counted on the service; the app is told nothing is uploading');
  ok(await p.getAttribute('.uj-open', 'href') === 'https://drive.google.com/drive/folders/SVC', '"Open in Google Drive" opens the service folder');
  // the Uploads tab is told about another service without reloading
  await p.evaluate(DEL => window.postMessage({ mutosUpload: '?d=' + DEL + '&c=Sharma%20Wedding' }, location.origin), DEL);
  await p.waitForSelector('#nb-dir');
  ok((await p.$$('.uj')).length === 1, 'another upload is added on the same page; the finished one stays listed');
  ok(!errs.length, 'no page errors ' + errs.join(' | '));
  await b.close(); console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
