// The office NAS routes (worker/nas.js): key, status, next (claims + reads the whole link), files, progress (pause / stop answers).
// Fake Supabase (members, nas_jobs), Google (token, Drive) and KV. Run: node tests/nas.test.mjs
import crypto from 'node:crypto';
import { nasApi } from '../worker/nas.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SB = 'https://sb.test';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = { type: 'service_account', client_email: 'reader@mutos.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
const kv = new Map(); let kvPuts = 0;
const env = { SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sb_secret_x', GDRIVE_CLIENT_SECRET: 'csecret', GOOGLE_SERVICE_ACCOUNT: JSON.stringify(sa),
  BACKUPS: { get: async k => kv.has(k) ? kv.get(k) : null, put: async (k, v) => { kvPuts++; kv.set(k, v); }, delete: async k => { kv.delete(k); } } };
const users = { 'tok-owner': ['o@x.com', 'owner'], 'tok-mgr': ['m@x.com', 'manager'], 'tok-crew': ['c@x.com', 'crew'] };
const drive = {
  VENDOR0001: { name: 'Sharma Haldi (vendor)', folder: true },
  VSUB000001: { name: 'Drone', folder: true, parent: 'VENDOR0001' },
  VF00000001: { name: 'DJI_0001.MP4', size: 800, parent: 'VSUB000001', mime: 'video/mp4' },
  VF00000002: { name: 'IMG_9.JPG', size: 300, parent: 'VENDOR0001', mime: 'image/jpeg' },
  VSHEET0001: { name: 'Shot list', parent: 'VENDOR0001', mime: 'application/vnd.google-apps.spreadsheet' } };
const jobs = [];
const J = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { 'Content-Type': 'application/json' } });
// a little PostgREST: the filters worker/nas.js uses
function match(row, q) {
  for (const [k, v] of q.entries()) {
    if (['select', 'order', 'limit'].includes(k)) continue;
    if (k === 'or') {
      const m = v.match(/^\(state\.eq\.queued,and\(state\.eq\.run,beat_at\.lt\."([^"]+)"\)\)$/);   // PostgREST: a timestamp in or() is quoted
      if (!(row.state === 'queued' || (row.state === 'run' && row.beat_at && row.beat_at < m[1]))) return false; continue;
    }
    const [op, ...rest] = v.split('.'), val = rest.join('.');
    if (op === 'eq' && String(row[k]) !== val) return false;
    if (op === 'is' && val === 'false' && row[k] !== false) return false;
    if (op === 'lt' && !(row[k] && row[k] < val)) return false;
  }
  return true;
}
async function fakeFetch(u, init = {}) {
  u = String(u); const h = new Headers(init.headers || {}), m = init.method || 'GET';
  if (u === SB + '/auth/v1/user') { const w = users[(h.get('Authorization') || '').slice(7)]; return w ? J({ email: w[0] }) : J({}, 401); }
  if (u.startsWith(SB + '/rest/v1/members')) { const e = decodeURIComponent(u.split('email=eq.')[1]); const r = Object.values(users).find(x => x[0] === e); return J(r ? [{ role: r[1] }] : []); }
  if (u.startsWith(SB + '/rest/v1/nas_jobs?')) {
    if (h.get('apikey') !== 'sb_secret_x' && !(h.get('Authorization') || '').includes('sb_secret_x')) return J({ message: 'no service key' }, 401);
    const q = new URLSearchParams(u.split('?')[1]);
    let rows = jobs.filter(r => match(r, q));
    if (m === 'GET') { rows = rows.sort((a, b) => a.created_at.localeCompare(b.created_at)); if (q.get('limit')) rows = rows.slice(0, +q.get('limit')); return J(rows.map(r => Object.assign({}, r))); }
    if (m === 'PATCH') { const ch = JSON.parse(init.body); rows.forEach(r => Object.assign(r, ch)); return J(rows.map(r => Object.assign({}, r))); }
  }
  if (u === 'https://oauth2.googleapis.com/token') return J({ access_token: 'sa-at', expires_in: 3600 });
  if (u.startsWith('https://www.googleapis.com/drive/v3/files?')) {
    const p = new URL(u).searchParams.get('q').match(/^'([^']+)' in parents/)[1];
    return J({ files: Object.entries(drive).filter(([, f]) => f.parent === p).map(([id, f]) => ({ id, name: f.name, mimeType: f.folder ? 'application/vnd.google-apps.folder' : f.mime, size: f.size != null ? String(f.size) : undefined })) });
  }
  const fm = u.match(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\?/);
  if (fm) { const f = drive[fm[1]]; if (!f) return J({ error: { code: 404 } }, 404); return J({ id: fm[1], name: f.name, mimeType: f.folder ? 'application/vnd.google-apps.folder' : f.mime, size: f.size != null ? String(f.size) : undefined }); }
  throw new Error('unexpected fetch ' + m + ' ' + u);
}
const call = async (path, o = {}) => {
  const r = await nasApi(new Request('https://app.mutosstudio.com' + path, { method: o.get ? 'GET' : 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, o.tok ? { Authorization: 'Bearer ' + o.tok } : {}, o.nas ? { Authorization: 'Nas ' + o.nas } : {}), body: o.get ? undefined : JSON.stringify(o.body || {}) }), env, fakeFetch);
  return { status: r.status, data: await r.json().catch(() => null) };
};
const job = (id, extra) => Object.assign({ id, link: 'https://drive.google.com/drive/folders/VENDOR0001', name: 'Sharma Haldi (vendor)', what: 'all', path: 'Clients/Sharma', state: 'queued', want: null, cleared: false, created_at: '2026-12-17T01:00:0' + jobs.length + 'Z', beat_at: null }, extra || {});

// key + status
let r = await call('/api/nas/status', { get: true, tok: 'tok-mgr' });
ok(r.status === 200 && r.data.connected === false, 'status: not connected before a key exists');
r = await call('/api/nas/key', { tok: 'tok-mgr' });
ok(r.status === 403, 'only the admin makes a NAS key');
r = await call('/api/nas/status', { get: true, tok: 'tok-crew' });
ok(r.status === 403, 'crew cannot see the NAS status');
r = await call('/api/nas/key', { tok: 'tok-owner' });
const key = r.data.key;
ok(r.status === 200 && /^mnas_[A-Za-z0-9_-]{40,}$/.test(key) && kv.get('nas:key') && kv.get('nas:key') !== key, 'the admin makes a key; only its hash is kept');
r = await call('/api/nas/next', { nas: 'mnas_wrongwrongwrongwrongwrongwrongwrong', body: {} });
ok(r.status === 401 && /not valid/.test(r.data.error), 'a wrong key is refused, in plain words');
r = await call('/api/nas/next', { body: {} });
ok(r.status === 401, 'no key: refused');

// next: nothing waiting
r = await call('/api/nas/next', { nas: key, body: { hello: { version: '1.0', space: { free: 4e12, total: 8e12 }, folder: "Muto's downloads" } } });
ok(r.status === 200 && r.data.job === null, 'nothing waiting: no job');
r = await call('/api/nas/status', { get: true, tok: 'tok-mgr' });
ok(r.data.connected && r.data.seen && r.data.version === '1.0' && r.data.space.free === 4e12 && r.data.folder === "Muto's downloads", 'status: connected, last seen, helper version, free space and folder name');
{ const before = kvPuts, h = { hello: { version: '1.0', space: { free: 4e12, total: 8e12 }, folder: "Muto's downloads" } };
  for (let i = 0; i < 20; i++) await call('/api/nas/next', { nas: key, body: h });
  ok(kvPuts === before, 'hellos every 30 s do not write KV each time (free plan: 1,000 writes a day)');
  await call('/api/nas/next', { nas: key, body: { hello: Object.assign({}, h.hello, { version: '1.1' }) } });
  ok(kvPuts === before + 1 && JSON.parse(kv.get('nas:seen')).version === '1.1', 'a new helper version is written at once');
  const old = JSON.parse(kv.get('nas:seen')); old.at = new Date(Date.now() - 11 * 60000).toISOString(); kv.set('nas:seen', JSON.stringify(old));
  await call('/api/nas/next', { nas: key, body: { hello: Object.assign({}, h.hello, { version: '1.1' }) } });
  ok(kvPuts === before + 2, '"last seen" is written again after 10 minutes'); }

// a job: claimed, the whole link read (subfolder kept, Google Sheet left out), absolute signed links
jobs.push(job('11111111-1111-1111-1111-111111111111'));
r = await call('/api/nas/next', { nas: key, body: {} });
const j1 = jobs[0];
ok(r.data.job && r.data.job.id === j1.id && r.data.job.path === 'Clients/Sharma' && j1.state === 'run' && j1.beat_at, 'the NAS claims the waiting download (state run)');
ok(r.data.files.length === 2 && r.data.files.some(f => f.name === 'DJI_0001.MP4' && f.path.join('/') === 'Drone') && r.data.files.every(f => /^https:\/\/app\.mutosstudio\.com\/api\/dl\/file\//.test(f.url)) && r.data.skipped === 1, 'it gets every file with its folder (Drone/…) and full signed links; the Sheet is left out');
ok(j1.count === 2 && j1.total === 1100, 'count and size saved for the app');
r = await call('/api/nas/next', { nas: key, body: {} });
ok(r.data.job === null, 'a running job is not handed out twice');

// progress, pause asked from the app
r = await call('/api/nas/progress', { nas: key, body: { id: j1.id, bytes: 300, done: 1, already: 0, speed: 1000, cur: 'IMG_9.JPG' } });
ok(r.data.want === null && j1.bytes === 300 && j1.done === 1 && j1.cur === 'IMG_9.JPG', 'progress is saved');
j1.want = 'pause';
r = await call('/api/nas/progress', { nas: key, body: { id: j1.id, bytes: 500, done: 1 } });
ok(r.data.want === 'pause', 'the app asked to pause: the answer says so');
r = await call('/api/nas/progress', { nas: key, body: { id: j1.id, bytes: 500, done: 1, state: 'paused' } });
ok(j1.state === 'paused' && j1.want === null && j1.speed === 0 && !j1.finished_at, 'the NAS paused: state paused, the ask cleared');
r = await call('/api/nas/progress', { nas: key, body: { id: j1.id, bytes: 600 } });
ok(r.data.want === 'stop' && r.data.gone, 'a report for a job that is not running any more: told to stop');

// resumed in the app; the helper dies mid-way → after 3 quiet minutes another run takes it
j1.state = 'queued';
r = await call('/api/nas/next', { nas: key, body: {} });
ok(r.data.job && j1.state === 'run', 'resumed: the NAS takes it again');
j1.beat_at = new Date(Date.now() - 4 * 60000).toISOString();
r = await call('/api/nas/next', { nas: key, body: {} });
ok(r.data.job && r.data.job.id === j1.id && Date.parse(j1.beat_at) > Date.now() - 5000, 'a run whose helper went quiet for 3 minutes is handed out again (power cut, restart)');
// a fresh list for a long job
r = await call('/api/nas/files', { nas: key, body: { id: j1.id } });
ok(r.status === 200 && r.data.files.length === 2, 'a fresh list of signed links for a long download');
// finished with one missing
r = await call('/api/nas/progress', { nas: key, body: { id: j1.id, bytes: 800, done: 1, already: 0, state: 'part', failed: [{ name: 'Drone/DJI_0001.MP4', why: 'Google has blocked downloads of this file for now' }] } });
ok(j1.state === 'part' && j1.finished_at && j1.failed.length === 1 && /blocked/.test(j1.failed[0].why), 'finished with one missing: state part, the file and why');

// a link the app cannot read → error on the job, the NAS goes on
jobs.push(job('22222222-2222-2222-2222-222222222222', { link: 'https://drive.google.com/drive/folders/PRIVATE001' }));
r = await call('/api/nas/next', { nas: key, body: {} });
ok(r.data.job === null && r.data.again && jobs[1].state === 'error' && /Anyone with the link/.test(jobs[1].err), 'a link not shared: the download says why (error), the NAS asks for the next one');
// a new key stops the old one
r = await call('/api/nas/key', { tok: 'tok-owner' });
const r2 = await call('/api/nas/next', { nas: key, body: {} });
ok(r2.status === 401 && kv.get('nas:seen') === undefined, 'a new key: the old one stops working, "last seen" starts again');

console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
