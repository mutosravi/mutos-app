// The Downloader's engine (17 Dec 2026, Ravi: "download data from a google drive link shared to me mostly by a freelancer or a vendor …
// without 2gb splitting"; "Make it minimizable … It works like google chrome on the top right, shows like an activity going and when
// clicked it shows details in a small tab there"; "It asks first where to save").
//
// It runs in the studio window (board.html, the top window), so a download goes on while other tabs are used and after the
// Downloader tab is closed. The Downloader page (downloader.html) only starts jobs: it calls window.top.MUTOS_DL.
// Files come one by one through /api/dl/link + /api/dl/file (worker/download.js: the service account reads links shared with
// "Anyone with the link"), straight into the folder picked on this computer (Chrome / Edge: showDirectoryPicker), subfolders kept.
// A file already there with the same size is skipped, so Resume after a stop (or a reload) finishes the rest. The picked folder is
// remembered in IndexedDB, so Resume after a reload only asks the browser's permission again.
//
// window.MUTOS_DL = { scan, pickFolder, start, pause, resume, stop, clear, jobs, get, on, setRegistered, canFolder, gb, num, clean, kindOf }
(function () {
  if (window.MUTOS_DL) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const PHOTO = /\.(jpe?g|png|heic|heif|webp|tiff?|gif|bmp|dng|cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|x3f|3fr|iiq|psd)$/i;
  const VIDEO = /\.(mp4|mov|m4v|mxf|avi|mts|m2ts|mkv|wmv|mpg|mpeg|3gp|webm|braw|r3d|insv|lrv)$/i;
  const kindOf = f => (/^image\//.test(f.mime) || PHOTO.test(f.name)) ? 'photos' : (/^video\//.test(f.mime) || VIDEO.test(f.name)) ? 'videos' : 'other';
  const gb = n => n >= 1e12 ? (n / 1e12).toFixed(2) + ' TB' : n >= 1e9 ? (n / 1e9).toFixed(n >= 1e11 ? 0 : 1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(n ? 1 : 0, Math.round(n / 1e3)) + ' KB';
  const dur = s => !isFinite(s) || s <= 0 ? '' : s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
  const clean = n => String(n || 'Download').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim().slice(0, 200) || 'Download';
  const num = n => Number(n || 0).toLocaleString('en-IN');
  const canFolder = () => typeof window.showDirectoryPicker === 'function' && window.isSecureContext;
  const KEY = 'mutos-dls', LANES = 3;

  // ---------- the server ----------
  let cl = null;
  const client = async () => cl || (cl = await window.mutosApp.client());
  async function headers() {
    const c = await client(), s = await c.auth.getSession(), t = s && s.data && s.data.session && s.data.session.access_token;
    if (!t) throw new Error('You were signed out. Sign in again.');
    return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t };
  }
  async function list(args) {
    const r = await fetch('/api/dl/link', { method: 'POST', headers: await headers(), body: JSON.stringify(args) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'The server did not answer (' + r.status + ').'), { why: j.why, email: j.email });
    return j;
  }
  // every file behind a link, with its folder path (subfolders kept)
  async function scan(link, onFound) {
    const top = await list({ link: String(link || '').trim() });
    const files = [], skipped = [...(top.skipped || [])]; let folders = 0;
    const take = (j, path) => { (j.files || []).forEach(f => files.push(Object.assign({ path, kind: kindOf(f) }, f))); if (onFound) try { onFound(files.length, files.reduce((a, f) => a + f.size, 0), folders); } catch (e) {} };
    take(top, []);
    const queue = (top.folders || []).map(f => ({ f, path: [clean(f.name)] }));
    while (queue.length) {
      const batch = queue.splice(0, 4);
      const got = await Promise.all(batch.map(q => list({ src: top.src, folder: q.f.id, key: q.f.key || '', fsig: q.f.sig }).then(j => ({ q, j }))));
      got.forEach(({ q, j }) => { folders++; take(j, q.path); (j.skipped || []).forEach(s => skipped.push(s)); (j.folders || []).forEach(f => queue.push({ f, path: q.path.concat(clean(f.name)) })); });
    }
    return { name: top.name || 'Download', single: !!top.single, files, skipped, folders, link: String(link || '').trim() };
  }

  // ---------- the folder picked on this computer (remembered for Resume after a reload) ----------
  const idb = () => new Promise((res, rej) => { const r = indexedDB.open('mutos-dl', 1); r.onupgradeneeded = () => r.result.createObjectStore('dirs'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  async function putDir(id, h) { try { const db = await idb(); await new Promise((res, rej) => { const t = db.transaction('dirs', 'readwrite'); t.objectStore('dirs').put(h, id); t.oncomplete = res; t.onerror = () => rej(t.error); }); } catch (e) {} }
  async function getDir(id) { try { const db = await idb(); return await new Promise(res => { const t = db.transaction('dirs'); const q = t.objectStore('dirs').get(id); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; } }
  async function dropDir(id) { try { const db = await idb(); db.transaction('dirs', 'readwrite').objectStore('dirs').delete(id); } catch (e) {} }
  async function pickFolder() {
    if (!canFolder()) throw new Error('Saving into a folder works in Google Chrome or Microsoft Edge on a computer.');
    return window.showDirectoryPicker({ id: 'mutos-downloader', mode: 'readwrite', startIn: 'downloads' });
  }
  async function allowed(h) {
    try {
      if (!h.queryPermission) return true;
      if (await h.queryPermission({ mode: 'readwrite' }) === 'granted') return true;
      return await h.requestPermission({ mode: 'readwrite' }) === 'granted';
    } catch (e) { return false; }
  }

  // ---------- jobs ----------
  let jobs = [];
  const listeners = new Set();
  const pub = j => ({ id: j.id, link: j.link, name: j.name, what: j.what, dirName: j.dirName, state: j.state, total: j.total, count: j.count, bytes: j.st.bytes, done: j.st.done, already: j.st.already,
    failed: j.st.failed.map(x => ({ name: x.f ? x.f.path.concat(x.f.name).join('/') : x.name, why: x.why })), speed: j.speed || 0, left: j.left || 0, cur: j.cur || '', err: j.err || '', at: j.at, end: j.end || null,
    registered: j.registered || null, skipped: j.skippedN || 0, hasFiles: !!j.files, nas: !!j.nas, path: j.path || '',
    folder: j.nas ? 'Office NAS/' + (j.path ? j.path + '/' : '') + clean(j.name) : j.dirName ? j.dirName + '/' + clean(j.name) : clean(j.name) });
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(jobs.map(j => Object.assign(pub(j), { failed: j.st.failed.length, state: j.state === 'run' || j.state === 'wait' ? 'stopped' : j.state })).slice(-30))); } catch (e) {}
  }
  function load() {
    let saved = []; try { saved = JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) {}
    jobs = saved.map(s => ({ id: s.id, link: s.link, name: s.name, what: s.what || 'all', dirName: s.dirName || '', state: s.state === 'run' ? 'stopped' : s.state, total: s.total || 0, count: s.count || 0,
      st: { bytes: s.bytes || 0, done: s.done || 0, already: s.already || 0, failed: Array.from({ length: Number(s.failed) || 0 }, () => ({ name: '', why: '' })) }, at: s.at, end: s.end, registered: s.registered || null, skippedN: s.skipped || 0, files: null }));
  }
  function emit() {
    save(); busy();
    const all = allJobs().map(pub);
    listeners.forEach(fn => { try { fn(all); } catch (e) { listeners.delete(fn); } });   // a closed tab's listener is dropped
    draw();
  }
  const running = () => jobs.filter(j => j.state === 'run' || j.state === 'wait').length;
  function busy() { const n = running(); window.__mutosDownloading = n; }
  window.addEventListener('beforeunload', e => { if (running() && !window.__mutosLeaving) { e.preventDefault(); e.returnValue = ''; } });

  // one file as a stream that survives a dropped connection (Range from the last byte)
  function fileStream(f, st, signal) {
    let got = 0, reader = null, tries = 0;
    const begin = async () => {
      const r = await fetch(f.url, { signal, headers: got ? { Range: 'bytes=' + got + '-' } : {} });
      if (got && r.status !== 206) throw new Error('The download could not go on from where it stopped.');
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'Google Drive did not send ' + f.name + ' (' + r.status + ').'), { hard: j.hard || r.status === 403 || r.status === 404 }); }
      reader = r.body.getReader();
    };
    return new ReadableStream({
      async pull(ctl) {
        for (;;) {
          try {
            if (!reader) await begin();
            const { done, value } = await reader.read();
            if (done) { if (f.size && got < f.size) throw new Error('cut short'); ctl.close(); return; }
            got += value.byteLength; st.bytes += value.byteLength; ctl.enqueue(value); return;
          } catch (e) {
            reader = null;
            if (signal.aborted || e.hard || ++tries > 6) { ctl.error(signal.aborted ? new DOMException('Stopped', 'AbortError') : e); return; }
            await new Promise(res => setTimeout(res, 1500 * tries));
          }
        }
      },
      cancel() { if (reader) reader.cancel().catch(() => {}); }
    }, { highWaterMark: 1 });
  }

  async function run(j) {
    j.state = 'run'; j.err = ''; j.st = { bytes: 0, done: 0, already: 0, failed: [] }; j.ctl = new AbortController(); emit();
    const signal = j.ctl.signal, files = j.files, t0 = Date.now();
    const tick = setInterval(() => {
      const sec = (Date.now() - t0) / 1000; j.speed = j.st.bytes / Math.max(sec, 1); j.left = (j.total - j.st.bytes) / Math.max(j.speed, 1); emit();
    }, 1000);
    try {
      const base = await j.dir.getDirectoryHandle(clean(j.name), { create: true });
      const dirs = new Map([['', base]]);
      const dirOf = async path => { let key = '', d = base; for (const p of path) { key += '/' + p; if (!dirs.has(key)) dirs.set(key, await d.getDirectoryHandle(p, { create: true })); d = dirs.get(key); } return d; };
      let i = 0;
      const one = async f => {
        const d = await dirOf(f.path), name = clean(f.name);
        let fh = null; try { fh = await d.getFileHandle(name); } catch (e) {}
        if (fh && f.size && (await fh.getFile()).size === f.size) { j.st.bytes += f.size; j.st.already++; return; }
        const isNew = !fh; fh = fh || await d.getFileHandle(name, { create: true });
        const w = await fh.createWritable();
        try { await fileStream(f, j.st, signal).pipeTo(w, { signal }); j.st.done++; }
        catch (e) {
          try { await w.abort(); } catch (e2) {}
          if (isNew) try { await d.removeEntry(name); } catch (e3) {}   // no empty or half file left behind
          if (signal.aborted) throw e; j.st.failed.push({ f, why: e.message });
        }
      };
      const lane = async () => { while (i < files.length && !signal.aborted) { const f = files[i++]; j.cur = f.path.concat(f.name).join(' › '); await one(f); } };
      await Promise.all(Array.from({ length: LANES }, lane));
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
      j.state = j.st.failed.length ? 'part' : 'done'; j.end = Date.now(); j.cur = '';
      note(j.state === 'done' ? '✓ Downloaded: ' + j.name : j.name + ': ' + j.st.failed.length + ' file' + (j.st.failed.length > 1 ? 's' : '') + ' did not download', j.state !== 'done');
    } catch (e) {
      if (signal.aborted) j.state = j.pausing ? 'paused' : 'stopped';
      else { j.state = 'error'; j.err = e.message || String(e); note(j.name + ': ' + j.err, true); }
      j.cur = '';
    }
    j.pausing = false; clearInterval(tick); emit();
  }

  function start(o) {
    const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const files = (o.files || []).filter(f => !o.what || o.what === 'all' || f.kind === o.what);
    const name = o.name + (o.what === 'photos' ? ' (photos)' : o.what === 'videos' ? ' (videos)' : '');
    const j = { id, link: o.link, name, what: o.what || 'all', dir: o.dir, dirName: o.dir && o.dir.name || '', files, total: files.reduce((a, f) => a + f.size, 0), count: files.length,
      st: { bytes: 0, done: 0, already: 0, failed: [] }, at: Date.now(), skippedN: (o.skipped || []).length, state: 'wait' };
    jobs.push(j); putDir(id, o.dir); emit(); run(j);
    return id;
  }
  const find = id => jobs.find(j => j.id === id) || nasJobs.find(j => j.id === id);
  const isNas = id => String(id || '').startsWith('nas:');
  function pause(id) { if (isNas(id)) return nasAct(id, 'pause'); const j = find(id); if (j && j.state === 'run') { j.pausing = true; j.ctl.abort(); } }
  function stop(id) { if (isNas(id)) return nasAct(id, 'stop'); const j = find(id); if (!j) return; if (j.state === 'run') { j.pausing = false; j.ctl.abort(); } else if (j.state === 'paused') { j.state = 'stopped'; emit(); } }
  async function resume(id) {
    if (isNas(id)) return nasAct(id, 'resume');
    const j = find(id); if (!j || j.state === 'run' || j.state === 'wait') return;
    j.state = 'wait'; j.err = ''; emit();
    try {
      if (!j.dir) { j.dir = await getDir(j.id); if (!j.dir) throw new Error('The folder picked earlier is not known any more. Start the download again from the Downloader.'); }
      if (!await allowed(j.dir)) throw new Error('The browser did not allow saving into "' + (j.dir.name || 'the folder') + '". Tap Resume and allow it.');
      if (!j.files) {   // after a reload: the list is read again (signed file links last 24 hours)
        const s = await scan(j.link);
        j.files = s.files.filter(f => j.what === 'all' || f.kind === j.what); j.total = j.files.reduce((a, f) => a + f.size, 0); j.count = j.files.length;
      }
    } catch (e) { j.state = 'error'; j.err = e.message || String(e); emit(); return; }
    run(j);
  }
  function clear(id) { if (isNas(id)) return nasAct(id, 'clear'); const j = find(id); if (!j || j.state === 'run' || j.state === 'wait') return; jobs = jobs.filter(x => x !== j); dropDir(id); emit(); }
  async function setRegistered(id, r) {
    const j = find(id); if (!j) return;
    if (j.nas) { const c = await client(), { data, error } = await c.rpc('nas_job_registered', { p_id: j.nasId, p_reg: r }); if (error || (data && data.error)) throw new Error(error ? error.message : data.error); }
    j.registered = r; emit();
  }

  // ---------- downloads sent to the office NAS (067 nas_jobs; the NAS helper does the work, worker/nas.js) ----------
  let nasJobs = [], nasInfo = null, nasTimer = null, nasOn = false, nasChan = null;
  const allJobs = () => jobs.concat(nasJobs).sort((a, b) => (a.at || 0) - (b.at || 0));
  const nasState = s => s === 'queued' ? 'queue' : s;
  function fromRow(r) {
    const at = Date.parse(r.created_at) || Date.now(), sp = Number(r.speed) || 0, tot = Number(r.total) || 0, b = Number(r.bytes) || 0;
    return { id: 'nas:' + r.id, nasId: r.id, nas: true, link: r.link, name: r.name, what: r.what, path: r.path || '', state: nasState(r.state), want: r.want, total: tot, count: Number(r.count) || 0,
      st: { bytes: b, done: Number(r.done) || 0, already: Number(r.already) || 0, failed: (r.failed || []).map(f => ({ name: f.name, why: f.why })) },
      speed: r.state === 'run' ? sp : 0, left: r.state === 'run' && sp > 0 ? (tot - b) / sp : 0, cur: r.state === 'run' ? r.cur || '' : '', err: r.err || '', at, end: Date.parse(r.finished_at) || null,
      registered: r.registered || null, beat: Date.parse(r.beat_at) || null, by: r.by_email };
  }
  async function nasLoad() {
    try {
      const c = await client(), { data, error } = await c.from('nas_jobs').select('*').eq('cleared', false).order('created_at', { ascending: true });
      if (error) { if (/does not exist|relation/i.test(error.message)) { nasJobs = []; nasOn = false; } return; }
      nasJobs = (data || []).map(fromRow); emit();
    } catch (e) {} finally { nasNext(); }
  }
  function nasNext() {
    clearTimeout(nasTimer); if (!nasOn) return;
    const busy = nasJobs.some(j => j.state === 'queue' || j.state === 'run');
    nasTimer = setTimeout(nasLoad, busy ? 5000 : 60000);
  }
  async function nasStart() {
    if (nasOn) return; let me = null;
    try { me = await window.mutosApp.me(); } catch (e) { return; }
    if (!me || !['owner', 'manager'].includes(me.role)) return;
    nasOn = true; nasLoad();
    try { const c = await client(); nasChan = c.channel('mutos-nas').on('postgres_changes', { event: '*', schema: 'public', table: 'nas_jobs' }, () => { clearTimeout(nasLoad.t); nasLoad.t = setTimeout(nasLoad, 400); }).subscribe(); } catch (e) {}
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') nasLoad(); });
  }
  async function nasAct(id, action) {
    const j = find(id); if (!j) return;
    try {
      const c = await client(), { data, error } = await c.rpc('nas_job_set', { p_id: j.nasId, p_action: action });
      if (error || (data && data.error)) throw new Error(error ? error.message : data.error);
      if (action === 'pause' && j.state === 'run') j.want = 'pause'; if (action === 'stop' && j.state === 'run') j.want = 'stop';
    } catch (e) { note(e.message || String(e), true); }
    nasLoad();
  }
  async function nasSend(o) {
    const c = await client(), { data, error } = await c.rpc('nas_job_add', { p_link: o.link, p_name: o.name, p_what: o.what || 'all', p_path: o.path || '' });
    if (error) throw new Error(/function .*nas_job_add|does not exist/i.test(error.message) ? 'Run 067_nas_jobs.sql in Supabase first.' : error.message);
    if (data && data.error) throw new Error(data.error);
    nasOn = true; await nasLoad(); return 'nas:' + data.id;
  }
  async function nasStatus() {
    const r = await fetch('/api/nas/status', { headers: await headers() }); const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'The server did not answer (' + r.status + ').');
    nasInfo = j; return j;
  }
  async function nasKey() {
    const r = await fetch('/api/nas/key', { method: 'POST', headers: await headers() }); const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'The server did not answer (' + r.status + ').');
    return j.key;
  }

  // ---------- the ⬇ button at the top right of the studio window (like Chrome's) and its small panel ----------
  const CSS = '#mutos-dl{position:relative;width:40px;height:40px;padding:0;justify-content:center;border-radius:20px}#mutos-dl[hidden]{display:none!important}' +
    '#mutos-dl svg.ring{position:absolute;inset:2px;width:36px;height:36px;transform:rotate(-90deg)}#mutos-dl .ar{font-size:16px;line-height:1;position:relative}' +
    '#mutos-dl .ring .bg{stroke:#efe4e0}#mutos-dl .ring .fg{stroke:var(--rose,#9e4f62);transition:stroke-dashoffset .5s}#mutos-dl.ok .ring .fg{stroke:#3d7a6e}#mutos-dl.bad .ring .fg{stroke:#b23a26}' +
    '#mutos-dl.run .ar{animation:mdlb 1.4s ease-in-out infinite}@keyframes mdlb{50%{transform:translateY(2px)}}' +
    '#mutos-dl .dot{position:absolute;top:2px;right:2px;width:10px;height:10px;border-radius:5px;background:#b23a26;border:2px solid #fff}' +
    '#mutos-dlp{position:fixed;z-index:1300;width:min(380px,calc(100vw - 24px));max-height:min(72vh,620px);overflow:auto;background:#fff;color:var(--ink,#2a1e22);border-radius:16px;box-shadow:0 18px 50px rgba(60,30,40,.28);padding:10px 12px 12px;font:13px var(--font-body,system-ui)}' +
    '#mutos-dlp h4{margin:2px 2px 8px;font-size:14px;display:flex;justify-content:space-between;align-items:center}#mutos-dlp h4 a{font-size:12.5px;font-weight:600;color:var(--rose,#9e4f62);text-decoration:none;cursor:pointer}' +
    '.mdl-j{border-top:1px solid #f0e6e2;padding:9px 2px}.mdl-j:first-of-type{border-top:0}.mdl-j b{display:block;font-size:13.5px;line-height:1.3;word-break:break-word}' +
    '.mdl-j .s{color:var(--muted,#7a6a6e);font-size:12px;line-height:1.45;margin-top:2px}.mdl-j .cur{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
    '.mdl-bar{height:6px;border-radius:4px;background:#f2e8e4;overflow:hidden;margin:6px 0 2px}.mdl-bar i{display:block;height:100%;background:var(--rose,#9e4f62)}.mdl-j.ok .mdl-bar i{background:#3d7a6e}.mdl-j.bad .mdl-bar i{background:#b23a26}.mdl-j.paused .mdl-bar i{background:#a89a96}' +
    '.mdl-a{display:flex;gap:6px;flex-wrap:wrap;margin-top:6px}.mdl-a button{border:1px solid #eadfd8;background:#fff;border-radius:999px;padding:5px 11px;font:600 12px inherit;font-family:inherit;color:inherit;cursor:pointer}.mdl-a button.main{background:var(--ink,#2a1e22);color:#fff;border-color:transparent}' +
    '.mdl-st{display:inline-block;font-size:11px;font-weight:700;border-radius:999px;padding:1px 8px;margin-left:4px;background:#f4f0ec;color:#7a6a6e;vertical-align:1px}.mdl-st.run{background:#fbeef1;color:#7a3a4a}.mdl-st.ok{background:#e1efe4;color:#2f5d50}.mdl-st.no{background:#f6dcd6;color:#8a2e1e}' +
    '#mutos-dlt{position:fixed;right:16px;bottom:18px;z-index:1400;background:var(--ink,#2a1e22);color:#fff;border-radius:12px;padding:10px 14px;font:600 13px var(--font-body,system-ui);box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:340px}#mutos-dlt.bad{background:#8a2e1e}';
  const STATE = { queue: ['Waiting for the NAS', 'run'], wait: ['Starting', 'run'], run: ['Downloading', 'run'], paused: ['Paused', ''], stopped: ['Stopped', ''], done: ['Done', 'ok'], part: ['Some missing', 'no'], error: ['Stopped', 'no'] };
  let btn = null, panel = null;
  function css() { if (!document.getElementById('mutos-dl-css')) { const s = document.createElement('style'); s.id = 'mutos-dl-css'; s.textContent = CSS; document.head.appendChild(s); } }
  function note(m, bad) {
    if (window !== window.top || !document.body) return;
    css(); let t = document.getElementById('mutos-dlt'); if (!t) { t = document.createElement('div'); t.id = 'mutos-dlt'; document.body.appendChild(t); }
    t.textContent = m; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(note.t); note.t = setTimeout(() => { t.hidden = true; }, 6000);
  }
  function mount() {
    if (btn || window !== window.top) return;
    const tabsNav = document.querySelector('#mutos-bar .mh-tabs'); if (!tabsNav) return;
    css();
    btn = document.createElement('button'); btn.type = 'button'; btn.id = 'mutos-dl'; btn.className = 'mh-t'; btn.hidden = true; btn.title = 'Downloads'; btn.setAttribute('aria-label', 'Downloads');
    btn.innerHTML = '<svg class="ring" viewBox="0 0 36 36" aria-hidden="true"><circle class="bg" cx="18" cy="18" r="15" fill="none" stroke-width="3"/><circle class="fg" cx="18" cy="18" r="15" fill="none" stroke-width="3" stroke-linecap="round" stroke-dasharray="94.25" stroke-dashoffset="94.25"/></svg><span class="ar">⬇</span>';
    const out = tabsNav.querySelector('#mutos-out'); tabsNav.insertBefore(btn, out || null);
    btn.addEventListener('click', e => { e.stopPropagation(); panel ? closePanel() : openPanel(); });
    document.addEventListener('click', e => { if (panel && !panel.contains(e.target) && e.target !== btn && !btn.contains(e.target)) closePanel(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
    window.addEventListener('resize', place);
    draw();
  }
  function place() {   // under the button, right edges lined up, never off the screen
    if (!panel || !btn) return; const r = btn.getBoundingClientRect(), w = panel.offsetWidth || 380;
    panel.style.top = Math.round(r.bottom + 8) + 'px'; panel.style.left = Math.round(Math.max(12, Math.min(window.innerWidth - w - 12, r.right - w))) + 'px';
  }
  function openPanel() { panel = document.createElement('div'); panel.id = 'mutos-dlp'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Downloads'); document.body.appendChild(panel); draw(); place(); }
  function closePanel() { if (panel) panel.remove(); panel = null; }
  const pct = j => j.total ? Math.min(100, j.st.bytes / j.total * 100) : (j.state === 'done' ? 100 : 0);
  function line(j) {
    const s = STATE[j.state] || ['', ''], n = j.st.done + j.st.already;
    const stats = j.state === 'run' ? num(n) + ' of ' + num(j.count) + ' files · ' + gb(j.st.bytes) + ' of ' + gb(j.total) + (j.speed > 1e4 ? ' · ' + gb(j.speed) + '/s' : '') + (j.st.bytes > 1e6 && j.left > 1 ? ' · ' + dur(j.left) + ' left' : '')
      : j.state === 'done' ? num(j.count) + ' files · ' + gb(j.total) + (j.st.already ? ' (' + num(j.st.already) + ' were there already)' : '')
      : j.state === 'part' ? num(n) + ' of ' + num(j.count) + ' files · ' + num(j.st.failed.length) + ' did not download'
      : j.state === 'error' ? esc(j.err) : j.state === 'queue' ? 'The office NAS starts it within a minute' + (j.count ? ' · ' + num(j.count) + ' files' : '')
      : num(n) + ' of ' + num(j.count) + ' files · ' + gb(j.st.bytes) + ' of ' + gb(j.total);
    return { s, stats: j.want === 'pause' ? 'Pausing… · ' + stats : j.want === 'stop' ? 'Stopping… · ' + stats : stats };
  }
  function draw() {
    if (!btn) return;
    const every = allJobs(), act = every.filter(j => j.state === 'run' || j.state === 'wait' || j.state === 'queue'), vis = every.length > 0, run = act.length;
    btn.hidden = !vis;
    const tot = act.reduce((a, j) => a + j.total, 0), got = act.reduce((a, j) => a + j.st.bytes, 0);
    const bad = every.some(j => j.state === 'error' || j.state === 'part'), allOk = !run && every.length && every.every(j => j.state === 'done');
    btn.className = 'mh-t' + (run ? ' run' : bad ? ' bad' : allOk ? ' ok' : '');
    const p = run ? (tot ? got / tot : 0) : allOk ? 1 : 0;
    const fg = btn.querySelector('.fg'); if (fg) fg.setAttribute('stroke-dashoffset', String(94.25 * (1 - p)));
    let dot = btn.querySelector('.dot'); if (bad && !run) { if (!dot) { dot = document.createElement('i'); dot.className = 'dot'; btn.appendChild(dot); } } else if (dot) dot.remove();
    btn.title = run ? 'Downloading ' + run + ' · ' + Math.round(p * 100) + '%' : 'Downloads';
    if (!panel) return;
    const list = every.slice().reverse();
    // every second only the numbers change: they are updated in place, so a click on a button is never lost to a redraw
    const shape = list.map(j => j.id + ':' + j.state + ':' + (j.registered ? 1 : 0) + ':' + (j.cur ? 1 : 0) + ':' + (j.want || '')).join('|');
    if (panel.dataset.shape === shape) {
      list.forEach(j => {
        const el = panel.querySelector('[data-j="' + j.id + '"]'); if (!el) return;
        const { stats } = line(j), bar = el.querySelector('.mdl-bar i'), sl = el.querySelector('.st-l'), cu = el.querySelector('.cur');
        if (bar) bar.style.width = pct(j).toFixed(1) + '%'; if (sl) sl.innerHTML = stats; if (cu) cu.textContent = j.cur;
      });
      return;
    }
    panel.dataset.shape = shape;
    panel.innerHTML = '<h4>Downloads <a data-mdl="open">Open Downloader ›</a></h4>' + (list.length ? list.map(j => {
      const { s, stats } = line(j);
      return '<div class="mdl-j ' + (j.state === 'done' ? 'ok' : j.state === 'part' || j.state === 'error' ? 'bad' : j.state === 'paused' || j.state === 'stopped' ? 'paused' : '') + '" data-j="' + j.id + '">' +
        '<b>' + (j.nas ? '🗄 ' : '') + esc(j.name) + '<span class="mdl-st ' + s[1] + '">' + s[0] + '</span></b><div class="mdl-bar"><i style="width:' + pct(j).toFixed(1) + '%"></i></div>' +
        '<div class="s st-l">' + stats + '</div>' + (j.cur ? '<div class="s cur">' + esc(j.cur) + '</div>' : '') +
        '<div class="s">Saving in: ' + esc(j.nas ? 'Office NAS › ' + (j.path ? j.path.split('/').join(' › ') + ' › ' : '') + clean(j.name) : (j.dirName ? j.dirName + ' › ' : '') + clean(j.name)) + '</div>' +
        (j.registered ? '<div class="s">✓ On the Drive register: ' + esc(j.registered.drive + (j.registered.path ? ' › ' + j.registered.path : '')) + '</div>' : '') +
        '<div class="mdl-a">' + (j.state === 'run' || j.state === 'queue' ? (j.want ? '' : '<button type="button" data-mdl="pause">Pause</button><button type="button" data-mdl="stop">Stop</button>')
          : j.state === 'wait' ? '' : (j.state === 'done' ? '' : '<button type="button" class="main" data-mdl="resume">' + (j.state === 'part' ? 'Try the missing again' : 'Resume') + '</button>') +
            ((j.state === 'done' || j.state === 'part') && !j.registered ? '<button type="button"' + (j.state === 'done' ? ' class="main"' : '') + ' data-mdl="reg">Add to Drive register</button>' : '') + '<button type="button" data-mdl="clear">Clear</button>') + '</div></div>';
    }).join('') : '<p class="s" style="padding:6px 2px">No downloads.</p>');
    panel.querySelectorAll('[data-mdl]').forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      const a = b.dataset.mdl, id = (b.closest('[data-j]') || {}).dataset ? b.closest('[data-j]') && b.closest('[data-j]').dataset.j : null;
      if (a === 'open') { closePanel(); go('/downloader.html'); }
      else if (a === 'reg') { closePanel(); go('/downloader.html?reg=' + encodeURIComponent(id)); }
      else if (a === 'pause') pause(id); else if (a === 'stop') { if (confirm('Stop this download? What is saved stays; Resume finishes the rest.')) stop(id); }
      else if (a === 'resume') resume(id); else if (a === 'clear') clear(id);
    }));
  }
  const go = url => { if (window.MUTOS_GO) window.MUTOS_GO(url); else location.assign(url); };

  load(); busy();
  if (window === window.top) setTimeout(nasStart, 1500);
  if (window === window.top) {
    const tryMount = () => { mount(); if (!btn) setTimeout(tryMount, 500); };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', tryMount); else tryMount();
  }
  window.MUTOS_DL = {
    scan, pickFolder, start, pause, resume, stop, clear, setRegistered, canFolder, gb, num, clean, kindOf, dur,
    nasSend, nasStatus, nasKey, nasLoad: () => { nasOn = true; return nasLoad(); },
    jobs: () => allJobs().map(pub), get: id => { const j = find(id); return j ? pub(j) : null; },
    on: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    running
  };
})();
