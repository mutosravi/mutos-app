// The office NAS downloads by itself (17 Dec 2026, Ravi: "How can I build a system to download directly on NAS?" … "NAS is in my
// office and I am at home" … Synology DS923+). "Send to NAS" in the Downloader puts a job in nas_jobs (067); the Muto's NAS helper
// (public/nas/helper.mjs, run by Container Manager on the NAS) asks here for work with its own key and reports progress.
// The helper only makes outgoing calls: nothing on the NAS is opened to the internet.
//
// Routes:
//   POST /api/nas/key      (admin)            → { key }  a new helper key (the old one stops working); only its SHA-256 is kept (KV nas:key)
//   GET  /api/nas/status   (admin / manager)  → { connected, seen, version, space }  (connected = a key exists; seen = the helper's last call)
//   POST /api/nas/next     (helper key)       → { job, files } | { job: null }   claims the oldest waiting job (or a running one whose helper went quiet)
//   POST /api/nas/files    (helper key)  { id } → { files }   a fresh list (signed file links last 24 hours) for a long job
//   POST /api/nas/progress (helper key)  { id, state?, bytes, done, already, count, total, failed, cur, speed, err? } → { want }
import { whoIs, serverHeaders } from './photos.js';
import { walkLink } from './download.js';

const json = (o, status = 200) => Response.json(o, { status });
const sbBase = env => String(env.SUPABASE_URL).replace(/\/+$/, '');
const SEEN_EVERY = 10 * 60000;
const QUIET = 3 * 60 * 1000;   // a running job whose helper has not reported for 3 minutes is handed out again
const sha = async t => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)))].map(b => b.toString(16).padStart(2, '0')).join('');
const okId = v => /^[0-9a-f-]{36}$/i.test(String(v || ''));

async function rest(env, fetchFn, path, init = {}) {
  const r = await fetchFn(sbBase(env) + '/rest/v1/' + path, Object.assign({}, init, { headers: Object.assign({}, serverHeaders(env), { 'Content-Type': 'application/json', Prefer: 'return=representation' }, init.headers || {}) }));
  const t = await r.text(); let d = null; try { d = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) throw new Error((d && (d.message || d.error)) || 'Database ' + r.status);
  return d;
}
const patch = (env, fetchFn, filter, row) => rest(env, fetchFn, 'nas_jobs?' + filter, { method: 'PATCH', body: JSON.stringify(row) });

async function helperOk(request, env) {
  const h = request.headers.get('Authorization') || '', key = h.startsWith('Nas ') ? h.slice(4).trim() : '';
  if (!key || key.length < 30 || !env.BACKUPS) return false;
  const want = await env.BACKUPS.get('nas:key');
  return !!want && want === await sha(key);
}
const absolute = (request, files) => { const base = new URL(request.url).origin; return files.map(f => ({ path: f.path, name: f.name, size: f.size, url: f.url.startsWith('/') ? base + f.url : f.url })); };

export async function nasApi(request, env, fetchFn = fetch) {
  const url = new URL(request.url), p = url.pathname.replace(/\/+$/, '');
  if (!env.SUPABASE_SECRET_KEY) return json({ error: 'The server is not set up yet.' }, 503);

  // ---------- the app (signed-in admin / manager) ----------
  if (p === '/api/nas/key' || p === '/api/nas/status') {
    const me = await whoIs(request, env, fetchFn);
    if (!me) return json({ error: 'Sign in again.' }, 401);
    if (p === '/api/nas/status') {
      if (!['owner', 'manager'].includes(me.role)) return json({ error: 'Only the admin or a manager.' }, 403);
      const [k, seen] = env.BACKUPS ? await Promise.all([env.BACKUPS.get('nas:key'), env.BACKUPS.get('nas:seen')]) : [null, null];
      let s = null; try { s = seen ? JSON.parse(seen) : null; } catch (e) {}
      return json({ connected: !!k, seen: s && s.at || null, version: s && s.version || null, space: s && s.space || null, folder: s && s.folder || null });
    }
    if (me.role !== 'owner') return json({ error: 'Only the admin connects the NAS.' }, 403);
    if (request.method !== 'POST') return json({ error: 'Not found' }, 404);
    if (!env.BACKUPS) return json({ error: 'The server has no storage for the key (KV BACKUPS).' }, 503);
    const raw = new Uint8Array(32); crypto.getRandomValues(raw);
    const key = 'mnas_' + btoa(String.fromCharCode(...raw)).replace(/[+/=]/g, c => ({ '+': '-', '/': '_', '=': '' })[c]);
    await env.BACKUPS.put('nas:key', await sha(key));
    await env.BACKUPS.delete('nas:seen');
    return json({ key });
  }

  // ---------- the helper on the NAS ----------
  if (!['/api/nas/next', '/api/nas/files', '/api/nas/progress'].includes(p) || request.method !== 'POST') return json({ error: 'Not found' }, 404);
  if (!await helperOk(request, env)) return json({ error: 'This NAS key is not valid any more. Make a new one in Muto\'s → Options → Downloader → Office NAS.' }, 401);
  const body = await request.json().catch(() => ({}));
  // 18 Dec 2026: the free Cloudflare plan allows 1,000 KV writes a day and the helper says hello every 30 s, so "last seen"
  // is written at most once every 10 minutes (or at once when the helper version / folder changes).
  if (body.hello) {
    const seen = { at: new Date().toISOString(), version: String(body.hello.version || '').slice(0, 20), space: body.hello.space || null, folder: String(body.hello.folder || '').slice(0, 200) };
    let was = null; try { was = JSON.parse(await env.BACKUPS.get('nas:seen') || 'null'); } catch (e) {}
    if (!was || Date.now() - Date.parse(was.at) >= SEEN_EVERY || was.version !== seen.version || was.folder !== seen.folder) await env.BACKUPS.put('nas:seen', JSON.stringify(seen));
  }

  if (p === '/api/nas/next') {
    const quiet = new Date(Date.now() - QUIET).toISOString();
    const rows = await rest(env, fetchFn, 'nas_jobs?select=id,link,name,what,path,state,beat_at&cleared=is.false&or=' + encodeURIComponent('(state.eq.queued,and(state.eq.run,beat_at.lt."' + quiet + '"))') + '&order=created_at.asc&limit=1');
    const j = rows && rows[0];
    if (!j) return json({ job: null });
    // claim it (only if nobody else did in between)
    const now = new Date().toISOString();
    const got = await patch(env, fetchFn, 'id=eq.' + j.id + '&state=eq.' + j.state + (j.state === 'run' ? '&beat_at=lt.' + encodeURIComponent(quiet) : ''), { state: 'run', want: null, beat_at: now, started_at: now, err: null });
    if (!got || !got.length) return json({ job: null, again: true });
    const w = await walkLink(env, fetchFn, j.link, j.what);
    if (w.error) { await patch(env, fetchFn, 'id=eq.' + j.id, { state: 'error', err: String(w.error).slice(0, 400), finished_at: now }); return json({ job: null, again: true }); }
    const files = absolute(request, w.files), total = files.reduce((a, f) => a + (f.size || 0), 0);
    await patch(env, fetchFn, 'id=eq.' + j.id, { count: files.length, total, bytes: 0, done: 0, already: 0, failed: [] });
    return json({ job: { id: j.id, name: j.name, path: j.path, what: j.what }, files, skipped: (w.skipped || []).length });
  }

  if (!okId(body.id)) return json({ error: 'Bad request.' }, 400);
  if (p === '/api/nas/files') {
    const rows = await rest(env, fetchFn, 'nas_jobs?select=link,what,state&id=eq.' + body.id);
    if (!rows || !rows[0] || rows[0].state !== 'run') return json({ error: 'This download is not running.' }, 409);
    const w = await walkLink(env, fetchFn, rows[0].link, rows[0].what);
    if (w.error) return json({ error: w.error }, 502);
    return json({ files: absolute(request, w.files) });
  }

  // progress: numbers, and the final state when it ends; the answer carries what the app asked for (pause / stop)
  const n = v => Math.max(0, Math.round(Number(v) || 0));
  const row = { beat_at: new Date().toISOString(), bytes: n(body.bytes), done: n(body.done), already: n(body.already), speed: n(body.speed), cur: body.cur ? String(body.cur).slice(0, 300) : null };
  if (body.count != null) row.count = n(body.count);
  if (body.total != null) row.total = n(body.total);
  if (Array.isArray(body.failed)) row.failed = body.failed.slice(0, 200).map(f => ({ name: String(f.name || '').slice(0, 300), why: String(f.why || '').slice(0, 300) }));
  if (['done', 'part', 'error', 'paused', 'stopped'].includes(body.state)) {
    Object.assign(row, { state: body.state, want: null, cur: null, speed: 0 });
    if (['done', 'part', 'error'].includes(body.state)) row.finished_at = row.beat_at;
    if (body.err) row.err = String(body.err).slice(0, 400);
  }
  const got = await patch(env, fetchFn, 'id=eq.' + body.id + '&state=eq.run', row);
  if (!got || !got.length) return json({ want: 'stop', gone: true });   // cleared, or handed to another run: this run stops
  return json({ want: got[0].want || null });
}
