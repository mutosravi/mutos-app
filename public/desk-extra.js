// Work desk: Editors and Deliveries tabs, and jobs picked from a client's After shoot (24 Dec 2026, Ravi; 074_work_deliveries.sql).
//  · Editors: every editor at once with the work in hand, progress, overdue, and the month (given / completed / pending / hours).
//  · Deliveries: clients whose shoots are over, each After shoot service a chip: green ready / delivered, orange pending, red past the
//    studio's due date (typed by hand; the client never sees it).
//  · deliveryRows(): a client's After shoot rows for "Add jobs" (one tap = a job linked to that row).
// ctx: { c, W, esc, toast, sup, today, people(), jobs(), weddings(), reload(), editJob(j), afterShoot(key) }
(function () {
  const pad = n => String(n).padStart(2, '0');
  const monthOf = d => String(d || '').slice(0, 7);
  const READY = ['ready', 'delivered'];
  const SW = { waiting: 'Not started', editing: 'Being edited', uploading: 'Uploading', ready: 'Ready', delivered: 'Delivered' };

  async function pageAll(mk) {
    const out = [];
    for (let from = 0; from < 50000; from += 1000) {
      const { data, error } = await mk().range(from, from + 999);
      if (error) throw error;
      out.push(...(data || [])); if (!data || data.length < 1000) break;
    }
    return out;
  }
  async function loadDeliveries(c) { return pageAll(() => c.from('client_deliveries').select('*').order('wedding_key').order('sort').order('id')); }

  // what kind of job a delivery row is (for the job's kind; the title stays the row's)
  function guessKind(t) {
    const s = String(t || '').toLowerCase();
    if (/reel/.test(s)) return 'reel';
    if (/teaser/.test(s)) return 'teaser';
    if (/trailer/.test(s)) return 'trailer';
    if (/highlight/.test(s)) return 'highlight';
    if (/full (video|film|length)|film/.test(s)) return 'full';
    if (/album (sel|pick)/.test(s)) return 'album_sel';
    if (/album/.test(s)) return 'album';
    if (/top|select/.test(s)) return 'top';
    if (/edited|photo|lr\b|retouch/.test(s)) return 'lr';
    return 'other';
  }
  // the board functions a row belongs to: "Full Video (Haldi)" / "Haldi: 1 Reel" → that function, else all
  function eventsFor(title, w, W) {
    const t = String(title || '').toLowerCase();
    const hit = w.events.filter(ev => { const n = String(W.fnName(ev, w) || '').toLowerCase().trim(); return n && (t.includes('(' + n + ')') || t.startsWith(n + ':')); });
    return hit.length ? hit : w.events;
  }

  // ---------- Editors ----------
  let edMonth = null;
  async function editors(host, x) {
    const { W, esc, c } = x, today = x.today; edMonth = edMonth || today.slice(0, 7);
    const [y, m] = edMonth.split('-').map(Number), last = new Date(Date.UTC(y, m, 0)).getUTCDate(), from = edMonth + '-01', to = edMonth + '-' + pad(last);
    host.innerHTML = '<div class="tools" style="margin-top:12px"><button type="button" class="chip-b" id="ed-prev" aria-label="Previous month">‹</button><b id="ed-m" style="min-width:120px;text-align:center">' + new Date(from + 'T12:00:00').toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) + '</b><button type="button" class="chip-b" id="ed-next" aria-label="Next month"' + (edMonth >= today.slice(0, 7) ? ' disabled' : '') + '>›</button></div><div id="ed-list" class="sub">Loading…</div>';
    const shift = n => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); edMonth = d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1); editors(host, x); };
    host.querySelector('#ed-prev').addEventListener('click', () => shift(-1));
    host.querySelector('#ed-next').addEventListener('click', () => shift(1));
    let reps = [];
    try { reps = await pageAll(() => c.from('work_reports').select('person, day, hours').gte('day', from).lte('day', to).order('id')); } catch (e) { reps = []; }
    const jobs = x.jobs(), people = x.people();
    const editorsList = people.filter(p => p.active && ((p.skills || []).some(s => ['video', 'photo', 'album'].includes(s)) || jobs.some(j => j.assignee === p.id)))
      .concat(people.filter(p => !p.active && jobs.some(j => j.assignee === p.id && W.OPEN.includes(j.status))));
    const inM = ts => { const d = W.istDate(ts); return d >= from && d <= to; };
    const cards = editorsList.map(p => {
      const mine = jobs.filter(j => j.assignee === p.id), open = mine.filter(j => W.OPEN.includes(j.status) || j.status === 'paused');
      const given = mine.filter(j => inM(j.created_at)), done = mine.filter(j => j.status === 'final' && j.done_at && inM(j.done_at));
      const pending = given.filter(j => j.status !== 'final'), late = open.filter(j => W.overdue(j));
      const hours = reps.filter(r => r.person === p.id).reduce((n, r) => n + Number(r.hours || 0), 0), days = new Set(reps.filter(r => r.person === p.id).map(r => r.day)).size;
      return { p, open, given, done, pending, late, hours, days };
    }).sort((a, b) => b.open.length - a.open.length || a.p.name.localeCompare(b.p.name));
    const order = ['changes', 'editing', 'todo', 'rendered', 'sent', 'paused'];
    host.querySelector('#ed-list').className = '';
    host.querySelector('#ed-list').innerHTML = (cards.length ? '<div class="edgrid">' + cards.map(k => '<div class="edc" data-ed="' + k.p.id + '">' +
      '<div class="edc-h"><b>' + esc(k.p.name) + '</b><span class="meta">' + esc((k.p.title || '').split('/')[0]) + '</span></div>' +
      '<div class="edc-s"><span><b>' + k.open.length + '</b>in hand</span><span class="' + (k.late.length ? 'bad' : '') + '"><b>' + k.late.length + '</b>overdue</span><span><b>' + k.given.length + '</b>given</span><span class="ok"><b>' + k.done.length + '</b>completed</span><span><b>' + k.pending.length + '</b>not completed</span><span><b>' + (Math.round(k.hours * 10) / 10) + '</b>hours · ' + k.days + ' d</span></div>' +
      (k.open.length ? k.open.sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || String(a.due || '9').localeCompare(String(b.due || '9'))).map(j =>
        '<button type="button" class="edj" data-job="' + j.id + '"><span class="nm">' + esc(W.jobName(j)) + '</span><span class="meta">' + esc(j.wedding_title || '') + (j.due ? ' · ' + (W.overdue(j) ? '<span class="late">due ' + esc(W.dayShort(j.due)) + '</span>' : 'due ' + esc(W.dayShort(j.due))) : '') + '</span>' +
        '<span class="edj-r">' + W.bar(j) + W.pill(j.status) + '</span></button>').join('') : '<p class="meta" style="margin:6px 0 0">Nothing in hand.</p>') + '</div>').join('') + '</div>'
      : '<div class="empty">No editors yet. Add people with the Video edit, Photo edit or Album design skill in People.</div>');
    host.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', () => x.editJob(jobs.find(j => j.id === b.dataset.job))));
  }

  // ---------- Deliveries ----------
  const df = { view: 'pending', q: '' };
  const stateOf = (d, today) => READY.includes(d.status) ? 'ok' : d.due_on && d.due_on < today ? 'late' : 'pend';
  async function deliveries(host, x) {
    const { W, esc, c, today } = x;
    host.innerHTML = '<div class="sub" style="margin-top:12px">Loading…</div>';
    let dels;
    try { dels = await loadDeliveries(c); } catch (e) { host.innerHTML = '<div class="empty">Could not load deliveries (' + esc(e.message || e) + '). Run supabase/035_after_shoot.sql first.</div>'; return; }
    const hasDue = !dels.length || 'due_on' in dels[0];
    const jobs = x.jobs(), people = x.people(), pname = id => (people.find(p => p.id === id) || {}).name || '';
    const ws = x.weddings().filter(w => w.last < today).sort((a, b) => b.last.localeCompare(a.last));
    const byKey = new Map(); dels.forEach(d => { if (!byKey.has(d.wedding_key)) byKey.set(d.wedding_key, []); byKey.get(d.wedding_key).push(d); });
    const rows = ws.map(w => { const ds = byKey.get(w.key) || []; const st = ds.map(d => stateOf(d, today)); return { w, ds, late: st.filter(s => s === 'late').length, pend: st.filter(s => s === 'pend').length, ok: st.filter(s => s === 'ok').length }; });
    const n = k => rows.filter(r => ({ pending: r.late + r.pend > 0, late: r.late > 0, none: !r.ds.length, done: r.ds.length && !r.late && !r.pend, all: true })[k]).length;
    const q = df.q.trim().toLowerCase();
    const list = rows.filter(r => ({ pending: r.late + r.pend > 0, late: r.late > 0, none: !r.ds.length, done: r.ds.length && !r.late && !r.pend, all: true })[df.view] && (!q || (r.w.title + ' ' + r.ds.map(d => d.title).join(' ')).toLowerCase().includes(q)))
      .sort((a, b) => (df.view === 'pending' || df.view === 'late' ? (b.late > 0) - (a.late > 0) : 0) || b.w.last.localeCompare(a.w.last));
    const tot = rows.reduce((s, r) => ({ late: s.late + r.late, pend: s.pend + r.pend, ok: s.ok + r.ok }), { late: 0, pend: 0, ok: 0 });
    const chip = d => { const s = stateOf(d, today), j = jobs.find(jb => jb.delivery === d.id);
      return '<button type="button" class="dchip ' + s + '" data-d="' + d.id + '" title="' + esc(SW[d.status] || d.status) + (d.due_on ? ' · due ' + W.dayShort(d.due_on) : '') + (j ? ' · ' + pname(j.assignee) : '') + '">' + esc(d.title) + (d.hidden ? ' 🔒' : '') + (d.due_on && s !== 'ok' ? '<small>' + esc(W.dayShort(d.due_on)) + '</small>' : '') + '</button>'; };
    host.innerHTML = '<div class="statgrid" style="margin-top:12px;grid-template-columns:repeat(3,minmax(0,1fr))"><div class="stat peach"><b>' + tot.late + '</b><span>overdue</span></div><div class="stat honey"><b>' + tot.pend + '</b><span>pending</span></div><div class="stat"><b>' + tot.ok + '</b><span>ready / delivered</span></div></div>' +
      (hasDue ? '' : '<p class="err">Run supabase/074_work_deliveries.sql to set due dates.</p>') +
      '<div class="tools"><input class="in" id="dq" type="search" placeholder="Search client or service" value="' + esc(df.q) + '" style="flex:1 1 200px"></div>' +
      '<div class="chips" style="margin:6px 0">' + [['pending', 'Pending'], ['late', 'Overdue'], ['done', 'All done'], ['none', 'Nothing listed'], ['all', 'All']].map(([k, l]) => '<button type="button" class="chip-b' + (df.view === k ? ' on' : '') + '" data-dv="' + k + '">' + l + ' · ' + n(k) + '</button>').join('') + '</div>' +
      '<p class="meta" style="margin:0 0 6px"><span class="dkey ok"></span>Ready / delivered <span class="dkey pend"></span>Pending <span class="dkey late"></span>Past due date · 🔒 team only</p>' +
      (list.length ? list.map(r => '<div class="drow" data-w="' + esc(r.w.key) + '"><div class="drow-h"><b>' + esc(r.w.title) + '</b><span class="meta">' + esc(W.dayShort(r.w.first)) + (r.w.last !== r.w.first ? '–' + esc(W.dayShort(r.w.last)) : '') + (r.ds.length ? ' · ' + r.ok + '/' + r.ds.length + ' done' : '') + '</span>' + (x.afterShoot ? '<button type="button" class="linkbtn" data-as="' + esc(r.w.key) + '">After shoot ›</button>' : '') + '</div>' +
        '<div class="dchips">' + (r.ds.length ? r.ds.map(chip).join('') : '<span class="meta">Nothing listed yet. Make the client\'s bill (linked to this client) or add services in After shoot.</span>') + '</div></div>').join('')
        : '<div class="empty">' + ({ pending: 'Nothing pending. 🎉', late: 'Nothing overdue.', done: 'No client with everything done yet.', none: 'Every past client has services listed.', all: 'No past clients.' })[df.view] + '</div>');
    host.querySelector('#dq').addEventListener('input', e => { df.q = e.target.value; clearTimeout(deliveries.t); deliveries.t = setTimeout(async () => { await deliveries(host, x); const i = host.querySelector('#dq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); });
    host.querySelectorAll('[data-dv]').forEach(b => b.addEventListener('click', () => { df.view = b.dataset.dv; deliveries(host, x); }));
    host.querySelectorAll('[data-as]').forEach(b => b.addEventListener('click', () => x.afterShoot(b.dataset.as)));
    host.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => {
      const d = dels.find(y => y.id === b.dataset.d), w = ws.find(y => y.key === d.wedding_key), j = jobs.find(jb => jb.delivery === d.id);
      const bg = W.sheet('<h3>' + esc(d.title) + '</h3><p class="sub">' + esc(w ? w.title : '') + ' · ' + esc(SW[d.status] || d.status) + (d.hidden ? ' · team only' : '') + '</p>' +
        (j ? '<div class="ans"><b>Job:</b> ' + esc(pname(j.assignee) || 'not assigned') + ' · ' + W.pill(j.status) + ' ' + esc(W.progressText(j)) + (j.due ? ' · editor due ' + esc(W.dayShort(j.due)) : '') + '</div>' : '<p class="meta">No job yet. Assign it from Jobs → ＋ Add jobs.</p>') +
        '<div class="form-grid" style="margin-top:10px"><label class="wide">Due date (team only, the client does not see it)<input class="in" id="dd" type="date" value="' + esc(d.due_on || '') + '"' + (x.sup || !hasDue ? ' disabled' : '') + '></label></div>' +
        '<div class="pillrow">' + (d.due_on && !x.sup ? '<button type="button" class="pillbtn light" id="dclr">Clear date</button>' : '') + (j ? '<button type="button" class="pillbtn light" id="djob">Open job</button>' : '') + '<button type="button" class="pillbtn light" id="dx">Close</button>' + (x.sup || !hasDue ? '' : '<button type="button" class="pillbtn" id="dsave">Save</button>') + '</div>');
      const close = () => bg.remove();
      bg.querySelector('#dx').addEventListener('click', close);
      const jb = bg.querySelector('#djob'); if (jb) jb.addEventListener('click', () => { close(); x.editJob(j); });
      const save = async v => {
        const { error } = await c.from('client_deliveries').update({ due_on: v || null }).eq('id', d.id);
        if (error) { x.toast('Could not save: ' + (/due_on/.test(error.message) ? 'run supabase/074_work_deliveries.sql first' : error.message), true); return; }
        close(); x.toast(v ? 'Due ' + W.dayShort(v) + '.' : 'Due date cleared.'); deliveries(host, x);
      };
      const sv = bg.querySelector('#dsave'); if (sv) sv.addEventListener('click', () => { const v = bg.querySelector('#dd').value; if (!v) { x.toast('Pick a date, or Clear date.', true); return; } save(v); });
      const cl = bg.querySelector('#dclr'); if (cl) cl.addEventListener('click', () => save(null));
    }));
  }

  // ---------- Add jobs from a client's After shoot ----------
  async function deliveryRows(c, key) {
    const { data, error } = await c.from('client_deliveries').select('*').eq('wedding_key', key).order('sort').order('created_at');
    if (error) throw error;
    return data || [];
  }

  const css = '.edgrid{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));margin-top:10px}' +
    '.edc{background:var(--surface);border-radius:16px;padding:12px 14px;box-shadow:var(--shadow)}.edc-h{display:flex;justify-content:space-between;gap:8px;align-items:baseline}.edc-h b{font-size:15px}' +
    '.edc-s{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:10px 0 6px}.edc-s span{background:var(--sand);border-radius:10px;padding:6px 8px;font-size:11.5px;color:var(--muted)}.edc-s span b{display:block;font-size:17px;color:var(--ink)}.edc-s .bad{background:var(--no-bg)}.edc-s .bad b{color:var(--no-ink)}.edc-s .ok{background:var(--ok-bg)}' +
    '.edj{display:grid;grid-template-columns:1fr auto;gap:2px 10px;width:100%;text-align:left;background:none;border:0;border-top:1px dashed var(--sand);padding:8px 0;font:inherit;color:var(--ink);cursor:pointer}.edj .nm{font-weight:600;font-size:13.5px}.edj .meta{grid-column:1;margin:0}.edj-r{grid-row:1/3;grid-column:2;display:flex;flex-direction:column;align-items:flex-end;gap:4px}' +
    '.drow{background:var(--surface);border-radius:14px;padding:10px 12px;margin-top:8px;box-shadow:var(--shadow)}.drow-h{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}.drow-h b{font-size:15px}.drow-h .linkbtn{margin-left:auto}' +
    '.dchips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.dchip{border:0;border-radius:999px;padding:6px 11px;font:600 12.5px var(--font-body);cursor:pointer;display:inline-flex;gap:6px;align-items:baseline}.dchip small{font-weight:500;opacity:.8}' +
    '.dchip.ok{background:#d6ebd9;color:#1f5a2c}.dchip.pend{background:#fbe3c4;color:#7a4a0c}.dchip.late{background:#f6cfc8;color:#8a1f12}' +
    '.dkey{display:inline-block;width:10px;height:10px;border-radius:50%;margin:0 4px 0 10px;vertical-align:-1px}.dkey:first-child{margin-left:0}.dkey.ok{background:#8cc79a}.dkey.pend{background:#f0b46a}.dkey.late{background:#e27a6a}' +
    '.asrow{display:flex;gap:8px;align-items:center;padding:7px 0;border-top:1px dashed var(--sand)}.asrow input{width:20px;height:20px;accent-color:var(--rose)}.asrow .meta{margin:0}.asrow.has{opacity:.55}';
  if (!document.getElementById('desk-extra-css')) { const st = document.createElement('style'); st.id = 'desk-extra-css'; st.textContent = css; document.head.appendChild(st); }

  window.MutosDeskExtra = { editors, deliveries, deliveryRows, guessKind, eventsFor, loadDeliveries };
})();
