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

  // past clients in the team's priority order (075): ranked first (1 = top), then the rest, overdue first, then the latest shoot first
  async function loadPri(c) { try { const r = await c.from('client_priority').select('wedding_key, rank'); return r.error ? null : new Map((r.data || []).map(y => [y.wedding_key, y.rank])); } catch (e) { return null; } }
  function pastRows(x, dels, pri) {
    const today = x.today, byKey = new Map(); dels.forEach(d => { if (!byKey.has(d.wedding_key)) byKey.set(d.wedding_key, []); byKey.get(d.wedding_key).push(d); });
    const rows = x.weddings().filter(w => w.last < today).map(w => { const ds = byKey.get(w.key) || []; const st = ds.map(d => stateOf(d, today));
      return { w, ds, late: st.filter(s => s === 'late').length, pend: st.filter(s => s === 'pend').length, ok: st.filter(s => s === 'ok').length }; });
    const rk = r => pri && pri.has(r.w.key) ? pri.get(r.w.key) : null;
    rows.sort((a, b) => { const ra = rk(a), rb = rk(b);
      if (ra != null || rb != null) return ra == null ? 1 : rb == null ? -1 : ra - rb;
      return (b.late > 0) - (a.late > 0) || b.w.last.localeCompare(a.w.last); });
    rows.forEach((r, i) => { r.place = i + 1; r.ranked = rk(r) != null; });
    return rows;
  }

  // assign from the Editors table (24 Dec 2026, Ravi: "assign job directly from editor's table … a list of deliveries opens as per delivery
  // tab with priority marked and I can click on any task to directly assign"): every delivery of a past client with no job yet, not ready
  async function assignTo(p, x, after) {
    const { W, esc, c, today } = x;
    let dels; try { dels = await loadDeliveries(c); } catch (e) { x.toast('Could not load deliveries: ' + (e.message || e), true); return; }
    const pri = await loadPri(c), jobs = x.jobs(), rows = pastRows(x, dels, pri);
    const free = d => !READY.includes(d.status) && !jobs.some(j => j.delivery === d.id);
    const groups = rows.map(r => ({ r, ds: r.ds.filter(free) })).filter(g => g.ds.length);
    const open = jobs.filter(j => j.assignee === p.id && inHandJ(j)).length;
    const bg = W.sheet('<h3>Assign to ' + esc(p.name) + '</h3><p class="sub">' + open + ' in hand · tap a task to give it to ' + esc(p.name.split(' ')[0]) + '</p>' +
      '<div class="form-grid"><label>Due date (optional)<input class="in" id="asg-due" type="date"></label><label>Search<input class="in" id="asg-q" type="search" placeholder="Client or task" data-nosuggest></label></div>' +
      '<div id="asg-list">' + (groups.length ? groups.map(g => '<div class="asgc" data-w="' + esc(g.r.w.key) + '"><div class="asgc-h"><span class="drank' + (g.r.ranked ? ' on' : '') + '">' + g.r.place + '</span><b>' + esc(g.r.w.title) + '</b><span class="meta">' + esc(W.dayShort(g.r.w.last)) + '</span></div>' +
        g.ds.map(d => { const s = stateOf(d, today); return '<button type="button" class="dchip ' + s + ' asg" data-d="' + d.id + '">' + esc(d.title) + (d.due_on ? '<small>' + esc(W.dayShort(d.due_on)) + '</small>' : '') + '</button>'; }).join('') + '</div>').join('')
        : '<div class="empty">Every delivery of past clients already has a job or is ready.</div>') + '</div>' +
      '<div class="pillrow"><button type="button" class="pillbtn" id="asg-x">Done</button></div>');
    let made = 0;
    const close = () => { bg.remove(); if (made && after) after(); };
    bg.querySelector('#asg-x').addEventListener('click', close);
    bg.querySelector('#asg-q').addEventListener('input', e => { const q = e.target.value.trim().toLowerCase();
      bg.querySelectorAll('.asgc').forEach(cl => { let any = false; const t = cl.querySelector('b').textContent.toLowerCase();
        cl.querySelectorAll('.asg').forEach(b => { const hit = !q || t.includes(q) || b.textContent.toLowerCase().includes(q); b.hidden = !hit; any = any || hit; }); cl.hidden = !any; }); });
    bg.querySelectorAll('.asg').forEach(b => b.addEventListener('click', async () => {
      if (b.disabled) return; b.disabled = true;
      const d = dels.find(y => y.id === b.dataset.d), w = rows.find(r => r.w.key === d.wedding_key).w;
      const row = jobRowFor(d, w, W, p, bg.querySelector('#asg-due').value);
      const { error } = await c.from('work_jobs').insert(row);
      if (!error) W.notifyJobs(c);
      if (error) { b.disabled = false; x.toast('Could not assign: ' + error.message, true); return; }
      made++; b.classList.add('given'); b.innerHTML = '✓ ' + esc(d.title) + ' · ' + esc(p.name.split(' ')[0]);
      x.toast(d.title + ' → ' + p.name + '.');
    }));
  }

  // in hand = work still with the editor (26 Dec 2026, Ravi: rendered and sent to client are not in hand)
  const HAND = ['todo', 'editing', 'changes', 'paused'], inHandJ = j => HAND.includes(j.status);
  // editors who can take work: active people with an edit skill, or anyone who already has jobs
  function editorsOf(people, jobs) {
    return people.filter(p => p.active && ((p.skills || []).some(s => ['video', 'photo', 'album'].includes(s)) || jobs.some(j => j.assignee === p.id)));
  }
  function jobRowFor(d, w, W, p, due) {
    return { wedding_key: w.key, wedding_title: w.title.slice(0, 120), wedding_date: w.first, event_ids: eventsFor(d.title, w, W).map(ev => ev.id), kind: guessKind(d.title), title: d.title.slice(0, 120), delivery: d.id,
      assignee: p.id, due: due || null };
  }
  // editor picker (26 Dec 2026, Ravi: assign from the Deliveries tab too): chips with how many jobs each has in hand
  function pickHtml(eds, jobs, W, esc) {
    const inHand = p => jobs.filter(j => j.assignee === p.id && inHandJ(j)).length;
    return eds.length ? '<div class="dpick" role="radiogroup" aria-label="Editor">' + eds.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p =>
      '<button type="button" class="dpe" role="radio" aria-checked="false" data-pe="' + p.id + '">' + esc(p.name) + '<small>' + inHand(p) + ' in hand</small></button>').join('') + '</div>'
      : '<p class="meta">No editors yet. Add the Video edit, Photo edit or Album design skill in People.</p>';
  }
  function wirePick(root, onPick) {
    root.querySelectorAll('.dpe').forEach(b => b.addEventListener('click', () => {
      root.querySelectorAll('.dpe').forEach(o => { const on = o === b; o.classList.toggle('on', on); o.setAttribute('aria-checked', on); }); onPick(b.dataset.pe); }));
  }
  // a client's tasks with no job, ticked ones go to one editor
  async function assignClient(x, w, ds, after) {
    const { W, esc, c } = x, jobs = x.jobs(), people = x.people(), eds = editorsOf(people, jobs);
    let pid = null;
    const bg = W.sheet('<h3>Assign · ' + esc(w.title) + '</h3>' +
      '<div class="dtick">' + ds.map(d => '<label class="dtk"><input type="checkbox" value="' + d.id + '"> ' + esc(d.title) + (d.due_on ? ' <small>due ' + esc(W.dayShort(d.due_on)) + '</small>' : '') + '</label>').join('') + '</div>' +
      '<label class="dtk all"><input type="checkbox" id="dk-all"> All</label>' +
      '<h5 class="dh5">Editor</h5>' + pickHtml(eds, jobs, W, esc) +
      '<div class="form-grid"><label>Editor due (optional)<input class="in" id="dk-due" type="date"></label></div>' +
      '<p class="err" id="dk-err" hidden></p>' +
      '<div class="pillrow"><button type="button" class="pillbtn light" id="dk-x">Cancel</button><button type="button" class="pillbtn" id="dk-go">Assign</button></div>');
    const err = t => { const e = bg.querySelector('#dk-err'); e.textContent = t; e.hidden = !t; };
    const boxes = () => [...bg.querySelectorAll('.dtick input')];
    bg.querySelector('#dk-all').addEventListener('change', e => boxes().forEach(b => { b.checked = e.target.checked; }));
    wirePick(bg, id => { pid = id; err(''); });
    bg.querySelector('#dk-x').addEventListener('click', () => bg.remove());
    bg.querySelector('#dk-go').addEventListener('click', async e => {
      const ids = boxes().filter(b => b.checked).map(b => b.value), p = people.find(y => y.id === pid);
      if (!ids.length) return err('Tick at least one task.');
      if (!p) return err('Pick an editor.');
      e.target.disabled = true; e.target.textContent = 'Assigning…';
      const due = bg.querySelector('#dk-due').value;
      const { error } = await c.from('work_jobs').insert(ids.map(id => jobRowFor(ds.find(d => d.id === id), w, W, p, due)));
      if (!error) W.notifyJobs(c);
      if (error) { e.target.disabled = false; e.target.textContent = 'Assign'; return err('Could not assign: ' + error.message); }
      bg.remove(); x.toast(ids.length + (ids.length === 1 ? ' task' : ' tasks') + ' → ' + p.name + '.'); if (after) after();
    });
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
    const editorsList = editorsOf(people, jobs)
      .concat(people.filter(p => !p.active && jobs.some(j => j.assignee === p.id && inHandJ(j))));
    const inM = ts => { const d = W.istDate(ts); return d >= from && d <= to; };
    const rows = editorsList.map(p => {
      const mine = jobs.filter(j => j.assignee === p.id), open = mine.filter(inHandJ);
      const given = mine.filter(j => inM(j.created_at)), done = mine.filter(j => j.status === 'final' && j.done_at && inM(j.done_at));
      const pending = given.filter(j => j.status !== 'final'), late = open.filter(j => W.overdue(j));
      const hours = reps.filter(r => r.person === p.id).reduce((n, r) => n + Number(r.hours || 0), 0), days = new Set(reps.filter(r => r.person === p.id).map(r => r.day)).size;
      return { p, open, given, done, pending, late, hours: Math.round(hours * 10) / 10, days };
    });
    // columns (24 Dec 2026, Ravi: a table with clickable details); the header's title says what each number counts
    const COLS = [['name', 'Editor', ''], ['open', 'In hand', 'To do, editing, changes asked or paused (any month). Rendered and sent to client are not counted'], ['late', 'Overdue', 'Jobs in hand past their due date'],
      ['given', 'Given', 'Jobs assigned to him this month'], ['done', 'Completed', 'Jobs he finished (Final) this month'],
      ['pending', 'Not completed', 'Jobs given this month and not finished yet'], ['hours', 'Hours', 'Hours in his daily work reports this month · days reported']].concat(x.sup ? [] : [['asg', '', '']]);
    const val = (k, col) => col === 'asg' ? 0 : col === 'name' ? k.p.name : col === 'hours' ? k.hours : k[col].length;
    rows.sort((a, b) => { const va = val(a, edSort.k), vb = val(b, edSort.k);
      return (edSort.k === 'name' ? String(va).localeCompare(String(vb)) : (vb - va)) * (edSort.up ? -1 : 1) || a.p.name.localeCompare(b.p.name); });
    const order = ['changes', 'editing', 'todo', 'paused'];
    const jobRow = j => '<button type="button" class="edj" data-job="' + j.id + '"><span class="nm">' + esc(W.jobName(j)) + '</span><span class="meta">' + esc(j.wedding_title || '') +
      (j.due ? ' · ' + (W.overdue(j) ? '<span class="late">due ' + esc(W.dayShort(j.due)) + '</span>' : 'due ' + esc(W.dayShort(j.due))) : '') + '</span><span class="edj-r">' + W.bar(j) + W.pill(j.status) + '</span></button>';
    const group = (t, list, empty) => '<div class="edg"><h5>' + t + ' · ' + list.length + '</h5>' + (list.length ? list.map(jobRow).join('') : '<p class="meta">' + empty + '</p>') + '</div>';
    const detail = k => '<div class="eddet">' +
      group('In hand', k.open.slice().sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || String(a.due || '9').localeCompare(String(b.due || '9'))), 'Nothing in hand.') +
      group('Completed this month', k.done.slice().sort((a, b) => String(b.done_at).localeCompare(String(a.done_at))), 'None yet.') +
      group('Given this month, not completed', k.pending, 'None.') + '</div>';
    const list = host.querySelector('#ed-list'); list.className = '';
    if (!rows.length) { list.innerHTML = '<div class="empty">No editors yet. Add people with the Video edit, Photo edit or Album design skill in People.</div>'; return; }
    list.innerHTML = '<div class="edwrap"><table class="edt"><thead><tr>' + COLS.map(([k, l, t]) => k === 'asg' ? '<th></th>' : '<th' + (t ? ' title="' + esc(t) + '"' : '') + '><button type="button" class="edsort' + (edSort.k === k ? ' on' : '') + '" data-es="' + k + '">' + l + (edSort.k === k ? (edSort.up ? ' ▲' : ' ▼') : '') + '</button></th>').join('') + '</tr></thead><tbody>' +
      rows.map(k => '<tr class="edr' + (edOpen === k.p.id ? ' open' : '') + '" data-ed="' + k.p.id + '" tabindex="0" aria-expanded="' + (edOpen === k.p.id) + '"><td><b>' + esc(k.p.name) + '</b><span class="meta">' + esc((k.p.title || '').split('/')[0]) + '</span></td>' +
        '<td>' + k.open.length + '</td><td class="' + (k.late.length ? 'bad' : '') + '">' + k.late.length + '</td><td>' + k.given.length + '</td><td class="' + (k.done.length ? 'ok' : '') + '">' + k.done.length + '</td><td>' + k.pending.length + '</td><td>' + k.hours + '<span class="meta"> · ' + k.days + ' d</span></td>' + (x.sup ? '' : '<td><button type="button" class="pillbtn light edasg" data-asg="' + k.p.id + '">＋ Assign</button></td>') + '</tr>' +
        (edOpen === k.p.id ? '<tr class="edx"><td colspan="' + COLS.length + '">' + detail(k) + '</td></tr>' : '')).join('') + '</tbody></table></div>';
    list.querySelectorAll('[data-es]').forEach(b => b.addEventListener('click', () => { const k = b.dataset.es; edSort = { k, up: edSort.k === k ? !edSort.up : false }; editors(host, x); }));
    list.querySelectorAll('tr.edr').forEach(r => { const go = () => { edOpen = edOpen === r.dataset.ed ? null : r.dataset.ed; editors(host, x); };
      r.addEventListener('click', go); r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }); });
    list.querySelectorAll('[data-job]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); x.editJob(jobs.find(j => j.id === b.dataset.job)); }));
    list.querySelectorAll('[data-asg]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); assignTo(people.find(p => p.id === b.dataset.asg), x, async () => { await x.reload(); editors(host, x); }); }));
  }
  let edSort = { k: 'open', up: false }, edOpen = null;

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
    const pri = await loadPri(c), canDrag = !!pri && !x.sup, rows = pastRows(x, dels, pri), ws = rows.map(r => r.w);
    const n = k => rows.filter(r => ({ pending: r.late + r.pend > 0, late: r.late > 0, none: !r.ds.length, done: r.ds.length && !r.late && !r.pend, all: true })[k]).length;
    const q = df.q.trim().toLowerCase();
    const list = rows.filter(r => ({ pending: r.late + r.pend > 0, late: r.late > 0, none: !r.ds.length, done: r.ds.length && !r.late && !r.pend, all: true })[df.view] && (!q || (r.w.title + ' ' + r.ds.map(d => d.title).join(' ')).toLowerCase().includes(q)))
      ;
    const tot = rows.reduce((s, r) => ({ late: s.late + r.late, pend: s.pend + r.pend, ok: s.ok + r.ok }), { late: 0, pend: 0, ok: 0 });
    const chip = d => { const s = stateOf(d, today), j = jobs.find(jb => jb.delivery === d.id);
      return '<button type="button" class="dchip ' + s + '" data-d="' + d.id + '" title="' + esc(SW[d.status] || d.status) + (d.due_on ? ' · due ' + W.dayShort(d.due_on) : '') + (j ? ' · ' + pname(j.assignee) : '') + '">' + esc(d.title) + (d.hidden ? ' 🔒' : '') + (j && s !== 'ok' ? '<small class="dwho">' + esc(pname(j.assignee).split(' ')[0]) + '</small>' : '') + (d.due_on && s !== 'ok' ? '<small>' + esc(W.dayShort(d.due_on)) + '</small>' : '') + '</button>'; };
    const freeOf = r => r.ds.filter(d => !READY.includes(d.status) && !jobs.some(j => j.delivery === d.id));
    host.innerHTML = '<div class="statgrid" style="margin-top:12px;grid-template-columns:repeat(3,minmax(0,1fr))"><div class="stat peach"><b>' + tot.late + '</b><span>overdue</span></div><div class="stat honey"><b>' + tot.pend + '</b><span>pending</span></div><div class="stat"><b>' + tot.ok + '</b><span>ready / delivered</span></div></div>' +
      (hasDue ? '' : '<p class="err">Run supabase/074_work_deliveries.sql to set due dates.</p>') +
      '<div class="tools"><input class="in" id="dq" type="search" placeholder="Search client or service" value="' + esc(df.q) + '" style="flex:1 1 200px"></div>' +
      '<div class="chips" style="margin:6px 0">' + [['pending', 'Pending'], ['late', 'Overdue'], ['done', 'All done'], ['none', 'Nothing listed'], ['all', 'All']].map(([k, l]) => '<button type="button" class="chip-b' + (df.view === k ? ' on' : '') + '" data-dv="' + k + '">' + l + ' · ' + n(k) + '</button>').join('') + '</div>' +
      '<p class="meta" style="margin:0 0 6px"><span class="dkey ok"></span>Ready / delivered <span class="dkey pend"></span>Pending <span class="dkey late"></span>Past due date · 🔒 team only</p>' +
      (list.length ? list.map(r => '<div class="drow" data-w="' + esc(r.w.key) + '"><div class="drow-h">' + (canDrag ? '<button type="button" class="dgrip" data-grip aria-label="Drag to change priority" title="Drag to change priority">⋮⋮</button>' : '') + '<span class="drank' + (r.ranked ? ' on' : '') + '">' + r.place + '</span><b>' + esc(r.w.title) + '</b><span class="meta">' + esc(W.dayShort(r.w.first)) + (r.w.last !== r.w.first ? '–' + esc(W.dayShort(r.w.last)) : '') + (r.ds.length ? ' · ' + r.ok + '/' + r.ds.length + ' done' : '') + '</span>' + (!x.sup && freeOf(r).length ? '<button type="button" class="pillbtn light dasg" data-asgw="' + esc(r.w.key) + '">Assign</button>' : '') + (x.afterShoot ? '<button type="button" class="linkbtn" data-as="' + esc(r.w.key) + '">After shoot ›</button>' : '') + '</div>' +
        '<div class="dchips">' + (r.ds.length ? r.ds.map(chip).join('') : '<span class="meta">Nothing listed yet. Make the client\'s bill (linked to this client) or add services in After shoot.</span>') + '</div></div>').join('')
        : '<div class="empty">' + ({ pending: 'Nothing pending. 🎉', late: 'Nothing overdue.', done: 'No client with everything done yet.', none: 'Every past client has services listed.', all: 'No past clients.' })[df.view] + '</div>');
    host.querySelector('#dq').addEventListener('input', e => { df.q = e.target.value; clearTimeout(deliveries.t); deliveries.t = setTimeout(async () => { await deliveries(host, x); const i = host.querySelector('#dq'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); });
    host.querySelectorAll('[data-dv]').forEach(b => b.addEventListener('click', () => { df.view = b.dataset.dv; deliveries(host, x); }));
    host.querySelectorAll('[data-as]').forEach(b => b.addEventListener('click', () => x.afterShoot(b.dataset.as)));
    const again = async () => { await x.reload(); deliveries(host, x); };
    host.querySelectorAll('[data-asgw]').forEach(b => b.addEventListener('click', () => { const r = rows.find(y => y.w.key === b.dataset.asgw); assignClient(x, r.w, freeOf(r), again); }));
    // drag a client by ⋮⋮ (mouse or finger), or move it with the arrow keys; the whole order of past clients is saved for the team
    const saveOrder = async () => {
      const shown = [...host.querySelectorAll('.drow[data-w]')].map(el => el.dataset.w), shownSet = new Set(shown);
      let k = 0; const all = rows.map(r => shownSet.has(r.w.key) ? shown[k++] : r.w.key);   // the shown clients take the places they held, in the new order
      if (all.every((key, i) => key === rows[i].w.key)) return;
      const { data, error } = await c.rpc('client_priority_set', { p_keys: all });
      if (error || (data && data.error)) { x.toast('Could not save the order: ' + ((data && data.error) || error.message), true); deliveries(host, x); return; }
      x.toast('Priority saved.'); deliveries(host, x);
    };
    host.querySelectorAll('[data-grip]').forEach(g => {
      const row = g.closest('.drow');
      g.addEventListener('keydown', e => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault();
        const sib = e.key === 'ArrowUp' ? row.previousElementSibling : row.nextElementSibling;
        if (!sib || !sib.classList.contains('drow')) return;
        if (e.key === 'ArrowUp') sib.before(row); else sib.after(row);
        g.focus(); clearTimeout(saveOrder.t); saveOrder.t = setTimeout(saveOrder, 700);
      });
      g.addEventListener('pointerdown', e => {
        if (e.button > 0) return; e.preventDefault();   // listeners on the window: moving the row in the page drops a pointer capture
        row.classList.add('dragging');
        const move = ev => {
          const sibs = [...host.querySelectorAll('.drow[data-w]')].filter(el => el !== row);
          const after = sibs.find(el => { const b = el.getBoundingClientRect(); return ev.clientY < b.top + b.height / 2; });
          if (after) { if (row.nextElementSibling !== after) after.before(row); } else if (sibs.length) sibs[sibs.length - 1].after(row);
          if (ev.clientY < 60) window.scrollBy(0, -12); else if (ev.clientY > innerHeight - 60) window.scrollBy(0, 12);
        };
        const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); row.classList.remove('dragging'); saveOrder(); };
        addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', up);
      });
    });
    host.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => {
      const d = dels.find(y => y.id === b.dataset.d), w = ws.find(y => y.key === d.wedding_key), j = jobs.find(jb => jb.delivery === d.id);
      const canAsg = !j && !x.sup && w && !READY.includes(d.status);
      const bg = W.sheet('<h3>' + esc(d.title) + '</h3><p class="sub">' + esc(w ? w.title : '') + ' · ' + esc(SW[d.status] || d.status) + (d.hidden ? ' · team only' : '') + '</p>' +
        (j ? '<div class="ans"><b>Job:</b> ' + esc(pname(j.assignee) || 'not assigned') + ' · ' + W.pill(j.status) + ' ' + esc(W.progressText(j)) + (j.due ? ' · editor due ' + esc(W.dayShort(j.due)) : '') + '</div>' : (canAsg ? '<h5 class="dh5">Assign to</h5>' + pickHtml(editorsOf(people, jobs), jobs, W, esc) +
          '<div class="form-grid"><label>Editor due (optional)<input class="in" id="dad" type="date"></label><label style="align-self:end"><button type="button" class="pillbtn" id="dago" disabled>Assign</button></label></div><p class="err" id="daerr" hidden></p>'
          : '<p class="meta">No job yet.</p>')) +
        '<div class="form-grid" style="margin-top:10px"><label class="wide">Due date (team only, the client does not see it)<input class="in" id="dd" type="date" value="' + esc(d.due_on || '') + '"' + (x.sup || !hasDue ? ' disabled' : '') + '></label></div>' +
        '<div class="pillrow">' + (d.due_on && !x.sup ? '<button type="button" class="pillbtn light" id="dclr">Clear date</button>' : '') + (j ? '<button type="button" class="pillbtn light" id="djob">Open job</button>' : '') + '<button type="button" class="pillbtn light" id="dx">Close</button>' + (x.sup || !hasDue ? '' : '<button type="button" class="pillbtn" id="dsave">Save</button>') + '</div>');
      const close = () => bg.remove();
      bg.querySelector('#dx').addEventListener('click', close);
      const jb = bg.querySelector('#djob'); if (jb) jb.addEventListener('click', () => { close(); x.editJob(j); });
      const go = bg.querySelector('#dago');
      if (go) {
        let pid = null; wirePick(bg, id => { pid = id; go.disabled = false; });
        go.addEventListener('click', async () => {
          const p = people.find(y => y.id === pid), er = bg.querySelector('#daerr');
          if (!p) { er.textContent = 'Pick an editor.'; er.hidden = false; return; }
          go.disabled = true; go.textContent = 'Assigning…';
          const { error } = await c.from('work_jobs').insert(jobRowFor(d, w, W, p, bg.querySelector('#dad').value));
          if (!error) W.notifyJobs(c);
          if (error) { go.disabled = false; go.textContent = 'Assign'; er.textContent = 'Could not assign: ' + error.message; er.hidden = false; return; }
          close(); x.toast(d.title + ' → ' + p.name + '.'); again();
        });
      }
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

  const css = '.edwrap{overflow-x:auto;margin-top:10px;background:var(--surface);border-radius:16px;box-shadow:var(--shadow)}' +
    '.edt{width:100%;border-collapse:collapse;font-size:13.5px;min-width:640px}.edt th{text-align:left;padding:0;border-bottom:1px solid var(--sand);position:sticky;top:0;background:var(--surface)}' +
    '.edsort{background:none;border:0;font:600 12px var(--font-body);color:var(--muted);padding:10px 12px;cursor:pointer;white-space:nowrap}.edsort.on{color:var(--ink)}' +
    '.edt td{padding:10px 12px;border-bottom:1px solid var(--sand);vertical-align:middle}.edt td:not(:first-child){font-variant-numeric:tabular-nums;font-weight:600}.edt td .meta{display:block;margin:0;font-weight:400}' +
    '.edt td.bad{color:var(--no-ink)}.edt td.ok{color:#1f5a2c}.edr{cursor:pointer}.edr:hover,.edr.open{background:var(--sand)}.edr:focus-visible{outline:2px solid var(--rose);outline-offset:-2px}' +
    '.edasg{white-space:nowrap;padding:6px 12px;font-size:12.5px}.asgc{border-top:1px solid var(--sand);padding:10px 0}.asgc-h{display:flex;gap:8px;align-items:center;margin-bottom:6px}.asgc .dchip{margin:0 6px 6px 0}.dchip.given{background:var(--ink);color:#fff;cursor:default}' +
    '.edx td{background:#fbf8f4;padding:6px 12px 12px}.eddet{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}.edg h5{margin:6px 0 2px;font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}.edg .meta{margin:4px 0}' +
    '.edj{display:grid;grid-template-columns:1fr auto;gap:2px 10px;width:100%;text-align:left;background:none;border:0;border-top:1px dashed var(--sand);padding:8px 0;font:inherit;color:var(--ink);cursor:pointer}.edj .nm{font-weight:600;font-size:13.5px}.edj .meta{grid-column:1;margin:0}.edj-r{grid-row:1/3;grid-column:2;display:flex;flex-direction:column;align-items:flex-end;gap:4px}' +
    '.drow{background:var(--surface);border-radius:14px;padding:10px 12px;margin-top:8px;box-shadow:var(--shadow)}.drow.dragging{opacity:.85;box-shadow:0 8px 24px rgba(0,0,0,.18);outline:2px solid var(--rose)}.drow-h{display:flex;gap:8px;align-items:center;flex-wrap:wrap}' +
    '.dgrip{border:0;background:none;color:var(--muted);font-size:16px;letter-spacing:-3px;padding:4px 8px 4px 2px;cursor:grab;touch-action:none;line-height:1}.dgrip:active{cursor:grabbing}.dgrip:focus-visible{outline:2px solid var(--rose);border-radius:6px}' +
    '.drank{min-width:22px;height:22px;border-radius:999px;background:var(--sand);color:var(--muted);font:600 11.5px var(--font-body);display:inline-flex;align-items:center;justify-content:center;padding:0 6px}.drank.on{background:var(--ink);color:#fff}.drow-h b{font-size:15px}.drow-h .linkbtn{margin-left:auto}' +
    '.dchips{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.dchip{border:0;border-radius:999px;padding:6px 11px;font:600 12.5px var(--font-body);cursor:pointer;display:inline-flex;gap:6px;align-items:baseline}.dchip small{font-weight:500;opacity:.8}' +
    '.dpick{display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 10px}.dpe{border:1px solid var(--sand);background:#fff;border-radius:10px;padding:7px 11px;font:600 13px var(--font-body);cursor:pointer;display:flex;flex-direction:column;align-items:flex-start;text-align:left}.dpe small{font-weight:500;opacity:.7;font-size:11.5px}.dpe.on{background:var(--ink);color:#fff;border-color:var(--ink)}' +
    '.dh5{margin:12px 0 4px;font-size:13px}.dtick{display:flex;flex-direction:column;gap:4px;max-height:40vh;overflow:auto;margin:8px 0 4px}.dtk{display:flex;gap:8px;align-items:center;font-size:14px}.dtk small{opacity:.7}.dtk.all{font-weight:600;margin-bottom:4px}.dasg{margin-left:auto;padding:5px 12px;font-size:12.5px}.dchip small.dwho{opacity:.75}' +
    '.dchip.ok{background:#d6ebd9;color:#1f5a2c}.dchip.pend{background:#fbe3c4;color:#7a4a0c}.dchip.late{background:#f6cfc8;color:#8a1f12}' +
    '.dkey{display:inline-block;width:10px;height:10px;border-radius:50%;margin:0 4px 0 10px;vertical-align:-1px}.dkey:first-child{margin-left:0}.dkey.ok{background:#8cc79a}.dkey.pend{background:#f0b46a}.dkey.late{background:#e27a6a}' +
    '.asrow{display:flex;gap:8px;align-items:center;padding:7px 0;border-top:1px dashed var(--sand)}.asrow input{width:20px;height:20px;accent-color:var(--rose)}.asrow .meta{margin:0}.asrow.has{opacity:.55}';
  if (!document.getElementById('desk-extra-css')) { const st = document.createElement('style'); st.id = 'desk-extra-css'; st.textContent = css; document.head.appendChild(st); }

  window.MutosDeskExtra = { assignTo, editors, deliveries, deliveryRows, guessKind, eventsFor, loadDeliveries };
})();
