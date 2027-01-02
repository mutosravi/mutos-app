// Uploads from After shoot (worker/deliver.js /api/deliver/folder|file|folder-done|share-folder, 062), fake Supabase / Google / KV.
// Run: node tests/delivery-upload.test.mjs
import { deliverApi, unshareExpired } from '../worker/deliver.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const SB = 'https://sb.test';
const kv = new Map([['gdrive:auth', JSON.stringify({ refresh: 'rt1', root: 'ROOT', account: 'studio@gmail.com' })]]);
const env = { SUPABASE_URL: SB, SUPABASE_PUBLISHABLE_KEY: 'pub', SUPABASE_SECRET_KEY: 'sb_secret_x', GDRIVE_CLIENT_ID: 'cid', GDRIVE_CLIENT_SECRET: 'csecret',
  BACKUPS: { get: async k => kv.has(k) ? kv.get(k) : null, put: async (k, v) => { kv.set(k, v); } } };
const users = { 'tok-nobody': ['nobody@x.com', 'staff'], 'tok-owner': ['o@x.com', 'owner'], 'tok-mgr': ['m@x.com', 'manager'], 'tok-sup': ['s@x.com', 'supervisor'], 'tok-ed': ['ed@x.com', 'staff'] };
const dels = [{ id: '11111111-1111-1111-1111-111111111111', wedding_key: 'w:sharma', title: 'Edited Photos', status: 'waiting', link: null, shared: false, folder_id: null, uploaded_at: null, upload_files: 0, expires_on: null }];
const D1 = dels[0].id;
const jobs = [{ id: '33333333-3333-3333-3333-333333333333', selector: 'ed@x.com', sel_folder: null }];
const drive = new Map(), perms = [], sessions = []; let n = 1;   // drive: id → { name, parent, folder, size, trashed }
const J = (o, s = 200, h = {}) => new Response(JSON.stringify(o), { status: s, headers: Object.assign({ 'Content-Type': 'application/json' }, h) });
const who = h => users[(h.get('Authorization') || '').slice(7)] || [];
const unq = v => v.replace(/\\'/g, "'").replace(/\\\\/g, '\\');
async function fakeFetch(u, init = {}) {
  u = String(u); const h = new Headers(init.headers || {}), m = init.method || 'GET';
  if (u === SB + '/auth/v1/user') return users[(h.get('Authorization') || '').slice(7)] ? J({ email: who(h)[0] }) : J({}, 401);
  if (u.startsWith(SB + '/rest/v1/members') && u.includes('role=in.')) return J([{ email: 'o@x.com' }, { email: 'm@x.com' }]);
  if (u.startsWith(SB + '/rest/v1/members')) { const e = decodeURIComponent(u.split('email=eq.')[1]); const r = Object.values(users).find(x => x[0] === e); return J(r ? [{ role: r[1] }] : []); }
  if (u.startsWith(SB + '/rest/v1/client_deliveries?select=*&id=eq.')) { const id = u.split('id=eq.')[1]; return J(dels.filter(d => d.id === id)); }
  if (u.startsWith(SB + '/rest/v1/client_deliveries?select=id,upload&')) return J([]);
  if (u.startsWith(SB + '/rest/v1/client_deliveries?select=id,folder_id&')) return J(dels.filter(d => d.shared && d.folder_id && d.expires_on && d.expires_on < '2026-12-10').map(d => ({ id: d.id, folder_id: d.folder_id })));
  if (u.startsWith(SB + '/rest/v1/client_deliveries?id=eq.') && m === 'PATCH') { Object.assign(dels.find(d => d.id === u.split('id=eq.')[1]), JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  // 088: photo selection (job_sel_info / job_sel_set as the signed-in person, the server writes sel_folder)
  if (u === SB + '/rest/v1/rpc/job_sel_info') { const b = JSON.parse(init.body), me = who(h)[0], j = jobs.find(x => x.id === b.p_job); if (!j) return J({ error: 'Unknown job.' });
    const can = ['o@x.com', 'm@x.com'].includes(me) || me === j.selector; return J(me === 'nobody@x.com' ? { error: 'Only the people on this job can see its selected photos.' } : { job: j.id, client: 'Kapoor', wedding_key: 'w:kapoor', src: j.id, src_title: 'Photo selection', folder: j.sel_folder, files: j.sel_files, can_set: can }); }
  if (u === SB + '/rest/v1/rpc/job_sel_set') { const b = JSON.parse(init.body), j = jobs.find(x => x.id === b.p_job); j.sel_files = (j.sel_files || 0) + b.p_files; j.sel_bytes = (j.sel_bytes || 0) + b.p_bytes; return J({ ok: true }); }
  if (u.startsWith(SB + '/rest/v1/work_jobs?id=eq.') && m === 'PATCH') { Object.assign(jobs.find(x => x.id === u.split('id=eq.')[1]), JSON.parse(init.body)); return new Response(null, { status: 204 }); }
  if (u === 'https://oauth2.googleapis.com/token') return J({ access_token: 'at', expires_in: 3600 });
  if (u.startsWith('https://www.googleapis.com/drive/v3/files?') && m === 'GET') {
    const q = decodeURIComponent(new URL(u).searchParams.get('q') || '');
    const nm = q.match(/^name = '((?:[^'\\]|\\.)*)' and '([^']+)' in parents and mimeType = 'application\/vnd\.google-apps\.folder'/);
    if (nm) { const name = unq(nm[1]); return J({ files: [...drive.entries()].filter(([, f]) => f.folder && !f.trashed && f.parent === nm[2] && f.name === name).map(([id]) => ({ id })) }); }
    const inP = q.match(/^'([^']+)' in parents/); if (inP) return J({ files: [...drive.values()].filter(f => !f.folder && !f.trashed && f.parent === inP[1]).map(f => ({ name: f.name, size: String(f.size) })) });
  }
  if (u === 'https://www.googleapis.com/drive/v3/files?fields=id' && m === 'POST') { const b = JSON.parse(init.body), id = 'FOLDER' + String(n++).padStart(4, '0'); drive.set(id, { name: b.name, parent: b.parents[0], folder: true }); return J({ id }); }
  if (u.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
    const b = JSON.parse(init.body); sessions.push({ meta: b, origin: h.get('Origin'), len: h.get('X-Upload-Content-Length') });
    return new Response(null, { status: 200, headers: { Location: 'https://up.test/s' + sessions.length } }); }
  const fm = u.match(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)(\/permissions(\/anyoneWithLink)?)?(\?.*)?$/);
  if (fm) { const f = drive.get(fm[1]);
    if (fm[2] && !fm[3] && m === 'GET') return J({ permissions: perms.filter(p => p.file === fm[1] && p.body && p.body.type === 'user').map(p => ({ emailAddress: p.body.emailAddress })) });
    if (fm[2] && m === 'POST') { perms.push({ file: fm[1], body: JSON.parse(init.body), quiet: /sendNotificationEmail=false/.test(u) }); return J({ id: 'p' }); }
    if (fm[3] && m === 'DELETE') { perms.push({ file: fm[1], removed: true }); return new Response(null, { status: 204 }); }
    if (!f) return J({}, 404);
    return J({ id: fm[1], trashed: !!f.trashed });
  }
  throw new Error('unexpected fetch ' + m + ' ' + u);
}
const req = (path, o = {}) => new Request('https://app.mutosstudio.com' + path, { method: 'POST',
  headers: Object.assign({ 'Content-Type': 'application/json', Origin: 'https://app.mutosstudio.com' }, o.tok ? { Authorization: 'Bearer ' + o.tok } : {}), body: JSON.stringify(o.body || {}) });
const call = async (path, o) => { const r = await deliverApi(req(path, o), env, fakeFetch); return { status: r.status, data: await r.json() }; };
const nameOf = id => (drive.get(id) || {}).name, pathOf = id => { const p = []; let x = id; while (drive.get(x)) { p.unshift(drive.get(x).name); x = drive.get(x).parent; } return [x].concat(p).join(' › '); };

let r = await call('/api/deliver/folder', { tok: 'tok-sup', body: { delivery: D1, client: 'Sharma', path: [] } });
ok(r.status === 403, 'the supervisor cannot upload to a family\'s folder');
r = await call('/api/deliver/folder', { tok: 'tok-owner', body: { delivery: '22222222-2222-2222-2222-222222222222', client: 'X', path: [] } });
ok(r.status === 404 && /Save/.test(r.data.error), 'an unsaved service: "Save first"');
r = await call('/api/deliver/folder', { tok: 'tok-owner', body: { delivery: D1, client: 'Sharma Wedding', path: ['Haldi', 'Candid'] } });
const candid = r.data.id;
ok(r.status === 200 && pathOf(candid) === "root › Muto's deliveries › Sharma Wedding › Edited Photos › Haldi › Candid", 'folders made: ' + pathOf(candid));
ok(dels[0].folder_id && nameOf(dels[0].folder_id) === 'Edited Photos' && r.data.link === 'https://drive.google.com/drive/folders/' + dels[0].folder_id, 'the service keeps its Drive folder; the link is the service folder');
const top = [...drive.entries()].find(([, f]) => f.name === "Muto's deliveries")[0];
ok(['o@x.com', 'm@x.com'].every(e => perms.some(p => p.file === top && p.body.emailAddress === e && p.body.role === 'writer' && p.quiet)), 'the top folder is shared with the admin and the manager (editor, no e-mail)');
ok(!dels[0].link && !dels[0].shared, 'nothing reaches the family yet (no link, not shared)');
ok(dels[0].status === 'uploading', 'the service turns "Uploading" when its upload starts (063)');
const before = drive.size;
r = await call('/api/deliver/folder', { tok: 'tok-mgr', body: { delivery: D1, client: 'Sharma Wedding', path: ['Haldi', 'Traditional'] } });
ok(r.status === 200 && drive.size === before + 1 && pathOf(r.data.id).endsWith('Edited Photos › Haldi › Traditional'), 'a second folder reuses Haldi: only "Traditional" is made (the manager can upload too)');
r = await call('/api/deliver/folder', { tok: 'tok-owner', body: { delivery: D1, client: 'Sharma Wedding', path: ['Haldi', 'Candid'] } });
ok(r.data.id === candid && drive.size === before + 1, 'the same folder again: nothing new is made');

// a file: signed folder only
drive.set('F1', { name: 'IMG_1.jpg', parent: candid, size: 5000 });
r = await call('/api/deliver/folder', { tok: 'tok-owner', body: { delivery: D1, client: 'Sharma Wedding', path: ['Haldi', 'Candid'] } });
ok(r.data.files.length === 1 && r.data.files[0].name === 'IMG_1.jpg' && r.data.files[0].size === 5000, 'what is already in the folder comes back (for skipping)');
const sig = r.data.sig;
r = await call('/api/deliver/file', { tok: 'tok-owner', body: { delivery: D1, folder: 'SOMEOTHER', sig, name: 'IMG_2.jpg', mime: 'image/jpeg', size: 4000 } });
ok(r.status === 403, 'a folder the app did not hand out is refused');
r = await call('/api/deliver/file', { tok: 'tok-owner', body: { delivery: D1, folder: candid, sig, name: 'IMG_2.jpg', mime: 'image/jpeg', size: 4000 } });
const s = sessions[sessions.length - 1];
ok(r.status === 200 && /^https:\/\/up\.test\//.test(r.data.upload_url) && s.meta.parents[0] === candid && s.meta.name === 'IMG_2.jpg' && s.origin === 'https://app.mutosstudio.com' && s.len === '4000', 'a file: a Google upload opened in that folder for this browser');
r = await call('/api/deliver/folder-done', { tok: 'tok-owner', body: { delivery: D1, files: 312 } });
r = await call('/api/deliver/folder-done', { tok: 'tok-owner', body: { delivery: D1, files: 8 } });
ok(dels[0].upload_files === 320 && dels[0].uploaded_at, 'the count of files sent adds up (320) and the time is kept');

// the service folder deleted in Drive → made again on the next upload
drive.get(dels[0].folder_id).trashed = true; const oldF = dels[0].folder_id;
r = await call('/api/deliver/folder', { tok: 'tok-owner', body: { delivery: D1, client: 'Sharma Wedding', path: [] } });
ok(dels[0].folder_id !== oldF && r.data.id === dels[0].folder_id && pathOf(r.data.id).endsWith('Sharma Wedding › Edited Photos'), 'the folder was deleted in Drive: a new one is made and kept');

// share with the family
r = await call('/api/deliver/share-folder', { tok: 'tok-sup', body: { delivery: D1 } });
ok(r.status === 403, 'the supervisor cannot share');
r = await call('/api/deliver/share-folder', { tok: 'tok-owner', body: { delivery: D1 } });
ok(r.status === 200 && dels[0].shared === true && dels[0].status === 'ready' && dels[0].link === 'https://drive.google.com/drive/folders/' + dels[0].folder_id &&
  perms.some(p => p.file === dels[0].folder_id && p.body.type === 'anyone' && p.body.role === 'reader'), 'Share with the family: anyone with the link can view, the link is on the family\'s page, Ready');

// nightly: past Download till → the folder is no longer shared
dels[0].expires_on = '2026-12-01';
const un = await unshareExpired(env, fakeFetch);
ok(un.unshared === 1 && perms.some(p => p.file === dels[0].folder_id && p.removed) && dels[0].shared === false, 'nightly: an expired folder stops being shared (it stays in Drive)');

// 088: the photos selected for editing go to Muto's deliveries › client › Selected for editing › job; the selector uploads
{ const JB = jobs[0].id;
  let r = await call('/api/deliver/sel-folder', { tok: 'tok-nobody', body: { job: JB, path: [] } });
  ok(r.status === 403, 'someone not on the job cannot upload its selection');
  r = await call('/api/deliver/sel-folder', { tok: 'tok-ed', body: { job: JB, path: ['Haldi'] } });
  const root = jobs[0].sel_folder;
  ok(r.status === 200 && root && pathOf(root) === "root › Muto's deliveries › Kapoor › Selected for editing › Photo selection" && pathOf(r.data.id).endsWith('Photo selection › Haldi'), 'the selector (an editor login) uploads: ' + pathOf(r.data.id));
  ok(r.data.link === 'https://drive.google.com/drive/folders/' + root, 'the job keeps the selection folder');
  r = await call('/api/deliver/sel-file', { tok: 'tok-ed', body: { job: JB, folder: 'OTHER', sig: r.data.sig, name: 'DSC1.ARW', mime: '', size: 50000000 } });
  ok(r.status === 403, 'a folder not handed out is refused');
  r = await call('/api/deliver/sel-folder', { tok: 'tok-ed', body: { job: JB, path: ['Haldi'] } });
  ok(jobs[0].sel_folder === root, 'a second upload uses the same folder');
  r = await call('/api/deliver/sel-file', { tok: 'tok-ed', body: { job: JB, folder: r.data.id, sig: r.data.sig, name: 'DSC1.ARW', mime: '', size: 50000000 } });
  ok(r.status === 200 && /^https:\/\/up\.test\//.test(r.data.upload_url) && sessions[sessions.length - 1].meta.name === 'DSC1.ARW', 'a RAW file: a Google upload opened in the selection folder');
  r = await call('/api/deliver/sel-done', { tok: 'tok-ed', body: { job: JB, files: 412, bytes: 20600000000 } });
  ok(r.status === 200 && jobs[0].sel_files === 412 && jobs[0].sel_bytes === 20600000000, 'the count is saved on the job (job_sel_set as the selector)');
}

console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
