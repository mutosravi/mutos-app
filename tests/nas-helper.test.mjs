// The NAS helper itself (public/nas/helper.mjs) against a fake app on this machine: folders kept, a dropped connection resumed from
// the last byte (Range), a file Google blocks reported (not left half), files already there skipped, Pause asked from the app.
// Run: node tests/nas-helper.test.mjs
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const here = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nas-'));
const KEY = 'mnas_' + 'x'.repeat(43);
const body = (n, seed) => Buffer.alloc(n, seed);
const FILES = { a: ['IMG_1.JPG', 300000, 1], b: ['DJI_1.MP4', 900000, 2], q: ['BIG.MOV', 5000, 3] };
let queue = [], reports = [], hits = {}, dropB = true, wantPause = false, slow = 0;
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  let data = ''; for await (const ch of req) data += ch;
  const json = (o, s = 200) => { res.writeHead(s, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (u.pathname.startsWith('/api/nas/')) {
    if (req.headers.authorization !== 'Nas ' + KEY) return json({ error: 'This NAS key is not valid any more.' }, 401);
    const b = data ? JSON.parse(data) : {};
    if (u.pathname === '/api/nas/next') { const j = queue.shift(); return json(j ? j : { job: null }); }
    if (u.pathname === '/api/nas/progress') { reports.push(b); return json({ want: wantPause && !b.state ? 'pause' : null }); }
    if (u.pathname === '/api/nas/files') return json({ files: [] });
  }
  const fm = u.pathname.match(/^\/api\/dl\/file\/(\w)$/);
  if (fm) {
    const id = fm[1], [, size, seed] = FILES[id]; hits[id] = (hits[id] || []).concat(req.headers.range || 'full');
    if (id === 'q') return json({ error: 'Google has blocked downloads of this file for now because it was downloaded too many times. Try again in 24 hours, or ask the sender for a new copy.', hard: true }, 403);
    const all = body(size, seed), m = (req.headers.range || '').match(/bytes=(\d+)-/), from = m ? +m[1] : 0;
    res.writeHead(from ? 206 : 200, Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(size - from) }, from ? { 'Content-Range': 'bytes ' + from + '-' + (size - 1) + '/' + size } : {}));
    if (id === 'b' && dropB && !from) { dropB = false; res.write(all.subarray(0, 400000)); setTimeout(() => res.socket.destroy(), 50); return; }   // the connection drops half-way
    const part = all.subarray(from);
    if (slow) { for (let o = 0; o < part.length; o += 50000) { if (!res.writableEnded) res.write(part.subarray(o, o + 50000)); await new Promise(r => setTimeout(r, slow)); } return res.end(); }
    return res.end(part);
  }
  res.writeHead(404); res.end();
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const BASE = 'http://127.0.0.1:' + srv.address().port;
const file = (id, p) => ({ path: p, name: FILES[id][0], size: FILES[id][1], url: BASE + '/api/dl/file/' + id });
const until = async (fn, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };

const kid = spawn(process.execPath, [path.join(here, '../public/nas/helper.mjs')], { env: Object.assign({}, process.env, { NAS_KEY: KEY, MUTOS_URL: BASE, NAS_ROOT: root, NAS_IDLE_MS: '150' }) });
let out = ''; kid.stdout.on('data', d => { out += d; }); kid.stderr.on('data', d => { out += d; });

// 1. a download: two files (one in Drone/), one blocked by Google
queue.push({ job: { id: 'J1', name: 'Sharma Haldi (vendor)', path: 'Clients/Sharma', what: 'all' }, files: [file('a', []), file('b', ['Drone']), file('q', ['Drone'])] });
ok(await until(() => reports.some(r => r.id === 'J1' && r.state)), 'the helper took the download and finished it');
const fin = reports.filter(r => r.id === 'J1' && r.state).pop();
const base = path.join(root, 'Clients', 'Sharma', 'Sharma Haldi (vendor)');
const size = p => { try { return fs.statSync(p).size; } catch (e) { return -1; } };
ok(size(path.join(base, 'IMG_1.JPG')) === 300000 && size(path.join(base, 'Drone', 'DJI_1.MP4')) === 900000, 'saved on the NAS as Clients › Sharma › Sharma Haldi (vendor), with Drone/ kept');
ok(JSON.stringify(hits.b) === JSON.stringify(['full', 'bytes=400000-']), 'the dropped video went on from byte 400,000 (not from the start): ' + JSON.stringify(hits.b));
ok(fs.readFileSync(path.join(base, 'Drone', 'DJI_1.MP4')).equals(body(900000, 2)), 'and the file is whole and right');
ok(size(path.join(base, 'Drone', 'BIG.MOV')) === -1 && size(path.join(base, 'Drone', 'BIG.MOV.mutos-part')) === -1, 'the blocked file is not left on the NAS (not even half)');
ok(fin.state === 'part' && fin.done === 2 && fin.failed.length === 1 && /too many times/.test(fin.failed[0].why) && fin.failed[0].name === 'Drone/BIG.MOV', 'reported: 2 done, Drone/BIG.MOV did not come and why');
ok(fin.total === 1205000 && fin.count === 3 && fin.bytes >= 1200000, 'it reports files and bytes for the ⬇ panel');

// 2. again (Try the missing again): the two saved files are skipped
const before = { a: hits.a.length, b: hits.b.length };
queue.push({ job: { id: 'J2', name: 'Sharma Haldi (vendor)', path: 'Clients/Sharma', what: 'all' }, files: [file('a', []), file('b', ['Drone']), file('q', ['Drone'])] });
ok(await until(() => reports.some(r => r.id === 'J2' && r.state)), 'the second run finished');
const f2 = reports.filter(r => r.id === 'J2' && r.state).pop();
ok(hits.a.length === before.a && hits.b.length === before.b && f2.already === 2 && f2.done === 0, 'files already on the NAS with the same size are skipped (not downloaded again)');

// 3. Pause asked from the app while it downloads
slow = 900; wantPause = true; fs.rmSync(path.join(base, 'IMG_1.JPG'));
queue.push({ job: { id: 'J3', name: 'Sharma Haldi (vendor)', path: 'Clients/Sharma', what: 'photos' }, files: [file('a', [])] });
ok(await until(() => reports.some(r => r.id === 'J3' && r.state)), 'the paused run reported back');
const f3 = reports.filter(r => r.id === 'J3' && r.state).pop();
ok(f3.state === 'paused' && size(path.join(base, 'IMG_1.JPG')) === -1, 'Pause from the app: the helper stops, says "paused", and leaves no half file under the real name');
ok(size(path.join(base, 'IMG_1.JPG.mutos-part')) > 0, 'the part saved so far is kept, so Resume goes on from there');
// resume
wantPause = false; slow = 0;
queue.push({ job: { id: 'J4', name: 'Sharma Haldi (vendor)', path: 'Clients/Sharma', what: 'photos' }, files: [file('a', [])] });
ok(await until(() => reports.some(r => r.id === 'J4' && r.state)), 'resumed and finished');
ok(size(path.join(base, 'IMG_1.JPG')) === 300000 && /^bytes=\d+-$/.test(hits.a[hits.a.length - 1]) && fs.readFileSync(path.join(base, 'IMG_1.JPG')).equals(body(300000, 1)), 'Resume went on from the saved part (' + hits.a[hits.a.length - 1] + ') and the photo is whole');
ok(/started\. Saving into/.test(out), 'the helper says where it saves');
kid.kill(); srv.close(); fs.rmSync(root, { recursive: true, force: true });
console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
