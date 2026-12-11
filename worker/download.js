// "Download everything" for the family (11 Dec 2026, Ravi: "download it directly from app so he doesn't face that 2 GB splitting …
// I still want that option to open Google Drive"). Google Drive's own "Download" of a big folder cuts it into 2 GB zips; here the
// family's browser fetches each file through this Worker, one by one, and saves them into a folder on the computer (files and
// subfolders kept) or into ONE zip (public/download.js). Nothing is kept at Cloudflare: the bytes stream from Google to the browser.
//
// Which Google account reads the folder:
//   'a' = the studio Gmail the app uses (drive.file: sees what the app uploaded, e.g. After shoot → Upload),
//   's' = the service account (GOOGLE_SERVICE_ACCOUNT, read-only): sees a folder Muto's made by hand once that folder is shared
//         with the service account's email as Viewer (After shoot says so: /api/dl/probe).
//
// Routes:
//   POST /api/dl/list  { token, delivery, folder?, fsig? } → { src, name, folders [{ id, name, sig }], files [{ name, size, mime, url }], skipped [] }
//        (signed-in family Gmail of that wedding, or the studio; the service must show its link to them: open and not past "Download till")
//   GET  /api/dl/file/<id>?d=&r=&e=&s=&n=   one file, streamed from Google (Range works), signed for 24 hours
//   POST /api/dl/probe { delivery } → { ok, src, name, folder } | { ok: false, why, email }   (admin / manager: can the family download it?)
import { whoIs, rpcAs, serverHeaders, gdrive, hmac } from './photos.js';
import { parseServiceAccount, accessToken } from './google.js';

const json = (o, status = 200) => Response.json(o, { status });
const sbBase = env => String(env.SUPABASE_URL).replace(/\/+$/, '');
const API = 'https://www.googleapis.com/drive/v3/files';
const FOLDER = 'application/vnd.google-apps.folder';
const signKey = env => env.GDRIVE_CLIENT_SECRET || env.SUPABASE_SECRET_KEY;
const DAY = 24 * 3600 * 1000;
const okId = v => /^[A-Za-z0-9_-]{10,200}$/.test(String(v || ''));

// the Drive id in a link: a folder, or a single file
export function driveIdOf(link) {
  const s = String(link || '');
  if (!/^https:\/\/(drive|docs)\.google\.com\//i.test(s)) return null;
  let m = s.match(/\/folders\/([A-Za-z0-9_-]{10,})/); if (m) return { id: m[1], folder: true };
  m = s.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || s.match(/[?&]id=([A-Za-z0-9_-]{10,})/); if (m) return { id: m[1], folder: null };
  return null;
}

// a fetch to Google Drive as 'a' (studio Gmail) or 's' (service account)
async function as(env, fetchFn, src, url, init = {}) {
  if (src === 'a') return gdrive(env, fetchFn, url, init);
  if (!env.GOOGLE_SERVICE_ACCOUNT) return new Response('{}', { status: 404 });
  const t = await accessToken(parseServiceAccount(env.GOOGLE_SERVICE_ACCOUNT), fetchFn);
  return fetchFn(url, Object.assign({}, init, { headers: Object.assign({ Authorization: 'Bearer ' + t }, init.headers || {}) }));
}
const saEmail = env => { try { return env.GOOGLE_SERVICE_ACCOUNT ? parseServiceAccount(env.GOOGLE_SERVICE_ACCOUNT).client_email : null; } catch (e) { return null; } };

// where the service's files are: the folder the app uploaded into (062), the job's file (047), else the pasted link
async function rootOf(env, fetchFn, d) {
  if (d.folder_id && okId(d.folder_id)) return { id: d.folder_id, folder: true };
  const fromLink = driveIdOf(d.link);
  if (fromLink) return fromLink;
  if (d.upload) {
    const r = await fetchFn(sbBase(env) + '/rest/v1/uploads?select=drive_id&id=eq.' + encodeURIComponent(d.upload), { headers: serverHeaders(env) });
    const u = r.ok ? (await r.json())[0] : null;
    if (u && okId(u.drive_id)) return { id: u.drive_id, folder: false };
  }
  return null;
}
// which account can open it (the studio Gmail first)
async function reach(env, fetchFn, root) {
  for (const src of ['a', 's']) {
    let r; try { r = await as(env, fetchFn, src, API + '/' + root.id + '?supportsAllDrives=true&fields=id,name,mimeType,size,trashed'); } catch (e) { continue; }
    if (!r.ok) continue;
    const f = await r.json().catch(() => ({}));
    if (f.id && !f.trashed) return { src, name: f.name || '', folder: f.mimeType === FOLDER, size: Number(f.size) || 0, mime: f.mimeType };
  }
  return null;
}
async function fileLink(env, id, src, delivery, name) {
  const e = Date.now() + DAY;
  const s = await hmac(signKey(env), 'dlf.' + id + '.' + src + '.' + delivery + '.' + e);
  return '/api/dl/file/' + id + '?d=' + delivery + '&r=' + src + '&e=' + e + '&s=' + encodeURIComponent(s) + '&n=' + encodeURIComponent(name);
}
const isGoogleDoc = m => /^application\/vnd\.google-apps\./.test(m || '');

export async function downloadApi(request, env, fetchFn = fetch) {
  const url = new URL(request.url), p = url.pathname.replace(/\/+$/, '');
  if (!env.SUPABASE_SECRET_KEY) return json({ error: 'The server is not set up yet.' }, 503);

  // one file (no sign-in header: the link is signed, 24 hours)
  const fm = p.match(/^\/api\/dl\/file\/([A-Za-z0-9_-]{10,200})$/);
  if (fm && (request.method === 'GET' || request.method === 'HEAD')) {
    const q = url.searchParams, src = q.get('r'), d = q.get('d') || '', e = q.get('e') || '', s = q.get('s') || '';
    if (!['a', 's'].includes(src) || !/^[0-9a-f-]{36}$/i.test(d) || Number(e) < Date.now() || s !== await hmac(signKey(env), 'dlf.' + fm[1] + '.' + src + '.' + d + '.' + e))
      return json({ error: 'This download link has expired. Start the download again from the app.' }, 403);
    const range = request.headers.get('Range');
    const r = await as(env, fetchFn, src, API + '/' + fm[1] + '?alt=media&supportsAllDrives=true&acknowledgeAbuse=true', { headers: range ? { Range: range } : {} });
    if (!r.ok && r.status !== 206) return json({ error: r.status === 404 ? 'This file is not on Google Drive any more.' : 'Google Drive did not send the file (' + r.status + ').' }, r.status === 404 ? 404 : 502);
    const name = String(q.get('n') || 'file').replace(/[\r\n"\\]/g, '').slice(0, 250);
    const h = new Headers({ 'Content-Type': r.headers.get('Content-Type') || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment; filename="' + name.replace(/[^\x20-\x7e]/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(name) });
    ['Content-Length', 'Content-Range'].forEach(k => { const v = r.headers.get(k); if (v) h.set(k, v); });
    return new Response(request.method === 'HEAD' ? null : r.body, { status: r.status, headers: h });
  }

  const me = await whoIs(request, env, fetchFn);
  if (!me) return json({ error: 'Sign in again.' }, 401);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};
  const delivery = String(body.delivery || '');
  if (!/^[0-9a-f-]{36}$/i.test(delivery)) return json({ error: 'Bad request.' }, 400);
  const rows = await fetchFn(sbBase(env) + '/rest/v1/client_deliveries?select=*&id=eq.' + delivery, { headers: serverHeaders(env) });
  const d = rows.ok ? (await rows.json())[0] : null;
  if (!d) return json({ error: 'Unknown service.' }, 404);

  if (p === '/api/dl/probe' && request.method === 'POST') {
    if (!['owner', 'manager'].includes(me.role)) return json({ error: 'Only the admin or a manager.' }, 403);
    const root = await rootOf(env, fetchFn, d);
    if (!root) return json({ ok: false, why: d.link ? 'notdrive' : 'nolink' });
    const at = await reach(env, fetchFn, root);
    if (!at) return json({ ok: false, why: 'noaccess', email: saEmail(env) });
    return json({ ok: true, src: at.src, name: at.name, folder: at.folder });
  }

  if (p === '/api/dl/list' && request.method === 'POST') {
    // the same rule as the family's page: the service shows its link to this person (open, paid, not past "Download till")
    const ca = await rpcAs(env, fetchFn, me.token, 'client_after', { p_token: body.token });
    if (ca.error) return json({ error: ca.error }, 403);
    const mine = (ca.deliveries || []).find(x => x.id === delivery);
    if (!mine || !mine.link || mine.expired) return json({ error: mine && mine.expired ? 'This download link has ended. Call Muto\'s if you still need it.' : 'This download is not open yet.' }, 403);
    const root = await rootOf(env, fetchFn, d);
    if (!root) return json({ error: 'This service has no Google Drive folder to download. Use Open instead.' }, 404);

    let src, folder, name = '';
    if (body.folder) {   // a subfolder the list gave out earlier (signed, so only folders inside this service)
      src = body.src;
      if (!['a', 's'].includes(src) || !okId(body.folder) || body.fsig !== await hmac(signKey(env), 'dl.' + delivery + '.' + src + '.' + body.folder)) return json({ error: 'Start the download again.' }, 403);
      folder = body.folder;
    } else {
      const at = await reach(env, fetchFn, root);
      if (!at) return json({ error: 'This folder cannot be downloaded from the app yet. Use Open to download it from Google Drive, or ask Muto\'s.', why: 'noaccess' }, 403);
      src = at.src; name = at.name;
      if (!at.folder) return json({ src, name, folders: [], skipped: [], files: [{ name: at.name || 'file', size: at.size, mime: at.mime, url: await fileLink(env, root.id, src, delivery, at.name || 'file') }] });
      folder = root.id;
    }
    const folders = [], files = [], skipped = []; let page = '';
    for (let i = 0; i < 50; i++) {
      const q = "'" + folder + "' in parents and trashed = false";
      const r = await as(env, fetchFn, src, API + '?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true&orderBy=name&fields=nextPageToken,files(id,name,mimeType,size,modifiedTime)&q=' + encodeURIComponent(q) + (page ? '&pageToken=' + encodeURIComponent(page) : ''));
      if (!r.ok) return json({ error: 'Google Drive did not list the folder (' + r.status + ').' }, 502);
      const j = await r.json().catch(() => ({}));
      for (const f of j.files || []) {
        if (f.mimeType === FOLDER) folders.push({ id: f.id, name: f.name, sig: await hmac(signKey(env), 'dl.' + delivery + '.' + src + '.' + f.id) });
        else if (isGoogleDoc(f.mimeType)) skipped.push({ name: f.name, why: 'Google Docs file' });
        else files.push({ name: f.name, size: Number(f.size) || 0, mime: f.mimeType || '', mtime: f.modifiedTime || null, url: await fileLink(env, f.id, src, delivery, f.name) });
      }
      if (!(page = j.nextPageToken)) break;
    }
    return json({ src, name, folders, files, skipped });
  }
  return json({ error: 'Not found' }, 404);
}
