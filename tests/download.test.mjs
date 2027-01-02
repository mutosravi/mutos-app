// "Download all" for families (worker/download.js /api/dl/list|file|probe), fake Supabase / Google / KV.
// Run: node tests/download.test.mjs
import crypto from 'node:crypto';
import { downloadApi, driveIdOf, linkOf } from '../worker/download.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SB = 'https://sb.test';
const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const sa = { type: 'service_account', client_email: 'reader@mutos.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' };
const kv = new Map([['gdrive:auth', JSON.stringify({ refresh: 'rt1', root: 'ROOT', account: 'studio@gmail.com' })]]);
const env = { SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sb_secret_x', GDRIVE_CLIENT_ID: 'cid', GDRIVE_CLIENT_SECRET: 'csecret', GOOGLE_SERVICE_ACCOUNT: JSON.stringify(sa),
  BACKUPS: { get: async k => kv.has(k) ? kv.get(k) : null, put: async (k, v) => { kv.set(k, v); } } };
const users = { 'tok-mgr': ['m@x.com', 'manager'], 'tok-crew': ['c@x.com', 'crew'], 'tok-owner': ['o@x.com', 'owner'], 'tok-fam': ['fam@gmail.com', null], 'tok-other': ['x@gmail.com', null] };
const SELJOB = '55555555-5555-5555-5555-555555555555', MARKJOB = '66666666-6666-6666-6666-666666666666';
const A = '11111111-1111-1111-1111-111111111111', B = '22222222-2222-2222-2222-222222222222', C = '33333333-3333-3333-3333-333333333333', E = '44444444-4444-4444-4444-444444444444';
const dels = [
  { id: A, wedding_key: 'w:sharma', title: 'Raw JPGs', folder_id: 'APPFOLDER01', link: 'https://drive.google.com/drive/folders/APPFOLDER01', upload: null },   // uploaded by the app
  { id: B, wedding_key: 'w:sharma', title: 'Raw data', folder_id: null, link: 'https://drive.google.com/drive/folders/HANDMADE01?usp=sharing', upload: null },   // made by hand on Drive
  { id: C, wedding_key: 'w:sharma', title: 'Trailer', folder_id: null, link: 'https://youtu.be/abc', upload: null },
  { id: E, wedding_key: 'w:sharma', title: 'Full video', folder_id: null, link: 'https://drive.google.com/drive/folders/HANDMADE02', upload: null }];
// what client_after shows the family: A and B open; E past its Download till
const after = { 'tok-fam': { deliveries: [{ id: A, link: dels[0].link }, { id: B, link: dels[1].link }, { id: C, link: dels[2].link }, { id: E, link: null, expired: true }] },
  'tok-owner': { deliveries: dels.map(d => ({ id: d.id, link: d.link })) }, 'tok-other': { error: 'Not your booking.' } };
// Drive: who can see what ('a' = studio Gmail token "at", 's' = service account "sa-at")
const drive = {
  APPFOLDER01: { name: 'Raw JPGs', folder: true, by: ['a'] },
  SUB0000001: { name: 'Haldi', folder: true, parent: 'APPFOLDER01', by: ['a'] },
  P1000000001: { name: 'IMG_0001.JPG', size: 1000, parent: 'APPFOLDER01', by: ['a'], mime: 'image/jpeg' },
  P1000000002: { name: 'IMG_0002.JPG', size: 2000, parent: 'SUB0000001', by: ['a'], mime: 'image/jpeg' },
  V1000000001: { name: 'C0001.MP4', size: 3000, parent: 'SUB0000001', by: ['a'], mime: 'video/mp4' },
  DOC0000001: { name: 'Notes', parent: 'APPFOLDER01', by: ['a'], mime: 'application/vnd.google-apps.document' },
  HANDMADE01: { name: 'Raw data', folder: true, by: [] },   // not shared with the service account yet
  H100000001: { name: 'A.CR3', size: 500, parent: 'HANDMADE01', by: [], mime: 'image/x-canon-cr3' },
  // the Downloader: a vendor's folder shared "Anyone with the link" (older link with a resource key), and one not shared
  VENDOR0001: { name: 'Sharma Haldi (vendor)', folder: true, by: ['s'], key: 'RK-vendor' },
  VSUB000001: { name: 'Drone', folder: true, parent: 'VENDOR0001', by: ['s'], key: 'RK-sub' },
  VF00000001: { name: 'DJI_0001.MP4', size: 800, parent: 'VSUB000001', by: ['s'], mime: 'video/mp4', key: 'RK-file' },
  VF00000002: { name: 'IMG_9.JPG', size: 300, parent: 'VENDOR0001', by: ['s'], mime: 'image/jpeg' },
  VQUOTA0001: { name: 'BIG.MOV', size: 50, parent: 'VENDOR0001', by: ['s'], mime: 'video/quicktime', quota: true },
  VSHEET0001: { name: 'Shot list', parent: 'VENDOR0001', by: ['s'], mime: 'application/vnd.google-apps.spreadsheet' },
  PRIVATE001: { name: 'Private', folder: true, by: [] },
  ONEFILE001: { name: 'Teaser.mp4', size: 120, by: ['s'], mime: 'video/mp4' } };
// a file / folder with a resource key answers only when the header carries it (like Google)
const keyOk = (id, h) => { const f = drive[id]; return !f || !f.key || (h.get('X-Goog-Drive-Resource-Keys') || '') === id + '/' + f.key; };
const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: Object.assign({ 'Content-Type': 'application/json' }, h) });
const who = h => users[(h.get('Authorization') || '').slice(7)];
const srcOf = h => ({ 'Bearer at': 'a', 'Bearer sa-at': 's' })[h.get('Authorization')];
const seen = []; let tokens = { jwt: 0, refresh: 0 };
async function fakeFetch(u, init = {}) {
  u = String(u); const h = new Headers(init.headers || {}), m = init.method || 'GET';
  if (u === SB + '/auth/v1/user') return who(h) ? J({ email: who(h)[0] }) : J({}, 401);
  if (u.startsWith(SB + '/rest/v1/members')) { const e = decodeURIComponent(u.split('email=eq.')[1]); const r = Object.values(users).find(x => x[0] === e); return J(r && r[1] ? [{ role: r[1] }] : []); }
  if (u === SB + '/rest/v1/rpc/client_after') { const t = (h.get('Authorization') || '').slice(7), a = after[t]; return a && a.error ? J({ message: a.error }, 400) : J(a || {}); }
  if (u === SB + '/rest/v1/rpc/job_sel_info') { const t = (h.get('Authorization') || '').slice(7), b = JSON.parse(init.body);
    if (t === 'tok-other') return J({ error: 'Only the people on this job can see its selected photos.' });
    return J(b.p_job === SELJOB ? { job: SELJOB, src: SELJOB, folder: 'APPFOLDER01', files: 3 } : { job: b.p_job, src: b.p_job, folder: null, place: 'M 5 › Kapoor › Selected' }); }
  if (u.startsWith(SB + '/rest/v1/client_deliveries?select=*&id=eq.')) return J(dels.filter(d => d.id === u.split('id=eq.')[1]));
  if (u === 'https://oauth2.googleapis.com/token') { const jwt = /jwt-bearer/.test(String(init.body)); tokens[jwt ? 'jwt' : 'refresh']++; return J({ access_token: jwt ? 'sa-at' : 'at', expires_in: 3600 }); }
  const src = srcOf(h);
  if (u.startsWith('https://www.googleapis.com/drive/v3/files?') && m === 'GET') {
    const q = new URL(u).searchParams.get('q'), p = q.match(/^'([^']+)' in parents/)[1];
    if (!keyOk(p, h)) return J({ error: { code: 404 } }, 404);
    const list = Object.entries(drive).filter(([, f]) => f.parent === p && f.by.includes(src)).map(([id, f]) => ({ id, name: f.name, mimeType: f.folder ? 'application/vnd.google-apps.folder' : f.mime, resourceKey: f.key, size: f.size != null ? String(f.size) : undefined }));
    return J({ files: list });
  }
  const fm = u.match(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\?(.*)$/);
  if (fm) {
    const f = drive[fm[1]]; seen.push({ id: fm[1], src, range: h.get('Range') });
    if (!f || !f.by.includes(src) || !keyOk(fm[1], h)) return J({ error: { code: 404 } }, 404);
    if (/alt=media/.test(fm[2])) {
      if (f.quota) return J({ error: { code: 403, errors: [{ reason: 'downloadQuotaExceeded' }] } }, 403);
      const body = 'x'.repeat(f.size), rg = h.get('Range');
      if (rg) { const from = +rg.match(/bytes=(\d+)-/)[1]; return new Response(body.slice(from), { status: 206, headers: { 'Content-Type': f.mime, 'Content-Length': String(f.size - from), 'Content-Range': 'bytes ' + from + '-' + (f.size - 1) + '/' + f.size } }); }
      return new Response(body, { status: 200, headers: { 'Content-Type': f.mime, 'Content-Length': String(f.size) } });
    }
    return J({ id: fm[1], name: f.name, mimeType: f.folder ? 'application/vnd.google-apps.folder' : f.mime, resourceKey: f.key, size: f.size != null ? String(f.size) : undefined });
  }
  throw new Error('unexpected fetch ' + m + ' ' + u);
}
const call = async (path, o = {}) => {
  const r = await downloadApi(new Request('https://app.mutosstudio.com' + path, { method: o.get ? 'GET' : 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, o.tok ? { Authorization: 'Bearer ' + o.tok } : {}, o.headers || {}), body: o.get ? undefined : JSON.stringify(o.body || {}) }), env, fakeFetch);
  const t = await r.text(); let data = null; try { data = JSON.parse(t); } catch (e) {}
  return { status: r.status, data, text: t, headers: r.headers };
};

ok(driveIdOf('https://drive.google.com/drive/folders/HANDMADE01?usp=sharing').id === 'HANDMADE01' && driveIdOf('https://drive.google.com/drive/folders/HANDMADE01').folder, 'a folder link gives the folder id');
ok(driveIdOf('https://drive.google.com/file/d/FILE0000001/view').id === 'FILE0000001' && driveIdOf('https://drive.google.com/open?id=FILE0000002').id === 'FILE0000002', 'file links too');
ok(driveIdOf('https://youtu.be/abc') === null && driveIdOf('https://evil.com/drive/folders/XXXXXXXXXXXX') === null, 'other sites: no download');

let r = await call('/api/dl/list', { body: { token: 't', delivery: A } });
ok(r.status === 401, 'not signed in: refused');
r = await call('/api/dl/list', { tok: 'tok-other', body: { token: 't', delivery: A } });
ok(r.status === 403, 'someone not on the booking: refused (client_after says no)');
r = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: E } });
ok(r.status === 403 && /ended/.test(r.data.error), 'past Download till: refused, says it ended');
r = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: C } });
ok(r.status === 404, 'a YouTube link: nothing to download (Open only)');

r = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: A } });
ok(r.status === 200 && r.data.src === 'a' && r.data.name === 'Raw JPGs', 'the app\'s own upload folder: read with the studio Gmail');
ok(r.data.files.length === 1 && r.data.files[0].name === 'IMG_0001.JPG' && r.data.folders.length === 1 && r.data.folders[0].name === 'Haldi', 'top level: one file, one subfolder');
ok(r.data.skipped.length === 1 && /Google Docs/.test(r.data.skipped[0].why), 'a Google Docs file is left out (it cannot be downloaded as a file)');
const sub = r.data.folders[0], fileUrl = r.data.files[0].url;
let r2 = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: A, src: 'a', folder: 'HANDMADE01', fsig: sub.sig } });
ok(r2.status === 403, 'a folder id that was not handed out (wrong signature) is refused');
r2 = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: B, src: 'a', folder: sub.id, fsig: sub.sig } });
ok(r2.status === 403, 'a subfolder signature of one service does not work for another');
r2 = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: A, src: 'a', folder: sub.id, fsig: sub.sig } });
ok(r2.status === 200 && r2.data.files.map(f => f.name).join() === 'IMG_0002.JPG,C0001.MP4', 'the subfolder lists its files');

// one file, streamed; Range passes through
r = await call(fileUrl, { get: true });
ok(r.status === 200 && r.text.length === 1000 && /attachment/.test(r.headers.get('Content-Disposition')) && r.headers.get('Content-Length') === '1000', 'the file streams from Google as a download');
r = await call(fileUrl, { get: true, headers: { Range: 'bytes=400-' } });
ok(r.status === 206 && r.text.length === 600 && r.headers.get('Content-Range') === 'bytes 400-999/1000', 'Range works (a stopped file goes on from where it was)');
r = await call(fileUrl.replace(/&s=[^&]+/, '&s=bad'), { get: true });
ok(r.status === 403, 'a changed link is refused');
r = await call(fileUrl.replace(/P1000000001/, 'H100000001'), { get: true });
ok(r.status === 403, 'the signature is for that one file only');
const old = fileUrl.replace(/&e=\d+/, '&e=' + (Date.now() - 1000));
r = await call(old, { get: true });
ok(r.status === 403 && /expired/.test(r.data.error), 'an old link has expired');

// a folder made by hand: not readable until shared with the service account
r = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: B } });
ok(r.status === 403 && r.data.why === 'noaccess' && /Open/.test(r.data.error), 'a hand-made folder not shared with the app: says to use Open');
r = await call('/api/dl/probe', { tok: 'tok-fam', body: { delivery: B } });
ok(r.status === 403, 'the probe is for the admin / manager only');
r = await call('/api/dl/probe', { tok: 'tok-owner', body: { delivery: B } });
ok(r.status === 200 && r.data.ok === false && r.data.why === 'noaccess' && r.data.email === sa.client_email, 'After shoot: names the email to share the folder with');
drive.HANDMADE01.by = ['s']; drive.H100000001.by = ['s'];   // Ravi shares it with the service account as Viewer
r = await call('/api/dl/probe', { tok: 'tok-owner', body: { delivery: B } });
ok(r.data.ok === true && r.data.src === 's' && r.data.folder === true, 'after sharing: the probe says it works (service account)');
r = await call('/api/dl/list', { tok: 'tok-fam', body: { token: 't', delivery: B } });
ok(r.status === 200 && r.data.src === 's' && r.data.files[0].name === 'A.CR3', 'the family lists it through the service account');
r = await call(r.data.files[0].url, { get: true });
ok(r.status === 200 && r.text.length === 500 && seen[seen.length - 1].src === 's', 'and downloads through the service account');
r = await call('/api/dl/probe', { tok: 'tok-owner', body: { delivery: A } });
ok(r.data.ok && r.data.src === 'a', 'the app\'s own folder: the studio Gmail');
r = await call('/api/dl/probe', { tok: 'tok-owner', body: { delivery: C } });
ok(r.data.ok === false && r.data.why === 'notdrive', 'a YouTube link: not a Drive folder');

// ---------- the Downloader (/api/dl/link): any shared link, admin / manager ----------
ok(linkOf('https://drive.google.com/drive/folders/VENDOR0001?resourcekey=RK-vendor&usp=sharing').key === 'RK-vendor', 'a link\'s resource key is read');
r = await call('/api/dl/link', { tok: 'tok-crew', body: { link: 'https://drive.google.com/drive/folders/VENDOR0001' } });
ok(r.status === 403, 'Downloader: crew are refused');
r = await call('/api/dl/link', { tok: 'tok-mgr', body: { link: 'https://wetransfer.com/x' } });
ok(r.status === 400 && r.data.why === 'notdrive', 'not a Google Drive link: says so');
r = await call('/api/dl/link', { tok: 'tok-mgr', body: { link: 'https://drive.google.com/drive/folders/PRIVATE001' } });
ok(r.status === 403 && r.data.why === 'noaccess' && r.data.email === sa.client_email && /Anyone with the link/.test(r.data.error), 'a link not shared: names "Anyone with the link" and the app\'s email');
r = await call('/api/dl/link', { tok: 'tok-mgr', body: { link: 'https://drive.google.com/drive/folders/VENDOR0001?usp=sharing' } });
ok(r.status === 403, 'an old link without its resource key is not readable (as on Google)');
r = await call('/api/dl/link', { tok: 'tok-mgr', body: { link: 'https://drive.google.com/drive/folders/VENDOR0001?resourcekey=RK-vendor&usp=sharing' } });
ok(r.status === 200 && r.data.src === 's' && r.data.name === 'Sharma Haldi (vendor)', 'manager: a vendor\'s folder (Anyone with the link) opens through the service account');
ok(r.data.folders.length === 1 && r.data.folders[0].key === 'RK-sub' && r.data.files.map(f => f.name).join() === 'IMG_9.JPG,BIG.MOV' && r.data.skipped[0].name === 'Shot list', 'subfolder (with its key), files and the Google Sheet left out');
const vsub = r.data.folders[0], quotaUrl = r.data.files[1].url;
r2 = await call('/api/dl/link', { tok: 'tok-mgr', body: { src: 's', folder: vsub.id, key: vsub.key, fsig: 'bad' } });
ok(r2.status === 403, 'a subfolder with a wrong signature is refused');
r2 = await call('/api/dl/link', { tok: 'tok-mgr', body: { src: 's', folder: vsub.id, key: vsub.key, fsig: vsub.sig } });
ok(r2.status === 200 && r2.data.files[0].name === 'DJI_0001.MP4' && /&k=RK-file/.test(r2.data.files[0].url), 'the subfolder lists its file, with the file\'s own key');
r = await call(r2.data.files[0].url, { get: true });
ok(r.status === 200 && r.text.length === 800, 'that file downloads (its key goes to Google in the header)');
r = await call(r2.data.files[0].url.replace('&k=RK-file', '&k=RK-other'), { get: true });
ok(r.status === 403 && /expired/.test(r.data.error), 'a changed key breaks the signature');
r = await call(quotaUrl, { get: true });
ok(r.status === 403 && /too many times/.test(r.data.error) && r.data.hard === true, 'Google\'s download limit: said in plain words ("try again in 24 hours")');
r = await call('/api/dl/link', { tok: 'tok-owner', body: { link: 'https://drive.google.com/file/d/ONEFILE001/view?usp=sharing' } });
ok(r.status === 200 && r.data.single && r.data.files.length === 1 && r.data.files[0].name === 'Teaser.mp4', 'a link to one file: that file');
r = await call(r.data.files[0].url, { get: true });
ok(r.status === 200 && r.text.length === 120, 'and it downloads');

// 088: a job's selected photos: the editor downloads the app's folder; nobody else; a selection on a drive says where it is
{ let r = await call('/api/dl/list', { tok: 'tok-other', body: { job: SELJOB } });
  ok(r.status === 403, 'someone not on the job cannot list its selected photos');
  r = await call('/api/dl/list', { tok: 'tok-crew', body: { job: SELJOB } });
  ok(r.status === 200 && r.data.files.some(f => f.name === 'IMG_0001.JPG') && r.data.folders.some(f => f.name === 'Haldi'), 'the editor lists the selection folder (files and subfolders)');
  const sub = r.data.folders.find(f => f.name === 'Haldi');
  let r2 = await call('/api/dl/list', { tok: 'tok-crew', body: { job: SELJOB, folder: sub.id, fsig: 'bad' } });
  ok(r2.status === 403, 'a subfolder needs its signature');
  r2 = await call('/api/dl/list', { tok: 'tok-crew', body: { job: SELJOB, folder: sub.id, fsig: sub.sig } });
  ok(r2.status === 200 && r2.data.files.length === 2, 'its subfolder lists too');
  const f = await call(r.data.files.find(x => x.name === 'IMG_0001.JPG').url, { get: true });
  ok(f.status === 200 && f.text.length === 1000, 'a selected photo downloads');
  r = await call('/api/dl/list', { tok: 'tok-crew', body: { job: MARKJOB } });
  ok(r.status === 404 && /M 5 › Kapoor › Selected/.test(r.data.error), 'a selection marked on a drive: says where it is');
}

console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
