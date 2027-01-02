// Muto's app · photos selected for editing (088, 2 Jan 2027, Ravi: "One person selects photos to be edited … whichever photos he
// selects can be uploaded on that job which goes to client's folder in drive and it must be linked to edited photos job. Once edited
// photos job is assigned to someone, he can easily see and download those selected photos.").
// Used on My work (mywork.html: the selector's and the editor's job cards) and the Work desk job sheet (desk.html).
//   MutosSel.info(c, jobId)                → job_sel_info (or null before 088)
//   MutosSel.html(info, { staff })          → the "Selected photos" box (empty string when the job has no selection)
//   MutosSel.wire(root, c, info, { toast, onChange, staff }) → its buttons: ⬆ Upload selected photos, 📍 Mark where they are,
//                                            ⬇ Download all, Open in Google Drive (studio), Clear (studio)
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const gb = n => !n ? '' : n >= 1073741824 ? (n / 1073741824).toFixed(n >= 10737418240 ? 0 : 1) + ' GB' : Math.max(1, Math.round(n / 1048576)) + ' MB';
  const day = t => t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  const wide = () => window.matchMedia('(min-width: 900px) and (hover: hover) and (pointer: fine)').matches;
  const CSS = '.psel{margin-top:10px;padding:10px 12px;border-radius:12px;background:#f4efe9;font-size:14px;line-height:1.45}.psel b.h{display:block;margin-bottom:2px}' +
    '.psel .pm{font-size:12.5px;color:var(--muted,#6f5f63)}.psel .pa{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.psel .pa .chip,.psel .pa a.chip{min-height:34px}' +
    '.psel.ok{background:#e3f0e6}.psel.wait{background:#fbf1d9}';
  function css() { if (!document.getElementById('psel-css')) { const s = document.createElement('style'); s.id = 'psel-css'; s.textContent = CSS; document.head.appendChild(s); } }

  async function info(c, id) {
    const { data, error } = await c.rpc('job_sel_info', { p_job: id });
    if (error) return /job_sel_info|function/.test(error.message) ? null : { error: error.message };
    return data;
  }
  const ready = i => !!(i && (i.folder && i.files || i.place));

  function html(i, o) {
    if (!i || i.error || !i.mode) return '';
    css(); o = o || {};
    const top = i.mode === 'top', r = ready(i);
    const head = top ? 'Selected photos' : i.mode === 'self' ? 'Photos to edit · you select them' : 'Photos to edit · selected by ' + (i.selector || 'someone');
    let body;
    if (r) {
      body = (i.folder && i.files ? '<div>☁ <b>' + i.files + ' photo' + (i.files === 1 ? '' : 's') + '</b>' + (i.bytes ? ' · ' + gb(i.bytes) : '') + ' on Google Drive</div>' : '') +
        (i.place ? '<div>💽 ' + esc(i.place) + (i.files && !i.folder ? ' · ' + i.files + ' photos' : '') + '</div>' : '') +
        (i.note ? '<div class="pm">' + esc(i.note) + '</div>' : '') +
        '<div class="pm">' + esc(day(i.at)) + (i.by ? ' · ' + esc(i.by) : '') + '</div>';
    } else body = '<div class="pm">' + (top || (i.mode === 'self' && i.can_set) ? 'Not added yet. Upload them, or mark the drive they are on.' : 'Waiting for the selection' + (i.selector ? ' by ' + esc(i.selector) : '') + '.') + '</div>';
    const forList = top && (i.for || []).length ? '<div class="pm">For: ' + i.for.map(f => esc(f.title) + (f.editor ? ' · ' + esc(f.editor) : '')).join(', ') + '</div>' : '';
    const acts = (i.folder && i.files ? '<button type="button" class="chip" data-psel="dl">⬇ Download all</button>' : '') +
      (i.folder && o.staff ? '<a class="chip" data-psel="gd" href="https://drive.google.com/drive/folders/' + esc(i.folder) + '" target="_blank" rel="noopener">Open in Google Drive</a>' : '') +
      (i.can_set ? '<button type="button" class="chip" data-psel="up">⬆ Upload' + (i.folder ? ' more' : ' selected photos') + '</button><button type="button" class="chip" data-psel="mk">📍 ' + (i.place ? 'Change where they are' : 'Mark where they are') + '</button>' : '') +
      (r && o.staff ? '<button type="button" class="chip" data-psel="clr">Clear</button>' : '');
    return '<div class="psel ' + (r ? 'ok' : 'wait') + '" data-psel-job="' + esc(i.job) + '"><b class="h">📸 ' + head + '</b>' + body + forList + (acts ? '<div class="pa">' + acts + '</div>' : '') + '</div>';
  }

  function sheet(inner) {
    const bg = document.createElement('div'); bg.className = 'sheet-bg';
    bg.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + inner + '</div>';
    bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
    document.body.appendChild(bg); return bg;
  }
  async function mark(c, i, o) {
    const dr = await c.from('drives').select('id, name, status').order('name');
    const drives = (dr.data || []).filter(d => !['retired', 'delivered'].includes(d.status));
    const bg = sheet('<h3>Where are the selected photos?</h3><p class="sub" style="margin:-4px 0 10px">' + esc(i.client || '') + ' · ' + esc(i.src_title || '') + '</p>' +
      '<div class="grid"><label class="wide">Drive<select class="in" id="ps-d"><option value="">Pick the drive…</option>' + drives.map(d => '<option value="' + esc(d.id) + '">' + esc(d.name) + '</option>').join('') + '</select></label>' +
      '<label class="wide">Folder on it<input class="in" id="ps-p" maxlength="200" placeholder="e.g. Sharma/Selected for editing" autocomplete="off" data-nosuggest></label>' +
      '<label>Photos (optional)<input class="in" id="ps-n" type="number" min="0" inputmode="numeric"></label>' +
      '<label class="wide">Note (optional)<input class="in" id="ps-note" maxlength="300" placeholder="e.g. RAW only, 3 folders"></label></div>' +
      '<p class="err" id="ps-err" style="color:#8a2e1e;font-size:13px;margin:8px 2px 0"></p>' +
      '<div class="pillrow"><button type="button" class="pillbtn light" id="ps-x">Cancel</button><button type="button" class="pillbtn" id="ps-go">Save</button></div>');
    const g = s => bg.querySelector(s), err = m => { g('#ps-err').textContent = m; };
    if (window.MutosFolderPicker) window.MutosFolderPicker.attach(g('#ps-p'), async () => {
      const d = drives.find(x => x.id === g('#ps-d').value); if (!d) { err('Pick the drive first.'); return null; }
      const out = []; for (let from = 0; from < 100000; from += 1000) { const r = await c.from('drive_items').select('path,size_label,files').eq('drive', d.id).is('removed_at', null).order('id').range(from, from + 999); if (r.error || !r.data) break; out.push(...r.data); if (r.data.length < 1000) break; }
      return { root: d.name, key: d.id, lines: out };
    });
    g('#ps-x').addEventListener('click', () => bg.remove());
    g('#ps-go').addEventListener('click', async () => {
      const d = drives.find(x => x.id === g('#ps-d').value);
      if (!d) return err('Pick the drive the selected photos are on.');
      const path = g('#ps-p').value.trim().replace(/^\/+|\/+$/g, '');
      if (!path) return err('Write or pick the folder on ' + d.name + '.');
      const place = d.name + ' › ' + path.split('/').map(x => x.trim()).filter(Boolean).join(' › ');
      const { data, error } = await c.rpc('job_sel_set', { p_job: i.src, p_mode: 'place', p_files: Number(g('#ps-n').value) || 0, p_bytes: 0, p_place: place, p_note: g('#ps-note').value.trim() || null });
      if (error || !data || data.error) return err(error ? error.message : data.error);
      bg.remove(); notify(c); if (o.toast) o.toast('Saved: ' + place + '. The editor can see it.'); if (o.onChange) o.onChange();
    });
  }
  function notify(c) { if (window.MutosWork && window.MutosWork.notifyJobs) window.MutosWork.notifyJobs(c); else c.auth.getSession().then(s => { const t = s && s.data && s.data.session && s.data.session.access_token; if (t) fetch('/api/notify-jobs', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }).catch(() => {}); }).catch(() => {}); }

  function wire(root, c, i, o) {
    o = o || {};
    const box = root.querySelector('.psel[data-psel-job="' + (window.CSS && window.CSS.escape ? window.CSS.escape(i.job) : i.job) + '"]'); if (!box) return;
    const on = (k, fn) => { const b = box.querySelector('[data-psel="' + k + '"]'); if (b) b.addEventListener('click', fn); };
    on('dl', () => {
      if (!window.MutosDownload) { if (o.toast) o.toast('Download is loading. Try again in a moment.', true); return; }
      window.MutosDownload.open({ c, job: i.job, title: (i.client ? i.client + ' · ' : '') + 'selected photos', link: o.staff && i.folder ? 'https://drive.google.com/drive/folders/' + i.folder : '', toast: o.toast });
    });
    on('up', () => {
      const url = '/uploads.html?j=' + encodeURIComponent(i.src);
      try { if (window.top !== window && window.top.MUTOS_TABS && window.top.MUTOS_TABS.open) { window.top.MUTOS_TABS.open(url); return; } } catch (e) {}
      if (wide()) window.open(url, '_blank', 'noopener'); else location.href = url;
    });
    on('mk', () => mark(c, i, o));
    on('clr', async () => {
      if (!confirm('Clear the selected photos from this job? Files already on Google Drive stay there.')) return;
      const { data, error } = await c.rpc('job_sel_set', { p_job: i.src, p_mode: 'clear', p_files: 0, p_bytes: 0, p_place: null, p_note: null });
      if (error || !data || data.error) { if (o.toast) o.toast(error ? error.message : data.error, true); return; }
      if (o.toast) o.toast('Cleared.'); if (o.onChange) o.onChange();
    });
  }
  window.MutosSel = { info, html, wire, ready };
})();
