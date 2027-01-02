// Muto's app, owner and managers: the Clients window. One secret link per wedding; the family fills each function's
// time, venue, address, contact and notes (public/client.html). The board keeps their function list up to date (client_feed).
(function () {
  const app = window.mutosApp;
  let api = null, links = [], itin = [], applied = [], lastSig = new Map(), bookings = [], payments = [], packages = [], claims = [], dels = [], accounts = [], reqs = [], reqJobs = [], reviewJobs = [], peopleList = [];
  const sup = () => window.__mutosRole === 'supervisor'; // supervisor: Gmails, WhatsApp, answers, editing the form; no money
  const inr = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const KIND_LABELS = [['reel', 'Reel'], ['teaser', 'Teaser'], ['trailer', 'Trailer'], ['highlight', 'Highlight film'], ['full', 'Full film'], ['top', 'Photo selection'], ['lr', 'LR edit'], ['album_sel', 'Album selection'], ['album', 'Album design'], ['other', 'Other']];
  const kindLabel = k => (KIND_LABELS.find(x => x[0] === k) || [k, k])[1];
  const itemText = it => kindLabel(it.kind) + (it.per === 'function' ? ' (each function)' : '') + (it.qty ? ' · ' + it.qty : '') + (it.note ? ' · ' + it.note : '');
  // same sums as booking_summary() in 009_bookings.sql
  function money(key) {
    const b = bookings.find(x => x.wedding_key === key); if (!b) return null;
    const t = todayIST(), paid = payments.filter(p => p.wedding_key === key).reduce((s2, p) => s2 + Number(p.amount), 0);
    const plan = (b.plan || []).slice().sort((x, y) => String(x.due).localeCompare(String(y.due)));
    const lateBy = plan.filter(x => addDaysStr(x.due, b.grace_days) < t).reduce((s2, x) => s2 + Number(x.amount), 0);
    let upto = 0, next = null; for (const x of plan) { upto += Number(x.amount); if (upto > paid) { next = x; break; } }
    const overdue = Math.max(0, lateBy - paid);
    return { b, paid, pending: Math.max(0, Number(b.total) - paid), overdue, next, soon: next && next.due >= t && next.due <= addDaysStr(t, 7) };
  }
  const todayIST = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const dShort = d => new Date(String(d) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
  // 046: download links end on expires_on; expired links still saved = files to delete on Drive
  const expiredDels = () => { const t = todayIST(); return dels.filter(d => d.link && d.expires_on && d.expires_on < t); };
  const addDaysStr = (d, n) => { const x = new Date(String(d) + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + Number(n || 0)); return x.toISOString().slice(0, 10); };
  const esc = s => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
  const digits = p => { let d = String(p || '').replace(/\D/g, ''); if (d.length === 10) d = '91' + d; if (d.length === 11 && d[0] === '0') d = '91' + d.slice(1); return d; };
  const linkOf = () => location.origin + '/client';
  const previewOf = l => location.origin + '/client.html?k=' + l.token;
  const okMail = e => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);
  const parseMails = t => [...new Set(String(t || '').split(/[\s,;]+/).map(x => x.trim().toLowerCase()).filter(Boolean))];
  // the year is shown when it is not this year (9 Dec 2026, Ravi: Jan / Feb 2027 shoots looked like this year's)
  const thisYear = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 4);
  const dayName = s => s ? new Date(s + 'T12:00:00').toLocaleDateString('en-IN', Object.assign({ weekday: 'short', day: 'numeric', month: 'short' }, String(s).slice(0, 4) !== thisYear() ? { year: 'numeric' } : {})) : '';

  // weddings on the board: shoots grouped by the client (wedding name, else phone, else shoot name)
  function weddings(all) {
    const st = api.state(), today = api.todayStr(), by = new Map();
    st.events.forEach(ev => {
      if (!api.isActive(ev) || !ev.date) return;
      const key = ev.wedding ? 'w:' + api.normalizeName(ev.wedding) : ev.contactPhone ? 'p:' + digits(ev.contactPhone) : 'n:' + api.normalizeName(ev.name);
      if (!by.has(key)) by.set(key, { key, title: ev.wedding || ev.contactName || ev.name, phone: '', events: [] });
      const w = by.get(key); w.events.push(ev); if (!w.phone && ev.contactPhone) w.phone = ev.contactPhone; if (!w.occasion && ev.occasion) w.occasion = ev.occasion;
    });
    return [...by.values()].map(w => { w.events.sort((a, b) => a.date.localeCompare(b.date)); w.first = w.events[0].date; w.last = w.events[w.events.length - 1].date; return w; })
      .filter(w => all || w.last >= today).sort((a, b) => all ? b.first.localeCompare(a.first) : a.first.localeCompare(b.first));
  }
  // kind of client (17 Nov 2026): wedding (default) / anniversary / birthday / event / other, kept on the board's shoots
  const OCC = { wedding: ['Wedding', '💍'], engagement: ['Engagement', '💐'], anniversary: ['Anniversary', '💞'], birthday: ['Birthday', '🎂'], event: ['Event', '🎉'], other: ['Other', '📷'] };
  const occTag = w => { const o = OCC[w.occasion] || OCC.wedding; return '<span class="pill cl-occ" style="font-size:10.5px;margin-left:6px;vertical-align:2px">' + o[1] + ' ' + o[0] + '</span>'; };
  // team per function (name, role, number): kept beside the functions; the family gets it only through client_team() (038),
  // which hands it out from the day before each function
  const teamFor = ev => (api && api.teamOf ? api.teamOf(ev) : []).filter(t => t.name);
  const feedOf = w => ({ team: Object.fromEntries(w.events.map(ev => [ev.id, teamFor(ev)])), functions: w.events.map(ev => ({ id: ev.id, name: ev.name, date: ev.date, slot: ev.slot, venue: ev.location || '', type: ev.eventType === 'full' ? 'full' : 'short', occasion: OCC[ev.occasion] ? ev.occasion : 'wedding' })) });

  async function load() {
    const c = await app.client();
    // everything in ONE round of requests (it was five, one after another: each Clients window waited for all of them on a phone)
    const safe = q => Promise.resolve(q).then(r => r, e => ({ error: e }));
    const studio = !sup();
    const [l, i, g, b, p, k, x, d, a, rq, rv, pp] = await Promise.all([
      c.from('client_links').select('*'), c.from('client_itinerary').select('*'),
      // what the database put on the board when a family pressed Send (017_client_auto_apply.sql); fine if not set up yet
      safe(c.from('client_apply_log').select('wedding_key, event_id, at, before, after').order('at', { ascending: false }).limit(500)),
      // packages and payments (009_bookings.sql); fine if not set up yet
      safe(c.from('bookings').select('*')), safe(c.from('booking_payments').select('*').order('paid_on')), safe(c.from('packages').select('*').order('name')),
      // after the shoot (035_after_shoot.sql): payments the families reported, services to deliver; fine if not set up yet
      studio ? safe(c.from('client_pay_claims').select('*').order('at', { ascending: false }).limit(1000)) : null,
      studio ? safe(c.from('client_deliveries').select('*').order('sort').limit(1000)) : null,
      // Sales desk accounts (041): approving a family's payment can also record it there (042); fine if not set up yet
      studio ? safe(c.from('bank_accounts').select('id, name, kind, active, sort').eq('active', true).order('sort')) : null,
      // service requests from the families' pages (044); fine if not set up yet
      studio ? safe(c.from('client_requests').select('*').order('at', { ascending: false }).limit(500)) : null,
      // editors' handed-over work waiting for a check (047); fine if not set up yet
      studio ? safe(c.from('work_jobs').select('*').eq('review', 'waiting').order('hand_at')) : null,
      studio ? safe(c.from('people').select('id, name, email')) : null
    ]);
    if (l.error) throw l.error;
    links = l.data || []; itin = i.error ? [] : (i.data || []);
    applied = g.error ? [] : (g.data || []);
    bookings = b.error ? [] : (b.data || []); payments = p.error ? [] : (p.data || []); packages = k.error ? [] : (k.data || []);
    if (studio) { claims = x.error ? [] : (x.data || []); dels = d.error ? [] : (d.data || []); accounts = a.error ? [] : (a.data || []); reqs = rq.error ? [] : (rq.data || []); reviewJobs = rv.error ? [] : (rv.data || []); peopleList = pp.error ? [] : (pp.data || []);
      // the jobs of clients with requests, so a request can go to that job's editor (087)
      const keys = [...new Set(reqs.filter(r => r.status === 'new' || r.status === 'seen' || r.job).map(r => r.wedding_key))].slice(0, 150);
      const jr = keys.length ? await safe(c.from('work_jobs').select('id, wedding_key, title, kind, status, assignee, round, delivery').in('wedding_key', keys).limit(1000)) : null;
      reqJobs = jr && !jr.error ? (jr.data || []) : []; }
  }
  const ACC_KEY = 'mutos-pay-account';
  const lastAcc = () => { try { return localStorage.getItem(ACC_KEY) || ''; } catch (e) { return ''; } };
  const accSelect = id => { const want = lastAcc(), pick = accounts.some(a => a.id === want) ? want : (accounts[0] || {}).id;
    return accounts.length ? '<select class="sb-field" data-cacc="' + esc(id) + '" aria-label="Into which account" style="max-width:190px">' +
      accounts.map(a => '<option value="' + esc(a.id) + '"' + (a.id === pick ? ' selected' : '') + '>Into ' + esc(a.name) + '</option>').join('') +
      '<option value="">Package only (not in Sales desk)</option></select>' : ''; };
  // keep each linked wedding's function list fresh for the family
  async function sync() {
    if (!api) return;
    try {
      if (!links.length) await load();
      const c = await app.client(), ws = new Map(weddings(true).map(w => [w.key, w]));   // past clients with a client login too
      for (const l of links) {
        const w = ws.get(l.wedding_key); if (!w || !l.active) continue;
        const data = feedOf(w), sig = JSON.stringify(data);
        if (lastSig.get(l.wedding_key) === sig) continue;
        const { error } = await c.from('client_feed').upsert({ wedding_key: l.wedding_key, data });
        if (!error) lastSig.set(l.wedding_key, sig);
      }
    } catch (e) { console.warn('client feed', e); }
  }
  const filledN = (w, it) => { const a = (it && it.data) || {}; return w.events.filter(ev => a[ev.id] && a[ev.id].time && a[ev.id].venue && a[ev.id].address).length; };
  function stateOf(w) {
    const l = links.find(x => x.wedding_key === w.key), it = itin.find(x => x.wedding_key === w.key);
    if (!l) return { l, it, label: 'No link yet', cls: 'mute' };
    if (!it || !it.updated_at) return { l, it, label: 'Link made, not filled', cls: 'wait' };
    const n = filledN(w, it), extra = ((it.data || {}).extra || []).length;
    const fresh = it.submitted_at && (!it.reviewed_at || it.updated_at > it.reviewed_at);
    return { l, it, fresh, label: (it.submitted_at ? (fresh ? (applied.some(g => g.wedding_key === w.key && g.at >= it.submitted_at) ? 'New answers · on the board' : 'New answers to check') : 'Checked') : 'Filling') + ' · ' + n + ' of ' + w.events.length + (extra ? ' · +' + extra + ' new function' + (extra > 1 ? 's' : '') : ''), cls: fresh ? 'wait' : it.submitted_at ? 'ok' : 'mute' };
  }
  function summary() {
    if (!api) return null; const ws = weddings(), keys = new Set(ws.map(w => w.key));
    const all = bookings.map(b => money(b.wedding_key)).filter(Boolean);
    return { review: canApprove() ? reviewJobs.length : 0, expired: expiredDels().length, requests: reqs.filter(r => r.status === 'new').length, payToCheck: claims.filter(x => x.status === 'pending').length, toCheck: ws.filter(w => stateOf(w).fresh).length, noLink: ws.filter(w => !stateOf(w).l).length, overdue: all.filter(m => m.overdue > 0).length, dueSoon: all.filter(m => m.soon && keys.has(m.b.wedding_key)).length };
  }

  // shoots of the same family left out of a wedding (12 Nov 2026, Ravi: "I filled the Gmail … but it only shows in a single
  // function"): a wedding is the shoots with the same Wedding name; shoots with the same phone but no / another wedding name are
  // a different "client" for the app, so the family does not see them. Shown on the wedding with "Join them".
  function strays(w) {
    const ph = new Set(w.events.map(e => digits(e.contactPhone)).filter(x => x.length >= 10)); if (!ph.size) return [];
    const mine = new Set(w.events.map(e => e.id)), today = api.todayStr();
    return api.state().events.filter(e => api.isActive(e) && e.date && e.date >= today && !mine.has(e.id) && ph.has(digits(e.contactPhone)));
  }
  let clientsTab = 'coming';
  // sort clients (20 Nov 2026, Ravi: "An option needed to sort client name by date, alphabet, etc."); remembered on this device
  const SORTS = [['up', 'Upcoming shoots (from today)'], ['date', 'Date'], ['dater', 'Date, other way'], ['az', 'Name A–Z'], ['za', 'Name Z–A'], ['kind', 'Kind of client'], ['fns', 'Most functions']];
  const getSort = k => { try { return localStorage.getItem('mutos-sort-' + k) || 'date'; } catch (e) { return 'date'; } };
  const setSort = (k, v) => { try { localStorage.setItem('mutos-sort-' + k, v); } catch (e) {} };
  // date: coming = soonest first; past / all = most recent first
  // Date sorts (9 Dec 2026, Ravi: "When I sort clients with date it shows jan and feb shoots first which are in 2027"): the dates carry
  // the year, but in Past / Find client data "Date" meant the LATEST shoot first, and Jan / Feb 2027 are the latest. Now there:
  // clients whose shoots have started come first (most recent first), coming ones after them (soonest first); the labels say which way.
  function sortWs(list, mode, newestFirst) {
    const t = api.todayStr(), name = w => String(w.title || '').toLowerCase();
    const byDate = (a, b) => { if (!newestFirst) return String(a.first).localeCompare(String(b.first));
      const fa = String(a.first) > t ? 1 : 0, fb = String(b.first) > t ? 1 : 0;
      return fa - fb || (fa ? String(a.first).localeCompare(String(b.first)) : String(b.last).localeCompare(String(a.last))); };
    const f = { date: byDate, dater: (a, b) => newestFirst ? String(a.first).localeCompare(String(b.first)) : String(b.last).localeCompare(String(a.last)), az: (a, b) => name(a).localeCompare(name(b)), za: (a, b) => name(b).localeCompare(name(a)),
      kind: (a, b) => String(a.occasion || 'wedding').localeCompare(String(b.occasion || 'wedding')) || byDate(a, b), fns: (a, b) => b.events.length - a.events.length || byDate(a, b) }[mode] || byDate;
    // Upcoming shoots (9 Dec 2026, Ravi: "lists only shoots from today"): only clients with a shoot today or later, by their NEXT shoot
    // (a wedding that started last week but has a function tomorrow counts by tomorrow), soonest first
    if (mode === 'up') { const nx = w => (w.events.find(e => String(e.date) >= t) || {}).date || '';
      return list.filter(w => nx(w)).sort((a, b) => nx(a).localeCompare(nx(b)) || name(a).localeCompare(name(b))); }
    return list.slice().sort(f);
  }
  const sortSel = (id, v, recent, noUp) => '<select class="sb-field" id="' + id + '" aria-label="Sort" style="flex:0 0 auto;max-width:200px">' + SORTS.filter(([k]) => k !== 'up' || noUp !== true).map(([k, l]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>Sort: ' + esc(k === 'date' ? (recent ? 'Date, recent first' : 'Date, soonest first') : k === 'dater' ? (recent ? 'Date, oldest first' : 'Date, latest first') : l) + '</option>').join('') + '</select>';
  // opened from Needs you "Client itineraries" or the phone notice of a family's Send (3 Dec 2026, Ravi: "Client who have filled
  // their details must be shown on top first"): the families with new details come first under their own heading, whatever the sort.
  // Stays on while this window is moved around (tabs, sort, back from a client); Done turns it off.
  let freshTop = false;
  // inside a client's page every "back to the list" goes back to that client's page instead (18 Dec 2026); the list itself is openList
  function open(opts) { if (cp && !(opts && opts.list === true)) return clientPage(cp.key); return openList(opts); }
  async function openList(opts) {
    if (!api) { alert('The board is still loading.'); return; }
    if (opts && opts.fresh === true) { freshTop = true; clientsTab = 'coming'; }
    try { await load(); } catch (e) { const why = app.whyRefused ? await app.whyRefused(e) : null; api.toast(why || 'Could not load clients: ' + (e.message || e) + (/does not exist/.test(String(e.message || e)) ? '. Run supabase/004_studio.sql first.' : '')); return; }
    sync();
    // Coming up | Past (12 Nov 2026, Ravi: "what about clients? I need to see data copied"): past weddings with Data, History and payments
    const today = api.todayStr(), past = clientsTab === 'past';
    const sortMode = past && getSort('clients') === 'up' ? 'date' : getSort('clients');   // Past has no upcoming shoots
    const ws = sortWs(past ? weddings(true).filter(w => w.last < today) : weddings(), sortMode, past);
    const pastWs = past ? [] : sortWs(weddings(true).filter(w => w.last < today), 'date', true);
    const tabs = '<div class="sb-btn-row" id="cl-tabs" style="padding:0 8px 6px"><button type="button" class="sb-btn-sm' + (past ? ' secondary' : '') + '" data-cltab="coming">Coming up</button><button type="button" class="sb-btn-sm' + (past ? '' : ' secondary') + '" data-cltab="past">Past</button>' +
      '<input class="sb-field" id="cl-q" placeholder="' + (past ? 'Search a past client' : 'Search a client') + '" style="flex:1 1 160px;min-width:0">' + sortSel('cl-sort', sortMode, past, past) + '</div>';
    // a client row opens that client's page (18 Dec 2026, Ravi: "There must be a dashboard for specific client when opened"):
    // the buttons moved to the client's page; the list shows who, when and what needs attention
    const mailNote = w => { const l = links.find(x => x.wedding_key === w.key); return l && !(l.emails || []).length ? '<div class="sb-manage-sub" style="color:#7a2d1e;margin-top:4px">No Gmail yet: the client cannot sign in.</div>' : ''; };
    const flags = w => { const n = claims.filter(x => x.wedding_key === w.key && x.status === 'pending').length, r = reqs.filter(x => x.wedding_key === w.key && x.status === 'new').length;
      return (n && !sup() ? '<span class="pill wait" style="font-size:11px;white-space:nowrap">₹ ' + n + ' to check</span>' : '') + (r && !sup() ? '<span class="pill wait" style="font-size:11px;white-space:nowrap">' + r + ' request' + (r > 1 ? 's' : '') + '</span>' : ''); };
    const pastRow = w => '<div class="sb-manage-row cl-past cl-row cl-open" role="button" tabindex="0" data-cl="' + esc(w.key) + '" data-q="' + esc((w.title + ' ' + w.events.map(e => e.name).join(' ')).toLowerCase()) + '" style="display:block;padding:10px 8px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="min-width:0"><b style="font-size:14px">' + esc(w.title) + '</b>' + occTag(w) + '<br><span class="sb-manage-sub">' + esc(dayName(w.first) + (w.last !== w.first ? ' – ' + dayName(w.last) : '') + ' · ' + w.events.length + ' function' + (w.events.length > 1 ? 's' : '')) + '</span>' + mailNote(w) + '</div>' +
      '<span style="display:flex;gap:6px;align-items:center;flex:0 0 auto"><span style="display:flex;flex-direction:column;gap:4px;align-items:flex-end">' + moneyPill(w.key) + flags(w) + '</span><span class="cl-go" aria-hidden="true">›</span></span></div></div>';
    const comingRow = w => {
      const s = stateOf(w), sx = strays(w);
      return '<div class="sb-manage-row cl-row cl-open" role="button" tabindex="0" data-cl="' + esc(w.key) + '" data-q="' + esc((w.title + ' ' + w.events.map(e => e.name).join(' ')).toLowerCase()) + '" style="display:block;padding:10px 8px"><div style="display:flex;justify-content:space-between;gap:8px;align-items:flex-start"><div style="min-width:0"><b style="font-size:14px">' + esc(w.title) + '</b>' + occTag(w) + '<br><span class="sb-manage-sub">' + esc(dayName(w.first) + (w.last !== w.first ? ' – ' + dayName(w.last) : '') + ' · ' + w.events.length + ' function' + (w.events.length > 1 ? 's' : '') + (w.phone ? ' · ' + w.phone : '')) + '</span>' +
        (sx.length ? '<div class="cl-stray" style="margin-top:6px;background:#f2dfa7;color:#5c4410;border-radius:10px;padding:6px 8px;font-size:12.5px;line-height:1.4">Same phone, but not under this client (the client will not see them): <b>' + esc(sx.map(e => e.name + ' (' + dayName(e.date) + ')').join(', ')) + '</b>' +
          (w.key.startsWith('w:') && !sup() ? ' <button type="button" class="sb-btn-sm" data-join="' + esc(w.key) + '" style="margin-left:4px">Join them</button>' : '') + '</div>' : '') + mailNote(w) + '</div>' +
        '<span style="display:flex;gap:6px;align-items:center;flex:0 0 auto"><span style="display:flex;flex-direction:column;gap:4px;align-items:flex-end"><span class="pill ' + s.cls + '" style="font-size:11px;white-space:nowrap">' + esc(s.label) + '</span>' + moneyPill(w.key) + flags(w) + '</span><span class="cl-go" aria-hidden="true">›</span></span></div></div>';
    };
    const freshWs = !past && freshTop ? ws.filter(w => stateOf(w).fresh).sort((a, b) => String(stateOf(b).it.submitted_at).localeCompare(String(stateOf(a).it.submitted_at))) : [];
    const restWs = freshWs.length ? ws.filter(w => !freshWs.includes(w)) : ws;
    const comingHtml = !ws.length ? '<p class="sb-modal-empty">No upcoming clients on the board. Past ones are under Past.</p>'
      : freshWs.length ? '<div class="cl-sec" id="cl-fresh"><span>Sent new details</span><span class="cl-secn">' + freshWs.length + '</span></div>' + freshWs.map(w => comingRow(w).replace('class="sb-manage-row cl-row cl-open"', 'class="sb-manage-row cl-row cl-open cl-new"')).join('') +
        (restWs.length ? '<div class="cl-sec"><span>All other clients</span><span class="cl-secn">' + restWs.length + '</span></div>' + restWs.map(comingRow).join('') : '')
      : ws.map(comingRow).join('');
    const html = tabs + (freshTop && !past ? '<style>.cl-sec{display:flex;align-items:center;gap:8px;margin:10px 8px 2px;font:700 11.5px/1 inherit;letter-spacing:.07em;text-transform:uppercase;color:var(--muted,#6f5f63)}.cl-secn{background:var(--ink,#2a1e22);color:#fff;border-radius:999px;padding:3px 8px;font-size:11px;letter-spacing:0}.cl-new{box-shadow:inset 3px 0 0 #c9973f;background:#fdf8ec}</style>' : '') +
      '<div class="sb-modal-list" id="cl-list">' + (past ? (ws.length ? ws.map(pastRow).join('') : '<p class="sb-modal-empty">No past clients on the board.</p>') : comingHtml +
        // a search on Coming up also finds past clients (22 Dec 2026, Ravi); shown only while searching
        (pastWs.length ? '<div class="cl-sec cl-pastsec" id="cl-pastsec" style="display:none;align-items:center;gap:8px;margin:12px 8px 2px;font:700 11.5px/1 inherit;letter-spacing:.07em;text-transform:uppercase;color:var(--muted,#6f5f63)"><span>Past clients</span><span class="cl-pastn"></span></div>' +
          pastWs.map(w => pastRow(w).replace('class="sb-manage-row cl-past cl-row cl-open"', 'class="sb-manage-row cl-past cl-row cl-open cl-pastsr" data-psr="1"').replace('style="display:block;padding', 'style="display:none;padding')).join('') : '')) + '</div>';
    const modal = api.makeModal(api.modalHead('Clients', 'Add the client\'s Gmail(s) to a client (wedding, birthday, anniversary, event…). They sign in at ' + location.host + '/client with that Gmail and fill time, venue, address and contact for every function. Nobody else can open it.') + html + '<div class="sb-modal-foot"><button type="button" class="secondary" id="cl-find">Find client data</button><button type="button" class="secondary" id="cl-joinsel">Join shoots into one client</button><button type="button" class="secondary" id="cl-packages">Packages</button><button type="button" id="cl-done">Done</button></div>', true);
    modal.querySelector('#cl-done').addEventListener('click', () => { freshTop = false; api.closeModal(); });
    modal.querySelectorAll('[data-join]').forEach(b => b.addEventListener('click', () => {
      const w = ws.find(x => x.key === b.dataset.join), name = w.events[0].wedding, sx = strays(w); if (!w || !name || !sx.length) return;
      if (!confirm('Put ' + sx.map(e => e.name).join(', ') + ' into the wedding "' + name + '"? The client will then see ' + (sx.length > 1 ? 'them' : 'it') + ' on their page too.')) return;
      sx.forEach(e => { e.wedding = name; }); api.save(); if (window.MUTOS_APP && window.MUTOS_APP.changed) window.MUTOS_APP.changed(); api.renderBoard();
      api.toast(sx.length + ' function' + (sx.length > 1 ? 's' : '') + ' joined to ' + name + '.'); open();
    }));
    modal.querySelectorAll('[data-cltab]').forEach(b => b.addEventListener('click', () => { clientsTab = b.dataset.cltab; open(); }));
    { const qi = modal.querySelector('#cl-q'); if (qi) qi.addEventListener('input', () => { const v = qi.value.trim().toLowerCase(); let np = 0;
      modal.querySelectorAll('.cl-row').forEach(r => { const hit = r.dataset.q.includes(v), ps = !!r.dataset.psr; const show = ps ? !!v && hit : !v || hit; if (ps && show) np++; r.style.display = show ? 'block' : 'none'; });
      const sec = modal.querySelector('#cl-pastsec'); if (sec) { sec.style.display = np ? 'flex' : 'none'; sec.querySelector('.cl-pastn').textContent = np; } }); }
    modal.querySelector('#cl-sort').addEventListener('change', e => { setSort('clients', e.target.value); open(); });
    modal.querySelectorAll('.cl-open').forEach(r => {
      const go = e => { if (e.target.closest('button, a, input, select')) return; openClient(r.dataset.cl); };
      r.addEventListener('click', go); r.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(e); } });
    });
    if (!document.getElementById('cl-row-css')) { const st = document.createElement('style'); st.id = 'cl-row-css'; st.textContent = '.cl-open{cursor:pointer}.cl-open:hover{background:rgba(158,79,98,.05)}.cl-go{font-size:22px;line-height:1;color:var(--muted,#6f5f63);padding:0 2px}'; document.head.appendChild(st); }
    modal.querySelector('#cl-find').addEventListener('click', () => findData(open));
    { const j = modal.querySelector('#cl-joinsel'); if (sup()) j.remove(); else j.addEventListener('click', () => joinWin()); }
    const pk = modal.querySelector('#cl-packages'); if (pk) pk.addEventListener('click', () => packagesWin());
    if (sup()) modal.querySelectorAll('#cl-packages').forEach(x => x.remove());
  }
  // ---------- after the shoot (23 Nov 2026, Ravi; 035_after_shoot.sql) ----------
  // Services to deliver (ticked from the package items, or typed) with status + link; the family sees the status any time and the
  // links once approved payments reach 90 % of the package (or when opened by hand). Payments the family reports wait here for the
  // admin / manager: Approve (it becomes a payment in Package & payments) or Not received (with a reason the family sees).
  const DSTAT = [['waiting', 'Not started'], ['editing', 'Editing'], ['uploading', 'Uploading'], ['ready', 'Ready'], ['delivered', 'Delivered']];
  const claimRow = (x, withName) => '<div class="sb-manage-row af-claim" data-claim="' + esc(x.id) + '" style="display:block;padding:9px 8px">' +
    (withName ? '<b>' + esc((links.find(l => l.wedding_key === x.wedding_key) || {}).title || x.wedding_key.replace(/^w:/, '')) + '</b><br>' : '') +
    '<b>' + inr(x.amount) + '</b> · ' + esc(x.mode) + ' · paid ' + esc(dayName(x.paid_on)) + (x.upi_ref ? ' · ref ' + esc(x.upi_ref) : '') + (x.note ? '<br><span class="sb-manage-sub">' + esc(x.note) + '</span>' : '') +
    '<br><span class="sb-manage-sub">Reported by ' + esc(x.by_email) + ' · ' + esc(new Date(x.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</span>' +
    (x.status === 'pending' ? '<div class="sb-btn-row" style="margin-top:6px;align-items:center">' + (x.photo ? '<button type="button" class="sb-btn-sm secondary" data-cph="' + esc(x.photo) + '">See screenshot</button>' : '<span class="sb-manage-sub">No screenshot</span>') +
      '<input class="sb-field" type="number" min="1" step="1" data-camt="' + esc(x.id) + '" value="' + esc(String(Math.round(x.amount))) + '" style="width:110px" aria-label="Amount received">' + accSelect(x.id) +
      '<button type="button" class="sb-btn-sm" data-cok="' + esc(x.id) + '">Approve</button><button type="button" class="sb-btn-sm secondary" data-cno="' + esc(x.id) + '">Not received</button></div>'
      : '<br><span class="pill ' + (x.status === 'approved' ? 'ok' : 'no') + '" style="font-size:11px">' + (x.status === 'approved' ? 'Approved' : 'Not received') + '</span>' + (x.why ? ' <span class="sb-manage-sub" style="display:inline">' + esc(x.why) + '</span>' : '') + (x.photo ? ' <button type="button" class="sb-btn-sm secondary" data-cph="' + esc(x.photo) + '">Screenshot</button>' : '')) + '</div>';
  function wireClaims(modal, after) {
    modal.querySelectorAll('[data-cph]').forEach(b => b.addEventListener('click', () => { if (window.MutosPhotos) app.client().then(c => window.MutosPhotos.view(c, [{ pid: b.dataset.cph, title: 'Payment screenshot', sub: '' }], 0)); else api.toast('Photos are not set up here.'); }));
    const decide = async (id, ok) => {
      const why = ok ? '' : prompt('Why is it not received? The client sees this.', 'Not received in our account yet'); if (!ok && !why) return;
      const amtEl = modal.querySelector('[data-camt="' + id + '"]'), amt = amtEl ? Number(amtEl.value) : null;
      const accEl = modal.querySelector('[data-cacc="' + id + '"]'), acc = ok && accEl ? accEl.value || null : null;
      if (accEl && ok) { try { localStorage.setItem(ACC_KEY, accEl.value); } catch (e) {} }
      const args = { p_claim: id, p_approve: ok, p_why: why || null, p_amount: ok && amt > 0 ? amt : null }; if (acc) args.p_account = acc;
      const c = await app.client(), { data, error } = await c.rpc('client_pay_decide', args);
      if (error || !data || data.error) { api.toast(error ? (acc && /client_pay_decide/.test(error.message) ? 'Run supabase/042_bill_deliveries.sql first (or pick "Package only").' : error.message) : data.error); return; }
      api.toast(ok ? 'Approved: added to Package & payments' + (data.txn ? ' and the Sales desk (' + data.txn + ')' : '') + '.' + (data.open ? ' Deliveries are open for the client.' : '') : 'Marked not received. The client sees why.');
      await load(); after();
    };
    modal.querySelectorAll('[data-cok]').forEach(b => b.addEventListener('click', () => decide(b.dataset.cok, true)));
    modal.querySelectorAll('[data-cno]').forEach(b => b.addEventListener('click', () => decide(b.dataset.cno, false)));
  }
  // ── service requests from the families' pages (044, 24 Nov 2026) ──
  const RQW = { new: 'New', seen: 'Seen', done: 'Done', declined: 'Not possible' };
  const reqRow = (r, withName) => '<div class="sb-manage-row rq-row" data-rq="' + esc(r.id) + '" style="display:block;padding:9px 8px">' +
    (withName ? '<b>' + esc((links.find(l => l.wedding_key === r.wedding_key) || {}).title || r.wedding_key.replace(/^w:/, '')) + '</b><br>' : '') +
    '<b>' + esc(r.what) + '</b> <span class="pill ' + (r.status === 'done' ? 'ok' : r.status === 'declined' ? 'no' : 'wait') + '" style="font-size:11px">' + esc(RQW[r.status] || r.status) + '</span>' +
    (r.note ? '<br><span class="sb-manage-sub">' + esc(r.note) + '</span>' : '') + (r.reply ? '<br><span class="sb-manage-sub">You answered: ' + esc(r.reply) + '</span>' : '') +
    '<br><span class="sb-manage-sub">' + esc(r.by_email) + ' · ' + esc(new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</span>' +
    reqJobHtml(r) +
    (r.status === 'new' || r.status === 'seen' ? '<div class="sb-btn-row" style="margin-top:6px;align-items:center"><input class="sb-field rq-reply" placeholder="Answer for the client (optional)" maxlength="300" style="flex:1 1 180px" data-nosuggest>' +
      '<button type="button" class="sb-btn-sm" data-rqs="done">Done ✓</button>' + (r.status === 'new' ? '<button type="button" class="sb-btn-sm secondary" data-rqs="seen">Seen</button>' : '') + '<button type="button" class="sb-btn-sm secondary" data-rqs="declined">Not possible</button></div>' : '') + '</div>';
  // 087: which editor sees the request: the job it is tied to (the client picked the service, or you pick the job here)
  const JOBW = { todo: 'To do', editing: 'Editing', rendered: 'Rendered', sent: 'Sent to client', changes: 'Changes asked', final: 'Final', paused: 'Paused' };
  const rqJobLabel = j => (j.title || j.kind) + ' · ' + ((peopleList.find(p => p.id === j.assignee) || {}).name || 'nobody assigned') + ' · ' + (JOBW[j.status] || j.status) + (j.round > 1 ? ' · round ' + j.round : '');
  function reqJobHtml(r) {
    const mine = reqJobs.filter(j => j.wedding_key === r.wedding_key), j = r.job && reqJobs.find(x => x.id === r.job);
    if (!mine.length && !r.job) return '';
    const open = r.status === 'new' || r.status === 'seen';
    return '<div class="rq-job" style="margin-top:6px">' + (j ? '<span class="sb-manage-sub">🎬 Editor sees it: <b>' + esc(rqJobLabel(j)) + '</b></span>' +
        (open && ['sent', 'final', 'rendered'].includes(j.status) ? ' <button type="button" class="sb-btn-sm" data-rqre="' + esc(j.id) + '">Reopen job for changes</button>' : '') : '') +
      (open ? '<div class="sb-btn-row" style="margin-top:4px;align-items:center"><select class="sb-field" data-rqjob style="flex:1 1 220px"><option value="">' + (r.job ? 'Not for an editor (untie)' : 'Send to an editor: pick the job…') + '</option>' +
        mine.map(x => '<option value="' + esc(x.id) + '"' + (x.id === r.job ? ' selected' : '') + (x.assignee ? '' : ' disabled') + '>' + esc(rqJobLabel(x)) + '</option>').join('') + '</select></div>' : '') + '</div>';
  }
  function wireReqs(modal, after) {
    modal.querySelectorAll('.rq-row [data-rqjob]').forEach(sel => sel.addEventListener('change', async () => {
      const row = sel.closest('.rq-row'), c = await app.client();
      const { data, error } = await c.rpc('client_request_link', { p_id: row.dataset.rq, p_job: sel.value || null });
      if (error || !data || data.error) { api.toast(error ? (/client_request_link/.test(error.message) ? 'Run update 087 first.' : error.message) : data.error); return; }
      api.toast(sel.value ? 'Sent to the editor. It shows on his job in My work, with everything the client wrote.' : 'Untied: the editor no longer sees it.');
      (window.MutosWork ? window.MutosWork.notifyJobs(c) : c.auth.getSession().then(ss => { const t = ss && ss.data && ss.data.session && ss.data.session.access_token; if (t) return fetch('/api/notify-jobs', { method: 'POST', headers: { Authorization: 'Bearer ' + t } }); })).catch(() => {});
      await load(); after();
    }));
    modal.querySelectorAll('.rq-row [data-rqre]').forEach(b => b.addEventListener('click', async () => {
      const c = await app.client(), { error } = await c.from('work_jobs').update({ status: 'changes' }).eq('id', b.dataset.rqre);
      if (error) { api.toast(error.message); return; }
      api.toast('Job reopened: Changes asked, next round. The editor sees it on My work.'); await load(); after();
    }));
    modal.querySelectorAll('.rq-row [data-rqs]').forEach(b => b.addEventListener('click', async () => {
      const row = b.closest('.rq-row'), reply = row.querySelector('.rq-reply').value.trim();
      const c = await app.client(), { data, error } = await c.rpc('client_request_set', { p_id: row.dataset.rq, p_status: b.dataset.rqs, p_reply: reply || null });
      if (error || !data || data.error) { api.toast(error ? error.message : data.error); return; }
      api.toast(b.dataset.rqs === 'done' ? 'Marked done. The client sees it.' : b.dataset.rqs === 'seen' ? 'Marked seen.' : 'Marked not possible. The client sees your answer.');
      await load(); after(); document.dispatchEvent(new Event('mutos:updates'));
    }));
  }
  async function reqWin() {
    if (!api || sup()) return;
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const open = reqs.filter(r => r.status === 'new' || r.status === 'seen');
    const modal = api.makeModal(api.modalHead('Service requests', 'Clients asked for these on their page (extra album, more photos, another shoot…). Answer, and the client sees it on their page.') +
      '<div class="sb-modal-list" id="rq-list">' + (open.length ? open.map(r => reqRow(r, true)).join('') : '<p class="sb-modal-empty">Nothing waiting. 🎉</p>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" id="rq-done">Done</button></div>', true);
    modal.querySelector('#rq-done').addEventListener('click', api.closeModal);
    wireReqs(modal, reqWin);
  }
  function expTxt(exp, link) {
    if (!exp) return 'No end date: the link works until you remove it.';
    const t = todayIST(), left = Math.round((new Date(exp + 'T12:00:00Z') - new Date(t + 'T12:00:00Z')) / 864e5);
    if (left < 0) return '<b style="color:#a33">Expired on ' + esc(dShort(exp)) + '.</b> The client no longer sees it.' + (link ? ' Delete the files on Drive, then clear the link (or give more days).' : '');
    return 'The client can download till ' + esc(dShort(exp)) + (left === 0 ? ' (today is the last day)' : ' (' + left + ' day' + (left === 1 ? '' : 's') + ' left)') + '.';
  }
  // default services offered (unticked) on every client's After shoot (24 Nov 2026, Ravi); tick the ones this client gets
  const RAW_NOTE = 'These are the original photos straight from our cameras, unedited and unsorted. They may include blinks, blurred or repeated shots, test frames and moments caught mid-movement. Your edited photos are selected and colour-corrected separately. Please keep this folder as a complete backup of your day.';
  // Kwikpic galleries (5 Dec 2026, Ravi): two links per client, ticked like any other service; the note tells the family what each one is
  const KWIK_FULL = 'Full access: the complete photo gallery on Kwikpic. For the client only; please do not forward this link. Open it, take a selfie, and Kwikpic also shows every photo you are in. Download any photo in full quality.';
  const KWIK_PART = 'Partial access: share this link with your guests. Each guest takes a selfie and sees only the photos they appear in, not the full gallery. They can download their own photos.';
  const DEFAULT_SVCS = [['Raw JPGs', RAW_NOTE], ['Edited Photos'], ['Wedding Trailer'], ['Reels'], ['Full Video (Engagement)'], ['Full Video (Haldi)'], ['Full Video (Mehndi)'],
    ['Full Video (Wedding)'], ['Full Video (Reception)'], ['Photo Frames (16x24)'], ['Kwikpic Face Recognition (Full access)', KWIK_FULL], ['Kwikpic Face Recognition (Partial access)', KWIK_PART]];
  // physical things (frames, albums, pendrives…) have no download date
  const isPhysical = t => /frame|album|pen ?drive|calendar|print|hard ?disk|\bbox\b/i.test(String(t || ''));
  const showExp = row => { const box = row.querySelector('.af-expbox'); if (box) box.style.display = !isPhysical(row.dataset.title) && (row.querySelector('.af-link').value.trim() || row.querySelector('.af-exp').value) ? 'flex' : 'none'; };
  // Kwikpic links get a Copy link button (5 Dec 2026, Ravi): here and on the family's page
  const isKwik = t => /kwikpic/i.test(String(t || ''));
  // the words sent with a Kwikpic gallery (5 Dec 2026, Ravi: link AND code, for the family and for their guests)
  function kwikText(title, link, code, wTitle) {
    const guests = /partial/i.test(title);
    return (guests ? 'Photos for your guests' : 'Your full photo gallery') + (wTitle ? ' · ' + wTitle : '') + ' (Kwikpic)\nLink: ' + link + (code ? '\nCode: ' + code : '') +
      (guests ? '\nOpen the link' + (code ? ', enter the code' : '') + ' and take a selfie: each guest sees only the photos they are in. Please share it with your guests.'
        : '\nOpen the link' + (code ? ' and enter the code' : '') + '. Take a selfie to find every photo you are in. For the client only; please do not forward it.');
  }
  async function copyText(t) { try { await navigator.clipboard.writeText(t); return true; } catch (e) { const x = document.createElement('textarea'); x.value = t; x.style.cssText = 'position:fixed;opacity:0'; document.body.appendChild(x); x.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e2) {} x.remove(); return ok; } }
  function wireExp(root) {
    root.querySelectorAll('.af-copy').forEach(b => { if (b._wc) return; b._wc = 1; b.addEventListener('click', async () => {
      const row = b.closest('.af-svc'), v = row.querySelector('.af-link').value.trim(), cd = (row.querySelector('.af-code') || {}).value || ''; if (!v) { api.toast('Paste the Kwikpic link first.'); return; }
      api.toast(await copyText(kwikText(row.dataset.title, v, cd.trim(), root.dataset.wtitle || '')) ? (cd.trim() ? 'Link and code copied.' : 'Link copied (no code typed).') : 'Could not copy: select the link and copy it.'); }); });
    // Copy link on every service (8 Dec 2026, Ravi: "add copy link option on all after shoot delivery")
    root.querySelectorAll('.af-copy1').forEach(b => { if (b._wc) return; b._wc = 1; b.addEventListener('click', async () => {
      const v = b.closest('.af-svc').querySelector('.af-link').value.trim(); if (!v) { api.toast('Paste the link first.'); return; }
      api.toast(await copyText(v) ? 'Link copied.' : 'Could not copy: select the link and copy it.'); }); });
    root.querySelectorAll('.af-wa1').forEach(a => { if (a._ww) return; a._ww = 1; a.addEventListener('click', e => {
      const row = a.closest('.af-svc'), v = row.querySelector('.af-link').value.trim(), cd = (row.querySelector('.af-code') || {}).value.trim();
      if (!v) { e.preventDefault(); api.toast('Paste the Kwikpic link first.'); return; }
      if (!cd && !confirm('No code typed. Send the link without a code?')) { e.preventDefault(); return; }
      a.href = 'https://wa.me/' + (root.dataset.wphone || '') + '?text=' + encodeURIComponent('Namaste! This is Muto\'s.\n' + kwikText(row.dataset.title, v, cd, root.dataset.wtitle || '') + '\nThank you!'); }); });
    root.querySelectorAll('.af-svc').forEach(row => { const l = row.querySelector('.af-link'); if (!l || l._we) return; l._we = 1; l.addEventListener('input', () => showExp(row)); showExp(row); });
    root.querySelectorAll('.af-expq').forEach(b => { if (b._w) return; b._w = 1; b.addEventListener('click', () => {
      const box = b.closest('.af-expbox'), inp = box.querySelector('.af-exp'), n = +b.dataset.days;
      inp.value = n ? addDaysStr(todayIST(), n) : ''; inp.dispatchEvent(new Event('change'));
    }); });
    root.querySelectorAll('.af-exp').forEach(inp => { if (inp._w) return; inp._w = 1; inp.addEventListener('change', () => {
      const row = inp.closest('.af-svc'); row.querySelector('.af-expst').innerHTML = expTxt(inp.value, row.querySelector('.af-link').value.trim());
    }); });
  }
  // ⬆ Upload to Google Drive (10 Dec 2026, Ravi; supabase/062_delivery_upload.sql, worker/deliver.js, public/uploads.html):
  // the files go to "Muto's deliveries › <client> › <service>" on the studio's Drive; "Share with the family" puts the folder's
  // link on the family's page (anyone with the link, until Download till). Not for Kwikpic links or things that are printed.
  const canUpload = r => !isKwik(r.title) && !isPhysical(r.title) && ['owner', 'manager'].includes(window.__mutosRole);
  const upLine = r => !canUpload(r) ? '' : '<div class="af-upl" style="grid-column:1/-1;display:flex;gap:6px;align-items:center;flex-wrap:wrap;padding:6px 8px;border-radius:10px;background:#f7f1ec">' +
    (!r.id ? '<span class="sb-manage-sub" style="display:inline">Save first, then you can upload its files to Google Drive here.</span>'
      : '<button type="button" class="sb-btn-sm af-up" data-del="' + r.id + '" data-svc="' + esc(r.title) + '">⬆ Upload to Google Drive</button>' +
        (r.folder ? '<a class="sb-btn-sm secondary af-dopen" href="https://drive.google.com/drive/folders/' + esc(r.folder) + '" target="_blank" rel="noopener">Open folder ↗</a>' +
          (r.shared ? '<span class="sb-manage-sub af-shared" style="display:inline;color:#2f5d50;font-weight:700">✓ Shared with the client</span>' : '<button type="button" class="sb-btn-sm secondary af-shf" data-del="' + r.id + '">Share with the client</button>') +
          '<span class="sb-manage-sub af-upst" style="display:block;width:100%">📁 ' + (r.files ? r.files + ' file' + (r.files === 1 ? '' : 's') + ' uploaded' : 'Folder made on Drive') + (r.upAt ? ' · last ' + new Date(r.upAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '') +
            (r.shared ? '' : ' · the client gets the link when you tap Share') + '</span>' : '')) + '</div>';
  // "Download all" on the family's page (11 Dec 2026, public/download.js, worker/download.js): After shoot checks that the app can
  // read the folder. A folder made by hand on Drive must be shared with the app's service account (Viewer) for it to work.
  const isDriveLink = l => /^https:\/\/(drive|docs)\.google\.com\//i.test(String(l || ''));
  const dlLine = r => !r.id || isKwik(r.title) || isPhysical(r.title) || !['owner', 'manager'].includes(window.__mutosRole) || !(r.folder || isDriveLink(r.link)) ? ''
    : '<span class="sb-manage-sub af-dlchk" data-dlchk="' + r.id + '" style="grid-column:1/-1;display:block">Checking "Download all" for the client…</span>';
  async function checkDownloads(modal) {
    const spots = [...modal.querySelectorAll('[data-dlchk]')]; if (!spots.length || !window.MutosDeliver) { spots.forEach(x => x.remove()); return; }
    const c = await app.client();
    await Promise.all(spots.map(async el => {
      let j; try { j = await window.MutosDeliver.api(c, '/api/dl/probe', { delivery: el.dataset.dlchk }); } catch (e) { el.textContent = ''; return; }
      if (j.ok) { el.innerHTML = '<span style="color:#2f5d50;font-weight:700">⬇ Download all works:</span> the client can save the whole ' + (j.folder ? 'folder' : 'file') + ' from their page, no 2 GB parts.'; return; }
      if (j.why === 'noaccess') {
        el.innerHTML = '<span style="color:#9a5a00;font-weight:700">⚠ Only "Open in Google Drive" for now</span> (Drive cuts big folders into 2 GB zips). For "Download all": open the folder in Google Drive → Share → add ' +
          (j.email ? '<b class="af-sa" style="user-select:all">' + esc(j.email) + '</b> <button type="button" class="sb-btn-sm secondary af-sacopy" style="min-height:26px;padding:0 8px">Copy</button>' : 'the app\'s service account') + ' as Viewer (no need to notify), then open this window again.';
        const b = el.querySelector('.af-sacopy'); if (b) b.addEventListener('click', async () => api.toast(await copyText(j.email) ? 'Email copied: paste it in Share on Google Drive.' : 'Select the email and copy it.'));
        return;
      }
      el.textContent = '';
    }));
  }
  function wireUploads(modal, w, again) {
    const fns = [...new Set((w.events || []).map(e => String(e.name || '').replace(new RegExp('^' + String(w.title || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '').trim()).filter(Boolean))];
    modal.querySelectorAll('.af-up').forEach(b => b.addEventListener('click', () => {
      const url = '/uploads.html?d=' + encodeURIComponent(b.dataset.del) + '&c=' + encodeURIComponent(w.title || '') + '&f=' + encodeURIComponent(fns.join('|'));
      let host = window; try { if (window.parent !== window && window.parent.MUTOS_TABS) host = window.parent; } catch (e) {}   // in the Clients tab: the studio page holds the tabs
      if (host.MUTOS_TABS && host.MUTOS_TABS.wide && host.MUTOS_TABS.wide()) { host.MUTOS_TABS.open(url); if (host === window) api.toast('Uploads open in their own tab: you can go on working here.'); return; }
      (window.MUTOS_GO || (u => { location.href = u; }))(url);
    }));
    modal.querySelectorAll('.af-shf').forEach(b => b.addEventListener('click', async () => {
      if (!window.MutosDeliver) { api.toast('Reload the page first.'); return; }
      b.disabled = true; b.textContent = 'Sharing…';
      try { const c = await app.client(); await window.MutosDeliver.api(c, '/api/deliver/share-folder', { delivery: b.dataset.del }); api.toast('Shared: the folder link is on the client\'s page (when their deliveries are open).'); again(); }
      catch (e) { b.disabled = false; b.textContent = 'Share with the client'; api.toast(e.message || String(e)); }
    }));
  }
  async function afterWin(w) {
    if (!w || sup()) return;
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const m = money(w.key), l = links.find(x => x.wedding_key === w.key), bk = bookings.find(b => b.wedding_key === w.key);
    // 043: the 90 % rule also counts the client's bills in the Sales desk (a linked party); without 043 it is the package only, as before
    let mm = null; try { const c0 = await app.client(), r = await c0.rpc('client_money', { p_key: w.key }); if (!r.error && r.data && !r.data.error) mm = r.data; } catch (e) {}
    const src = mm ? mm.source : 'package';
    const total = mm ? Number(mm.total) : m ? Number(m.b.total) : 0, paid = mm ? Number(mm.paid) : m ? m.paid : 0, need = total > 0 ? Math.max(0, Math.ceil(total * 0.9) - paid) : null;
    const hand = l ? l.deliveries_open : null, auto = mm ? !!mm.open : total > 0 && paid >= total * 0.9, isOpen = hand === true || (hand !== false && auto);
    const srcTxt = src === 'bills' ? ' <span style="opacity:.75">From the bills in the Sales desk' + (mm.parties && mm.parties.length ? ' (' + esc(mm.parties.map(p => p.name).join(', ')) + ')' : '') + '.</span>' : src === 'package' && mm && mm.bills ? ' <span style="opacity:.75">From the package.</span>' : '';
    const linkHint = mm && !mm.bills && !(mm.parties || []).length ? '<br>Paid in the Sales desk? <a href="/sales.html?tab=parties&amp;link=1" id="af-linkparty">Link this client\'s party there</a>: its bills then count.' : '';
    const mine = dels.filter(d => d.wedding_key === w.key), cl = claims.filter(x => x.wedding_key === w.key);
    // services: what is already listed, then the package items not listed yet (unticked)
    const fromPkg = ((bk && bk.items) || []).map(it => ({ kind: it.kind, title: (kindLabel(it.kind) + (it.per === 'function' ? ' (each function)' : '') + (it.note ? ' · ' + it.note : '')).slice(0, 80) }));
    // 24 Dec 2026 (Ravi): only what is really listed (the bill adds its deliverables by itself); defaults and package items are a pick list
    const rows = mine.map(d => ({ id: d.id, on: true, kind: d.kind, title: d.title, status: d.status, link: d.link || '', code: d.code || '', note: d.note || '', exp: d.expires_on || '', folder: d.folder_id || null, files: d.upload_files || 0, upAt: d.uploaded_at || null, shared: !!d.shared, due: d.due_on || '', hidden: !!d.hidden }));
    const c1 = await app.client();
    let defs = null, defsErr = null, wjobs = [];
    try { const r = await c1.from('after_defaults').select('*').order('sort').order('title'); if (r.error) defsErr = r.error.message; else defs = r.data || []; } catch (e) { defsErr = String(e); }
    try { const r = await c1.from('work_jobs').select('id, delivery, assignee, status, progress, due, count_done, count_total, kind').eq('wedding_key', w.key); wjobs = (!r.error && r.data) || []; } catch (e) {}
    const defList = () => (defs || DEFAULT_SVCS.map(([t, n], i) => ({ title: t, note: n || null, sort: i }))).map(d => ({ title: d.title, note: d.note || '' }));
    const pickOpts = () => { const have = t => rows.some(r => r.title.toLowerCase() === String(t).toLowerCase());
      const a = defList().filter(d => !have(d.title)), b = fromPkg.filter(f => !have(f.title) && !a.some(d => d.title.toLowerCase() === f.title.toLowerCase()));
      return '<option value="">Add from list…</option>' + (a.length ? '<optgroup label="Default services">' + a.map(d => '<option value="d:' + esc(d.title) + '">' + esc(d.title) + '</option>').join('') + '</optgroup>' : '') +
        (b.length ? '<optgroup label="From the package">' + b.map(f => '<option value="p:' + esc(f.title) + '">' + esc(f.title) + '</option>').join('') + '</optgroup>' : ''); };
    const JST = { todo: 'To do', editing: 'Editing', rendered: 'Rendered', changes: 'Changes asked', sent: 'Sent', final: 'Final', paused: 'Paused' };
    const jobLine = r => { if (!r.id) return ''; const j = wjobs.find(x => x.delivery === r.id), p = j && peopleList.find(x => x.id === j.assignee);
      return '<div class="af-job sb-manage-sub" style="grid-column:1/-1">' + (j ? '🎬 ' + esc(p ? p.name : 'Not assigned') + ' · ' + esc(JST[j.status] || j.status) + (j.progress ? ' · ' + j.progress + '%' : '') + (j.due ? ' · editor due ' + esc(dShort(j.due)) : '') : 'No job yet · assign it in Work desk → Jobs') + '</div>'; };
    rows.forEach(r => { if (!r.note && /^raw jpg/i.test(r.title)) r.note = RAW_NOTE; if (!r.note && /kwikpic.*full/i.test(r.title)) r.note = KWIK_FULL; if (!r.note && /kwikpic.*partial/i.test(r.title)) r.note = KWIK_PART; });
    const svc = (r, i) => '<div class="sb-manage-row af-svc" data-i="' + i + '" data-title="' + esc(r.title) + '" style="display:block;padding:8px">' +
      '<label style="display:flex;gap:8px;align-items:center;cursor:pointer"><input type="checkbox" class="af-on" ' + (r.on ? 'checked' : '') + ' style="width:18px;height:18px"><b>' + esc(r.title) + '</b>' + (r.kind === 'bill' ? ' <span class="sb-manage-sub" style="display:inline">· from the bill</span>' : '') + (r.hidden ? ' <span class="sb-manage-sub" style="display:inline">· 🔒 team only</span>' : '') + '</label>' +
      '<div class="af-more" style="display:' + (r.on ? 'grid' : 'none') + ';grid-template-columns:auto 1fr;gap:6px;margin-top:6px"><select class="sb-field af-st">' + DSTAT.map(([k, t]) => '<option value="' + k + '"' + (r.status === k ? ' selected' : '') + '>' + t + '</option>').join('') + '</select>' +
      '<input class="sb-field af-link" type="url" placeholder="Link (Drive, gallery…) when ready" value="' + esc(r.link) + '" data-nosuggest>' +
      (isKwik(r.title) ? '<div class="af-kwik" style="grid-column:1/-1;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><input class="sb-field af-code" placeholder="Kwikpic code" maxlength="40" value="' + esc(r.code || '') + '" style="flex:0 1 150px;width:auto" data-nosuggest autocomplete="off">' +
        '<button type="button" class="sb-btn-sm secondary af-copy" title="Copy the link and the code">Copy link + code</button><a class="sb-btn-sm wa af-wa1" href="#" target="_blank" rel="noopener">WhatsApp to the client</a></div>'
        : '<div class="af-lact" style="grid-column:1/-1;display:flex;gap:6px"><button type="button" class="sb-btn-sm secondary af-copy1" title="Copy this link">Copy link</button></div>') +
      jobLine(r) + upLine(r) + dlLine(r) +
      '<div class="af-team" style="grid-column:1/-1;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><label class="sb-manage-sub" style="display:flex;gap:6px;align-items:center">Due (team only)<input class="sb-field af-due" type="date" value="' + esc(r.due || '') + '" style="width:auto;flex:0 1 160px"></label>' +
        '<label class="sb-manage-sub" style="display:flex;gap:6px;align-items:center;cursor:pointer"><input type="checkbox" class="af-show"' + (r.hidden ? '' : ' checked') + ' style="width:18px;height:18px">Client sees it</label></div>' +
      '<input class="sb-field af-note" placeholder="Note for the client (optional)" maxlength="300" value="' + esc(r.note) + '" style="grid-column:1/-1" data-nosuggest>' +
      '<div class="af-expbox" style="grid-column:1/-1;display:flex;gap:6px;align-items:center;flex-wrap:wrap"><span class="sb-manage-sub" style="display:inline">Download till</span>' +
        '<input class="sb-field af-exp" type="date" value="' + esc(r.exp || '') + '" style="width:auto;flex:0 1 160px">' +
        [[30, '30 days'], [90, '90 days'], [180, '6 months'], [0, 'No limit']].map(([n, t]) => '<button type="button" class="sb-btn-sm secondary af-expq" data-days="' + n + '">' + t + '</button>').join('') +
        '<span class="af-expst sb-manage-sub" style="display:block;width:100%">' + expTxt(r.exp, r.link) + '</span></div></div></div>';
    const pend = cl.filter(x => x.status === 'pending'), done = cl.filter(x => x.status !== 'pending');
    const rule = '<div class="sb-btn-row" id="af-rule" style="margin:6px 0 0">' + [['auto', 'By payment (90%)'], ['open', 'Open now'], ['closed', 'Keep closed']].map(([k, t]) =>
      '<button type="button" class="sb-btn-sm' + ((k === 'auto' && hand == null) || (k === 'open' && hand === true) || (k === 'closed' && hand === false) ? '' : ' secondary') + '" data-rule="' + k + '">' + t + '</button>').join('') + '</div>';
    const modal = api.makeModal(api.modalHead('After shoot · ' + w.title, 'Tick what you deliver. The client sees the status any time; the links open when 90% is paid (the package, or the client\'s bills in the Sales desk), or when you open them by hand.') +
      '<div class="sb-modal-list" id="af-list">' +
      '<div class="sb-manage-sub" id="af-state" style="margin:4px 8px 8px;padding:8px 10px;border-radius:10px;background:' + (isOpen ? '#e1efe4' : '#f7e9d0') + ';color:var(--ink)">' +
        (total > 0 ? 'Paid <b>' + inr(paid) + '</b> of ' + inr(total) + ' (' + Math.floor(paid / total * 100) + '%).' + srcTxt + ' ' : 'No package or bill yet: add a package here or a bill in the Sales desk. ') + linkHint + ' ' +
        (isOpen ? '<b>Deliveries are open</b> for the client' + (hand === true ? ' (opened by hand)' : '') + '.' : '<b>Deliveries are closed</b>' + (hand === false ? ' (kept closed by hand)' : need != null ? ': ' + inr(need) + ' more opens them.' : '.')) +
        (l ? rule : '<br>Add the client\'s Gmail first: then they can see this on their page.') + '</div>' +
      '<p class="sb-modal-group">Payments the client reported' + (pend.length ? ' · ' + pend.length + ' to check' : '') + '</p>' +
        (cl.length ? pend.map(x => claimRow(x)).join('') + done.slice(0, 10).map(x => claimRow(x)).join('') : '<p class="sb-modal-empty">None yet. The client taps "We paid" on their page.</p>') +
      (reqs.some(r => r.wedding_key === w.key) ? '<p class="sb-modal-group">Requests from the client</p>' + reqs.filter(r => r.wedding_key === w.key).slice(0, 10).map(r => reqRow(r)).join('') : '') +
      '<p class="sb-modal-group">Services to deliver</p><div id="af-svcs">' + (rows.length ? rows.map(svc).join('') : '<p class="sb-modal-empty">No package items. Add a service below.</p>') + '</div>' +
      '<div class="sb-btn-row" style="padding:4px 8px;flex-wrap:wrap"><select class="sb-field" id="af-pick" style="flex:1 1 200px">' + pickOpts() + '</select><input class="sb-field" id="af-new" placeholder="Or type a service, e.g. Pendrive" maxlength="80" style="flex:1 1 160px" data-nosuggest><button type="button" class="sb-btn-sm secondary" id="af-add">＋ Add</button>' +
        (canApprove() ? '<button type="button" class="sb-btn-sm secondary" id="af-defs">Edit default list</button>' : '') + '</div><div id="af-defbox" hidden style="margin:4px 8px;padding:8px;border-radius:10px;background:var(--sand, #f3ece4)"></div>' +
      '</div><div class="sb-modal-foot"><button type="button" class="secondary" id="af-back">Back</button>' + (l && (l.emails || []).length ? '<a class="sb-btn-sm wa" id="af-wa" href="#" style="align-self:center">WhatsApp</a>' : '') + '<button type="button" id="af-save">Save</button></div>', true);
    const q = x => modal.querySelector(x);
    modal.dataset.wtitle = w.title; modal.dataset.wphone = digits(w.phone) || '';
    modal.querySelectorAll('.af-on').forEach(cb => cb.addEventListener('change', () => { cb.closest('.af-svc').querySelector('.af-more').style.display = cb.checked ? 'grid' : 'none'; }));
    const noteFor = t => { const d = defList().find(x => x.title.toLowerCase() === String(t).toLowerCase()); return (d && d.note) || (/^raw jpg/i.test(t) ? RAW_NOTE : /kwikpic.*full/i.test(t) ? KWIK_FULL : /kwikpic.*partial/i.test(t) ? KWIK_PART : ''); };
    q('#af-pick').addEventListener('change', () => { const v = q('#af-pick').value; if (!v) return; q('#af-new').value = v.slice(2); q('#af-add').click(); });
    const drawDefs = () => { const box = q('#af-defbox');
      box.innerHTML = defsErr ? '<p class="sb-manage-sub">Run supabase/074_work_deliveries.sql to edit the default list.</p>' :
        '<b>Default services</b><div id="dfl">' + defs.map(d => '<div class="sb-btn-row" style="margin-top:4px"><input class="sb-field dfl-t" data-id="' + d.id + '" value="' + esc(d.title) + '" maxlength="80" style="flex:1 1 180px" data-nosuggest><button type="button" class="sb-btn-sm secondary dfl-x" data-id="' + d.id + '" aria-label="Delete">✕</button></div>').join('') + '</div>' +
        '<div class="sb-btn-row" style="margin-top:6px"><input class="sb-field" id="dfl-new" placeholder="New default service" maxlength="80" style="flex:1 1 180px" data-nosuggest><button type="button" class="sb-btn-sm" id="dfl-add">＋ Add</button></div>';
      if (defsErr) return;
      const again = async () => { const r = await c1.from('after_defaults').select('*').order('sort').order('title'); if (!r.error) defs = r.data || []; drawDefs(); q('#af-pick').innerHTML = pickOpts(); };
      box.querySelector('#dfl-add').addEventListener('click', async () => { const t = box.querySelector('#dfl-new').value.trim(); if (!t) { api.toast('Type the service.'); return; }
        if (defs.some(d => d.title.toLowerCase() === t.toLowerCase())) { api.toast('"' + t + '" is already on the list.'); return; }
        const { error } = await c1.from('after_defaults').insert({ title: t.slice(0, 80), sort: defs.length }); if (error) { api.toast('Could not add: ' + error.message); return; } again(); });
      box.querySelectorAll('.dfl-x').forEach(b => b.addEventListener('click', async () => { const { error } = await c1.from('after_defaults').delete().eq('id', b.dataset.id); if (error) { api.toast('Could not delete: ' + error.message); return; } again(); }));
      box.querySelectorAll('.dfl-t').forEach(i => i.addEventListener('change', async () => { const t = i.value.trim(); if (!t) { api.toast('A service needs a name. Use ✕ to delete it.'); return; }
        const { error } = await c1.from('after_defaults').update({ title: t.slice(0, 80) }).eq('id', i.dataset.id); if (error) { api.toast('Could not rename: ' + error.message); return; } again(); }));
    };
    const dfb = q('#af-defs'); if (dfb) dfb.addEventListener('click', () => { const box = q('#af-defbox'); box.hidden = !box.hidden; if (!box.hidden) drawDefs(); });
    q('#af-add').addEventListener('click', () => { const t = q('#af-new').value.trim(); if (!t) { api.toast('Pick a service from the list or type one.'); return; }
      if (rows.some(r => r.title.toLowerCase() === t.toLowerCase() && modal.querySelector('.af-svc[data-i="' + rows.indexOf(r) + '"]'))) { api.toast('"' + t + '" is already listed.'); return; }
      rows.push({ on: true, kind: null, title: t.slice(0, 80), status: 'waiting', link: '', note: noteFor(t) }); q('#af-pick').innerHTML = pickOpts(); q('#af-svcs').insertAdjacentHTML('beforeend', svc(rows[rows.length - 1], rows.length - 1)); wireExp(modal); const cb = q('#af-svcs .af-svc:last-child .af-on'); cb.addEventListener('change', () => { cb.closest('.af-svc').querySelector('.af-more').style.display = cb.checked ? 'grid' : 'none'; }); q('#af-new').value = ''; const em = q('#af-svcs .sb-modal-empty'); if (em) em.remove(); });
    q('#af-back').addEventListener('click', open);
    wireExp(modal);
    modal.querySelectorAll('[data-rule]').forEach(b => b.addEventListener('click', async () => {
      const v = { auto: null, open: true, closed: false }[b.dataset.rule], c = await app.client();
      const { data, error } = await c.rpc('client_deliveries_set_open', { p_key: w.key, p_open: v });
      if (error || !data || data.error) { api.toast(error ? (/client_deliveries_set_open/.test(error.message) ? 'Run supabase/035_after_shoot.sql first.' : error.message) : data.error); return; }
      api.toast(data.open ? 'Deliveries are open for the client.' : 'Deliveries are closed for the client.'); afterWin(w);
    }));
    wireClaims(modal, () => afterWin(w));
    wireReqs(modal, () => afterWin(w));
    wireUploads(modal, w, () => afterWin(w));
    checkDownloads(modal).catch(() => {});
    const wa = q('#af-wa'); if (wa) {
      const t0 = todayIST(), ready = mine.filter(d => d.status === 'ready' || d.status === 'delivered').map(d => d.title + (d.link && d.expires_on && d.expires_on >= t0 ? ' (download before ' + dShort(d.expires_on) + ')' : ''));
      const msg = 'Namaste! This is Muto\'s. ' + (ready.length ? 'Ready for ' + w.title + ': ' + ready.join(', ') + '. ' : 'Updates for ' + w.title + ' are on your page. ') +
        (isOpen ? 'Open ' + linkOf() + ' and sign in with ' + l.emails.join(' or ') + ' to see and download them.' : 'They open on your page at ' + linkOf() + ' once ' + (need != null ? inr(need) + ' more is paid' : 'the payment is done') + '. You can tell us there when you pay.') + ' Thank you!';
      const kw = isOpen ? mine.filter(d => isKwik(d.title) && d.link && !(d.expires_on && d.expires_on < t0)).map(d => kwikText(d.title, d.link, d.code || '', '')) : [];
      wa.href = 'https://wa.me/' + (digits(w.phone) || '') + '?text=' + encodeURIComponent(msg + (kw.length ? '\n\n' + kw.join('\n\n') : '')); wa.target = '_blank'; wa.rel = 'noopener';
    }
    q('#af-save').addEventListener('click', async () => {
      const c = await app.client(), btn = q('#af-save'); btn.disabled = true; btn.textContent = 'Saving…';
      const errs = [];
      const els = [...modal.querySelectorAll('.af-svc')];
      for (const [n, el] of els.entries()) {
        const r = rows[+el.dataset.i], on = el.querySelector('.af-on').checked, link = el.querySelector('.af-link').value.trim();
        if (on && link && !/^https?:\/\//i.test(link)) { errs.push(r.title + ': the link must start with https://'); continue; }
        const row = { wedding_key: w.key, kind: r.kind || null, title: r.title, status: el.querySelector('.af-st').value, link: link || null, note: el.querySelector('.af-note').value.trim() || null, sort: n };
        const exp = el.querySelector('.af-exp').value || null; if (exp || r.exp) row.expires_on = exp;
        const due = el.querySelector('.af-due').value || null; if (due || r.due) row.due_on = due;   // 074; only sent when used
        const hid = !el.querySelector('.af-show').checked; if (hid || r.hidden) row.hidden = hid;
        const cdEl = el.querySelector('.af-code'), cd = cdEl ? cdEl.value.trim().slice(0, 40) : ''; if (cd || r.code) row.code = cd || null;   // 059; only sent when a code is used   // without 046 the column is missing: only sent when a date is used
        const res = on ? (r.id ? await c.from('client_deliveries').update(row).eq('id', r.id) : await c.from('client_deliveries').insert(row)) : r.id ? await c.from('client_deliveries').delete().eq('id', r.id) : { error: null };
        if (res.error) errs.push(r.title + ': ' + (/expires_on/.test(res.error.message) ? 'run supabase/046_link_expiry.sql first' : /\bcode\b/.test(res.error.message) ? 'run supabase/059_delivery_code.sql first (for the Kwikpic code)' : /due_on|hidden/.test(res.error.message) ? 'run supabase/074_work_deliveries.sql first (team due date / client sees it)' : /client_deliveries/.test(res.error.message) ? 'run supabase/035_after_shoot.sql first' : res.error.message));
      }
      if (errs.length) { api.toast(errs[0]); btn.disabled = false; btn.textContent = 'Save'; return; }
      api.toast('Saved. The client sees it on their page.'); afterWin(w);
    });
  }
  // editors' handed-over work (047): watch it, link it to the family's delivery line, approve → the family gets it, or ask for changes
  const canApprove = () => ['owner', 'manager'].includes(window.__mutosRole);
  const JOBK = { reel: 'Reel', teaser: 'Teaser', trailer: 'Trailer', highlight: 'Highlight', full: 'Full video', top: 'Photo selection', lr: 'Photo editing', album_sel: 'Album selection', album: 'Album design', other: 'Other' };
  const jobLabel = j => (j.title || JOBK[j.kind] || j.kind) + (j.fn_label ? ' · ' + j.fn_label : '');
  async function reviewWin() {
    if (!api || sup()) return;
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const all = weddings(true), nameOf = k => { const w = all.find(x => x.key === k), l = links.find(x => x.wedding_key === k); return (w && w.title) || (l && l.title) || k.replace(/^[a-z]:/, ''); };
    const who = j => { const p = peopleList.find(x => x.id === j.assignee) || peopleList.find(x => x.email === j.hand_by); return p ? p.name : String(j.hand_by || '').split('@')[0]; };
    const when = t => t ? new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
    const opts = j => '<option value="">— not on the client\'s page —</option>' + dels.filter(d => d.wedding_key === j.wedding_key).map(d => '<option value="' + d.id + '"' + (d.id === j.delivery ? ' selected' : '') + '>' + esc(d.title) + ' (' + esc(({ waiting: 'Not started', editing: 'Being edited', uploading: 'Uploading', ready: 'Ready', delivered: 'Delivered' })[d.status] || d.status) + ')</option>').join('');
    const modal = api.makeModal(api.modalHead('Ready to check', 'Work the editors handed over. Watch it, then Approve: it becomes Ready on the client\'s page with the link (paid 90% or opened by hand). Or ask for changes: it goes back to the editor.') +
      '<div class="sb-modal-list" id="rv-list">' + (reviewJobs.length ? reviewJobs.map(j => '<div class="sb-manage-row rv-row" data-rv="' + j.id + '" style="display:block;padding:10px">' +
        '<b>' + esc(nameOf(j.wedding_key)) + '</b> · ' + esc(jobLabel(j)) + (j.round > 1 ? ' · round ' + j.round : '') +
        '<div class="sb-manage-sub">From ' + esc(who(j)) + ' · ' + esc(when(j.hand_at)) + ' · ' + (j.hand_upload ? 'uploaded file' : 'link') + (j.hand_note ? ' · "' + esc(j.hand_note) + '"' : '') + '</div>' +
        '<div class="sb-btn-row" style="margin-top:6px;flex-wrap:wrap"><button type="button" class="sb-btn-sm secondary" data-rvp="' + j.id + '">▶ ' + (canApprove() && j.hand_upload ? 'Watch on Google Drive' : 'Watch') + '</button>' +
          (canApprove() ? '<label class="sb-manage-sub" style="display:flex;gap:6px;align-items:center">Client\'s line<select class="sb-field rv-del" style="width:auto;max-width:220px">' + opts(j) + '</select></label>' : '') + '</div>' +
        (canApprove() ? '<div class="sb-btn-row" style="margin-top:6px;flex-wrap:wrap"><button type="button" class="sb-btn-sm" data-rvok="' + j.id + '">Approve → send to client</button>' +
          '<input class="sb-field rv-note" placeholder="What needs to change?" maxlength="300" style="flex:1 1 180px" data-nosuggest><button type="button" class="sb-btn-sm secondary" data-rvno="' + j.id + '">Changes needed</button></div>' : '') + '</div>').join('')
        : '<p class="sb-modal-empty">Nothing waiting. 🎉</p>') + '</div><div class="sb-modal-foot"><button type="button" id="rv-done">Done</button></div>', true);
    modal.querySelector('#rv-done').addEventListener('click', api.closeModal);
    const c = await app.client(), D = window.MutosDeliver;
    modal.querySelectorAll('[data-rvp]').forEach(b => b.addEventListener('click', async () => {
      const j = reviewJobs.find(x => x.id === b.dataset.rvp); const w = window.open('', '_blank');
      try { const u = j.hand_upload ? await (canApprove() ? D.open(c, j.hand_upload) : D.peek(c, j.hand_upload)) : j.link; if (w) w.location = u; else location.assign(u); }
      catch (e) { if (w) w.close(); api.toast(e.message || String(e)); }
    }));
    const row = id => modal.querySelector('.rv-row[data-rv="' + id + '"]');
    modal.querySelectorAll('[data-rvok]').forEach(b => b.addEventListener('click', async () => {
      const j = reviewJobs.find(x => x.id === b.dataset.rvok), r = row(j.id), del = r.querySelector('.rv-del').value || null;
      if (!del && !confirm('This is not linked to a line on the client\'s page, so they will not see it. Approve anyway?')) return;
      b.disabled = true; b.textContent = 'Sending…';
      try {
        if (del !== (j.delivery || null)) { const { error } = await c.from('work_jobs').update({ delivery: del }).eq('id', j.id); if (error) throw error; }
        const link = j.hand_upload && del ? await D.share(c, j.id) : null;
        const { data, error } = await c.rpc('job_review', { p_job: j.id, p_ok: true, p_note: null, p_link: link });
        if (error || (data && data.error)) throw new Error((data && data.error) || error.message);
        api.toast(del ? jobLabel(j) + ' is Ready on ' + nameOf(j.wedding_key) + '\'s page.' : 'Approved.'); reviewWin();
      } catch (e) { b.disabled = false; b.textContent = 'Approve → send to client'; api.toast(e.message || String(e)); }
    }));
    modal.querySelectorAll('[data-rvno]').forEach(b => b.addEventListener('click', async () => {
      const j = reviewJobs.find(x => x.id === b.dataset.rvno), note = row(j.id).querySelector('.rv-note').value.trim();
      if (note.length < 3) { api.toast('Write what needs to change for the editor.'); row(j.id).querySelector('.rv-note').focus(); return; }
      const { data, error } = await c.rpc('job_review', { p_job: j.id, p_ok: false, p_note: note, p_link: null });
      if (error || (data && data.error)) { api.toast((data && data.error) || error.message); return; }
      api.toast('Sent back to ' + who(j) + ' with your note (round ' + ((j.round || 1) + 1) + ').'); reviewWin();
    }));
  }
  // links past their date that are still saved (Home → Needs you → Expired download links)
  async function expiredWin() {
    if (!api || sup()) return;
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const list = expiredDels().sort((a, b) => a.expires_on.localeCompare(b.expires_on)), all = weddings(true);
    const nameOf = k => { const w = all.find(x => x.key === k), l = links.find(x => x.wedding_key === k); return (w && w.title) || (l && l.title) || k.replace(/^[a-z]:/, ''); };
    const modal = api.makeModal(api.modalHead('Expired download links', 'The client no longer sees these links. The app cannot delete files on Google Drive: delete them there, then tap "Files deleted" (the link is cleared). Or give more days.') +
      '<div class="sb-modal-list" id="xl-list">' + (list.length ? list.map(d => '<div class="sb-manage-row xl-row" style="display:block;padding:8px">' +
        '<b>' + esc(nameOf(d.wedding_key)) + '</b> · ' + esc(d.title) + '<div class="sb-manage-sub">Ended ' + esc(dShort(d.expires_on)) + ' · <a href="' + esc(d.link) + '" target="_blank" rel="noopener">open the link</a></div>' +
        '<div class="sb-btn-row" style="margin-top:6px"><button type="button" class="sb-btn-sm" data-xclr="' + d.id + '">Files deleted</button><button type="button" class="sb-btn-sm secondary" data-xmore="' + d.id + '">+30 days</button><button type="button" class="sb-btn-sm secondary" data-xaf="' + esc(d.wedding_key) + '">After shoot</button></div></div>').join('')
        : '<p class="sb-modal-empty">No expired links. 🎉</p>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" id="xl-done">Done</button></div>', true);
    modal.querySelector('#xl-done').addEventListener('click', api.closeModal);
    const upd = async (id, patch, msg) => { const c = await app.client(), { error } = await c.from('client_deliveries').update(patch).eq('id', id); if (error) { api.toast(error.message); return; } api.toast(msg); expiredWin(); };
    modal.querySelectorAll('[data-xclr]').forEach(b => b.addEventListener('click', () => upd(b.dataset.xclr, { link: null }, 'Link cleared.')));
    modal.querySelectorAll('[data-xmore]').forEach(b => b.addEventListener('click', () => upd(b.dataset.xmore, { expires_on: addDaysStr(todayIST(), 30) }, 'The client can download for 30 more days.')));
    modal.querySelectorAll('[data-xaf]').forEach(b => b.addEventListener('click', () => afterWin(all.find(w => w.key === b.dataset.xaf))));
  }
  // every payment the families reported and not checked yet (Home → Needs you → Payments to check)
  async function payWin() {
    if (!api || sup()) return;
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const pend = claims.filter(x => x.status === 'pending');
    const modal = api.makeModal(api.modalHead('Payments to check', 'Clients tapped "We paid". Check your account, then Approve (it goes into Package & payments) or Not received.') +
      '<div class="sb-modal-list" id="pay-list">' + (pend.length ? pend.map(x => claimRow(x, true) + '<div style="padding:0 8px 8px"><button type="button" class="sb-btn-sm secondary" data-paf="' + esc(x.wedding_key) + '">Open After shoot</button></div>').join('') : '<p class="sb-modal-empty">Nothing to check. 🎉</p>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" id="pay-done">Done</button></div>', true);
    modal.querySelector('#pay-done').addEventListener('click', api.closeModal);
    wireClaims(modal, payWin);
    modal.querySelectorAll('[data-paf]').forEach(b => b.addEventListener('click', () => afterWin(weddings(true).find(w => w.key === b.dataset.paf) || { key: b.dataset.paf, title: b.dataset.paf.replace(/^w:/, ''), events: [], phone: '' })));
  }

  // join shoots into one client (23 Nov 2026, Ravi: "a select option on client page which allows selecting further events where
  // clients' are not named or assigned and the events are split and let them give a client's name to make it one")
  // Tick the shoots, type (or pick) the client's name, Join: every ticked shoot gets that name (ev.wedding). A client whose shoots
  // ALL move and who already has a family login / form / package is renamed with 031 client_rename, so that stays with them.
  let joinShow = 'none';
  function joinWin(picked) {
    if (sup()) return;
    const today = api.todayStr(), from = addDaysStr(today, -60), sel = new Set(picked || []);
    const all = api.state().events.filter(e => api.isActive(e) && e.date && (joinShow === 'past' ? true : e.date >= from)).sort((a, b) => a.date.localeCompare(b.date) || String(a.slot).localeCompare(String(b.slot)));
    const keyOf = ev => ev.wedding ? 'w:' + api.normalizeName(ev.wedding) : ev.contactPhone ? 'p:' + digits(ev.contactPhone) : 'n:' + api.normalizeName(ev.name);
    const ws = weddings(true), wOf = new Map(); ws.forEach(w => w.events.forEach(e => wOf.set(e.id, w)));
    const list = all.filter(e => joinShow !== 'none' || !e.wedding || sel.has(e.id));
    const names = [...new Set(ws.filter(w => w.key.startsWith('w:')).map(w => w.events.find(e => e.wedding).wedding))].sort((a, b) => a.localeCompare(b));
    const chip = (k, l) => '<button type="button" class="sb-btn-sm' + (joinShow === k ? '' : ' secondary') + '" data-jshow="' + k + '">' + esc(l) + '</button>';
    const row = e => { const w = wOf.get(e.id), who = e.wedding ? e.wedding : 'No client name' + (e.contactName ? ' · ' + e.contactName : '');
      return '<label class="sb-manage-row jn-row" data-q="' + esc((e.name + ' ' + (e.wedding || '') + ' ' + (e.contactName || '') + ' ' + (e.contactPhone || '') + ' ' + (e.location || '')).toLowerCase()) + '" style="display:flex;gap:10px;align-items:flex-start;padding:9px 8px;cursor:pointer">' +
        '<input type="checkbox" class="jn-pick" value="' + esc(e.id) + '"' + (sel.has(e.id) ? ' checked' : '') + ' style="margin-top:3px;width:18px;height:18px;flex:0 0 auto">' +
        '<span style="min-width:0"><b>' + esc(e.name) + '</b> <span class="sb-manage-sub" style="display:inline">' + esc(dayName(e.date) + ' · ' + e.slot) + '</span><br>' +
        '<span class="sb-manage-sub"' + (e.wedding ? '' : ' style="color:#7a2d1e"') + '>' + esc(who + (w && w.events.length > 1 ? ' (' + w.events.length + ' shoots)' : '') + (e.contactPhone ? ' · ' + e.contactPhone : '') + (e.location ? ' · ' + e.location : '')) + '</span></span></label>'; };
    const modal = api.makeModal(api.modalHead('Join shoots into one client', 'Tick the shoots of one client, give the client\'s name and press Join. The client then sees all of them on their page.') +
      '<div class="sb-btn-row" style="padding:0 8px 6px">' + chip('none', 'No client name') + chip('all', 'All shoots') + chip('past', 'Older too') +
      '<input class="sb-field" id="jn-q" type="search" placeholder="Search name, phone, venue" style="flex:1 1 160px;min-width:0" data-nosuggest></div>' +
      '<div class="sb-modal-list" id="jn-list">' + (list.length ? list.map(row).join('') : '<p class="sb-modal-empty">No shoots without a client name. Tap All shoots to see every shoot.</p>') + '</div>' +
      '<div class="sb-edit-form" style="border-top:1px solid var(--card-edge)"><label class="sb-edit-label" for="jn-name">Client name for the ticked shoots (<span id="jn-n">0</span>)</label>' +
      '<input id="jn-name" class="sb-field" maxlength="120" list="jn-names" placeholder="e.g. Sharma wedding"><datalist id="jn-names">' + names.map(n => '<option value="' + esc(n) + '">').join('') + '</datalist>' +
      '<p class="sb-manage-sub" id="jn-note" style="margin:6px 0 0"></p></div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="jn-back">Back</button><button type="button" id="jn-go">Join</button></div>', true);
    const q = s2 => modal.querySelector(s2), picks = () => [...modal.querySelectorAll('.jn-pick:checked')].map(i => i.value);
    const note = () => {
      const ids = picks(), nm = q('#jn-name').value.trim(); q('#jn-n').textContent = ids.length;
      const evs = ids.map(id => all.find(e => e.id === id)).filter(Boolean), olds = [...new Set(evs.filter(e => e.wedding && e.wedding !== nm).map(e => e.wedding))];
      const ex = nm && ws.find(w => w.key === 'w:' + api.normalizeName(nm));
      q('#jn-note').textContent = (ex ? nm + ' already has ' + ex.events.length + ' shoot' + (ex.events.length > 1 ? 's' : '') + ': these join them. ' : '') + (olds.length ? 'Moves them out of: ' + olds.join(', ') + '.' : '');
      if (!nm && evs.length) { const g = evs.find(e => e.wedding); if (g) q('#jn-name').placeholder = g.wedding; }
    };
    modal.querySelectorAll('.jn-pick').forEach(i => i.addEventListener('change', note));
    q('#jn-name').addEventListener('input', note);
    modal.querySelectorAll('[data-jshow]').forEach(b => b.addEventListener('click', () => { joinShow = b.dataset.jshow; joinWin(picks()); }));
    q('#jn-q').addEventListener('input', () => { const v = q('#jn-q').value.trim().toLowerCase(); modal.querySelectorAll('.jn-row').forEach(r => { r.style.display = !v || r.dataset.q.includes(v) ? 'flex' : 'none'; }); });
    q('#jn-back').addEventListener('click', open);
    q('#jn-go').addEventListener('click', async () => {
      const ids = picks(); let name = q('#jn-name').value.trim().replace(/\s+/g, ' ');
      if (!name) { const g = ids.map(id => all.find(e => e.id === id)).find(e => e && e.wedding); if (g) name = g.wedding; }
      if (ids.length < 1) { api.toast('Tick the shoots first.'); return; }
      if (!name) { api.toast('Type the client\'s name.'); return; }
      const evs = ids.map(id => api.state().events.find(e => e.id === id)).filter(Boolean), nk = 'w:' + api.normalizeName(name);
      if (!confirm(evs.length + ' shoot' + (evs.length > 1 ? 's' : '') + ' become the client "' + name + '":\n' + evs.map(e => '· ' + e.name + ' (' + dayName(e.date) + ')').join('\n'))) return;
      const btn = q('#jn-go'); btn.disabled = true; btn.textContent = 'Joining…';
      try {
        const c = await app.client();
        // a client that moves whole and has a family login / form / package keeps them under the new name
        const groups = new Map(); evs.forEach(e => { const k = keyOf(e); if (k !== nk) { if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); } });
        for (const [k, g] of groups) {
          const w = ws.find(x => x.key === k); if (!w || w.events.length !== g.length) continue;
          if (!links.some(l => l.wedding_key === k) && !itin.some(i => i.wedding_key === k) && !bookings.some(b => b.wedding_key === k)) continue;
          const { data, error } = await c.rpc('client_rename', { p_old: k, p_new: nk, p_title: name, p_events: g.map(e => e.id) });
          if (error || !data || data.error) { api.toast('Could not join ' + w.title + ': ' + (error ? error.message : data.error)); btn.disabled = false; btn.textContent = 'Join'; return; }
        }
        evs.forEach(e => { e.wedding = name; }); api.save(); if (window.MUTOS_APP && window.MUTOS_APP.changed) window.MUTOS_APP.changed(); api.renderBoard();
        lastSig.delete(nk); await load(); await sync();
        api.toast(evs.length + ' shoot' + (evs.length > 1 ? 's are' : ' is') + ' now under ' + name + '.'); open();
      } catch (e) { api.toast('Could not join: ' + (e.message || e)); btn.disabled = false; btn.textContent = 'Join'; }
    });
    note();
  }
  // rename a client (20 Nov 2026, Ravi): every shoot of the client gets the new name, and 031 client_rename moves what hangs on the
  // old name (family login and answers, package & payments, Work desk jobs, drive data, family photos) to the new one
  function renameWin(key) {
    const w = weddings(true).find(x => x.key === key); if (!w || sup()) return;
    const modal = api.makeModal(api.modalHead('Rename client', w.events.length + ' shoot' + (w.events.length > 1 ? 's' : '') + ' of ' + w.title + ' get the new name. The client login and answers, package & payments, Work desk jobs, drive data and client photos move with it.') +
      '<div class="sb-edit-form"><label class="sb-edit-label" for="rn-name">New name</label><input id="rn-name" class="sb-field" maxlength="120" data-nosuggest>' +
      '<p class="sb-manage-sub" id="rn-note" style="margin:6px 0 0"></p><p class="sb-manage-sub" style="margin:6px 0 0">' + esc(w.events.map(e => e.name + ' (' + dayName(e.date) + ')').join(' · ')) + '</p></div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="rn-back">Back</button><button type="button" id="rn-go">Rename</button></div>', true);
    const inp = modal.querySelector('#rn-name'); inp.value = w.events.find(e => e.wedding) ? w.events.find(e => e.wedding).wedding : w.title; setTimeout(() => { inp.focus(); inp.select(); }, 30);
    const other = () => { const k = 'w:' + api.normalizeName(inp.value.trim()); return k !== w.key ? weddings(true).find(x => x.key === k) : null; };
    inp.addEventListener('input', () => { const o = other(); modal.querySelector('#rn-note').textContent = o ? 'There is already a client called ' + o.title + ' (' + o.events.length + ' shoot' + (o.events.length > 1 ? 's' : '') + '): the two become one client.' : ''; });
    modal.querySelector('#rn-back').addEventListener('click', open);
    modal.querySelector('#rn-go').addEventListener('click', async () => {
      const name = inp.value.trim().replace(/\s+/g, ' '); if (!name) { api.toast('Type the new name.'); return; }
      const nk = 'w:' + api.normalizeName(name), o = other();
      if (nk === w.key && w.events.every(e => e.wedding === name)) { open(); return; }
      if (o && !confirm(w.title + ' and ' + o.title + ' will be one client called ' + name + '. Go ahead?')) return;
      const btn = modal.querySelector('#rn-go'); btn.disabled = true; btn.textContent = 'Renaming…';
      try {
        if (nk !== w.key) {
          const c = await app.client(), { data, error } = await c.rpc('client_rename', { p_old: w.key, p_new: nk, p_title: name, p_events: w.events.map(e => e.id) });
          if (error || !data || data.error) { api.toast(error ? 'Could not rename: ' + (/client_rename/.test(error.message) ? 'run supabase/031_client_rename.sql first.' : error.message) : data.error); btn.disabled = false; btn.textContent = 'Rename'; return; }
        }
        w.events.forEach(e => { e.wedding = name; }); api.save(); if (window.MUTOS_APP && window.MUTOS_APP.changed) window.MUTOS_APP.changed(); api.renderBoard();
        lastSig.delete(w.key); await load(); await sync();
        if (cp && cp.key === w.key) cp.key = nk;   // the open client page follows the new name
        api.toast(w.title + ' is now ' + name + ' (' + w.events.length + ' shoot' + (w.events.length > 1 ? 's' : '') + ').'); open();
      } catch (e) { api.toast('Could not rename: ' + (e.message || e)); btn.disabled = false; btn.textContent = 'Rename'; }
    });
  }
  function moneyPill(key) {
    if (sup()) return '';
    const m = money(key); if (!m || !(Number(m.b.total) > 0)) return '';  // an empty package (no total) says nothing, never "Paid in full"
    if (m.overdue > 0) return '<span class="pill no" style="font-size:11px;white-space:nowrap">' + inr(m.overdue) + ' overdue' + '</span>';
    if (m.pending <= 0) return '<span class="pill ok" style="font-size:11px">Paid in full</span>';
    return '<span class="pill mute" style="font-size:11px;white-space:nowrap">' + inr(m.pending) + ' to come' + (m.next ? ' · next ' + dayName(m.next.due) : '') + '</span>';
  }

  // ---------- package & payments of one wedding ----------
  function booking(w) {
    if (sup()) return;
    const old = bookings.find(b => b.wedding_key === w.key), m = money(w.key);
    const x = old ? JSON.parse(JSON.stringify(old)) : { items: [], plan: [], total: 0, lock_on: false, grace_days: 3, package_id: null, package_name: '' };
    const pays = payments.filter(p => p.wedding_key === w.key);
    const itemRow = (it, i) => '<div class="bk-it" data-i="' + i + '" style="display:grid;grid-template-columns:1.3fr 1fr .7fr auto;gap:6px;margin:4px 0"><select class="sb-field" data-f="kind">' + KIND_LABELS.map(([k, l]) => '<option value="' + k + '"' + (it.kind === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select>' +
      '<select class="sb-field" data-f="per"><option value="wedding"' + (it.per !== 'function' ? ' selected' : '') + '>whole wedding</option><option value="function"' + (it.per === 'function' ? ' selected' : '') + '>each function</option></select>' +
      '<input class="sb-field" data-f="note" placeholder="e.g. 40 sheets" value="' + esc(it.note || '') + '"><button type="button" class="sb-btn-sm secondary" data-rm-it="' + i + '">✕</button></div>';
    const planRow = (p2, i) => '<div class="bk-pl" data-i="' + i + '" style="display:grid;grid-template-columns:1.2fr 1fr 1fr auto;gap:6px;margin:4px 0"><input class="sb-field" data-f="label" placeholder="Advance / Before wedding" value="' + esc(p2.label || '') + '"><input class="sb-field" type="date" data-f="due" value="' + esc(p2.due || '') + '">' +
      '<input class="sb-field" type="number" min="0" data-f="amount" placeholder="₹" value="' + esc(p2.amount || '') + '"><button type="button" class="sb-btn-sm secondary" data-rm-pl="' + i + '">✕</button></div>';
    const html = '<div style="padding:0 16px 8px;overflow-y:auto;flex:1;min-height:0">' +
      (m ? '<div class="sb-manage-sub" style="margin-bottom:8px;font-size:13px"><b>' + inr(m.paid) + '</b> received of ' + inr(m.b.total) + ' · <b>' + inr(m.pending) + '</b> to come' + (m.overdue ? ' · <b style="color:#7a2d1e">' + inr(m.overdue) + ' overdue' + '' + '</b>' : '') + (m.next ? ' · next: ' + esc(m.next.label || '') + ' ' + inr(m.next.amount) + ' on ' + esc(dayName(m.next.due)) : '') + '</div>' : '') +
      '<label class="sb-manage-sub">Package<select class="sb-field" id="bk-pkg"><option value="">Custom (no package)</option>' + packages.filter(p2 => p2.active || p2.id === x.package_id).map(p2 => '<option value="' + p2.id + '"' + (p2.id === x.package_id ? ' selected' : '') + '>' + esc(p2.name) + (Number(p2.price) ? ' · ' + inr(p2.price) : '') + '</option>').join('') + '</select></label>' +
      '<label class="sb-manage-sub" style="display:block;margin-top:8px">Total agreed (₹)<input class="sb-field" id="bk-total" type="number" min="0" value="' + esc(x.total || '') + '"></label>' +
      '<div class="sb-manage-sub" style="margin-top:10px"><b>Deliverables</b> (the work desk can add these as jobs in one tap)</div><div id="bk-items">' + x.items.map(itemRow).join('') + '</div><button type="button" class="sb-btn-sm secondary" id="bk-add-it">＋ Deliverable</button>' +
      '<div class="sb-manage-sub" style="margin-top:12px"><b>Payment plan</b></div><div id="bk-plan">' + x.plan.map(planRow).join('') + '</div><button type="button" class="sb-btn-sm secondary" id="bk-add-pl">＋ Instalment</button>' +
      '<label class="sb-manage-sub" style="display:flex;gap:8px;align-items:center;margin-top:12px">A payment counts as overdue <input class="sb-field" id="bk-grace" type="number" min="0" max="60" value="' + esc(x.grace_days) + '" style="width:60px;display:inline-block"> days after its date (the client sees a reminder; their details never lock)</label>' +
      '<label class="sb-manage-sub" style="display:block;margin-top:8px">Notes<textarea class="sb-field" id="bk-notes" rows="2">' + esc(x.notes || '') + '</textarea></label>' +
      '<div class="sb-manage-sub" style="margin-top:14px"><b>Payments received</b></div>' + (pays.length ? pays.map(p2 => '<div class="sb-manage-sub" style="display:flex;justify-content:space-between;border-top:1px dashed #e8dccf;padding:5px 0"><span>' + esc(dayName(p2.paid_on)) + ' · ' + esc(p2.mode) + (p2.note ? ' · ' + esc(p2.note) : '') + '</span><b>' + inr(p2.amount) + '</b></div>').join('') : '<div class="sb-manage-sub">None yet.</div>') +
      (old ? '<div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:6px;margin-top:6px"><input class="sb-field" id="py-amt" type="number" min="1" placeholder="Amount ₹"><input class="sb-field" id="py-date" type="date" value="' + todayIST() + '"><select class="sb-field" id="py-mode">' + ['UPI', 'Bank', 'Cash', 'Cheque', 'Other'].map(o => '<option>' + o + '</option>').join('') + '</select><button type="button" class="sb-btn-sm" id="py-add">Add</button></div><input class="sb-field" id="py-note" placeholder="Note (optional)" style="margin-top:4px">' : '<div class="sb-manage-sub">Save first, then add payments.</div>') +
      '</div>';
    const modal = api.makeModal(api.modalHead('Package & payments · ' + w.title, 'Only the admin and the manager see money. The client sees their package, what is paid and the next due date on their page.') + html +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="bk-back">← Clients</button>' + (old ? '<button type="button" class="secondary" id="bk-del">Remove package</button>' : '') + (m && m.pending > 0 ? '<a class="sb-btn-sm wa" id="bk-wa" href="#" style="align-self:center">Payment reminder</a>' : '') + '<button type="button" id="bk-save">Save</button></div>', true);
    const q = sel => modal.querySelector(sel);
    const readRows = () => {
      x.items = [...modal.querySelectorAll('.bk-it')].map(r => ({ kind: r.querySelector('[data-f="kind"]').value, per: r.querySelector('[data-f="per"]').value, note: r.querySelector('[data-f="note"]').value.trim() || undefined }));
      x.plan = [...modal.querySelectorAll('.bk-pl')].map(r => ({ label: r.querySelector('[data-f="label"]').value.trim(), due: r.querySelector('[data-f="due"]').value, amount: Number(r.querySelector('[data-f="amount"]').value) || 0 }));
    };
    const redraw = () => { q('#bk-items').innerHTML = x.items.map(itemRow).join(''); q('#bk-plan').innerHTML = x.plan.map(planRow).join(''); wireRows(); };
    const wireRows = () => {
      modal.querySelectorAll('[data-rm-it]').forEach(b => b.onclick = () => { readRows(); x.items.splice(Number(b.dataset.rmIt), 1); redraw(); });
      modal.querySelectorAll('[data-rm-pl]').forEach(b => b.onclick = () => { readRows(); x.plan.splice(Number(b.dataset.rmPl), 1); redraw(); });
    };
    wireRows();
    q('#bk-add-it').addEventListener('click', () => { readRows(); x.items.push({ kind: 'reel', per: 'wedding' }); redraw(); });
    q('#bk-add-pl').addEventListener('click', () => { readRows(); x.plan.push({ label: x.plan.length ? '' : 'Advance', due: x.plan.length ? '' : todayIST(), amount: '' }); redraw(); });
    q('#bk-pkg').addEventListener('change', () => {
      const p2 = packages.find(k => k.id === q('#bk-pkg').value); if (!p2) return;
      readRows(); x.items = JSON.parse(JSON.stringify(p2.items || [])); if (Number(p2.price)) q('#bk-total').value = p2.price; redraw();
    });
    q('#bk-back').addEventListener('click', open);
    // remove a package saved by mistake (26 Dec 2026, Ravi: "if anything is there, there must be an option to delete it")
    if (q('#bk-del')) q('#bk-del').addEventListener('click', async () => {
      if (pays.length) { api.toast('This package has ' + pays.length + ' payment' + (pays.length > 1 ? 's' : '') + ' in it, so it stays. Remove the payments first.'); return; }
      if (!confirm('Remove the package of ' + w.title + '? Bills and payments in the Sales desk are not touched.')) return;
      const c = await app.client(), { error } = await c.from('bookings').delete().eq('wedding_key', w.key);
      if (error) { api.toast('Could not remove it: ' + error.message); return; }
      bookings = bookings.filter(b => b.wedding_key !== w.key); api.toast('Package removed.'); open();
    });
    q('#bk-save').addEventListener('click', async () => {
      readRows();
      const total = Number(q('#bk-total').value) || 0, planSum = x.plan.reduce((s2, p2) => s2 + p2.amount, 0);
      if (x.plan.some(p2 => !p2.due || !(p2.amount > 0))) { api.toast('Each instalment needs a date and an amount.'); return; }
      if (planSum > total) { api.toast('The instalments (' + inr(planSum) + ') are more than the total (' + inr(total) + ').'); return; }
      const p2 = packages.find(k => k.id === q('#bk-pkg').value);
      const row = { wedding_key: w.key, title: w.title.slice(0, 120), package_id: p2 ? p2.id : null, package_name: p2 ? p2.name : (x.package_name && !x.package_id ? x.package_name : 'Custom'), items: x.items, total, plan: x.plan.map(p3 => ({ label: p3.label || 'Instalment', due: p3.due, amount: p3.amount })),
        lock_on: !!x.lock_on, grace_days: Math.max(0, Math.min(60, Number(q('#bk-grace').value) || 0)), notes: q('#bk-notes').value.trim() || null };
      const c = await app.client(); const { error } = await c.from('bookings').upsert(row);
      if (error) { api.toast('Could not save: ' + error.message + (/bookings/.test(error.message) ? ' (run supabase/009_bookings.sql)' : '')); return; }
      await load(); document.dispatchEvent(new Event('mutos:updates')); api.toast(planSum < total ? 'Saved. ' + inr(total - planSum) + ' of the total has no instalment date yet.' : 'Saved.'); booking(w);
    });
    const pa = q('#py-add'); if (pa) pa.addEventListener('click', async () => {
      const amount = Number(q('#py-amt').value); if (!(amount > 0)) { api.toast('Enter the amount received.'); return; }
      const c = await app.client(); const { error } = await c.from('booking_payments').insert({ wedding_key: w.key, amount, paid_on: q('#py-date').value || todayIST(), mode: q('#py-mode').value, note: q('#py-note').value.trim() || null });
      if (error) { api.toast('Could not save: ' + error.message); return; }
      await load(); document.dispatchEvent(new Event('mutos:updates')); api.toast(inr(amount) + ' recorded.'); booking(w);
    });
    const wa = q('#bk-wa'); if (wa && m) {
      const amt = m.overdue > 0 ? m.overdue : (m.next ? Math.min(m.next.amount, m.pending) : m.pending);
      const msg = 'Namaste! This is Muto\'s. A gentle reminder for ' + w.title + ': ' + inr(amt) + (m.overdue > 0 ? ' was due' : m.next ? ' is due on ' + dayName(m.next.due) : ' is pending') + '. Received so far: ' + inr(m.paid) + ' of ' + inr(m.b.total) + '. You can see the details when you sign in at ' + linkOf() + '. Thank you!';
      wa.href = 'https://wa.me/' + (digits(w.phone) || '') + '?text=' + encodeURIComponent(msg); wa.target = '_blank'; wa.rel = 'noopener';
    }
  }

  // ---------- packages ----------
  function packagesWin() {
    if (sup()) return;
    const list = '<div class="sb-modal-list">' + (packages.length ? packages.map(p2 => '<div class="sb-manage-row" style="display:block;padding:10px 8px"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(p2.name) + (p2.active ? '' : ' (not offered)') + '</b><span>' + inr(p2.price) + '</span></div><div class="sb-manage-sub">' + esc((p2.items || []).map(itemText).join(' · ') || 'No deliverables yet') + '</div><div class="sb-btn-row" style="margin-top:6px"><button type="button" class="sb-btn-sm secondary" data-pk="' + p2.id + '">Edit</button></div></div>').join('') : '<p class="sb-modal-empty">No packages yet.</p>') + '</div>';
    const modal = api.makeModal(api.modalHead('Packages', 'Price and what is delivered. Picking a package on a wedding copies these; you can still change them for that wedding.') + list + '<div class="sb-modal-foot"><button type="button" class="secondary" id="pk-back">← Clients</button><button type="button" id="pk-new">＋ New package</button></div>', true);
    modal.querySelector('#pk-back').addEventListener('click', open);
    modal.querySelector('#pk-new').addEventListener('click', () => editPackage(null));
    modal.querySelectorAll('[data-pk]').forEach(b => b.addEventListener('click', () => editPackage(packages.find(p2 => p2.id === b.dataset.pk))));
  }
  function editPackage(pk) {
    const x = pk ? JSON.parse(JSON.stringify(pk)) : { name: '', price: 0, items: [], notes: '', active: true };
    const row = (it, i) => '<div class="pk-it" style="display:grid;grid-template-columns:1.3fr 1fr .7fr auto;gap:6px;margin:4px 0"><select class="sb-field" data-f="kind">' + KIND_LABELS.map(([k, l]) => '<option value="' + k + '"' + (it.kind === k ? ' selected' : '') + '>' + l + '</option>').join('') + '</select><select class="sb-field" data-f="per"><option value="wedding"' + (it.per !== 'function' ? ' selected' : '') + '>whole wedding</option><option value="function"' + (it.per === 'function' ? ' selected' : '') + '>each function</option></select><input class="sb-field" data-f="note" value="' + esc(it.note || '') + '" placeholder="e.g. 40 sheets"><button type="button" class="sb-btn-sm secondary" data-rm="' + i + '">✕</button></div>';
    const modal = api.makeModal(api.modalHead(pk ? 'Edit ' + pk.name : 'New package', '') + '<div style="padding:0 16px 8px;overflow-y:auto;flex:1;min-height:0"><label class="sb-manage-sub">Name<input class="sb-field" id="pk-n" maxlength="80" value="' + esc(x.name) + '"></label><label class="sb-manage-sub" style="display:block;margin-top:6px">Price (₹)<input class="sb-field" id="pk-p" type="number" min="0" value="' + esc(x.price) + '"></label>' +
      '<div class="sb-manage-sub" style="margin-top:10px"><b>Deliverables</b></div><div id="pk-items">' + x.items.map(row).join('') + '</div><button type="button" class="sb-btn-sm secondary" id="pk-add">＋ Deliverable</button>' +
      '<label class="sb-manage-sub" style="display:block;margin-top:8px">Notes<input class="sb-field" id="pk-no" maxlength="500" value="' + esc(x.notes || '') + '"></label><label class="sb-manage-sub" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" id="pk-a"' + (x.active ? ' checked' : '') + '> Offered now</label></div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="pk-cx">← Packages</button><button type="button" id="pk-save">Save</button></div>', true);
    const read = () => { x.items = [...modal.querySelectorAll('.pk-it')].map(r => ({ kind: r.querySelector('[data-f="kind"]').value, per: r.querySelector('[data-f="per"]').value, note: r.querySelector('[data-f="note"]').value.trim() || undefined })); };
    const redraw = () => { modal.querySelector('#pk-items').innerHTML = x.items.map(row).join(''); modal.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { read(); x.items.splice(Number(b.dataset.rm), 1); redraw(); }); };
    redraw();
    modal.querySelector('#pk-add').addEventListener('click', () => { read(); x.items.push({ kind: 'reel', per: 'wedding' }); redraw(); });
    modal.querySelector('#pk-cx').addEventListener('click', packagesWin);
    modal.querySelector('#pk-save').addEventListener('click', async () => {
      read(); const name = modal.querySelector('#pk-n').value.trim(); if (!name) { api.toast('Give the package a name.'); return; }
      const r = { name, price: Number(modal.querySelector('#pk-p').value) || 0, items: x.items, notes: modal.querySelector('#pk-no').value.trim() || null, active: modal.querySelector('#pk-a').checked };
      const c = await app.client(); const { error } = pk ? await c.from('packages').update(r).eq('id', pk.id) : await c.from('packages').insert(r);
      if (error) { api.toast('Could not save: ' + error.message); return; }
      await load(); api.toast('Saved.'); packagesWin();
    });
  }

  // which Gmails may sign in for this wedding
  function gmails(w) {
    const l = links.find(x => x.wedding_key === w.key), cur = (l && l.emails) || [];
    const modal = api.makeModal(api.modalHead('Client Gmails · ' + w.title, 'The client signs in with Google using one of these Gmails (bride, groom, a parent; up to 6). Write them one per line or separated by commas.') +
      '<div style="padding:0 16px 8px"><textarea class="sb-field" id="cg-mails" rows="4" placeholder="akriti@gmail.com, rohan@gmail.com">' + esc(cur.join('\n')) + '</textarea>' +
      (w.phone ? '' : '<div class="sb-manage-sub" style="margin-top:6px">No phone number on this wedding\'s shoots: WhatsApp will ask you to pick the chat.</div>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="cg-back">← Clients</button><button type="button" id="cg-save">Save</button></div>');
    modal.querySelector('#cg-back').addEventListener('click', open);
    modal.querySelector('#cg-save').addEventListener('click', async () => {
      const list = parseMails(modal.querySelector('#cg-mails').value), bad = list.filter(e => !okMail(e));
      if (bad.length) { api.toast('Check these: ' + bad.join(', ')); return; }
      if (list.length > 6) { api.toast('Up to 6 Gmails per wedding.'); return; }
      const c = await app.client();
      const { error } = l ? await c.from('client_links').update({ emails: list }).eq('wedding_key', w.key)
        : await c.from('client_links').insert({ wedding_key: w.key, title: w.title.slice(0, 120), phone: w.phone || null, emails: list });
      if (error) { api.toast('Could not save: ' + error.message); return; }
      await load(); lastSig.delete(w.key); await sync(); api.toast(list.length ? 'Saved. Now send it on WhatsApp.' : 'Saved. Nobody can sign in for this wedding.'); open();
    });
  }

  // what the family wrote, next to the board, with "Apply to board"
  // ── where is this client's data (11 Nov 2026, Ravi): every drive line for the wedding (raw, backup, project, render, final),
  // which drive and who has it now, cards from its functions not copied yet, and a warning where a function has no backup ──
  function findData(back) {
    const all = weddings(true);
    const row = w => '<button type="button" class="sb-manage-row" data-dw="' + esc(w.key) + '" style="display:block;width:100%;text-align:left;padding:10px 8px;background:none;border:0;border-bottom:1px solid var(--line,#eee);cursor:pointer;font:inherit;color:inherit"><b>' + esc(w.title) + '</b><br><span class="sb-manage-sub">' + esc(dayName(w.first) + (w.last !== w.first ? ' – ' + dayName(w.last) : '') + ' · ' + w.events.length + ' function' + (w.events.length > 1 ? 's' : '')) + '</span></button>';
    const modal = api.makeModal(api.modalHead('Find client data', 'Type the client or wedding name. Past weddings are here too.') +
      '<div style="padding:0 2px 8px;display:flex;gap:8px;flex-wrap:wrap"><input class="sb-input" id="fd-q" type="search" placeholder="e.g. Sharma" style="flex:1 1 180px;min-width:0;min-height:42px;border-radius:12px;border:1px solid var(--line,#ddd);padding:8px 12px;font:inherit;box-sizing:border-box">' + sortSel('fd-sort', getSort('data'), true) + '</div><div class="sb-modal-list" id="fd-list"></div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="fd-back">' + (back ? '← Back' : 'Close') + '</button></div>', true);
    const list = modal.querySelector('#fd-list'), q = modal.querySelector('#fd-q');
    const so = modal.querySelector('#fd-sort');
    so.addEventListener('change', () => { setSort('data', so.value); draw(); });
    const draw = () => { const t = q.value.trim().toLowerCase(), hit = sortWs(all.filter(w => !t || w.title.toLowerCase().includes(t) || w.events.some(e => String(e.name).toLowerCase().includes(t))), so.value, true).slice(0, t ? 200 : 60);
      list.innerHTML = hit.length ? hit.map(row).join('') : '<p class="sb-modal-empty">No wedding with that name on the board.</p>';
      list.querySelectorAll('[data-dw]').forEach(b => b.addEventListener('click', () => dataWin(all.find(w => w.key === b.dataset.dw), () => findData(back)))); };
    q.addEventListener('input', draw); draw(); setTimeout(() => q.focus(), 50);
    modal.querySelector('#fd-back').addEventListener('click', () => back ? back() : api.closeModal());
  }
  // ---------- the client's history (12 Nov 2026, Ravi): admin and manager only ----------
  // every card line while a card held this wedding's footage (used, given, received by whom, copied, backup, moved to / from
  // another shoot: client_log, 022), the family's form going onto the board (client_apply_log) and payments, newest first
  async function histWin(w, back) {
    if (!w || sup()) return;
    const modal = api.makeModal(api.modalHead('History · ' + w.title, 'Cards, the client\'s form and payments. Only the admin and the manager see this.') + '<div class="sb-modal-list" id="hw-body"><p class="sb-modal-empty">Loading…</p></div><div class="sb-modal-foot"><button type="button" class="secondary" id="hw-back">← Back</button><button type="button" class="secondary" id="hw-data">Data</button></div>', true);
    modal.querySelector('#hw-back').addEventListener('click', () => back ? back() : api.closeModal());
    modal.querySelector('#hw-data').addEventListener('click', () => dataWin(w, () => histWin(w, back)));
    const c = await app.client(), q = async p => { try { const r = await p; return r && !r.error ? r.data || [] : []; } catch (e) { return []; } };
    const evIds = w.events.map(e => e.id);
    const [cl, ap, pays] = await Promise.all([
      q(c.from('client_log').select('*').in('event_id', evIds).order('at', { ascending: false }).limit(500)),
      q(c.from('client_apply_log').select('*').eq('wedding_key', w.key).order('at', { ascending: false }).limit(100)),
      q(c.from('booking_payments').select('*').eq('wedding_key', w.key))
    ]);
    const fn = id => { const e = w.events.find(x => x.id === id); return e ? (window.MutosWork ? window.MutosWork.fnName(e, w) : e.name) : ''; };
    const rows = []
      .concat(cl.map(l => ({ at: l.at, tag: fn(l.event_id), kind: /moved/i.test(l.what) ? 'Moved' : /received|accepted/i.test(l.what) ? 'Received' : /copied/i.test(l.what) ? 'Copied' : /given/i.test(l.what) ? 'Given' : /Used:/.test(l.what) ? 'Card used' : 'Card', what: l.what, by: l.by_email })))
      .concat(ap.map(l => ({ at: l.at, tag: fn(l.event_id), kind: 'Client form', what: 'Put on the board: ' + [l.after && l.after.location ? 'venue ' + l.after.location : '', l.before && l.before.location && l.after && l.before.location !== l.after.location ? '(was ' + l.before.location + ')' : '', l.after && l.after.notes && /From client:/.test(l.after.notes) ? 'notes updated' : ''].filter(Boolean).join(' '), by: l.by_email || 'the client' })))
      .concat(pays.map(p => ({ at: p.at || p.paid_on, tag: '', kind: 'Payment', what: inr(p.amount) + ' received (' + p.mode + ')' + (p.note ? ' · ' + p.note : '') + ' · paid ' + dayName(p.paid_on), by: p.by_email })))
      .sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const day = ts => new Date(ts).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const tm = ts => new Date(ts).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    let last = '', h = '';
    rows.forEach(r => { const d = day(r.at); if (d !== last) { h += '<div class="sb-manage-sub" style="padding:10px 8px 2px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;font-size:11px">' + esc(d) + '</div>'; last = d; }
      h += '<div class="sb-manage-row hw-row" style="display:block;padding:8px"><span class="pill mute" style="font-size:11px;margin-right:6px">' + esc(r.kind) + '</span>' + (r.tag ? '<b>' + esc(r.tag) + '</b> · ' : '') + esc(r.what) + '<div class="sb-manage-sub">' + esc(tm(r.at) + (r.by ? ' · ' + r.by : '')) + '</div></div>'; });
    const body = modal.querySelector('#hw-body'); if (!body) return;
    body.innerHTML = rows.length ? h : '<p class="sb-modal-empty">Nothing yet. Card notes, handovers and copies for this wedding show here.</p>';
  }

  async function dataWin(w, back) {
    if (!w) return;
    const modal = api.makeModal(api.modalHead('Data · ' + w.title, 'Loading…') + '<div class="sb-modal-list" id="dw-body"><p class="sb-modal-empty">Loading…</p></div><div class="sb-modal-foot"><button type="button" class="secondary" id="dw-back">← Back</button>' + (sup() ? '' : '<button type="button" class="secondary" id="dw-hist">History</button>') + '<a class="sb-btn-sm secondary" href="/desk.html?tab=drives" style="align-self:center">Open Drives</a></div>', true);
    { const hb = modal.querySelector('#dw-hist'); if (hb) hb.addEventListener('click', () => histWin(w, () => dataWin(w, back))); }
    modal.querySelector('#dw-back').addEventListener('click', () => back ? back() : api.closeModal());
    const c = await app.client(), q = async p => { try { const r = await p; return r && !r.error ? r.data || [] : []; } catch (e) { return []; } };
    const evIds = w.events.map(e => e.id), tl = w.title.toLowerCase();
    const [linked, loose, drives, dir, uses] = await Promise.all([
      q(c.from('drive_items').select('*').eq('wedding_key', w.key)),
      q((async () => { const out = []; for (let from = 0; from < 200000; from += 1000) { const r = await c.from('drive_items').select('*').is('wedding_key', null).ilike('title', '%' + w.title.replace(/[%_]/g, '') + '%').order('id').range(from, from + 999); if (r.error) return from ? { data: out } : r; out.push(...(r.data || [])); if (!r.data || r.data.length < 1000) break; } return { data: out }; })()),
      q(c.from('drives').select('id, name, holder, status, owner_type')),
      q(c.rpc('people_directory')),
      q(c.from('card_uses').select('id, card, cycle, event_id, shoot, media, style, used').in('event_id', evIds))
    ]);
    const items = linked.concat(loose.filter(i => String(i.title || '').toLowerCase().includes(tl)));
    const cardIds = [...new Set(uses.map(u => u.card))];
    const [cards, copies] = cardIds.length ? await Promise.all([q(c.from('cards').select('id, code, holder, data, cycle').in('id', cardIds)), q(c.from('card_copies').select('card, cycle, backup, drive_name, folder, files, items').in('card', cardIds))]) : [[], []];
    const who = id => id ? ((dir.find(p => p.id === id) || {}).name || 'someone') : 'the office';
    const drv = id => drives.find(d => d.id === id) || { name: '?' };
    const where = d => d.status === 'delivered' ? 'given to the client' : d.status === 'retired' || d.status === 'faulty' ? d.status : d.holder ? 'with ' + who(d.holder) : 'in the office';
    // which function a line belongs to: the card copy that made it, else its title
    const itemEv = new Map(), itemCopy = new Map();
    copies.forEach(cp => (cp.items || []).forEach(id => itemCopy.set(id, cp)));
    copies.forEach(cp => uses.filter(u => u.card === cp.card && u.cycle === cp.cycle && u.used).forEach(u => (cp.items || []).forEach(id => itemEv.set(id, u.event_id))));
    const short = ev => { const n = String(ev.name || ''); return n.toLowerCase().startsWith(tl + ' ') ? n.slice(w.title.length + 1) : n; };
    const evOf = it => itemEv.get(it.id) || (w.events.find(ev => String(it.title || '').toLowerCase().includes(short(ev).toLowerCase())) || {}).id || null;
    const now = items.filter(i => !i.removed_at), old = items.filter(i => i.removed_at);
    const WHAT = { raw: 'Raw', backup: 'Backup', project: 'Project', render: 'Render', final: 'Final', other: 'Other' };
    // each line opens that drive at its folder (Work desk → Drives), where it can be checked, copied, backed up or moved
    const goHref = it => 'desk.html?tab=drives&drive=' + encodeURIComponent(it.drive) + (it.removed_at ? '' : '&item=' + encodeURIComponent(it.id));
    const goLink = it => '<a class="dw-open" href="' + goHref(it) + '" style="float:right;margin-left:8px;font-size:12px;font-weight:600;white-space:nowrap">Open in drive ›</a>';
    const line = it => { const d = drv(it.drive); return '<div style="font-size:12.5px;line-height:1.55">' + goLink(it) + '<b>' + esc(WHAT[it.what] || it.what) + '</b> · <b>' + esc(d.name) + '</b> <span class="sb-manage-sub">(' + esc(where(d)) + ')</span>' + (it.size_label ? ' · ' + esc(it.size_label) : '') + '<br><span class="sb-manage-sub">' + esc([it.title, it.note].filter(Boolean).join(' · ')) + '</span></div>'; };
    const today = api.todayStr(); let warn = 0, html = '';
    w.events.forEach(ev => {
      const mine = now.filter(i => evOf(i) === ev.id), raw = mine.filter(i => i.what === 'raw'), bk = mine.filter(i => i.what === 'backup');
      const open = uses.filter(u => u.event_id === ev.id && u.used).map(u => ({ u, k: cards.find(k => k.id === u.card) })).filter(x => x.k && x.k.cycle === x.u.cycle && x.k.data === 'hold');
      const past = ev.date <= today;
      let flag = '';
      if (open.length) flag = '<div style="color:#7a2d1e;font-size:12.5px"><b>⚠ Not copied yet:</b> ' + esc(open.map(x => x.k.code + ' (' + (x.k.holder ? 'with ' + who(x.k.holder) : 'in the office') + ')').join(', ')) + '</div>';
      if (past && !mine.length && !open.length) flag += '<div style="color:#7a2d1e;font-size:12.5px"><b>⚠ Nothing listed on any drive</b> for this function.</div>';
      // a raw line is safe when a real backup of it exists (4 Dec 2026: never by the same name alone)
      // (from a card: the same card and round has a backup copy; typed by hand: a backup line made from it on another drive)
      const lone = raw.filter(i => !i.no_backup).filter(i => { const cp = itemCopy.get(i.id); return cp ? !copies.some(x => x.card === cp.card && x.cycle === cp.cycle && x.backup) : !bk.some(b => b.from_item === i.id && b.drive !== i.drive); });
      const cardOf = i => { const cp = itemCopy.get(i.id), k = cp && cards.find(x => x.id === cp.card); return k && !String(i.title).endsWith(' · ' + k.code) ? ' · card ' + k.code : ''; };   // lines from 4 Dec carry the card number already
      if (lone.length) flag += '<div style="color:#5c4410;font-size:12.5px"><b>⚠ No backup</b> of ' + esc(lone.map(i => i.title + cardOf(i) + ' (' + drv(i.drive).name + ')').join(', ')) + '</div>';
      if (flag) warn++;
      html += '<div class="sb-manage-row" style="display:block;padding:10px 8px' + (flag ? ';border-left:3px solid #b23a26' : mine.length ? ';border-left:3px solid #3d7a6e' : '') + '"><b>' + esc(short(ev)) + '</b> <span class="sb-manage-sub">' + esc(dayName(ev.date) + ' · ' + ev.slot) + (raw.length && !lone.length ? ' · ✓ raw + backup' : '') + '</span>' + flag +
        (mine.length ? mine.sort((a, b) => ['raw', 'backup', 'project', 'render', 'final', 'other'].indexOf(a.what) - ['raw', 'backup', 'project', 'render', 'final', 'other'].indexOf(b.what)).map(line).join('') : past ? '' : '<div class="sb-manage-sub">Not shot yet.</div>') + '</div>';
    });
    const rest = now.filter(i => !evOf(i));
    if (rest.length) html += '<div class="sb-manage-row" style="display:block;padding:10px 8px"><b>Other data for ' + esc(w.title) + '</b>' + rest.map(line).join('') + '</div>';
    if (old.length) html += '<details style="padding:8px"><summary class="sb-manage-sub" style="cursor:pointer">History: ' + old.length + ' older line' + (old.length > 1 ? 's' : '') + ' (moved, cleaned or given)</summary>' + old.map(it => '<div style="font-size:12px;line-height:1.5;color:var(--muted,#777)">' + goLink(it) + esc((WHAT[it.what] || it.what) + ' · ' + drv(it.drive).name + ' · ' + it.title + ' · ' + (it.removed_why || 'removed') + ' ' + new Date(it.removed_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })) + '</div>').join('') + '</details>';
    const drivesUsed = [...new Set(now.map(i => drv(i.drive).name))];
    const head = modal.querySelector('.sb-modal-sub');
    const sub = (now.length ? now.length + ' line' + (now.length > 1 ? 's' : '') + ' on ' + drivesUsed.length + ' drive' + (drivesUsed.length > 1 ? 's' : '') + ': ' + drivesUsed.join(', ') : 'Nothing listed on any drive yet') + (warn ? ' · ' + warn + (warn > 1 ? ' functions need' : ' function needs') + ' attention' : now.length ? ' · all safe' : '');
    if (head) head.textContent = 'Every drive line for this wedding, and who has each drive now.';
    modal.querySelector('#dw-body').innerHTML = '<div class="sb-manage-sub" id="dw-sum" style="padding:4px 8px 8px">' + esc(sub) + '</div>' + html;
  }
  // ---------- All details of one client (5 Dec 2026, Ravi: "I cant see couple details on clients page after shoots are over and
  // client becomes past one. Give me an option to see all details of history from a button") ----------
  // One read-only page, for coming and past clients: the couple, the family login, every function as it stands on the board (report
  // time, venue, map, contact, team, notes) with what the family wrote for it, functions the family added, people to call, important
  // people, reference photos, and (not for the supervisor) money, services and requests; buttons to Data, History, Package, After shoot.
  async function fullWin(w, back) {
    if (!w || sup()) return;   // admin and managers only (5 Dec 2026, Ravi)
    cpCss();
    try { await load(); } catch (e) { api.toast('Could not load: ' + (e.message || e)); return; }
    const l = links.find(x => x.wedding_key === w.key), it = itin.find(x => x.wedding_key === w.key), a = (it && it.data) || {};
    const occ = OCC[w.occasion] || OCC.wedding, two = w.occasion === 'anniversary' ? ['Wife', 'Husband'] : ['Bride', 'Groom'];
    const t12 = v => { const m = /^(\d{1,2}):(\d{2})/.exec(v || ''); if (!m) return v || ''; const h = +m[1]; return (h % 12 || 12) + ':' + m[2] + (h < 12 ? ' am' : ' pm'); };
    const row = (k, v) => v ? '<div class="fd-l"><span>' + esc(k) + '</span><b>' + v + '</b></div>' : '';
    const sec = (title, inner, cls) => inner ? '<div class="fd-sec' + (cls ? ' ' + cls : '') + '"><h4>' + esc(title) + '</h4>' + inner + '</div>' : '';
    const fam = x => !x ? '' : row('Starts', esc(x.time ? t12(x.time) : '')) + row('Venue', esc([x.venue, x.address].filter(Boolean).join(', '))) + (x.map ? row('Map', '<a href="' + esc(x.map) + '" target="_blank" rel="noopener">open</a>') : '') +
      row('Contact', esc([x.contact, x.phone].filter(Boolean).join(' '))) + row('Guests', esc(x.guests)) + row('Notes', esc(x.notes)) + (x.changed ? '<div class="fd-warn">The client said the date or time changed</div>' : '');
    const c = a.couple || {}, couple = c.bride || c.groom ? '<div class="fd-couple" id="fd-couple">' + (c.bride ? '<div><span>' + two[0] + '</span><b>' + esc(c.bride) + '</b></div>' : '') + (c.groom ? '<div><span>' + two[1] + '</span><b>' + esc(c.groom) + '</b></div>' : '') + '</div>' : '';
    const today = api.todayStr(), past = w.last < today;
    let h = '<div class="sb-modal-list"><div class="fd" id="fd-body">';
    h += '<div class="fd-top"><div class="fd-kind">' + occ[1] + ' ' + occ[0] + ' · ' + (past ? 'Past client' : 'Coming up') + '</div>' +
      '<div class="fd-when">' + esc(dayName(w.first) + (w.last !== w.first ? ' – ' + dayName(w.last) : '') + ' ' + String(w.last).slice(0, 4) + ' · ' + w.events.length + ' function' + (w.events.length > 1 ? 's' : '')) + '</div>' +
      (w.phone ? '<div class="fd-when">📞 <a href="tel:' + esc(w.phone) + '">' + esc(w.phone) + '</a></div>' : '') + '</div>';
    h += sec(w.occasion && !['wedding', 'engagement', 'anniversary'].includes(w.occasion) ? 'Names' : 'The couple', couple || '<div class="fd-none">The client did not write the couple\'s names.</div>');
    h += sec('Client login', l ? row('Signs in with', esc((l.emails || []).join(', ') || 'no Gmail yet')) + row('Form', esc(it && it.submitted_at ? 'sent ' + dShort(String(it.submitted_at).slice(0, 10)) : it && it.updated_at ? 'filled, never sent' : 'not filled')) +
      '<div class="sb-btn-row" style="margin-top:6px"><a class="sb-btn-sm secondary" href="' + esc(previewOf(l)) + '" target="_blank" rel="noopener">Open the client\'s page</a></div>' : '<div class="fd-none">No client login.</div>');
    // functions as they stand on the board, with the family's answers
    const fnsHtml = w.events.slice().sort((x, y) => String(x.date).localeCompare(String(y.date))).map(ev => {
      const team = teamFor(ev);
      return '<div class="fd-fn" data-fn="' + esc(ev.id) + '"><div class="fd-fnh"><b>' + esc(ev.name) + '</b><span>' + esc(dayName(ev.date) + ' · ' + (ev.slot || '') + (api.isShort && api.isShort(ev) ? ' · short' : '')) + '</span></div>' +
        row('Report', esc(t12(ev.callTime))) + row('Venue', esc(ev.location)) + (ev.mapLink ? row('Map', '<a href="' + esc(ev.mapLink) + '" target="_blank" rel="noopener">open</a>') : '') +
        row('Contact', esc([ev.contactName, ev.contactPhone].filter(Boolean).join(' '))) +
        (team.length ? row('Team', team.map(t => esc(t.name) + (t.role ? ' <i>(' + esc(t.role) + ')</i>' : '')).join(', ')) : '') +
        (ev.notes ? row('Board notes', esc(ev.notes).replace(/\n/g, '<br>')) : '') +
        (a[ev.id] ? '<div class="fd-famh">The client wrote</div>' + fam(a[ev.id]) : '') + '</div>';
    }).join('');
    h += sec('Functions', fnsHtml);
    h += sec('Functions the client added', (a.extra || []).map(x => '<div class="fd-fn"><div class="fd-fnh"><b>' + esc(x.name || 'Function') + '</b><span>' + esc(dayName(x.date) + ' · ' + (x.slot || '')) + '</span></div>' + fam(x) + '</div>').join(''));
    const ex = extrasHtml(w, a).replace(/<div class="sb-manage-row cl-couple"[\s\S]*?<\/div><\/div>/, '');
    h += sec('From the client', ex);
    if (!sup()) {
      const m = money(w.key);
      let mm = null; try { const c0 = await app.client(), r = await c0.rpc('client_money', { p_key: w.key }); if (!r.error && r.data && !r.data.error) mm = r.data; } catch (e) {}
      const total = mm ? Number(mm.total) : m ? Number(m.b.total) : 0, paid = mm ? Number(mm.paid) : m ? m.paid : 0;
      const pays = payments.filter(p => p.wedding_key === w.key);
      h += sec('Money', total ? row('Total', inr(total)) + row('Paid', inr(paid) + ' (' + Math.round(paid * 100 / total) + ' %)') + row('Balance', inr(Math.max(0, total - paid))) +
        (mm && mm.source === 'bills' ? '<div class="fd-none">From the bills in the Sales desk' + ((mm.parties || []).length ? ' (' + esc(mm.parties.map(p => p.name).join(', ')) + ')' : '') + '.</div>' : '') +
        (pays.length ? '<div class="fd-famh">Package payments</div>' + pays.map(p => row(dShort(p.paid_on), inr(p.amount) + (p.mode ? ' · ' + esc(p.mode) : '') + (p.note ? ' <i>' + esc(p.note) + '</i>' : ''))).join('') : '')
        : '<div class="fd-none">No package or bills linked.</div>');
      const ds = dels.filter(d => d.wedding_key === w.key), DS = { waiting: 'Not started', editing: 'Being edited', ready: 'Ready', delivered: 'Delivered' };
      h += sec('Photos & films', ds.map(d => row(d.title, esc(DS[d.status] || d.status) + (d.link ? ' · <a href="' + esc(d.link) + '" target="_blank" rel="noopener">link</a> · <button type="button" class="x fd-cp" data-cplink="' + esc(d.link) + '" style="font:inherit;color:inherit;text-decoration:underline;background:none;border:0;padding:0;cursor:pointer">copy link</button>' : '') + (d.expires_on ? ' <i>(till ' + esc(dShort(d.expires_on)) + ')</i>' : ''))).join(''));
      if (l) { const vs = await visitsOf(w.key);
        if (vs) h += sec('Page visits', vs.length ? '<div id="fd-visits">' + visitRows(vs) + '</div>' : '<div class="fd-none">The client has not opened the page yet.</div>'); }
      const rs = reqs.filter(r => r.wedding_key === w.key);
      h += sec('Requests from the client', rs.map(r => row(dShort(String(r.at).slice(0, 10)), esc(r.what) + (r.note ? ' · ' + esc(r.note) : '') + ' <i>(' + esc(r.status) + (r.reply ? ': ' + esc(r.reply) : '') + ')</i>')).join(''));
    }
    h += '</div></div>';
    const css = '<style>.fd{padding:0 8px 8px}.fd-top{padding:4px 0 10px}.fd-kind{font-weight:700;font-size:13px}.fd-when{font-size:13px;color:var(--muted,#6f5f63);margin-top:2px}' +
      '.fd-sec{border-top:1px solid var(--line,#eadfdc);padding:12px 0}.fd-sec h4{margin:0 0 8px;font-size:11.5px;letter-spacing:.07em;text-transform:uppercase;color:var(--muted,#6f5f63)}' +
      '.fd-couple{display:flex;gap:10px;flex-wrap:wrap}.fd-couple>div{flex:1 1 140px;background:#fbf1ee;border-radius:12px;padding:10px 12px}.fd-couple span{display:block;font-size:11.5px;color:var(--muted,#6f5f63)}.fd-couple b{font-size:16px}' +
      '.fd-l{display:flex;gap:10px;font-size:13px;line-height:1.45;padding:2px 0}.fd-l>span{flex:0 0 96px;color:var(--muted,#6f5f63)}.fd-l>b{font-weight:500;min-width:0;overflow-wrap:anywhere}.fd-l i{color:var(--muted,#6f5f63);font-style:normal}' +
      '.fd-fn{background:#fff;border:1px solid var(--line,#eadfdc);border-radius:12px;padding:10px 12px;margin-bottom:8px}.fd-fnh{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:4px}.fd-fnh span{font-size:12.5px;color:var(--muted,#6f5f63)}' +
      '.fd-famh{margin:8px 0 2px;font-size:11.5px;font-weight:700;color:#8a5a2b}.fd-none{font-size:13px;color:var(--muted,#6f5f63)}.fd-warn{color:#7a2d1e;font-size:12.5px;font-weight:700}.fd .sb-manage-row{border:0;padding:6px 0!important}</style>';
    const btn = (k, t) => '<button type="button" class="sb-btn-sm secondary" data-fd="' + k + '">' + t + '</button>';
    const modal = api.makeModal(api.modalHead(w.title, 'Everything about this client in one place') + css +
      '<div class="sb-btn-row" style="padding:0 8px 8px">' + btn('data', 'Data copied') + (sup() ? '' : btn('hist', 'History') + btn('book', 'Package & payments') + btn('after', 'After shoot')) + '</div>' + h +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="fd-back">← Clients</button></div>', true);
    const again = () => fullWin(w, back);
    modal.querySelector('#fd-back').addEventListener('click', () => (back || open)());
    modal.querySelectorAll('[data-cplink]').forEach(b => b.addEventListener('click', async () => { api.toast(await copyText(b.dataset.cplink) ? 'Link copied.' : 'Could not copy: open the link and copy it.'); }));
    modal.querySelectorAll('[data-fd]').forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.fd; if (k === 'data') dataWin(w, again); else if (k === 'hist') histWin(w, again); else if (k === 'book') booking(w); else if (k === 'after') afterWin(w);
    }));
    wireExtras(modal, w, a);
  }
  // the family's extras (people to call, couple, important people, reference photos): See answers and All details (5 Dec 2026)
  const fnNameOf = (w, id) => { const ev = w.events.find(e => e.id === id); return ev ? ev.name : 'all functions'; };
  function extrasHtml(w, a) {
    let h = '';
    const fnName = id => fnNameOf(w, id);
    const refs = (a.refs || []).filter(x => x.pid);
    if ((a.contacts || []).length) h += '<div class="sb-manage-row" style="display:block;padding:10px 8px"><b>People to call on the day</b>' + a.contacts.map(x => '<div style="font-size:12.5px;line-height:1.6">' + esc([x.name, x.rel ? '(' + x.rel + ')' : '', x.phone].filter(Boolean).join(' ')) + ' <span class="sb-manage-sub">· ' + esc(fnName(x.fn)) + '</span></div>').join('') + '</div>';
    if (a.couple && (a.couple.bride || a.couple.groom)) h += '<div class="sb-manage-row cl-couple" style="display:block;padding:10px 8px"><b>The couple</b><div style="font-size:13px;margin-top:2px">' + esc([a.couple.bride ? 'Bride: ' + a.couple.bride : '', a.couple.groom ? 'Groom: ' + a.couple.groom : ''].filter(Boolean).join(' · ')) + '</div></div>';
    if ((a.vip || []).length) h += '<div class="sb-manage-row" style="display:block;padding:10px 8px"><b>Important people to photograph</b><div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:6px">' + a.vip.map(x => '<div style="width:84px;text-align:center;font-size:11.5px;line-height:1.3">' + (x.photo || x.pid ? '<a href="#" class="ca-ph" data-ph="' + a.vip.indexOf(x) + '" style="display:block;cursor:zoom-in" title="See the photo">' + (x.pid && window.MutosPhotos ? window.MutosPhotos.img(x, 'width:72px;height:72px;object-fit:cover;border-radius:14px;display:block;margin:0 auto 4px', '') : '<img src="' + esc(x.photo) + '" alt="" style="width:72px;height:72px;object-fit:cover;border-radius:14px;display:block;margin:0 auto 4px">') + '</a>' : '<div style="width:72px;height:72px;border-radius:14px;background:#f4d9d0;margin:0 auto 4px"></div>') + '<b>' + esc(x.name || '') + '</b><br><span class="sb-manage-sub">' + esc(x.rel || '') + '</span></div>').join('') + '</div><div class="sb-manage-sub" style="margin-top:6px">The crew on these shoots see them on their page.</div></div>';
    if (refs.length && window.MutosPhotos) h += '<div class="sb-manage-row cl-refs" style="display:block;padding:10px 8px"><b>Reference photos from the client (' + refs.length + ')</b><div style="display:flex;flex-wrap:wrap;gap:10px;margin-top:6px">' + refs.map((x, i) => '<a href="#" class="ca-rf" data-rf="' + i + '" style="width:84px;text-align:center;font-size:11.5px;line-height:1.3;color:inherit;text-decoration:none;cursor:zoom-in">' + window.MutosPhotos.img(x, 'width:72px;height:72px;object-fit:cover;border-radius:14px;display:block;margin:0 auto 4px', '') + esc(x.note || '') + '<br><span class="sb-manage-sub">' + esc(x.fn ? fnName(x.fn) : 'all functions') + '</span></a>').join('') + '</div><div class="sb-manage-sub" style="margin-top:6px">Full quality in Google Drive → Muto\'s app photos → Families. The crew of each function see them.</div></div>';
    return h;
  }
  function wireExtras(modal, w, a) {
    const fnName = id => fnNameOf(w, id), refs = (a.refs || []).filter(x => x.pid);
    if (window.MutosPhotos) {   // photos: Drive (pid) or an older small copy in the form; the viewer is the same everywhere
      const P = window.MutosPhotos, cP = app.client(), vp = (a.vip || []).filter(x => x.pid || x.photo);
      cP.then(c => P.fill(modal, c));
      modal.querySelectorAll('.ca-rf').forEach(el => el.addEventListener('click', async e => { e.preventDefault(); P.view(await cP, refs.map(x => ({ pid: x.pid, title: x.note || 'Reference photo', sub: x.fn ? fnName(x.fn) : 'All functions' })), +el.dataset.rf); }));
      modal.querySelectorAll('.ca-ph').forEach(el => el.addEventListener('click', async e => { e.preventDefault(); const x = a.vip[+el.dataset.ph]; P.view(await cP, vp.map(y => ({ pid: y.pid, photo: y.photo, title: y.name, sub: y.rel })), vp.indexOf(x)); }));
    }
    if (!window.MutosPhotos) modal.querySelectorAll('.ca-ph').forEach(el => el.addEventListener('click', e => { e.preventDefault(); const x = a.vip[+el.dataset.ph];
      const ov = document.createElement('div'); ov.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(20,12,15,.94);display:flex;flex-direction:column;align-items:center;justify-content:center;color:#fff;cursor:zoom-out';
      ov.innerHTML = '<img src="' + esc(x.photo) + '" alt="" style="max-width:92vw;max-height:75vh;border-radius:16px;object-fit:contain"><div style="margin-top:12px;font-weight:700">' + esc(x.name || '') + '</div><div style="opacity:.75;font-size:13px">' + esc(x.rel || '') + ' · tap to close</div>';
      ov.addEventListener('click', () => ov.remove()); document.body.appendChild(ov); }));
  }
  function answers(w) {
    const s = stateOf(w), a = (s.it && s.it.data) || {}, extra = a.extra || [];
    const line = (k, v) => v ? '<div><span class="sb-manage-sub">' + esc(k) + ':</span> ' + esc(v) + '</div>' : '';
    const block = x => line('Starts', x.time) + line('Venue', x.venue) + line('Address', x.address) + (x.map ? '<div><span class="sb-manage-sub">Map:</span> <a href="' + esc(x.map) + '" target="_blank" rel="noopener">open</a></div>' : '') +
      line('Contact', [x.contact, x.phone].filter(Boolean).join(' ')) + line('Guests', x.guests) + line('Notes', x.notes) + (x.changed ? '<div style="color:var(--danger-ink,#7a2d1e)"><b>Date or time changed</b> (see notes)</div>' : '');
    let html = '<div class="sb-modal-list">';
    w.events.forEach(ev => {
      const x = a[ev.id];
      html += '<div class="sb-manage-row" style="display:block;padding:10px 8px"><b>' + esc(ev.name) + '</b> <span class="sb-manage-sub">' + esc(dayName(ev.date) + ' · ' + ev.slot) + '</span>' +
        '<div class="sb-manage-sub" style="margin:4px 0">Board now: ' + esc(ev.location || 'no venue') + (ev.mapLink ? ' · map ✓' : '') + '</div>' +
        (() => { const g = applied.find(z => z.wedding_key === w.key && z.event_id === ev.id); return g ? '<div style="font-size:12.5px;color:#1f4d43;margin:2px 0 4px">✓ Put on the board by itself when the client sent it · ' + esc(new Date(g.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + (g.before && g.before.location && g.before.location !== (g.after || {}).location ? ' · was: ' + esc(g.before.location) : '') + '</div>' : ''; })() +
        (x ? '<div style="font-size:12.5px;line-height:1.5">' + block(x) + '</div><div class="sb-btn-row" style="margin-top:6px"><button type="button" class="sb-btn-sm" data-apply="' + esc(ev.id) + '">Apply to board</button></div>' : '<div class="sb-manage-sub">Not filled yet.</div>') + '</div>';
    });
    extra.forEach((x, i) => {
      html += '<div class="sb-manage-row" style="display:block;padding:10px 8px;border-left:3px solid var(--gold)"><b>New: ' + esc(x.name || 'Function') + '</b> <span class="sb-manage-sub">' + esc(dayName(x.date) + ' · ' + (x.slot || '')) + '</span><div style="font-size:12.5px;line-height:1.5">' + block(x) + '</div>' +
        (x.date ? '<div class="sb-btn-row" style="margin-top:6px"><button type="button" class="sb-btn-sm" data-add="' + i + '">Add to board as a shoot</button></div>' : '') + '</div>';
    });
    const fnName = id => { const ev = w.events.find(e => e.id === id); return ev ? ev.name : 'all functions'; };
    const refs = (a.refs || []).filter(x => x.pid);
    html += extrasHtml(w, a);
    html += '</div>';
    const by = s.it.updated_by && !((s.l && s.l.emails) || []).includes(s.it.updated_by) ? ' · last changed by ' + s.it.updated_by + ' (studio)' : '';
    const modal = api.makeModal(api.modalHead(w.title, (s.it.submitted_at ? 'Sent ' + new Date(s.it.submitted_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + (s.fresh ? ' · new since you last checked' : '') : 'Still filling (not sent yet).') + by) + html +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="ca-back">← Clients</button><button type="button" id="ca-ok">Mark as checked</button></div>', true);
    modal.querySelector('#ca-back').addEventListener('click', open);
    wireExtras(modal, w, a);
    modal.querySelector('#ca-ok').addEventListener('click', async () => {
      const c = await app.client(); const { error } = await c.from('client_itinerary').update({ reviewed_at: new Date().toISOString() }).eq('wedding_key', w.key);
      if (error) api.toast('Could not save: ' + error.message); else { api.toast('Marked as checked.'); await load(); document.dispatchEvent(new Event('mutos:updates')); open(); }
    });
    modal.querySelectorAll('[data-apply]').forEach(b => b.addEventListener('click', () => {
      const ev = api.state().events.find(e => e.id === b.dataset.apply), x = a[b.dataset.apply]; if (!ev || !x) return;
      const venue = [x.venue, x.address].filter(Boolean).join(', ');
      if (venue) ev.location = venue.slice(0, 200);
      if (x.map) ev.mapLink = x.map;
      // report time = the family's start time − 30 minutes (23 Nov 2026, Ravi; same rule as 036 client_report)
      if (/^([01]?\d|2[0-3]):[0-5]\d/.test(x.time || '')) { const [h, m] = x.time.split(':').map(Number), t = Math.max(0, h * 60 + m - 30); ev.callTime = String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
      // the family's note may have several lines: one "From client:" line on the board (020), never piled up
      const famLines = String(x.notes || '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean);
      const note = 'From client: ' + [x.time ? 'starts ' + x.time : '', x.contact || x.phone ? 'contact ' + [x.contact, x.phone].filter(Boolean).join(' ') : '', x.guests ? x.guests + ' guests' : '', famLines.join(' · ')].filter(Boolean).join(' · ');
      if (note.length > 13) { // replaces the previous family line; same rule as client_tidy (021): no repeats, no old copies of the client's note
        const words = t => [...new Set(String(t).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean))], famW = new Set(words(note)), seen = new Set();
        const own = String(ev.notes || '').split('\n').filter(l => {
          if (!l.trim() || l.startsWith('From client:')) return false;
          const k = l.trim().replace(/\s+/g, ' ').toLowerCase(); if (seen.has(k)) return false; seen.add(k);
          const w = words(l); return !(w.length >= 4 && w.every(x => famW.has(x)));
        });
        ev.notes = own.concat(note).join('\n');
      }
      api.save(); if (window.MUTOS_APP) window.MUTOS_APP.changed();
      b.textContent = '✓ Applied'; b.disabled = true; api.toast(ev.name + ': venue, map and notes updated on the board.');
    }));
    modal.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
      const x = extra[Number(b.dataset.add)], first = w.events[0];
      const ev = api.cleanEvent({ name: (w.title + ' ' + (x.name || 'Function')).trim(), wedding: first.wedding || (first.contactPhone ? '' : w.title), /* same client grouping as the other functions */ date: x.date, slot: x.slot || 'Evening', location: [x.venue, x.address].filter(Boolean).join(', '), mapLink: x.map || '',
        contactName: first.contactName || '', contactPhone: first.contactPhone || '', tier: first.tier, coverage: first.coverage, notes: 'Added from the client\'s itinerary' + (x.notes ? ': ' + x.notes : '') });
      api.state().events.push(ev); api.save(); if (window.MUTOS_APP) window.MUTOS_APP.changed();
      b.textContent = '✓ Added to the board'; b.disabled = true; api.toast(ev.name + ' added to the board on ' + dayName(ev.date) + '. Assign the crew there.');
    }));
  }

  // ---------- one client's page (18 Dec 2026, Ravi: "There must be a dashboard for specific client when opened and remains there
  // until I finally cut it. Back option at every stage, refresh option at every stage, final back takes to main page of that client
  // where all buttons are present to click") ----------
  // Tapping a client in the list opens this page. Every window opened from it (All details, After shoot, Gmails…) gets a bar with
  // ‹ (back to this page), ↻ (reload) and where you are; closing such a window any way (✕, Esc, outside, its own Back / Save) comes
  // back here. Only ✕ on this page closes the client; ‹ here goes to the Clients list. On a computer each client is a tab of its
  // own (board.html?only=client&k=…, at most 5 client tabs); on a phone it is a full page, and comes back after a reload.
  let cp = null, cpT = null;
  const CP_KEY = 'mutos-client-open', CP_MAX_TABS = 5;
  const Q = new URLSearchParams(location.search), IN_TAB = Q.get('only') === 'client';
  const topTabs = () => { try { const T = window.top.MUTOS_TABS; return T && T.wide && T.wide() ? T : null; } catch (e) { return null; } };
  const occOf = w => OCC[w.occasion] || OCC.wedding;
  const clientUrl = w => '/board.html?only=client&k=' + encodeURIComponent(w.key) + '&t=' + encodeURIComponent(w.title) + '&i=' + encodeURIComponent(occOf(w)[1]);
  const remember = k => { if (IN_TAB) return; try { if (k) sessionStorage.setItem(CP_KEY, k); else sessionStorage.removeItem(CP_KEY); } catch (e) {} };
  function openClient(key) {
    const w = weddings(true).find(x => x.key === key); if (!w) { api.toast('This client is not on the board any more.'); return; }
    const T = topTabs();
    let inline = false; try { inline = !!window.top.__mutosClientsInline; } catch (e) {}   // (tests that drive the client's page inline)
    if (T && !IN_TAB && !inline) { T.open(clientUrl(w), { maxClients: CP_MAX_TABS }); return; }
    clientPage(key);
  }
  function cpClose() {
    if (IN_TAB) { const T = topTabs(); if (T && T.closeWin) { T.closeWin(window); return; } }
    cp = null; remember(null); api.closeModal(); api.renderBoard();
  }
  function cpList() {
    if (IN_TAB) { const T = topTabs(); if (T) { T.open('/board.html?only=clients'); return; } }
    cp = null; remember(null); openList();
  }
  async function cpReload(again) {
    try { await load(); } catch (e) { api.toast('Could not reload: ' + (e.message || e)); return; }
    sync(); api.toast('Up to date.'); again();
  }
  const CP_CSS = '.cp-ov .sb-modal-x{display:none!important}.cp-ov>.mutos-pagebar{display:none!important}' +
    '.cp-bar{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line,rgba(42,30,34,.1));background:var(--bg,#fbf6f2);position:sticky;top:0;z-index:4;border-radius:inherit;border-bottom-left-radius:0;border-bottom-right-radius:0;flex:0 0 auto}' +
    '.cp-ic{width:36px;height:36px;border-radius:18px;border:0;background:#fff;box-shadow:0 1px 4px rgba(42,30,34,.14);display:inline-flex;align-items:center;justify-content:center;font-size:18px;line-height:1;color:#2a1e22;cursor:pointer;flex:0 0 auto;padding:0}.cp-ic:hover{background:#fbf1ee}.cp-ic.spin{animation:cpSpin .8s linear infinite}@keyframes cpSpin{to{transform:rotate(360deg)}}' +
    '.cp-crumbs{flex:1;min-width:0;font-size:13px;color:var(--muted,#6f5f63);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.cp-crumbs a{color:var(--rose,#9e4f62);font-weight:600;cursor:pointer;text-decoration:none}.cp-crumbs b{color:#2a1e22}' +
    '.cp-body{padding:12px 14px 18px;overflow-y:auto;flex:1;min-height:0}' +
    '.cp-hero{background:#fff;border-radius:14px;box-shadow:0 2px 10px rgba(90,50,60,.07);padding:14px 16px;display:flex;gap:14px;align-items:center}' +
    '.cp-av{width:52px;height:52px;border-radius:26px;background:#f4d9d0;display:flex;align-items:center;justify-content:center;font-size:24px;flex:0 0 auto}' +
    '.cp-vis{margin-top:6px;font-size:12.5px}.cp-vbtn{font:inherit;font-size:12.5px;background:none;border:0;padding:0;color:var(--ink,#3b2a2e);cursor:pointer;font-weight:600}.cp-vnone{color:var(--muted,#6f5f63)}' +
    '.cp-vlist{margin-top:6px;max-height:240px;overflow:auto;border-top:1px solid var(--line,#eadfdc)}.cp-vrow{display:flex;gap:10px;align-items:baseline;padding:5px 0;border-bottom:1px solid var(--line,#eadfdc);font-size:12.5px}.cp-vrow span{flex:0 0 120px;color:var(--muted,#6f5f63)}.cp-vrow b{font-weight:500;min-width:0;overflow-wrap:anywhere;flex:1}.cp-vrow i{font-style:normal;color:var(--muted,#6f5f63);white-space:nowrap}' +
    '.cp-hero h2{margin:0;font-size:19px;font-weight:800;line-height:1.25}.cp-meta{font-size:12.5px;color:var(--muted,#6f5f63);margin-top:2px}.cp-meta a{color:inherit}' +
    '.cp-pills{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}.cp-pills .pill{font-size:11px}' +
    '.cp-stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:12px 0 0}.cp-st{background:#fff;border-radius:12px;padding:10px 12px;box-shadow:0 2px 10px rgba(90,50,60,.07);min-width:0}.cp-st small{display:block;font-size:11px;color:var(--muted,#6f5f63)}.cp-st b{font-size:15px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.cp-sec{font-size:11.5px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--muted,#6f5f63);margin:16px 2px 8px}' +
    '.cp-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}' +
    '.cp-tile{position:relative;background:#fff;border:0;border-radius:12px;box-shadow:0 2px 10px rgba(90,50,60,.07);padding:12px;display:flex;flex-direction:column;align-items:flex-start;gap:6px;min-height:80px;text-align:left;font:inherit;color:#2a1e22;cursor:pointer;text-decoration:none}.cp-tile:hover{box-shadow:0 3px 14px rgba(90,50,60,.14)}' +
    '.cp-tile .g{width:30px;height:30px;border-radius:9px;display:flex;align-items:center;justify-content:center;font-size:15px}.cp-tile b{font-size:13px}.cp-tile small{font-size:11px;color:var(--muted,#6f5f63);line-height:1.3}' +
    '.cp-tile .dot{position:absolute;top:8px;right:8px;background:#c9973f;color:#2a1e22;font-size:10px;font-weight:700;border-radius:8px;padding:1px 6px}' +
    '.cp-g1{background:#f4d9d0}.cp-g2{background:#f2dfa7}.cp-g3{background:#e6d8ec}.cp-g4{background:#dcebe6}.cp-g5{background:#efe4d6}' +
    '.cp-fns{background:#fff;border-radius:12px;box-shadow:0 2px 10px rgba(90,50,60,.07)}.cp-fn{display:flex;justify-content:space-between;gap:10px;padding:10px 14px;border-top:1px solid var(--line,rgba(42,30,34,.08));font-size:13px}.cp-fn:first-child{border:0}.cp-fn span{color:var(--muted,#6f5f63);font-size:12px;text-align:right}.cp-fn.past{opacity:.6}' +
    '.cp-stray{margin-top:10px;background:#f2dfa7;color:#5c4410;border-radius:10px;padding:8px 10px;font-size:12.5px;line-height:1.4}' +
    '@media (max-width:700px){.cp-stats{grid-template-columns:repeat(2,1fr)}.cp-grid{grid-template-columns:repeat(3,1fr)}.cp-tile{align-items:center;text-align:center;min-height:74px;padding:10px 6px}.cp-tile small{display:none}.cp-hero{padding:12px}.cp-hero h2{font-size:17px}.cp-body{padding:10px 10px 18px}}';
  const cpCss = () => { if (!document.getElementById('cp-css')) { const st = document.createElement('style'); st.id = 'cp-css'; st.textContent = CP_CSS; document.head.appendChild(st); } };
  // keep the ‹ / ↻ bar on windows opened from a client's page
  function cpBar(modal, crumbs, ids) {
    const bar = document.createElement('div'); bar.className = 'cp-bar';
    bar.innerHTML = '<button type="button" class="cp-ic" id="' + ids[0] + '" aria-label="Back" title="Back">‹</button><button type="button" class="cp-ic" id="' + ids[1] + '" aria-label="Reload" title="Reload">↻</button><div class="cp-crumbs">' + crumbs + '</div>' + (ids[2] ? '<button type="button" class="cp-ic" id="' + ids[2] + '" aria-label="Close this client" title="Close this client">✕</button>' : '');
    modal.insertBefore(bar, modal.firstChild);
    return bar;
  }
  function cpWire(bar, w) {
    bar.querySelectorAll('[data-cpgo]').forEach(a => a.addEventListener('click', () => a.dataset.cpgo === 'list' ? cpList() : clientPage(w.key)));
  }
  function cpDecorate() {
    const ov = document.getElementById('sb-active-modal'); if (!cp || !ov || ov.classList.contains('cp-ov')) return;
    const modal = ov.querySelector('.sb-modal'); if (!modal) return;
    const w = weddings(true).find(x => x.key === cp.key); if (!w) return;
    cpCss(); ov.classList.add('cp-ov');
    // outside the window: back to the client's page (never closes the client)
    ov.addEventListener('click', e => { if (e.target === ov) { e.stopImmediatePropagation(); if (!ov.classList.contains('cp-page')) clientPage(cp.key); } }, true);
    if (ov.classList.contains('cp-page')) return;
    const t0 = ((modal.querySelector('.sb-modal-title') || {}).textContent || 'Window').trim();
    const t = t0.replace(new RegExp('\\s*·\\s*' + w.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), '').replace(new RegExp('^' + w.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), 'Details');
    const again = cp.again || (() => clientPage(cp.key));
    const bar = cpBar(modal, '<a data-cpgo="list">Clients</a> › <a data-cpgo="page">' + esc(w.title) + '</a> › <b>' + esc(t) + '</b>', ['cp-sub-back', 'cp-sub-reload']);
    cpWire(bar, w);
    bar.querySelector('#cp-sub-back').addEventListener('click', () => clientPage(cp.key));
    bar.querySelector('#cp-sub-reload').addEventListener('click', e => { e.currentTarget.classList.add('spin'); cpReload(again); });
  }
  // windows opened from a client's page remember how to open again (for ↻)
  const track = fn => function () { const a = arguments; if (cp) cp.again = () => fn.apply(null, a); return fn.apply(this, a); };
  afterWin = track(afterWin); booking = track(booking); gmails = track(gmails); fullWin = track(fullWin); dataWin = track(dataWin); histWin = track(histWin); answers = track(answers); renameWin = track(renameWin);

  // when the client opened their page (081_client_visits.sql, 27 Dec 2026, Ravi: "Can i see login history of clients?")
  async function visitsOf(key) {
    try { const c0 = await app.client(), r = await c0.from('client_visits').select('email,device,at').eq('wedding_key', key).order('at', { ascending: false }).limit(200);
      return r.error ? null : r.data || []; } catch (e) { return null; }
  }
  const agoText = t => { const m = Math.round((Date.now() - Date.parse(t)) / 60000); return m < 2 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : m < 2880 ? 'yesterday' : Math.round(m / 1440) + ' days ago'; };
  const visitWhen = t => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  const visitRows = vs => vs.map(v => '<div class="cp-vrow"><span>' + esc(visitWhen(v.at)) + '</span><b>' + esc(v.email) + '</b>' + (v.device ? '<i>' + esc(v.device) + '</i>' : '') + '</div>').join('');
  async function visitsInto(el, key, mails) {
    if (!el) return;
    const vs = await visitsOf(key); if (!el.isConnected) return;
    if (vs === null) { el.textContent = ''; return; }   // before 081
    if (!vs.length) { el.innerHTML = '<span class="cp-vnone">' + (mails.length ? 'Not opened yet' : '') + '</span>'; return; }
    const who = [...new Set(vs.map(v => v.email))];
    el.innerHTML = '<button type="button" class="cp-vbtn" id="cp-vbtn" aria-expanded="false">👁 Opened ' + esc(agoText(vs[0].at)) + ' · ' + vs.length + (vs.length >= 200 ? '+' : '') + ' visit' + (vs.length > 1 ? 's' : '') + (who.length > 1 ? ' · ' + who.length + ' Gmails' : '') + ' ▾</button>' +
      '<div class="cp-vlist" id="cp-vlist" hidden>' + visitRows(vs.slice(0, 50)) + (vs.length > 50 ? '<div class="cp-vnone">Latest 50 shown · all in All details</div>' : '') + '</div>';
    el.querySelector('#cp-vbtn').addEventListener('click', e => { const ls = el.querySelector('#cp-vlist'); ls.hidden = !ls.hidden; e.currentTarget.setAttribute('aria-expanded', String(!ls.hidden)); });
  }
  async function clientPage(key, opts) {
    if (!api) return;
    opts = opts || {};
    cp = { key, again: null }; remember(key);
    if (opts.reload || !links.length) { try { await load(); } catch (e) { const why = app.whyRefused ? await app.whyRefused(e) : null; api.toast(why || 'Could not load the client: ' + (e.message || e)); } }
    if (!cp || cp.key !== key) return;   // closed or moved on while loading
    const w = weddings(true).find(x => x.key === key);
    cpCss();
    if (!w) {
      const m0 = api.makeModal('<div class="cp-body"><p class="sb-modal-empty">This client is not on the board any more (renamed, joined or its shoots were deleted).</p></div>', true);
      m0.parentElement.classList.add('cp-ov', 'cp-page');
      const b0 = cpBar(m0, '<a data-cpgo="list">Clients</a>', ['cp-back', 'cp-reload', 'cp-close']);
      b0.querySelector('#cp-back').addEventListener('click', cpList); b0.querySelector('#cp-reload').addEventListener('click', () => clientPage(key, { reload: true })); b0.querySelector('#cp-close').addEventListener('click', cpClose);
      b0.querySelectorAll('[data-cpgo]').forEach(a => a.addEventListener('click', cpList));
      return;
    }
    if (IN_TAB) {
      try { const u = new URL(location.href); u.searchParams.set('k', w.key); u.searchParams.set('t', w.title); u.searchParams.set('i', occOf(w)[1]); history.replaceState(history.state, '', u.pathname + u.search); } catch (e) {}
      try { const T = topTabs(); if (T && T.retitle) T.retitle(window, occOf(w)[1] + ' ' + w.title); } catch (e) {}
      document.title = w.title + ' · Muto\'s';
    }
    const today = api.todayStr(), s = stateOf(w), l = s.l, it = s.it, a = (it && it.data) || {}, occ = occOf(w), studio = !sup();
    const cpl = a.couple || {}, two = w.occasion === 'anniversary' ? ['wife', 'husband'] : ['bride', 'groom'];
    const couple = [cpl.bride, cpl.groom].filter(Boolean).join(' & ');
    const next = w.events.find(e => e.date >= today), daysTo = next ? Math.round((Date.parse(next.date) - Date.parse(today)) / 86400000) : null;
    const pend = claims.filter(x => x.wedding_key === key && x.status === 'pending').length, newReq = reqs.filter(x => x.wedding_key === key && x.status === 'new').length;
    const mine = dels.filter(d => d.wedding_key === key), ready = mine.filter(d => d.status === 'ready' || d.status === 'delivered').length;
    const mails = l ? (l.emails || []) : [];
    const pill = (cls, t) => '<span class="pill ' + cls + '">' + esc(t) + '</span>';
    const pills = (mails.length ? pill('ok', 'Gmail added (' + mails.length + ')') : pill('no', 'No client Gmail')) +
      (l ? pill(s.cls === 'ok' ? 'ok' : s.cls === 'wait' ? 'wait' : 'mute', s.label) : '') +
      (studio ? '<span id="cp-mpill">' + moneyPill(key) + '</span>' : '') + (studio && pend ? pill('wait', '₹ ' + pend + ' to check') : '') + (studio && newReq ? pill('wait', newReq + ' request' + (newReq > 1 ? 's' : '')) : '') +
      (next ? pill('mute', (() => { const n = next.name.replace(new RegExp('^' + w.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), ''); return (n ? 'Next: ' + n : 'Next function') + (daysTo === 0 ? ' today' : daysTo === 1 ? ' tomorrow' : ' in ' + daysTo + ' days'); })()) : pill('mute', 'All functions over'));
    const sx = strays(w);
    const m = money(key);
    const stats = studio ? '<div class="cp-stats" id="cp-stats">' +
      '<div class="cp-st"><small>Total</small><b id="cp-total">' + (m ? inr(m.b.total) : '…') + '</b></div>' +
      '<div class="cp-st"><small>Paid</small><b id="cp-paid">' + (m ? inr(m.paid) : '…') + '</b></div>' +
      '<div class="cp-st"><small>Photos &amp; films</small><b>' + (mine.length ? ready + ' of ' + mine.length + ' ready' : 'None listed') + '</b></div>' +
      '<div class="cp-st"><small>Functions</small><b>' + w.events.filter(e => e.date < today).length + ' done · ' + w.events.filter(e => e.date >= today).length + ' coming</b></div></div>' : '';
    const tile = (attr, g, ic, title, sub, dot, href) => (href ? '<a class="cp-tile" ' + attr + ' href="' + esc(href) + '" target="_blank" rel="noopener">' : '<button type="button" class="cp-tile" ' + attr + '>') +
      (dot ? '<span class="dot">' + esc(dot) + '</span>' : '') + '<span class="g cp-g' + g + '" aria-hidden="true">' + ic + '</span><b>' + esc(title) + '</b><small>' + esc(sub) + '</small>' + (href ? '</a>' : '</button>');
    const k = esc(key), hasBook = bookings.some(b => b.wedding_key === key);
    const tiles = [
      studio ? tile('data-full="' + k + '"', 1, '📋', 'All details', 'Everything in one place') : '',
      studio ? tile('data-after="' + k + '"', 2, '🎞', 'After shoot', mine.length ? ready + ' of ' + mine.length + ' ready' : 'Deliveries, links, payments', pend ? '₹' : newReq ? String(newReq) : '') : '',
      studio ? tile('data-book="' + k + '"', 4, '₹', hasBook ? 'Package & payments' : 'Add package', hasBook ? 'Plan and instalments' : 'Price and what is delivered') : '',
      l ? tile('data-mails="' + k + '"', 3, '✉', 'Gmails (' + mails.length + ')', mails.length ? 'Who can sign in' : 'Nobody can sign in yet') : tile('data-make="' + k + '"', 3, '✉', 'Add client Gmail', 'So the client can sign in'),
      l ? tile('data-open="' + k + '"', 1, '👁', 'Client\'s page', 'Open & edit as them', '', previewOf(l)) : '',
      it && it.updated_at ? tile('data-see="' + k + '"', 2, '💬', 'See answers', it.submitted_at ? 'Sent ' + dayName(String(it.submitted_at).slice(0, 10)) : 'Filling, not sent yet', s.fresh ? 'new' : '') : '',
      tile('data-data="' + k + '"', 5, '💽', 'Data copied', 'Drives and folders'),
      studio ? tile('data-hist="' + k + '"', 5, '🕑', 'History', 'Cards, forms, payments') : '',
      mails.length ? tile('data-wa="' + k + '"', 4, '✆', 'WhatsApp', 'Sign-in message', '', '#') : '',
      studio ? tile('data-ren="' + k + '"', 5, '✎', 'Rename', 'Change the client\'s name') : '',
      studio ? tile('data-quote="' + k + '"', 3, '📄', 'New quotation', 'In the Sales desk', '', '/sales.html?new=quotation&client=' + encodeURIComponent(key)) : ''
    ].join('');
    const fnName = ev => ev.name.replace(new RegExp('^' + w.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*', 'i'), '') || ev.name;
    const fns = w.events.map(ev => { const x = a[ev.id] || {}, ok = x.time && x.venue;
      return '<div class="cp-fn' + (ev.date < today ? ' past' : '') + '" data-ev="' + esc(ev.id) + '"><div><b>' + esc(fnName(ev)) + '</b> · ' + esc(dayName(ev.date) + (ev.slot ? ' · ' + ev.slot : '')) + '</div><span>' + esc(ev.location ? ev.location.slice(0, 60) : ok ? 'Client gave the venue' : 'No venue yet') + '</span></div>'; }).join('');
    const html = '<div class="cp-body" id="cp-body"><div class="cp-hero"><div class="cp-av" aria-hidden="true">' + occ[1] + '</div><div style="min-width:0;flex:1"><h2 id="cp-title">' + esc(w.title) + '</h2>' +
      '<div class="cp-meta">' + esc(occ[0]) + (couple ? ' · ' + esc(couple) : '') + (w.phone ? ' · <a href="tel:' + esc(w.phone) + '">' + esc(w.phone) + '</a>' : '') + ' · ' + esc(dayName(w.first) + (w.last !== w.first ? ' – ' + dayName(w.last) : '') + ' · ' + w.events.length + ' function' + (w.events.length > 1 ? 's' : '')) + '</div>' +
      '<div class="cp-pills">' + pills + '</div>' + (studio && l ? '<div class="cp-vis" id="cp-vis"></div>' : '') + '</div></div>' +
      (sx.length ? '<div class="cp-stray">Same phone, but not under this client (the client will not see them): <b>' + esc(sx.map(e => e.name + ' (' + dayName(e.date) + ')').join(', ')) + '</b>' + (w.key.startsWith('w:') && studio ? ' <button type="button" class="sb-btn-sm" id="cp-join">Join them</button>' : '') + '</div>' : '') +
      stats + '<div class="cp-sec">Open</div><div class="cp-grid" id="cp-tiles">' + tiles + '</div>' +
      '<div class="cp-sec">Functions</div><div class="cp-fns">' + fns + '</div></div>';
    const modal = api.makeModal(html, true);
    const ov = modal.parentElement; ov.classList.add('cp-page'); modal.classList.add('cp-modal');
    const bar = cpBar(modal, '<a data-cpgo="list">Clients</a> › <b>' + esc(w.title) + '</b>', ['cp-back', 'cp-reload', 'cp-close']);
    cpDecorate();
    cpWire(bar, w);
    bar.querySelector('#cp-back').addEventListener('click', cpList);
    bar.querySelector('#cp-reload').addEventListener('click', e => { e.currentTarget.classList.add('spin'); cpReload(() => clientPage(key)); });
    bar.querySelector('#cp-close').addEventListener('click', cpClose);
    const on = (q, f) => { const el = modal.querySelector(q); if (el) el.addEventListener('click', f); };
    on('[data-full]', () => fullWin(w, () => clientPage(key)));
    on('[data-after]', () => afterWin(w));
    on('[data-book]', () => booking(w));
    on('[data-mails]', () => gmails(w)); on('[data-make]', () => gmails(w));
    on('[data-see]', () => answers(w));
    on('[data-data]', () => dataWin(w, () => clientPage(key)));
    on('[data-hist]', () => histWin(w, () => clientPage(key)));
    on('[data-ren]', () => renameWin(key));
    { const wa = modal.querySelector('[data-wa]'); if (wa) { const msg = 'Namaste! This is Muto\'s. For ' + w.title + ', please fill in the details of each function (start time, venue, address and a contact person at the venue) so our team reaches on time.\n\nOpen ' + linkOf() + ' and sign in with ' + mails.join(' or ') + '\n\nIt takes about 5 minutes and you can change it any time. Thank you!';
      wa.href = 'https://wa.me/' + (digits(w.phone) || '') + '?text=' + encodeURIComponent(msg); } }
    { const q = modal.querySelector('[data-quote]'); if (q) q.addEventListener('click', e => { const u = q.getAttribute('href'); const T = topTabs(); if (T) { e.preventDefault(); T.open(u); } else if (window.MUTOS_GO) { e.preventDefault(); window.MUTOS_GO(u); } }); if (q) q.removeAttribute('target'); }
    on('#cp-join', () => {
      const name = w.events[0].wedding; if (!name || !sx.length) return;
      if (!confirm('Put ' + sx.map(e => e.name).join(', ') + ' into "' + name + '"? The client will then see ' + (sx.length > 1 ? 'them' : 'it') + ' on their page too.')) return;
      sx.forEach(e => { e.wedding = name; }); api.save(); if (window.MUTOS_APP && window.MUTOS_APP.changed) window.MUTOS_APP.changed(); api.renderBoard();
      api.toast(sx.length + ' function' + (sx.length > 1 ? 's' : '') + ' joined to ' + name + '.'); clientPage(key);
    });
    if (studio && l) visitsInto(modal.querySelector('#cp-vis'), key, mails);
    // the money boxes also count the client's bills in the Sales desk (client_money, 043)
    if (studio) {
      try { const c0 = await app.client(), r = await c0.rpc('client_money', { p_key: key });
        if (!r.error && r.data && !r.data.error && modal.isConnected) { const tot = Number(r.data.total) || 0, pd = Number(r.data.paid) || 0;
          modal.querySelector('#cp-total').textContent = tot ? inr(tot) : 'No package or bills'; modal.querySelector('#cp-paid').textContent = tot ? inr(pd) + ' · ' + Math.round(pd * 100 / tot) + '%' : inr(pd);
          // the pill follows the same money as the boxes (26 Dec 2026, Ravi: "Paid in full" from an old package while the bills say 9 %)
          const mp = modal.querySelector('#cp-mpill'), od = m ? m.overdue : 0;
          if (mp) mp.innerHTML = !tot ? '' : od > 0 ? '<span class="pill no">' + inr(od) + ' overdue</span>' : pd >= tot ? '<span class="pill ok">Paid in full</span>' : '<span class="pill mute">' + inr(tot - pd) + ' to come</span>';
          return; } } catch (e) {}
      if (modal.isConnected) { if (!m) { modal.querySelector('#cp-total').textContent = 'No package'; modal.querySelector('#cp-paid').textContent = '—'; } else modal.querySelector('#cp-paid').textContent = inr(m.paid) + (Number(m.b.total) ? ' · ' + Math.round(m.paid * 100 / Number(m.b.total)) + '%' : ''); }
    }
  }
  // a window opened from a client's page closing without another one: the client's page comes back
  const cpWatch = () => new MutationObserver(() => {
    if (!cp) return;
    cpDecorate();
    clearTimeout(cpT); cpT = setTimeout(() => { if (cp && !document.getElementById('sb-active-modal')) clientPage(cp.key); }, 120);
  }).observe(document.body, { childList: true });
  if (document.body) cpWatch(); else document.addEventListener('DOMContentLoaded', cpWatch);
  // Esc: back to the client's page from a window; on the page itself it does nothing (✕ closes the client)
  window.addEventListener('keydown', e => {
    if (!cp || e.key !== 'Escape' || document.getElementById('mutos-ctx')) return;
    const ov = document.getElementById('sb-active-modal'); if (!ov) return;
    e.stopImmediatePropagation(); e.preventDefault();
    if (!ov.classList.contains('cp-page')) clientPage(cp.key);
  }, true);

  window.MUTOS_CLIENTS = {
    attach(a) { const first = !api; api = a; if (first) { load().then(() => { sync(); document.dispatchEvent(new Event('mutos:updates'));
      try { const k = sessionStorage.getItem(CP_KEY), nav = (performance.getEntriesByType('navigation')[0] || {}).type; if (k && !IN_TAB && nav === 'reload' && !document.getElementById('sb-active-modal')) clientPage(k); else if (k && nav !== 'reload') remember(null); } catch (e) {}
    }).catch(() => {}); setInterval(() => load().then(sync).catch(() => {}), 10 * 60 * 1000); } },
    changed() { clearTimeout(this._t); this._t = setTimeout(sync, 3500); },
    open: opts => { if (cp) { cp = null; remember(null); } return openList(opts); }, page: (k, o) => clientPage(k, o), openClient, _cp: () => cp, summary, money, payments: () => payWin(), requests: () => reqWin(), expired: () => expiredWin(), review: () => reviewWin(), _afterWin: k => afterWin(weddings(true).find(w => w.key === k)), data: () => { if (!api) { alert('The board is still loading.'); return; } findData(null); }, _dataWin: (k) => dataWin(weddings(true).find(w => w.key === k), null), _weddings: () => weddings(), _sync: sync, _load: load,
    packages() { if (!api) { alert('The board is still loading.'); return; } load().then(packagesWin).catch(e => api.toast('Could not load packages: ' + (e.message || e))); }
  };
})();
