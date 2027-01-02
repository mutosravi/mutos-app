// Editors hand over finished work (27 Nov 2026, Ravi; supabase/047_job_handover.sql): Editor → Muto's approves → family.
// The file never passes through this Worker: the Worker opens a resumable Google Drive upload (as the studio Gmail, in
// "Muto's app photos / Families / <client> / Deliveries") and the editor's browser sends the file straight to Google in pieces.
//
// Routes (Authorization: Bearer <Supabase token>):
//   POST /api/deliver/begin   { job, name, mime, size }  → { id, upload_url }   (the assigned editor, or the admin / manager)
//   POST /api/deliver/done    { id, file }               → { ok }               (after the last piece; checks the file on Drive)
//   POST /api/deliver/peek    { id }                     → { url }              (a 2-hour link to watch the file, for review)
//   GET  /api/deliver/stream/<id>?e=&s=                                         (that link: streams from Drive, seeking works)
//   POST /api/deliver/open    { id }                     → { url }              (admin / manager: the file on Google Drive, shared with their Gmails)
//   POST /api/deliver/share   { job }                    → { link }             (admin / manager on Approve: "anyone with the link")
//   POST /api/deliver/folder       { delivery, client, path[] } → { id, sig, files, link }   (admin / manager: makes the folders, lists what is there)
//   POST /api/deliver/file         { delivery, folder, sig, name, mime, size } → { upload_url }
//   POST /api/deliver/folder-done  { delivery, files }    (counts what arrived)
//   POST /api/deliver/share-folder { delivery } → { link } (the family's link, "anyone with the link")
//   POST /api/deliver/sel-folder / sel-file / sel-done { job, … }   photo selection of a job (088): same as the three above, into
//        Muto's deliveries › client › Selected for editing › job; allowed by job_sel_info(job).can_set
// Nightly (after the backup): unshareExpired() turns sharing off for delivery files and folders past their "Download till" day.
import { whoIs, rpcAs, rowPatch, rowGet, serverHeaders, gdrive, folderFor, driveToken, hmac } from './photos.js';

const json = (o, status = 200) => Response.json(o, { status });
const sbBase = env => String(env.SUPABASE_URL).replace(/\/+$/, '');
const fileUrl = id => 'https://www.googleapis.com/drive/v3/files/' + encodeURIComponent(id);
const signKey = env => env.GDRIVE_CLIENT_SECRET || env.SUPABASE_SECRET_KEY;

async function sbGet(env, fetchFn, path) {
  const r = await fetchFn(sbBase(env) + '/rest/v1/' + path, { headers: serverHeaders(env) });
  if (!r.ok) throw new Error('database ' + r.status + ' ' + (await r.text()).slice(0, 160));
  return r.json();
}

export async function deliverApi(request, env, fetchFn = fetch) {
  const url = new URL(request.url), p = url.pathname.replace(/\/+$/, '');
  if (!env.SUPABASE_SECRET_KEY || !env.BACKUPS) return json({ error: 'The server is not set up for uploads yet.' }, 503);

  // the review link (no sign-in header: a <video> cannot send one; the link itself is signed and lasts 2 hours)
  const sm = p.match(/^\/api\/deliver\/stream\/([0-9a-f-]{36})$/i);
  if (sm && request.method === 'GET') {
    const e = url.searchParams.get('e') || '', s = url.searchParams.get('s') || '';
    if (!s || Number(e) < Date.now() || s !== await hmac(signKey(env), 'peek.' + sm[1] + '.' + e)) return json({ error: 'This preview link has expired. Open it again from the app.' }, 403);
    const row = await rowGet(env, fetchFn, sm[1]);
    if (!row || row.kind !== 'job' || !row.drive_id) return json({ error: 'Not found.' }, 404);
    const range = request.headers.get('Range');
    const r = await gdrive(env, fetchFn, fileUrl(row.drive_id) + '?alt=media', { headers: range ? { Range: range } : {} });
    if (!r.ok && r.status !== 206) return json({ error: r.status === 404 ? 'The file was deleted from Google Drive.' : 'Google Drive did not send the file (' + r.status + ').' }, r.status === 404 ? 404 : 502);
    const h = new Headers({ 'Content-Type': row.mime || r.headers.get('Content-Type') || 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store',
      'Content-Disposition': 'inline; filename="' + String(row.name || 'file').replace(/["\\\r\n]/g, '') + '"' });
    ['Content-Length', 'Content-Range'].forEach(k => { const v = r.headers.get(k); if (v) h.set(k, v); });
    return new Response(r.body, { status: r.status, headers: h });
  }

  const me = await whoIs(request, env, fetchFn);
  if (!me) return json({ error: 'Sign in again.' }, 401);
  const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {};

  if (p === '/api/deliver/begin' && request.method === 'POST') {
    try { await driveToken(env, fetchFn); } catch (e) { return json({ error: e.message }, 503); }
    const size = Number(body.size) || 0, mime = String(body.mime || '').toLowerCase() || 'application/octet-stream';
    const b = await rpcAs(env, fetchFn, me.token, 'job_upload_begin', { p_job: body.job, p_name: String(body.name || 'file').slice(0, 200), p_mime: mime, p_size: size });
    if (b.error) return json({ error: /job_upload_begin/.test(b.error) ? 'Run supabase/047_job_handover.sql in Supabase first.' : b.error }, 400);
    const folder = await folderFor(env, fetchFn, b.folder || ['Deliveries']);
    const origin = request.headers.get('Origin') || url.origin;
    const r = await gdrive(env, fetchFn, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size', {
      method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size), Origin: origin },
      body: JSON.stringify({ name: b.name, parents: [folder], description: 'Handed over by ' + me.email, appProperties: { mutos: b.id } }) });
    const at = r.headers.get('Location');
    if (!r.ok || !at) return json({ error: 'Google Drive did not accept the upload (' + r.status + ').' }, 502);
    return json({ id: b.id, upload_url: at });
  }

  if (p === '/api/deliver/done' && request.method === 'POST') {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.id || '')) || !body.file) return json({ error: 'Bad request.' }, 400);
    const row = await rowGet(env, fetchFn, body.id);
    if (!row || row.kind !== 'job' || row.by_email !== me.email) return json({ error: 'Unknown upload.' }, 404);
    if (row.status === 'ok') return json({ ok: true });
    const r = await gdrive(env, fetchFn, fileUrl(body.file) + '?fields=id,size,appProperties');
    const f = await r.json().catch(() => ({}));
    if (!r.ok || !f.appProperties || f.appProperties.mutos !== row.id) return json({ error: 'The file did not reach Google Drive. Try again.' }, 400);
    await rowPatch(env, fetchFn, row.id, { drive_id: f.id, status: 'ok', size: Number(f.size) || row.size });
    return json({ ok: true });
  }

  if (p === '/api/deliver/peek' && request.method === 'POST') {
    const chk = await rpcAs(env, fetchFn, me.token, 'job_file', { p_upload: body.id });
    if (chk.error || !chk.drive_id) return json({ error: chk.error || 'Not found.' }, 404);
    const e = String(Date.now() + 2 * 3600e3);
    return json({ url: '/api/deliver/stream/' + body.id + '?e=' + e + '&s=' + await hmac(signKey(env), 'peek.' + body.id + '.' + e), mime: chk.mime, name: chk.name });
  }

  // admin / manager review straight in Google Drive (1 Dec 2026, Ravi: "Drive links to preview videos … are very slow. Navigate them
  // directly to google drive only for the owner and manager"): the file is shared with the admin's and the managers' own Gmails
  // (reader, no e-mail sent, never "anyone with the link"), so Drive plays it from Google's servers instead of through the Worker
  if (p === '/api/deliver/open' && request.method === 'POST') {
    if (!['owner', 'manager'].includes(me.role)) return json({ error: 'Only the admin or the manager can open the work on Google Drive.' }, 403);
    if (!/^[0-9a-f-]{36}$/i.test(String(body.id || ''))) return json({ error: 'Bad request.' }, 400);
    const row = await rowGet(env, fetchFn, body.id);
    if (!row || row.kind !== 'job' || !row.drive_id) return json({ error: 'The file is not on Google Drive yet.' }, 404);
    try { await driveToken(env, fetchFn); } catch (e) { return json({ error: e.message }, 503); }
    const office = (await sbGet(env, fetchFn, 'members?select=email&role=in.(owner,coadmin,manager)')).map(m => String(m.email || '').toLowerCase()).filter(Boolean);
    const lr = await gdrive(env, fetchFn, fileUrl(row.drive_id) + '/permissions?fields=permissions(emailAddress,type)');
    const have = new Set(((await lr.json().catch(() => ({}))).permissions || []).map(x => String(x.emailAddress || '').toLowerCase()));
    await Promise.all(office.filter(m => !have.has(m)).map(m => gdrive(env, fetchFn, fileUrl(row.drive_id) + '/permissions?sendNotificationEmail=false',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'user', emailAddress: m }) }).catch(() => null)));
    return json({ url: 'https://drive.google.com/file/d/' + row.drive_id + '/view', account: me.email });
  }

  if (p === '/api/deliver/share' && request.method === 'POST') {
    if (!['owner', 'manager'].includes(me.role)) return json({ error: 'Only the admin or the manager can send work to a client.' }, 403);
    const [job] = await sbGet(env, fetchFn, 'work_jobs?select=id,hand_upload,review&id=eq.' + encodeURIComponent(body.job || ''));
    if (!job || !job.hand_upload) return json({ error: 'This job has no uploaded file.' }, 404);
    const row = await rowGet(env, fetchFn, job.hand_upload);
    if (!row || !row.drive_id) return json({ error: 'The file is not on Google Drive.' }, 404);
    const pr = await gdrive(env, fetchFn, fileUrl(row.drive_id) + '/permissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }) });
    if (!pr.ok) return json({ error: 'Google Drive did not share the file (' + pr.status + ').' }, 502);
    const f = await (await gdrive(env, fetchFn, fileUrl(row.drive_id) + '?fields=webViewLink')).json().catch(() => ({}));
    return json({ link: f.webViewLink || 'https://drive.google.com/file/d/' + row.drive_id + '/view' });
  }
  // ── Uploads from After shoot (10 Dec 2026, Ravi: "an upload option in after shoots of all clients which automatically creates
  // folders and subfolders in my google drive"). Admin / manager only. The files go from the browser straight to Google Drive,
  // into "Muto's deliveries / <client> / <service> / <the folders picked on the computer>". The folder tree is shared (as editor, no
  // e-mail) with the admin's and the managers' own Gmails, so it shows in their Drive under "Shared with me". The family gets the
  // folder only when someone taps "Share with the family" (supabase/062_delivery_upload.sql keeps folder_id on the service).
  if (['/api/deliver/folder', '/api/deliver/file', '/api/deliver/folder-done', '/api/deliver/share-folder'].includes(p) && request.method === 'POST') {
    if (!['owner', 'manager'].includes(me.role)) return json({ error: 'Only the admin or a manager can upload to the client\'s folder.' }, 403);
    if (!/^[0-9a-f-]{36}$/i.test(String(body.delivery || ''))) return json({ error: 'Bad request.' }, 400);
    let d; try { [d] = await sbGet(env, fetchFn, 'client_deliveries?select=*&id=eq.' + body.delivery); } catch (e) { return json({ error: e.message }, 502); }
    if (!d) return json({ error: 'This service is not saved. Tick it and Save in After shoot first.' }, 404);
    if (!('folder_id' in d)) return json({ error: 'Run supabase/062_delivery_upload.sql in Supabase first.' }, 400);
    try { await driveToken(env, fetchFn); } catch (e) { return json({ error: e.message }, 503); }
    const patchD = patch => fetchFn(sbBase(env) + '/rest/v1/client_deliveries?id=eq.' + d.id, { method: 'PATCH', headers: Object.assign(serverHeaders(env), { Prefer: 'return=minimal' }), body: JSON.stringify(patch) });
    const folderUrl = id => 'https://drive.google.com/drive/folders/' + id;

    if (p === '/api/deliver/folder') {
      const path = (Array.isArray(body.path) ? body.path : []).map(cleanName).filter(Boolean).slice(0, 12);
      let svc = d.folder_id && await liveFolder(env, fetchFn, d.folder_id) ? d.folder_id : null;
      if (!svc) {
        const top = await childFolder(env, fetchFn, 'root', "Muto's deliveries", async id => shareOffice(env, fetchFn, id));
        const client = await childFolder(env, fetchFn, top, cleanName(body.client) || cleanName(String(d.wedding_key).replace(/^[a-z]:/, '')) || 'Client', async () => shareOffice(env, fetchFn, top));
        svc = await childFolder(env, fetchFn, client, cleanName(d.title) || 'Service');
        await patchD({ folder_id: svc });
      }
      let at = svc; for (const name of path) at = await childFolder(env, fetchFn, at, name);
      if (['waiting', 'editing'].includes(d.status)) await patchD({ status: 'uploading' }).catch(() => null);   // 063: the client sees "Uploading" (refused quietly before 063)
      const files = []; let token = '';
      for (let i = 0; i < 20; i++) {   // what is already there (a second try skips the files that arrived)
        const q = "'" + at + "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'";
        const r = await (await gdrive(env, fetchFn, 'https://www.googleapis.com/drive/v3/files?pageSize=1000&fields=nextPageToken,files(name,size)&q=' + encodeURIComponent(q) + (token ? '&pageToken=' + encodeURIComponent(token) : ''))).json().catch(() => ({}));
        (r.files || []).forEach(f => files.push({ name: f.name, size: Number(f.size) || 0 }));
        if (!(token = r.nextPageToken)) break;
      }
      return json({ id: at, sig: await hmac(signKey(env), 'fold.' + d.id + '.' + at), files, link: folderUrl(svc) });
    }
    if (p === '/api/deliver/file') {
      const folder = String(body.folder || '');
      if (!body.sig || body.sig !== await hmac(signKey(env), 'fold.' + d.id + '.' + folder)) return json({ error: 'Start the upload again from After shoot.' }, 403);
      const size = Number(body.size) || 0, mime = String(body.mime || '').toLowerCase() || 'application/octet-stream';
      const origin = request.headers.get('Origin') || url.origin;
      const r = await gdrive(env, fetchFn, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size', {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size), Origin: origin },
        body: JSON.stringify({ name: String(body.name || 'file').slice(0, 250), parents: [folder], description: 'Uploaded by ' + me.email }) });
      const at = r.headers.get('Location');
      if (!r.ok || !at) return json({ error: r.status === 403 ? 'Google Drive is full or refused the file (403).' : 'Google Drive did not accept the upload (' + r.status + ').' }, 502);
      return json({ upload_url: at });
    }
    if (p === '/api/deliver/folder-done') {
      const n = Math.max(0, Math.min(1e6, Number(body.files) || 0));
      await patchD({ uploaded_at: new Date().toISOString(), upload_files: (Number(d.upload_files) || 0) + n });
      return json({ ok: true });
    }
    // share with the family: "anyone with the link" can view and download the service folder; the link goes on the family's page
    if (!d.folder_id) return json({ error: 'Nothing is uploaded for this service yet.' }, 404);
    const pr = await gdrive(env, fetchFn, fileUrl(d.folder_id) + '/permissions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }) });
    if (!pr.ok) return json({ error: pr.status === 404 ? 'The folder was deleted from Google Drive.' : 'Google Drive did not share the folder (' + pr.status + ').' }, 502);
    await patchD({ link: folderUrl(d.folder_id), shared: true, status: d.status === 'delivered' ? 'delivered' : 'ready' });
    return json({ link: folderUrl(d.folder_id) });
  }
  // ── Photo selection (088, 2 Jan 2027, Ravi): the selected photos of a job go from the browser straight to Google Drive, into
  // "Muto's deliveries / <client> / Selected for editing / <job>"; the editing job's editor downloads them with Download all. Who may
  // upload: the person the selection is assigned to (or the editor who selects himself), the admin, a manager (job_sel_info says so).
  if (['/api/deliver/sel-folder', '/api/deliver/sel-file', '/api/deliver/sel-done'].includes(p) && request.method === 'POST') {
    if (!/^[0-9a-f-]{36}$/i.test(String(body.job || ''))) return json({ error: 'Bad request.' }, 400);
    const info = await rpcAs(env, fetchFn, me.token, 'job_sel_info', { p_job: body.job });
    if (info.error) return json({ error: /job_sel_info/.test(info.error) ? 'Run supabase/088_photo_selection.sql in Supabase first.' : info.error }, 403);
    if (!info.can_set || !info.src) return json({ error: 'Only the person doing this selection, the admin or a manager can upload it.' }, 403);
    const src = info.src;
    try { await driveToken(env, fetchFn); } catch (e) { return json({ error: e.message }, 503); }
    if (p === '/api/deliver/sel-folder') {
      const path = (Array.isArray(body.path) ? body.path : []).map(cleanName).filter(Boolean).slice(0, 12);
      let root = info.folder && await liveFolder(env, fetchFn, info.folder) ? info.folder : null;
      if (!root) {
        const top = await childFolder(env, fetchFn, 'root', "Muto's deliveries", async id => shareOffice(env, fetchFn, id));
        const client = await childFolder(env, fetchFn, top, cleanName(info.client) || cleanName(String(info.wedding_key || '').replace(/^[a-z]:/, '')) || 'Client', async () => shareOffice(env, fetchFn, top));
        const sel = await childFolder(env, fetchFn, client, 'Selected for editing');
        root = await childFolder(env, fetchFn, sel, cleanName(info.src_title) || 'Photo selection');
        const r = await fetchFn(sbBase(env) + '/rest/v1/work_jobs?id=eq.' + src, { method: 'PATCH', headers: Object.assign(serverHeaders(env), { Prefer: 'return=minimal' }), body: JSON.stringify({ sel_folder: root }) });
        if (!r.ok) return json({ error: 'Could not save the folder on the job (' + r.status + ').' }, 502);
      }
      let at = root; for (const name of path) at = await childFolder(env, fetchFn, at, name);
      const files = []; let token = '';
      for (let i = 0; i < 20; i++) {
        const q = "'" + at + "' in parents and trashed = false and mimeType != 'application/vnd.google-apps.folder'";
        const r = await (await gdrive(env, fetchFn, 'https://www.googleapis.com/drive/v3/files?pageSize=1000&fields=nextPageToken,files(name,size)&q=' + encodeURIComponent(q) + (token ? '&pageToken=' + encodeURIComponent(token) : ''))).json().catch(() => ({}));
        (r.files || []).forEach(f => files.push({ name: f.name, size: Number(f.size) || 0 }));
        if (!(token = r.nextPageToken)) break;
      }
      return json({ id: at, sig: await hmac(signKey(env), 'sel.' + src + '.' + at), files, link: 'https://drive.google.com/drive/folders/' + root });
    }
    if (p === '/api/deliver/sel-file') {
      const folder = String(body.folder || '');
      if (!body.sig || body.sig !== await hmac(signKey(env), 'sel.' + src + '.' + folder)) return json({ error: 'Start the upload again from the job.' }, 403);
      const size = Number(body.size) || 0, mime = String(body.mime || '').toLowerCase() || 'application/octet-stream';
      const origin = request.headers.get('Origin') || url.origin;
      const r = await gdrive(env, fetchFn, 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size', {
        method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size), Origin: origin },
        body: JSON.stringify({ name: String(body.name || 'file').slice(0, 250), parents: [folder], description: 'Selected by ' + me.email }) });
      const loc = r.headers.get('Location');
      if (!r.ok || !loc) return json({ error: r.status === 403 ? 'Google Drive is full or refused the file (403).' : 'Google Drive did not accept the upload (' + r.status + ').' }, 502);
      return json({ upload_url: loc });
    }
    const d = await rpcAs(env, fetchFn, me.token, 'job_sel_set', { p_job: src, p_mode: 'drive', p_files: Math.max(0, Number(body.files) || 0), p_bytes: Math.max(0, Number(body.bytes) || 0), p_place: null, p_note: null });
    return d.error ? json({ error: d.error }, 400) : json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

// folder names as typed / picked: no line breaks, no leading dots, at most 100 letters
const cleanName = v => String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 100);
const qName = v => v.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
async function liveFolder(env, fetchFn, id) {
  const r = await gdrive(env, fetchFn, fileUrl(id) + '?fields=id,trashed');
  if (!r.ok) return false;
  const f = await r.json().catch(() => ({})); return !!f.id && !f.trashed;
}
// the folder <name> inside <parent> (made when missing; onNew runs once after making it). The app only sees folders it made itself.
async function childFolder(env, fetchFn, parent, name, onNew) {
  const q = "name = '" + qName(name) + "' and '" + parent + "' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false";
  const s = await (await gdrive(env, fetchFn, 'https://www.googleapis.com/drive/v3/files?fields=files(id)&q=' + encodeURIComponent(q))).json().catch(() => ({}));
  if (s.files && s.files[0]) return s.files[0].id;
  const r = await gdrive(env, fetchFn, 'https://www.googleapis.com/drive/v3/files?fields=id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder', parents: [parent] }) });
  const id = (await r.json().catch(() => ({}))).id;
  if (!id) throw new Error('Could not make the folder ' + name + ' on Google Drive (' + r.status + ').');
  if (onNew) await onNew(id).catch(() => null);
  return id;
}
// the admin's and the managers' own Gmails can open and arrange the uploads in their Drive (editor, no e-mail sent)
async function shareOffice(env, fetchFn, id) {
  const office = (await sbGet(env, fetchFn, 'members?select=email&role=in.(owner,coadmin,manager)')).map(m => String(m.email || '').toLowerCase()).filter(Boolean);
  const lr = await gdrive(env, fetchFn, fileUrl(id) + '/permissions?fields=permissions(emailAddress)');
  const have = new Set(((await lr.json().catch(() => ({}))).permissions || []).map(x => String(x.emailAddress || '').toLowerCase()));
  await Promise.all(office.filter(m => !have.has(m)).map(m => gdrive(env, fetchFn, fileUrl(id) + '/permissions?sendNotificationEmail=false',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'writer', type: 'user', emailAddress: m }) }).catch(() => null)));
}

// nightly: files past their "Download till" day are no longer shared (they stay in the studio's Drive)
export async function unshareExpired(env, fetchFn = fetch) {
  const today = new Date(Date.now() + 330 * 60e3).toISOString().slice(0, 10);
  let rows; try { rows = await sbGet(env, fetchFn, 'client_deliveries?select=id,upload&shared=is.true&upload=not.is.null&expires_on=lt.' + today); } catch (e) { return { error: e.message }; }
  try { (await sbGet(env, fetchFn, 'client_deliveries?select=id,folder_id&shared=is.true&folder_id=not.is.null&expires_on=lt.' + today)).forEach(r => { if (!rows.some(x => x.id === r.id)) rows.push(r); }); } catch (e) {}   // 062 not run yet: files only
  let done = 0, failed = 0;
  for (const d of rows) {
    try {
      if (d.folder_id) {   // an uploaded folder (062): the folder stops being shared
        const r = await gdrive(env, fetchFn, fileUrl(d.folder_id) + '/permissions/anyoneWithLink', { method: 'DELETE' });
        if (!r.ok && r.status !== 404) { failed++; continue; }
      }
      const up = d.upload && await rowGet(env, fetchFn, d.upload);
      if (up && up.drive_id) {
        const r = await gdrive(env, fetchFn, fileUrl(up.drive_id) + '/permissions/anyoneWithLink', { method: 'DELETE' });
        if (!r.ok && r.status !== 404) { failed++; continue; }
      }
      await fetchFn(sbBase(env) + '/rest/v1/client_deliveries?id=eq.' + d.id, { method: 'PATCH', headers: Object.assign(serverHeaders(env), { Prefer: 'return=minimal' }), body: JSON.stringify({ shared: false }) });
      done++;
    } catch (e) { failed++; }
  }
  return { unshared: done, failed };
}
