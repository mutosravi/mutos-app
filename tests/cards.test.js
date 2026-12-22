// Memory cards, end to end on phones (public/cards.html + the rules of supabase/014_cards.sql, mirrored by a small fake).
// Owner adds cards → gives four to the supervisor → he gives three to Shrey → Shrey writes notes, passes one to Saif,
// returns the rest → the office accepts → owner marks copied (amber) then backup (green) → Shrey sees where it went.
// Run: node tests/cards.test.js        (SHOTS=<folder> for screenshots)
const path = require('path'), fs = require('fs'), http = require('http'), crypto = require('crypto'); const { chromium } = require('playwright');
process.chdir(path.resolve(__dirname, '..'));
const ROOT = path.resolve('public'), SHOTS = process.env.SHOTS || ''; const sleep = ms => new Promise(r => setTimeout(r, ms));
const uid = () => crypto.randomUUID(), now = () => new Date().toISOString();
const istDay = (n = 0) => new Date(Date.now() + 330 * 60000 + n * 864e5).toISOString().slice(0, 10);

// ── data ──
const T = { uploads: new Map(), members: new Map(), people: new Map(), cards: new Map(), card_moves: new Map(), card_uses: new Map(), card_copies: new Map(), card_log: new Map(), client_log: new Map(), drives: new Map(), drive_items: new Map(), docs: new Map(), crew_feed: new Map(), client_links: new Map(), client_feed: new Map(), client_itinerary: new Map() };
const OWNER = 'o@x.com', SUP = 's@x.com', SHREY = 'shrey@x.com', SAIF = 'saif@x.com', GEARM = 'gearm@x.com';
[[OWNER, 'owner', null], [SUP, 'supervisor', null], [SHREY, 'crew', 'shrey'], [SAIF, 'crew', 'saif'], [GEARM, 'gear', null]].forEach(([email, role, person_key]) => T.members.set(email, { email, role, person_key }));
const P = {}; [['Ravi', OWNER], ['Vikas', SUP], ['Shrey', SHREY], ['Saif', SAIF], ['Hamza', 'hamza@x.com'], ['Raju', GEARM]].forEach(([name, email], i) => { const id = uid(); P[name] = id; T.people.set(id, { id, code: 'M00' + (i + 1), name, email, active: true, skills: [] }); });
[['M 5', 'SSD'], ['Dibba 2', 'HDD']].forEach(([name, kind]) => { const id = uid(); T.drives.set(id, { id, name, kind, status: 'in_use' }); });
const ev = { id: 'ev-haldi', name: 'Sharma Haldi', wedding: 'Sharma', date: istDay(-1), slot: 'Morning', status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [] };
T.docs.set('events/' + ev.id, { collection: 'events', id: ev.id, data: ev });
// other shoots on the board (not Shrey's): one far in the past, one in the future, one cancelled
[{ id: 'ev-gupta', name: 'Gupta Mehndi', wedding: 'Gupta', date: istDay(20), slot: 'Evening', contactName: 'Neha Gupta', contactPhone: '9876511111', location: 'Taj Mahal Hotel' },
 { id: 'ev-verma', name: 'Verma Wedding', wedding: 'Verma', date: istDay(-40), slot: 'Evening', contactName: 'Amit Verma' },
 { id: 'ev-x', name: 'Cancelled shoot', date: istDay(2), status: 'cancelled' }].forEach(x => T.docs.set('events/' + x.id, { collection: 'events', id: x.id, data: Object.assign({ status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [] }, x) }));
// board crew list: Shrey is on People (by name), Naveen is not (has a Login Gmail), a team and someone who left are never listed
[{ id: 'sh-shrey', name: 'Shrey', role: 'Photo' }, { id: 'sh-naveen', name: 'Naveen', role: 'Cine', email: 'Naveen@x.com' }, { id: 'sh-naveen2', name: 'naveen ', role: 'Drone' },
 { id: 'sh-team', name: 'Team Alpha', role: 'Team' }, { id: 'sh-left', name: 'Old Guy', role: 'Photo', left: true }].forEach(x => T.docs.set('shooters/' + x.id, { collection: 'shooters', id: x.id, data: x }));
T.crew_feed.set('shrey', { person_key: 'shrey', name: 'Shrey', data: { shoots: [{ id: ev.id, date: ev.date, shoot: ev.name, wedding: 'Sharma' }] } });

// ── rules (same as 014_cards.sql) ──
const role = e => (T.members.get(e) || {}).role, staff = e => ['owner', 'manager'].includes(role(e)), desk = e => staff(e) || role(e) === 'supervisor';
const personOf = e => { const p = [...T.people.values()].find(x => x.email === e && x.active); return p ? p.id : null; };
const pname = id => id ? T.people.get(id).name : 'the office';
const isDeskPerson = id => { const p = T.people.get(id); return !!(p && ['owner', 'manager', 'supervisor'].includes(role(p.email))); };
const gbAny = t => { const m = String(t || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*(tb|gb|mb)/i); return m ? Number(m[1]) * (m[2].toLowerCase() === 'tb' ? 1000 : m[2].toLowerCase() === 'mb' ? 0.001 : 1) : null; };
const gbStep = t => { const m = String(t || '').match(/(\d+(?:[.,](\d+))?)\s*(tb|gb|mb)/i); if (!m) return null; const u = m[3].toLowerCase(); return Math.pow(10, -((m[2] || '').length)) * (u === 'tb' ? 1000 : u === 'mb' ? 0.001 : 1); };
const sizeSame = (a, b) => { const x = gbAny(a), y = gbAny(b); return x != null && y != null && Math.abs(x - y) <= Math.max(gbStep(a), gbStep(b)) / 2 + 1e-6; };
const log = (card, by, what) => { const id = uid(); T.card_log.set(id, { id, card, at: now(), by_email: by, what });
  // 022: the line also goes to the client history of every shoot on the card this round
  const k = T.cards.get(card); if (!k) return; const seen = new Set();
  [...T.card_uses.values()].filter(u => u.card === card && u.cycle === k.cycle && u.used && u.event_id && !seen.has(u.event_id)).forEach(u => { seen.add(u.event_id); const j = uid(); T.client_log.set(j, { id: j, event_id: u.event_id, wedding: u.wedding, shoot: u.shoot, card, kind: 'card', at: now(), by_email: by, what: k.code + ': ' + what }); }); };
const meLabel = e => { const p = [...T.people.values()].find(x => x.email === e); return (p ? p.name : e) + (role(e) === 'owner' ? ' (admin)' : role(e) === 'manager' ? ' (manager)' : ''); };
const err = m => ({ error: m });
function rpc(fn, a, e) {
  const me = personOf(e);
  if (fn === 'people_directory') return (staff(e) || me) ? [...T.people.values()].filter(p => p.active).map(p => ({ id: p.id, code: p.code, name: p.name, keeper: false })) : [];
  if (fn === 'card_give') {
    const ks = a.p_cards.map(id => T.cards.get(id)), batch = uid(), single = [];
    for (const k of ks) {
      if (!((k.holder == null && desk(e)) || (k.holder && k.holder === me) || (k.holder && staff(e)))) return err('Only whoever has ' + k.code + ' (or the office) can give it.');
      if (k.condition !== 'ok') return err(k.code + ' is marked ' + k.condition + '.');
      if ((a.p_to || null) === (k.holder || null)) return err('already has it');
      if (k.holder == null && k.data === 'hold') return err(k.code + ' has footage that is not copied yet. Copy it before giving it out.');
      if (k.data === 'single' && k.holder == null) single.push(k.code);
    }
    ks.forEach(k => { [...T.card_moves.values()].filter(m => m.card === k.id && m.status === 'pending').forEach(m => { m.status = 'cancelled'; }); const id = uid(); T.card_moves.set(id, { id, card: k.id, batch, from_person: k.holder, to_person: a.p_to || null, status: 'pending', note: a.p_note, given_by: e, given_by_person: me, given_at: now() }); log(k.id, e, pname(k.holder) + ' → ' + pname(a.p_to) + ': given'); });
    return { ok: true, batch, count: ks.length, single_copy: single };
  }
  if (fn === 'client_rename') { // 031 (the full move is in rls_client_rename.sql)
    if (!staff(e)) return { error: 'Only the admin or the manager can rename a client.' };
    globalThis.__renames = (globalThis.__renames || []).concat([a]); let n = 0;
    [...T.drive_items.values()].forEach(i => { if (i.wedding_key === a.p_old) { i.wedding_key = a.p_new; n++; } });
    (a.p_events || []).forEach(ev => { const id = 'cl' + Math.random(); T.client_log.set(id, { id, event_id: ev, kind: 'rename', what: 'Client renamed to ' + a.p_title, at: new Date().toISOString(), by_email: e }); });
    return { ok: true, moved: { drive_lines: n } }; }
  if (fn === 'card_shoots') { // 022: every shoot, no phone
    if (!(desk(e) || me)) return [];
    return [...T.docs.values()].filter(d => d.collection === 'events' && d.data.status !== 'cancelled').map(d => ({ id: d.id, name: d.data.name, wedding: d.data.wedding, date: d.data.date, slot: d.data.slot, contactName: d.data.contactName, location: d.data.location }));
  }
  if (fn === 'card_use_edit') { // 022
    if (!staff(e)) return err('Only the admin or the manager can move a card\'s note to another shoot.');
    const u = T.card_uses.get(a.p_use); if (!String(a.p_why || '').trim()) return err('Write why.');
    const k = T.cards.get(u.card), ids = [...T.card_copies.values()].filter(x => x.card === k.id && x.cycle === u.cycle).flatMap(x => x.items);
    const nUsed = [...T.card_uses.values()].filter(x => x.card === k.id && x.cycle === u.cycle && x.used).length; let moved = 0;
    ids.forEach(id => { const it = T.drive_items.get(id); if (it && (nUsed === 1 || it.title === a.p_old_title)) { it.title = a.p_new_title; it.wedding_key = a.p_wedding_key || null; moved++; } });
    if (u.event_id) { const j = uid(); T.client_log.set(j, { id: j, event_id: u.event_id, card: k.id, kind: 'card', at: now(), by_email: e, what: k.code + ': moved from ' + u.shoot + ' to ' + a.p_shoot + ' by ' + meLabel(e) + ' (' + a.p_why + ')' }); }
    Object.assign(u, { event_id: a.p_event, shoot: a.p_shoot, wedding: a.p_wedding });
    if (u.cycle !== k.cycle && a.p_event) { const j = uid(); T.client_log.set(j, { id: j, event_id: a.p_event, card: k.id, kind: 'card', at: now(), by_email: e, what: k.code + ': footage of round ' + u.cycle + ' moved here' }); }
    log(k.id, e, 'Note moved from ' + (u.shoot) + ' to ' + a.p_shoot + ' by ' + meLabel(e) + ' (' + a.p_why + ')'); return { ok: true, drive_lines: moved };
  }
  if (fn === 'card_answer') {
    let n = 0;
    for (const id of a.p_moves) {
      const m = T.card_moves.get(id); if (!m || m.status !== 'pending') continue;
      if (!((m.to_person && m.to_person === me) || (!m.to_person && staff(e)))) return err('This handover is not for you.');
      const k = T.cards.get(m.card); m.status = a.p_accept ? 'accepted' : 'declined';
      if (a.p_accept) {
        if (m.from_person == null && ['single', 'copied'].includes(k.data)) Object.assign(k, { data: 'empty', data_since: null, cycle: k.cycle + 1, with_team: false });
        k.holder = m.to_person; k.with_team = k.with_team || (m.to_person != null && !isDeskPerson(m.to_person));
        if (m.to_person == null && k.data === 'empty' && k.with_team && ![...T.card_uses.values()].some(u => u.card === k.id && u.cycle === k.cycle)) Object.assign(k, { data: 'hold', data_since: now() });
      }
      log(k.id, e, (m.to_person ? pname(m.to_person) : meLabel(e)) + (a.p_accept ? ' received ' : ' did not accept ') + k.code + (m.to_person ? '' : ' for the office') + ' from ' + pname(m.from_person) + '.'); n++;
    }
    return n ? { ok: true, count: n } : err('These handovers are no longer waiting.');
  }
  if (fn === 'card_cancel') { a.p_moves.forEach(id => { const m = T.card_moves.get(id); if (m && m.status === 'pending' && (m.given_by === e || staff(e))) m.status = 'cancelled'; }); return { ok: true }; }
  if (fn === 'card_use') {
    const k = T.cards.get(a.p_card);
    if (!((k.holder && k.holder === me) || desk(e))) return err('Only whoever has ' + k.code + ' can write its notes.');
    if (a.p_used && !String(a.p_shoot || '').trim()) return err('Pick the shoot this card was used for.');
    if (a.p_used && !a.p_media) return err('Photo or video?');
    if (a.p_used && ['single', 'copied'].includes(k.data)) Object.assign(k, { data: 'empty', cycle: k.cycle + 1 });
    const id = uid(); T.card_uses.set(id, { id, card: k.id, cycle: k.cycle, used: a.p_used, event_id: a.p_event, shoot: a.p_shoot, wedding: a.p_wedding, media: a.p_used ? a.p_media : null, style: a.p_used ? a.p_style : null, camera: a.p_camera, note: a.p_note, by_email: e, by_person: me, at: now() });
    if (a.p_used && k.data === 'empty') Object.assign(k, { data: 'hold', data_since: now() });
    log(k.id, e, a.p_used ? 'Used: ' + a.p_shoot : 'Marked not used'); return { ok: true, id };
  }
  if (fn === 'card_copy') {
    if (!staff(e)) return err('Only the admin or the manager can mark a card copied.');
    const k = T.cards.get(a.p_card), d = T.drives.get(a.p_drive);
    if (!['hold', 'single'].includes(k.data)) return err('nothing to copy');
    let sp = null, parts = null;
    if (a.p_parts) { if (a.p_parts.length < 2) return err('Write 2 to 20 camera folders.'); if (a.p_parts.some(p => !(+p.files >= 1))) return err('Each camera folder needs its number of files.');
      parts = a.p_parts.map(p => ({ name: String(p.name).trim(), files: +p.files, size: p.size || null })); const n = parts.reduce((x, p) => x + p.files, 0); if (a.p_split) a.p_split.photos = n; else a.p_files = n; }
    if (a.p_split) { const ph = +a.p_split.photos || 0, vd = +a.p_split.videos || 0; if (ph < 1 || vd < 1) return err('Write how many photos AND how many videos were copied (count them on the drive).'); a.p_files = ph + vd; sp = { photos: ph, videos: vd, photo_size: a.p_split.photo_size || null, video_size: a.p_split.video_size || null }; }
    if (!(a.p_files >= 1)) return err('Write how many files were copied (count them on the drive).');
    if (!gbAny(a.p_size)) return err('Write the size as the drive shows it (e.g. 120 GB).');
    if (!String(a.p_folder || '').trim()) return err('Write the folder on the drive.');
    const backup = k.data === 'single';
    if (backup) { const f = [...T.card_copies.values()].find(x => x.card === k.id && x.cycle === k.cycle && !x.backup); if (f && f.drive === d.id) return err('The backup must be on a different drive from the first copy.');
      // 058: a backup only when files and size tally with the first copy
      if (f) { const m = []; if (f.photos != null && sp) { if (f.photos !== sp.photos) m.push('photos'); if (f.videos !== sp.videos) m.push('videos'); } else if (f.files !== a.p_files) m.push('files ' + a.p_files + ' here, ' + f.files + ' in the first copy');
        if (f.size_label && !sizeSame(f.size_label, a.p_size)) m.push('size ' + a.p_size + ' here, ' + f.size_label + ' in the first copy');
        if (m.length) return { data: { error: 'Not marked as backup: ' + m.join('; '), mismatch: true }, error: null }; } }
    const items = (a.p_items && a.p_items.length ? a.p_items : [{ title: 'Card ' + k.code }]).map(it => { const id = uid(); T.drive_items.set(id, { id, drive: d.id, wedding_key: it.wedding_key || null, title: it.title, what: backup ? 'backup' : 'raw', note: 'from card ' + k.code + ' · ' + a.p_folder + ' · ' + a.p_files + ' files' }); return id; });
    const id = uid(); T.card_copies.set(id, { parts, id, card: k.id, cycle: k.cycle, backup, drive: d.id, drive_name: d.name, folder: a.p_folder, files: a.p_files, size_label: a.p_size, items, by_email: e, at: now(), photos: sp ? sp.photos : null, videos: sp ? sp.videos : null, photo_size: sp ? sp.photo_size : null, video_size: sp ? sp.video_size : null });
    Object.assign(k, { data: backup ? 'copied' : 'single', data_since: null }); log(k.id, e, (backup ? 'Backup copied to ' : 'Copied to ') + d.name); return { ok: true, backup };
  }
  if (fn === 'card_reused') { const k = T.cards.get(a.p_card); if (!((k.holder && k.holder === me) || staff(e))) return err('Only whoever has ' + k.code + ' can say it was used again.');
    if (!['single', 'copied'].includes(k.data)) return err(k.code + ' has nothing copied.'); const old = k.cycle; Object.assign(k, { data: 'hold', data_since: now(), cycle: old + 1 });
    let n = 0; [...T.card_uses.values()].filter(u => u.card === k.id && u.cycle === old && u.used).forEach(u => { const id = uid(); T.card_uses.set(id, Object.assign({}, u, { id, cycle: old + 1, note: 'Used again', at: now() })); n++; });
    log(k.id, e, 'Used again: new footage, not copied yet. Round ' + (old + 1) + ' started; do not format.'); return { ok: true, cycle: old + 1, notes: n }; }
  if (fn === 'card_no_backup') { if (!staff(e)) return err('Only the admin or the manager can decide that no backup is needed.'); const k = T.cards.get(a.p_card); if (k.data !== 'single') return err('not single');
    k.data = a.p_free ? 'empty' : 'copied'; log(k.id, e, 'No backup needed (' + (a.p_why || 'No backup needed') + ')'); return { ok: true, data: k.data }; }
  if (fn === 'card_mark_empty') { if (!staff(e)) return err('no'); Object.assign(T.cards.get(a.p_card), { data: 'empty' }); return { ok: true }; }
  if (fn === 'card_problem') {
    const k = T.cards.get(a.p_card);
    if (['error', 'damaged', 'lost'].includes(a.p_kind) && !((k.holder && k.holder === me) || desk(e))) return err('Only whoever has ' + k.code + ' can report it.');
    if (['found', 'ok', 'retired'].includes(a.p_kind) && !staff(e)) return err('Only the admin or the manager can change this.');
    if (a.p_kind === 'error') { k.errors++; if (k.errors >= 2) k.condition = 'retired'; } else if (['damaged', 'lost', 'retired'].includes(a.p_kind)) k.condition = a.p_kind; else k.condition = 'ok';
    log(k.id, e, 'problem ' + a.p_kind); return { ok: true };
  }
  return err('unknown rpc ' + fn);
}
const readable = (t, e) => t === 'client_log' || t === 'client_links' || t === 'client_feed' || t === 'client_itinerary' ? staff(e) : t === 'uploads' ? desk(e) || !!personOf(e) : ['cards', 'card_moves', 'card_uses', 'card_copies', 'card_log', 'drives', 'drive_items'].includes(t) ? desk(e) || !!personOf(e) : t === 'people' ? true : t === 'docs' ? desk(e) : t === 'crew_feed' ? true : t === 'members' ? true : false;
function handle(e, d) {
  if (d.op === 'session') return e ? { id: 'u-' + e, email: e, user_metadata: { full_name: e } } : null;
  if (d.op === 'rpc') { const r = rpc(d.fn, d.args, e); return { data: r, error: null }; }
  if (d.op === 'signout' || d.op === 'signin') return { data: null, error: null };
  const t = T[d.table]; if (!t) return { data: d.single ? null : [], error: null };
  const match = r => d.filters.every(([op, c, v]) => op === 'not' ? !(v[0] === 'is' ? (r[c] ?? null) === v[1] : r[c] === v[1]) : op === 'ilike' ? String(r[c] ?? '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase()) : op === 'eq' ? r[c] === v : op === 'in' ? v.includes(r[c]) : op === 'gte' ? String(r[c]) >= v : op === 'lte' ? String(r[c]) <= v : op === 'is' ? r[c] == v : true);
  if (d.op === 'select') {
    if (!readable(d.table, e)) return { data: d.single ? null : [], error: null };
    let rows = [...t.values()].filter(match);
    if (d.table === 'members' && !staff(e)) rows = rows.filter(r => r.email === e);
    if (d.table === 'crew_feed' && !staff(e)) rows = rows.filter(r => r.person_key === (T.members.get(e) || {}).person_key);
    if (d.table === 'docs') rows = rows.map(r => ({ collection: r.collection, id: r.id, data: r.data }));
    if (d.table === 'uploads') rows = rows.filter(r => r.status === 'ok' && !r.removed_at);
    if (d.range) rows = rows.slice(d.range[0], d.range[1] + 1);
    return { data: d.single ? rows[0] || null : JSON.parse(JSON.stringify(rows)), error: null };
  }
  if (d.table === 'cards' && d.op === 'insert') {
    if (!staff(e)) return { data: null, error: { message: 'row-level security' } };
    for (const r of d.rows) if ([...t.values()].some(k => k.code.toLowerCase() === r.code.trim().toLowerCase())) return { data: null, error: { message: 'duplicate key' } };
    d.rows.forEach(r => { const id = uid(); t.set(id, Object.assign({ id, holder: null, data: 'empty', data_since: null, condition: 'ok', errors: 0, cycle: 1, with_team: false, notes: null }, r, { code: r.code.trim() })); log(id, e, 'Added'); });
    return { data: null, error: null };
  }
  if (d.table === 'people' && d.op === 'insert') {
    if (!staff(e)) return { data: null, error: { message: 'row-level security' } };
    d.rows.forEach(r => { const id = r.id || uid(); T.people.set(id, Object.assign({ code: 'M0' + (T.people.size + 1), email: null, crew_keys: [], skills: [], active: true }, r, { id })); });
    return { data: null, error: null };
  }
  if ((d.table === 'client_links' || d.table === 'client_feed') && ['insert', 'upsert', 'update'].includes(d.op)) {   // studio only (004)
    if (!staff(e)) return { data: null, error: { message: 'row-level security' } };
    if (d.op === 'update') [...t.values()].filter(match).forEach(r => Object.assign(r, d.rows[0]));
    else d.rows.forEach(r => t.set(r.wedding_key, Object.assign({ token: uid(), active: true, emails: [] }, t.get(r.wedding_key) || {}, r)));
    return { data: null, error: null };
  }
  if (d.table === 'cards' && d.op === 'update') { if (!staff(e)) return { data: null, error: null }; [...t.values()].filter(match).forEach(k => Object.assign(k, d.rows[0])); return { data: null, error: null }; }
  return { data: null, error: { message: 'not allowed in this test: ' + d.op + ' ' + d.table } };
}

const handleRead = (e, t) => handle(e, { op: 'select', table: t, filters: [], order: [] }).data || [];
const notices = [];
// the Worker's photo routes (worker/photos.js), faked: the photo "goes to Drive" = kept here; who = photoUser (the fake token is the same for all)
let photoUser = OWNER; const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function photoApi(q, s) {
  const send = (o, st = 200) => { s.writeHead(st, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
  const u = new URL(q.url, 'http://x'); const chunks = []; q.on('data', x => chunks.push(x));
  q.on('end', () => {
    if (u.pathname === '/api/photos/status') return send({ configured: true, connected: true, account: 'mutos.media@gmail.com' });
    if (u.pathname === '/api/photos/upload' && u.searchParams.get('thumb')) { const r = T.uploads.get(u.searchParams.get('thumb')); if (r) r.thumb_id = 'drv-small'; return send({ ok: true }); }
    if (u.pathname === '/api/photos/upload') {
      const info = JSON.parse(decodeURIComponent(q.headers['x-mutos-photo'] || '{}')), id = uid();
      if (info.kind !== 'card' || !(desk(photoUser) || personOf(photoUser))) return send({ error: 'Only the team on Muto\'s People list can add card photos.' }, 400);
      T.uploads.set(id, { id, kind: 'card', purpose: 'card', cards: info.cards, cycles: info.cards.map(c => T.cards.get(c).cycle), event_id: info.event || null, note: info.note || null, mime: q.headers['content-type'], size: Buffer.concat(chunks).length,
        drive_id: 'drv-' + id, status: 'ok', by_email: photoUser, by_person: personOf(photoUser), at: now() });
      info.cards.forEach(c => log(c, photoUser, 'Photo added'));
      return send({ id });
    }
    const m = u.pathname.match(/^\/api\/photos\/file\/(.+)$/);
    if (m) { if (!T.uploads.has(m[1])) return send({ error: 'Not found.' }, 404); s.writeHead(200, { 'content-type': 'image/png' }); return s.end(PNG); }
    if (u.pathname === '/api/photos/remove') { const r = T.uploads.get(JSON.parse(Buffer.concat(chunks).toString() || '{}').id); if (!r || !(r.by_email === photoUser || staff(photoUser))) return send({ error: 'no' }, 400); r.removed_at = now(); return send({ ok: true }); }
    send({ error: 'Not found' }, 404);
  });
}
const server = http.createServer((q, s) => { if (q.url.startsWith('/api/photos/')) return photoApi(q, s); if (q.url === '/api/notify-card') { let b = ''; q.on('data', x => { b += x; }); q.on('end', () => { notices.push(JSON.parse(b)); s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"sent":1}'); }); return; } let p = q.url.split('?')[0]; if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!fs.existsSync(f)) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': p.endsWith('.js') ? 'text/javascript' : p.endsWith('.css') ? 'text/css' : 'text/html' }); fs.createReadStream(f).pipe(s); });
(async () => {
  await new Promise(r => server.listen(8847, r));
  const B = 'http://localhost:8847', b = await chromium.launch(), errs = [];
  async function phone(email) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
    await ctx.route(/fonts\.googleapis|fonts\.gstatic/, r => r.abort());
    await ctx.exposeBinding('__mockCall', (src, d) => handle(email, d));
    await ctx.addInitScript(fs.readFileSync('tests/mock-supabase.js', 'utf8'));
    await ctx.addInitScript(() => { try { sessionStorage.setItem('mutos-stay-old', '1'); } catch (e) {} window.__mutosClientsInline = true; });
    const p = await ctx.newPage(); p.on('pageerror', x => errs.push(email + ': ' + x)); p.on('dialog', dl => dl.accept(dl.type() === 'prompt' ? 'checked: empty' : undefined));
    return p;
  }
  let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
  const K = code => [...T.cards.values()].find(k => k.code === code);
  const open = async (p, tab) => { await p.goto(B + '/cards.html' + (tab ? '?tab=' + tab : '')); await p.waitForFunction(() => !/Loading/.test(document.getElementById('sub').textContent)); };
  const shot = async (p, n) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, n), fullPage: true }); };
  const pick = async (p, code) => p.check('[data-c="' + K(code).id + '"] [data-sel]');

  // ── the owner adds cards by pasting the list ──
  const o = await phone(OWNER);
  await open(o, 'all');
  ok(await o.isVisible('.bnav .tab[data-tab="copy"]') && await o.isVisible('#add-cards'), 'owner: All cards, To copy, ＋ Add cards');
  await o.click('#add-cards');
  await o.fill('#a-txt', 'Code\tType\tSize\tBrand\tSerial\nC01\tCFexpress B\t256 GB\tSony\tSN-1\nC02, SD, 128 GB, SanDisk, SN-2\nC03, sd, 128 GB, SanDisk,\nC04, micro SD, 64 GB, Lexar, SN-4');
  ok(/4 cards/.test(await o.textContent('#a-prev')), 'the paste is read: 4 cards (header line skipped)');
  await o.click('#a-go'); await o.waitForSelector('.crow');
  ok(T.cards.size === 4 && K('C01').kind === 'CFexpress B' && K('C04').kind === 'microSD' && K('C03').serial === null, 'four cards saved with their types and serials');
  ok((await o.$$('.crow.green')).length === 4, 'all green: free in the office');
  await o.click('#add-cards'); await o.fill('#a-txt', 'c02, SD, 64 GB'); await o.click('#a-go');
  ok(/Already in the list: c02/i.test(await o.textContent('#toast')) && T.cards.size === 4, 'a code already in the list is refused');
  // on a phone a window is a page of its own: "‹ Back" on top closes it (23 Nov 2026)
  ok(await o.isVisible('.sheet-bg .mutos-pageback') && (await o.evaluate(() => { const r = document.querySelector('.sheet-bg .sheet').getBoundingClientRect(); return r.width >= 389 && r.left === 0; })), 'phone: the window opens as a full page with Back');
  await o.click('.sheet-bg .mutos-pageback'); await o.waitForSelector('.sheet-bg', { state: 'detached' });
  // ── bulk to the supervisor ──
  for (const c of ['C01', 'C02', 'C03', 'C04']) await pick(o, c);
  ok(/4 picked/.test(await o.textContent('#selbar')), 'four cards picked');
  // a shooter on the board but not on People can be added right from the Give window (20 Nov 2026, Ravi: "Few of the shooters are not listed in card handover list")
  await o.click('#sel-give'); await o.waitForSelector('#g-miss #g-miss-sel');
  const missT = await o.textContent('#g-miss'), missOpts = await o.$$eval('#g-miss-sel option', os => os.map(x => x.textContent));
  ok(/1 on the board is not on People/.test(missT) && missOpts.length === 2 && /Naveen/.test(missOpts[1]) && !/Shrey|Team Alpha|Old Guy/.test(missOpts.join()) && !(await o.$('#g-miss [data-addp]')), 'Give window: the people missing from People are one dropdown (Naveen; not Shrey, a team or someone who left), not a button each');
  await o.click('#g-miss-add'); ok(/Pick a name from the board/.test(await o.textContent('#toast')), 'Add with nothing picked asks to pick');
  await o.selectOption('#g-miss-sel', '0'); await o.click('#g-miss-add'); await o.waitForFunction(() => !document.getElementById('g-miss'));
  const nv = [...T.people.values()].find(x => x.name === 'Naveen');
  ok(nv && nv.email === 'naveen@x.com' && nv.crew_keys.join() === 'sh-naveen,sh-naveen2' && nv.active, 'one tap adds Naveen to People with his board Gmail and both board names');
  ok(await o.inputValue('#g-to') === nv.id, 'and picks him as the receiver');
  await o.click('#g-cx');
  await o.click('#sel-give'); await o.selectOption('#g-to', P.Vikas); await o.fill('#g-note', 'weekend shoots'); await o.click('#g-go');
  await o.waitForFunction(() => /waiting for them to accept/.test(document.getElementById('inbox').textContent));
  ok([...T.card_moves.values()].filter(m => m.status === 'pending').length === 4 && new Set([...T.card_moves.values()].map(m => m.batch)).size === 1 && !K('C01').holder, 'one handover of four cards; still in the office until he accepts');

  const s = await phone(SUP);
  await open(s);
  ok(/4 cards for you: C01, C02, C03, C04/.test(await s.textContent('#inbox')), 'supervisor sees the four cards waiting for him');
  await s.click('[data-acc]'); await s.waitForFunction(() => !document.querySelector('[data-acc]'));
  ok([...T.cards.values()].every(k => k.holder === P.Vikas), 'he accepts all four with one tap');
  await sleep(300);
  const b1 = [...T.card_moves.values()][0].batch;
  ok(notices.some(n => n.kind === 'give' && n.batch === b1) && notices.some(n => n.kind === 'answer' && n.moves.length === 4), 'phone notices: one when given (to him), one when he accepted (to the owner)');
  ok(!(await s.isVisible('.bnav .tab[data-tab="copy"]')), 'no "To copy" for the supervisor');
  await s.click('.bnav .tab[data-tab="mine"]');
  for (const c of ['C01', 'C02', 'C03']) await pick(s, c);
  await s.click('#sel-give'); await s.selectOption('#g-to', P.Shrey); await s.click('#g-go'); await sleep(300);

  // ── team leader ──
  const sh = await phone(SHREY);
  // his team home shows the handover on top until he answers (Ravi, 11 Nov 2026), and he can accept right there
  await sh.goto(B + '/me.html'); await sh.waitForSelector('#inbox .ibx-i', { timeout: 10000 });
  ok(/3 cards for you: C01, C02, C03/.test(await sh.textContent('#inbox')) && /From Vikas/.test(await sh.textContent('#inbox')), 'team home: "📥 3 cards for you: C01, C02, C03 · From Vikas" on top');
  await shot(sh, 'inbox-me.png');
  await sh.click('#inbox [data-yes]'); await sh.waitForFunction(() => !document.querySelector('#inbox .ibx-i'));
  ok([K('C01'), K('C02'), K('C03')].every(k => k.holder === P.Shrey), '"I have all 3 ✓" on the banner accepts them; the banner goes');
  await open(sh);
  ok(await sh.isVisible('.bnav .tab[data-tab="mine"]') && !(await sh.isVisible('.bnav .tab[data-tab="copy"]')) && !(await sh.$('#add-cards')), 'team leader: My cards; no copying, no adding');
  await sh.waitForSelector('.crow');
  ok((await sh.$$('#tab-mine .crow.blue')).length === 3, 'three cards with Shrey (blue: out)');
  await shot(sh, 'cards-leader.png');
  // notes: C01 and C02 together, then C03 not used
  await pick(sh, 'C01'); await pick(sh, 'C02'); await sh.click('#sel-note');
  await sh.waitForSelector('#n-pick .pk-row');
  ok(/Sharma · Haldi/.test(await sh.textContent('#n-pick')) && /mine/.test(await sh.textContent('#n-pick')) && !/Gupta/.test(await sh.textContent('#pk-list')), 'the picker opens on his shoots (Sharma · Haldi, marked mine)');
  await sh.click('#pk-f [data-f="all"]');
  const allTxt = await sh.textContent('#pk-list');
  ok(/Gupta · Mehndi/.test(allTxt) && /Client Neha Gupta/.test(allTxt) && /Verma/.test(allTxt) && !/Cancelled shoot/.test(allTxt) && !/98765/.test(allTxt), 'All: past and future shoots of every client, with the client name (no phone, no cancelled)');
  await sh.fill('#pk-q', 'verma'); await sleep(100);
  ok((await sh.$$('#pk-list .pk-row')).length === 1, 'search finds a shoot from 40 days ago by the client name');
  await sh.fill('#pk-q', 'haldi'); await sleep(100); await sh.click('#pk-list .pk-row');
  ok(/✓ Sharma · Haldi/.test(await sh.textContent('#pk-sel')), 'tap a shoot to pick it');
  await sh.click('#n-save'); ok(/Photo or video/.test(await sh.textContent('#toast')), 'Photo or video is asked');
  await sh.check('input[name="n-media"][value="photo"]'); await sh.check('input[name="n-style"][value="candid"]'); await sh.fill('#n-cam', 'Z9'); await sh.fill('#n-note', 'family portraits');
  // several events on one note (3 Dec 2026, Ravi: "It must be deliberate"): a switch, off every time the form opens
  ok(!(await sh.isChecked('#n-multi')) && (await sh.textContent('#n-save')) === 'Save', 'Multiple events is off when the form opens');
  await sh.click('.sw'); await sleep(100);
  ok(/Sharma · Haldi/.test(await sh.textContent('#pk-sel .pk-tok')) && await sh.isHidden('#n-type-p'), 'switched on: the picked event becomes a removable token, "type the shoot" hides');
  await sh.fill('#pk-q', 'gupta'); await sleep(100); await sh.click('#pk-list .pk-row');
  ok((await sh.$$('#pk-sel .pk-tok')).length === 2 && (await sh.textContent('#n-save')) === 'Save to 2 events' && (await sh.$$('#pk-list .pk-row.on .pk-ck')).length === 1, 'tick a second event: two tokens, the button says "Save to 2 events"');
  await sh.click('.sw'); await sleep(100);
  ok(/✓ Sharma · Haldi/.test(await sh.textContent('#pk-sel')) && !(await sh.$('#pk-sel .pk-tok')) && (await sh.textContent('#n-save')) === 'Save', 'switched off: back to the first event only');
  await sh.click('.sw'); await sh.fill('#pk-q', 'gupta'); await sleep(100); await sh.click('#pk-list .pk-row');
  await shot(sh, 'cards-note.png');
  await sh.click('#n-save'); await sh.waitForFunction(() => !document.querySelector('.sheet-bg'));
  const gUses = [...T.card_uses.values()].filter(u => /Gupta/.test(u.shoot || ''));
  ok(K('C01').data === 'hold' && K('C02').data === 'hold' && [...T.card_uses.values()].filter(u => u.shoot === 'Sharma Haldi' && u.media === 'photo').length === 2 && gUses.length === 2 && gUses.every(u => u.media === 'photo' && u.camera === 'Z9'), 'saved for 2 events: one note per event on each card (2 cards × 2); they turn red (hold)');
  gUses.forEach(u => T.card_uses.delete(u.id));   // the rest of this test expects Sharma Haldi only
  await sh.waitForFunction(() => document.querySelectorAll('#tab-mine .crow.red').length === 2, null, { timeout: 5000 }).catch(() => {});
  ok((await sh.$$('#tab-mine .crow.red')).length === 2, 'red on his screen too');
  await sh.click('[data-c="' + K('C03').id + '"]'); await sh.click('#k-note'); await sh.click('#n-unused'); await sh.waitForFunction(() => !document.querySelector('.sheet-bg'));
  ok(K('C03').data === 'empty' && [...T.card_uses.values()].some(u => u.card === K('C03').id && !u.used), 'C03 marked not used: stays empty');
  // passes C02 to Saif (another leader), returns C01 + C03 to the office
  await pick(sh, 'C02'); await sh.click('#sel-give');
  ok(await sh.$('#g-to option[value="office"]'), 'he can give back to the office…');
  await sh.selectOption('#g-to', P.Saif); await sh.click('#g-go'); await sleep(300);
  await pick(sh, 'C01'); await pick(sh, 'C03'); await sh.click('#sel-give'); await sh.selectOption('#g-to', 'office'); await sh.click('#g-go'); await sleep(300);
  const sa = await phone(SAIF); await open(sa); await sa.click('[data-acc]'); await sleep(300);
  ok(K('C02').holder === P.Saif && K('C02').data === 'hold', '… and pass a card straight to another team leader (it stays red)');

  // ── the office copies ──
  await o.goto(B + '/board.html'); await o.waitForSelector('#mh-inbox .ibx-i', { timeout: 20000 });
  ok(/2 cards returned to the office: C01, C03/.test(await o.textContent('#mh-inbox')) && /From Shrey/.test(await o.textContent('#mh-inbox')), 'owner Home: "📥 2 cards returned to the office: C01, C03 · From Shrey" on top');
  await shot(o, 'inbox-home.png');
  await open(o);
  ok(/2 cards for the office: C01, C03/.test(await o.textContent('#inbox')), 'the office sees the returned cards');
  await o.click('[data-acc]'); await sleep(300);
  ok(!K('C01').holder && !K('C03').holder, 'owner accepts them into the office');
  await open(o, 'copy');
  ok((await o.$$('#tab-copy .crow.red')).length === 2, 'To copy: C01 and C02 (C02 still with Saif)');
  await shot(o, 'cards-to-copy.png');
  await o.click('#tab-copy [data-c="' + K('C01').id + '"]'); await o.click('#k-copy');
  ok(/Sharma · Haldi \(Photo candid\)/.test(await o.textContent('.sheet')), 'the drive line is made from Shrey\'s notes');
  // a path pasted from Finder (1 Dec 2026): quotes and /Volumes/<disk>/ go, the disk picks the drive, a different drive is flagged
  await o.fill('#cp-folder', "'/Volumes/Mutos- M5/Sharma/Haldi/Candid'");
  ok(await o.inputValue('#cp-folder') === 'Sharma/Haldi/Candid' && await o.inputValue('#cp-drive') === 'M 5' && /✓ Path from Mutos- M5 = M 5/.test(await o.textContent('#cp-pathnote')), 'pasted \'/Volumes/Mutos- M5/Sharma/Haldi/Candid\': the box keeps Sharma/Haldi/Candid and M 5 is picked by itself');
  await o.fill('#cp-drive', 'Dibba 2'); await o.dispatchEvent('#cp-drive', 'input');
  ok(/This path is from "Mutos- M5", but the drive picked is Dibba 2/.test(await o.textContent('#cp-pathnote')), 'another drive picked: "⚠ This path is from Mutos- M5, but the drive picked is Dibba 2"');
  await o.fill('#cp-folder', '/Volumes/Mutos-M5/Sharma/Haldi/Candid'); await o.fill('#cp-drive', 'M 5'); await o.dispatchEvent('#cp-drive', 'input');
  ok(await o.inputValue('#cp-folder') === 'Sharma/Haldi/Candid', 'again with the drive already typed: still only the folders');
  await o.click('#cp-go');
  ok(/how many files/.test(await o.textContent('#toast')), 'copied needs the number of files');
  // the team noted photos only, but the card also has videos (3 Dec 2026, Ravi): tick "Photos AND videos" to write both
  ok(!(await o.isChecked('#cp-both')) && await o.isVisible('#cp-files') && !(await o.isVisible('#cp-ph')) && /team noted photos only/.test(await o.textContent('.sheet')), 'a photo-only card: one number, with the tick "Photos AND videos on this card" (team noted photos only)');
  await o.fill('#cp-files', '812'); await o.fill('#cp-size', '120 GB'); await o.check('#cp-both');
  ok(await o.isVisible('#cp-ph') && await o.isVisible('#cp-vd') && !(await o.isVisible('#cp-files')) && await o.inputValue('#cp-ph') === '812' && await o.inputValue('#cp-phs') === '120 GB', 'ticked: photos + videos boxes show, what was typed moves to photos');
  await o.click('#cp-go'); ok(/photos AND how many videos/.test(await o.textContent('#toast')), 'ticked: the videos count is needed too');
  await o.uncheck('#cp-both');
  ok(await o.isVisible('#cp-files') && !(await o.isVisible('#cp-ph')) && await o.inputValue('#cp-files') === '812', 'untick: back to one number');
  await o.fill('#cp-files', '812'); await o.fill('#cp-size', '120 GB'); await o.click('#cp-go'); await o.waitForFunction(() => !document.querySelector('.sheet-bg'));
  const m5 = [...T.drives.values()].find(d => d.name === 'M 5'), d2 = [...T.drives.values()].find(d => d.name === 'Dibba 2');
  ok(K('C01').data === 'single' && [...T.drive_items.values()].some(i => i.drive === m5.id && i.wedding_key === 'w:sharma' && i.title === 'Sharma · Haldi (Photo candid) · C01' && /812 files/.test(i.note)), 'C01 copied: amber, and M 5\'s list got "Sharma · Haldi (Photo candid) · C01" by itself (the card number in the name, 4 Dec 2026)');
  await open(o, 'copy');
  ok(/Backup pending \(1\)/.test(await o.textContent('#tab-copy')) && (await o.$$('#tab-copy .crow.amber')).length === 1, 'it moves to "Backup pending" (amber)');
  await o.click('#tab-copy .crow.amber'); await o.click('#k-copy');
  ok(await o.inputValue('#cp-folder') === 'Sharma/Haldi/Candid' && await o.inputValue('#cp-files') === '' && await o.isDisabled('#cp-go') && /Must tally with the first copy/.test(await o.textContent('#cp-tally')) && /812 files · 120 GB/.test(await o.textContent('#cp-tally')), 'backup form: the folder is filled, the files and size are NOT (count them on the backup drive); "Backup done" waits for a tally');
  // 4 Dec 2026 (Ravi: "never mark backup until both tallies")
  await o.fill('#cp-files', '1240'); await o.fill('#cp-size', '160 GB');
  ok(/✗ Does not tally/.test(await o.textContent('#cp-tally')) && /Files1240vs812/.test((await o.textContent('#cp-tally')).replace(/\s+/g, '')) && await o.isDisabled('#cp-go') && await o.isVisible('#cp-new'), 'other numbers: ✗ with files and size shown against the first copy, "Backup done" stays off, "New footage" appears');
  await o.fill('#cp-files', '812'); await o.fill('#cp-size', '121 GB');
  ok(/✗/.test(await o.textContent('#cp-tally')) && await o.isDisabled('#cp-go'), 'files tally but the size does not (121 vs 120 GB): still no');
  await o.fill('#cp-size', '120.2 GB');
  ok(/✓ Tallies with the first copy/.test(await o.textContent('#cp-tally')) && !(await o.isDisabled('#cp-go')) && !(await o.isVisible('#cp-new')), '812 files · 120.2 GB (≈ 120 GB as typed): ✓ tallies, "Backup done" on');
  await o.fill('#cp-drive', 'M 5'); await o.click('#cp-go');
  ok(/different drive from the first copy/.test(await o.textContent('#toast')), 'the backup cannot go on the first copy\'s drive');
  await o.fill('#cp-drive', 'Dibba 2'); await o.click('#cp-go'); await o.waitForFunction(() => !document.querySelector('.sheet-bg'));
  ok(K('C01').data === 'copied' && [...T.drive_items.values()].some(i => i.drive === d2.id && i.what === 'backup'), 'backup done: C01 is green');
  // search keeps its box while typing (the phone keeps the number keyboard), and the copies link to the drive (23 Nov 2026)
  await open(o, 'all');
  await o.evaluate(() => { window.__cq = document.getElementById('cq'); });
  await o.focus('#cq'); await o.keyboard.type('C0', { delay: 60 }); await o.waitForTimeout(400); await o.keyboard.type('1'); await o.waitForTimeout(400);
  ok(await o.evaluate(() => document.getElementById('cq') === window.__cq && document.activeElement === window.__cq && window.__cq.value === 'C01') && (await o.$$('#all-body .crow')).length === 1, 'card search: the box is never redrawn while typing (C01 found, still typing in the same box)');
  await o.fill('#cq', ''); await o.waitForTimeout(400);
  // best match first (1 Dec 2026, Ravi): "X" finds the card named X, then X2, X10, then codes that only contain it
  ['X10', 'AX', 'X', 'X2', 'BOX 3'].forEach(code => { const id = uid(); T.cards.set(id, { id, code, holder: null, data: 'empty', condition: 'ok', errors: 0, cycle: 1 }); });
  await o.reload(); await open(o, 'all'); await o.fill('#cq', 'x'); await o.waitForTimeout(500);
  const order = await o.$$eval('#all-body .crow', rs => rs.map(r => r.querySelector('.nm').firstChild.textContent.trim().split(/\s/)[0]));
  ok(order.slice(0, 5).join() === 'X,X2,X10,AX,BOX', 'card search "x": X first, then X2, X10, then AX and BOX 3 (got ' + order.slice(0, 5).join() + ')');
  await o.fill('#cq', 'sharma'); await o.waitForSelector('#cq-client');
  const cl = await o.$$eval('#all-body .crow', rs => rs.filter(r => r.querySelector('.cmark')).map(r => r.querySelector('.nm').firstChild.textContent.trim() + ' ' + r.querySelector('.cmark').textContent));
  ok(/Used in shoots of "sharma" \(2 cards\)/.test(await o.textContent('#cq-client')) && cl.length === 2 && cl.some(x => /^C01 📌 Sharma Haldi · photo candid/.test(x)) && cl.some(x => /^C02 📌 Sharma Haldi/.test(x)),
    'card search "sharma": every card used in his shoots, each marked "📌 Sharma Haldi · photo candid …" (' + cl.join(' | ') + ')');
  await o.fill('#cq', ''); await o.waitForTimeout(300);
  await o.fill('#cq', ''); await o.waitForTimeout(400);
  await o.click('[data-c="' + K('C01').id + '"]'); await o.waitForSelector('#k-hist .rep');
  const links = await o.$$eval('.sheet-bg a.k-open', as => as.map(a => a.getAttribute('href')));
  ok(links.length >= 4 && links.every(h => /^desk\.html\?tab=drives&drive=[^&]+&item=/.test(h)) && links.some(h => h.includes(m5.id)) && links.some(h => h.includes(d2.id)), 'card sheet: Copied to and the copy lines of its History have "Open in drive ›" (' + links.length + ')');
  await o.click('#k-close');

  // ── Shrey checks ──
  await open(sh, 'mine');
  const used = await sh.textContent('#used-list');
  ok((await sh.$$eval('#used-list a.k-open', as => as.map(a => a.getAttribute('href')))).every(h => /^mywork\.html\?tab=drives&drive=/.test(h)) && (await sh.$$('#used-list a.k-open')).length === 2, 'Shrey: his copies link to the drive in his own Drives tab');
  ok(/C01/.test(used) && /Copied to M 5/.test(used) && /812 files/.test(used) && /Backup on Dibba 2/.test(used) && /C02[\s\S]*Not copied yet/.test(used), 'Shrey sees where C01 went (M 5 + backup Dibba 2) and that C02 is not copied yet');
  await shot(sh, 'cards-check.png');

  // ── going out again: a new round, the old copy stays ──
  await open(o, 'all');
  await o.click('[data-c="' + K('C01').id + '"]');
  ok(/M 5/.test(await o.textContent('.sheet')) && /Dibba 2/.test(await o.textContent('.sheet')), 'card sheet: where it was copied');
  await o.click('#k-give'); await o.selectOption('#g-to', P.Hamza); await o.click('#g-go'); await sleep(200);
  K('C01').holder = null; // (Hamza has no phone in this test; the rule is checked in rls_cards.sql)
  // a card back from a team without notes
  await open(sa); await pick(sa, 'C02'); await sa.click('#sel-give'); await sa.selectOption('#g-to', 'office'); await sa.click('#g-go'); await sleep(200);
  await open(o); await o.click('[data-acc]'); await sleep(300);
  ok(K('C02').data === 'hold', 'C02 is still red in the office until copied');
  // single-copy warning when giving out
  // a card with photos AND videos (28 Nov 2026, Ravi): both counts and both sizes, only for "Both" cards
  [...T.card_uses.values()].filter(u => u.card === K('C02').id && u.cycle === K('C02').cycle).forEach(u => { u.media = 'both'; });
  await open(o, 'copy'); await o.click('[data-c="' + K('C02').id + '"]'); await o.click('#k-copy');
  ok(await o.isChecked('#cp-both') && await o.isVisible('#cp-ph') && await o.isVisible('#cp-vd') && await o.isVisible('#cp-phs') && await o.isVisible('#cp-vds') && !(await o.isVisible('#cp-files')), 'a "Both" card: the copy form asks photos (files + size) and videos (files + size) instead of one number');
  await o.fill('#cp-drive', 'M 5'); await o.fill('#cp-folder', 'Sharma/Haldi/Cine');
  // the photos are in two camera folders (1 Dec 2026, Ravi): tick it, write each folder, the photos box adds them up
  await o.check('#cp-multi'); await o.waitForSelector('#cp-parts .cp-part');
  ok((await o.$$('#cp-parts .cp-part')).length === 2 && await o.$eval('#cp-ph', x => x.readOnly), 'ticked "2 or more camera folders": two folder rows, the photos box is filled by them');
  await o.fill('#cp-parts [data-pi="0"] .cpp-n', '100CANON'); await o.fill('#cp-parts [data-pi="0"] .cpp-f', '1000'); await o.fill('#cp-parts [data-pi="0"] .cpp-s', '40 GB');
  await o.click('#cp-go'); ok(/each camera folder/.test(await o.textContent('#toast')), 'a folder without its number of files: it asks for it');
  await o.fill('#cp-parts [data-pi="1"] .cpp-n', '101CANON'); await o.fill('#cp-parts [data-pi="1"] .cpp-f', '240'); await o.fill('#cp-parts [data-pi="1"] .cpp-s', '24 GB');
  ok(await o.inputValue('#cp-ph') === '1240' && await o.inputValue('#cp-phs') === '64 GB' && /Total 1240 photos · 64 GB in 2 folders/.test(await o.textContent('#cp-ptot')), 'photos = 1000 + 240 = 1240, size 40 + 24 = 64 GB');
  await o.click('#cp-addpart'); ok((await o.$$('#cp-parts .cp-part')).length === 3, '＋ Another folder adds a row');
  await o.click('#cp-parts [data-pi="2"] .cpp-x'); ok((await o.$$('#cp-parts .cp-part')).length === 2, 'and Remove takes it away');
  await o.click('#cp-go');
  ok(/photos AND how many videos/.test(await o.textContent('#toast')), 'videos left empty: it asks for both');
  await o.fill('#cp-vd', '86'); await o.fill('#cp-vds', '210 GB');
  ok(/Total 1326 files · 274 GB/.test(await o.textContent('#cp-tot')), 'the total adds up as you type: 1326 files · 274 GB');
  await o.click('#cp-go'); await sleep(300);
  { const cp = [...T.card_copies.values()].find(x => x.card === K('C02').id && x.cycle === K('C02').cycle);
    ok(cp && cp.photos === 1240 && cp.videos === 86 && cp.photo_size === '64 GB' && cp.video_size === '210 GB' && cp.files === 1326 && cp.size_label === '274 GB', 'saved: 1240 photos (64 GB) + 86 videos (210 GB), 1326 files, 274 GB');
    ok(cp && cp.parts && cp.parts.map(p => p.name + ':' + p.files).join() === '100CANON:1000,101CANON:240', 'the two camera folders are saved with their files'); }
  await o.click('[data-c="' + K('C02').id + '"]');
  ok(/1240 photos \(64 GB\) \+ 86 videos \(210 GB\)/.test(await o.textContent('.sheet')), 'the card sheet shows photos and videos separately');
  await o.click('#k-close');
  { const k1 = [...T.card_uses.values()].find(u => u.card === K('C01').id); ok(k1 && k1.media === 'photo', '(a photo-only card kept the one-number form above)'); }
  await open(o, 'all'); await pick(o, 'C02'); await o.click('#sel-give');
  ok(/only one copy, backup not done yet/.test(await o.textContent('.sheet')), 'giving out a single-copy card shows a gentle warning');
  await o.click('#g-cx');
  // no backup needed (032): the admin marks C02 (one copy) as enough → green
  await open(o, 'all'); await o.click('[data-c="' + K('C02').id + '"]'); await o.waitForSelector('#k-nobk');
  await o.click('#k-nobk'); await o.fill('#nb-why', 'test shoot'); await o.click('#nb-copied'); await sleep(400);
  ok(K('C02').data === 'copied' && [...T.card_log.values()].some(l => l.card === K('C02').id && /No backup needed \(test shoot\)/.test(l.what)), '"No backup needed" turns C02 (single) into Copied ✓, with the reason in its history');
  K('C02').data = 'single';   // the rest of the story expects C02 with one copy
  // problems
  await o.click('[data-c="' + K('C04').id + '"]');
  ok(!(await o.$('#k-copy')), 'nothing to copy on an empty card');
  await o.click('#k-close');
  await open(s, 'mine'); await s.click('[data-c="' + K('C04').id + '"]'); await s.click('#k-prob'); await s.fill('#pb-n', 'read error'); await s.click('#pb-go'); await sleep(300);
  await s.click('[data-c="' + K('C04').id + '"]'); await s.click('#k-prob'); await s.click('#pb-go'); await sleep(300);
  ok(K('C04').condition === 'retired', 'two errors: C04 retired');
  ok(await s.$('[data-c="' + K('C04').id + '"].grey') && !(await s.$('[data-c="' + K('C04').id + '"] [data-sel]')), 'shown grey and cannot be given out');
  await shot(o, 'cards-all.png');

  // ── Clients → Past: old clients with the data copied, history and payments ──
  await o.goto(B + '/board.html'); await o.waitForSelector('#mh-desks .desk', { timeout: 20000 });
  await o.click('[data-desk="clients"]'); await o.click('#mh-desk [data-tile="clients"]'); await o.waitForSelector('[data-cltab="past"]', { timeout: 8000 }).catch(e => { console.log('ERRS', errs); throw e; });
  // a search on Coming up also finds past clients (22 Dec 2026, Ravi)
  ok(!(await o.isVisible('#cl-pastsec')) && (await o.$$eval('.cl-pastsr', r => r.filter(x => x.style.display !== 'none').length)) === 0, 'Coming up without a search: no past clients shown');
  await o.fill('#cl-q', 'verma'); await sleep(100);
  ok(await o.isVisible('#cl-pastsec') && (await o.$$eval('.cl-pastsr', r => r.filter(x => x.style.display !== 'none').map(x => x.textContent))).join().includes('Verma'), 'Coming up → search "verma": Verma (a past client) shows under Past clients');
  await o.fill('#cl-q', ''); await sleep(100);
  ok(!(await o.isVisible('#cl-pastsec')), '… and the search cleared hides them again');
  await o.click('[data-cltab="past"]'); await o.waitForSelector('.cl-past');
  const pastTxt = await o.textContent('#cl-list');
  ok(/Sharma/.test(pastTxt) && /Verma/.test(pastTxt) && !/Gupta/.test(pastTxt), 'Clients → Past lists the old clients (Sharma yesterday, Verma 40 days ago), not the coming ones');
  await o.fill('#cl-q', 'verma'); await sleep(100);
  ok((await o.$$eval('.cl-past', r => r.filter(x => x.style.display !== 'none').length)) === 1, 'search finds a past client');
  await o.fill('#cl-q', 'sharma'); await sleep(100);
  // a client opens its own page (18 Dec 2026): every button of that client is a tile there; windows come back to it
  await o.click('.cl-past:not([style*="none"])'); await o.waitForSelector('.cp-page #cp-tiles');
  ok(/Sharma/.test(await o.textContent('#cp-title')) && !!(await o.$('#cp-back')) && !!(await o.$('#cp-reload')) && !!(await o.$('#cp-close')), 'tapping a client opens the client\'s page (‹ Back, ↻, ✕)');
  await shot(o, 'client-page.png');
  { const vs = o.viewportSize(); await o.setViewportSize({ width: 390, height: 844 }); await sleep(300); await shot(o, 'client-page-phone.png'); await o.setViewportSize(vs); await sleep(200); }
  ok(await o.evaluate(() => ['data-full', 'data-after', 'data-book', 'data-make', 'data-data', 'data-hist', 'data-ren'].every(a => !!document.querySelector('.cp-page [' + a + ']'))), 'the client\'s page has the tiles: All details, After shoot, Package, Gmail, Data, History, Rename');
  await o.click('.cp-page [data-data]'); await o.waitForSelector('#dw-sum');
  ok(/M 5/.test(await o.textContent('#dw-body')), '"Data copied" shows where Sharma\'s footage was copied (M 5)');
  ok(await o.isVisible('#cp-sub-back') && /Clients › Sharma › Data/.test(await o.textContent('.cp-bar')), 'the window has ‹ / ↻ and says where you are (Clients › Sharma › Data)');
  await shot(o, 'clients-past.png');
  await o.click('#dw-back'); await o.waitForSelector('.cp-page #cp-tiles');
  ok(await o.isVisible('.cp-page'), 'the window\'s own Back returns to the client\'s page (not the list)');
  await o.click('.cp-page [data-data]'); await o.waitForSelector('#dw-sum'); await o.keyboard.press('Escape'); await o.waitForSelector('.cp-page #cp-tiles');
  ok(true, 'Esc on a window: back to the client\'s page');
  await o.keyboard.press('Escape'); await sleep(300);
  ok(await o.isVisible('.cp-page'), 'Esc on the client\'s page does not close it (only ✕ does)');
  await o.click('.cp-page [data-data]'); await o.waitForSelector('#dw-sum'); await o.evaluate(() => { window.__boardApi.closeModal(); }); await o.waitForSelector('.cp-page #cp-tiles');
  ok(true, 'a window closed any other way comes back to the client\'s page');
  await o.click('.cp-page [data-data]'); await o.waitForSelector('#dw-sum'); await o.click('#cp-sub-back'); await o.waitForSelector('.cp-page #cp-tiles');
  ok(true, '‹ on a window: back to the client\'s page');
  // All details of a past client (5 Dec 2026, Ravi: "I cant see couple details … after shoots are over"): the couple and the functions
  T.client_itinerary.set('w:sharma', { wedding_key: 'w:sharma', data: { couple: { bride: 'Neha Sharma', groom: 'Arjun Mehra' } }, updated_at: new Date().toISOString(), submitted_at: new Date().toISOString() });
  await o.click('#cp-reload'); await o.waitForFunction(() => /Neha Sharma/.test((document.querySelector('.cp-page .cp-meta') || {}).textContent || ''), null, { timeout: 8000 });
  ok(/Neha Sharma & Arjun Mehra/.test(await o.textContent('.cp-page .cp-meta')), '↻ reloads the client: the couple\'s names the client just gave show on the page');
  await o.click('.cp-page [data-full]'); await o.waitForSelector('#fd-body');
  ok(/Neha Sharma/.test(await o.textContent('#fd-couple')) && /Arjun Mehra/.test(await o.textContent('#fd-couple')) && /Past client/.test(await o.textContent('#fd-body')) && (await o.$$('#fd-body .fd-fn')).length >= 1, 'Past → All details: the couple\'s names and the functions of a past client');
  await o.click('#fd-back'); await o.waitForSelector('.cp-page #cp-tiles');
  // a past client gets a family Gmail too (24 Nov 2026, Ravi: "No option to add gmail for past clients?")
  await o.click('.cp-page [data-make]'); await o.waitForSelector('#cg-mails');
  await o.fill('#cg-mails', 'sharma.family@gmail.com'); await o.click('#cg-save');
  await o.waitForFunction(() => /Saved/.test((document.getElementById('sb-toast') || {}).textContent || ''), null, { timeout: 10000 });
  await o.waitForSelector('.cp-page [data-mails]');
  const shl = [...T.client_links.values()].find(l => /sharma/i.test(l.wedding_key));
  const shf = shl && T.client_feed.get(shl.wedding_key);
  ok(shl && shl.emails.join() === 'sharma.family@gmail.com' && /Gmails \(1\)/.test(await o.textContent('.cp-page')) && /Gmail added \(1\)/.test(await o.textContent('.cp-page')), 'Past → "Add client Gmail": the client of a past booking can now sign in (Gmails (1)), and Save comes back to the client\'s page');
  ok(shf && (shf.data.functions || []).length > 0, '… and their page gets their (past) functions, so photos & films and payments show');
  await o.click('#cp-back'); await o.waitForSelector('[data-cltab="past"]');
  ok(!(await o.$('.cp-page')) && await o.evaluate(() => !window.MUTOS_CLIENTS._cp()), '‹ on the client\'s page goes to the Clients list');
  // ── Rename a client (20 Nov 2026, Ravi): every shoot gets the new name, and what hangs on the old name moves with it ──
  await o.fill('#cl-q', 'verma'); await sleep(100);
  await o.click('.cl-past:not([style*="none"])'); await o.waitForSelector('.cp-page [data-ren]');
  await o.click('.cp-page [data-ren]'); await o.waitForSelector('#rn-name');
  ok(await o.inputValue('#rn-name') === 'Verma', 'Rename opens with the current name');
  await o.fill('#rn-name', 'Varma Family'); await o.click('#rn-go');
  await o.waitForFunction(() => /is now Varma Family/.test((document.getElementById('sb-toast') || {}).textContent || ''), null, { timeout: 10000 });
  const rn = (globalThis.__renames || [])[0] || {};
  const bw = await o.evaluate(() => window.__boardApi.state().events.map(e => e.wedding || '')); const evs = bw.filter(w => w === 'Varma Family');
  ok(rn.p_old === 'w:verma' && rn.p_new === 'w:varma family' && rn.p_title === 'Varma Family' && rn.p_events.length === evs.length && evs.length > 0, 'the database is asked to move w:verma → w:varma family, and all ' + evs.length + ' of its shoots say "Varma Family" on the board');
  ok(!bw.includes('Verma'), 'no shoot keeps the old name');
  ok([...T.client_log.values()].filter(l => l.kind === 'rename').length === evs.length, 'a History line on each of its shoots');
  await o.waitForFunction(() => /Varma Family/.test((document.getElementById('cp-title') || {}).textContent || ''), null, { timeout: 8000 });
  ok(true, 'after Rename the client\'s page stays open, under the new name');
  await o.click('#cp-close'); await sleep(300);
  ok(!(await o.$('.cp-page')) && await o.evaluate(() => !window.MUTOS_CLIENTS._cp()), '✕ closes the client');
  await o.evaluate(() => window.MUTOS_CLIENTS.open()); await o.waitForSelector('[data-cltab="past"]'); await o.click('[data-cltab="past"]'); await o.waitForSelector('.cl-past');
  ok(/Varma Family/.test(await o.textContent('#cl-list')) && !/>Verma</.test(await o.innerHTML('#cl-list')), 'the Past list shows Varma Family');

  // ── Settings → Logs (Excel): cards, drives and gear in plain words ──
  await o.waitForFunction(() => window.MUTOS_LOGS_XLSX && window.XLSX, null, { timeout: 15000 });
  const lx = await o.evaluate(async () => { const wb = await window.MUTOS_LOGS_XLSX(await window.mutosApp.client()); const j = n => window.XLSX.utils.sheet_to_json(wb.Sheets[n] || {}); return { names: wb.SheetNames, hand: j('Card handovers'), notes: j('Card notes (shoots)'), copies: j('Card copies'), now: j('Cards now'), dc: j('Drive contents') }; });
  ok(['About', 'Cards now', 'Card handovers', 'Card notes (shoots)', 'Card copies', 'Card history', 'Drives now', 'Drive contents', 'Drive handovers', 'Drive history', 'Gear log', 'Client history'].every(n => lx.names.includes(n)), 'the logs file has a tab for each: ' + lx.names.join(', '));
  ok(lx.hand.some(r => r.Card === 'C01' && r.From === 'Shrey' && r.To === 'Office' && r.Status === 'accepted'), 'handovers read in names: "C01 · Shrey → Office · accepted"');
  ok(lx.notes.some(r => r.Card === 'C02' && /Sharma Haldi/.test(r.Shoot)) && lx.copies.some(r => r.Card === 'C01' && r.Drive === 'M 5' && r.Files === 812), 'card notes and copies with shoot, drive and files');
  ok(lx.now.some(r => r.Card === 'C01' && r.With) && lx.dc.some(r => r.Drive === 'M 5' && /from card C01/.test(r.Note)), 'where every card is now, and what is on each drive');
  ok(await o.evaluate(() => typeof window.MUTOS_APP.downloadLogs === 'function'), 'Settings → "Logs (Excel)" is wired');

  // ── the gear manager (Gear desk login, on People) is given a card: banner on his Gear desk + My cards door ──
  const free = [...T.cards.values()].find(k => !k.holder && k.condition === 'ok' && k.data !== 'hold');
  ok(!rpc('card_give', { p_cards: [free.id], p_to: P.Raju, p_note: 'for the Gupta shoot' }, OWNER).error, 'owner gives ' + free.code + ' to Raju (gear manager)');
  const g = await phone(GEARM);
  await g.goto(B + '/'); await g.waitForURL('**/gear.html'); await g.waitForSelector('#gear-inbox .ibx-i', { timeout: 15000 });
  ok((await g.textContent('#gear-inbox')).includes(free.code), 'gear manager: the handover banner on his Gear desk shows ' + free.code);
  await g.click('#gear-inbox .ibx-a .y'); await g.waitForFunction(() => !document.querySelector('#gear-inbox .ibx-i'));
  ok(T.cards.get(free.id).holder === P.Raju, '"I have it ✓" on the banner: the card is now with him');
  await g.waitForFunction(() => /1 card with you/.test((document.getElementById('my-cards') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  ok(/1 card with you/.test(await g.textContent('#gear-cards')), 'My cards door: "1 card with you"');
  await g.click('#my-cards'); await g.waitForURL('**/cards.html'); await g.waitForFunction(() => !/Loading/.test(document.getElementById('sub').textContent));
  ok((await g.textContent('body')).includes(free.code), 'it opens the Cards page with his card');
  await shot(g, 'gear-cards.png');

  // ── where is the client's data (Clients desk → Client data) ──
  T.drive_items.set('old1', { id: 'old1', drive: m5.id, wedding_key: null, title: 'Sharma Engagement raw (from the drive sheet)', what: 'raw', note: null, removed_at: null });
  await o.goto(B + '/board.html'); await o.waitForSelector('[data-desk="clients"]', { timeout: 20000 });
  await o.click('[data-desk="clients"]'); await o.click('[data-tile="clientdata"]'); await o.waitForSelector('#fd-q');
  await o.fill('#fd-q', 'sharma'); await o.click('[data-dw]'); await o.waitForSelector('#dw-sum');
  const dw = await o.textContent('#dw-body');
  ok(/No backup of Sharma · Haldi \([^)]*candid\) · C02 \(M 5\)/.test(dw) && !/C01 \(M 5\)/.test(dw) && !/✓ raw \+ backup/.test(dw) && /needs? attention/.test(dw), 'the cine card (C02) has only one copy: "⚠ No backup" on Haldi');
  ok(/Haldi/.test(dw) && /Raw · M 5/.test(dw) && /Backup · Dibba 2/.test(dw) && /812 files/.test(dw), 'Client data → Sharma: Haldi has raw on M 5 and a backup on Dibba 2 (with the folder and file count)');
  ok(/Other data for Sharma/.test(dw) && /from the drive sheet/.test(dw), 'lines typed before the app (no wedding link) are found by the name');
  ok(/in the office/.test(dw), '… and it says where each drive is right now');
  await shot(o, 'client-data.png');
  // each line opens its drive at that folder (20 Nov 2026, Ravi: "I am not given any link to navigate to that folder in the drive")
  { const hrefs = await o.$$eval('#dw-body a.dw-open', as => as.map(a => a.getAttribute('href')));
    ok(hrefs.length >= 3 && hrefs.includes('desk.html?tab=drives&drive=' + encodeURIComponent(m5.id) + '&item=old1') && !(await o.$('.dw-pick')), 'Client data: every line has "Open in drive ›" (Work desk → Drives at that line); no tick boxes'); }
  // ── who received it, and the client's history (admin / manager only) ──
  ok([...T.card_log.values()].some(l => /^Ravi \(admin\) received C01 for the office from Shrey/.test(l.what)), 'the card log says Ravi (admin) received C01 for the office');
  await o.click('#dw-hist'); await o.waitForSelector('.hw-row');
  const hw = await o.textContent('#hw-body');
  ok(/Card used/.test(hw) && /Received/.test(hw) && /Ravi \(admin\) received C01 for the office from Shrey/.test(hw) && /Copied to M 5/.test(hw) && /Haldi/.test(hw), 'Clients → Data → History: Sharma\'s card lines (used, received by Ravi (admin), copied)');
  await shot(o, 'client-history.png');
  ok(!handleRead(SHREY, 'client_log').length && !handleRead(SUP, 'client_log').length && handleRead(OWNER, 'client_log').length > 0, 'only the admin and the manager can read the client history');
  // ── the admin moves C01's note to another client (Gupta Mehndi) ──
  await open(o, 'all'); await o.click('[data-c="' + K('C01').id + '"]'); await o.waitForSelector('[data-mvu]');
  await o.click('[data-mvu]'); await o.waitForSelector('#mv-pick .pk-row');
  await o.fill('#pk-q', 'gupta'); await sleep(100); await o.click('#mv-pick .pk-row');
  await o.click('#mv-go'); ok(/Write why/.test(await o.textContent('#toast')), 'moving needs a reason');
  await o.fill('#mv-why', 'team wrote the wrong client'); await o.click('#mv-go'); await o.waitForSelector('.sheet [data-mvu]');
  const u1 = [...T.card_uses.values()].find(u => u.card === K('C01').id && u.used);
  ok(u1.event_id === 'ev-gupta' && u1.shoot === 'Gupta Mehndi', 'C01\'s note now says Gupta Mehndi');
  ok([...T.drive_items.values()].filter(i => /from card C01/.test(i.note || '')).every(i => i.title === 'Gupta · Mehndi (Photo candid)' && i.wedding_key === 'w:gupta'), 'the M 5 and Dibba 2 lines follow (Gupta · Mehndi, w:gupta)');
  ok([...T.client_log.values()].some(l => l.event_id === ev.id && /moved from Sharma Haldi to Gupta Mehndi by Ravi \(admin\)/.test(l.what)) && [...T.client_log.values()].some(l => l.event_id === 'ev-gupta'), 'both clients\' history get the move');
  ok(rpc('card_use_edit', { p_use: u1.id, p_event: ev.id, p_shoot: 'Sharma Haldi', p_why: 'x' }, SUP).error && rpc('card_use_edit', { p_use: u1.id, p_event: ev.id, p_shoot: 'Sharma Haldi', p_why: 'x' }, SHREY).error, 'the supervisor and the team cannot move notes');
  await shot(o, 'card-moved.png');
  await o.click('#k-close');

  // ── filters: Free and Copied (18 Nov 2026) ──
  await open(o, 'all'); await o.click('#tab-all [data-f="copied"]');
  const cpd = await o.$$eval('#tab-all .crow[data-c]', l => l.map(x => x.dataset.c));
  ok(cpd.length === [...T.cards.values()].filter(k => k.data === 'copied' && k.condition === 'ok').length && cpd.every(id => [...T.cards.values()].find(k => k.id === id).data === 'copied'), 'All cards → Copied ✓ shows exactly the copied cards (' + cpd.length + ')');
  await o.click('#tab-all [data-f="free"]');
  const fr = await o.$$eval('#tab-all .crow[data-c]', l => l.map(x => x.dataset.c));
  ok(fr.every(id => { const k = [...T.cards.values()].find(x => x.id === id); return k.data === 'empty' && !k.holder && k.condition === 'ok'; }), 'Free shows only empty cards in the office (' + fr.length + ')');
  await o.click('#tab-all [data-f="all"]');
  // ── photos of the cards (026 + worker/photos.js: on the studio's Google Drive) ──
  photoUser = OWNER;
  await open(o, 'all'); await o.click('[data-c="' + K('C03').id + '"]'); await o.waitForSelector('#k-phin', { state: 'attached' });
  await o.setInputFiles('#k-phin', [{ name: 'c03.png', mimeType: 'image/png', buffer: PNG }, { name: 'c03b.png', mimeType: 'image/png', buffer: PNG }]);
  for (let i = 0; i < 40 && [...T.uploads.values()].filter(x => x.cards.includes(K('C03').id)).length < 2; i++) await sleep(150);
  const up3 = [...T.uploads.values()].filter(x => x.cards.includes(K('C03').id));
  ok(up3.length === 2 && up3.every(x => x.mime === 'image/jpeg' && x.thumb_id), 'card sheet → Add photos: two photos of C03 go to Drive (as JPEG, each with a small copy)');
  await o.waitForSelector('#k-phs img[data-pid].pid-ok');
  ok((await o.$$('#k-phs img[data-pid]')).length === 2 && /^blob:/.test(await o.getAttribute('#k-phs img[data-pid]', 'src')), 'the card shows them (loaded through the app, not a public link)');
  await o.click('#k-phs [data-phi="0"]'); await o.waitForSelector('#photo-view #pv-img[src^="blob:"]');
  ok(/1 of 2/.test(await o.textContent('#photo-view')), 'tap → full-screen, ‹ › between the photos');
  await shot(o, 'card-photos.png');
  await o.click('#photo-view [data-x="close"]');
  await o.click('#k-phs [data-phx]'); await o.waitForFunction(() => document.querySelectorAll('#k-phs img[data-pid]').length === 1);
  ok([...T.uploads.values()].filter(x => x.cards.includes(K('C03').id) && !x.removed_at).length === 1, 'the admin can take a photo off the card');
  await o.click('#k-close');
  // notes with photos (the admin writes for a card in the office)
  const sk = [...T.cards.values()].find(k => k.condition === 'ok' && k.code !== 'C03' && !k.holder && ![...T.card_moves.values()].some(m => m.card === k.id && m.status === 'pending'));
  await open(o, 'all'); await o.click('[data-c="' + sk.id + '"]'); await o.waitForSelector('#k-note'); await o.click('#k-note'); await o.waitForSelector('#n-photos', { state: 'attached' });
  await o.setInputFiles('#n-photos', [{ name: 'a.png', mimeType: 'image/png', buffer: PNG }]);
  ok(/1 photo picked/.test(await o.textContent('#n-phn')), 'notes form: "1 photo picked"');
  await o.click('#n-unused');
  for (let i = 0; i < 40 && ![...T.uploads.values()].some(x => x.cards[0] === sk.id); i++) await sleep(150);
  const su = [...T.uploads.values()].find(x => x.cards[0] === sk.id);
  ok(su && su.note === 'Not used' && su.by_person === P.Ravi, 'saving the notes uploads the photo for ' + sk.code + ' too');
  ok(!handleRead(GEARM, 'uploads').length || !!personOf(GEARM), 'card photos are only for the card desk and people on People');

  Object.assign(K('C01'), { data: 'copied', holder: null, data_since: new Date().toISOString() }); // a copied card back in the office
  { const id = uid(); T.card_uses.set(id, { id, card: K('C01').id, cycle: K('C01').cycle, used: true, shoot: 'Gupta Mehndi', event_id: 'ev-gupta', media: 'photo', style: 'candid', at: new Date().toISOString() }); }
  // used again after it was copied (no handover, no note): "Used again" → red, new round, same shoot carried over
  await o.goto(o.url().split('?')[0]); await open(o, 'all'); await o.click('[data-c="' + K('C01').id + '"]'); await o.waitForSelector('#k-reuse');
  { const c0 = K('C01').cycle; await o.click('#k-reuse'); await o.waitForFunction(() => !document.querySelector('.sheet-bg'));
    ok(K('C01').data === 'hold' && K('C01').cycle === c0 + 1 && [...T.card_uses.values()].some(u => u.card === K('C01').id && u.cycle === c0 + 1 ), '"Used again": C01 red (do not format), new round, the last note carried over'); }
  // the copy of the new footage → first copy of the new round; then a "backup" with other numbers offers "New footage"
  await open(o, 'copy'); await o.click('[data-c="' + K('C01').id + '"]'); await o.click('#k-copy');
  await o.fill('#cp-drive', 'M 5'); await o.fill('#cp-folder', 'Sharma/Haldi/Candid 2'); await o.fill('#cp-files', '300'); await o.fill('#cp-size', '40 GB'); await o.click('#cp-go'); await o.waitForFunction(() => !document.querySelector('.sheet-bg'));
  ok(K('C01').data === 'single', 'new footage copied: amber');
  await o.click('#tab-copy [data-c="' + K('C01').id + '"]').catch(async () => { await open(o, 'copy'); await o.click('[data-c="' + K('C01').id + '"]'); });
  await o.click('#k-copy'); await o.fill('#cp-drive', 'M 5'); await o.fill('#cp-folder', 'Sharma/Haldi/Candid 3'); await o.fill('#cp-files', '120'); await o.fill('#cp-size', '15 GB');
  ok(await o.isVisible('#cp-new') && await o.isDisabled('#cp-go'), 'shot even more and copied again: it does not tally, "New footage" is offered');
  { const c1 = K('C01').cycle; await o.click('#cp-new'); await o.waitForFunction(() => !document.querySelector('.sheet-bg'));
    const cp = [...T.card_copies.values()].filter(x => x.card === K('C01').id && x.cycle === c1 + 1);
    ok(K('C01').cycle === c1 + 1 && K('C01').data === 'single' && cp.length === 1 && !cp[0].backup && cp[0].drive === m5.id, '"New footage": a new round, the copy is its FIRST copy (amber, may even be on the same drive), never a backup'); }

  ok(errs.length === 0, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await b.close(); server.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
