// Muto's NAS helper (17 Dec 2026). Runs on the office Synology in Container Manager (image node:20-alpine); the container fetches
// this file from the app each time it starts, so it is always the latest. It asks the app for downloads sent with "Send to NAS",
// fetches the files straight from Google Drive (through app.mutosstudio.com/api/dl/file, signed links) into the NAS folder mapped to
// /downloads, keeps the folders, skips files already there with the same size, goes on from the last byte after a drop or restart,
// and reports progress. Only outgoing connections; nothing on the NAS is opened to the internet.
// Settings (environment): NAS_KEY (from Muto's → Options → Downloader → Office NAS), MUTOS_URL (default https://app.mutosstudio.com).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const VERSION = '1.0';
const BASE = String(process.env.MUTOS_URL || 'https://app.mutosstudio.com').replace(/\/+$/, '');
const KEY = String(process.env.NAS_KEY || '').trim();
const ROOT = process.env.NAS_ROOT || '/downloads';
const LANES = Math.max(1, Math.min(6, Number(process.env.NAS_LANES) || 3));
const IDLE = Number(process.env.NAS_IDLE_MS) || 30000;
const PART = '.mutos-part';
const log = (...a) => console.log(new Date().toISOString().slice(0, 19).replace('T', ' '), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clean = n => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim().slice(0, 200) || 'file';
const segs = p => String(p || '').split(/[\\/]+/).map(s => s.trim()).filter(s => s && s !== '.' && s !== '..').map(clean);

async function api(route, body) {
  const r = await fetch(BASE + '/api/nas/' + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Nas ' + KEY }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { const e = new Error(j.error || 'The NAS key is not valid.'); e.key = true; throw e; }
  if (!r.ok) throw new Error(j.error || 'The app answered ' + r.status);
  return j;
}
async function space() {
  try { const s = await fsp.statfs(ROOT); return { free: s.bavail * s.bsize, total: s.blocks * s.bsize }; } catch (e) { return null; }
}

async function fetchFile(f, dest, st, signal) {
  const tmp = dest + PART; let counted = 0;   // bytes of this file already in the progress
  for (let tries = 0; ; tries++) {
    let have = 0; try { have = (await fsp.stat(tmp)).size; } catch (e) {}
    if (f.size && have > f.size) { await fsp.rm(tmp, { force: true }); have = 0; }
    try {
      const r = await fetch(f.url, { signal, headers: have ? { Range: 'bytes=' + have + '-' } : {} });
      if (r.status === 403 || r.status === 404) {
        const j = await r.json().catch(() => ({}));
        const e = new Error(j.error || 'Google Drive did not send it (' + r.status + ').'); e.hard = true; e.expired = /expired/i.test(j.error || ''); throw e;
      }
      if (!r.ok && r.status !== 206) throw new Error('Google Drive did not send it (' + r.status + ').');
      if (have && r.status !== 206) have = 0;   // the server sent it whole: start the file again
      st.bytes += have - counted; counted = have;   // a part saved earlier (a drop, a restart) counts as done
      const counter = new TransformStream({ transform(chunk, ctl) { st.bytes += chunk.byteLength; counted += chunk.byteLength; ctl.enqueue(chunk); } });
      await pipeline(Readable.fromWeb(r.body.pipeThrough(counter)), fs.createWriteStream(tmp, { flags: have ? 'a' : 'w' }), { signal });
      const got = (await fsp.stat(tmp)).size;
      if (f.size && got !== f.size) throw new Error('cut short (' + got + ' of ' + f.size + ' bytes)');
      await fsp.rename(tmp, dest);
      return;
    } catch (e) {
      if (signal.aborted) throw e;
      if (e.hard || tries >= 6) throw e;
      await sleep(2000 * (tries + 1));
    }
  }
}

async function run(job, files) {
  const base = path.join(ROOT, ...segs(job.path), clean(job.name));
  log('Start:', job.name, '→', base, '·', files.length, 'files');
  const st = { bytes: 0, done: 0, already: 0, failed: [] }, ctl = new AbortController(), total = files.reduce((a, f) => a + (f.size || 0), 0);
  let want = null, cur = '', last = 0, lastBytes = 0, speed = 0, listAt = Date.now(), refreshing = null;
  const report = async extra => {
    const now = Date.now(); speed = now > last ? Math.round((st.bytes - lastBytes) / ((now - last) / 1000)) : 0; last = now; lastBytes = st.bytes;
    try {
      const a = await api('progress', Object.assign({ id: job.id, bytes: st.bytes, done: st.done, already: st.already, count: files.length, total, failed: st.failed.map(x => ({ name: x.name, why: x.why })), cur, speed: Math.max(0, speed) }, extra || {}));
      if (!extra && a.want && !want) { want = a.want; log('Asked to', want, job.name); ctl.abort(); }
    } catch (e) { if (e.key) throw e; log('Progress not sent:', e.message); }
  };
  const timer = setInterval(() => { report().catch(() => {}); }, 3000);
  let i = 0;
  // signed links last 24 hours: a long job gets a fresh list every 12 hours (same order, matched by folder + name)
  const refresh = async () => {
    if (refreshing) return refreshing;
    refreshing = api('files', { id: job.id }).then(j => { const by = new Map(j.files.map(f => [f.path.join('/') + '/' + f.name, f.url])); files.forEach(f => { const u = by.get(f.path.join('/') + '/' + f.name); if (u) f.url = u; }); listAt = Date.now(); }).finally(() => { refreshing = null; });
    return refreshing;
  };
  const lane = async () => {
    while (i < files.length && !ctl.signal.aborted) {
      const f = files[i++], dir = path.join(base, ...f.path.map(clean)), dest = path.join(dir, clean(f.name));
      cur = f.path.concat(f.name).join(' › ');
      try {
        await fsp.mkdir(dir, { recursive: true });
        let size = -1; try { size = (await fsp.stat(dest)).size; } catch (e) {}
        if (size >= 0 && (!f.size || size === f.size)) { st.already++; st.bytes += f.size || 0; continue; }
        if (Date.now() - listAt > 12 * 3600 * 1000) await refresh();
        try { await fetchFile(f, dest, st, ctl.signal); }
        catch (e) { if (e.expired && !ctl.signal.aborted) { await refresh(); await fetchFile(f, dest, st, ctl.signal); } else throw e; }
        st.done++;
      } catch (e) {
        if (ctl.signal.aborted) return;
        st.failed.push({ name: f.path.concat(f.name).join('/'), why: e.message });
        log('Failed:', f.name, '-', e.message);
      }
    }
  };
  let err = null;
  try { await Promise.all(Array.from({ length: LANES }, lane)); } catch (e) { err = e; }
  clearInterval(timer); cur = '';
  const state = want === 'pause' ? 'paused' : want === 'stop' ? 'stopped' : err ? 'error' : st.failed.length ? 'part' : 'done';
  await report({ state, err: err ? err.message : undefined });
  log('End:', job.name, '·', state, '·', st.done, 'downloaded,', st.already, 'already there,', st.failed.length, 'failed');
}

async function main() {
  if (!KEY) { log('NAS_KEY is missing. Make one in Muto\'s → Options → Downloader → Office NAS and put it in the project settings.'); process.exit(1); }
  try { await fsp.mkdir(ROOT, { recursive: true }); await fsp.access(ROOT, fs.constants.W_OK); }
  catch (e) { log('Cannot write to', ROOT, '- map a NAS folder to /downloads (read/write).'); process.exit(1); }
  log('Muto\'s NAS helper', VERSION, 'started. Saving into', ROOT, '· asking', BASE);
  let quietLog = 0;
  for (;;) {
    try {
      const j = await api('next', { hello: { version: VERSION, space: await space(), folder: process.env.NAS_FOLDER_NAME || '' } });
      if (j.job) { await run(j.job, j.files || []); continue; }
      if (j.again) continue;
      if (Date.now() - quietLog > 3600 * 1000) { log('Waiting for downloads…'); quietLog = Date.now(); }
    } catch (e) {
      log(e.key ? e.message + ' (waiting 5 minutes)' : 'Could not reach the app: ' + e.message);
      await sleep(e.key ? 300000 : IDLE); continue;
    }
    await sleep(IDLE);
  }
}
main();
