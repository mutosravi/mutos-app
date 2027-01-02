// Download a whole delivery from the app (11 Dec 2026, Ravi: "download it directly from app so he doesn't face that 2 GB splitting").
// Google Drive's own "Download" of a big folder cuts it into many 2 GB zips. Here every file comes through /api/dl (worker/download.js)
// and is written either
//   · into a folder on the computer (Chrome / Edge: showDirectoryPicker), subfolders kept; a file already there with the same size is
//     skipped, so starting again after a stop finishes the rest, or
//   · into ONE zip file (client-zip, stored, Zip64 for big data), saved with showSaveFilePicker, else streamed by the service worker
//     (/sw.js, /__mutos_dl/…) as an ordinary download.
// A dropped connection in the middle of a file goes on from the last byte (Range), up to 6 times per file.
// MutosDownload.open({ c, token, delivery, title, link, toast }) · or { c, job, title, link } for a job's selected photos (088)
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const PHOTO = /\.(jpe?g|png|heic|heif|webp|tiff?|gif|bmp|dng|cr2|cr3|crw|nef|nrw|arw|srf|sr2|raf|orf|rw2|pef|srw|x3f|3fr|iiq|psd)$/i;
  const VIDEO = /\.(mp4|mov|m4v|mxf|avi|mts|m2ts|mkv|wmv|mpg|mpeg|3gp|webm|braw|r3d|insv|lrv)$/i;
  const kindOf = f => (/^image\//.test(f.mime) || PHOTO.test(f.name)) ? 'photos' : (/^video\//.test(f.mime) || VIDEO.test(f.name)) ? 'videos' : 'other';
  const gb = n => n >= 1e12 ? (n / 1e12).toFixed(2) + ' TB' : n >= 1e9 ? (n / 1e9).toFixed(n >= 1e11 ? 0 : 1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB';
  const dur = s => !isFinite(s) || s <= 0 ? '' : s < 90 ? Math.round(s) + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
  const clean = n => String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^\.+/, '_').trim().slice(0, 200) || 'file';
  const num = n => Number(n).toLocaleString('en-IN');
  const isPhone = () => matchMedia('(hover: none) and (pointer: coarse)').matches;
  const canFolder = () => typeof window.showDirectoryPicker === 'function' && window.isSecureContext;
  const canSave = () => typeof window.showSaveFilePicker === 'function' && window.isSecureContext;
  const canSw = () => 'serviceWorker' in navigator && window.isSecureContext && typeof ReadableStream === 'function';

  async function authHeader(c) {
    const s = c && await c.auth.getSession(); const t = s && s.data && s.data.session && s.data.session.access_token;
    if (!t) throw new Error('You were signed out. Sign in again.');
    return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + t };
  }
  async function list(c, args) {
    const r = await fetch('/api/dl/list', { method: 'POST', headers: await authHeader(c), body: JSON.stringify(args) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.error || 'The server did not answer (' + r.status + ').'), { why: j.why });
    return j;
  }
  // every file under the service's folder, with its path (subfolders kept)
  async function walk(c, base, onFound) {   // base = { token, delivery } (a client's service) or { job } (selected photos, 088)
    const top = await list(c, base);
    const out = [], skipped = [...(top.skipped || [])];
    const take = (j, path) => { j.files.forEach(f => out.push(Object.assign({ path, kind: kindOf(f) }, f))); onFound(out); };
    take(top, []);
    const queue = (top.folders || []).map(f => ({ f, path: [clean(f.name)] }));
    while (queue.length) {
      const batch = queue.splice(0, 4);   // a few folders at a time
      const got = await Promise.all(batch.map(q => list(c, Object.assign({}, base, { src: top.src, folder: q.f.id, fsig: q.f.sig })).then(j => ({ q, j }))));
      got.forEach(({ q, j }) => { take(j, q.path); (j.skipped || []).forEach(s => skipped.push(s)); (j.folders || []).forEach(f => queue.push({ f, path: q.path.concat(clean(f.name)) })); });
    }
    return { name: top.name, files: out, skipped };
  }

  // one file as a stream that survives a dropped connection (Range from the last byte)
  function fileStream(f, st, signal) {
    let got = 0, reader = null, tries = 0;
    const start = async () => {
      const r = await fetch(f.url, { signal, headers: got ? { Range: 'bytes=' + got + '-' } : {} });
      if (got && r.status !== 206) throw new Error('The download could not go on from where it stopped.');
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw Object.assign(new Error(j.error || 'Google Drive did not send ' + f.name + ' (' + r.status + ').'), { hard: r.status === 403 || r.status === 404 }); }
      reader = r.body.getReader();
    };
    return new ReadableStream({
      async pull(ctl) {
        for (;;) {
          try {
            if (!reader) await start();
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

  // ---------- into a folder ----------
  async function toFolder(files, title, st, signal, onFile) {
    const root = await window.showDirectoryPicker({ id: 'mutos-dl', mode: 'readwrite', startIn: 'downloads' });
    const base = await root.getDirectoryHandle(clean(title), { create: true });
    const dirs = new Map([['', base]]);
    const dirOf = async path => {
      let key = '', d = base;
      for (const p of path) { key += '/' + p; if (!dirs.has(key)) dirs.set(key, await d.getDirectoryHandle(p, { create: true })); d = dirs.get(key); }
      return d;
    };
    let i = 0;
    const one = async f => {
      const d = await dirOf(f.path), name = clean(f.name);
      let fh = null; try { fh = await d.getFileHandle(name); } catch (e) {}
      if (fh && f.size && (await fh.getFile()).size === f.size) { st.bytes += f.size; st.already++; return; }
      const isNew = !fh; fh = fh || await d.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      try { await fileStream(f, st, signal).pipeTo(w, { signal }); st.done++; }
      catch (e) {
        try { await w.abort(); } catch (e2) {}
        if (isNew) try { await d.removeEntry(name); } catch (e3) {}   // no empty file left behind
        if (signal.aborted) throw e; st.failed.push({ f, why: e.message });
      }
    };
    const lane = async () => { while (i < files.length && !signal.aborted) { const f = files[i++]; onFile(f); await one(f); } };
    await Promise.all([lane(), lane(), lane()]);
    if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
  }

  // ---------- one zip ----------
  let zipLib = null;
  const loadZip = () => zipLib || (zipLib = import('/vendor/client-zip-2.5.0.js'));
  async function zipResponse(files, title, st, signal, onFile) {
    const { downloadZip } = await loadZip();
    const top = clean(title), now = new Date();
    const meta = files.map(f => ({ name: [top].concat(f.path, clean(f.name)).join('/'), size: f.size }));
    async function* items() {
      for (let k = 0; k < files.length; k++) {
        if (signal.aborted) return;
        const f = files[k]; onFile(f);
        // start the file before it goes into the zip: one Google cannot send is left out (and named), not a broken zip
        const rd = fileStream(f, st, signal).getReader(); let first;
        try { first = await rd.read(); } catch (e) { if (signal.aborted) return; st.failed.push({ f, why: e.message }); continue; }
        const input = new ReadableStream({ pull: async ctl => { if (first) { const x = first; first = null; if (x.done) ctl.close(); else ctl.enqueue(x.value); return; } const x = await rd.read(); if (x.done) ctl.close(); else ctl.enqueue(x.value); }, cancel: () => rd.cancel() });
        yield { name: meta[k].name, size: f.size, lastModified: f.mtime ? new Date(f.mtime) : now, input };
        st.done++;
      }
    }
    // no predicted length: a file left out would make it wrong (the zip is right either way; the browser shows no total)
    return { res: downloadZip(items()), length: 0 };
  }
  async function swStream(stream, name, length) {
    const reg = await navigator.serviceWorker.register('/sw.js');
    const sw = reg.active || await new Promise(res => { const w = reg.installing || reg.waiting; w.addEventListener('statechange', () => { if (w.state === 'activated') res(w); }); });
    const id = Math.random().toString(36).slice(2) + Date.now().toString(36), ch = new MessageChannel(), reader = stream.getReader();
    ch.port1.onmessage = async e => {
      if (e.data === 'pull') { try { const { done, value } = await reader.read(); if (done) ch.port1.postMessage({ done: true }); else ch.port1.postMessage({ chunk: value }, [value.buffer]); } catch (er) { ch.port1.postMessage({ error: String(er.message || er) }); } }
      else if (e.data === 'cancel') reader.cancel().catch(() => {});
    };
    await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('The browser did not start the download.')), 8000); ch.port1.addEventListener('message', function ok(e) { if (e.data === 'ready') { clearTimeout(t); ch.port1.removeEventListener('message', ok); res(); } }); ch.port1.start(); sw.postMessage({ mutosDl: id, name, length: length ? String(length) : '' }, [ch.port2]); });
    const fr = document.createElement('iframe'); fr.hidden = true; fr.src = '/__mutos_dl/' + id + '/' + encodeURIComponent(name); document.body.appendChild(fr);
    setTimeout(() => fr.remove(), 60000);
    return new Promise((res, rej) => { ch.port1.addEventListener('message', e => { if (e.data === 'end') res(); else if (e.data && e.data.failed) rej(new Error(e.data.failed)); }); });
  }

  // ---------- the window ----------
  const CSS = '#mdl{position:fixed;inset:0;z-index:2000;background:rgba(42,30,34,.45);display:flex;align-items:flex-end;justify-content:center}' +
    '#mdl .box{background:var(--surface,#fff);color:var(--ink,#2a1e22);width:min(560px,100%);max-height:92vh;overflow:auto;border-radius:22px 22px 0 0;padding:18px 18px calc(18px + env(safe-area-inset-bottom));box-shadow:0 -10px 40px rgba(0,0,0,.18)}' +
    '@media (min-width:640px){#mdl{align-items:center}#mdl .box{border-radius:22px}}' +
    '#mdl h2{margin:0 0 4px;font-size:19px}#mdl .m{color:var(--muted,#7a6a6e);font-size:13.5px;line-height:1.45}' +
    '#mdl .seg{display:flex;background:var(--bg,#f6eeea);border-radius:12px;padding:3px;gap:3px;margin:14px 0 4px}' +
    '#mdl .seg button{flex:1;border:0;background:none;border-radius:9px;padding:9px 6px;font:inherit;font-size:13.5px;font-weight:600;color:inherit;cursor:pointer;line-height:1.25}' +
    '#mdl .seg button[aria-pressed=true]{background:var(--surface,#fff);box-shadow:0 1px 4px rgba(0,0,0,.12)}#mdl .seg small{display:block;font-weight:400;color:var(--muted,#7a6a6e);font-size:11.5px}' +
    '#mdl .big{display:flex;flex-direction:column;align-items:flex-start;width:100%;text-align:left;border:1px solid var(--line,#e4d6d2);background:var(--surface,#fff);border-radius:16px;padding:12px 14px;margin-top:10px;font:inherit;color:inherit;cursor:pointer}' +
    '#mdl .big b{font-size:15.5px}#mdl .big.main{background:var(--ink,#2a1e22);color:#fff;border-color:transparent}#mdl .big.main .m{color:#e8dcd8}' +
    '#mdl .bar{height:10px;border-radius:9px;background:var(--bg,#f2e8e4);overflow:hidden;margin:14px 0 8px}#mdl .bar i{display:block;height:100%;width:0;background:var(--rose,#9e4f62);transition:width .3s}' +
    '#mdl .row{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}#mdl .btn{min-height:40px;padding:0 16px;border-radius:999px;border:1px solid var(--line,#e4d6d2);background:var(--surface,#fff);font:inherit;font-weight:700;color:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}' +
    '#mdl .note{background:#fbf1d9;color:#5c4410;border-radius:12px;padding:10px 12px;font-size:13.5px;line-height:1.45;margin-top:12px}#mdl .ok{background:#e3f0e6;color:#1f5a2c}#mdl .bad{background:#f6d5cf;color:#7a2d1e}' +
    '#mdl .cur{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}';

  function open(o) {
    if (document.getElementById('mdl')) return;
    if (!document.getElementById('mdl-css')) { const s = document.createElement('style'); s.id = 'mdl-css'; s.textContent = CSS; document.head.appendChild(s); }
    const w = document.createElement('div'); w.id = 'mdl';
    w.innerHTML = '<div class="box" role="dialog" aria-modal="true" aria-labelledby="dl-h"><h2 id="dl-h">Download ' + esc(o.title) + '</h2><div id="dl-body"><p class="m" id="dl-scan">Checking what is in the folder…</p></div></div>';
    document.body.appendChild(w);
    const $ = id => w.querySelector('#' + id), body = $('dl-body');
    let busy = false, ctl = null, data = null, what = 'all';
    const close = () => { if (busy && !confirm('Stop the download?')) return; if (ctl) ctl.abort(); w.remove(); window.removeEventListener('beforeunload', guard); };
    const guard = e => { if (busy) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', guard);
    w.addEventListener('click', e => { if (e.target === w && !busy) close(); });
    const gdLink = o.link ? '<a class="btn" id="dl-gd" href="' + esc(o.link) + '" target="_blank" rel="noopener">Open in Google Drive</a>' : '';
    const foot = extra => '<div class="row">' + (extra || '') + gdLink + '<button type="button" class="btn" id="dl-x">' + (busy ? 'Stop' : 'Close') + '</button></div>';
    const wireFoot = () => { const x = $('dl-x'); if (x) x.onclick = close; };

    if (isPhone()) {
      body.innerHTML = '<div class="note">Downloading everything at once works on a computer (Chrome or Edge is best). Open this page on a computer with the same Gmail, or use <b>Open in Google Drive</b> to see the files on this phone.</div>' + foot();
      return wireFoot();
    }
    walk(o.c, o.job ? { job: o.job } : { token: o.token, delivery: o.delivery }, found => { const s = $('dl-scan'); if (s) s.textContent = 'Checking what is in the folder… ' + num(found.length) + ' files, ' + gb(found.reduce((a, f) => a + f.size, 0)); })
      .then(d => { data = d; choose(); })
      .catch(e => { body.innerHTML = '<div class="note bad">' + esc(e.message) + '</div>' + foot(); wireFoot(); });

    function pick() { return data.files.filter(f => what === 'all' || f.kind === what); }
    function choose() {
      const all = data.files, sum = l => l.reduce((a, f) => a + f.size, 0), P = all.filter(f => f.kind === 'photos'), V = all.filter(f => f.kind === 'videos');
      if (!all.length) { body.innerHTML = '<div class="note">This folder is empty for now.</div>' + foot(); return wireFoot(); }
      const seg = (k, label, l) => '<button type="button" data-w="' + k + '" aria-pressed="' + (what === k) + '">' + label + '<small>' + num(l.length) + ' · ' + gb(sum(l)) + '</small></button>';
      const segs = [seg('all', 'Everything', all)].concat(P.length && P.length < all.length ? [seg('photos', 'Only photos', P)] : [], V.length && V.length < all.length ? [seg('videos', 'Only videos', V)] : []);
      body.innerHTML = '<p class="m">' + num(all.length) + ' files · ' + gb(sum(all)) + ', downloaded straight from Muto\'s Google Drive: no 2 GB parts.</p>' +
        (segs.length > 1 ? '<div class="seg" id="dl-what" role="group" aria-label="What to download">' + segs.join('') + '</div>' : '') +
        (canFolder() ? '<button type="button" class="big main" id="dl-folder"><b>Save into a folder on this computer</b><span class="m">Best for big data. Folders and subfolders as they are. Stopped? Start again: files already saved are skipped.</span></button>' : '') +
        (canSave() || canSw() ? '<button type="button" class="big' + (canFolder() ? '' : ' main') + '" id="dl-zip"><b>Download as one zip file</b><span class="m">One file, however big. Unzip it on a computer.</span></button>' : '') +
        (!canFolder() && !canSave() && !canSw() ? '<div class="note">This browser cannot download it in one go. Use Google Chrome or Microsoft Edge, or Open in Google Drive.</div>' : '') +
        (data.skipped.length ? '<p class="m">' + data.skipped.length + ' Google Docs file' + (data.skipped.length > 1 ? 's are' : ' is') + ' left out: open ' + (data.skipped.length > 1 ? 'them' : 'it') + ' in Google Drive.</p>' : '') +
        '<p class="m" style="margin-top:12px">Keep this page open until it finishes. The computer should not go to sleep.</p>' + foot();
      w.querySelectorAll('#dl-what [data-w]').forEach(b => b.onclick = () => { what = b.dataset.w; choose(); });
      if ($('dl-folder')) $('dl-folder').onclick = () => run('folder');
      if ($('dl-zip')) $('dl-zip').onclick = () => run('zip');
      wireFoot();
    }
    async function run(mode) {
      const files = pick(), total = files.reduce((a, f) => a + f.size, 0);
      const st = { bytes: 0, done: 0, already: 0, failed: [] }, t0 = Date.now(), title = o.title + (what === 'photos' ? ' (photos)' : what === 'videos' ? ' (videos)' : '');
      ctl = new AbortController(); busy = true; window.__mutosDownloading = (window.__mutosDownloading || 0) + 1;
      body.innerHTML = '<div class="bar"><i id="dl-bar"></i></div><p class="m" id="dl-st">Starting…</p><p class="m cur" id="dl-cur"></p>' + foot();
      wireFoot();
      let cur = '';
      const tick = setInterval(() => {
        const sec = (Date.now() - t0) / 1000, spd = st.bytes / Math.max(sec, 1), left = (total - st.bytes) / Math.max(spd, 1);
        $('dl-bar').style.width = Math.min(100, total ? st.bytes / total * 100 : 0).toFixed(1) + '%';
        $('dl-st').textContent = num(st.done + st.already) + ' of ' + num(files.length) + ' files · ' + gb(st.bytes) + ' of ' + gb(total) + (spd > 1e4 ? ' · ' + gb(spd) + '/s' : '') + (st.bytes > 1e6 && left > 1 ? ' · about ' + dur(left) + ' left' : '');
        $('dl-cur').textContent = cur;
      }, 500);
      const onFile = f => { cur = f.path.concat(f.name).join(' › '); };
      let err = null;
      try {
        if (mode === 'folder') await toFolder(files, title, st, ctl.signal, onFile);
        else {
          const name = clean(title) + '.zip';
          if (canSave()) {
            const h = await window.showSaveFilePicker({ suggestedName: name, startIn: 'downloads', types: [{ description: 'Zip file', accept: { 'application/zip': ['.zip'] } }] });
            const out = await h.createWritable(), z = await zipResponse(files, title, st, ctl.signal, onFile);
            await z.res.body.pipeTo(out, { signal: ctl.signal });
          } else { const z = await zipResponse(files, title, st, ctl.signal, onFile); await swStream(z.res.body, name, z.length); }
        }
      } catch (e) { err = e; }
      clearInterval(tick); busy = false; window.__mutosDownloading = Math.max(0, (window.__mutosDownloading || 1) - 1);
      if (err && err.name === 'AbortError' && !ctl.signal.aborted) { choose(); return; }   // the save window was closed: back to the choices
      if (!document.getElementById('mdl')) return;
      $('dl-bar').style.width = err ? $('dl-bar').style.width : '100%';
      const msg = err ? (ctl.signal.aborted ? 'Stopped. ' + (mode === 'folder' ? 'Start again and pick the same folder: what is saved is skipped.' : 'Start the zip again to download it.') : 'It stopped: ' + err.message + (mode === 'folder' ? ' Start again and pick the same folder: what is saved is skipped.' : ''))
        : st.failed.length ? st.done + ' files ' + (mode === 'folder' ? 'saved' : 'in the zip') + (st.already ? ', ' + st.already + ' were there already' : '') + '. ' + st.failed.length + ' did not download: ' + st.failed.slice(0, 3).map(x => x.f.name).join(', ') + (st.failed.length > 3 ? '…' : '') + '. ' + (mode === 'folder' ? 'Start again and pick the same folder to try them again.' : 'Use Open in Google Drive for ' + (st.failed.length > 1 ? 'them' : 'it') + ', or tell Muto\'s.')
        : '✓ Done: ' + (mode === 'folder' ? st.done + ' files saved in the folder "' + clean(title) + '"' + (st.already ? ' (' + st.already + ' were there already)' : '') : 'the zip "' + clean(title) + '.zip" is in your Downloads') + '.';
      $('dl-st').innerHTML = '<span class="note ' + (err || st.failed.length ? 'bad' : 'ok') + '" style="display:block">' + esc(msg) + '</span>';
      $('dl-cur').textContent = '';
      body.querySelector('.row').outerHTML = foot('<button type="button" class="btn" id="dl-again">Back</button>');
      $('dl-again').onclick = () => choose(); wireFoot();
      if (o.toast && !err) o.toast(st.failed.length ? 'Some files did not download.' : 'Download finished.');
    }
  }
  window.MutosDownload = { open, kindOf, driveLink: l => /^https:\/\/(drive|docs)\.google\.com\//i.test(String(l || '')) };
})();
