// End-to-end test of the new Muto's app parts: client itinerary links and attendance & salary.
// Fake Supabase in the test runner with simplified copies of supabase/004_studio.sql's rules (the real rules are tested in tests/rls_studio.sql).
// Run: node tests/studio.test.js <dir with events/, shooters/, gear/ JSON exports>
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { chromium } = require('playwright');
const ROOT = path.resolve(__dirname, '..', 'public'), DATA = process.argv[2], SHOTS = process.env.SHOTS || '.';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const OWNER = 'owner.test@gmail.com', STAFF = 'office.staff@gmail.com', ACC = 'accounts@gmail.com', KIOSK = 'office.screen@gmail.com', CREWE = 'crew.emp@gmail.com';
const OFFICE = { latitude: 26.8467, longitude: 80.9462 }, FAR = { latitude: 26.90, longitude: 81.00 }, CODE = '482913';
const pad = n => String(n).padStart(2, '0');
const istDay = (o = 0) => new Date(Date.now() + 330 * 60000 + o * 864e5).toISOString().slice(0, 10);
const T = {}; ['docs', 'members', 'crew_feed', 'crew_away', 'crew_status', 'gear_feed', 'gear_log', 'push_subs', 'client_links', 'client_feed', 'client_itinerary', 'employees', 'att_settings', 'att_punch', 'att_requests', 'holidays', 'payroll_runs', 'payslips', 'att_log', 'people', 'people_private', 'work_jobs', 'work_reports', 'drives', 'drive_items', 'drive_moves', 'drive_log', 'packages', 'bookings', 'booking_payments', 'salary_history', 'client_deliveries', 'client_pay_claims', 'phone_changes', 'team_photos', 'bank_accounts', 'money_txns', 'client_requests', 'salary_payments', 'after_defaults', 'client_priority', 'client_visits', 'att_marks'].forEach(t => { T[t] = new Map(); });
const BILLS = {}, BILLDOCS = {};
T.bank_accounts.set('acc-hdfc', { id: 'acc-hdfc', name: 'HDFC Current', kind: 'bank', active: true, sort: 0 }); T.bank_accounts.set('acc-cash', { id: 'acc-cash', name: 'Cash', kind: 'cash', active: true, sort: 1 });
const KEY = { client_priority: r => r.wedding_key, docs: r => r.collection + '/' + r.id, members: r => r.email, crew_feed: r => r.person_key, client_links: r => r.wedding_key, client_feed: r => r.wedding_key, client_itinerary: r => r.wedding_key, employees: r => r.email, att_settings: r => String(r.id), payroll_runs: r => r.month, payslips: r => r.month + '|' + r.email, crew_status: r => r.person_key + '|' + r.event_id, people_private: r => r.person, bookings: r => r.wedding_key, salary_history: r => r.person + '|' + r.month };
const keyOf = (t, r) => (KEY[t] || (r => r.id))(r);
let seq = 1; const newId = () => 'id' + (seq++);
T.att_settings.set('1', { id: 1, office_lat: null, office_lng: null, radius_m: 150, code_on: true, late_night_min: 120 });
const role = e => (T.members.get(e) || {}).role || null;
const isOwner = e => role(e) === 'owner', staff = e => ['owner', 'manager'].includes(role(e)), payroll = e => ['owner', 'accountant', 'manager'].includes(role(e)); // 065: managers too
const pkOf = e => (T.members.get(e) || {}).person_key;
const keeper = e => { const p = [...T.people.values()].find(x => e && x.email === e && x.active); return !!(p && (p.skills || []).includes('data')); };
const canDrive = (e, id) => staff(e) || ((T.drives.get(id) || {}).holder && T.drives.get(id).holder === myPerson(e)); // 016: the keeper only hands over
const pname = id => id ? (T.people.get(id) || {}).name : 'the office';
const dlog = (drive, e, what) => { const id = newId(); T.drive_log.set(id, { id, drive, by_email: e, at: new Date().toISOString(), what }); };
const myPerson = e => { const p = [...T.people.values()].find(x => e && x.email === e && x.active); return p ? p.id : null; };
function canSee(t, r, e) {
  if (!e) return false;
  if (t === 'docs' || t.startsWith('client_') || t === 'gear_feed') return staff(e) || (t === 'gear_feed' && role(e) === 'gear');
  if (t === 'members') return r.email === e || isOwner(e);
  if (t === 'crew_feed') return staff(e) || role(e) === 'accountant' || r.person_key === pkOf(e);
  if (['employees', 'att_punch', 'att_requests', 'payslips', 'salary_payments', 'att_marks'].includes(t)) return r.email === e || payroll(e);
  if (t === 'payroll_runs' || t === 'att_log') return payroll(e);
  if (t === 'att_settings' || t === 'holidays') return true;
  if (t === 'team_photos') return staff(e) || r.by_email === e || r.status === 'approved';
  // same rules as 007_work_desk.sql
  if (t === 'people') return staff(e) || payroll(e) || r.id === myPerson(e);
  if (t === 'people_private') return ['owner', 'accountant'].includes(role(e)) || r.person === myPerson(e); // 065 keeps managers out
  if (t === 'work_jobs') return staff(e) || (r.assignee && r.assignee === myPerson(e));
  if (t === 'work_reports') return staff(e) || r.person === myPerson(e);
  // same rules as 008_drives.sql
  if (t === 'drives' || t === 'drive_items' || t === 'drive_log') return staff(e) || !!myPerson(e);
  if (['packages', 'bookings', 'booking_payments'].includes(t)) return staff(e) || payroll(e);
  if (t === 'salary_history') return payroll(e) || r.person === myPerson(e);
  if (t === 'drive_moves') return staff(e) || keeper(e) || r.from_person === myPerson(e) || r.to_person === myPerson(e) || r.given_by === e;
  return staff(e);
}
function canWrite(t, r, e) {
  if (!e) return false;
  if (t === 'members') return isOwner(e) && r.role !== 'owner';
  if (t === 'docs' || t === 'crew_feed' || t === 'client_links' || t === 'client_feed' || t === 'client_itinerary') return staff(e);
  if (t === 'holidays') return staff(e); // 065
  if (['employees', 'att_settings', 'payslips', 'att_punch'].includes(t)) return isOwner(e);
  if (t === 'payroll_runs') return payroll(e);
  if (t === 'att_marks') return false; // 084: only through att_mark_day
  if (t === 'salary_payments') return false; // 066: only through salary_paid_add / salary_paid_cancel
  if (t === 'att_requests') return true;
  if (t === 'people') return staff(e);
  if (t === 'people_private') return isOwner(e) || r.person === myPerson(e);
  if (t === 'drives') return staff(e); // 016: drive details only by the owner and manager
  if (t === 'drive_items') return canDrive(e, r.drive);
  if (['packages', 'bookings', 'booking_payments'].includes(t)) return staff(e);
  if (t === 'salary_history') return isOwner(e);
  if (t === 'drive_moves' || t === 'drive_log') return false;
  if (t === 'client_pay_claims') return false;   // 035: only through client_pay_claim / client_pay_decide
  if (t === 'client_deliveries') { if (!staff(e)) return false; if (r.link && !/^https?:\/\//i.test(r.link)) return false; r.id = r.id || crypto.randomUUID(); r.updated_by = e; r.updated_at = new Date().toISOString(); r.created_at = r.created_at || r.updated_at; return true; }
  if (t === 'work_jobs' || t === 'work_reports') return staff(e) || (t === 'work_jobs' ? r.assignee && r.assignee === myPerson(e) : r.person === myPerson(e));
  return staff(e);
}
const match = (r, f) => f.every(([op, c, v]) => op === 'not' ? !(v[0] === 'is' ? (r[c] ?? null) === v[1] : r[c] === v[1]) : op === 'ilike' ? String(r[c] ?? '').toLowerCase().includes(String(v).replace(/%/g, '').toLowerCase()) : op === 'is' ? (r[c] ?? null) === v : op === 'eq' ? r[c] === v : op === 'gte' ? String(r[c] ?? '') >= v : op === 'lte' ? String(r[c] ?? '') <= v : v.includes(r[c]));
const err = m => ({ data: null, error: { message: m } });
// same rules as the triggers in 004_studio.sql
function before(t, r, old, e) {
  if (t === 'att_requests' && !old && !isOwner(e)) {
    r.email = e; r.status = 'pending'; r.recovered = 0; r.id = r.id || newId(); r.created_at = new Date().toISOString();
    const emp = T.employees.get(e); if (!emp || !emp.active) return 'You are not on the employee list.';
    if (r.kind === 'advance') { const open = [...T.att_requests.values()].filter(x => x.email === e && x.kind === 'advance' && x.status !== 'declined').reduce((s, x) => s + x.amount - x.recovered, 0); if (open + r.amount > emp.monthly_salary) return 'Advances can be up to one month\'s salary.'; }
  }
  if (t === 'att_requests' && old) {
    if (!isOwner(e)) { // 065: a manager approves / declines leave and corrections, not advances, not his own
      if (role(e) !== 'manager') return 'Only the admin or a manager can decide requests.';
      if (old.kind === 'advance') return 'Only Ravi decides advances.';
      if (old.email === e) return 'You cannot decide your own request. Ask Ravi.';
      if (old.status !== 'pending') return 'This request is already decided.';
    }
    if (r.kind === 'fix' && r.status === 'approved' && old.status !== 'approved') T.att_punch.set('p' + seq, { id: 'p' + (seq++), email: r.email, day: r.day, kind: r.fix_kind, at: new Date(r.day + 'T' + r.fix_time + ':00+05:30').toISOString(), by_fix: true });
  }
  if (t === 'payroll_runs') { if (old && old.status === 'locked') return 'This month is locked.'; if (r.status === 'locked' && !isOwner(e)) return 'Only the admin can lock a month.'; if (r.status === 'locked') r.locked_at = new Date().toISOString(); }
  if (t === 'att_settings' && old && old.code_on !== r.code_on) T.att_log.set(newId(), { id: newId(), at: new Date().toISOString(), by_email: e, what: 'Office code check turned ' + (r.code_on ? 'ON' : 'OFF') });
  if (t === 'holidays') { r.id = r.id || newId(); r.ask_in = r.ask_in || []; }
  if (t === 'people') {
    if (!old && !r.code) r.code = 'M' + String(Math.max(0, ...[...T.people.values()].map(x => Number(x.code.slice(1)))) + 1).padStart(3, '0');
    if (old && r.code !== old.code) return 'The employee code cannot change.';
    if (r.email && (r.email !== r.email.toLowerCase() || [...T.people.values()].some(x => x.email === r.email && x.id !== r.id))) return 'duplicate or bad email';
    r.id = r.id || crypto.randomUUID(); r.name = String(r.name).trim(); r.active = r.active !== false; r.skills = r.skills || []; r.crew_keys = r.crew_keys || [];
  }
  if (t === 'people_private' && r.id_last4 && !/^[0-9A-Za-z]{4}$/.test(r.id_last4)) return 'check constraint id_last4';
  if (t === 'work_jobs') {
    const now = new Date().toISOString();
    if (!old) Object.assign(r, Object.assign({ id: r.id || crypto.randomUUID(), status: 'todo', progress: 0, count_done: 0, count_total: null, round: 1, event_ids: [], created_by: e, created_at: now }, r));
    let undo = false;   // 027: undo your own last status change within 24 h
    if (old && !staff(e)) {
      undo = r.status !== old.status && r.status === old.prev_status && old.status_by === e && Date.now() - Date.parse(old.status_at || 0) < 864e5 && ['todo', 'editing', 'changes'].includes(old.prev_status) && ['editing', 'rendered'].includes(old.status);
      for (const k of ['wedding_key', 'wedding_title', 'wedding_date', 'fn_label', 'kind', 'title', 'assignee', 'due', 'round', 'count_total', 'created_by']) if ((r[k] ?? null) !== (old[k] ?? null)) return 'Only the studio can change who does a job, its due date or what it is.';
      if (r.status !== old.status && !undo && !(['editing', 'rendered'].includes(r.status) && ['todo', 'editing', 'rendered', 'changes'].includes(old.status))) return 'You can mark a job as Editing or Rendered.';
    } else if (old && r.status === 'changes' && old.status !== 'changes' && r.round === old.round) r.round = old.round + 1;
    if (old && r.status !== old.status) { if (undo) { r.prev_status = null; r.status_by = null; r.status_at = null; if (r.status === 'todo') r.started_at = null; } else { r.prev_status = old.status; r.status_by = e; r.status_at = now; } }
    else if (old) { r.prev_status = old.prev_status; r.status_by = old.status_by; r.status_at = old.status_at; }
    if (r.status === 'rendered' && !['top', 'lr', 'album_sel'].includes(r.kind)) r.progress = 100;
    if (['editing', 'rendered'].includes(r.status) && !r.started_at) r.started_at = now;
    if (r.status === 'final' && (!old || old.status !== 'final')) r.done_at = now;
    if (r.status !== 'final') r.done_at = null;
  }
  if (t === 'drives') {
    r.id = r.id || crypto.randomUUID(); r.name = String(r.name).trim(); r.status = r.status || 'in_use'; r.kind = r.kind || 'HDD'; r.owner_type = r.owner_type || 'studio';
    if ([...T.drives.values()].some(x => x.id !== r.id && x.name.toLowerCase() === r.name.toLowerCase())) return 'duplicate key value violates unique constraint "drives_name_uq"';
    if (old && (r.holder ?? null) !== (old.holder ?? null)) return 'A drive changes hands only by giving it in the app and the other person accepting.';
    if (!old) { r.holder = r.holder || null; dlog(r.id, e, 'Added to the register'); } else if (r.cleaned_on !== old.cleaned_on) dlog(r.id, e, 'Cleaned on ' + r.cleaned_on + (r.free_label ? ', free ' + r.free_label : ''));
  }
  if (t === 'packages') { r.id = r.id || crypto.randomUUID(); r.items = r.items || []; r.active = r.active !== false; }
  if (t === 'booking_payments') { if (old) return 'permission denied'; r.id = r.id || crypto.randomUUID(); r.by_email = e; r.paid_on = r.paid_on || istDay(); if (!(r.amount > 0)) return 'amount'; }
  if (t === 'drive_items') {
    if (!old) { Object.assign(r, { id: r.id || crypto.randomUUID(), added_by: e, added_at: new Date().toISOString(), removed_at: null, removed_why: null, moved_to: null }); dlog(r.drive, e, 'Data added: ' + r.title); }
    else { if (old.removed_at && !r.removed_at) return 'Removed data stays in the history'; if (r.drive !== old.drive) return 'Use Move'; if (r.removed_at && !old.removed_at) { r.removed_why = r.removed_why || 'cleaned'; dlog(r.drive, e, 'Data removed (' + r.removed_why + '): ' + r.title); } }
  }
  if (t === 'work_reports') {
    if (old) return 'permission denied for table work_reports';
    r.id = r.id || crypto.randomUUID(); r.day = r.day || istDay(); r.by_email = e; r.at = new Date().toISOString();
    if (!staff(e)) {
      if (r.person !== myPerson(e)) return 'You can only write your own report.';
      if (r.day < istDay(-1) || r.day > istDay()) return 'Reports are for today (or yesterday, if you forgot).';
      if (r.job && !((T.work_jobs.get(r.job) || {}).assignee === r.person)) return 'That job is not yours.';
    }
    if (!r.job && !String(r.note || '').trim()) return 'Write what you worked on.';
  }
  return null;
}
// same sums as booking_summary() in 009_bookings.sql
function bookingSummary(key) {
  const b = T.bookings.get(key); if (!b) return null;
  const today = istDay(), plus = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const paid = [...T.booking_payments.values()].filter(p => p.wedding_key === key).reduce((s, p) => s + Number(p.amount), 0);
  const plan = (b.plan || []).slice().sort((x, y) => x.due.localeCompare(y.due));
  const dueNow = plan.filter(x => x.due <= today).reduce((s, x) => s + x.amount, 0), late = plan.filter(x => plus(x.due, b.grace_days) < today).reduce((s, x) => s + x.amount, 0);
  let upto = 0, nxt = null; for (const x of plan) { upto += x.amount; if (upto > paid) { nxt = x; break; } }
  return { package: b.package_name, items: b.items, total: b.total, paid, pending: Math.max(b.total - paid, 0), due_now: Math.max(dueNow - paid, 0), next_label: nxt && nxt.label, next_due: nxt && nxt.due, next_amount: nxt ? Math.min(nxt.amount, Math.max(b.total - paid, 0)) : null, hold_deliveries: b.lock_on && late - paid > 0, overdue: Math.max(late - paid, 0) };
}
function rpc(fn, a, e) {
  // same rules as 005_client_login.sql
  if (fn.startsWith('client_') && !e) return { data: null, error: { message: 'permission denied for function ' + fn, code: '42501' } };
  // 043: the studio's view of a client's money (package + the client's bills in the Sales desk; BILLS = what the Sales desk would say)
  if (fn === 'client_priority_set') {   // 075
    if (!staff(e)) return { data: { error: 'Only the admin or a manager can change the priority.' }, error: null };
    if (new Set(a.p_keys).size !== a.p_keys.length) return { data: { error: 'A client is listed twice.' }, error: null };
    a.p_keys.forEach((k, i) => T.client_priority.set(k, { wedding_key: k, rank: i + 1 })); return { data: { ok: true }, error: null };
  }
  // 074: a job typed in Jobs that is not in the client's After shoot goes there too
  if (fn === 'job_add_delivery') {
    if (!staff(e)) return { data: { error: 'Only the admin or a manager.' }, error: null };
    const ex = [...T.client_deliveries.values()].find(d => d.wedding_key === a.p_key && d.title.toLowerCase() === String(a.p_title).trim().toLowerCase());
    if (ex) return { data: ex, error: null };
    const id = crypto.randomUUID(), d = { id, wedding_key: a.p_key, kind: 'job', title: String(a.p_title).trim(), status: 'waiting', sort: 99, link: null, note: null, hidden: a.p_show === false };
    T.client_deliveries.set(id, d); return { data: d, error: null };
  }
  if (fn === 'client_money') {
    if (!staff(e)) return { data: { error: 'Only the admin or the manager can see this.' }, error: null };
    const k = a.p_key, b = T.bookings.get(k), pp = [...T.booking_payments.values()].filter(p => p.wedding_key === k).reduce((n, p) => n + Number(p.amount), 0), bl = BILLS[k] || { total: 0, paid: 0, bills: 0, parties: [] };
    const pkOpen = !!(b && b.total > 0 && pp >= b.total * 0.9), blOpen = bl.total > 0 && bl.paid >= bl.total * 0.9, l = T.client_links.get(k), man = l && l.deliveries_open != null ? l.deliveries_open : null;
    const src = blOpen ? 'bills' : pkOpen ? 'package' : bl.total > 0 ? 'bills' : b ? 'package' : null;
    return { data: { open: man != null ? man : pkOpen || blOpen, by_hand: man != null, source: src, total: src === 'bills' ? bl.total : src === 'package' ? b.total : 0, paid: src === 'bills' ? bl.paid : src === 'package' ? pp : 0, bills: bl.bills, bills_total: bl.total, bills_paid: bl.paid, parties: bl.parties }, error: null };
  }
  // after the shoot: same rules as 035_after_shoot.sql
  if (['client_after', 'client_pay_claim', 'client_pay_decide', 'client_deliveries_set_open'].includes(fn)) {
    const paidOf = k => [...T.booking_payments.values()].filter(p => p.wedding_key === k).reduce((n, p) => n + Number(p.amount), 0);
    const openOf = k => { const l = T.client_links.get(k); if (l && l.deliveries_open != null) return l.deliveries_open; const b = T.bookings.get(k); return !!(b && b.total > 0 && paidOf(k) >= b.total * 0.9); };
    if (fn === 'client_pay_decide') {
      if (!staff(e)) return { data: { error: 'Only the admin or the manager can approve a payment.' }, error: null };
      const x = T.client_pay_claims.get(a.p_claim); if (!x) return { data: { error: 'Unknown payment.' }, error: null };
      if (x.status !== 'pending') return { data: { error: 'Already ' + x.status + '.' }, error: null };
      let txn = null;   // 042: with an account it is also a Payment In on the Sales desk (one package payment either way)
      if (a.p_approve && a.p_account !== undefined && a.p_account !== null) { if (!T.bank_accounts.has(a.p_account)) return { data: { error: 'Pick the account the money came into.' }, error: null }; txn = 'IN-' + (231 + T.money_txns.size); T.money_txns.set(txn, { id: txn, number: txn, kind: 'in', amount: a.p_amount || x.amount, account: a.p_account }); }
      if (a.p_approve) { const id = crypto.randomUUID(), amt = a.p_amount || x.amount; T.booking_payments.set(id, { id, wedding_key: x.wedding_key, amount: amt, paid_on: x.paid_on, mode: x.mode, note: 'Family reported' + (txn ? ' · ' + txn : '') + (x.upi_ref ? ' · ref ' + x.upi_ref : ''), by_email: e, at: new Date().toISOString() }); Object.assign(x, { status: 'approved', decided_by: e, payment: id, txn }); }
      else { if (!a.p_why || a.p_why.trim().length < 3) return { data: { error: 'Write why, so the family knows.' }, error: null }; Object.assign(x, { status: 'rejected', decided_by: e, why: a.p_why }); }
      return { data: { ok: true, open: openOf(x.wedding_key), txn }, error: null };
    }
    if (fn === 'client_deliveries_set_open') { if (!staff(e)) return { data: { error: 'Only the admin or the manager can do this.' }, error: null }; const l = T.client_links.get(a.p_key); if (!l) return { data: { error: 'Add the family\'s Gmail first.' }, error: null }; l.deliveries_open = a.p_open; return { data: { ok: true, open: openOf(a.p_key) }, error: null }; }
    const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active); if (!l) return { data: { error: 'This page is not active.' }, error: null };
    const fam = l.emails.includes(e), k = l.wedding_key, b = T.bookings.get(k);
    if (fn === 'client_after') {
      if (!fam && !staff(e) && role(e) !== 'supervisor') return { data: { error: 'Only the family\'s registered Gmail can see this.' }, error: null };
      const open = openOf(k), paid = paidOf(k);
      return { data: { open, total: b ? b.total : 0, paid, need: b && b.total > 0 ? Math.max(Math.ceil(b.total * 0.9) - paid, 0) : null, can_claim: fam && !!b,
        deliveries: [...T.client_deliveries.values()].filter(d => d.wedding_key === k).sort((x, y) => x.sort - y.sort).map(d => ({ id: d.id, title: d.title, kind: d.kind, status: d.status, note: d.note, has_link: !!d.link, expires_on: d.expires_on || null, expired: !!(d.expires_on && d.expires_on < istDay()), link: !fam || (open && !(d.expires_on && d.expires_on < istDay())) ? d.link || null : null, code: !fam || (open && !(d.expires_on && d.expires_on < istDay())) ? d.code || null : null })),
        claims: [...T.client_pay_claims.values()].filter(x => x.wedding_key === k).reverse() }, error: null };
    }
    if (!fam) return { data: { error: 'Only the family\'s registered Gmail can report a payment.' }, error: null };
    if (!b) return { data: { error: 'Muto\'s has not added your package yet. Please call us.' }, error: null };
    if (!(a.p_amount > 0)) return { data: { error: 'Type the amount you paid.' }, error: null };
    const id = crypto.randomUUID(); T.client_pay_claims.set(id, { id, wedding_key: k, amount: a.p_amount, paid_on: a.p_paid_on, mode: a.p_mode, upi_ref: a.p_ref || null, note: a.p_note || null, photo: a.p_photo, status: 'pending', by_email: e, at: new Date().toISOString() });
    return { data: { ok: true, id, title: l.title }, error: null };
  }
  // 040: profile photos
  if (fn === 'team_photo_map') return { data: [...T.team_photos.values()].filter(x => x.status === 'approved').map(x => ({ upload: x.upload, person: x.person, names: x.names })), error: null };
  if (fn === 'my_team_photo') { const x = [...T.team_photos.values()].filter(y => y.by_email === e && y.status !== 'replaced').pop(); return { data: x ? { upload: x.upload, status: x.status, why: x.why } : {}, error: null }; }
  if (fn === 'team_photo_decide') {
    if (!staff(e)) return { data: { error: 'Only the admin or the manager can approve photos.' }, error: null };
    const x = T.team_photos.get(String(a.p_id)); if (!x) return { data: { error: 'Unknown photo.' }, error: null };
    if (x.status !== 'pending') return { data: { error: 'Already ' + x.status + '.' }, error: null };
    if (!a.p_approve && !String(a.p_why || '').trim()) return { data: { error: 'Write why, they see it.' }, error: null };
    if (a.p_approve) [...T.team_photos.values()].forEach(y => { if (y !== x && y.status === 'approved' && y.names.some(n => x.names.includes(n))) y.status = 'replaced'; });
    Object.assign(x, { status: a.p_approve ? 'approved' : 'rejected', why: a.p_approve ? null : a.p_why, decided_by: e, decided_at: new Date().toISOString() });
    return { data: { ok: true }, error: null };
  }
  // 039: a team member's own phone number
  if (fn === 'my_phone' || fn === 'my_phone_set' || fn === 'phone_changes_seen') {
    if (fn === 'phone_changes_seen') { if (!staff(e)) return { data: { error: 'Only the admin or the manager.' }, error: null }; (a.p_ids || []).forEach(id => { const x = T.phone_changes.get(String(id)) || T.phone_changes.get(id); if (x && !x.seen_at) Object.assign(x, { seen_at: new Date().toISOString(), seen_by: e }); }); return { data: { ok: true }, error: null }; }
    const p = [...T.people.values()].find(x => x.email === e && x.active), m = T.members.get(e);
    const recs = [...T.docs.values()].filter(d => ['shooters', 'assistants'].includes(d.collection) && ((p && (p.crew_keys || []).includes(d.id)) || (m && m.person_key && String(d.data.name || '').trim().toLowerCase() === m.person_key)));
    if (fn === 'my_phone') return { data: { phone: (p && p.phone) || (recs.find(d => d.data.phone) || { data: {} }).data.phone || null, can: !!p || recs.length > 0 }, error: null };
    let d = String(a.p_phone || '').replace(/\D/g, ''); if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
    if (d.length !== 10 || !/^[6-9]/.test(d)) return { data: { error: 'Type your 10-digit mobile number.' }, error: null };
    if (!p && !recs.length) return { data: { error: 'You are not on the studio\'s team list yet. Please ask Muto\'s.' }, error: null };
    const old = (p && p.phone) || (recs.find(x => x.data.phone) || { data: {} }).data.phone || null;
    if (String(old || '').replace(/\D/g, '').slice(-10) === d) return { data: { ok: true, same: true, phone: d }, error: null };
    if (p) p.phone = d; recs.forEach(r => { r.data = Object.assign({}, r.data, { phone: d }); });
    const id = String(T.phone_changes.size + 1); T.phone_changes.set(id, { id: +id, person: p ? p.id : null, name: p ? p.name : (recs[0] || { data: {} }).data.name, old_phone: old, new_phone: d, by_email: e, at: new Date().toISOString(), seen_at: null });
    return { data: { ok: true, phone: d, board: recs.length }, error: null };
  }
  // 081: the client opened the page (once per Gmail per 30 minutes; the studio's preview never counts)
  if (fn === 'client_visit') {
    const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active); if (!l || !l.emails.includes(e)) return { data: { ok: false }, error: null };
    const last = [...T.client_visits.values()].filter(v => v.wedding_key === l.wedding_key && v.email === e).map(v => Date.parse(v.at)).sort().pop();
    if (last && Date.now() - last < 30 * 60000) return { data: { ok: true, counted: false }, error: null };
    const id = T.client_visits.size + 1; T.client_visits.set(String(id), { id, wedding_key: l.wedding_key, email: e, device: a.p_device || null, at: new Date().toISOString() });
    return { data: { ok: true, counted: true }, error: null };
  }
  // 044: the family's bills + Muto's phone + their requests; asking for a service; the studio answering
  if (fn === 'client_bills' || fn === 'client_request') {
    const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active); if (!l) return { data: { error: 'This page is not active.' }, error: null };
    const fam = l.emails.includes(e);
    if (fn === 'client_request') {
      if (!fam) return { data: { error: 'Only the family\'s registered Gmail can ask for a service.' }, error: null };
      // 087: a change request on one of their services is tied to that service's job
      let what = a.p_what, job = null, delivery = null;
      if (a.p_delivery) {
        const d = T.client_deliveries.get(a.p_delivery); if (!d || d.wedding_key !== l.wedding_key || d.hidden) return { data: { error: 'Pick which of your photos & films this is about.' }, error: null };
        if (String(a.p_note || '').trim().length < 5) return { data: { error: 'Write what you would like us to change.' }, error: null };
        what = 'Changes: ' + d.title; delivery = d.id; job = ([...T.work_jobs.values()].find(j => j.delivery === d.id) || {}).id || null;
      }
      const id = crypto.randomUUID(); T.client_requests.set(id, { id, wedding_key: l.wedding_key, what, note: a.p_note || null, status: 'new', reply: null, by_email: e, at: new Date().toISOString(), delivery, job });
      return { data: { ok: true, id, job: !!job }, error: null };
    }
    if (!fam && !staff(e) && role(e) !== 'supervisor') return { data: { error: 'Only the family\'s registered Gmail can see this.' }, error: null };
    return { data: { studio: "Muto's Films", phone: '+919876500000', bills: (BILLDOCS[l.wedding_key] || []), requests: [...T.client_requests.values()].filter(r => r.wedding_key === l.wedding_key).reverse() }, error: null };
  }
  // 088: photos selected for editing
  if (fn === 'job_sel_info' || fn === 'job_sel_set' || fn === 'job_sel_link') {
    const j = T.work_jobs.get(a.p_job); if (!j) return { data: { error: 'Unknown job.' }, error: null };
    const me = ([...T.people.values()].find(p => p.email === e) || {}).id, desk = staff(e) || role(e) === 'supervisor';
    if (fn === 'job_sel_link') {
      if (!staff(e)) return { data: { error: 'Only the admin or a manager can link a photo selection.' }, error: null };
      const sj = a.p_sel && T.work_jobs.get(a.p_sel); if (a.p_sel && (!sj || sj.kind !== 'top' || sj.wedding_key !== j.wedding_key)) return { data: { error: 'Pick a Photo selection job.' }, error: null };
      j.sel_job = a.p_sel || null; j.sel_self = !!a.p_self && !a.p_sel; return { data: { ok: true }, error: null };
    }
    if (fn === 'job_sel_set') {
      if (!(j.kind === 'top' || j.sel_self)) return { data: { error: 'This job has no photo selection of its own.' }, error: null };
      if (!(staff(e) || j.assignee === me)) return { data: { error: 'Only the person doing this selection, the admin or a manager can add the photos.' }, error: null };
      if (a.p_mode === 'clear') Object.assign(j, { sel_folder: null, sel_files: null, sel_bytes: null, sel_place: null, sel_note: null, sel_at: null, sel_by: null });
      else if (a.p_mode === 'place') Object.assign(j, { sel_place: a.p_place, sel_files: a.p_files || j.sel_files, sel_note: a.p_note || j.sel_note, sel_at: new Date().toISOString(), sel_by: e });
      if (j.kind === 'top' && ['todo', 'editing', 'changes'].includes(j.status) && a.p_mode !== 'clear') j.status = 'rendered';
      return { data: { ok: true }, error: null };
    }
    const srcId = j.kind === 'top' || j.sel_self ? j.id : j.sel_job, sj = srcId && T.work_jobs.get(srcId);
    const sees = desk || (me && (j.assignee === me || (sj && sj.assignee === me) || [...T.work_jobs.values()].some(x => x.sel_job === j.id && x.assignee === me)));
    if (!sees) return { data: { error: 'Only the people on this job can see its selected photos.' }, error: null };
    const P = id => ([...T.people.values()].find(p => p.id === id) || {}).name || null;
    return { data: { job: j.id, kind: j.kind, client: j.wedding_title, wedding_key: j.wedding_key, mode: j.kind === 'top' ? 'top' : j.sel_self ? 'self' : j.sel_job ? 'job' : null,
      src: sj ? sj.id : null, src_title: sj ? (sj.title || 'Photo selection') : null, src_status: sj ? sj.status : null, selector: sj ? P(sj.assignee) : null,
      folder: sj ? sj.sel_folder || null : null, files: sj ? sj.sel_files || null : null, bytes: sj ? sj.sel_bytes || null : null, place: sj ? sj.sel_place || null : null, note: sj ? sj.sel_note || null : null,
      at: sj ? sj.sel_at || null : null, by: sj ? sj.sel_by || null : null, can_set: !!sj && (staff(e) || sj.assignee === me),
      for: sj ? [...T.work_jobs.values()].filter(x => x.sel_job === sj.id).map(x => ({ id: x.id, title: x.title || x.kind, editor: P(x.assignee) })) : [] }, error: null };
  }
  if (fn === 'client_request_link') {
    if (!staff(e)) return { data: { error: 'Only the admin or a manager can send a request to an editor.' }, error: null };
    const r = T.client_requests.get(a.p_id), j = a.p_job && T.work_jobs.get(a.p_job); if (!r) return { data: { error: 'Unknown request.' }, error: null };
    if (a.p_job && (!j || j.wedding_key !== r.wedding_key)) return { data: { error: 'That job is not for this client.' }, error: null };
    if (j && !j.assignee) return { data: { error: 'Nobody is assigned to that job yet. Assign an editor first.' }, error: null };
    r.job = a.p_job || null; return { data: { ok: true }, error: null };
  }
  if (fn === 'my_job_requests') {
    const me = [...T.people.values()].find(p => p.email === e); if (!me) return { data: [], error: null };
    return { data: [...T.client_requests.values()].filter(r => r.job && (T.work_jobs.get(r.job) || {}).assignee === me.id).map(r => ({ id: r.id, job: r.job, what: r.what, note: r.note, status: r.status, reply: r.reply, at: r.at, service: (T.client_deliveries.get(r.delivery) || {}).title || null, link: (T.client_deliveries.get(r.delivery) || {}).link || null })), error: null };
  }
  if (fn === 'client_request_set') {
    if (!staff(e)) return { data: { error: 'Only the admin or the manager can answer a request.' }, error: null };
    const r = T.client_requests.get(a.p_id); if (!r) return { data: { error: 'Unknown request.' }, error: null };
    Object.assign(r, { status: a.p_status, reply: a.p_reply || r.reply, decided_by: e }); return { data: { ok: true }, error: null };
  }
  // 038: a function's team from the day before (family), every coming function for the studio
  if (fn === 'client_team') {
    const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active); if (!l) return { data: { error: 'This page is not active.' }, error: null };
    const fam = l.emails.includes(e), desk = staff(e) || role(e) === 'supervisor'; if (!fam && !desk) return { data: { error: 'Only the family\'s registered Gmail can see this.' }, error: null };
    const f = (T.client_feed.get(l.wedding_key) || {}).data || {}, t0 = istDay(), t1 = istDay(1);
    return { data: { functions: (f.functions || []).filter(x => x.date >= t0 && (desk || x.date <= t1)).map(x => ({ id: x.id, name: x.name, date: x.date, slot: x.slot, team: ((f.team || {})[x.id] || []).map(t => Object.assign({}, t, { photo: (([...T.team_photos.values()].find(y => y.status === 'approved' && y.names.includes(String(t.name).trim().toLowerCase())) || {}).upload) || null })) })) }, error: null };
  }
  // 055: the family's page puts its saved details on the board (Done / Save); recorded here, the SQL is tested in rls_client_apply_save.sql
  if (fn === 'client_apply_now') { const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active); if (!l) return { data: { error: 'This page is not active.' }, error: null }; const famIs = l.emails.includes(e); if (famIs) applyCalls.push({ key: l.wedding_key, by: e }); return { data: { ok: true, applied: famIs ? 1 : 0 }, error: null }; }
  if (fn === 'client_list') return { data: [...T.client_links.values()].filter(l => l.active && l.emails.includes(e)).map(l => ({ token: l.token, title: l.title })), error: null };
  if (fn === 'client_get' || fn === 'client_save') {
    const l = [...T.client_links.values()].find(x => x.token === a.p_token && x.active);
    if (!l) return { data: { error: 'This page is not active.' }, error: null };
    const listed = l.emails.includes(e);
    if (fn === 'client_get') { if (!listed && !staff(e)) return { data: { error: 'This Gmail (' + e + ') is not on Muto\'s list for this wedding.', not_listed: true }, error: null }; const f = T.client_feed.get(l.wedding_key), i = T.client_itinerary.get(l.wedding_key) || {}; return { data: { title: l.title, functions: (f && f.data.functions) || [], answers: i.data || {}, submitted_at: i.submitted_at || null, preview: !listed, studio_edit: !listed, updated_by: i.updated_by || null, booking: bookingSummary(l.wedding_key) }, error: null }; }
    // 012: the studio (owner, manager, supervisor) may edit it for the family; only the family "sends" it
    if (!listed && !staff(e) && role(e) !== 'supervisor') return { data: { error: 'Only the family\'s registered Gmail can fill this in.' }, error: null };
    const cur = T.client_itinerary.get(l.wedding_key) || { wedding_key: l.wedding_key };
    T.client_itinerary.set(l.wedding_key, Object.assign(cur, { data: a.p_data, updated_at: new Date().toISOString(), updated_by: e, submitted_at: a.p_submit && listed ? new Date().toISOString() : cur.submitted_at || null }));
    return { data: { ok: true }, error: null };
  }
  // drive register RPCs (008_drives.sql)
  if (fn === 'people_directory') return { data: (staff(e) || myPerson(e)) ? [...T.people.values()].filter(p => p.active).map(p => ({ id: p.id, code: p.code, name: p.name, keeper: (p.skills || []).includes('data') })).sort((a, b) => a.name.localeCompare(b.name)) : [], error: null };
  if (fn.startsWith('drive_')) {
    if (!e) return { data: null, error: { message: 'permission denied for function ' + fn, code: '42501' } };
    const me = myPerson(e), no = m => ({ data: { error: m }, error: null }), pend = d => [...T.drive_moves.values()].filter(m => m.drive === d && m.status === 'pending');
    const close = (m, st) => Object.assign(m, { status: st, answered_by: e, answered_at: new Date().toISOString() });
    if (fn === 'drive_give') {
      const d = T.drives.get(a.p_drive); if (!d) return no('Unknown drive.');
      if (!(staff(e) || (!d.holder && keeper(e)) || (d.holder && d.holder === me))) return no('Only the person who has ' + d.name + ' (or the studio) can give it.');
      if (d.status !== 'in_use') return no(d.name + ' is not in use.');
      if ((a.p_to || null) === (d.holder || null)) return no('They already have it.');
      pend(d.id).forEach(m => close(m, 'cancelled'));
      const id = crypto.randomUUID(); T.drive_moves.set(id, { id, drive: d.id, from_person: d.holder || null, to_person: a.p_to || null, status: 'pending', note: a.p_note || null, given_by: e, given_by_person: me, given_at: new Date().toISOString() });
      dlog(d.id, e, pname(d.holder) + ' → ' + pname(a.p_to) + ': given, waiting to be accepted'); return { data: { ok: true, id }, error: null };
    }
    if (fn === 'drive_answer') {
      const m = T.drive_moves.get(a.p_move); if (!m || m.status !== 'pending') return no('This handover is no longer waiting.');
      if (!((m.to_person && m.to_person === me) || (!m.to_person && (keeper(e) || staff(e))))) return no('This handover is not for you.');
      const d = T.drives.get(m.drive);
      if (a.p_accept && (d.holder || null) !== (m.from_person || null)) { close(m, 'cancelled'); return no('changed hands'); }
      close(m, a.p_accept ? 'accepted' : 'declined'); if (a.p_accept) d.holder = m.to_person;
      dlog(d.id, e, pname(m.to_person) + (a.p_accept ? ' accepted ' : ' did not accept ') + d.name + ' from ' + pname(m.from_person)); return { data: { ok: true }, error: null };
    }
    if (fn === 'drive_cancel') { const m = T.drive_moves.get(a.p_move); if (!m || m.status !== 'pending') return no('no longer waiting'); if (!(m.given_by === e || staff(e))) return no('Only the giver can take it back.'); close(m, 'cancelled'); return { data: { ok: true }, error: null }; }
    if (fn === 'drive_set_holder') { if (!isOwner(e)) return no('Only the admin can correct this.'); const d = T.drives.get(a.p_drive); pend(d.id).forEach(m => close(m, 'cancelled')); d.holder = a.p_person || null; dlog(d.id, e, 'Corrected by the owner: now with ' + pname(d.holder)); return { data: { ok: true }, error: null }; }
    if (fn === 'drive_item_restore') { // 023
      if (!staff(e)) return no('Only the admin or the manager can bring back removed data.');
      const it = T.drive_items.get(a.p_item); if (!it || !it.removed_at) return no('This line is already on the drive.');
      if (it.moved_to) return no('This was moved to another drive, so it is listed there.');
      if (!String(a.p_why || '').trim()) return no('Write why.');
      it.removed_at = null; it.removed_why = null; dlog(it.drive, e, 'Data brought back: ' + it.title + ' (' + a.p_why + ')'); return { data: { ok: true }, error: null };
    }
    if (fn === 'drive_backup_item') {   // 028 (the card part is in rls_drive_folders.sql)
      if (!staff(e)) return no('Only the admin or the manager can record a backup.');
      const it = T.drive_items.get(a.p_item); if (!it || it.removed_at) return no('That folder is no longer on the drive.');
      const dst = T.drives.get(a.p_to); if (!dst || dst.id === it.drive) return no('A backup must be on a different drive.');
      if ([...T.drive_items.values()].some(x => x.drive === dst.id && !x.removed_at && x.from_item === it.id)) return no(it.title + ' is already on ' + dst.name + '.');
      const id = crypto.randomUUID(); T.drive_items.set(id, Object.assign({}, it, { id, drive: dst.id, what: 'backup', from_item: it.id, note: 'Backup of ' + T.drives.get(it.drive).name, added_by: e, added_at: new Date().toISOString() }));
      dlog(it.drive, e, 'Backed up ' + it.title + ' to ' + dst.name); dlog(dst.id, e, it.title + ' backed up here'); return { data: { ok: true, id, cards: [], cards_copied: 0 }, error: null };
    }
    if (fn === 'drive_no_backup' || fn === 'drive_need_backup') {   // 032 (cards part in rls_no_backup.sql)
      if (!staff(e)) return no('Only the admin or the manager can decide that no backup is needed.');
      const it = T.drive_items.get(a.p_item); if (!it) return no('Unknown folder.');
      if (fn === 'drive_no_backup') { it.no_backup = true; it.no_backup_why = a.p_why || 'No backup needed'; dlog(it.drive, e, 'No backup needed for ' + it.title); return { data: { ok: true, cards: [] }, error: null }; }
      it.no_backup = false; it.no_backup_why = null; dlog(it.drive, e, 'Backup needed again for ' + it.title); return { data: { ok: true }, error: null };
    }
    if (fn === 'drive_delete_lines') {   // 033 (cards and the exact "only copy" rule in rls_drive_delete.sql)
      const dr = T.drives.get(a.p_drive), me = [...T.people.values()].find(x => x.email === e), ids = a.p_items || [];
      if (!dr || !(staff(e) || (dr.holder && me && dr.holder === me.id))) return no('Only the studio or whoever has the drive can mark data deleted from it.');
      if (!ids.length) return no('Pick the folders that were deleted.');
      if (ids.some(id => { const it = T.drive_items.get(id); return !it || it.drive !== dr.id || it.removed_at; })) return no('Some of these are no longer on ' + dr.name + '.');
      const live = x => !x.removed_at || x.moved_to;
      const last = ids.map(id => T.drive_items.get(id)).filter(l => ![...T.drive_items.values()].some(x => x.id !== l.id && !ids.includes(x.id) && live(x) && (x.from_item === l.id || x.id === l.from_item || (x.drive !== l.drive && x.title.toLowerCase() === l.title.toLowerCase()))))
        .map(l => ({ id: l.id, title: l.title, what: l.what, path: l.path || null, no_backup: !!l.no_backup }));
      if (a.p_check) return { data: { ok: true, check: true, count: ids.length, last, cards: [] }, error: null };
      if (last.length && !staff(e)) return no('Some of this is the ONLY copy. Only the admin or a manager can mark it deleted.');
      if (last.length && !a.p_last_ok) return no('Some of this is the only copy. Tick "I know this is the only copy" first.');
      const at = new Date().toISOString(); ids.forEach(id => Object.assign(T.drive_items.get(id), { removed_at: at, removed_why: a.p_why }));
      dlog(dr.id, e, 'Deleted from the drive (' + a.p_why + '): ' + ids.length + ' items'); return { data: { ok: true, deleted: ids.length, last, cards: [] }, error: null };
    }
    if (fn === 'drive_restore_lines') {   // 033
      if (!staff(e)) return no('Only the admin or the manager can bring back removed data.');
      if (!String(a.p_why || '').trim()) return no('Write why.');
      const back = (a.p_items || []).map(id => T.drive_items.get(id)).filter(it => it && it.drive === a.p_drive && it.removed_at && !it.moved_to);
      back.forEach(it => { it.removed_at = null; it.removed_why = null; }); dlog(a.p_drive, e, 'Data brought back: ' + back.length + ' items (' + a.p_why + ')');
      return { data: { ok: true, restored: back.length }, error: null };
    }
    if (fn === 'drive_folders_to_drive') {   // 034 (cards and exact rules in rls_drive_to_drive.sql)
      const src = T.drives.get(a.p_drive), dst = T.drives.get(a.p_to), me = [...T.people.values()].find(x => x.email === e), ms = a.p_moves || [];
      if (!dst || dst.id === src.id) return no('That is the same drive.');
      if (a.p_copy ? !staff(e) : !(staff(e) || (me && (src.holder === me.id || dst.holder === me.id)))) return no('Not allowed.');
      if (ms.some(m => { const it = T.drive_items.get(m.id); return !it || it.drive !== src.id || it.removed_at || !String(m.path || '').split('/').filter(Boolean).length; })) return no('Some of these cannot go.');
      let n = 0;
      ms.forEach(m => { const it = T.drive_items.get(m.id), id = crypto.randomUUID();
        T.drive_items.set(id, Object.assign({}, it, { id, drive: dst.id, path: m.path, what: a.p_copy ? 'backup' : it.what, from_item: it.id, removed_at: null, removed_why: null, moved_to: null, added_by: e, added_at: new Date().toISOString() }));
        if (!a.p_copy) Object.assign(it, { removed_at: new Date().toISOString(), removed_why: 'moved', moved_to: id }); n++; });
      dlog(src.id, e, (a.p_copy ? 'Copied ' : 'Moved ') + n + ' items to ' + dst.name); dlog(dst.id, e, n + ' items here from ' + src.name);
      return { data: { ok: true, done: n, skipped: 0, cards: [] }, error: null };
    }
    if (fn === 'drive_copy_here') {   // 068 (exact rules in rls_drive_copy_here.sql)
      const dr = T.drives.get(a.p_drive), me = [...T.people.values()].find(x => x.email === e), ms = a.p_moves || [];
      if (!dr || !(staff(e) || (dr.holder && me && dr.holder === me.id))) return no('Only the studio or whoever has the drive can copy on it.');
      if (!ms.length) return no('Pick what to copy.');
      const tidy = x => String(x || '').split('/').map(y => y.trim()).filter(Boolean).join('/');
      if (ms.some(m => { const it = T.drive_items.get(m.id); return !it || it.drive !== dr.id || it.removed_at || !tidy(m.path) || tidy(m.path) === tidy(it.path); })) return no('A copy cannot go into the folder it is already in.');
      ms.forEach(m => { const it = T.drive_items.get(m.id), id = crypto.randomUUID(); T.drive_items.set(id, Object.assign({}, it, { id, path: tidy(m.path), from_item: it.id, removed_at: null, removed_why: null, moved_to: null, added_by: e, added_at: new Date().toISOString() })); });
      dlog(dr.id, e, 'Copied ' + ms.length + ' items to another folder on this drive (not a backup)'); return { data: { ok: true, done: ms.length }, error: null };
    }
    if (fn === 'drive_set_paths') {   // 030
      const dr = T.drives.get(a.p_drive), me = [...T.people.values()].find(x => x.email === e);
      if (!dr || !(staff(e) || (dr.holder && me && dr.holder === me.id))) return no('Only the studio or whoever has the drive can move its folders.');
      const ms = a.p_moves || []; if (!ms.length) return no('Pick the folders to move.');
      if (ms.some(m => { const it = T.drive_items.get(m.id); return !it || it.drive !== dr.id || it.removed_at || !String(m.path || '').split('/').filter(Boolean).length; })) return no('Some of these cannot move.');
      ms.forEach(m => { T.drive_items.get(m.id).path = String(m.path).split('/').map(x => x.trim()).filter(Boolean).join('/'); });
      dlog(dr.id, e, a.p_label + ' (' + ms.length + ' items)'); return { data: { ok: true, moved: ms.length }, error: null };
    }
    if (fn === 'drive_backup_folder') {   // 029
      if (!staff(e)) return no('Only the admin or the manager can record a backup.');
      const P = String(a.p_path || '').split('/').filter(Boolean).join('/'); let n = 0, skipped = 0;
      const pathOf = it => it.path || String(it.title).split(' · ')[0].trim();
      for (const it of [...T.drive_items.values()].filter(x => x.drive === a.p_drive && !x.removed_at && (pathOf(x) === P || pathOf(x).startsWith(P + '/')))) {
        const r = rpc('drive_backup_item', { p_item: it.id, p_to: a.p_to }, e).data;
        if (r.error) { if (/already on/.test(r.error)) skipped++; else return { data: r, error: null }; } else n++;
      }
      return { data: { ok: true, lines: n, skipped, cards: [], cards_copied: 0 }, error: null };
    }
    if (fn === 'drive_move_item') {
      const it = T.drive_items.get(a.p_item); if (!it || it.removed_at) return no('That data is no longer on the drive.');
      const dst = T.drives.get(a.p_to_drive); if (!dst || dst.id === it.drive) return no('Pick another drive.');
      if (!(canDrive(e, it.drive) || canDrive(e, dst.id))) return no('Only the studio, a drive keeper or whoever has the drive can move data.');
      const id = crypto.randomUUID(); T.drive_items.set(id, Object.assign({}, it, { id, drive: dst.id, from_item: it.id, added_by: e, added_at: new Date().toISOString() }));
      if (!a.p_copy) Object.assign(it, { removed_at: new Date().toISOString(), removed_why: 'moved', moved_to: id });
      dlog(it.drive, e, (a.p_copy ? 'Copied ' : 'Moved ') + it.title + ' to ' + dst.name); dlog(dst.id, e, it.title + (a.p_copy ? ' copied' : ' moved') + ' here'); return { data: { ok: true, id }, error: null };
    }
  }
  if (fn === 'job_handover' || fn === 'job_review') {   // 047 (same rules as the SQL; the SQL itself is tested in rls_job_handover.sql)
    const j = T.work_jobs.get(a.p_job); if (!j) return { data: { error: 'Unknown job.' }, error: null };
    const no = m => ({ data: { error: m }, error: null });
    if (fn === 'job_handover') {
      if (!(staff(e) || (j.assignee && j.assignee === myPerson(e)))) return no('Only the editor this job is assigned to can hand it over.');
      if (['final', 'paused', 'sent'].includes(j.status)) return no('This job was already sent to the family.');
      if (a.p_upload) { const u = deliverUploads.get(a.p_upload); if (!u || !u.ok) return no('The upload is not finished.'); }
      else if (!/^https?:\/\//i.test(a.p_link || '')) return no('Upload the file or paste a link that starts with https://');
      if (!j.delivery) { const m = [...T.client_deliveries.values()].filter(d => d.wedding_key === j.wedding_key && d.title.toLowerCase() === String(j.title || '').toLowerCase()); if (m.length === 1) j.delivery = m[0].id; }
      Object.assign(j, { status: 'rendered', progress: 100, link: a.p_upload ? j.link : a.p_link, hand_upload: a.p_upload || null, hand_note: a.p_note || null, hand_at: new Date().toISOString(), hand_by: e, review: 'waiting', review_note: null });
      return { data: { ok: true, delivery: j.delivery || null }, error: null };
    }
    if (!staff(e)) return no('Only the admin or the manager can approve work.');
    if (j.review !== 'waiting') return no('Nothing is waiting for a check on this job.');
    if (!a.p_ok) { if (String(a.p_note || '').trim().length < 3) return no('Write what needs to change for the editor.'); Object.assign(j, { status: 'changes', round: (j.round || 1) + 1, review: 'changes', review_note: a.p_note }); return { data: { ok: true }, error: null }; }
    const lnk = a.p_link || (j.hand_upload ? null : j.link);
    if (j.delivery && !lnk) return no('The file could not be shared from Google Drive. Try again.');
    Object.assign(j, { status: 'sent', review: 'approved' });
    if (j.delivery) Object.assign(T.client_deliveries.get(j.delivery), { status: 'ready', link: lnk, job: j.id, upload: j.hand_upload, shared: !!j.hand_upload });
    return { data: { ok: true, delivery: j.delivery }, error: null };
  }
  if (fn === 'job_data') {   // 027
    const j = T.work_jobs.get(a.p_job); if (!j) return { data: { error: 'Unknown job.' }, error: null };
    if (!(staff(e) || role(e) === 'supervisor' || (j.assignee && j.assignee === myPerson(e)))) return { data: { error: 'Only the person this job is assigned to can see where its data is.' }, error: null };
    const lines = [...T.drive_items.values()].filter(i => !i.removed_at && (i.wedding_key === j.wedding_key || (!i.wedding_key && j.wedding_title && i.title.toLowerCase().includes(j.wedding_title.toLowerCase())))).map(i => { const d = T.drives.get(i.drive), h = d.holder && T.people.get(d.holder);
      return { title: i.title, what: i.what, size: i.size_label || null, note: i.note || null, drive: d.name, drive_kind: d.kind, where: d.holder ? 'With ' + (h ? h.name : 'someone') : 'In the office', mine: !!d.holder && d.holder === myPerson(e) }; });
    return { data: { wedding: j.wedding_title, lines }, error: null };
  }
  if (fn === 'crew_vip') {
    if (!e) return err('permission denied');
    const fd = T.crew_feed.get(pkOf(e)); if (!staff(e) && !(fd && (fd.data.shoots || []).some(s => s.id === a.p_event))) return { data: { error: 'Only the crew on this shoot can see the family\'s details.' }, error: null };
    const cf = [...T.client_feed.values()].find(f => (f.data.functions || []).some(x => x.id === a.p_event)); const d = cf && (T.client_itinerary.get(cf.wedding_key) || {}).data || {};
    return { data: { vip: d.vip || [], contacts: (d.contacts || []).filter(c => !c.fn || c.fn === a.p_event), couple: { bride: (d.couple || {}).bride || '', groom: (d.couple || {}).groom || '' }, refs: (d.refs || []).filter(r => !r.fn || r.fn === a.p_event) }, error: null }; // 025, 026
  }
  if (fn === 'att_office_code') return ['owner', 'kiosk'].includes(role(e)) ? { data: { code: CODE, seconds_left: 25 }, error: null } : err('Only the office screen can show the code.');
  if (fn === 'salary_paid_add') { // same as 066_salary_paid.sql
    if (!staff(e)) return { data: { error: 'Only the admin or a manager can mark a salary paid.' }, error: null };
    if (!T.employees.get(a.p_email)) return { data: { error: 'This person is not on the employee list.' }, error: null };
    if (!isOwner(e) && a.p_email === e) return { data: { error: 'You cannot mark your own salary paid. Ask Ravi.' }, error: null };
    if (!(Number(a.p_amount) > 0)) return { data: { error: 'Enter the amount paid.' }, error: null };
    if (!a.p_paid_on || a.p_paid_on > istDay()) return { data: { error: 'Pick the day it was paid (today or earlier).' }, error: null };
    const id = crypto.randomUUID(); T.salary_payments.set(id, { id, email: a.p_email, month: a.p_month, amount: Number(a.p_amount), paid_on: a.p_paid_on, mode: a.p_mode, ref: a.p_ref || null, note: a.p_note || null, by_email: e, created_at: new Date().toISOString(), cancelled_at: null });
    return { data: { ok: true, id }, error: null };
  }
  if (fn === 'salary_paid_cancel') {
    const r = T.salary_payments.get(a.p_id); if (!r || r.cancelled_at) return { data: { error: 'Not found.' }, error: null };
    if (!(isOwner(e) || r.by_email === e)) return { data: { error: 'Only Ravi can remove this.' }, error: null };
    if (!String(a.p_why || '').trim()) return { data: { error: 'Write why you are removing it.' }, error: null };
    r.cancelled_at = new Date().toISOString(); r.cancel_why = a.p_why; return { data: { ok: true }, error: null };
  }
  if (fn === 'change_gmail') { // same as 083_change_gmail.sql (real admin only; attendance, taps, login follow)
    if (!isOwner(e)) return { data: { error: 'Only the admin can change a Gmail.' }, error: null };
    const o = String(a.p_old).trim().toLowerCase(), n = String(a.p_new).trim().toLowerCase();
    if (T.employees.get(n)) return { data: { error: n + ' is already on the attendance list. Remove that entry first.' }, error: null };
    const emp = T.employees.get(o); if (emp) { T.employees.delete(o); T.employees.set(n, Object.assign(emp, { email: n })); }
    for (const r of T.att_punch.values()) if (r.email === o) r.email = n;
    const mo = T.members.get(o); if (mo) { T.members.delete(n); T.members.delete(o); T.members.set(n, Object.assign(mo, { email: n })); }
    return { data: { ok: true, moved: {} }, error: null };
  }
  if (fn === 'att_mark_day') { // same as 084_att_day_marks.sql
    if (!staff(e)) return { data: { error: 'Only the admin or a manager can mark attendance.' }, error: null };
    if (!String(a.p_why || '').trim()) return { data: { error: 'Write why.' }, error: null };
    const act = [...T.att_marks.values()].find(m => m.email === a.p_email && m.day === a.p_day && !m.cancelled_at);
    if (!a.p_status && !a.p_relief && !act) return { data: { error: 'This day has no mark to remove.' }, error: null };
    if (act) act.cancelled_at = new Date().toISOString();
    if (a.p_status || a.p_relief) { const id = crypto.randomUUID(); T.att_marks.set(id, { id, email: a.p_email, day: a.p_day, set_status: a.p_status || null, relief: !!a.p_relief, why: a.p_why, by_email: e, by_name: 'Ravi', created_at: new Date().toISOString(), cancelled_at: null }); }
    const id2 = 'l' + Date.now(); T.att_log.set(id2, { id: id2, by_email: e, what: 'Attendance marked: ' + a.p_why });
    return { data: { ok: true }, error: null };
  }
  if (fn === 'att_fix_day') { // same as 064_att_fix_day.sql (owner only, reason, by_fix punches replace earlier corrections, '' removes)
    if (!staff(e)) return { data: { error: 'Only the admin or a manager can correct attendance.' }, error: null }; // 065
    if (!isOwner(e) && a.p_email === e) return { data: { error: 'You cannot correct your own attendance. Ask Ravi.' }, error: null };
    if (!String(a.p_why || '').trim()) return { data: { error: 'Write why you are correcting this day.' }, error: null };
    let n = 0; Object.entries(a.p_set || {}).forEach(([k, v]) => {
      [...T.att_punch.values()].filter(x => x.email === a.p_email && x.day === a.p_day && x.kind === k && (v === '' || x.by_fix)).forEach(x => T.att_punch.delete(x.id));
      if (v) T.att_punch.set('p' + seq, { id: 'p' + (seq++), email: a.p_email, day: a.p_day, kind: k, at: new Date(a.p_day + 'T' + v + ':00+05:30').toISOString(), by_fix: true });
      n++; });
    T.att_log.set(newId(), { id: newId(), at: new Date().toISOString(), by_email: e, what: 'Attendance corrected by admin · Why: ' + a.p_why });
    return { data: { ok: true, changed: n }, error: null };
  }
  if (fn === 'att_undo') { // same as 013_undo_punch.sql
    const today = istDay(), mine = [...T.att_punch.values()].filter(x => x.email === e && x.day === today).sort((x, y) => x.at.localeCompare(y.at)), l = mine[mine.length - 1];
    if (!l) return { data: { error: 'Nothing to undo today.' }, error: null };
    if (l.by_fix) return { data: { error: 'That time was set by an approved correction. Ask Ravi to change it.' }, error: null };
    if (Date.now() - Date.parse(l.at) > 10 * 60000) return { data: { error: 'That was more than 10 minutes ago. Ask for a correction in My Requests.' }, error: null };
    T.att_punch.delete(l.id); return { data: { ok: true, kind: l.kind }, error: null };
  }
  if (fn === 'att_punch') {
    const emp = T.employees.get(e); if (!emp || !emp.active) return { data: { error: 'You are not on the employee list. Ask Ravi.' }, error: null };
    const st = T.att_settings.get('1'); if (st.office_lat == null) return { data: { error: 'The office location is not set yet.' }, error: null };
    const R = 6371000, rad = x => x * Math.PI / 180, dl = rad(a.p_lat - st.office_lat), dg = rad(a.p_lng - st.office_lng);
    const dist = 2 * R * Math.asin(Math.sqrt(Math.sin(dl / 2) ** 2 + Math.cos(rad(st.office_lat)) * Math.cos(rad(a.p_lat)) * Math.sin(dg / 2) ** 2));
    if (dist - Math.min(a.p_acc || 0, 50) > st.radius_m) return { data: { error: 'You are not at the office (' + Math.round(dist) + ' m away).' }, error: null };
    if (st.code_on && a.p_code !== CODE) return { data: { error: 'Wrong or old office code.' }, error: null };
    const d = istDay(), mine = [...T.att_punch.values()].filter(p => p.email === e && p.day === d).sort((x, y) => x.at.localeCompare(y.at)), last = mine.length ? mine[mine.length - 1].kind : '';
    const next = { '': ['in'], in: ['lunch_out', 'out'], lunch_out: ['lunch_in'], lunch_in: ['out'], out: [] }[last];
    if (!next.includes(a.p_kind)) return { data: { error: 'That step is not next.' }, error: null };
    const h = [...T.holidays.values()].find(x => x.day === d && (!x.only_for || x.only_for.includes(e)));
    const row = { id: newId(), email: e, day: d, kind: a.p_kind, at: new Date().toISOString(), dist_m: Math.round(dist), via_code: st.code_on, flag: h && !h.ask_in.includes(e) ? 'holiday_unasked' : null };
    T.att_punch.set(row.id, row); return { data: { ok: true, kind: a.p_kind, flag: row.flag }, error: null };
  }
  return err('no function ' + fn);
}
function handle(e, d) {
  if (d.op === 'session') return e ? { id: 'u-' + e, email: e, user_metadata: { full_name: e.split('@')[0] } } : null;
  if (d.op === 'signout' || d.op === 'signin') return null;
  if (d.op === 'rpc') return rpc(d.fn, d.args, e);
  const t = T[d.table]; if (!t) return err('no table ' + d.table);
  if (!e) return { data: null, error: { message: 'permission denied', code: '42501' } };
  if (d.op === 'select') {
    let rows = [...t.values()].filter(r => canSee(d.table, r, e) && match(r, d.filters));
    d.order.forEach(([c, asc]) => rows.sort((a, b) => String(a[c] ?? '').localeCompare(String(b[c] ?? '')) * (asc ? 1 : -1)));
    if (d.range) rows = rows.slice(d.range[0], d.range[1] + 1); if (d.limit) rows = rows.slice(0, d.limit);
    rows = rows.slice(0, 1000);   // like Supabase: at most 1000 rows per read
    rows = JSON.parse(JSON.stringify(rows)); return { data: d.single ? (rows[0] || null) : rows, error: null };
  }
  if (d.op === 'update') {
    const rows = [...t.values()].filter(r => match(r, d.filters) && canSee(d.table, r, e) && canWrite(d.table, r, e));
    for (const r of rows) { const nr = Object.assign({}, r, d.rows[0]); const m = before(d.table, nr, r, e); if (m) return err(m); Object.assign(r, nr); }
    return { data: null, error: null };
  }
  if (d.op === 'insert' || d.op === 'upsert') {
    for (const r of d.rows) {
      if (d.table === 'client_links') { r.token = r.token || crypto.randomUUID(); r.active = r.active !== false; r.emails = (r.emails || []).map(x => x.trim().toLowerCase()); if (d.op === 'insert' && t.has(keyOf(d.table, r))) return err('duplicate key'); }
      if (d.table === 'att_requests' && !r.id) r.id = newId();
      if (d.table === 'after_defaults') { r.id = r.id || crypto.randomUUID(); if ([...t.values()].some(x => x.title.toLowerCase() === String(r.title).toLowerCase())) return err('duplicate key'); }
      const old = d.op === 'upsert' ? t.get(keyOf(d.table, r)) : null;
      if (!canWrite(d.table, r, e)) return { data: null, error: { message: 'new row violates row-level security policy', code: '42501' } };
      const m = before(d.table, r, old, e); if (m) return err(m);
    }
    d.rows.forEach(r => t.set(keyOf(d.table, r), Object.assign({}, d.op === 'upsert' ? t.get(keyOf(d.table, r)) || {} : {}, r)));
    return { data: null, error: null };
  }
  if (d.op === 'delete') {
    const canDel = r => d.table === 'people' ? isOwner(e) : d.table === 'work_reports' ? (isOwner(e) || (r.person === myPerson(e) && r.day === istDay())) : d.table === 'work_jobs' ? staff(e) : (canWrite(d.table, r, e) || (d.table === 'att_requests' && r.email === e && r.status === 'pending'));
    [...t.values()].filter(r => match(r, d.filters) && canSee(d.table, r, e) && canDel(r)).forEach(r => t.delete(keyOf(d.table, r)));
    return { data: null, error: null };
  }
}
function seed(dir, coll) { const p = path.join(DATA, dir); if (!fs.existsSync(p)) return 0; let n = 0; fs.readdirSync(p).forEach(f => { const data = JSON.parse(fs.readFileSync(path.join(p, f))); const id = data.id || f.replace(/\.json$/, ''); delete data.id; T.docs.set(coll + '/' + id, { collection: coll, id, data }); n++; }); return n; }
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
// the Worker's photo routes (worker/photos.js), faked: off until driveOn (then a family's photos "go to Drive" = kept in uploads)
let driveOn = false, photoUser = null; const applyCalls = []; const uploads = new Map(), deliverUploads = new Map(), deliverShared = [];
const TINY = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
function photoApi(q, s) {
  const send = (o, st = 200) => { s.writeHead(st, { 'content-type': 'application/json' }); s.end(JSON.stringify(o)); };
  const u = new URL(q.url, 'http://x'), chunks = []; q.on('data', x => chunks.push(x));
  q.on('end', () => {
    if (u.pathname === '/api/photos/status') return send({ configured: true, connected: driveOn });
    // 047: editors' files (worker/deliver.js), faked; "Google" is /fake-google/<id> on this server
    if (u.pathname === '/api/deliver/begin') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'), id = crypto.randomUUID(); deliverUploads.set(id, { id, job: b.job, name: b.name, size: b.size, got: 0 }); return send({ id, upload_url: '/fake-google/' + id }); }
    if (u.pathname === '/api/deliver/done') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'), r = deliverUploads.get(b.id); if (!r || b.file !== 'DF-' + b.id) return send({ error: 'The file did not reach Google Drive.' }, 400); r.ok = true; return send({ ok: true }); }
    if (u.pathname === '/api/dl/probe') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'), d = T.client_deliveries.get(b.delivery) || {}; return send(d.folder_id ? { ok: true, src: 'a', folder: true } : { ok: false, why: 'noaccess', email: 'reader@mutos.iam.gserviceaccount.com' }); }
    if (u.pathname === '/api/deliver/open') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'); return send({ url: 'https://drive.google.com/file/d/DRIVE-' + b.id + '/view' }); }
    if (u.pathname === '/api/deliver/peek') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'); return send({ url: '/api/deliver/stream/' + b.id + '?e=1&s=x' }); }
    if (u.pathname === '/api/deliver/share-folder') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'), d = T.client_deliveries.get(b.delivery); if (!d || !d.folder_id) return send({ error: 'Nothing is uploaded for this service yet.' }, 404);
      Object.assign(d, { link: 'https://drive.google.com/drive/folders/' + d.folder_id, shared: true, status: 'ready' }); return send({ link: d.link }); }
    if (u.pathname === '/api/deliver/share') { const b = JSON.parse(Buffer.concat(chunks).toString() || '{}'); deliverShared.push(b.job); return send({ link: 'https://drive.google.com/file/d/DF-shared-' + b.job + '/view' }); }
    if (u.pathname.startsWith('/fake-google/')) { const id = u.pathname.slice(13), r = deliverUploads.get(id), rg = /bytes (\d+)-(\d+)\/(\d+)/.exec(q.headers['content-range'] || '');
      r.got += Buffer.concat(chunks).length; if (rg && Number(rg[2]) + 1 < Number(rg[3])) { s.writeHead(308, { Range: 'bytes=0-' + rg[2] }); return s.end(); }
      return send({ id: 'DF-' + id }); }
    if (!driveOn) return send({ error: 'Google Drive is not connected yet.' }, 503);
    if (u.pathname === '/api/photos/upload' && u.searchParams.get('thumb')) return send({ ok: true });
    if (u.pathname === '/api/photos/upload') { const info = JSON.parse(decodeURIComponent(q.headers['x-mutos-photo'] || '{}')), id = crypto.randomUUID(); uploads.set(id, Object.assign({ id, size: Buffer.concat(chunks).length, mime: q.headers['content-type'] }, info)); if (info.kind === 'person' && photoUser) { const p = [...T.people.values()].find(x => x.email === photoUser), n = String(T.team_photos.size + 1); T.team_photos.set(n, { id: +n, upload: id, person: p ? p.id : null, names: [String(p ? p.name : photoUser).trim().toLowerCase()], name: p ? p.name : photoUser, status: 'pending', by_email: photoUser, at: new Date().toISOString() }); } return send({ id }); }
    const m = u.pathname.match(/^\/api\/photos\/file\/(.+)$/);
    if (m) { if (!uploads.has(m[1])) return send({ error: 'Not found.' }, 404); s.writeHead(200, { 'content-type': 'image/png' }); return s.end(TINY); }
    if (u.pathname === '/api/photos/remove') { const r = uploads.get(JSON.parse(Buffer.concat(chunks).toString() || '{}').id); if (r) r.removed = true; return send({ ok: true }); }
    send({ error: 'Not found' }, 404);
  });
}
let jobPings = 0, reviewPings = 0;
const server = http.createServer((q, s) => { if (q.url === '/api/notify-review' && q.method === 'POST') { reviewPings++; s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"jobs":0,"sent":0}'); return; } if (q.url === '/api/notify-jobs' && q.method === 'POST') { jobPings++; s.writeHead(200, { 'content-type': 'application/json' }); s.end('{"people":0,"sent":0}'); return; } if (q.url.startsWith('/api/photos/') || q.url.startsWith('/api/deliver/') || q.url.startsWith('/api/dl/') || q.url.startsWith('/fake-google/')) return photoApi(q, s); let p = decodeURIComponent(q.url.split('?')[0]); if (p === '/') p = '/index.html'; const f = path.join(ROOT, p); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(s); });
const MOCK = fs.readFileSync(path.join(__dirname, 'mock-supabase.js'), 'utf8');

// open a client's page from the Clients list (18 Dec 2026: the buttons are tiles on the client's page)
const openCl = async (pg, key) => { await pg.click('.sb-modal .cl-open[data-cl="' + key + '"]'); await pg.waitForSelector('.cp-page #cp-tiles'); };
(async () => {
  console.log('seeded', seed('events', 'events') + seed('shooters', 'shooters') + seed('gear', 'gear') + seed('assistants', 'assistants'), 'docs');
  T.members.set(OWNER, { email: OWNER, role: 'owner', display_name: 'Owner' });
  await new Promise(r => server.listen(8799, r));
  const B = 'http://localhost:8799', browser = await chromium.launch(), pages = [];
  async function as(email, opts) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 390, height: 844 }, geolocation: OFFICE, permissions: ['geolocation'] }, opts || {}));
    const box = { email };
    await ctx.exposeBinding('__mockCall', (src, d) => { if (d.op === 'signout') { box.email = null; return null; } return handle(box.email, d); });
    await ctx.addInitScript(MOCK); await ctx.addInitScript(() => { window.__mutosClientsInline = true; });
    const page = await ctx.newPage(); page.errs = []; page.on('pageerror', x => page.errs.push(String(x))); page.on('dialog', dg => dg.accept(dg.type() === 'prompt' ? (page.nextPrompt || '') : undefined)); pages.push(page);
    return page;
  }

  // ── 1. owner makes a client link from Home → Clients ──
  const owner = await as(OWNER, { viewport: { width: 1280, height: 900 } });
  await owner.goto(B + '/'); await owner.waitForURL('**/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
  await owner.click('[data-desk="people"]'); await owner.waitForSelector('#mh-desk');
  ok(await owner.isVisible('#mh-desk a[href="/attendance.html"]') && await owner.isVisible('#mh-desk a[href="/desk.html?tab=people"]'), 'owner Home → People desk has People and Attendance');
  await owner.reload(); await owner.waitForSelector('#mh-desk a[href="/attendance.html"]', { timeout: 15000 });
  ok(true, 'reload with the People desk open opens the People desk again');
  await owner.click('#mh-desk .mh-x'); await owner.click('[data-desk="clients"]'); await owner.waitForSelector('#mh-desk [data-tile="clients"]');
  ok(!(await owner.textContent('#mutos-bar .logo')).includes('Studio'), 'logo is just "Muto\'s"');
  await owner.click('#mh-desk [data-tile="clients"]'); await owner.waitForSelector('.sb-modal .cl-open');
  const wed = await owner.evaluate(() => window.MUTOS_CLIENTS._weddings()[0]);
  ok(wed && wed.events.length >= 1, 'Clients lists upcoming weddings (first: ' + (wed && wed.title) + ', ' + (wed && wed.events.length) + ' functions)');
  await openCl(owner, wed.key); await owner.click('.cp-page [data-make="' + wed.key + '"]'); await owner.waitForSelector('#cg-mails');
  await owner.fill('#cg-mails', 'not-an-email'); await owner.click('#cg-save'); await owner.waitForTimeout(300);
  ok(!T.client_links.get(wed.key), 'a wrong Gmail is not saved');
  await owner.fill('#cg-mails', 'Akriti.Family@gmail.com, rohan.family@gmail.com'); await owner.click('#cg-save'); await owner.waitForSelector('.sb-modal [data-wa="' + wed.key + '"]');
  const link = T.client_links.get(wed.key), FAM = 'akriti.family@gmail.com';
  ok(link && link.token && link.emails.join() === FAM + ',rohan.family@gmail.com' && T.client_feed.get(wed.key) && T.client_feed.get(wed.key).data.functions.length === wed.events.length, 'client Gmails saved and the family\'s function list shared');
  const waHref = await owner.getAttribute('.sb-modal [data-wa="' + wed.key + '"]', 'href');
  ok(/wa\.me\/\d*\?text=/.test(waHref) && decodeURIComponent(waHref).includes('/client and sign in with ' + FAM + ' or rohan.family@gmail.com') && !decodeURIComponent(waHref).includes(link.token), 'WhatsApp message says where to sign in and with which Gmail (no secret link)');
  await owner.screenshot({ path: path.join(SHOTS, 'clients-window.png') });
  await owner.click('#cp-close');

  // ── 20 Nov 2026 (Ravi): sort clients, a top bar that stays, desks in the bar, Back that only goes back ──
  { await owner.evaluate(() => window.MUTOS_CLIENTS.open()); await owner.waitForSelector('#cl-sort');
    const names = () => owner.$$eval('#cl-list .cl-row:not(.cl-pastsr) b', bs => bs.map(b => b.textContent.trim().toLowerCase()));
    await owner.selectOption('#cl-sort', 'za'); await owner.waitForTimeout(300); const za = await names();
    ok(za.length > 1 && za.every((n, i) => !i || za[i - 1].localeCompare(n) >= 0), 'Clients → Sort: Name Z–A puts ' + za[0] + ' first');
    await owner.selectOption('#cl-sort', 'az'); await owner.waitForTimeout(300); const az = await names();
    ok(az.every((n, i) => !i || az[i - 1].localeCompare(n) <= 0) && await owner.evaluate(() => localStorage.getItem('mutos-sort-clients')) === 'az', 'Name A–Z, and the choice is remembered on this device');
    await owner.fill('#cl-q', az[0].slice(0, 4)); await owner.waitForTimeout(150);
    ok((await owner.$$eval('#cl-list .cl-row', rs => rs.filter(r => r.style.display !== 'none').length)) >= 1, 'a search box on Coming up too');
    await owner.selectOption('#cl-sort', 'date'); await owner.waitForTimeout(200);
    for (let i = 0; i < 3 && await owner.$('.sb-modal-overlay'); i++) { await owner.keyboard.press('Escape'); await owner.waitForTimeout(150); }
    // dates sort by their year (9 Dec 2026, Ravi: Jan / Feb 2027 clients came first): a client next year shows its year and comes
    // after this year's in Coming up; in Find client data, clients whose shoots have started come before the coming ones
    { const ny = String(+istDay().slice(0, 4) + 1) + '-01-20', mk = (id, name, wed, d) => T.docs.set('events/' + id, { collection: 'events', id, data: { id, name, wedding: wed, date: d, slot: 'Evening', status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [] } });
      mk('ny-1', 'Nextyear Wedding', 'Nextyear', ny); mk('lw-1', 'Lastweek Wedding', 'Lastweek', istDay(-7));
      await owner.reload(); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
      await owner.evaluate(() => window.MUTOS_CLIENTS.open()); await owner.waitForSelector('#cl-sort'); await owner.waitForTimeout(200);
      const lbl = await owner.$eval('#cl-sort option[value="date"]', o => o.textContent), nb = await owner.$$eval('#cl-list .cl-row:not(.cl-pastsr) b', bs => bs.map(b => b.textContent.trim()));
      const nyRow = await owner.$eval('#cl-list .cl-row:has(b:text-is("Nextyear"))', r => r.textContent).catch(() => '');
      ok(/soonest first/.test(lbl) && nb[nb.length - 1] === 'Nextyear' && new RegExp(ny.slice(0, 4)).test(nyRow), 'Coming up → "Date, soonest first": next January\'s client comes last and its date shows the year (' + ny.slice(0, 4) + ')');
      for (let i = 0; i < 3 && await owner.$('.sb-modal-overlay'); i++) { await owner.keyboard.press('Escape'); await owner.waitForTimeout(150); }
      await owner.evaluate(() => window.MUTOS_CLIENTS.data()); await owner.waitForSelector('#fd-sort'); await owner.selectOption('#fd-sort', 'date'); await owner.waitForTimeout(200);
      const fd = await owner.$$eval('#fd-list [data-dw] b', bs => bs.map(b => b.textContent.trim()));
      ok(/recent first/.test(await owner.$eval('#fd-sort option[value="date"]', o => o.textContent)) && fd.indexOf('Lastweek') > -1 && fd.indexOf('Lastweek') < fd.indexOf('Nextyear'), 'Find client data → "Date, recent first": last week\'s client comes before next year\'s');
      await owner.selectOption('#fd-sort', 'up'); await owner.waitForTimeout(200);
      const up = await owner.$$eval('#fd-list [data-dw] b', bs => bs.map(b => b.textContent.trim()));
      ok(up.includes('Nextyear') && !up.includes('Lastweek') && up[up.length - 1] === 'Nextyear', '"Upcoming shoots (from today)": only clients with a shoot today or later, soonest first (last week\'s client is left out)');
      await owner.selectOption('#fd-sort', 'date');
      T.docs.delete('events/ny-1'); T.docs.delete('events/lw-1');
      for (let i = 0; i < 3 && await owner.$('.sb-modal-overlay'); i++) { await owner.keyboard.press('Escape'); await owner.waitForTimeout(150); }
      await owner.reload(); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); }
    // the top bar stays on top of the board while scrolling, the date bar under it
    await owner.click('#mutos-bar [data-mh-view="board"]'); await owner.waitForTimeout(400);
    await owner.evaluate(() => window.scrollTo(0, 4000)); await owner.waitForTimeout(200);
    const tops = await owner.evaluate(() => { const b = document.getElementById('mutos-bar').getBoundingClientRect(), g = document.querySelector('.sb-gobar'); return { bar: b.top, h: b.height, gobar: g ? g.getBoundingClientRect().top : null }; });
    ok(tops.bar === 0 && tops.gobar !== null && Math.abs(tops.gobar - tops.h) <= 2, 'scrolled down the board: the top bar stays at the top, the date bar right under it');
    // desks in the top bar
    await owner.click('#mutos-bar [data-open-desk="work"]'); await owner.waitForSelector('#mh-desk a.tile[href="/desk.html"]');
    ok(/Work desk/.test(await owner.textContent('#mh-desk')), 'the top bar has the desks: Work opens the Work desk');
    // computers: a page opened from a desk opens as a TAB under the top bar; the studio page stays (23 Nov 2026, Ravi: "Multiple tabs")
    await owner.click('#mh-desk a.tile[href="/desk.html?tab=drives"]'); await owner.waitForSelector('#mutos-tabs:not([hidden]) .mt-tab.on[data-tab^="t"]');
    const fr = () => owner.frames().find(f => /desk\.html/.test(f.url()));
    await owner.waitForFunction(() => { const f = document.querySelector('#mutos-frames iframe:not([hidden])'); return f && f.contentDocument && f.contentDocument.querySelector('header.hdr'); }, null, { timeout: 20000 });
    ok(/board\.html/.test(owner.url()) && /Drives/.test(await owner.textContent('#mutos-tabs .mt-tab.on')) && !!fr(), 'Work desk → Drives opens in a tab ("Drives"); the studio page stays open behind it');
    ok(await fr().evaluate(() => getComputedStyle(document.querySelector('header.hdr')).position) === 'sticky', 'the page in the tab keeps its own sticky top bar');
    await fr().evaluate(() => { window.__keep = 42; });
    await owner.click('#mutos-tabs .mt-tab[data-tab="home"]');
    ok(await owner.isHidden('#mutos-frames') && await owner.isVisible('#mutos-bar') && /Home/.test(await owner.textContent('#mutos-tabs .mt-tab.on')), 'the "Home & Board" tab shows the studio page again');
    await owner.click('#mh-desk a.tile[href="/cards.html"]').catch(async () => { await owner.click('#mutos-bar [data-open-desk="work"]'); await owner.click('#mh-desk a.tile[href="/cards.html"]'); });
    await owner.waitForFunction(() => document.querySelectorAll('#mutos-tabs .mt-tab[data-tab^="t"]').length === 2);
    ok((await owner.$$eval('#mutos-tabs .mt-tab', t => t.map(x => x.textContent.replace(/[✕🏠]/g, '').trim()))).join('|') === 'Home & Board|Drives|Cards', 'Cards opens a second tab: Home & Board · Drives · Cards');
    if (process.env.SHOTS) { await owner.waitForTimeout(1500); await owner.screenshot({ path: path.join(SHOTS, 'desktop-tabs.png') }); }
    await owner.click('#mutos-bar [data-open-desk="gear"]'); await owner.waitForSelector('#mh-desk');
    ok(await owner.isHidden('#mutos-frames') && /Home/.test(await owner.textContent('#mutos-tabs .mt-tab.on')), 'a top-bar desk button while a tab shows: back on Home & Board with that desk open');
    ok(await owner.evaluate(() => { const t = document.getElementById('mutos-tabs'), r = t.getBoundingClientRect(), el = document.elementFromPoint(r.left + 40, r.top + r.height / 2); return !!el && !t.contains(el); }), 'an open desk panel covers the tab strip (the strip no longer sits on top of windows)');
    await owner.click('#mh-desk .mh-x');
    await owner.click('#mutos-tabs .mt-tab[data-tab="t1"]');
    ok(await fr().evaluate(() => window.__keep) === 42, 'switching back to Drives: the same page, nothing reloaded (your place is kept)');
    await owner.click('#mutos-tabs .mt-tab[data-tab="t1"] .mt-x'); await owner.waitForFunction(() => document.querySelectorAll('#mutos-tabs .mt-tab[data-tab^="t"]').length === 1);
    ok(/Cards/.test(await owner.textContent('#mutos-tabs .mt-tab.on')) && !owner.frames().some(f => /desk\.html/.test(f.url())), '✕ closes the Drives tab; the next tab (Cards) shows');
    const cf = owner.frames().find(f => /cards\.html/.test(f.url())); await cf.waitForSelector('#mutos-back');
    await cf.evaluate(() => { window.__mark = 7; }); await owner.evaluate(() => { window.__top = 9; });
    ok(await cf.isVisible('#mutos-reload') && await owner.isVisible('#mutos-bar #mutos-reload'), '↻ Reload sits next to ‹ Back on the studio page and on a page in a tab');
    await cf.click('#mutos-reload');
    await owner.waitForFunction(() => { const f = [...document.querySelectorAll('#mutos-frames iframe')].find(x => /cards\.html/.test(x.src)); try { return f && f.contentWindow.__mark === undefined && f.contentDocument.querySelector('#mutos-reload'); } catch (e) { return false; } }, null, { timeout: 15000 });
    ok(await owner.evaluate(() => window.__top) === 9, '↻ in a tab reloads only that tab (the studio page and the other tabs stay)');
    await cf.click('#mutos-back'); await owner.waitForFunction(() => document.querySelector('#mutos-tabs .mt-tab.on').dataset.tab === 'home');
    ok(true, '"‹ Back" on a page in a tab goes to the Home & Board tab (it never leaves the studio page)');
    await owner.reload(); await owner.waitForSelector('#mutos-tabs:not([hidden]) .mt-tab[data-tab^="t"]', { timeout: 20000 });
    ok(/Cards/.test(await owner.textContent('#mutos-tabs')), 'the open tabs come back after a reload');
    await owner.click('#mutos-tabs .mt-tab[data-tab^="t"] .mt-x'); await owner.waitForSelector('#mutos-tabs[hidden]', { state: 'attached' });
    // Bill requests open as a tab of their own (24 Dec 2026)
    ok(await owner.evaluate(() => window.MUTOS_BILLREQ_TAB()), 'Bill requests: opened as a tab');
    await owner.waitForSelector('#mutos-tabs:not([hidden]) .mt-tab.on[data-tab^="t"]');
    { const bf = await (async () => { for (let i = 0; i < 50; i++) { const f = owner.frames().find(x => /only=billreq/.test(x.url())); if (f) return f; await owner.waitForTimeout(100); } return null; })();
      await bf.waitForFunction(() => document.documentElement.classList.contains('mutos-only'));
      ok(/Bill requests/.test(await owner.textContent('#mutos-tabs .mt-tab.on')) && await bf.evaluate(() => typeof window.MUTOS_BILLREQ_TAB === 'function' && window.MUTOS_BILLREQ_TAB() === false), 'the tab is "🧾 Bill requests", full size (no top bar), and does not open itself again'); }
    await owner.click('#mutos-tabs .mt-tab[data-tab^="t"] .mt-x'); await owner.waitForSelector('#mutos-tabs[hidden]', { state: 'attached' });
    await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
    await owner.click('#mutos-bar [data-open-desk="work"]'); await owner.waitForSelector('#mh-desk', { timeout: 10000 });
    // the phone's / browser's Back closes the open window and stays on the page
    await owner.waitForTimeout(300);   // the open desk adds its Back step ~30 ms after it opens
    const before = owner.url(); await owner.goBack(); await owner.waitForTimeout(400);
    ok(!(await owner.$('#mh-desk')) && owner.url() === before, 'browser Back with a desk open: the desk closes, the page stays');
    await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); }

  // ── 2. the family signs in with their Gmail and fills it in ──
  const visitor = await as(null);
  await visitor.goto(B + '/client.html?k=' + link.token); await visitor.waitForSelector('#gsign');
  ok(!(await visitor.$('.fn')), 'not signed in: only a "Sign in with Google" button, no details');
  ok(handle(null, { op: 'rpc', fn: 'client_get', args: { p_token: link.token } }).error, 'visitors cannot read a wedding even with the secret id');
  const stranger = await as('someone.else@gmail.com');
  await stranger.goto(B + '/client.html?k=' + link.token); await stranger.waitForFunction(() => /Not your booking/.test(document.body.textContent));
  ok(!(await stranger.$('.fn')), 'another Gmail cannot open the family\'s page');
  await stranger.goto(B + '/client.html'); await stranger.waitForFunction(() => /could not find your booking/.test(document.body.textContent));
  ok((await stranger.textContent('#top')).includes('someone.else@gmail.com'), 'and is told which Gmail they used');
  const fam = await as(FAM);
  await fam.goto(B + '/'); await fam.waitForURL('**/client.html'); await fam.waitForSelector('.fn');
  ok((await fam.textContent('#top')).includes(wed.title) && (await fam.$$('.fn:not(.sec)')).length === wed.events.length, 'client page shows their functions');
  const f0 = wed.events[0].id;
  ok(!(await fam.isVisible('[data-k="' + f0 + '"][data-f="time"]')), 'functions start as short cards (details hidden until tapped)');
  await fam.click('[data-open="' + f0 + '"]');
  const shortFn = wed.events.find(e => e.eventType !== 'full');
  if (shortFn) { if (shortFn.id !== f0) await fam.click('[data-open="' + shortFn.id + '"]'); ok(/5-hour coverage/.test(await fam.textContent('[data-card="' + shortFn.id + '"] .fn-body')) && await fam.isVisible('[data-card="' + shortFn.id + '"] .shortnote'), 'a short event warns: our team covers 5 hours from the start'); await fam.evaluate(() => window.scrollTo(0, 0)); await fam.screenshot({ path: path.join(SHOTS, 'client-short.png'), fullPage: true }); if (shortFn.id !== f0) await fam.click('[data-open="' + f0 + '"]'); }
  const fullFn = wed.events.find(e => e.eventType === 'full');
  if (fullFn) ok(!(await fam.$('[data-card="' + fullFn.id + '"] .shortnote')), 'no 5-hour note on a full-day event');
  await fam.fill('[data-k="' + f0 + '"][data-f="time"]', '19:30');
  // the time limit as they type (3 Dec 2026, Ravi): short = 7:30 pm – 12:30 am (5 h); full = from 7:30 pm
  { const covT = await fam.textContent('[data-cov="' + f0 + '"]'), isShort = wed.events[0].eventType !== 'full';
    ok(isShort ? /5-hour coverage · 7:30 pm – 12:30 am/.test(covT) && /reaching at 7:00 pm/.test(covT) : /Full-event coverage from 7:30 pm/.test(covT) && /reaches at 7:00 pm/.test(covT), 'typing the start time shows the coverage: ' + covT.slice(0, 60)); }
  await fam.fill('[data-k="' + f0 + '"][data-f="venue"]', 'Taj Mahal Hotel'); await fam.fill('[data-k="' + f0 + '"][data-f="address"]', 'Vipin Khand, Gomti Nagar, Lucknow');
  await fam.fill('[data-k="' + f0 + '"][data-f="map"]', 'https://maps.app.goo.gl/abc123'); await fam.fill('[data-k="' + f0 + '"][data-f="contact"]', 'Rahul (brother)'); await fam.fill('[data-k="' + f0 + '"][data-f="phone"]', '9876511111');
  await fam.click('#add-fn'); await fam.fill('[data-k="x0"][data-f="name"]', 'Tilak'); await fam.fill('[data-k="x0"][data-f="date"]', istDay(40)); await fam.fill('[data-k="x0"][data-f="venue"]', 'Home'); await fam.fill('[data-k="x0"][data-f="address"]', 'Indira Nagar'); await fam.fill('[data-k="x0"][data-f="time"]', '11:00');
  await fam.screenshot({ path: path.join(SHOTS, 'client-page.png'), fullPage: false });
  await fam.click('[data-card="x0"] [data-close]'); await fam.waitForTimeout(400);
  ok(applyCalls.some(x => x.key === wed.key && x.by === FAM), 'Done on a card puts the saved details on the board (client_apply_now), no Send needed');
  ok(/Ready/.test(await fam.textContent('[data-card="x0"] .fn-sum')) && /Ready/.test(await fam.textContent('[data-card="' + f0 + '"] .fn-sum')), 'filled functions show Ready');
  await fam.click('#send'); await fam.waitForFunction(() => /Sent to Muto/.test(document.getElementById('top').textContent));
  const it = T.client_itinerary.get(wed.key);
  ok(it && it.submitted_at && it.data[f0].venue === 'Taj Mahal Hotel' && it.data.extra[0].name === 'Tilak', 'answers and the extra function reach the studio');
  const prev = await as(OWNER);
  await prev.goto(B + '/client.html?k=' + link.token); await prev.waitForSelector('.fn');
  ok(await prev.isVisible('#studio-note') && await prev.isVisible('#save') && await prev.isHidden('#send') && !(await prev.$eval('.fn input', x => x.disabled)), 'owner opens the family\'s page and can edit it for them (only the family sends it)');
  ok(handle(null, { table: 'client_links', op: 'select', filters: [], order: [] }).error, 'visitors cannot list links');

  // ── 3. owner checks the answers and applies them ──
  await owner.evaluate(() => window.MUTOS_CLIENTS._load()); await owner.evaluate(() => document.dispatchEvent(new Event('mutos:updates'))); await owner.waitForTimeout(400);
  ok((await owner.textContent('#mh-body')).includes('Client itineraries'), 'Home "Needs you" shows client itineraries to check');
  await owner.click('[data-need="clients"]'); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  ok((await owner.textContent('.sb-modal')).includes('New answers to check'), 'Clients shows new answers');
  // opened from Needs you: the families who sent details come first, under their own heading (3 Dec 2026, Ravi)
  ok(await owner.isVisible('#cl-fresh') && await owner.$eval('#cl-list .cl-row', (r, k) => r.classList.contains('cl-new') && r.dataset.cl === k, wed.key), 'Needs you → Clients: "Sent new details" on top with this family first');
  await openCl(owner, wed.key);
  { // page visits (081, 27 Dec 2026, Ravi: "Can i see login history of clients?")
    const vs = [...T.client_visits.values()].filter(v => v.wedding_key === wed.key);
    ok(vs.length === 1 && vs[0].email === FAM && vs[0].device, 'the client opening their page is recorded once (reloads within 30 minutes are not counted again), with the device');
    await owner.waitForSelector('#cp-vbtn');
    ok(/Opened just now · 1 visit/.test(await owner.textContent('#cp-vis')), 'the client\'s page says "Opened just now · 1 visit"');
    await owner.click('#cp-vbtn');
    ok(await owner.isVisible('#cp-vlist') && (await owner.textContent('#cp-vlist')).includes(FAM), 'tap it: who opened it and when');
  }
  await owner.click('.cp-page [data-see="' + wed.key + '"]'); await owner.waitForSelector('.sb-modal [data-apply="' + f0 + '"]');
  await owner.click('.sb-modal [data-apply="' + f0 + '"]');
  const ev0 = await owner.evaluate(id => window.__boardApi.state().events.find(e => e.id === id), f0);
  ok(ev0.location.includes('Taj Mahal Hotel') && ev0.mapLink === 'https://maps.app.goo.gl/abc123' && /From client: starts 19:30 · contact Rahul/.test(ev0.notes) && ev0.callTime === '19:00', 'Apply to board: venue, map and notes on the shoot; report time = start 7:30 pm − 30 min = 19:00');
  const nBefore = await owner.evaluate(() => window.__boardApi.state().events.length);
  await owner.click('.sb-modal [data-add="0"]');
  ok(await owner.evaluate(([n, t, d]) => window.__boardApi.state().events.length === n + 1 && window.__boardApi.state().events.some(e => e.name === t + ' Tilak' && e.date === d && e.location === 'Home, Indira Nagar'), [nBefore, wed.title, istDay(40)]), 'new function added to the board as a shoot');
  await owner.screenshot({ path: path.join(SHOTS, 'client-answers.png') });
  await owner.click('#ca-ok'); await owner.waitForTimeout(500);
  ok(!!T.client_itinerary.get(wed.key).reviewed_at, 'marked as checked');
  await owner.waitForTimeout(4500);
  ok(T.client_feed.get(wed.key).data.functions.length === wed.events.length + 1, 'the family now sees the new function on their link too');

  // ── 3b. Needs you "All" stays open; right-click a button → Open in new tab (3 Dec 2026, Ravi) ──
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-needs .need', { timeout: 20000 });
  if (await owner.$('#mh-needs-all')) {
    await owner.click('#mh-needs-all'); await owner.waitForTimeout(200);
    const shown = () => owner.$$eval('#mh-needs .need', l => l.filter(x => !x.hidden).length);
    const all = await owner.$$eval('#mh-needs .need', l => l.length);
    ok(await shown() === all && /Show less/.test(await owner.textContent('#mh-needs-all')), 'Needs you → All shows every card, the button says Show less');
    await owner.click('[data-mh-view="board"]'); await owner.waitForTimeout(300); await owner.click('[data-mh-view="home"]'); await owner.waitForSelector('#mh-needs .need');
    ok(await shown() === all, 'going to another section and coming back keeps them all open');
    await owner.click('#mh-needs-all'); await owner.waitForTimeout(200);
    ok(await shown() === 4, 'Show less: back to 4');
  } else ok(true, '(4 or fewer Needs you cards here: nothing to keep open)');
  await owner.click('[data-desk="clients"]', { button: 'right' }); await owner.waitForSelector('#mutos-ctx');
  ok(/Open in new tab/.test(await owner.textContent('#mutos-ctx')) && /Copy link/.test(await owner.textContent('#mutos-ctx')) && !(await owner.$('#mh-desk')), 'right-click a desk: Open in new tab / new window / Copy link (the desk itself does not open)');
  const [nt] = await Promise.all([owner.context().waitForEvent('page'), owner.click('#mutos-ctx [data-act="tab"]')]);
  await nt.waitForSelector('#mh-desk [data-tile="clients"]', { timeout: 20000 });
  ok(/\/board\.html$/.test(new URL(nt.url()).pathname) && !/desk=/.test(nt.url()), 'the new tab opens the Clients desk (board.html?desk=clients, then the address is tidied)');
  await nt.close();
  const needK = await owner.getAttribute('#mh-needs .need', 'data-need');
  const [nt2] = await Promise.all([owner.context().waitForEvent('page'), owner.click('#mh-needs .need', { modifiers: ['ControlOrMeta'] })]);
  ok(nt2.url().includes('need=' + needK) && !(await owner.$('.sb-modal')), '⌘/Ctrl-click a Needs you card (' + needK + ') opens it in a new tab, not here');
  await nt2.close();
  await owner.goto(B + '/board.html?clients=new'); await owner.waitForSelector('.sb-modal #cl-list', { timeout: 20000 });
  ok(await owner.isVisible('.sb-modal #cl-list'), 'a family\'s phone notice (board.html?clients=new) opens Clients with new details first');
  await owner.goto(B + '/desk.html'); await owner.waitForSelector('.tab[data-tab="drives"]');
  await owner.click('.tab[data-tab="drives"]', { button: 'right' }); await owner.waitForSelector('#mutos-ctx');
  ok(true, 'page tabs (Work desk → Drives) have the menu too'); await owner.keyboard.press('Escape');
  ok(!(await owner.$('#mutos-ctx')), 'Esc closes it');

  // ── 4. attendance set-up by the owner ──
  await owner.goto(B + '/attendance.html'); await owner.waitForSelector('#tab-today .hello');
  await owner.click('.tab[data-tab="set"]'); await owner.waitForSelector('#s-here');
  await owner.click('#s-here'); await owner.waitForTimeout(600);
  ok(Math.abs(T.att_settings.get('1').office_lat - OFFICE.latitude) < 1e-6, 'owner sets the office location from the office');
  await owner.fill('#l-email', ACC); await owner.selectOption('#l-role', 'accountant'); await owner.click('#l-add'); await owner.waitForTimeout(300);
  await owner.fill('#l-email', KIOSK); await owner.selectOption('#l-role', 'kiosk'); await owner.click('#l-add'); await owner.waitForTimeout(300);
  ok(role(ACC) === 'accountant' && role(KIOSK) === 'kiosk', 'accountant and office-screen logins added');
  await owner.click('.tab[data-tab="people"]'); await owner.click('#pp-add'); await owner.waitForSelector('#f-email');
  await owner.fill('#f-email', STAFF); await owner.fill('#f-name', 'Neha Office'); await owner.fill('#f-sal', '30000'); await owner.fill('#f-start', '10:00'); await owner.selectOption('#f-off', '0'); await owner.fill('#f-leave', '1'); await owner.fill('#f-join', '2025-04-01');
  await owner.click('.sheet #go'); await owner.waitForTimeout(500);
  ok(T.employees.get(STAFF) && T.employees.get(STAFF).monthly_salary === 30000 && role(STAFF) === 'staff', 'office employee added, with a login');
  await owner.screenshot({ path: path.join(SHOTS, 'att-people.png') });

  // ── 5. the employee checks in at the office ──
  const st = await as(STAFF);
  await st.goto(B + '/'); await st.waitForURL('**/me.html'); await st.waitForSelector('#att .att');
  ok(!(await st.$('[data-go="shoots"]')) && !!(await st.$('[data-go="att"]')) && !!(await st.$('[data-go="req"]')) && !!(await st.$('[data-go="profile"]')), 'office employee: team home with check-in, My Attendance, My Requests, My Profile and no My Shoots');
  await st.goto(B + '/work.html'); await st.waitForSelector('#today .hero');
  ok(/Not checked in|Weekly off today|Holiday/.test(await st.textContent('#today')), 'employee lands on My work');   // on a Sunday the day says Weekly off today
  await st.click('[data-punch="in"]'); await st.waitForSelector('.sheet #code'); await st.fill('.sheet #code', '000000'); await st.click('.sheet #go'); await st.waitForTimeout(500);
  ok((await st.textContent('#toast')).includes('Wrong or old office code') && T.att_punch.size === 0, 'wrong office code refused');
  await st.click('[data-punch="in"]'); await st.fill('.sheet #code', CODE); await st.click('.sheet #go'); await st.waitForFunction(() => /In office since/.test(document.getElementById('today').textContent));
  ok([...T.att_punch.values()].some(p => p.email === STAFF && p.kind === 'in'), 'checked in with location and code');
  await st.context().setGeolocation(FAR);
  await st.click('[data-punch="lunch_out"]'); await st.fill('.sheet #code', CODE); await st.click('.sheet #go'); await st.waitForTimeout(500);
  ok((await st.textContent('#toast')).includes('not at the office'), 'away from the office → refused');
  await st.context().setGeolocation(OFFICE);
  await st.click('[data-punch="lunch_out"]'); await st.fill('.sheet #code', CODE); await st.click('.sheet #go'); await st.waitForFunction(() => /At lunch since/.test(document.getElementById('today').textContent));
  ok(true, 'lunch break marked');
  await st.screenshot({ path: path.join(SHOTS, 'work-today.png') });
  // requests
  await st.click('.tab[data-tab="req"]'); await st.click('[data-new="advance"]'); await st.fill('#r-amt', '40000'); await st.click('.sheet #go'); await st.waitForTimeout(300);
  ok([...T.att_requests.values()].length === 0, 'advance above one month\'s salary not sent');
  await st.fill('#r-amt', '12000'); await st.fill('#r-why', 'Bike repair'); await st.click('.sheet #go'); await st.waitForTimeout(400);
  await st.click('[data-new="leave"]'); await st.fill('#r-day', istDay(0)); await st.dispatchEvent('#r-day', 'change'); await st.fill('#r-why', 'Family function'); await st.click('.sheet #go'); await st.waitForTimeout(300);
  ok([...T.att_requests.values()].length === 1 && /at least a day before/.test(await st.textContent('#r-hint')), '091: same-day leave is refused (ask a day before; today only as an Emergency)');
  await st.fill('#r-day', istDay(3)); await st.fill('#r-to', istDay(6)); await st.dispatchEvent('#r-to', 'change'); await st.click('.sheet #go'); await st.waitForTimeout(300);
  ok([...T.att_requests.values()].length === 1 && /days in a row: needs 20 days notice/.test(await st.textContent('#r-hint')) && await st.$('.sheet #go'), '091: 3+ days in a row, 3 days ahead: refused (20 days notice), the form stays');
  await st.check('#r-emg'); await st.fill('#r-why', 'x'); await st.click('.sheet #go'); await st.waitForTimeout(300);
  ok([...T.att_requests.values()].length === 1, 'an emergency needs what happened');
  await st.uncheck('#r-emg'); await st.fill('#r-day', istDay(25)); await st.fill('#r-to', istDay(27)); await st.fill('#r-why', 'Family function'); await st.click('.sheet #go'); await st.waitForTimeout(400);
  const reqs = [...T.att_requests.values()];
  ok(reqs.some(r => r.kind === 'leave' && r.leave_type === 'planned' && r.emergency === false && r.day === istDay(25)), 'leave 25 days ahead is sent (type planned)');
  ok(reqs.length === 2 && reqs.every(r => r.email === STAFF && r.status === 'pending'), 'advance and leave requests waiting for Ravi');
  await st.screenshot({ path: path.join(SHOTS, 'work-requests.png') });

  // ── 6. owner decides, marks a holiday, runs last month's salary ──
  await owner.goto(B + '/attendance.html'); await owner.waitForSelector('#tab-today .card');
  ok((await owner.textContent('#tab-today')).includes('Neha Office'), 'Today shows who is in');
  { // 27 Nov 2026: back-date attendance (‹ Previous day, a date box, Next day ›, Today)
    ok(await owner.isDisabled('#td-next') && !(await owner.$('#td-today')), 'Today: "Next day" is off and there is no "Today" button');
    await owner.click('#td-prev'); await owner.waitForFunction(() => /Yesterday/.test(document.querySelector('#tab-today h1').textContent));
    ok(await owner.inputValue('#td-date') === istDay(-1) && !(await owner.isDisabled('#td-next')) && /absent/.test(await owner.textContent('#tab-today .statgrid')), '‹ Previous day shows yesterday (date box, "absent" instead of "not in yet")');
    await owner.fill('#td-date', istDay(-40)); await owner.dispatchEvent('#td-date', 'change');
    await owner.waitForFunction(d => document.getElementById('td-date').value === d && /Attendance/.test(document.querySelector('#tab-today h1').textContent), istDay(-40));
    ok(true, 'the date box opens any earlier day (40 days back, another month)');
    await owner.click('#td-today'); await owner.waitForFunction(() => /^Today$/.test(document.querySelector('#tab-today h1').textContent));
    ok((await owner.textContent('#tab-today')).includes('Neha Office'), '"Today" comes back to today');
  }
  { // 15 Dec 2026: the admin corrects a day himself (064_att_fix_day.sql): ✎ Correct on the day list → the profile opens on that day with the form
    await owner.click('#td-prev'); await owner.waitForFunction(() => /Yesterday/.test(document.querySelector('#tab-today h1').textContent));
    await owner.click('#tab-today [data-fix][data-prof="' + STAFF + '"]'); await owner.waitForSelector('#ap-fixform');
    ok(await owner.$('#apf-in') && await owner.$('#apf-lunch_out') && await owner.$('#apf-out'), '✎ Correct opens the profile on that day with check-in, lunch and check-out boxes');
    await owner.fill('#apf-out', '19:30'); await owner.click('#apf-go');
    ok(/Write why/.test(await owner.textContent('#apf-err')), 'a reason is required');
    await owner.fill('#apf-why', 'forgot to check out'); await owner.click('#apf-go');
    await owner.waitForFunction(() => /Corrected/.test((document.getElementById('ap-day') || {}).textContent || ''));
    const fx = [...T.att_punch.values()].find(x => x.email === STAFF && x.day === istDay(-1) && x.kind === 'out' && x.by_fix);
    ok(fx && fx.at === new Date(istDay(-1) + 'T19:30:00+05:30').toISOString() && /7:30 pm/.test(await owner.textContent('#ap-day')) && /corrected/.test(await owner.textContent('#ap-day')), 'saved: check-out 7:30 pm, shown as corrected on the day');
    ok([...T.att_log.values()].some(l => /forgot to check out/.test(l.what)), 'the reason is in the attendance log');
    { // Ravi's screenshot (15 Dec): times typed as 10:02 / 2:00 without AM/PM were "Nothing changed" in the browser's time box
      await owner.click('#ap-fix'); await owner.waitForSelector('#ap-fixform');
      ok(await owner.getAttribute('#apf-in', 'data-ap') === 'am' && await owner.getAttribute('#apf-lunch_out', 'data-ap') === 'pm', 'empty boxes start with AM for check-in, PM for lunch');
      await owner.fill('#apf-in', '10:02'); await owner.fill('#apf-lunch_out', '2:00'); await owner.fill('#apf-lunch_in', '2:30 pm'); await owner.fill('#apf-why', 'Not on app');
      if (process.env.SHOTS) await owner.locator('#ap-fixform').screenshot({ path: path.join(SHOTS, 'att-fix.png') });
      await owner.click('#apf-go'); await owner.waitForFunction(() => /Corrected/.test((document.getElementById('ap-day') || {}).textContent || ''));
      const at = k => { const p = [...T.att_punch.values()].find(x => x.email === STAFF && x.day === istDay(-1) && x.kind === k && x.by_fix); return p && p.at; };
      ok(at('in') === new Date(istDay(-1) + 'T10:02:00+05:30').toISOString() && at('lunch_out') === new Date(istDay(-1) + 'T14:00:00+05:30').toISOString() && at('lunch_in') === new Date(istDay(-1) + 'T14:30:00+05:30').toISOString(), 'typed 10:02 / 2:00 / 2:30 pm are saved as 10:02 am, 2:00 pm, 2:30 pm');
      await owner.click('#ap-fix'); await owner.fill('#apf-out', '25:99'); await owner.fill('#apf-why', 'x'); await owner.click('#apf-go');
      ok(/Check-out: write the time/.test(await owner.textContent('#apf-err')), 'a time that is not a time is named, not "Nothing changed"');
      await owner.fill('#apf-out', '7:30'); await owner.click('#apf-go');   // same as saved (7:30 PM)
      const same = await owner.textContent('#apf-err');
      ok(!/Nothing changed/.test(same) && /already saved/.test(same) && /Check-out 7:30 PM/.test(same) && /Check-in 10:02 AM/.test(same), 'saving the times already on record names them instead of "Nothing changed": ' + same);
      await owner.click('#apf-x');
    }
    { // 30 Dec 2026 (084): mark a day by hand (half day…) or give relief; the day says who did it
      await owner.click('#ap-mark'); await owner.waitForSelector('#ap-markform');
      await owner.click('#apm-go'); ok(/Pick what this day/.test(await owner.textContent('#apm-err')), 'Mark day: says to pick first');
      await owner.click('#apm-opts [data-mk="half"]'); await owner.click('#apm-go'); ok(/Write why/.test(await owner.textContent('#apm-err')), 'Mark day: a reason is required');
      await owner.fill('#apm-why', 'left early, personal work'); await owner.click('#apm-go');
      await owner.waitForFunction(() => /marked by Ravi/.test((document.getElementById('ap-day') || {}).textContent || ''));
      ok(/Half day · marked by Ravi/.test(await owner.textContent('#ap-day')) && /was Present/.test(await owner.textContent('#ap-markinfo')), 'marked half day: the day says "Half day · marked by Ravi (was Present…)"');
      await owner.click('#ap-mark'); await owner.click('#apm-opts [data-mk="clear"]'); await owner.fill('#apm-why', 'my mistake'); await owner.click('#apm-go');
      await owner.waitForFunction(() => !/marked by/.test((document.getElementById('ap-day') || {}).textContent || '') && /Saved/.test((document.getElementById('ap-day') || {}).textContent || ''));
      ok(!/marked by/.test(await owner.textContent('#ap-day')), 'Back to normal: the day is as the check-ins say again');
    }
    await owner.click('#ap-close'); await owner.click('#td-today'); await owner.waitForFunction(() => /^Today$/.test(document.querySelector('#tab-today h1').textContent));
  }
  await owner.click('.tab[data-tab="req"]'); await owner.waitForSelector('[data-ok]');
  const adv = reqs.find(r => r.kind === 'advance'), lv = reqs.find(r => r.kind === 'leave');
  owner.nextPrompt = '3000'; await owner.click('[data-ok="' + adv.id + '"]'); await owner.waitForTimeout(400);
  await owner.click('[data-ok="' + lv.id + '"]'); await owner.waitForTimeout(400);
  ok(T.att_requests.get(adv.id).status === 'approved' && T.att_requests.get(adv.id).per_month === 3000 && T.att_requests.get(lv.id).status === 'approved', 'owner approves the advance (₹3,000 a month) and the leave');
  await owner.click('.tab[data-tab="hol"]'); await owner.click('#h-add'); await owner.fill('#h-day', istDay(10)); await owner.fill('#h-name', 'Dev Deepawali'); await owner.check('[data-a="' + STAFF + '"]'); await owner.click('.sheet #go'); await owner.waitForTimeout(400);
  ok([...T.holidays.values()].some(h => h.name === 'Dev Deepawali' && h.ask_in.includes(STAFF)), 'holiday marked, with Neha asked to come in');
  // last month's check-ins for Neha
  const last = new Date(Date.UTC(+istDay().slice(0, 4), +istDay().slice(5, 7) - 2, 1)), lm = last.getUTCFullYear() + '-' + pad(last.getUTCMonth() + 1);
  const P = require('../public/payroll.js');
  P.monthDays(lm).filter(d => new Date(d + 'T00:00:00Z').getUTCDay() !== 0).slice(0, 20).forEach((d, i) => {
    const inT = i === 1 || i === 2 || i === 3 ? '10:40' : '09:55', put = (k, t) => { const id = newId(); T.att_punch.set(id, { id, email: STAFF, day: d, kind: k, at: new Date(d + 'T' + t + ':00+05:30').toISOString() }); };
    put('in', inT); put('lunch_out', '13:30'); put('lunch_in', '14:10'); put('out', '19:00');
  });
  await owner.click('.tab[data-tab="pay"]'); await owner.waitForSelector('#tab-pay .tbl');
  const prevShown = await owner.textContent('#tab-pay h2');
  if (Number(istDay().slice(8)) > 10) { await owner.click('#p-prev'); await owner.waitForTimeout(400); }
  const row = await owner.evaluate(() => [...document.querySelectorAll('#tab-pay tbody tr')].map(tr => tr.innerText));
  const expect = P.monthCalc({ emp: T.employees.get(STAFF), month: lm, punches: [...T.att_punch.values()].filter(p => p.email === STAFF && p.day.startsWith(lm)), advances: [T.att_requests.get(adv.id)] });
  ok(row[0].includes('Neha Office') && row[0].includes(String(expect.paidDays)) && expect.lates === 3 && expect.lateCut === 0.5, 'salary for ' + lm + ': ' + expect.paidDays + ' paid days, 3 lates = ½ day cut (' + prevShown + ')');
  await owner.fill('[data-adj="0"]', '500'); await owner.dispatchEvent('[data-adj="0"]', 'change'); await owner.fill('[data-note="0"]', 'Diwali bonus'); await owner.dispatchEvent('[data-note="0"]', 'change');
  await owner.screenshot({ path: path.join(SHOTS, 'att-salary.png') });
  await owner.click('#p-lock'); await owner.waitForSelector('#tab-pay .ans.ok');
  const slip = T.payslips.get(lm + '|' + STAFF);
  ok(T.payroll_runs.get(lm).status === 'locked' && slip && slip.data.net === expect.net + 500, 'month locked; payslip ₹' + (slip && slip.data.net) + ' = salary − ₹3,000 advance + ₹500 bonus');
  ok(T.att_requests.get(adv.id).recovered === 3000, 'advance recovery recorded (₹9,000 left)');
  ok(handle(OWNER, { table: 'payroll_runs', op: 'update', filters: [['eq', 'month', lm]], rows: [{ data: {} }] }).error, 'a locked month cannot change');
  // attendance profile: tap the name on the salary list (opens on that month)
  await owner.click('#tab-pay [data-prof="' + STAFF + '"]'); await owner.waitForSelector('#att-profile .ap-sum');
  ok((await owner.textContent('#ap-month')) === new Date(lm + '-01T12:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }), 'profile opens on the month tapped');
  const sum = await owner.$$eval('#att-profile .ap-sum > div', d => d.map(x => x.innerText.replace(/\s+/g, ' ')));
  ok(sum.includes('3 Late') && sum.some(x => /Present$/.test(x)) && sum.some(x => /Paid leave left$/.test(x)), 'profile summary: ' + sum.join(', '));
  await owner.waitForFunction(() => /Avg check-in/.test(document.getElementById('ap-habits').textContent) && /Paid days/.test(document.getElementById('ap-slips').textContent));
  ok((await owner.textContent('#ap-habits')).includes(':') && (await owner.textContent('#ap-slips')).includes('₹'), 'habits over 3 months and the locked payslip are on the profile');
  ok((await owner.textContent('#ap-req')).includes('Advance') && (await owner.textContent('#ap-req')).includes('to recover'), 'requests with the advance still to recover');
  const lateDay = P.monthDays(lm).filter(d => new Date(d + 'T00:00:00Z').getUTCDay() !== 0)[1];
  await owner.click('#ap-cal [data-d="' + lateDay + '"]'); await owner.waitForFunction(() => /Check-in/.test(document.getElementById('ap-day').textContent));
  ok((await owner.textContent('#ap-day')).includes('10:40 am') && (await owner.textContent('#ap-day')).includes('Late'), 'tap a day: late, check-in 10:40 am and the other taps');
  await owner.screenshot({ path: path.join(SHOTS, 'att-profile.png') });
  { // 15 Dec 2026 (066): mark salary paid on the profile, part now and the rest later; the Salary tab and the employee follow
    await owner.waitForSelector('#ap-paid [data-pm="' + lm + '"]');
    ok(/Not paid/.test(await owner.textContent('#ap-paid [data-pm="' + lm + '"]')), 'profile: the locked month shows "Not paid"');
    await owner.click('#ap-paid [data-pmark="' + lm + '"]'); await owner.waitForSelector('#app-form');
    ok(Number(await owner.inputValue('#app-amt')) === slip.data.net && await owner.inputValue('#app-m') === lm, 'Mark paid: month and the full amount to pay are filled in');
    await owner.fill('#app-amt', '10000'); await owner.click('#app-mode [data-m="upi"]'); await owner.fill('#app-ref', 'UPI42'); await owner.click('#app-go');
    await owner.waitForFunction(m => /Part paid/.test(document.querySelector('#ap-paid [data-pm="' + m + '"]').textContent), lm);
    const p1 = [...T.salary_payments.values()].find(x => x.email === STAFF && x.month === lm);
    ok(p1 && p1.amount === 10000 && p1.mode === 'upi' && p1.ref === 'UPI42' && p1.paid_on === istDay(), 'saved: ₹10,000 by UPI today, shown as "Part paid"');
    await owner.click('#ap-paid [data-pmark="' + lm + '"]'); await owner.waitForSelector('#app-form');
    ok(Number(await owner.inputValue('#app-amt')) === slip.data.net - 10000, 'the next payment starts with what is left');
    await owner.click('#app-go'); await owner.waitForFunction(m => /\bPaid\b/.test(document.querySelector('#ap-paid [data-pm="' + m + '"] .pill').textContent), lm);
    ok(true, 'paid in full: the month says "Paid"');
    if (process.env.SHOTS) await owner.locator('#ap-paid').screenshot({ path: path.join(SHOTS, 'att-paid.png') });
  }
  await owner.click('#ap-prev'); await owner.waitForSelector('#att-profile .ap-sum'); ok(true, 'move between months');
  await owner.click('#ap-close'); ok(!(await owner.$('#att-profile')), 'profile closes');
  await owner.waitForFunction(e => { const t = document.querySelector('#tab-pay .p-paid[data-pe="' + e + '"]'); return t && /Paid/.test(t.textContent); }, STAFF);
  ok(true, 'Salary tab: the person shows "Paid"');

  // ── 7. accountant prepares only; employee sees the payslip; office screen shows the code ──
  const acc = await as(ACC, { viewport: { width: 1280, height: 900 } });
  await acc.goto(B + '/'); await acc.waitForURL('**/attendance.html'); await acc.waitForSelector('#tab-today .card');
  ok(!(await acc.$('#tab-today [data-fix]')), 'accountant has no ✎ Correct button');
  await acc.click('.tab[data-tab="req"]'); ok((await acc.$$('[data-ok]')).length === 0, 'accountant cannot approve requests');
  await acc.click('.tab[data-tab="pay"]'); await acc.waitForSelector('#tab-pay .tbl'); ok(!(await acc.$('#p-lock')), 'accountant has no Lock button');
  await acc.click('.tab[data-tab="people"]'); await acc.click('#tab-people button.chip[data-prof="' + STAFF + '"]'); await acc.waitForSelector('#att-profile .ap-sum');
  ok((await acc.textContent('#att-profile')).includes('Neha Office'), 'accountant opens an employee\'s attendance from People'); await acc.click('#ap-close');
  await st.click('.tab[data-tab="month"]'); await st.waitForSelector('#m-late .ap-sum'); ok(true, 'the employee sees the same summary on their Month tab');
  // the gear manager is also an employee: a "My attendance" card on the Gear desk opens the team home with Check in
  const GEARE = 'gear.manager@gmail.com';
  T.members.set(GEARE, { email: GEARE, role: 'gear', display_name: 'Gear Manager' });
  T.employees.set(GEARE, Object.assign({}, T.employees.get(STAFF), { email: GEARE, name: 'Gear Manager', person_key: null, active: true }));
  const gm = await as(GEARE);
  await gm.goto(B + '/'); await gm.waitForURL('**/gear.html'); await gm.waitForSelector('#my-att', { timeout: 15000 });
  ok((await gm.textContent('#my-att')).includes('Not checked in yet'), 'gear manager: "My attendance" card on the Gear desk Home');
  await gm.click('#my-att'); await gm.waitForURL('**/me.html'); await gm.waitForSelector('#att [data-punch="in"]');
  ok(await gm.isVisible('#to-gear'), 'it opens the team home with Check in, and a Gear desk link back');
  await st.click('.tab[data-tab="pay"]'); await st.waitForSelector('#slips [data-slip]');
  ok(/Paid \d/.test(await st.textContent('#slips [data-slip="' + lm + '"]')), 'employee: the payslip says when it was paid (066)');
  await st.click('#slips [data-slip]'); await st.waitForSelector('#slip .lines');
  ok((await st.textContent('#slip')).includes('Diwali bonus') && (await st.textContent('#slip')).includes('Advance recovery'), 'employee sees the payslip with every line');
  await st.screenshot({ path: path.join(SHOTS, 'work-payslip.png') });
  const ks = await as(KIOSK, { viewport: { width: 1024, height: 700 } });
  await ks.goto(B + '/'); await ks.waitForURL('**/office.html'); await ks.waitForFunction(c => document.getElementById('code').textContent === c, CODE);
  ok(true, 'office screen shows the check-in code');
  await ks.screenshot({ path: path.join(SHOTS, 'office-screen.png') });
  ok(rpc('att_office_code', {}, STAFF).error, 'employees cannot get the code themselves');

  // ── 8. a shooter who is also an employee gets a Work tab on their crew page ──
  T.members.set(CREWE, { email: CREWE, role: 'crew', person_key: 'hamza', display_name: 'Hamza' });
  T.crew_feed.set('hamza', { person_key: 'hamza', name: 'Hamza', data: { name: 'Hamza', shoots: [] } });
  T.employees.set(CREWE, { email: CREWE, name: 'Hamza', person_key: 'hamza', monthly_salary: 20000, start_time: '10:00', weekly_off: 2, paid_leave: 0, shoot_type: 'B', active: true });
  const cr = await as(CREWE);
  await cr.goto(B + '/'); await cr.waitForURL('**/me.html'); await cr.waitForSelector('[data-go="att"]');
  ok(!!(await cr.$('[data-go="shoots"]')) && !!(await cr.$('#att .att')), 'crew on salary: team home has check-in and My Shoots');
  ok(true, 'crew employee sees the Work tab');
  await cr.click('[data-go="att"]'); await cr.waitForURL('**/work.html?tab=month'); await cr.waitForSelector('#nav-home'); await cr.click('.bnav .tab[data-tab="today"]');
  ok(true, '… and My shoots from the Work page');

  // check in and out straight from the team home
  await cr.goto(B + '/me.html'); await cr.waitForSelector('#att [data-punch="in"]');
  ok((await cr.textContent('#att-state')) === 'Not checked in', 'team home: "Not checked in" with one big Check in button');
  if (process.env.SHOTS) await cr.screenshot({ path: path.join(process.env.SHOTS, 'team-home.png') });
  await cr.click('#att [data-punch="in"]'); await cr.waitForSelector('.sheet #code'); await cr.fill('.sheet #code', CODE); await cr.click('.sheet #go');
  await cr.waitForFunction(() => document.getElementById('att-state') && document.getElementById('att-state').textContent === 'In office');
  ok([...T.att_punch.values()].some(x => x.email === CREWE && x.kind === 'in'), 'checks in from the team home (same office code and location check)');
  ok((await cr.textContent('#att [data-punch="out"]')) === 'Check out' && !!(await cr.$('#att [data-punch="lunch_out"]')), 'then the big button is Check out, with Lunch break below');
  // a mis-tapped check-out: Undo within 10 minutes, then check out again later
  await cr.click('#att [data-punch="out"]'); await cr.fill('.sheet #code', CODE); await cr.click('.sheet #go');
  await cr.waitForFunction(() => document.getElementById('att-state').textContent === 'Checked out');
  ok(!!(await cr.$('#att-undo')), 'right after checking out: "Tapped by mistake? Undo" shows');
  await cr.click('#att-undo'); await cr.waitForFunction(() => document.getElementById('att-state').textContent === 'In office');
  ok(![...T.att_punch.values()].some(x => x.email === CREWE && x.kind === 'out') && !!(await cr.$('#att [data-punch="out"]')), 'Undo takes the check-out back: in office again, Check out button back');
  ok((await cr.getAttribute('#att-fix', 'href')).includes('new=fix&what=in'), '"Wrong time?" opens a correction with Check-in picked (not checked out yet)');
  await cr.click('#att-fix'); await cr.waitForSelector('.sheet #r-kind');
  ok(await cr.$eval('.sheet #r-kind', x => x.value) === 'in' && await cr.$eval('.sheet #r-day', x => x.value) === istDay(), '… the correction form opens for today, Check-in already chosen');
  await cr.fill('.sheet #r-time', '10:00'); await cr.fill('.sheet #r-why', 'Tapped late, came at 10'); await cr.click('.sheet #go'); await cr.waitForTimeout(800);
  ok([...T.att_requests.values()].some(r => r.email === CREWE && r.kind === 'fix' && r.fix_kind === 'in' && r.fix_time.startsWith('10:00')), 'check-in correction sent to Ravi');
  await cr.goto(B + '/me.html'); await cr.waitForSelector('#att [data-punch="out"]');
  await cr.click('[data-go="req"]'); await cr.waitForSelector('.sheet a[href="/crew.html?tab=away"]');
  ok(!!(await cr.$('.sheet a[href="/work.html?tab=req"]')), 'My Requests: leave/advance/correction, and day off from shoots');
  await cr.click('.sheet #cx');
  if (process.env.SHOTS) await cr.screenshot({ path: path.join(process.env.SHOTS, 'team-home-in.png') });

  // ── 9. work desk: people register, jobs, editors' daily report ──
  const shooterId = n => [...T.docs.values()].filter(r => r.collection === 'shooters' && String(r.data.name).trim().toLowerCase() === n.toLowerCase()).map(r => r.id);
  ['Shrey', 'Adesh', 'Hamza', 'Saif', 'Imran', 'Kaushal'].forEach((n, i) => { const id = crypto.randomUUID(); T.people.set(id, { id, code: 'M' + String(i + 1).padStart(3, '0'), name: n, title: n === 'Imran' ? 'Photo/Album Designer' : 'Video Editor', email: null, phone: null, skills: [], crew_keys: n === 'Hamza' ? ['hamza', ...shooterId('Hamza')] : shooterId(n), active: true }); });
  const PP = n => [...T.people.values()].find(p => p.name === n);
  const PARTNER = 'partner.test@gmail.com', IMRAN = 'imran.album@gmail.com';
  T.members.set(PARTNER, { email: PARTNER, role: 'manager', display_name: 'Partner' });
  { // 15 Dec 2026 (065): managers get every Attendance tab; they decide leave / corrections (not advances), mark holidays, correct a day
    const lv = newId(); T.att_requests.set(lv, { id: lv, email: STAFF, kind: 'leave', day: istDay(4), status: 'pending', reason: 'cousin wedding', recovered: 0, created_at: new Date().toISOString() });
    const av = newId(); T.att_requests.set(av, { id: av, email: STAFF, kind: 'advance', amount: 2000, status: 'pending', reason: 'bike', recovered: 0, created_at: new Date().toISOString() });
    const mg = await as(PARTNER, { viewport: { width: 1280, height: 900 } });
    await mg.goto(B + '/board.html'); await mg.waitForSelector('[data-desk="people"]'); await mg.click('[data-desk="people"]');
    ok(await mg.$('#mh-desk a.tile[href="/attendance.html"]') && await mg.$('#mh-desk a.tile[href="/attendance.html?tab=hist"]'), 'manager: People desk has Attendance and Salary history');
    await mg.goto(B + '/attendance.html'); await mg.waitForSelector('#tab-today .card');
    ok(/manager/.test(await mg.textContent('#who')) && await mg.$('.tab[data-tab="pay"]') && await mg.$('#tab-today [data-fix]'), 'manager: Attendance opens with every tab and ✎ Correct');
    await mg.click('.tab[data-tab="req"]'); await mg.waitForSelector('#tab-req .card');
    ok(await mg.$('[data-ok="' + lv + '"]') && !(await mg.$('[data-ok="' + av + '"]')), 'manager: Approve on the leave, not on the advance');
    await mg.click('[data-ok="' + lv + '"]'); await mg.waitForFunction(() => /Approved/.test(document.getElementById('toast').textContent));
    ok(T.att_requests.get(lv).status === 'approved' && T.att_requests.get(av).status === 'pending', 'manager approved the leave; the advance waits for Ravi');
    await mg.click('.tab[data-tab="pay"]'); await mg.waitForSelector('#tab-pay .tbl'); ok(!(await mg.$('#p-lock')), 'manager sees salaries but has no Lock button');
    await mg.click('.tab[data-tab="hol"]'); ok(await mg.$('#h-add'), 'manager can mark a holiday');
    await mg.context().close();
  }
  owner.on('dialog', dg => dg.accept().catch(() => {}));
  await owner.goto(B + '/desk.html?tab=people'); await owner.waitForSelector('[data-p]');
  await owner.waitForFunction(() => /Filled 1 Gmail/.test(document.getElementById('toast').textContent));
  await owner.click('.bnav .tab[data-tab="month"]'); await owner.waitForFunction(() => !document.getElementById('tab-month').hidden);
  ok(/[?&]tab=month/.test(owner.url()), 'Work desk: the address follows the tab (?tab=month)');
  await owner.reload(); await owner.waitForFunction(() => document.getElementById('tab-month') && !document.getElementById('tab-month').hidden && document.getElementById('tab-jobs').hidden);
  ok(true, 'Work desk: reload stays on Month');
  await owner.goto(B + '/desk.html?tab=people'); await owner.waitForSelector('[data-p]');
  ok(PP('Hamza').email === CREWE, 'People: Gmail filled from the crew login (Hamza)');
  ok((await owner.textContent('#tab-people')).includes('M006') && (await owner.textContent('#tab-people')).includes('No Gmail yet'), 'People list shows codes and who cannot sign in yet');
  await owner.click('[data-p="' + PP('Imran').id + '"]'); await owner.waitForSelector('#pe');
  await owner.fill('#pe', 'Imran.Album@gmail.com'); await owner.fill('#pu', 'imran@okhdfc'); await owner.selectOption('#pit', 'Aadhaar'); await owner.fill('#pil', '4321'); await owner.check('#psk input[value="album"]');
  await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok(PP('Imran').email === IMRAN && PP('Imran').skills.includes('album') && (T.people_private.get(PP('Imran').id) || {}).upi === 'imran@okhdfc' && T.people_private.get(PP('Imran').id).id_last4 === '4321', 'owner saves Gmail, skills, UPI and the last 4 ID digits');
  ok((T.members.get(IMRAN) || {}).role === 'staff', 'an office-only editor gets a login');
  await owner.click('#padd'); await owner.fill('#pn', ' Kuldeep '); await owner.fill('#pt', 'Data manager'); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok((PP('Kuldeep') || {}).code === 'M007', 'a new person gets the next code (M007)');
  // jobs
  await owner.click('.bnav .tab[data-tab="jobs"]'); await owner.click('#add'); await owner.waitForSelector('#aw');
  const wk = await owner.$eval('#aw', s => s.options[1].value);
  // the client's After shoot (from the bill): Reel and Photo editing → jobs linked to those rows (24 Dec 2026)
  const dReel = crypto.randomUUID(), dLr = crypto.randomUUID();
  T.client_deliveries.set(dReel, { id: dReel, wedding_key: wk, kind: 'bill', title: 'Reel', status: 'waiting', sort: 0 }); T.client_deliveries.set(dLr, { id: dLr, wedding_key: wk, kind: 'bill', title: 'Photo editing', status: 'waiting', sort: 1 });
  await owner.selectOption('#aw', wk); await owner.waitForSelector('#as .asrow');
  const nFn = 1;
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'desk-add.png') });
  await owner.check('#as input[value="' + dReel + '"]'); await owner.check('#as input[value="' + dLr + '"]'); await owner.selectOption('#ap', PP('Hamza').id); await owner.fill('#ad', istDay(-1));
  await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  const hj = () => [...T.work_jobs.values()].filter(j => j.assignee === PP('Hamza').id);
  ok(hj().length === 2 && hj().every(j => j.wedding_key === wk && j.event_ids.length >= nFn && !j.fn_label && j.delivery && ['reel', 'lr'].includes(j.kind) && j.due === istDay(-1) && j.created_by === OWNER), 'owner adds Reel + LR edit for the whole wedding, assigned to Hamza');
  await owner.waitForFunction(() => { const b = document.querySelector('[data-v="overdue"] b'); return b && b.textContent === '2'; }, null, { timeout: 8000 }).catch(() => {});
  ok((await owner.textContent('#tab-jobs')).includes('overdue') && await owner.$eval('[data-v="overdue"] b', b => b.textContent) === '2', 'jobs past their due date show as overdue');
  await owner.click('#add'); await owner.selectOption('#aw', wk); await owner.waitForSelector('#as .asrow');
  ok(await owner.$eval('#as input[value="' + dReel + '"]', i => i.disabled) && hj().length === 2, 'the same job is not added twice (its row is greyed out)');
  T.client_deliveries.delete(dReel); T.client_deliveries.delete(dLr); hj().forEach(j => { j.delivery = null; });   // keep the client's After shoot clean for the later checks
  await owner.click('#cx');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'desk-jobs.png'), fullPage: true });
  const sj = crypto.randomUUID(); T.work_jobs.set(sj, { id: sj, wedding_key: wk, wedding_title: 'X', kind: 'trailer', assignee: PP('Saif').id, status: 'todo', progress: 0, count_done: 0, round: 1, event_ids: [] });
  // the editor
  await cr.goto(B + '/me.html'); await cr.waitForSelector('[data-go="work"]');
  await cr.click('[data-go="work"]'); await cr.waitForURL('**/mywork.html'); await cr.waitForSelector('.job');
  ok(await cr.$$eval('.job', x => x.length) === 2, 'Hamza sees only his 2 jobs on My work (not Saif\'s)');
  const reel = hj().find(j => j.kind === 'reel'), lr = hj().find(j => j.kind === 'lr');
  await cr.fill('.job[data-j="' + reel.id + '"] [data-f="progress"]', '40'); await cr.fill('.job[data-j="' + reel.id + '"] [data-f="drive"]', 'M 5');
  await cr.click('.job[data-j="' + reel.id + '"] [data-st="editing"]'); await cr.waitForFunction(() => /Started/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'editing' && reel.progress === 40 && reel.drive === 'M 5' && reel.started_at, 'editor starts the reel with progress and drive');
  // 027: Start tapped by mistake → put back; then start again
  await cr.waitForSelector('.job[data-j="' + reel.id + '"] [data-undo]');
  ok(/Back to Not started/.test(await cr.textContent('.job[data-j="' + reel.id + '"] [data-undo]')), 'after Start: "Tapped by mistake? Back to Not started"');
  await cr.click('.job[data-j="' + reel.id + '"] [data-undo]'); await cr.waitForFunction(() => /Put back to/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'todo' && !reel.started_at && !(await cr.$('.job[data-j="' + reel.id + '"] [data-undo]')), 'put back to To do (started time cleared, no more undo)');
  await cr.click('.job[data-j="' + reel.id + '"] [data-st="editing"]'); await cr.waitForFunction(() => /Started/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'editing', 'and started again');
  // 027: where the client's data is
  { const d1 = crypto.randomUUID(); T.drives.set(d1, { id: d1, name: 'Z 9', kind: 'SSD', status: 'in_use', owner_type: 'studio', holder: null });
    const i1 = crypto.randomUUID(); T.drive_items.set(i1, { id: i1, drive: d1, wedding_key: reel.wedding_key, title: reel.wedding_title + ' · Haldi', what: 'raw', added_at: new Date().toISOString() }); }
  await cr.click('.job[data-j="' + reel.id + '"] [data-data]'); await cr.waitForFunction(() => /Z 9/.test((document.getElementById('jd-body') || {}).textContent || ''));
  ok(/Raw/.test(await cr.textContent('#jd-body')) && /In the office/.test(await cr.textContent('#jd-body')), '"Where is the data?" on his job: the raw footage is on Z 9, in the office');
  await cr.screenshot({ path: path.join(SHOTS, 'job-data.png') });
  await cr.click('#jd-x');
  // "Open ›" goes to the Drives tab with Z 9 open at that folder and the line's panel open
  await cr.click('.job[data-j="' + reel.id + '"] [data-data]'); await cr.waitForSelector('#jd-body .jd-open');
  await cr.click('#jd-body .jd-open'); await cr.waitForSelector('.fo-crumbs', { timeout: 10000 });
  ok(!(await cr.isHidden('#tab-drives')) && /Z 9/.test(await cr.evaluate(() => [...document.querySelectorAll('.sheet-bg h3')].map(h => h.textContent).join(' '))), '"Open ›" opens Z 9 in Drives with that folder\'s panel');
  await cr.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
  await cr.click('.bnav .tab[data-tab="jobs"]'); await cr.waitForSelector('.job[data-j="' + reel.id + '"]');
  [...T.drive_items.values()].filter(i => T.drives.get(i.drive).name === 'Z 9').forEach(i => T.drive_items.delete(i.id)); [...T.drives.values()].filter(d => d.name === 'Z 9').forEach(d => T.drives.delete(d.id));   // leave the register as the later checks expect
  if (process.env.SHOTS) await cr.screenshot({ path: path.join(SHOTS, 'mywork-jobs.png'), fullPage: true });
  ok(rpc('x', {}, CREWE) && handle(CREWE, { table: 'work_jobs', op: 'update', filters: [['eq', 'id', reel.id]], rows: [{ status: 'final' }] }).error && handle(CREWE, { table: 'work_jobs', op: 'update', filters: [['eq', 'id', reel.id]], rows: [{ due: '2030-01-01' }] }).error, 'editor cannot mark final or move the due date');
  await cr.click('.bnav .tab[data-tab="rep"]'); await cr.waitForSelector('.rline');
  await cr.check('.rline[data-j="' + reel.id + '"] input[type=checkbox]'); await cr.fill('.rline[data-j="' + reel.id + '"] [data-r="progress"]', '60'); await cr.fill('.rline[data-j="' + reel.id + '"] [data-r="hours"]', '4');
  await cr.check('.rline[data-j="' + lr.id + '"] input[type=checkbox]'); await cr.fill('.rline[data-j="' + lr.id + '"] [data-r="count"]', '350');
  await cr.check('.rline[data-j=""] input[type=checkbox]'); await cr.click('#send');
  await cr.waitForFunction(() => /Write what the other work was/.test(document.getElementById('toast').textContent));
  await cr.fill('.rline[data-j=""] [data-r="note"]', 'Data copy from cards'); await cr.fill('.rline[data-j=""] [data-r="hours"]', '2');
  if (process.env.SHOTS) await cr.screenshot({ path: path.join(SHOTS, 'mywork-report.png'), fullPage: true }); await cr.click('#send');
  await cr.waitForFunction(() => /Report sent/.test(document.getElementById('toast').textContent));
  const reps = [...T.work_reports.values()].filter(r => r.person === PP('Hamza').id);
  ok(reps.length === 3 && reps.every(r => r.day === istDay() && r.by_email === CREWE), 'daily report saved: 2 jobs + other work');
  ok(reel.progress === 60 && lr.count_done === 350 && lr.status === 'editing', 'the report moves the jobs forward (60%, 350 photos, LR started)');
  ok(handle(CREWE, { table: 'work_reports', op: 'insert', rows: [{ person: PP('Saif').id, note: 'fake' }] }).error && handle(CREWE, { table: 'work_reports', op: 'insert', rows: [{ person: PP('Hamza').id, job: sj }] }).error, 'cannot report for someone else or on someone else\'s job');
  // past days (20 Nov 2026, Ravi: "Employees can see their work report of any day in past")
  { const old = istDay(-12), id = 'rep-old-1'; T.work_reports.set(id, { id, person: PP('Hamza').id, day: old, job: null, hours: 5, note: 'Album selection for Sharma', at: old + 'T12:00:00Z', by_email: CREWE });
    await cr.click('[data-day="past"]'); await cr.waitForSelector('.past-day');
    const pl = await cr.textContent('#tab-rep');
    ok((await cr.$$('.past-day')).length === 2 && /3 entries/.test(pl) && /1 entry · 5 h/.test(pl), 'Past days: every day he reported (today 3 entries, 12 days ago 1 entry · 5 h)');
    await cr.click('.past-day[data-pd="' + old + '"]'); await cr.waitForSelector('#past-head');
    ok(/Album selection for Sharma/.test(await cr.textContent('#tab-rep')), 'tap a day: what he wrote that day');
    await cr.fill('#past-d', istDay(-30)); await cr.dispatchEvent('#past-d', 'change'); await cr.waitForFunction(() => /No report sent for this day/.test(document.getElementById('tab-rep').textContent));
    ok(true, 'any date: "No report sent for this day" when there is none');
    await cr.click('[data-day="' + istDay() + '"]'); await cr.waitForSelector('.rline');
    T.work_reports.delete(id); }
  // the desk sees it
  await owner.click('.bnav .tab[data-tab="today"]'); await owner.waitForFunction(() => /1 of 7 reported/.test(document.body.textContent));
  const rt = await owner.textContent('#rl');
  ok(rt.includes('Data copy from cards') && rt.includes('350 photos') && /No report yet:.*Saif/.test(rt), 'Reports: Hamza\'s lines and who has not reported');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'desk-reports.png'), fullPage: true });
  await owner.click('.bnav .tab[data-tab="jobs"]'); await owner.click('[data-job="' + reel.id + '"]'); await owner.waitForSelector('#chg');
  await owner.click('#chg'); await owner.waitForFunction(() => /round 2/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'changes' && reel.round === 2, 'client asked for changes: round 2');
  await cr.click('.bnav .tab[data-tab="jobs"]'); await cr.reload(); await cr.waitForSelector('.job.chg [data-st="editing"]');
  ok((await cr.textContent('.job.chg')).includes('Round 2') && await cr.isVisible('#nav-chg'), 'editor sees the changes first, marked Round 2');
  await cr.click('.job.chg [data-st="editing"]'); await cr.waitForFunction(() => /Started/.test(document.getElementById('toast').textContent));
  await cr.click('.job[data-j="' + reel.id + '"] [data-hand]'); await cr.waitForSelector('#ho-link');
  await cr.fill('#ho-link', 'https://drive.google.com/reel-r2'); await cr.click('#ho-go'); await cr.waitForFunction(() => /Handed over/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'rendered' && reel.progress === 100, 'editor hands it over (rendered, 100%)');
  ok(reviewPings > 0, 'after a handover the editor\'s page asks the server to tell the admin and managers (' + reviewPings + ')');
  await owner.click('[data-job="' + reel.id + '"]'); await owner.waitForSelector('#fin');
  ok(/60%.*4 h/.test(await owner.textContent('#hist')) || /4 h/.test(await owner.textContent('#hist')), 'the job shows its report history');
  await owner.click('#fin'); await owner.waitForFunction(() => /Final/.test(document.getElementById('toast').textContent));
  ok(reel.status === 'final' && reel.done_at, 'partner/owner marks it final');
  await owner.click('.bnav .tab[data-tab="month"]'); await owner.waitForSelector('.tbl');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'desk-month.png'), fullPage: true });
  const hrow = await owner.$$eval('.tbl tbody tr', rs => rs.map(r => [...r.children].map(td => td.textContent)).find(c => c[0].includes('Hamza')));
  ok(hrow && hrow[1] === '1' && hrow[2] === '6' && hrow[3] === '1' && hrow[4] === '1 Reel' && hrow[5] === '350' && hrow[6] === '1' && hrow[7] === '0%', 'Month: days, hours, finished, photos, change rounds, on time (was due yesterday)');
  // office-only editor, partner, someone not on the list
  const im = await as(IMRAN);
  await im.goto(B + '/'); await im.waitForURL('**/me.html'); await im.waitForSelector('[data-go="work"]'); await im.click('[data-go="work"]'); await im.waitForURL('**/mywork.html'); await im.waitForSelector('#tab-jobs .empty');
  ok((await im.textContent('#sub')).includes('M005'), 'office-only editor signs in and lands on My work with their code');
  await im.click('.bnav .tab[data-tab="me"]'); await im.waitForSelector('#mu'); ok(await im.inputValue('#mu') === 'imran@okhdfc', 'and sees their own private details');
  // 039: they change their own phone number; the admin sees it under Needs you
  await im.fill('#mph', '123'); await im.click('#mphs'); await im.waitForFunction(() => /10-digit/.test(document.getElementById('toast').textContent));
  ok(true, 'a wrong number is refused ("Type your 10-digit mobile number")');
  await im.fill('#mph', '+91 99887 76655'); await im.click('#mphs'); await im.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
  ok(PP('Imran').phone === '9988776655' && [...T.phone_changes.values()].some(x => x.new_phone === '9988776655' && !x.seen_at), 'Imran saves his new number himself: People has it, and the change is logged');
  await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="phones"]', { timeout: 20000 });
  ok(/Phone numbers changed/.test(await owner.textContent('[data-need="phones"]')), 'admin Home → Needs you: "Phone numbers changed"');
  await owner.click('[data-need="phones"]'); await owner.waitForSelector('#ph-list .ph-row');
  ok(/Imran/.test(await owner.textContent('#ph-list')) && /→ 9988776655/.test(await owner.textContent('#ph-list')), 'the window shows who changed it, old → new');
  await owner.click('#ph-ok'); await owner.waitForSelector('[data-need="phones"]', { state: 'detached' });
  ok([...T.phone_changes.values()].every(x => x.seen_at), 'Seen ✓ clears it from Needs you');
  // 040: Imran adds a profile photo; it waits for the admin; once approved the People list shows his face
  { const was = driveOn; driveOn = true; photoUser = IMRAN;
    await im.goto(B + '/mywork.html?tab=me'); await im.waitForSelector('#myphoto #tp-in', { state: 'attached', timeout: 15000 });
    await im.setInputFiles('#tp-in', { name: 'me.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFTGMSgwhCQBTkj/Bmb6ilQAAAABJRU5ErkJggg==', 'base64') });
    await im.waitForFunction(() => /Waiting/.test((document.getElementById('tp-st') || {}).textContent || ''), null, { timeout: 15000 });
    const tp = [...T.team_photos.values()].find(x => x.by_email === IMRAN);
    ok(tp && tp.status === 'pending' && uploads.get(tp.upload).kind === 'person', 'Imran adds his photo: it goes to Drive and waits ("Waiting for Muto\'s to approve it")');
    await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="teamphotos"]', { timeout: 20000 });
    ok(/Profile photos to approve/.test(await owner.textContent('[data-need="teamphotos"]')), 'admin Home → Needs you: "Profile photos to approve"');
    await owner.click('[data-desk="people"]'); await owner.waitForSelector('#mh-desk [data-tile="teamphotos"]');
    ok(/1/.test(await owner.textContent('#mh-desk [data-tile="teamphotos"] .count')), 'People desk: a "Profile photos" tile, any time, with how many wait');
    await owner.click('#mh-desk [data-tile="teamphotos"]'); await owner.waitForSelector('#tp-list .tp-row');
    await owner.click('#tp-close'); await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="teamphotos"]', { timeout: 20000 });
    await owner.click('[data-need="teamphotos"]'); await owner.waitForSelector('#tp-list .tp-row');
    ok(/Imran/.test(await owner.textContent('#tp-list')), 'the window shows the photo and who sent it');
    await owner.click('#tp-list .tp-row .tp-no'); await owner.click('#tp-list .tp-row .tp-send'); await owner.waitForFunction(() => /reason/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(tp.status === 'pending', 'turning it down needs a reason');
    await owner.click('#tp-list .tp-row .tp-ok'); await owner.waitForSelector('#tp-list .tp-row', { state: 'detached' });
    ok(tp.status === 'approved' && tp.decided_by, 'Approve ✓');
    await owner.goto(B + '/desk.html?tab=people'); await owner.waitForSelector('[data-p="' + PP('Imran').id + '"] .tph[data-pid="' + tp.upload + '"]', { timeout: 15000 });
    ok(true, 'the People list shows his face');
    await im.goto(B + '/mywork.html?tab=me'); await im.waitForFunction(() => /Approved/.test((document.getElementById('tp-st') || {}).textContent || ''), null, { timeout: 15000 });
    ok(true, 'and he sees "Approved"');
    driveOn = was; photoUser = null; }
  const pa = await as(PARTNER);
  await pa.goto(B + '/desk.html?tab=people'); await pa.waitForSelector('[data-p]');
  await pa.click('[data-p="' + PP('Imran').id + '"]'); await pa.waitForSelector('#pn');
  ok(!(await pa.$('#pu')), 'the partner sees the register but not UPI, address or ID');
  ok(!handle(PARTNER, { table: 'people_private', op: 'select', filters: [], order: [] }).data.length, 'and cannot read them directly');
  const nobody = await as('random.person@gmail.com');
  await nobody.goto(B + '/mywork.html'); await nobody.waitForFunction(() => /not on Muto's people list/.test(document.body.textContent) || location.pathname === '/');
  ok(true, 'a Gmail not on the people list gets no work page');
  ok(handle(null, { table: 'work_jobs', op: 'select', filters: [], order: [] }).error && handle(null, { table: 'people', op: 'select', filters: [], order: [] }).error, 'visitors see no jobs or people');

  // Attendance → People shows the same People list; attendance is set up from it
  await owner.goto(B + '/attendance.html?tab=people'); await owner.waitForSelector('[data-setup]');
  const att = await owner.textContent('#tab-people');
  ok(/Not set up yet · \d+/.test(att) && att.includes('M005') && att.includes('Kuldeep'), 'Attendance → People lists everyone on the People list who is not set up yet');
  await owner.click('[data-setup="' + PP('Imran').id + '"]'); await owner.waitForSelector('#f-sal');
  ok(await owner.inputValue('#f-name') === 'Imran' && await owner.inputValue('#f-email') === IMRAN, 'Set up opens with the name and Gmail filled in');
  await owner.fill('#f-sal', '30000'); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok((T.employees.get(IMRAN) || {}).monthly_salary === 30000 && (T.employees.get(IMRAN) || {}).name === 'Imran', 'Imran\'s attendance is set up');
  await owner.click('[data-setup="' + PP('Kuldeep').id + '"]'); await owner.waitForSelector('#f-email'); await owner.fill('#f-email', 'kuldeep.data@gmail.com'); await owner.fill('#f-sal', '15000'); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok(PP('Kuldeep').email === 'kuldeep.data@gmail.com' && T.employees.get('kuldeep.data@gmail.com'), 'a Gmail typed while setting up also goes on the People list');
  ok((await owner.textContent('#tab-people')).includes('M005'), 'set-up people show their employee code');
  // one joining date (26 Dec 2026, Ravi): changing it on either People list changes the other, so "Not joined" follows
  await owner.click('[data-edit="' + IMRAN + '"]'); await owner.waitForSelector('#f-join'); await owner.fill('#f-join', '2026-10-15'); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok(PP('Imran').joined === '2026-10-15', 'Attendance → joining date also goes on the People list');
  await owner.goto(B + '/desk.html?tab=people'); await owner.waitForSelector('[data-p="' + PP('Imran').id + '"]');
  await owner.click('[data-p="' + PP('Imran').id + '"]'); await owner.waitForSelector('#pj'); await owner.fill('#pj', '2026-11-01'); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' });
  ok(T.employees.get(IMRAN).joined === '2026-11-01' && /Attendance joining date changed too/.test(await owner.textContent('#toast')), 'Work desk → People joining date changes the attendance one (days from then on are no longer "Not joined")');
  { // 29 Dec 2026 (083): a changed Gmail on People moves attendance and the login too (Vaseem stayed on the old Gmail)
    const NEWM = 'imran.new@gmail.com';
    const edit = async v => { await owner.click('[data-p="' + PP('Imran').id + '"]'); await owner.waitForSelector('#pe'); await owner.fill('#pe', v); await owner.click('#go'); await owner.waitForSelector('.sheet-bg', { state: 'detached' }); };
    await edit(NEWM);
    ok(PP('Imran').email === NEWM && T.employees.get(NEWM) && !T.employees.get(IMRAN) && (T.members.get(NEWM) || {}).role === 'staff' && !T.members.get(IMRAN) && /Attendance, salary and login moved/.test(await owner.textContent('#toast')), 'People: a new Gmail moves attendance and the login to it');
    await edit(IMRAN);
    ok(T.employees.get(IMRAN) && !T.employees.get(NEWM) && T.members.get(IMRAN) && !T.members.get(NEWM), 'People: changing it back moves them back');
  }
  await owner.goto(B + '/attendance.html?tab=people'); await owner.waitForSelector('[data-edit="' + IMRAN + '"]');

  // ── 10. drive register: give → accept, move data, find a wedding ──
  const DRV = n => [...T.drives.values()].find(d => d.name === n);
  const dmenu = async (pg, k, sub) => { await pg.click('#dmore'); if (sub) await pg.click('.dmenu [data-m="' + sub + '"]'); await pg.click('.dmenu [data-m="' + k + '"]'); };
  const dclose = async pg => { if (await pg.isVisible('#dclose')) return pg.click('#dclose'); await pg.locator('.sheet-bg .mutos-pageback').last().click(); };
  const smenu = dmenu, fmenu = async (pg, k) => { await pg.click('#fmore'); await pg.click('.dmenu [data-m="' + k + '"]'); };
  ['M 1', 'M 5', 'Red', 'Dibba 2'].forEach(n => { const id = crypto.randomUUID(); T.drives.set(id, { id, name: n, owner_type: 'studio', kind: n.startsWith('M') ? 'SSD' : 'HDD', size_label: n.startsWith('M') ? '2 TB' : '4 TB', status: 'in_use', holder: n === 'Dibba 2' ? PP('Imran').id : null }); });
  PP('Kuldeep').skills = ['data']; const KUL = 'kuldeep.data@gmail.com';
  ok(role(KUL) === 'staff', 'Kuldeep has a login (made when his attendance was set up)');
  await owner.goto(B + '/desk.html?tab=drives'); await owner.waitForSelector('[data-d]');
  ok(await owner.$$eval('#tab-drives [data-d]', x => x.length) === 4 && (await owner.textContent('#tab-drives')).includes('Imran'), 'Work desk → Drives lists the register with who has each drive');
  const kul = await as(KUL);
  await kul.goto(B + '/mywork.html?tab=drives'); await kul.waitForSelector('#tab-drives [data-d]');
  ok(!(await kul.$('#dadd')), 'the drive keeper has no "Add drive" (016: he only hands over and receives)');
  await kul.click('[data-d="' + DRV('M 1').id + '"]'); await kul.waitForSelector('#dmore');
  ok(!(await kul.$('#dsel')), '… and on an office drive: no Select (no copy, move, rename or delete)');
  await kul.click('#dmore'); const km = await kul.$$eval('.dmenu [data-m]', b => b.map(x => x.dataset.m)); await kul.keyboard.press('Escape');
  ok(km.includes('give') && km.includes('history') && !km.includes('add') && !km.includes('newfolder') && !km.includes('clean') && !km.includes('details'), '… its ⋯ has Hand over and History only (' + km.join(',') + ')');
  ok(handle(KUL, { op: 'insert', table: 'drive_items', rows: [{ drive: DRV('M 1').id, title: 'x', what: 'raw' }], filters: [] }).error, '… which the rules refuse too');
  await dclose(kul);
  await owner.click('[data-d="' + DRV('M 1').id + '"]'); await owner.waitForSelector('#dmore');
  await dmenu(owner, 'add'); await owner.waitForSelector('#it-t');
  await owner.fill('#it-t', 'Client 59 · Haldi'); await owner.fill('#it-s', '600 GB'); await owner.fill('#it-f', '1450'); await owner.click('#it-add'); await owner.waitForFunction(() => /Added to M 1/.test(document.getElementById('toast').textContent));
  const raw = [...T.drive_items.values()].find(i => i.title === 'Client 59 · Haldi');
  ok(raw && raw.drive === DRV('M 1').id && raw.what === 'raw' && raw.added_by === OWNER && raw.files === 1450, 'the owner lists Client 59 Haldi raw on M 1 (1450 files)');
  // the drive opens like Finder: storage on top, then folders per client with files and size
  await owner.waitForSelector('.dsub[data-cd="Client 59"]');
  ok(/free/.test(await owner.textContent('#dinfo')) && /Client 59.*1 item · 1450 files · 600 GB.*no backup/s.test(await owner.textContent('.dsub[data-cd="Client 59"]')), 'M 1 opens like Finder: storage line, 📁 Client 59 · 1 item · 1450 files · 600 GB · no backup');
  await owner.click('.dsub[data-cd="Client 59"]'); await owner.waitForSelector('.dfolder[data-fo="' + raw.id + '"]');
  const fv = await owner.textContent('.sheet');
  ok(/M 1 › Client 59/.test(fv) && /Raw · 1450 files · 600 GB/.test(fv), 'inside the folder (M 1 › Client 59): Haldi · Raw · 1450 files · 600 GB');
  if (SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'drive-browser.png') });
  await owner.click('.dfolder[data-fo="' + raw.id + '"]'); await owner.waitForSelector('#fmore');
  ok(!(await owner.$('#fo-f')) && !(await owner.$('#fo-to')), 'tapping a file shows its details only (no boxes, no buttons)');
  await fmenu(owner, 'edit'); await owner.waitForSelector('#fo-f');
  await owner.click('#fo-save'); await owner.waitForFunction(() => /Nothing to save/.test(document.getElementById('toast').textContent));
  await owner.fill('#fo-f', '1452'); await owner.click('#fo-save'); await owner.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
  ok(raw.files === 1452, 'file ⋯ → Edit: file count corrected (unchanged boxes say "Nothing to save")');
  await owner.waitForSelector('.dfolder[data-fo="' + raw.id + '"]'); await owner.click('.dfolder[data-fo="' + raw.id + '"]'); await fmenu(owner, 'move'); await owner.waitForSelector('#xf-path');
  ok(await owner.inputValue('#xf-drive') === DRV('M 1').id, 'Move starts on this drive');
  await owner.fill('#xf-path', 'Client 59/Haldi'); await owner.click('#xf-go'); await owner.waitForFunction(() => /Moved to M 1 › Client 59 › Haldi/.test(document.getElementById('toast').textContent));
  ok(raw.path === 'Client 59/Haldi', 'moved into the folder Client 59/Haldi');
  await owner.waitForSelector('.dfolder[data-fo="' + raw.id + '"]');
  ok(/M 1 › Client 59 › Haldi/.test(await owner.textContent('.dcrumbs')), 'the drive reopens in that folder: M 1 › Client 59 › Haldi');
  await owner.click('.dcrumbs [data-cd=""]'); await owner.waitForSelector('.dsub[data-cd="Client 59"]'); await owner.click('.dsub[data-cd="Client 59"]'); await owner.waitForSelector('.dsub[data-cd="Client 59/Haldi"]');
  ok(true, 'folders → subfolders: Client 59 › Haldi');
  await owner.click('.dsub[data-cd="Client 59/Haldi"]'); await owner.waitForSelector('.dfolder[data-fo="' + raw.id + '"]');
  await owner.click('#dsel'); await owner.click('.dfolder[data-fo="' + raw.id + '"]'); await smenu(owner, 'copy'); await owner.waitForSelector('#xf-drive');
  await owner.selectOption('#xf-drive', DRV('Red').id);
  ok(/Backup/.test(await owner.textContent('#xf-note')) && await owner.inputValue('#xf-path') === '', 'Copy → Red: "Backup", folder box empty for the other drive');
  await owner.fill('#xf-path', 'Client 59/Haldi'); await owner.click('#xf-go'); await owner.waitForFunction(() => /Copied to Red/.test(document.getElementById('toast').textContent));
  const bkF = [...T.drive_items.values()].find(i => i.drive === DRV('Red').id && i.from_item === raw.id && !i.removed_at);
  ok(bkF && bkF.what === 'backup' && bkF.files === 1452 && bkF.size_label === '600 GB' && bkF.path === 'Client 59/Haldi', 'the backup is listed on Red with the same files, size and folder');
  // a whole folder in one go: Select "Client 59" on M 1 → Copy → M 5
  await dclose(owner); await owner.click('[data-d="' + DRV('M 1').id + '"]'); await owner.waitForSelector('.dsub[data-cd="Client 59"]');
  await owner.click('#dsel'); await owner.click('.dsub[data-cd="Client 59"]'); await smenu(owner, 'copy'); await owner.waitForSelector('#xf-drive');
  await owner.selectOption('#xf-drive', DRV('M 5').id); await owner.click('#xf-go');
  await owner.waitForFunction(() => /Copied to M 5 · 1 item/.test(document.getElementById('toast').textContent));
  const bkM5 = [...T.drive_items.values()].find(i => i.drive === DRV('M 5').id && i.from_item === raw.id && !i.removed_at);
  ok(bkM5 && bkM5.path === 'Client 59/Haldi', 'Copy "Client 59" (the whole folder) → M 5 gets the same folders');
  T.drive_items.delete(bkM5.id);
  await dclose(owner); await owner.click('[data-d="' + DRV('M 1').id + '"]'); await owner.waitForSelector('.dsub[data-cd="Client 59"]'); await owner.click('.dsub[data-cd="Client 59"]');
  await owner.waitForSelector('.dsub[data-cd="Client 59/Haldi"]'); await owner.click('.dsub[data-cd="Client 59/Haldi"]'); await owner.waitForSelector('.dfolder[data-fo="' + raw.id + '"] .pill.ok');
  ok(/✓ \d more cop/.test(await owner.textContent('.dfolder[data-fo="' + raw.id + '"]')) && /on M 5, Red|on Red, M 5/.test(await owner.textContent('.dfolder[data-fo="' + raw.id + '"] .bk-on')), 'on M 1 the item now shows "✓ … more copies" and under it which drives (on M 5, Red)');
  if (SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'drive-folders.png') });
  ok(handle(CREWE, { op: 'rpc', fn: 'drive_backup_item', args: { p_item: raw.id, p_to: DRV('M 5').id } }).data.error, 'only the admin or manager records a backup');
  // 27 Nov 2026 (Ravi): a backup folder whose subfolder's original was deleted is "partly backed up", not a green tick
  { const srcId = crypto.randomUUID(), bkId = crypto.randomUUID();
    T.drive_items.set(srcId, { id: srcId, drive: DRV('M 1').id, title: 'Client 59 · Mehndi', what: 'raw', path: 'Client 59/Mehndi', size_label: '200 GB', files: 400, added_at: '2026-11-20T00:00:00Z', removed_at: null });
    T.drive_items.set(bkId, { id: bkId, drive: DRV('Red').id, title: 'Client 59 · Mehndi', what: 'backup', path: 'Client 59/Mehndi', size_label: '200 GB', files: 400, from_item: srcId, added_at: '2026-11-21T00:00:00Z', removed_at: null });
    await dclose(owner); await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + DRV('Red').id + '"]');
    await owner.click('[data-d="' + DRV('Red').id + '"]'); await owner.waitForSelector('.dsub[data-cd="Client 59"]');
    ok(/✓ backed up|✓ copies/.test(await owner.textContent('.dsub[data-cd="Client 59"]')) && !/Partly/.test(await owner.textContent('.dsub[data-cd="Client 59"]')) && /on M 1/.test(await owner.textContent('.dsub[data-cd="Client 59"] .bk-on')), 'on Red, Client 59 (Haldi + Mehndi, both originals still on M 1) shows a green tick with "on M 1" under it');
    T.drive_items.get(srcId).removed_at = new Date().toISOString(); T.drive_items.get(srcId).removed_why = 'deleted from M 1';
    await dclose(owner); await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + DRV('Red').id + '"]');
    await owner.click('[data-d="' + DRV('Red').id + '"]'); await owner.waitForSelector('.dsub[data-cd="Client 59"]');
    const top = await owner.textContent('.dsub[data-cd="Client 59"]');
    ok(/⚠ Partly backed up · 1 of 2/.test(top) && !/✓/.test(top), 'the Mehndi original deleted from M 1: on Red, Client 59 says "⚠ Partly backed up · 1 of 2" (no green tick)');
    await owner.click('.dsub[data-cd="Client 59"]'); await owner.waitForSelector('.dsub[data-cd="Client 59/Mehndi"]');
    ok(/only copy/.test(await owner.textContent('.dsub[data-cd="Client 59/Mehndi"]')) && /✓/.test(await owner.textContent('.dsub[data-cd="Client 59/Haldi"]')), 'inside: Mehndi says "only copy", Haldi keeps its tick');
    await owner.click('.dsub[data-cd="Client 59/Mehndi"]'); await owner.click('.dfolder[data-fo="' + bkId + '"]'); await owner.waitForSelector('.fo-crumbs');
    ok(/Only copy/.test(await owner.evaluate(() => [...document.querySelectorAll('.sheet')].map(x => x.textContent).join(' '))), 'its panel says Only copy');
    if (SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'drive-partly.png') });
    T.drive_items.delete(srcId); T.drive_items.delete(bkId);
    await dclose(owner).catch(() => {}); await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + DRV('M 1').id + '"]');
  }
  // 4 Dec 2026 (Ravi): two lines with the SAME name on two drives but no link (two different cards of the same style) are not backups
  { const a1 = crypto.randomUUID(), a2 = crypto.randomUUID();
    T.drive_items.set(a1, { id: a1, drive: DRV('M 1').id, title: 'Jaunpur · Wedding (Video traditional)', what: 'raw', path: 'Jaunpur Events', size_label: '72 GB', files: 852, added_at: '2026-11-20T00:00:00Z', removed_at: null });
    T.drive_items.set(a2, { id: a2, drive: DRV('Red').id, title: 'Jaunpur · Wedding (Video traditional)', what: 'raw', path: 'Jaunpur/Wedding', size_label: '70 GB', files: 830, added_at: '2026-11-20T00:00:00Z', removed_at: null });
    await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + DRV('M 1').id + '"]');
    await owner.click('[data-d="' + DRV('M 1').id + '"]'); await owner.waitForSelector('.dsub[data-cd="Jaunpur Events"]');
    const t = await owner.textContent('.dsub[data-cd="Jaunpur Events"]');
    ok(/no backup/.test(t) && !/✓/.test(t), 'same name on another drive but no link: "no backup", not "✓ backed up" (' + t.replace(/\s+/g, ' ').trim().slice(-40) + ')');
    T.drive_items.delete(a1); T.drive_items.delete(a2);
    await dclose(owner).catch(() => {}); await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + DRV('M 1').id + '"]');
  }
  T.drive_items.delete(bkF.id);   // leave the rest of the story as it was
  // Backup by client (5 Dec 2026, Ravi): one row per client, fully / partly / not backed up; open it for his main folder on each drive
  { const mk = (drive, title, path, what, from, size) => { const id = crypto.randomUUID(); T.drive_items.set(id, { id, drive, title, what, path, size_label: size || '10 GB', files: 5, from_item: from || null, added_at: '2026-12-05T00:00:00Z', removed_at: null }); return id; };
    const m1 = DRV('M 1').id, d2 = DRV('Dibba 2').id, made = [];
    const zh = mk(m1, 'Zara Kapoor · Haldi', 'Zara Kapoor/Haldi', 'raw'), zb = mk(d2, 'Zara Kapoor · Haldi', 'Zara Kapoor/Haldi', 'backup', zh);
    made.push(zh, zb, mk(m1, 'Zara Kapoor · Mehndi', 'Zara Kapoor/Mehndi', 'raw'));
    made.push(mk(DRV('M 5').id, 'Zara Kapoor · Haldi', 'Zara HDD/Haldi', 'backup', zb));   // copied FROM the Dibba 2 copy (6 Dec 2026: copies of copies count)
    const yf = mk(m1, 'Yash Full · Wedding', 'Yash Full/Wedding', 'raw'); made.push(yf, mk(d2, 'Yash Full · Wedding', 'Archive/Yash Full/Wedding', 'backup', yf), mk(m1, 'Xavi None · Sangeet', 'Xavi None/Sangeet', 'raw'));
    const wr = mk(m1, 'Wren Twice · Wedding', 'Wren Twice/Wedding', 'raw', null, '50 GB'), wb = mk(d2, 'Wren Twice · Wedding', 'Wren Twice/Wedding', 'backup', wr, '50 GB');
    made.push(wr, wb, mk(DRV('M 5').id, 'Wren Twice · Wedding', 'Wren Twice/Wedding', 'backup', wb, '50 GB'));
    await owner.reload(); await owner.waitForSelector('#tab-drives [data-dv="backup"]'); await owner.click('#tab-drives [data-dv="backup"]'); await owner.waitForSelector('#bk-list');
    const rowTxt = n => owner.textContent('.bkc[data-bkc="' + n + '"] summary').catch(() => '');
    ok(/Partly · 3 of 4/.test(await rowTxt('Zara Kapoor')) && /Not backed up/.test(await rowTxt('Xavi None')) && !(await owner.$('.bkc[data-bkc="Yash Full"]')) && !(await owner.$('.bkc[data-bkc="Zara Kapoor · Haldi"]')),
      'Drives → Backup by client: one row per client (not per subfolder); "Not fully backed up" lists Zara (partly, 3 of 4) and Xavi (not backed up), not Yash');
    await owner.click('[data-bkf="full"]'); await owner.waitForSelector('.bkc[data-bkc="Yash Full"]');
    ok(/Single backup/.test(await rowTxt('Yash Full')) && /Double backup/.test(await rowTxt('Wren Twice')) && !(await owner.$('.bkc[data-bkc="Zara Kapoor"]')), '"All backed up" lists Yash (single backup) and Wren (double backup)');
    ok(/50 GB/.test(await rowTxt('Wren Twice')) && !/150 GB/.test(await rowTxt('Wren Twice')) && /last copied/.test(await rowTxt('Wren Twice')), 'a client row shows his data size once (50 GB, not the 3 copies added up) and when it was last copied');
    await owner.click('[data-bkf="once"]'); await owner.waitForSelector('.bkc[data-bkc="Yash Full"]');
    ok(!(await owner.$('.bkc[data-bkc="Wren Twice"]')), '"Single backup" leaves out a client on 3 drives');
    await owner.click('[data-bkf="twice"]'); await owner.waitForSelector('.bkc[data-bkc="Wren Twice"]');
    ok(!(await owner.$('.bkc[data-bkc="Yash Full"]')), '"Double backup +" lists Wren only');
    await owner.click('[data-bkf="full"]'); await owner.selectOption('#bk-sort', 'big'); await owner.waitForSelector('#bk-sort');
    const order = () => owner.$$eval('.bkc', r => r.map(x => x.dataset.bkc).filter(n => n === 'Wren Twice' || n === 'Yash Full').join(','));
    const big = await order(); await owner.selectOption('#bk-sort', 'small'); const small = await order();
    ok(big === 'Wren Twice,Yash Full' && small === 'Yash Full,Wren Twice', 'Sort: biggest first puts Wren (50 GB) above Yash (10 GB); smallest first the other way');
    await owner.selectOption('#bk-sort', 'status');
    await owner.click('[data-bkf="all"]'); await owner.fill('#bk-q', 'zara'); await owner.waitForFunction(() => document.querySelectorAll('.bkc').length === 1);
    await owner.click('.bkc[data-bkc="Zara Kapoor"] summary');
    const fz = await owner.$$eval('.bkc[data-bkc="Zara Kapoor"] .bkf', b => b.map(x => x.dataset.fp + '|' + x.textContent));
    ok(fz.length === 3 && fz.some(t => /^Zara Kapoor\|.*M 1.*Partly backed up · 1 of 2/.test(t)) && fz.some(t => /^Zara Kapoor\|.*Dibba 2.*backed up/.test(t)), 'opening Zara shows his main folder on each drive (M 1: partly, 1 of 2; Dibba 2: backed up; M 5), not Haldi / Mehndi');
    await owner.click('.bkc[data-bkc="Zara Kapoor"] .bkf[data-fd="' + m1 + '"]'); await owner.waitForSelector('.dsub[data-cd="Zara Kapoor/Mehndi"]');
    ok(/no backup/.test(await owner.textContent('.dsub[data-cd="Zara Kapoor/Mehndi"]')) && /backed up/.test(await owner.textContent('.dsub[data-cd="Zara Kapoor/Haldi"]')), '… and a tap opens that folder in M 1, where Mehndi says "no backup"');
    ok(/on Dibba 2, M 5/.test(await owner.textContent('.dsub[data-cd="Zara Kapoor/Haldi"]')), 'a copy made FROM the Dibba 2 copy (on M 5) shows under M 1\'s Haldi too: "on Dibba 2, M 5"');
    await dmenu(owner, 'show-none', 'show'); await owner.waitForFunction(() => !document.querySelector('.dsub[data-cd="Zara Kapoor/Haldi"]'));
    ok(!!(await owner.$('.dsub[data-cd="Zara Kapoor/Mehndi"]')), 'inside a drive, ⋯ → Show → No backup shows only Mehndi');
    await dmenu(owner, 'show-twice', 'show'); await owner.waitForFunction(() => !document.querySelector('.dsub[data-cd="Zara Kapoor/Mehndi"]'));
    ok(!!(await owner.$('.dsub[data-cd="Zara Kapoor/Haldi"]')), '… "Double backup +" shows Haldi (on 3 drives: M 1, Dibba 2, M 5)');
    await dmenu(owner, 'show-all', 'show');
    made.forEach(id => T.drive_items.delete(id)); await owner.fill('#bk-q', '').catch(() => {});
    await owner.reload(); await owner.waitForSelector('#tab-drives [data-dv="all"]'); await owner.click('#tab-drives [data-dv="all"]');
  }
  // a big drive (18 Nov 2026, Ravi: "I cannot see all the cards I copied in M6"): Supabase sends 1000 rows per read, so every line must be read in pages
  { const d6 = crypto.randomUUID(); T.drives.set(d6, { id: d6, name: 'M 6', kind: 'SSD', status: 'in_use', owner_type: 'studio', holder: null, size_label: '4 TB' });
    for (let i = 0; i < 1205; i++) { const id = crypto.randomUUID(); T.drive_items.set(id, { id, drive: i < 5 ? d6 : DRV('Dibba 2').id, title: 'Old ' + i, what: 'raw', path: i < 5 ? 'Late/Haldi' : 'Old', size_label: '1 GB', files: 1, added_at: '2026-01-01T00:00:00Z', removed_at: null }); }
    for (let i = 0; i < 40; i++) { const id = crypto.randomUUID(); T.drive_items.set(id, { id, drive: d6, title: 'Big · Card ' + i, what: 'raw', path: 'Big/Haldi', size_label: '2 GB', files: 10, added_at: '2026-11-18T00:00:00Z', removed_at: null }); }
    await owner.reload(); await owner.waitForSelector('#tab-drives [data-d="' + d6 + '"]'); await owner.click('[data-d="' + d6 + '"]'); await owner.waitForSelector('.dsub[data-cd="Big"]');
    ok(/Big.*40 items · 400 files · 80 GB/s.test(await owner.textContent('.dsub[data-cd="Big"]')) && /Late.*5 items/s.test(await owner.textContent('.dsub[data-cd="Late"]')), 'a register with more than 1000 lines: M 6 still shows all 40 card folders in Big and the 5 in Late (read in pages of 1000)');
    // 032: a file that needs no backup (its own ⋯)
    { const one = [...T.drive_items.values()].find(x => x.drive === d6 && x.title === 'Big · Card 0');
      await owner.click('.dsub[data-cd="Big"]'); await owner.click('.dsub[data-cd="Big/Haldi"]'); await owner.click('.dfolder[data-fo="' + one.id + '"]'); await owner.waitForSelector('#fmore');
      await fmenu(owner, 'nobk'); await owner.waitForSelector('#fo-nbc');
      await owner.fill('#fo-nbw', 'reel only'); await owner.click('#fo-nbc'); await owner.waitForSelector('.dfolder[data-fo="' + one.id + '"] .pill.mute');
      ok(one.no_backup && one.no_backup_why === 'reel only' && /no backup needed/.test(await owner.textContent('.dfolder[data-fo="' + one.id + '"]')), 'file ⋯ → No backup needed: it shows "no backup needed" instead of "no backup"');
      await owner.click('.dfolder[data-fo="' + one.id + '"]'); await owner.waitForSelector('#fmore'); await fmenu(owner, 'needbk'); await owner.waitForSelector('.dfolder[data-fo="' + one.id + '"] .pill.wait');
      ok(!one.no_backup, '"Needs a backup" puts it back');
      await owner.click('.dcrumbs [data-cd=""]'); await owner.waitForSelector('.dsub[data-cd="Late"]'); }
    // the drive page itself: path + folders only; everything else lives in ⋯ (19 Dec 2026, Ravi)
    ok(!(await owner.$('#it-t')) && !(await owner.$('#tb-to')) && !(await owner.$('#dmv')) && !(await owner.$('#dt-lvl')) && !(await owner.$('#dgive')) && !(await owner.$('.dpick')), 'no add form, backup box, move bar, filters or buttons on the page');
    await owner.click('#dmore'); const dm = await owner.$$eval('.dmenu [data-m]', b => b.map(x => x.dataset.m)); await owner.keyboard.press('Escape');
    ok(['newfolder', 'add', 'sort', 'show', 'give', 'deleted', 'history', 'details', 'clean'].every(k => dm.includes(k)), '⋯ holds New folder, Add data, Sort, Show, Hand over, Recently deleted, History, Drive details, Mark cleaned (' + dm.join(',') + ')');
    // New folder: made in the page, shown as Empty
    await dmenu(owner, 'newfolder'); await owner.waitForSelector('#nf-name'); await owner.fill('#nf-name', 'Spare'); await owner.click('#nf-go');
    await owner.waitForFunction(() => /M 6.*Spare/s.test(document.querySelector('#dtree .dcrumbs').textContent));
    await owner.click('#dtree .dcrumbs [data-cd=""]'); await owner.waitForSelector('.dsub[data-cd="Spare"]');
    ok(/Empty/.test(await owner.textContent('.dsub[data-cd="Spare"]')), 'New folder "Spare" shows as Empty');
    // Select: tapping a row picks it (no ticks on the page until then); ⋯ has Copy / Move / Rename / Delete
    await owner.click('#dsel'); await owner.click('.dsub[data-cd="Late"]');
    ok(/1 selected/.test(await owner.textContent('#dtitle')) && await owner.isVisible('.dsub[data-cd="Late"].picked') && !(await owner.$('.dsub[data-cd="Late"] .dgo')), 'Select → tap Late: "1 selected", Late picked, the drive stays open (no folder opened)');
    await owner.click('#dmore'); const sm = await owner.$$eval('.dmenu [data-m]', b => b.map(x => x.dataset.m)); ok(sm.join(',') === 'copy,move,rename,delete', 'its ⋯: Copy · Move · Rename · Delete (' + sm.join(',') + ')');
    await owner.click('.dmenu [data-m="rename"]'); await owner.waitForSelector('#dr-name');
    ok(await owner.inputValue('#dr-name') === 'Late', 'Rename starts with the folder name');
    await owner.fill('#dr-name', 'Latest'); await owner.click('#dr-go');
    await owner.waitForFunction(() => /Renamed to Latest/.test(document.getElementById('toast').textContent));
    ok([...T.drive_items.values()].filter(i => i.drive === d6 && i.path === 'Latest/Haldi').length === 5, 'renamed: the 5 lines are in Latest/Haldi now');
    await owner.waitForSelector('.dsub[data-cd="Latest"]'); await owner.click('#dsel'); await owner.click('.dsub[data-cd="Big"]'); await owner.click('.dsub[data-cd="Latest"]');
    if (SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'drive-select.png') });
    await owner.click('#dmore'); ok(/2 selected/.test(await owner.textContent('#dtitle')) && await owner.isDisabled('.dmenu [data-m="rename"]'), 'two picked: "2 selected", Rename is off (one only)');
    await owner.click('.dmenu [data-m="move"]'); await owner.waitForSelector('#xf-path'); await owner.fill('#xf-path', '2026'); await owner.click('#xf-go');
    await owner.waitForSelector('.dsub[data-cd="2026/Big"]');
    ok([...T.drive_items.values()].filter(i => i.drive === d6 && /^2026\/(Big|Latest)\/Haldi$/.test(i.path)).length === 45 && /M 6.*2026/s.test(await owner.textContent('.dcrumbs')), 'moved Big and Latest into 2026 (with their subfolders); the drive opens in 2026');
    ok([...T.drive_log.values()].some(l => l.drive === d6 && /Moved Big, Latest to 2026/.test(l.what)), 'the drive history says what moved');
    await owner.click('#dsel'); await owner.click('.dsub[data-cd="2026/Big"]'); await smenu(owner, 'move'); await owner.waitForSelector('#xf-path'); await owner.fill('#xf-path', '2026/Big/Haldi'); await owner.click('#xf-go');
    await owner.waitForFunction(() => /cannot go inside itself/.test(document.getElementById('toast').textContent));
    ok(true, 'a folder cannot be moved inside itself');
    // the folder picker (📁): one level at a time, like a file manager
    await owner.fill('#xf-path', ''); await owner.click('.fp-btn'); await owner.waitForSelector('#fp .fp-row');
    const lvl0 = await owner.$$eval('#fp .fp-row', r => r.map(x => x.dataset.fp));
    ok(lvl0.includes('2026') && lvl0.includes('Spare') && !lvl0.some(x => x.includes('/')), 'Browse shows only the top folders of M 6 (' + lvl0.join(', ') + ')');
    await owner.click('#fp .fp-row[data-fp="2026"]'); await owner.waitForSelector('#fp .fp-row[data-fp="2026/Latest"]');
    ok(await owner.isDisabled('#fp .fp-row[data-fp="2026/Big"]'), '… a tap opens 2026; the folder being moved is greyed out');
    if (SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'drive-picker.png') });
    await owner.click('#fp .fp-row[data-fp="2026/Latest"]'); await owner.click('#fp-go');
    ok(await owner.inputValue('#xf-path') === '2026/Latest', 'Choose fills the folder box (2026/Latest)');
    await owner.click('#xf-x'); await owner.click('#dsel');
    // 033: delete a folder that is the only copy: warned, needs a tick; ⋯ → Recently deleted → Restore all
    await owner.click('#dsel'); await owner.click('.dsub[data-cd="2026/Latest"]'); await smenu(owner, 'delete'); await owner.waitForSelector('#dl-go');
    ok(/only copy of 5 items/.test(await owner.textContent('#dl-last')), 'Delete: warns that the 5 lines in Latest are the only copy');
    await owner.selectOption('#dl-why', 'Space needed'); await owner.click('#dl-go');
    await owner.waitForFunction(() => /only copy/.test(document.getElementById('toast').textContent));
    ok([...T.drive_items.values()].every(i => !i.removed_at), 'without the tick nothing is marked');
    await owner.check('#dl-ok'); await owner.click('#dl-go'); await owner.waitForFunction(() => /5 deleted from M 6/.test(document.getElementById('toast').textContent));
    ok([...T.drive_items.values()].filter(i => i.drive === d6 && i.removed_at && i.removed_why === 'Space needed').length === 5, 'with the tick: the 5 lines of 2026/Latest are marked deleted ("Space needed")');
    await owner.waitForSelector('#dmore'); await dmenu(owner, 'deleted'); await owner.waitForSelector('[data-backall]');
    ok(/5 items/.test(await owner.textContent('#dremoved')), 'Recently deleted shows them as one group');
    owner.nextPrompt = 'Wrong folder'; await owner.click('[data-backall]');
    await owner.waitForFunction(() => /5 items restored/.test(document.getElementById('toast').textContent));
    ok([...T.drive_items.values()].filter(i => i.drive === d6 && i.removed_at).length === 0, '"Restore all" puts the 5 lines back in one go');
    // a link from Client data (desk.html?tab=drives&drive=…&item=…) opens the drive at that folder with the line's panel
    { const one = [...T.drive_items.values()].find(x => x.drive === d6 && x.title === 'Big · Card 3');
      await owner.goto(B + '/desk.html?tab=drives&drive=' + d6 + '&item=' + one.id); await owner.waitForSelector('.fo-crumbs', { timeout: 20000 });
      const h3s = await owner.evaluate(() => [...document.querySelectorAll('.sheet-bg h3')].map(h => h.textContent).join(' '));
      ok(/M 6/.test(h3s) && /Big · Card 3/.test(h3s), 'link from Client data: M 6 opens at ' + one.path + ' with that file\'s panel');
      ok(/M 6\s*›\s*2026\s*›\s*Big\s*›\s*Haldi/.test(await owner.textContent('.fo-crumbs')), 'the panel shows the path: M 6 › 2026 › Big › Haldi');
      await owner.click('.fo-crumbs [data-go="2026"]'); await owner.waitForSelector('.dsub[data-cd="2026/Big"]');
      ok(!(await owner.$('.fo-crumbs')) && /M 6.*2026/s.test(await owner.textContent('#dtree .dcrumbs')), 'tap "2026": the panel closes and the drive shows the 2026 folder');
      await owner.click('#dtree .dcrumbs [data-cd=""]'); await owner.waitForSelector('.dsub[data-cd="2026"]');
      ok(true, 'tap the drive name: back to the top of M 6');
      await owner.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
      await owner.goto(B + '/desk.html?tab=drives'); await owner.waitForSelector('#tab-drives [data-d="' + d6 + '"]'); await owner.click('[data-d="' + d6 + '"]'); await owner.waitForSelector('.dsub'); }
    // Copy to another drive = a backup (034); copy on the same drive = just a copy (068)
    { const m1 = DRV('M 1').id;
      await owner.click('.dsub[data-cd="2026"]'); await owner.waitForSelector('.dsub[data-cd="2026/Latest"]');
      await owner.click('#dsel'); await owner.click('.dsub[data-cd="2026/Latest"]'); await smenu(owner, 'copy'); await owner.waitForSelector('#xf-drive');
      ok(/Same drive · not a backup/.test(await owner.textContent('#xf-note')), 'Copy starts on this drive: "Same drive · not a backup"');
      await owner.fill('#xf-path', '2026'); await owner.click('#xf-go'); await owner.waitForFunction(() => /already there/.test(document.getElementById('toast').textContent));
      ok(true, 'a copy into the folder it is already in is refused');
      await owner.fill('#xf-path', '2026/Copy'); await owner.click('#xf-go'); await owner.waitForFunction(() => /Copied to M 6 › 2026 › Copy · 5 items/.test(document.getElementById('toast').textContent));
      const cp6 = [...T.drive_items.values()].filter(i => i.drive === d6 && /^2026\/Copy\//.test(i.path || ''));
      ok(cp6.length === 5 && cp6.every(i => i.path === '2026/Copy/Latest/Haldi' && i.what === 'raw' && i.from_item) && [...T.drive_items.values()].filter(i => i.drive === d6 && /^2026\/Latest/.test(i.path) && !i.removed_at).length === 5, 'copied on M 6: 5 lines in 2026/Copy/Latest/Haldi (still raw, linked to the originals), the originals stay');
      await owner.waitForSelector('.dsub[data-cd="2026/Copy/Latest"]');
      ok(/no backup/.test(await owner.textContent('.dsub[data-cd="2026/Copy/Latest"]')), 'a copy on the same drive is not a backup: "no backup"');
      cp6.forEach(i => T.drive_items.delete(i.id));
      await owner.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
      await owner.click('[data-d="' + d6 + '"]'); await owner.click('.dsub[data-cd="2026"]'); await owner.waitForSelector('.dsub[data-cd="2026/Latest"]');
      await owner.click('#dsel'); await owner.click('.dsub[data-cd="2026/Latest"]'); await smenu(owner, 'copy'); await owner.waitForSelector('#xf-drive');
      await owner.selectOption('#xf-drive', m1); await owner.fill('#xf-path', 'Archive');
      ok(/Backup/.test(await owner.textContent('#xf-note')), 'another drive picked: the copy is a Backup');
      await owner.click('#xf-go'); await owner.waitForFunction(() => /Copied to M 1 › Archive · 5 items/.test(document.getElementById('toast').textContent));
      const onM1 = [...T.drive_items.values()].filter(i => i.drive === m1 && /^Archive\//.test(i.path || ''));
      ok(onM1.length === 5 && onM1.every(i => i.path === 'Archive/Latest/Haldi' && i.what === 'backup') && [...T.drive_items.values()].filter(i => i.drive === d6 && /^2026\/Latest/.test(i.path) && !i.removed_at).length === 5, 'copied: 5 backup lines on M 1 in Archive/Latest/Haldi, M 6 unchanged');
      await owner.waitForSelector('.dsub[data-cd="Archive/Latest"]');
      ok(/M 1/.test(await owner.evaluate(() => [...document.querySelectorAll('.sheet-bg h3')].map(h => h.textContent).join(' '))), 'and M 1 opens at Archive');
      onM1.forEach(i => T.drive_items.delete(i.id));
      await owner.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
      await owner.click('[data-d="' + d6 + '"]'); await owner.waitForSelector('.dsub'); }
    await dclose(owner);
    [...T.drive_items.values()].filter(i => i.drive === d6 || /^Old \d/.test(i.title)).forEach(i => T.drive_items.delete(i.id)); T.drives.delete(d6); }
  await kul.reload(); await kul.waitForSelector('#tab-drives [data-d]'); await kul.click('[data-d="' + DRV('M 1').id + '"]');
  await kul.waitForSelector('#dmore'); await dmenu(kul, 'give'); await kul.waitForSelector('#gto');
  await kul.selectOption('#gto', PP('Hamza').id); await kul.fill('#gnote', 'for the reel'); await kul.click('#ggo');
  await kul.waitForFunction(() => /Waiting for Hamza/.test(document.getElementById('toast').textContent));
  ok(!DRV('M 1').holder && [...T.drive_moves.values()].some(m => m.status === 'pending' && m.to_person === PP('Hamza').id && m.given_by === KUL), 'Kuldeep gives M 1 to Hamza: still the office\'s until Hamza accepts');
  await cr.goto(B + '/mywork.html'); await cr.waitForSelector('#nav-drv:not([hidden])');
  ok(true, 'Hamza sees a dot on Drives');
  await cr.click('.bnav .tab[data-tab="drives"]'); await cr.waitForSelector('[data-yes]');
  ok((await cr.textContent('#tab-drives')).includes('From the office, given by Kuldeep') && (await cr.textContent('#tab-drives')).includes('for the reel'), '… "Waiting for you to accept: M 1 from the office, given by Kuldeep"');
  await cr.click('[data-yes]'); await cr.waitForFunction(() => /now your responsibility/.test(document.getElementById('toast').textContent));
  ok(DRV('M 1').holder === PP('Hamza').id && [...T.drive_log.values()].some(l => l.what.includes('Hamza accepted M 1 from the office')), 'Hamza accepts: M 1 is his responsibility, and the history says so');
  await cr.click('.chip-b[data-dv="mine"]'); await cr.click('[data-d="' + DRV('M 1').id + '"]'); await cr.waitForSelector('.dsub[data-cd="Client 59"]'); await cr.click('.dsub[data-cd="Client 59"]'); await cr.click('.dsub[data-cd="Client 59/Haldi"]'); await cr.waitForSelector('[data-fo="' + raw.id + '"]');
  // 30 Dec 2026 (085, Ravi): whoever holds a drive only ADDS data; changing, copying, moving or deleting what is there = admin / manager
  ok(!(await cr.$('#dsel')), 'a holder gets no Select (no copy, move, rename or delete)');
  const shut = async () => { for (let i = 0; i < 10 && await cr.$('.dmenu'); i++) { await cr.keyboard.press('Escape'); await cr.waitForTimeout(150); } };
  await cr.click('#dmore'); await cr.waitForSelector('.dmenu [data-m]'); const hm = await cr.$$eval('.dmenu [data-m]', b => b.map(x => x.dataset.m)); await shut();
  ok(hm.includes('add') && hm.includes('newfolder'), '… but ⋯ still has New folder and Add data here');
  await cr.click('[data-fo="' + raw.id + '"]'); await cr.waitForSelector('#fmore'); await cr.click('#fmore');
  await cr.waitForSelector('.dmenu').catch(() => null); const fm = await cr.$$eval('.dmenu [data-m]', b => b.map(x => x.dataset.m)); await shut();
  ok(!fm.some(k => ['edit', 'copy', 'move', 'rename', 'delete'].includes(k)), 'a line already on his drive is view only for him: ' + fm.join(', '));
  { // the office moves it instead (same result the later checks use)
    const id = crypto.randomUUID(); T.drive_items.set(id, Object.assign({}, raw, { id, drive: DRV('M 5').id, from_item: raw.id, removed_at: null, removed_why: null, moved_to: null }));
    Object.assign(raw, { removed_at: new Date().toISOString(), removed_why: 'moved', moved_to: id });
  }
  await cr.goto(B + '/mywork.html?tab=drives'); await cr.waitForSelector('.chip-b[data-dv="mine"]');
  const onM5 = [...T.drive_items.values()].find(i => i.drive === DRV('M 5').id && !i.removed_at);
  ok(raw.removed_why === 'moved' && raw.moved_to === onM5.id && onM5.title === 'Client 59 · Haldi' && onM5.path === 'Client 59/Haldi', 'the Haldi raw is on M 5 (moved by the office); M 1 keeps it in its history');
  await cr.click('.chip-b[data-dv="mine"]');
  await cr.click('[data-d="' + DRV('M 1').id + '"]'); await cr.waitForSelector('#dmore'); await dmenu(cr, 'give'); await cr.selectOption('#gto', 'office'); await cr.click('#ggo');
  await cr.waitForFunction(() => /Waiting for a drive keeper/.test(document.getElementById('toast').textContent));
  ok(handle(OWNER, { op: 'rpc', fn: 'drive_give', args: { p_drive: DRV('M 5').id, p_to: PP('Saif').id } }).data.ok, 'the partner/owner can give out an office drive too');
  ok(handle(CREWE, { op: 'rpc', fn: 'drive_give', args: { p_drive: DRV('Red').id, p_to: PP('Saif').id } }).data.error, 'an editor cannot give a drive they do not have');
  await kul.reload(); await kul.waitForSelector('[data-yes]'); await kul.click('[data-yes]'); await kul.waitForFunction(() => /now your responsibility/.test(document.getElementById('toast').textContent));
  ok(!DRV('M 1').holder, 'Hamza returns M 1; the drive keeper accepts it back into the office');
  // find the wedding from the desk
  await owner.reload(); await owner.waitForSelector('#dq'); await owner.fill('#dq', 'client 59'); await owner.waitForFunction(() => /Folders/.test(document.getElementById('tab-drives').textContent));
  ok(await owner.evaluate(() => { const hs = [...document.querySelectorAll('#tab-drives .sechead h2')].map(h => h.textContent); return hs[0] === 'Folders'; }) && /^📁 Client 59/.test(await owner.textContent('#dq-folders .dq-fold')) && /M 5 › Client 59/.test(await owner.textContent('#dq-folders')),
    'search a client: its MAIN folder first ("📁 Client 59 · M 5 › Client 59"), single lines folded below');
  await owner.click('#dq-folders .dq-fold'); await owner.waitForSelector('#dtree .dcrumbs');
  ok(/Client 59/.test(await owner.textContent('#dtree .dcrumbs')), 'tapping the folder opens that drive at that folder');
  await owner.click('.mutos-pageback, #dclose').catch(() => {}); await owner.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
  const found = await owner.textContent('#tab-drives');
  ok(found.includes('Client 59 · Haldi') && /on M 5/.test(found) && /💽 M 5→ Saif/.test(found), 'search "client 59": the Haldi raw is on M 5 (being handed to Saif)');
  await owner.fill('#dq', 'm 5'); await owner.waitForFunction(() => [...document.querySelectorAll('#tab-drives .sechead h2')].some(h => h.textContent === 'Drives'));
  const top = await owner.evaluate(() => { const box = document.querySelector('#dq').closest('.tools'); const after = n => box.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING;
    const h = [...document.querySelectorAll('#tab-drives .sechead h2')].filter(after).map(x => x.textContent), d = [...document.querySelectorAll('#tab-drives [data-d]')].filter(after)[0]; return { h, d: d && d.textContent }; });
  ok(top.h[0] === 'Drives' && /^💽 M 5/.test(top.d || ''), 'search a drive name: the drive itself is on top, data after it (' + JSON.stringify(top) + ')');
  const bad = await owner.$$eval('#dq-drives .dq-badge', bs => bs.map(b => b.className + '|' + b.textContent));
  ok(bad.length >= 1 && /dq-badge (wait|ok|out)\|💽 M 5/.test(bad[0]) && (await owner.$$('#tab-drives .dq-badge')).length === (await owner.$$('#tab-drives .dq-badges [data-d]')).length, 'drives found show as coloured badges ("💽 M 5" + where it is); folders and lines stay as rows (' + bad[0] + ')');
  await owner.click('#dq-drives .dq-badge'); await owner.waitForSelector('#dtree'); ok(true, 'tapping a badge opens the drive');
  await owner.evaluate(() => document.querySelectorAll('.sheet-bg').forEach(x => x.remove()));
  // cleaning
  await owner.reload(); await owner.waitForSelector('.chip-b[data-dv="all"]'); await owner.click('.chip-b[data-dv="all"]'); await owner.click('[data-d="' + DRV('Red').id + '"]'); await owner.waitForSelector('#dmore');
  await dmenu(owner, 'add'); await owner.waitForSelector('#it-t');
  await owner.fill('#it-t', 'Old project'); await owner.selectOption('#it-w', 'project'); await owner.click('#it-add'); await owner.waitForFunction(() => /Added to Red/.test(document.getElementById('toast').textContent));
  await dmenu(owner, 'clean'); await owner.waitForSelector('#cl-it input'); await owner.check('#cl-it input'); await owner.fill('#cl-f', '3.9 TB'); await owner.click('#clgo');
  await owner.waitForFunction(() => /Saved/.test(document.getElementById('toast').textContent));
  ok(DRV('Red').cleaned_on === istDay() && DRV('Red').free_label === '3.9 TB' && [...T.drive_items.values()].find(i => i.title === 'Old project').removed_why === 'cleaned', '⋯ → Mark drive cleaned: date, free space, and what was deleted (kept in history)');
  // removed by mistake: ⋯ → Recently deleted → Restore (023)
  await owner.reload(); await owner.waitForSelector('.chip-b[data-dv="all"]'); await owner.click('.chip-b[data-dv="all"]'); await owner.click('[data-d="' + DRV('Red').id + '"]'); await owner.waitForSelector('#dmore');
  await dmenu(owner, 'deleted'); const oldP = [...T.drive_items.values()].find(i => i.title === 'Old project'); await owner.waitForSelector('[data-back="' + oldP.id + '"]');
  owner.nextPrompt = 'Removed by mistake'; await owner.click('[data-back="' + oldP.id + '"]'); await owner.waitForFunction(() => /Restored/.test(document.getElementById('toast').textContent));
  ok(!oldP.removed_at && [...T.drive_log.values()].some(l => /Data brought back: Old project \(Removed by mistake\)/.test(l.what)), 'Removed from this drive → Bring back: the same line is back on Red, with a line in the history');
  ok(handle(KUL, { op: 'rpc', fn: 'drive_item_restore', args: { p_item: oldP.id, p_why: 'x' } }).data.error, 'a drive keeper cannot bring lines back');
  await dclose(owner).catch(() => {});
  { const r = handle(KUL, { table: 'drives', op: 'update', filters: [['eq', 'id', DRV('Red').id]], rows: [{ holder: PP('Kuldeep').id }] }); ok((r.error || DRV('Red').holder !== PP('Kuldeep').id) && handle(OWNER, { table: 'drives', op: 'update', filters: [['eq', 'id', DRV('Red').id]], rows: [{ holder: PP('Kuldeep').id }] }).error, 'nobody can hand over a drive by editing it (not even the owner)'); }
  if (process.env.SHOTS) { await owner.click('.chip-b[data-dv="all"]').catch(() => {}); await owner.fill('#dq', ''); await owner.screenshot({ path: path.join(SHOTS, 'desk-drives.png'), fullPage: true }); await cr.screenshot({ path: path.join(SHOTS, 'mywork-drives.png'), fullPage: true }); }

  // ── 11. packages, payments, client lock, jobs from the package ──
  [['Basic (edit me)', 0, [{ kind: 'top', per: 'wedding' }, { kind: 'lr', per: 'wedding' }]], ['Premium (edit me)', 0, [{ kind: 'reel', per: 'function' }, { kind: 'trailer', per: 'wedding' }, { kind: 'album', per: 'wedding', note: '40 sheets' }]]].forEach(([name, price, items]) => { const id = crypto.randomUUID(); T.packages.set(id, { id, name, price, items, active: true }); });
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
  await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]'); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  await owner.click('#cl-done'); await owner.waitForSelector('#mh-desk [data-tile="packages"]'); await owner.click('#mh-desk [data-tile="packages"]'); await owner.waitForSelector('#pk-new');   // closing a tool window shows its desk again
  ok(await owner.$$eval('[data-pk]', x => x.length) === 2, 'Clients desk → Packages opens the package list');
  await owner.click('#pk-back'); await owner.waitForSelector('#cl-packages');
  await owner.click('#cl-packages'); await owner.waitForSelector('[data-pk]'); await owner.click('[data-pk="' + [...T.packages.values()].find(p => p.name.startsWith('Premium')).id + '"]'); await owner.waitForSelector('#pk-p');
  await owner.fill('#pk-p', '300000'); await owner.click('#pk-save'); await owner.waitForSelector('#pk-new');
  ok([...T.packages.values()].some(p => p.price === 300000), 'owner sets a package price in Clients → Packages');
  await owner.click('#pk-back'); await openCl(owner, wed.key); await owner.click('.cp-page [data-book="' + wed.key + '"]'); await owner.waitForSelector('#bk-pkg');
  const premium = [...T.packages.values()].find(p => p.name.startsWith('Premium'));
  await owner.selectOption('#bk-pkg', premium.id);
  ok(await owner.$$eval('.bk-it', x => x.length) === 3 && await owner.inputValue('#bk-total') === String(premium.price), 'picking a package fills its deliverables and price');
  const plan = [['Advance', istDay(-30), '100000'], ['Before the wedding', istDay(-5), '150000'], ['On delivery', istDay(60), '50000']];
  for (const [i, [l, d, amt]] of plan.entries()) { await owner.click('#bk-add-pl'); const r = '.bk-pl[data-i="' + i + '"] '; await owner.fill(r + '[data-f="label"]', l); await owner.fill(r + '[data-f="due"]', d); await owner.fill(r + '[data-f="amount"]', amt); }
  await owner.click('#bk-save'); await owner.waitForSelector('#py-add');
  const bk = T.bookings.get(wed.key);
  ok(bk && bk.total === 300000 && bk.plan.length === 3 && bk.items.length === 3 && bk.lock_on === false && bk.package_name.startsWith('Premium'), 'booking saved: package, 3 deliverables, 3 instalments');
  await owner.fill('#py-amt', '100000'); await owner.selectOption('#py-mode', 'Bank'); await owner.click('#py-add'); await owner.waitForFunction(() => /recorded/.test(document.querySelector('.sb-toast, #sb-toast, .toast') ? document.body.textContent : document.body.textContent));
  ok([...T.booking_payments.values()].some(p => p.amount === 100000 && p.by_email === OWNER), 'advance of ₹1,00,000 recorded');
  await owner.waitForFunction(() => /₹1,50,000 overdue/.test((document.querySelector('.sb-modal') || {}).textContent || ''), null, { timeout: 8000 }).catch(() => {});
  ok(/₹1,50,000 overdue/.test(await owner.textContent('.sb-modal')), 'the money line shows ₹1,50,000 overdue');
  ok((await owner.getAttribute('#bk-wa', 'href') || '').includes(encodeURIComponent('was due')), 'a WhatsApp payment reminder is ready');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'booking.png') });
  await owner.click('#bk-back'); await owner.waitForSelector('.cp-page [data-book]');
  ok(/₹1,50,000 overdue/.test(await owner.textContent('.sb-modal')), 'Back from Package & payments: the client\'s page says "₹1,50,000 overdue"');
  await owner.click('#cp-back'); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  ok(/₹1,50,000 overdue/.test(await owner.textContent('.sb-modal .cl-open[data-cl="' + wed.key + '"]')), 'Clients list: "₹1,50,000 overdue"');
  await fam.goto(B + '/client.html'); await fam.waitForSelector('.fn');
  const ft = await fam.textContent('#top') + await fam.textContent('#list');
  ok(ft.includes('Your package') && ft.includes('Premium') && ft.includes('₹1,00,000') && /Payment reminder/.test(ft) && await fam.isVisible('#bar') && !(await fam.$eval('.fn:not(.sec) input.in', i => i.disabled)), 'the family sees the package, payments and a reminder; their details stay editable');
  ok(rpc('client_save', { p_token: link.token, p_data: {}, p_submit: false }, FAM).data.ok, 'and the server keeps saving while a payment is overdue');
  T.booking_payments.set('p2', { id: 'p2', wedding_key: wed.key, amount: 150000, paid_on: istDay(), mode: 'UPI' });
  await fam.reload(); await fam.waitForSelector('#bar:not([hidden])');
  ok(!(await fam.textContent('#top')).includes('Payment reminder') && (await fam.textContent('#list')).includes('On delivery'), 'paid: the reminder goes and the next payment shows');
  { // the team with their numbers, from the day before (038): today's function shows, the one weeks away does not
    const feed = T.client_feed.get(wed.key).data, near = (feed.functions || []).filter(x => x.date >= istDay() && x.date <= istDay(1)), far = (feed.functions || []).filter(x => x.date > istDay(1));
    const names = near.flatMap(x => (feed.team || {})[x.id] || []);
    ok(feed.team && Object.keys(feed.team).length === (feed.functions || []).length, 'the board sends each function\'s team beside the family\'s functions');
    if (names.length) {
      const tt = await fam.textContent('#team');
      ok(names.every(t => tt.includes(t.name)) && far.every(x => !tt.includes(x.name)), 'family page: "Your team" for today / tomorrow with names (' + names.map(t => t.name).join(', ') + '); later functions not yet');
      const withNo = names.find(t => String(t.phone).replace(/\D/g, '').length >= 10);
      if (withNo) ok(await fam.$('#team a[href^="tel:"]') && await fam.$('#team a[href^="https://wa.me/"]'), 'Call and WhatsApp buttons for each number');
    } else ok(!(await fam.$('#team')), 'no team on the board for today / tomorrow: no team card');
    // a team on today's function (as the board sends it) and one on a function weeks away
    if (near.length && far.length) {
      feed.team = Object.assign({}, feed.team, { [near[0].id]: [{ name: 'Shrey', role: 'Photo', phone: '98765 43210' }, { name: 'Raju', role: 'Assistant', phone: '' }], [far[0].id]: [{ name: 'Hidden Guy', role: 'Video', phone: '9000099999' }] });
      await fam.reload(); await fam.waitForSelector('#team');
      const tt = await fam.textContent('#team');
      ok(/Shrey/.test(tt) && /Photo · 98765 43210/.test(tt) && /Raju/.test(tt) && !/Hidden Guy|9000099999/.test(tt), 'family: today\'s team with names, roles and numbers; the team of a function weeks away stays hidden');
      ok(await fam.getAttribute('#team a[href^="tel:"]', 'href') === 'tel:+919876543210' && await fam.getAttribute('#team a[href^="https://wa.me/"]', 'href') === 'https://wa.me/919876543210' && (await fam.$$('#team a.tbtn')).length === 2, 'Call and WhatsApp for Shrey; no buttons for a person without a number');
      if (process.env.SHOTS) await fam.screenshot({ path: path.join(SHOTS, 'client-team.png') });
      // the studio's view of the family page shows the same teams as the family (2 Dec 2026, Ravi: "team details a day prior only")
      const sp = await owner.context().newPage(); await sp.goto(B + '/client.html?k=' + link.token); await sp.waitForSelector('#team');
      const st = await sp.textContent('#team'), note = await sp.textContent('#team-later').catch(() => '');
      ok(/Shrey/.test(st) && !/Hidden Guy/.test(st) && !(await sp.$$eval('#team .tfh', hs => hs.some(h => /Tilak|weeks/.test(h.textContent) && !/Today|Tomorrow/.test(h.textContent)))) && new RegExp('the family sees each function.s team from the day before\\. Next: ' + far[0].name).test(note),
        'studio view: only today\'s / tomorrow\'s teams, like the family; one line names the next function and when its team shows (' + note.slice(0, 140) + ')');
      await sp.close();
    }
  }
  // ── after the shoot (035): services to deliver, "We paid", approval, links open at 90 % ──
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]'); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  const DEF12 = ['Raw JPGs', 'Edited Photos', 'Wedding Trailer', 'Reels', 'Full Video (Engagement)', 'Full Video (Haldi)', 'Full Video (Mehndi)', 'Full Video (Wedding)', 'Full Video (Reception)', 'Photo Frames (16x24)', 'Kwikpic Face Recognition (Full access)', 'Kwikpic Face Recognition (Partial access)'];
  const seedDefs = () => { T.after_defaults.clear(); DEF12.forEach((t, i) => T.after_defaults.set('df' + i, { id: 'df' + i, title: t, note: null, sort: i })); }; seedDefs();   // what 074 puts in
  await openCl(owner, wed.key); await owner.click('.cp-page [data-after="' + wed.key + '"]'); await owner.waitForSelector('#af-svcs');
  ok(/Link this client's party there/.test(await owner.textContent('#af-state')), '043: no bills and no linked party: After shoot says to link the party in the Sales desk');
  ok(/Paid ₹2,50,000 of ₹3,00,000 \(83%\)/.test(await owner.textContent('#af-state')) && /₹20,000 more opens them/.test(await owner.textContent('#af-state')) && await owner.$$eval('#af-svcs .af-svc', x => x.length) === [...T.client_deliveries.values()].filter(d => d.wedding_key === wed.key).length, 'After shoot: 83% paid, ₹20,000 more opens the deliveries; only saved services are listed (no defaults, no package rows): ' + await owner.$$eval('#af-svcs .af-svc', x => x.map(e => e.dataset.title).join(', ')));
  { const og = await owner.$$eval('#af-pick optgroup', gs => gs.map(g => g.label + ':' + g.children.length));
    ok(og.length === 2 && /^Default services:12$/.test(og[0]) && /^From the package:3$/.test(og[1]), '"Add from list": the 12 default services and the 3 package items (' + og.join(', ') + ')'); }
  const pick = async t => { await owner.selectOption('#af-pick', { label: t }); await owner.waitForSelector('#af-svcs .af-svc[data-title="' + t + '"]'); };
  { // picked services: Raw JPGs carries its note; a frame never asks for a download date
    await pick('Raw JPGs'); await pick('Photo Frames (16x24)'); await pick('Kwikpic Face Recognition (Partial access)');
    const raw = '#af-svcs .af-svc[data-title="Raw JPGs"] ', fr = '#af-svcs .af-svc[data-title="Photo Frames (16x24)"] ';
    ok(await owner.isChecked(raw + '.af-on') && /original photos straight from our cameras/.test(await owner.inputValue(raw + '.af-note')) && !(await owner.$('#af-pick option[value="d:Raw JPGs"]')),
      'picking Raw JPGs lists it ticked with its note, and it leaves the pick list');
    ok(/guests/.test(await owner.inputValue('#af-svcs .af-svc[data-title="Kwikpic Face Recognition (Partial access)"] .af-note')), 'Kwikpic partial access comes with its note for the client');
    { const kp = '#af-svcs .af-svc[data-title="Kwikpic Face Recognition (Partial access)"] '; await owner.fill(kp + '.af-link', 'https://kwikpic.in/g/partial-123');
      await owner.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }; });
      await owner.fill(kp + '.af-code', 'G7K2'); await owner.click(kp + '.af-copy'); await owner.waitForFunction(() => window.__copied);
      const cp = await owner.evaluate(() => window.__copied);
      ok(/Link: https:\/\/kwikpic\.in\/g\/partial-123/.test(cp) && /Code: G7K2/.test(cp) && /guests/.test(cp) && !(await owner.$('#af-svcs .af-svc[data-title="Raw JPGs"] .af-copy')), 'Kwikpic rows have a code box and "Copy link + code" (link, code and how to use it); other services do not');
      await owner.evaluate(sel => document.querySelector(sel).addEventListener('click', e => e.preventDefault()), kp + '.af-wa1'); await owner.click(kp + '.af-wa1');
      const wh = decodeURIComponent(await owner.getAttribute(kp + '.af-wa1', 'href'));
      ok(/^https:\/\/wa\.me\/\d*\?text=/.test(await owner.getAttribute(kp + '.af-wa1', 'href')) && /partial-123/.test(wh) && /Code: G7K2/.test(wh), '"WhatsApp to the client" sends the gallery link and its code');
      await owner.fill(kp + '.af-link', ''); await owner.fill(kp + '.af-code', ''); await owner.uncheck(kp + '.af-on'); }
    await owner.fill(fr + '.af-link', 'https://drive.google.com/frames');
    ok(await owner.isHidden(raw + '.af-expbox'), 'no link yet: no "Download till" row');
    await owner.fill(raw + '.af-link', 'https://drive.google.com/raw');
    await owner.evaluate(() => { window.__copied = null; }); await owner.click(raw + '.af-copy1'); await owner.waitForFunction(() => window.__copied);
    ok(await owner.evaluate(() => window.__copied) === 'https://drive.google.com/raw', 'every other service has "Copy link" too (copies the link itself)');
    ok(await owner.isHidden(fr + '.af-expbox') && await owner.isVisible(raw + '.af-expbox'), 'with a link: "Download till" shows for Raw JPGs, never for a photo frame');
    ok(await owner.isChecked(raw + '.af-show') && !!(await owner.$(raw + '.af-due')), 'each service has a team-only due date and "Client sees it" (on)');
    await owner.fill(fr + '.af-link', ''); await owner.uncheck(fr + '.af-on'); await owner.fill(raw + '.af-link', ''); await owner.uncheck(raw + '.af-on');
  }
  { // the default list is edited inside After shoot (24 Dec 2026)
    T.after_defaults.clear(); T.after_defaults.set('d1', { id: 'd1', title: 'Raw JPGs', note: null, sort: 0 }); T.after_defaults.set('d2', { id: 'd2', title: 'Reels', note: null, sort: 1 });
    await owner.evaluate(k => window.MUTOS_CLIENTS._afterWin(k), wed.key); await owner.waitForSelector('#af-defs');
    await owner.click('#af-defs'); await owner.waitForSelector('#af-defbox:not([hidden]) #dfl-new');
    await owner.fill('#dfl-new', 'Drone video'); await owner.click('#dfl-add'); await owner.waitForSelector('#af-pick option[value="d:Drone video"]', { state: 'attached' });
    await owner.click('#af-defbox .dfl-x[data-id="d2"]'); await owner.waitForFunction(() => !document.querySelector('#af-pick option[value="d:Reels"]'));
    ok([...T.after_defaults.values()].map(d => d.title).sort().join() === 'Drone video,Raw JPGs', 'Edit default list: add "Drone video", delete "Reels"; the pick list follows');
    seedDefs();
    await owner.evaluate(k => window.MUTOS_CLIENTS._afterWin(k), wed.key); await owner.waitForSelector('#af-pick');
  }
  { const pk = await owner.$eval('#af-pick optgroup[label="From the package"] option', o => o.textContent); await pick(pk);
    const r0 = '#af-svcs .af-svc[data-title="' + pk + '"] '; await owner.selectOption(r0 + '.af-st', 'ready'); await owner.fill(r0 + '.af-link', 'https://drive.google.com/reel'); await owner.fill(r0 + '.af-note', 'Haldi reel'); await owner.fill(r0 + '.af-due', '2027-01-10'); }
  await owner.fill('#af-new', 'Pendrive'); await owner.click('#af-add'); await owner.click('#af-save'); await owner.waitForFunction(() => /Saved/.test((document.getElementById('sb-toast') || {}).textContent || ''));
  ok([...T.client_deliveries.values()].some(d => d.due_on === '2027-01-10'), 'the team due date is saved on the service');
  ok([...T.client_deliveries.values()].filter(d => d.wedding_key === wed.key).length === 2 && [...T.client_deliveries.values()].some(d => d.status === 'ready' && d.link === 'https://drive.google.com/reel'), 'owner ticks the Reel (ready, with its link) and adds a Pendrive');
  await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
  ok(/1 of 2 ready/.test(await fam.textContent('[data-card="deliv"]')) && await fam.$('[data-card="deliv"] .dl-go') === null && /Opens at 90% paid/.test(await fam.textContent('[data-card="deliv"]')) && /₹20,000 more/.test(await fam.textContent('[data-card="deliv"] .lock')), 'family: "Your photos & films", Reel ready but locked until 90% (₹20,000 more)');
  await fam.click('[data-open="pkg"]'); await fam.click('#pay-open'); await fam.fill('#pay-amt', '20000'); await fam.fill('#pay-ref', '412345678901'); await fam.click('#pay-send');
  await fam.waitForFunction(() => /checking/.test((document.getElementById('sec-pay') || {}).textContent || ''));
  const claim = [...T.client_pay_claims.values()][0];
  ok(claim && claim.amount === 20000 && claim.upi_ref === '412345678901' && claim.status === 'pending' && claim.by_email === FAM, 'family taps "We paid" ₹20,000 with the UPI ref: "Muto\'s is checking"');
  await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="paycheck"]', { timeout: 20000 });
  ok(/Payments to check/.test(await owner.textContent('[data-need="paycheck"]')), 'Home → Needs you: "Payments to check"');
  await owner.click('[data-need="paycheck"]'); await owner.waitForSelector('#pay-list [data-cok]');
  ok(/Into HDFC Current/.test(await owner.textContent('#pay-list [data-cacc="' + claim.id + '"]')) && /Package only/.test(await owner.textContent('#pay-list [data-cacc="' + claim.id + '"]')), 'approve row: "Into HDFC Current" / Cash / Package only');
  await owner.selectOption('#pay-list [data-cacc="' + claim.id + '"]', 'acc-cash');
  await owner.click('#pay-list [data-cok="' + claim.id + '"]'); await owner.waitForFunction(() => /Deliveries are open/.test((document.getElementById('sb-toast') || {}).textContent || ''));
  ok(claim.status === 'approved' && [...T.booking_payments.values()].some(p => p.id === claim.payment && p.amount === 20000), 'owner approves: it becomes a payment in Package & payments, and the deliveries open (90%)');
  { // 043: the client's bills in the Sales desk count too (a myBillBook party linked to the client, 95 % paid)
    const keepPay = [...T.booking_payments.entries()]; T.booking_payments.clear(); BILLS[wed.key] = { total: 400000, paid: 380000, bills: 2, parties: [{ id: 'p1', name: 'Mr Sharma (myBillBook)' }] };
    await owner.evaluate(k => window.MUTOS_CLIENTS._afterWin(k), wed.key); await owner.waitForSelector('#af-state');
    const st = await owner.textContent('#af-state');
    ok(/Paid ₹3,80,000 of ₹4,00,000 \(95%\)/.test(st) && /From the bills in the Sales desk \(Mr Sharma \(myBillBook\)\)/.test(st) && /Deliveries are open/.test(st), 'After shoot: 95% paid in the Sales desk (linked party) opens the deliveries, even with nothing in the package');
    keepPay.forEach(([k, v]) => T.booking_payments.set(k, v)); delete BILLS[wed.key];
    await owner.evaluate(() => document.querySelectorAll('.sb-modal-overlay').forEach(x => x.remove()));
  }
  ok(claim.txn === 'IN-231' && T.money_txns.get('IN-231').account === 'acc-cash' && /Sales desk \(IN-231\)/.test(await owner.textContent('#sb-toast')) && await owner.evaluate(() => localStorage.getItem('mutos-pay-account')) === 'acc-cash', '042: … and a Payment In IN-231 into the account picked (Cash), remembered for next time');
  await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
  ok(await fam.getAttribute('[data-card="deliv"] .dl-go', 'href') === 'https://drive.google.com/reel' && /✓ Received/.test(await fam.textContent('#sec-pay')), 'family: the Reel link is open and the payment shows "✓ Received"');
  { // Kwikpic galleries on the family's page have "Copy link" next to Open (5 Dec 2026, Ravi)
    const kd = crypto.randomUUID(); T.client_deliveries.set(kd, { id: kd, wedding_key: wed.key, title: 'Kwikpic Face Recognition (Partial access)', status: 'ready', sort: 8, link: 'https://kwikpic.in/g/guests-1', code: 'H4Q9', note: 'For your guests' });
    await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
    await fam.evaluate(() => { window.__copied = null; try { Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => { window.__copied = t; return Promise.resolve(); } }, configurable: true }); } catch (e) { navigator.clipboard.writeText = t => { window.__copied = t; return Promise.resolve(); }; } });
    await fam.click('[data-card="deliv"] .dl:has(.dl-code) .dl-copy'); await fam.waitForFunction(() => window.__copied);
    { const fc = await fam.evaluate(() => window.__copied), wh = decodeURIComponent(await fam.getAttribute('[data-card="deliv"] .dl-wa', 'href'));
      ok(/Link: https:\/\/kwikpic\.in\/g\/guests-1/.test(fc) && /Code: H4Q9/.test(fc) && /H4Q9/.test(await fam.textContent('[data-card="deliv"] .dl-code')) && (await fam.$$('[data-card="deliv"] .dl-copy')).length === 2 && /guests-1[\s\S]*Code: H4Q9/.test(wh),
        'family: the Kwikpic gallery shows its code, "Copy link + code" and "Share on WhatsApp" (link and code)'); }
    await fam.evaluate(() => { window.__copied = null; }); await fam.click('[data-card="deliv"] .dl:has(a[href="https://drive.google.com/reel"]) .dl-copy'); await fam.waitForFunction(() => window.__copied);
    ok(await fam.evaluate(() => window.__copied) === 'https://drive.google.com/reel', 'family: the Reel has "Copy link" too (the link itself)');
    ok(await fam.$('[data-card="deliv"] .dl:has(a[href="https://drive.google.com/reel"]) .dl-all') && /Open in Google Drive/.test(await fam.textContent('[data-card="deliv"] .dl:has(a[href="https://drive.google.com/reel"]) .dl-gd')) && !(await fam.$('[data-card="deliv"] .dl:has(.dl-code) .dl-all')),
      'family: a Google Drive link has "⬇ Download all" and "Open in Google Drive"; a Kwikpic gallery does not');
    await fam.click('[data-card="deliv"] .dl:has(a[href="https://drive.google.com/reel"]) .dl-all'); await fam.waitForSelector('#mdl');
    ok(await fam.getAttribute('#mdl #dl-gd', 'href') === 'https://drive.google.com/reel', 'family: Download all opens its window (Open in Google Drive there too)');
    await fam.evaluate(() => document.getElementById('mdl').remove());
    T.client_deliveries.delete(kd); }
  { // ⬆ Upload to Google Drive from After shoot (062, 10 Dec 2026): saved, uploadable services only; the Uploads page opens in its own tab
    const ed = crypto.randomUUID(); T.client_deliveries.set(ed, { id: ed, wedding_key: wed.key, title: 'Edited Photos', status: 'editing', sort: 7, link: null, note: null, folder_id: 'FOLDER-edited-1', upload_files: 412, uploaded_at: new Date().toISOString(), shared: false });
    await owner.evaluate(k => window.MUTOS_CLIENTS._afterWin(k), wed.key); await owner.waitForSelector('#af-svcs .af-up');
    const er = '#af-svcs .af-svc[data-title="Edited Photos"] ';
    ok(await owner.$$eval(er + '.af-st option', o => o.map(x => x.value).join()) === 'waiting,editing,uploading,ready,delivered', 'After shoot: every service has the status "Uploading" (063)');
    ok(await owner.$(er + '.af-up') && /412 files uploaded/.test(await owner.textContent(er + '.af-upst')) && await owner.getAttribute(er + '.af-dopen', 'href') === 'https://drive.google.com/drive/folders/FOLDER-edited-1' && await owner.$(er + '.af-shf'),
      'After shoot: a saved service has "⬆ Upload to Google Drive", its Drive folder (412 files), "Open folder" and "Share with the family"');
    await owner.waitForFunction(() => { const x = document.querySelector('#af-svcs .af-svc[data-title="Edited Photos"] .af-dlchk'); return x && /works/.test(x.textContent); });
    ok(/Download all works/.test(await owner.textContent(er + '.af-dlchk')), 'After shoot: the app\'s own upload folder says "Download all works" for the family');
    ok(!(await owner.$('#af-svcs .af-svc[data-title="Pendrive"] .af-up')) && await (async () => { await owner.selectOption('#af-pick', { label: 'Raw JPGs' }); await owner.waitForSelector('#af-svcs .af-svc[data-title="Raw JPGs"] .af-upl'); return /Save first/.test(await owner.textContent('#af-svcs .af-svc[data-title="Raw JPGs"] .af-upl')); })(), 'a pendrive has no upload; a service not saved yet says "Save first"');
    await owner.click(er + '.af-up');
    await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("Uploads")');
    const fr = owner.frameLocator('#mutos-frames iframe:not([hidden])');
    await fr.locator('#nb-dir').waitFor();
    ok(/› Edited Photos/.test(await fr.locator('#nb .crumb').textContent()) && /412 files there already/.test(await fr.locator('#nb .crumb').textContent()), 'the Uploads page opens in its own tab, ready for "Edited Photos" (the board stays in the first tab)');
    await owner.evaluate(() => { const f = document.querySelector('#mutos-frames iframe:not([hidden])'); f.contentWindow.__stay = 1; });
    await owner.click('#mutos-tabs [data-tab="home"]'); await owner.click('#af-svcs .af-svc[data-i="0"] .af-up');
    await owner.waitForFunction(() => { const f = document.querySelector('#mutos-frames iframe:not([hidden])'); return f && f.contentWindow.__stay === 1 && /› Reel|Reel/.test((f.contentDocument.querySelector('#nb .crumb') || {}).textContent || ''); });
    ok(true, 'another service: the same Uploads tab is told (not reloaded, so uploads going on there keep going)');
    await owner.click('#mutos-tabs [data-tab="home"]');
    await owner.click(er + '.af-shf'); await owner.waitForFunction(() => /Shared/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(T.client_deliveries.get(ed).shared && T.client_deliveries.get(ed).link === 'https://drive.google.com/drive/folders/FOLDER-edited-1' && T.client_deliveries.get(ed).status === 'ready', '"Share with the family": the folder link goes on the family\'s page, Ready');
    await owner.waitForSelector(er + '.af-shared');
    await owner.evaluate(() => { const t = window.MUTOS_TABS; t.list().forEach(x => t.close(x.id)); document.querySelectorAll('.sb-modal-overlay').forEach(x => x.remove()); });
    T.client_deliveries.delete(ed); }
  { // the Clients window in a tab of its own on a computer (10 Dec 2026, Ravi: "Client's tab does not open separately")
    await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
    await owner.evaluate(() => { window.__mutosClientsInline = false; });
    await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]');
    await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("Clients")');
    const cf = owner.frameLocator('#mutos-frames iframe:not([hidden])');
    await cf.locator('.sb-modal .cl-open[data-cl="' + wed.key + '"]').waitFor({ timeout: 20000 });
    ok(!(await owner.$('#sb-active-modal')) && await cf.locator('#mutos-bar').isHidden(), 'Clients opens in its own tab (the list fills it); nothing pops up over Home');
    await cf.locator('.sb-modal-x').click(); await owner.waitForTimeout(700);
    ok(await cf.locator('.sb-modal .cl-open[data-cl="' + wed.key + '"]').isVisible(), 'closing the list in its tab brings it back (the tab is the Clients page)');
    // a client opens as a tab of its own (18 Dec 2026, Ravi: "remains there until I finally cut it")
    await cf.locator('.sb-modal .cl-open[data-cl="' + wed.key + '"]').click();
    await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("' + wed.title + '")');
    const kf = owner.frameLocator('#mutos-frames iframe:not([hidden])');
    await kf.locator('.cp-page #cp-tiles').waitFor({ timeout: 20000 });
    ok(await kf.locator('#mutos-bar').isHidden() && /Clients › /.test(await kf.locator('.cp-page .cp-bar').textContent()), 'the client opens as its own tab "' + wed.title + '" with its page (Clients › ' + wed.title + ')');
    await kf.locator('.cp-page [data-after="' + wed.key + '"]').click(); await kf.locator('#af-svcs').waitFor();
    ok(/Clients › .* › After shoot/.test(await kf.locator('.cp-bar').first().textContent()), 'inside the client tab: After shoot says Clients › ' + wed.title + ' › After shoot');
    await kf.locator('#cp-sub-reload').click(); await kf.locator('#af-svcs').waitFor(); await owner.waitForTimeout(400);
    ok(await kf.locator('#af-svcs').isVisible(), '↻ on After shoot reloads it and stays on After shoot');
    await kf.locator('#af-back').click(); await kf.locator('.cp-page #cp-tiles').waitFor();
    ok(true, 'After shoot\'s own Back: the client\'s page (not the list)');
    await kf.locator('#cp-back').click(); await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("Clients")');
    ok((await owner.$$('#mutos-tabs .mt-tab:has-text("' + wed.title + '")')).length === 1, '‹ on the client\'s page shows the Clients tab; the client\'s tab stays open');
    await cf.locator('.sb-modal .cl-open[data-cl="' + wed.key + '"]').click(); await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("' + wed.title + '")');
    ok((await owner.$$('#mutos-tabs .mt-tab:has-text("' + wed.title + '")')).length === 1, 'the same client again: its tab comes to the front (no second one)');
    if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'client-tab.png') });
    await kf.locator('#cp-close').click(); await owner.waitForTimeout(400);
    ok((await owner.$$('#mutos-tabs .mt-tab:has-text("' + wed.title + '")')).length === 0 && (await owner.$$('#mutos-tabs .mt-tab:has-text("Clients")')).length === 1, '✕ on the client\'s page closes only that client\'s tab');
    await owner.evaluate(() => { for (let i = 1; i <= 7; i++) window.MUTOS_TABS.open('/board.html?only=client&k=w%3Atest' + i + '&t=Test' + i + '&i=%F0%9F%92%8D', { maxClients: 5, background: true }); });
    ok(await owner.evaluate(() => window.MUTOS_TABS.list().filter(t => /only=client&/.test(t.url)).length) === 5 && await owner.evaluate(() => !window.MUTOS_TABS.list().some(t => /test1&/.test(t.url))), 'at most 5 client tabs: the oldest one closes when a 6th opens');
    await owner.click('#mutos-tabs [data-tab="home"]'); await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]');
    await owner.waitForSelector('#mutos-tabs .mt-tab.on:has-text("Clients")');
    ok((await owner.$$('#mutos-tabs .mt-tab:has-text("Clients")')).length === 1, 'Clients again: the same tab comes to the front (no second one)');
    await owner.evaluate(() => { window.__mutosClientsInline = true; const t = window.MUTOS_TABS; t.list().forEach(x => t.close(x.id)); });
  }
  if (process.env.SHOTS) await fam.screenshot({ path: path.join(SHOTS, 'client-after.png'), fullPage: true });
  { // 046: a download link has a last day; after it the family no longer gets the link and Home lists it for deleting
    const reel = [...T.client_deliveries.values()].find(d => d.link === 'https://drive.google.com/reel');
    await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]');
    await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]'); await openCl(owner, wed.key); await owner.click('.cp-page [data-after="' + wed.key + '"]'); await owner.waitForSelector('#af-svcs');
    const rr = '#af-svcs .af-svc:has(.af-link[value="https://drive.google.com/reel"]) ';
    ok(/No end date/.test(await owner.textContent(rr + '.af-expst')), 'After shoot: a link without a date says it has no end date');
    await owner.click(rr + '.af-expq[data-days="90"]');
    ok(await owner.inputValue(rr + '.af-exp') === istDay(90) && /90 days left/.test(await owner.textContent(rr + '.af-expst')), '"90 days" fills the date and says how long the family has');
    await owner.click('#af-save'); await owner.waitForFunction(() => /Saved/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(reel.expires_on === istDay(90), 'saved with its last day');
    await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
    ok(/Download before/.test(await fam.textContent('[data-card="deliv"]')) && !!(await fam.$('[data-card="deliv"] .dl-go')), 'family: "Download before <date>" under the open link');
    reel.expires_on = istDay(3); await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
    ok(/Only 3 days left/.test(await fam.textContent('[data-card="deliv"] .dl-exp.soon')), 'family: the last 7 days are flagged ("Only 3 days left")');
    reel.expires_on = istDay(-1); await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
    ok(!(await fam.$('[data-card="deliv"] .dl-go')) && /link ended on/.test(await fam.textContent('[data-card="deliv"]')), 'family: after the date the link is gone ("ended on …, call Muto\'s")');
    await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="explinks"]', { timeout: 20000 });
    ok(/Expired download links/.test(await owner.textContent('[data-need="explinks"]')), 'admin Home → Needs you: "Expired download links"');
    await owner.click('[data-need="explinks"]'); await owner.waitForSelector('#xl-list .xl-row');
    await owner.click('#xl-list [data-xmore]'); await owner.waitForFunction(() => /30 more days/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(reel.expires_on === istDay(30) && reel.link, '"+30 days" gives the family the link back for 30 days');
    reel.expires_on = istDay(-1); await owner.evaluate(() => window.MUTOS_CLIENTS.expired()); await owner.waitForSelector('#xl-list [data-xclr]');
    await owner.click('#xl-list [data-xclr]'); await owner.waitForFunction(() => /Link cleared/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(!reel.link, '"Files deleted" clears the link');
    reel.link = 'https://drive.google.com/reel'; reel.expires_on = null; await owner.evaluate(() => window.MUTOS_CLIENTS.expired && document.querySelector('#xl-done') && document.querySelector('#xl-done').click());
    await fam.reload(); await fam.waitForSelector('[data-open="deliv"]');
  }
  { // 047: the editor hands over (upload straight to "Google", then a link), Muto's checks it, the family gets it
    const hamza = [...T.people.values()].find(p => p.email === CREWE), rid = crypto.randomUUID();
    const rd = crypto.randomUUID(); T.client_deliveries.set(rd, { id: rd, wedding_key: wed.key, title: 'Wedding Reel', status: 'waiting', sort: 9, link: null, note: null });
    T.work_jobs.set(rid, { id: rid, wedding_key: wed.key, wedding_title: wed.title, kind: 'reel', title: 'Wedding Reel', assignee: hamza.id, status: 'editing', progress: 50, count_done: 0, round: 1, event_ids: [] });
    await cr.goto(B + '/mywork.html'); await cr.waitForSelector('.job[data-j="' + rid + '"] [data-hand]');
    await cr.click('.job[data-j="' + rid + '"] [data-hand]'); await cr.waitForSelector('#ho-file');
    const big = Buffer.alloc(Math.round(2.5 * 1024 * 1024), 7);
    await cr.evaluate(() => { window.MutosDeliver.CHUNK = 1024 * 1024; });   // 1 MB pieces: 3 pieces
    await cr.setInputFiles('#ho-file', { name: 'Sharma reel v1.mp4', mimeType: 'video/mp4', buffer: big }); await cr.fill('#ho-note', 'Music as discussed');
    await cr.click('#ho-go'); await cr.waitForFunction(() => /Handed over/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
    const job = T.work_jobs.get(rid), up = deliverUploads.get(job.hand_upload);
    ok(up && up.ok && up.got === big.length && job.status === 'rendered' && job.review === 'waiting' && job.delivery === rd && job.hand_note === 'Music as discussed', 'editor uploads the reel from the app (sent straight to Google Drive, all of it), it waits for a check, linked by itself to the family\'s "Wedding Reel"');
    ok(/Muto's is checking/.test(await cr.textContent('.job[data-j="' + rid + '"] .hand-st')), 'his job card says Muto\'s is checking it');
    ok(T.client_deliveries.get(rd).link === null, 'the family has no link yet');
    // the admin asks for changes
    await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="review"]', { timeout: 20000 });
    ok(/Ready to check/.test(await owner.textContent('[data-need="review"]')), 'admin Home → Needs you: "Ready to check"');
    await owner.click('[data-need="review"]'); await owner.waitForSelector('#rv-list .rv-row[data-rv="' + rid + '"]');
    const rvt = await owner.textContent('#rv-list .rv-row[data-rv="' + rid + '"]');
    ok(/Wedding Reel/.test(rvt) && /From Hamza/.test(rvt) && /uploaded file/.test(rvt) && /Music as discussed/.test(rvt) && await owner.inputValue('#rv-list .rv-row[data-rv="' + rid + '"] .rv-del') === rd, 'the check list: client, job, who, the note, and the family\'s line picked');
    await owner.context().route('https://drive.google.com/**', r => r.fulfill({ contentType: 'text/html', body: '<p>Google Drive</p>' }));
    ok(/Watch on Google Drive/.test(await owner.textContent('[data-rvp="' + rid + '"]')), 'admin: "▶ Watch on Google Drive"');
    const [pop] = await Promise.all([owner.waitForEvent('popup'), owner.click('[data-rvp="' + rid + '"]')]); await pop.waitForURL(/drive\.google\.com\/file\/d\//, { timeout: 5000 }).catch(() => {});
    ok(/^https:\/\/drive\.google\.com\/file\/d\/DRIVE-.+\/view$/.test(pop.url()), '▶ Watch opens the file straight on Google Drive (not through the app\'s slow preview)'); await pop.close();
    await owner.click('[data-rvno="' + rid + '"]'); await owner.waitForFunction(() => /Write what needs/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    await owner.fill('#rv-list .rv-row[data-rv="' + rid + '"] .rv-note', 'Shorter intro please'); await owner.click('[data-rvno="' + rid + '"]');
    await owner.waitForFunction(() => /Sent back to Hamza/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(job.status === 'changes' && job.round === 2 && job.review_note === 'Shorter intro please', 'Changes needed (note required): back to the editor as round 2');
    await cr.reload(); await cr.waitForSelector('.job[data-j="' + rid + '"] .hand-st');
    ok(/asked for changes: Shorter intro please/.test(await cr.textContent('.job[data-j="' + rid + '"] .hand-st')), 'the editor sees what to change');
    // round 2 as a Drive link; the admin approves
    await cr.click('.job[data-j="' + rid + '"] [data-hand]'); await cr.waitForSelector('#ho-link');
    await cr.fill('#ho-link', 'https://drive.google.com/reel-v2'); await cr.click('#ho-go'); await cr.waitForFunction(() => /Handed over/.test(document.getElementById('toast').textContent));
    ok(job.review === 'waiting' && job.link === 'https://drive.google.com/reel-v2' && !job.hand_upload, 'round 2 handed over as a link');
    await owner.evaluate(() => window.MUTOS_CLIENTS.review()); await owner.waitForSelector('[data-rvok="' + rid + '"]');
    await owner.click('[data-rvok="' + rid + '"]'); await owner.waitForFunction(() => /is Ready on/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(job.status === 'sent' && T.client_deliveries.get(rd).status === 'ready' && T.client_deliveries.get(rd).link === 'https://drive.google.com/reel-v2' && !deliverShared.includes(rid), 'Approve: the family\'s Wedding Reel is Ready with the link (a link is not re-shared)');
    await fam.reload(); await fam.waitForSelector('[data-open="deliv"]'); await fam.click('[data-open="deliv"]');
    ok((await fam.$$eval('[data-card="deliv"] .dl-go', x => x.map(a => a.href))).includes('https://drive.google.com/reel-v2'), 'the family opens it from their page');
  }
  { // 28 Nov 2026 (Ravi): the client asked for changes, the editor is away: the admin uploads the corrected file from the Work desk and sends it
    const hamza = [...T.people.values()].find(p => p.email === CREWE), tid = crypto.randomUUID(), td = crypto.randomUUID();
    T.client_deliveries.set(td, { id: td, wedding_key: wed.key, title: 'Wedding Trailer', status: 'editing', sort: 10, link: null, note: null });
    T.work_jobs.set(tid, { id: tid, wedding_key: wed.key, wedding_title: wed.title, kind: 'trailer', title: 'Wedding Trailer', assignee: hamza.id, status: 'changes', progress: 80, count_done: 0, round: 2, event_ids: [], review: 'changes', review_note: 'Change the song' });
    await owner.goto(B + '/desk.html'); await owner.waitForSelector('.jrow[data-job="' + tid + '"]', { timeout: 20000 }); await owner.click('.jrow[data-job="' + tid + '"]'); await owner.waitForSelector('#up');
    ok(/Upload the work/.test(await owner.textContent('#up')), 'Work desk → the job: "⬆ Upload the work (editor not here)"');
    await owner.click('#up'); await owner.waitForSelector('#ho-file');
    ok(await owner.isChecked('#ho-send') && /handed over in your name/.test(await owner.textContent('.sheet')), 'the upload sheet, with "Send it to the family now" ticked');
    await owner.evaluate(() => { window.MutosDeliver.CHUNK = 1024 * 1024; });
    await owner.setInputFiles('#ho-file', { name: 'Sharma trailer v2.mp4', mimeType: 'video/mp4', buffer: Buffer.alloc(1500000, 3) });
    await owner.click('#ho-go'); await owner.waitForFunction(() => /Uploaded and sent/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
    const tj = T.work_jobs.get(tid), td2 = T.client_deliveries.get(td);
    ok(tj.status === 'sent' && tj.hand_by === OWNER && deliverUploads.get(tj.hand_upload).ok && deliverShared.includes(tid) && td2.status === 'ready' && td2.link === 'https://drive.google.com/file/d/DF-shared-' + tid + '/view', 'uploaded in the admin\'s name, shared and sent: the family\'s "Wedding Trailer" is Ready with the file');
    { // 16 Dec 2026 (Ravi): "▶ Watch" on every job with handed-over work, whatever its status, as it was while approving
      await owner.reload(); await owner.waitForSelector('.jwatch[data-watch="' + tid + '"]', { timeout: 15000 });
      const [pw] = await Promise.all([owner.waitForEvent('popup'), owner.click('.jwatch[data-watch="' + tid + '"]')]);
      await pw.waitForURL(/drive\.google\.com\/file\/d\/DRIVE-/, { timeout: 5000 }).catch(() => {});
      ok(/drive\.google\.com\/file\/d\/DRIVE-/.test(pw.url()) && pw.url().includes(tj.hand_upload), 'Work desk: a sent job has "▶ Watch" in its row; it opens the uploaded file on Google Drive (' + pw.url() + ')'); await pw.close();
      await owner.click('.jrow[data-job="' + tid + '"]'); await owner.waitForSelector('#ewatch');
      ok(/Watch the work/.test(await owner.textContent('#ewatch')), 'the job sheet has "▶ Watch the work" too'); await owner.click('#cx');
      const lk = [...T.work_jobs.values()].find(x => x.link === 'https://drive.google.com/reel-v2' && !x.hand_upload);
      if (lk) { await owner.waitForSelector('.jwatch[data-watch="' + lk.id + '"]');
        const [pl] = await Promise.all([owner.waitForEvent('popup'), owner.click('.jwatch[data-watch="' + lk.id + '"]')]); await pl.waitForURL(/reel-v2/, { timeout: 5000 }).catch(() => {});
        ok(/reel-v2/.test(pl.url()), 'a job handed over as a link: "▶ Watch" opens that link'); await pl.close(); }
      const nj = crypto.randomUUID(); T.work_jobs.set(nj, { id: nj, wedding_key: wed.key, wedding_title: wed.title, kind: 'reel', title: 'Haldi Reel', assignee: hamza.id, status: 'editing', progress: 10, round: 1, event_ids: [] });
      await owner.reload(); await owner.waitForSelector('.jrow[data-job="' + nj + '"]');
      ok(!(await owner.$('.jwatch[data-watch="' + nj + '"]')), 'a job with nothing handed over has no Watch button'); T.work_jobs.delete(nj);
    }
    const sj = crypto.randomUUID(); T.work_jobs.set(sj, { id: sj, wedding_key: wed.key, wedding_title: wed.title, kind: 'reel', title: 'Wedding Reel', assignee: hamza.id, status: 'sent', progress: 100, round: 1, event_ids: [] });
    await owner.reload(); await owner.waitForSelector('.jrow[data-job="' + sj + '"]'); await owner.click('.jrow[data-job="' + sj + '"]'); await owner.waitForSelector('#go');
    ok(!(await owner.$('#up')), 'a job already with the family has no upload button');
    await owner.click('#cx'); T.work_jobs.delete(sj);
  }
  { // 044: once a function's day is over it cannot be changed; when all are over the page shows deliveries, payments, bills and "Need something?"
    const fd = T.client_feed.get(wed.key).data, keepDates = fd.functions.map(x => x.date);
    fd.functions.forEach((x, i) => { x.date = istDay(-5 + i * 0); });
    BILLDOCS[wed.key] = [{ number: 'MF/SL/26-27/157', kind: 'invoice', date: istDay(-40), total: 300000, paid: 270000, token: 'tok-157' }];
    await fam.reload(); await fam.waitForSelector('#over-note');
    const f0 = fd.functions[0].id;
    ok(await fam.isHidden('#bar') && await fam.isHidden('#more') && !(await fam.$('[data-card="contacts"]')), 'all functions over: no Save / Send, no "Add a function", nothing "for the team on the day"');
    await fam.click('[data-open="' + f0 + '"]');
    ok(!(await fam.$('[data-card="' + f0 + '"] input, [data-card="' + f0 + '"] textarea')) && /cannot be changed here/.test(await fam.textContent('[data-card="' + f0 + '"]')), 'a past function opens read-only: what they gave us, "call Muto\'s" for changes');
    const order = await fam.$$eval('#list > .sechead2', x => x.map(e => e.textContent));
    ok(order.indexOf('After the shoot') > -1 && order.indexOf('After the shoot') < order.indexOf('Your functions'), 'after the event: photos & films, payments and help come first, the functions below');
    { // 27 Dec 2026 (Ravi): the couple's names can still be added after the event, under "After the shoot"
      const keepC = JSON.stringify(T.client_itinerary.get(wed.key) ? (T.client_itinerary.get(wed.key).data || {}).couple || null : null);
      const ids = await fam.$$eval('#list > .fn, #list > .sechead2', x => x.map(e => e.dataset.card || e.textContent));
      ok(ids.includes('couple') && ids.indexOf('couple') > ids.indexOf('After the shoot') && ids.indexOf('couple') < ids.indexOf('Your functions'), 'all functions over: the couple card is still there, under "After the shoot"');
      await fam.click('[data-open="couple"]'); await fam.fill('[data-k="couple"][data-f="bride"]', 'Kavya Rao'); await fam.fill('[data-k="couple"][data-f="groom"]', 'Arjun Mehta');
      await fam.click('[data-card="couple"] [data-close]');
      await fam.waitForFunction(() => /Kavya & Arjun/.test(document.getElementById('top').textContent));
      await new Promise(r => setTimeout(r, 600));
      const itc = (T.client_itinerary.get(wed.key) || {}).data || {};
      ok(itc.couple && itc.couple.bride === 'Kavya Rao' && itc.couple.groom === 'Arjun Mehta', 'the names are saved after the event; the page is headed "Kavya & Arjun"');
      if (itc) { if (keepC === 'null') delete itc.couple; else itc.couple = JSON.parse(keepC); }
    }
    await fam.click('[data-open="pkg"]');
    ok(/MF\/SL\/26-27\/157/.test(await fam.textContent('#sec-bills')) && await fam.getAttribute('#sec-bills .bill-go', 'href') === '/bill.html?t=tok-157', 'their bill is listed with "Open ›" to see it');
    await fam.click('[data-open="help"]');
    ok(await fam.getAttribute('#call-m', 'href') === 'tel:+919876500000' && /wa\.me\/919876500000/.test(await fam.getAttribute('#wa-m', 'href')), '"Call Muto\'s" and "WhatsApp Muto\'s"');
    await fam.selectOption('#req-what', 'Extra album'); await fam.fill('#req-note', '2 more for the grandparents'); await fam.click('#req-send');
    await fam.waitForFunction(() => /Extra album/.test((document.querySelector('[data-card="help"]') || {}).textContent || ''));
    const rq = [...T.client_requests.values()][0];
    ok(rq && rq.what === 'Extra album' && rq.status === 'new' && /Sent/.test(await fam.textContent('[data-card="help"]')), 'the family asks for an extra album: "Sent"');
    await owner.goto(B + '/board.html'); await owner.waitForSelector('[data-need="requests"]', { timeout: 20000 });
    ok(/Service requests/.test(await owner.textContent('[data-need="requests"]')), 'admin Home → Needs you: "Service requests"');
    await owner.click('[data-need="requests"]'); await owner.waitForSelector('#rq-list .rq-row');
    await owner.fill('#rq-list .rq-reply', 'Ordered, ready in 2 weeks'); await owner.click('#rq-list [data-rqs="done"]');
    await owner.waitForFunction(() => /Marked done/.test((document.getElementById('sb-toast') || {}).textContent || ''));
    ok(rq.status === 'done' && rq.reply === 'Ordered, ready in 2 weeks', 'admin marks it done with an answer');
    T.client_feed.get(wed.key).data.functions.forEach(x => { x.date = istDay(-5); });   // the admin's board re-sent the real dates meanwhile
    await fam.reload(); await fam.waitForSelector('#over-note'); await fam.click('[data-open="help"]');
    ok(/Done/.test(await fam.textContent('[data-card="help"]')) && /Ordered, ready in 2 weeks/.test(await fam.textContent('[data-card="help"]')), 'the family sees "Done" and the answer');
    if (process.env.SHOTS) await fam.screenshot({ path: path.join(SHOTS, 'client-over.png'), fullPage: true });
    { // 087 (2 Jan 2027, Ravi): a client's change request on a service reaches that job's editor, also after the job was sent
      const cd = crypto.randomUUID(), cj = crypto.randomUUID();
      T.client_deliveries.set(cd, { id: cd, wedding_key: wed.key, title: 'Highlight film', status: 'delivered', sort: 11, link: 'https://example.com/highlight', note: null });
      T.work_jobs.set(cj, { id: cj, wedding_key: wed.key, wedding_title: wed.title, kind: 'highlight', title: 'Highlight film', assignee: PP('Hamza').id, status: 'sent', progress: 100, count_done: 0, round: 1, event_ids: [], delivery: cd });
      await fam.reload(); await fam.waitForSelector('#over-note'); await fam.click('[data-open="deliv"]');
      await fam.click('.dl-chg[data-chg="' + cd + '"]'); await fam.waitForSelector('#req-del');
      ok(await fam.$eval('#req-what', s => s.value) === 'Changes to photos / films' && await fam.$eval('#req-del', s => s.value) === cd, '"✎ Ask for changes" on a service opens the request form with that service picked');
      await fam.fill('#req-note', 'ok'); await fam.click('#req-send'); await fam.waitForTimeout(300);
      ok(![...T.client_requests.values()].some(r => r.delivery === cd), 'a change request needs a few words (refused, nothing sent)');
      await fam.fill('#req-note', 'Use the song we sent on WhatsApp. Cut the long speech.'); await fam.click('#req-send');
      await fam.waitForFunction(() => /Changes: Highlight film/.test((document.querySelector('[data-card="help"]') || {}).textContent || ''));
      const cr1 = [...T.client_requests.values()].find(r => r.delivery === cd);
      ok(cr1 && cr1.what === 'Changes: Highlight film' && cr1.job === cj, 'the request is saved as "Changes: Highlight film", tied to its job');
      await cr.goto(B + '/mywork.html'); await cr.waitForSelector('.job[data-j="' + cj + '"] .creqs');
      const card = await cr.textContent('.job[data-j="' + cj + '"]');
      ok(/The client asked for changes/.test(card) && /Use the song we sent on WhatsApp\. Cut the long speech\./.test(card) && /Highlight film/.test(card) && await cr.$eval('.job[data-j="' + cj + '"]', x => x.classList.contains('chg')),
        'Hamza sees it on the job in My work (the job was already sent): the client\'s words, the service, marked red');
      ok((await cr.$$eval('.job', x => x.map(y => y.dataset.j)))[0] === cj, 'a job with a client\'s request comes first');
      await owner.evaluate(() => window.MUTOS_CLIENTS.requests()); await owner.waitForSelector('#rq-list .rq-row[data-rq="' + cr1.id + '"]');
      ok(/Editor sees it: Highlight film · Hamza/.test(await owner.textContent('.rq-row[data-rq="' + cr1.id + '"]')), 'admin: the request says which editor sees it');
      await owner.click('.rq-row[data-rq="' + cr1.id + '"] [data-rqre]');
      await owner.waitForFunction(() => /Job reopened/.test((document.getElementById('sb-toast') || {}).textContent || ''));
      ok(T.work_jobs.get(cj).status === 'changes', '"Reopen job for changes" puts the job back to Changes asked');
      // an older request without a service: the admin sends it to the job's editor
      const oid = crypto.randomUUID(); T.client_requests.set(oid, { id: oid, wedding_key: wed.key, what: 'Something else', note: 'Trailer: colour warmer please', status: 'new', reply: null, by_email: FAM, at: new Date().toISOString() });
      await owner.evaluate(() => window.MUTOS_CLIENTS.requests()); await owner.waitForSelector('.rq-row[data-rq="' + oid + '"] [data-rqjob]');
      await owner.selectOption('.rq-row[data-rq="' + oid + '"] [data-rqjob]', cj);
      await owner.waitForFunction(() => /Sent to the editor/.test((document.getElementById('sb-toast') || {}).textContent || ''));
      ok(T.client_requests.get(oid).job === cj, 'an older request is sent to the editor by picking the job');
      await cr.reload(); await cr.waitForSelector('.job[data-j="' + cj + '"] .creqs');
      ok(/colour warmer please/.test(await cr.textContent('.job[data-j="' + cj + '"]')), 'Hamza now sees that one too');
      for (let i = 0; i < 3 && await owner.$('.sb-modal-overlay'); i++) { await owner.keyboard.press('Escape'); await owner.waitForTimeout(150); }
      T.client_requests.delete(oid); T.client_requests.delete(cr1.id); T.work_jobs.delete(cj); T.client_deliveries.delete(cd);
    }
    { // 088 (2 Jan 2027, Ravi): photos selected for editing: a Photo selection job (Imran) linked by hand to Edited Photos (Hamza)
      const sj2 = crypto.randomUUID(), ej = crypto.randomUUID();
      T.work_jobs.set(sj2, { id: sj2, wedding_key: wed.key, wedding_title: wed.title, kind: 'top', title: null, assignee: PP('Imran').id, status: 'todo', progress: 0, count_done: 0, round: 1, event_ids: [] });
      T.work_jobs.set(ej, { id: ej, wedding_key: wed.key, wedding_title: wed.title, kind: 'lr', title: 'Edited Photos', assignee: PP('Hamza').id, status: 'todo', progress: 0, count_done: 0, round: 1, event_ids: [] });
      await owner.goto(B + '/desk.html'); await owner.waitForSelector('.jrow[data-job="' + ej + '"]', { timeout: 20000 }); await owner.click('.jrow[data-job="' + ej + '"]');
      await owner.waitForSelector('#esel-pick');
      ok((await owner.$$eval('#esel-pick option', o => o.map(x => x.textContent))).some(t => /Photo selection · Imran/.test(t)), 'Edited Photos job sheet: "Photos to edit from" lists this client\'s Photo selection (Imran)');
      await owner.selectOption('#esel-pick', sj2);
      await owner.waitForFunction(() => /Linked/.test(document.getElementById('toast').textContent));
      ok(T.work_jobs.get(ej).sel_job === sj2, 'linked by hand');
      await cr.goto(B + '/mywork.html'); await cr.waitForSelector('.job[data-j="' + ej + '"] .psel');
      ok(/selected by Imran/.test(await cr.textContent('.job[data-j="' + ej + '"] .psel')) && /Waiting for the selection by Imran/.test(await cr.textContent('.job[data-j="' + ej + '"] .psel')), 'Hamza sees "Photos to edit · selected by Imran · Waiting"');
      const ip = await as(IMRAN);
      await ip.goto(B + '/mywork.html'); await ip.waitForSelector('.job[data-j="' + sj2 + '"] .psel [data-psel="mk"]');
      ok(await ip.isVisible('.job[data-j="' + sj2 + '"] [data-psel="up"]') && /Photo selection/.test(await ip.textContent('.job[data-j="' + sj2 + '"]')), 'Imran\'s Photo selection job: ⬆ Upload selected photos and 📍 Mark where they are');
      await ip.click('.job[data-j="' + sj2 + '"] [data-psel="mk"]'); await ip.waitForSelector('#ps-d');
      await ip.click('#ps-go'); ok(/Pick the drive/.test(await ip.textContent('#ps-err')), 'no drive picked: says so');
      const dname = await ip.$eval('#ps-d', s => s.options[1].textContent); await ip.selectOption('#ps-d', { index: 1 });
      await ip.fill('#ps-p', 'Kapoor/Selected'); await ip.fill('#ps-n', '412'); await ip.fill('#ps-note', 'RAW only'); await ip.click('#ps-go');
      await ip.waitForFunction(() => /The editor can see it/.test(document.getElementById('toast').textContent));
      ok(T.work_jobs.get(sj2).sel_place === dname + ' › Kapoor › Selected' && T.work_jobs.get(sj2).status === 'rendered', 'marked: ' + dname + ' › Kapoor › Selected; the selection job is done (Rendered)');
      await cr.reload(); await cr.waitForSelector('.job[data-j="' + ej + '"] .psel.ok');
      const box = await cr.textContent('.job[data-j="' + ej + '"] .psel');
      ok(box.includes(dname + ' › Kapoor › Selected') && /412 photos/.test(box) && /RAW only/.test(box), 'Hamza sees where the 412 selected photos are');
      Object.assign(T.work_jobs.get(sj2), { sel_folder: 'FOLDER-sel-1', sel_files: 412, sel_bytes: 20600000000 });
      await cr.reload(); await cr.waitForSelector('.job[data-j="' + ej + '"] [data-psel="dl"]');
      ok(/412 photos/.test(await cr.textContent('.job[data-j="' + ej + '"] .psel')) && /on Google Drive/.test(await cr.textContent('.job[data-j="' + ej + '"] .psel')) && !(await cr.$('.job[data-j="' + ej + '"] [data-psel="gd"]')), 'uploaded: "412 photos · 19.2 GB on Google Drive" with ⬇ Download all (no Drive link for the editor)');
      await cr.click('.job[data-j="' + ej + '"] [data-psel="dl"]'); await cr.waitForSelector('#mdl');
      ok(true, '⬇ Download all opens the download window'); await cr.evaluate(() => document.getElementById('mdl').remove());
      await ip.goto(B + '/uploads.html?j=' + sj2); await ip.waitForSelector('#nb .crumb');
      ok(/Selected for editing/.test(await ip.textContent('#nb .crumb')), 'the Uploads page takes the selection: Muto\'s deliveries › client › Selected for editing');
      // the editor selects himself
      await owner.click('#cx').catch(() => {}); await owner.click('.jrow[data-job="' + ej + '"]'); await owner.waitForSelector('#esel-pick');
      await owner.selectOption('#esel-pick', 'self'); await owner.waitForFunction(() => /selects the photos himself/.test(document.getElementById('toast').textContent));
      ok(T.work_jobs.get(ej).sel_self && !T.work_jobs.get(ej).sel_job, '"The editor selects himself"');
      await cr.reload(); await cr.waitForSelector('.job[data-j="' + ej + '"] .psel [data-psel="mk"]');
      ok(/you select them/.test(await cr.textContent('.job[data-j="' + ej + '"] .psel')), 'Hamza gets Upload / Mark on his own job');
      await ip.close(); T.work_jobs.delete(sj2); T.work_jobs.delete(ej);
      await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
    }
    T.client_feed.get(wed.key).data.functions.forEach((x, i) => { x.date = keepDates[i]; }); delete BILLDOCS[wed.key];
    await fam.reload(); await fam.waitForSelector('[data-open="contacts"]');
  }
  // the family adds people to call and important people with a photo; the crew on that shoot see them
  await fam.click('[data-open="contacts"]'); await fam.click('#add-c'); await fam.fill('#sec-contacts [data-f="name"]', 'Rohit'); await fam.fill('#sec-contacts [data-f="rel"]', 'Bride\'s brother'); await fam.fill('#sec-contacts [data-f="phone"]', '9876500011');
  await fam.click('[data-open="vip"]'); await fam.click('#add-v'); await fam.fill('#sec-vip [data-f="name"]', 'Dadi'); await fam.fill('#sec-vip [data-f="rel"]', 'Grandmother');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFTGMSgwhCQBTkj/Bmb6ilQAAAABJRU5ErkJggg==', 'base64');
  await fam.setInputFiles('#sec-vip input[type=file]', { name: 'dadi.png', mimeType: 'image/png', buffer: png }); await fam.waitForSelector('#sec-vip .ph[style*="data:image/jpeg"]');
  await fam.click('[data-open="couple"]'); await fam.fill('[data-k="couple"][data-f="bride"]', 'Akriti Sharma'); await fam.fill('[data-k="couple"][data-f="groom"]', 'Rohan Verma');
  await fam.click('#save'); await fam.waitForFunction(() => /Saved/.test(document.getElementById('saved').textContent));
  const it2 = T.client_itinerary.get(wed.key).data;
  ok(it2.couple && it2.couple.bride === 'Akriti Sharma' && it2.couple.groom === 'Rohan Verma' && (await fam.textContent('#top')).includes('Akriti & Rohan'), 'the family fills the couple\'s names; their page is headed "Akriti & Rohan"');
  ok(it2.contacts.length === 1 && it2.contacts[0].name === 'Rohit' && it2.vip.length === 1 && /^data:image\/jpeg;base64,/.test(it2.vip[0].photo) && it2.vip[0].photo.length < 60000, 'family saves a person to call and Dadi with a small photo');
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); await owner.click('[data-desk="clients"]'); await owner.click('#mh-desk [data-tile="clients"]'); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  await openCl(owner, wed.key); await owner.click('.cp-page [data-see="' + wed.key + '"]'); await owner.waitForSelector('.sb-modal img');
  ok((await owner.textContent('.sb-modal')).includes('Rohit') && (await owner.textContent('.sb-modal')).includes('Dadi'), 'See answers shows the people to call and the important people with photos');
  ok(/Bride: Akriti Sharma · Groom: Rohan Verma/.test(await owner.textContent('.sb-modal .cl-couple')), 'See answers shows the couple');
  await owner.click('.sb-modal .ca-ph'); await owner.waitForFunction(() => [...document.querySelectorAll('body > div')].some(d => d.style.zIndex === '99999' && d.textContent.includes('Dadi')));
  ok(true, 'the owner can tap a family photo to see it big'); await owner.click('#photo-view [data-x="close"]');
  // All details (5 Dec 2026, Ravi): one page with the couple, every function, the family's answers and the money; works for past clients too
  await owner.click('#ca-back'); await owner.waitForSelector('.sb-modal [data-full="' + wed.key + '"]'); await owner.click('.sb-modal [data-full="' + wed.key + '"]'); await owner.waitForSelector('#fd-body');
  { const t = await owner.textContent('#fd-body');
    ok(/Akriti Sharma/.test(await owner.textContent('#fd-couple')) && /Rohan Verma/.test(await owner.textContent('#fd-couple')) && (await owner.$$('#fd-body .fd-fn')).length >= wed.events.length && /Rohit/.test(t) && /Dadi/.test(t) && /Money/.test(t) && !(await owner.$('#fd-body .cl-couple')),
      'All details: the couple on top, every function with the board details and the family\'s answers, people to call, important people, money');
    ok((await owner.textContent('#fd-visits')).includes(FAM), 'All details: "Page visits" lists who opened the page and when'); }
  await owner.click('#fd-back'); await owner.waitForSelector('.cp-page #cp-tiles'); await owner.click('#cp-close');
  const evId = T.client_feed.get(wed.key).data.functions[0].id;
  T.crew_feed.set('hamza', { person_key: 'hamza', name: 'Hamza', data: { name: 'Hamza', shoots: [{ id: evId, date: istDay(1), day: 'Tomorrow', slot: 'Evening', shoot: 'Akriti Haldi', wedding: '', venue: 'Taj', role: 'Photo', gear: [], shared: [], team: [], notes: 'Bring the drone\nFrom client: starts 7:30 pm · Couple entry 8 pm' }] } });
  T.members.set(CREWE, { email: CREWE, role: 'crew', person_key: 'hamza', display_name: 'Hamza' }); // the owner's board removed this test login (Hamza has no Login Gmail on the test board)
  await cr.goto(B + '/crew.html'); await cr.click('.bnav .tab[data-tab="shoots"]'); await cr.waitForSelector('.shoot [data-act="vip"]'); await cr.click('.shoot [data-act="vip"]'); await cr.waitForSelector('.vipbox img');
  ok((await cr.textContent('.vipbox')).includes('Dadi') && (await cr.textContent('.vipbox')).includes('Rohit'), 'the crew on that shoot see Dadi\'s photo and who to call');
  ok(/Couple: Akriti Sharma \(bride\) · Rohan Verma \(groom\)/.test(await cr.textContent('.vipbox .couple')), 'the crew see the couple\'s names');
  ok((await cr.textContent('.studio-note')).includes('Bring the drone') && !(await cr.textContent('.studio-note')).includes('From client') && (await cr.$$eval('.fam-note li', l => l.map(x => x.textContent))).join('|') === 'starts 7:30 pm|Couple entry 8 pm', 'the studio note and the family\'s points are shown apart (family points as a list)');
  await cr.click('.vipbox .vip-ph'); await cr.waitForSelector('#photo-view img');
  ok((await cr.textContent('#photo-view')).includes('Dadi') && (await cr.textContent('#photo-view')).includes('Grandmother'), 'tapping a family photo opens it big, with the name and relation');
  await cr.click('#photo-view [data-x="close"]'); ok(!(await cr.$('#photo-view')), 'the photo closes with ✕');
  ok(rpc('crew_vip', { p_event: 'not-my-shoot' }, CREWE).data.error, 'but not for shoots they are not on');
  // ── photos on the studio's Google Drive (026 + worker/photos.js): reference photos and important people in full quality ──
  ok(!(await fam.$('[data-open="refs"]')), 'before Google Drive is connected there is no "Reference photos" card');
  driveOn = true;
  await fam.goto(B + '/client.html'); await fam.waitForSelector('[data-open="refs"]');
  await fam.click('[data-open="refs"]'); await fam.setInputFiles('#add-r', [{ name: 'stage.png', mimeType: 'image/png', buffer: png }, { name: 'dress.png', mimeType: 'image/png', buffer: png }]);
  await fam.waitForFunction(() => document.querySelectorAll('#sec-refs [data-rfi]').length === 2);
  ok([...uploads.values()].filter(x => x.kind === 'client' && x.purpose === 'ref' && x.ref === link.token && x.mime === 'image/jpeg').length === 2, 'the family adds two reference photos: they go to Drive (not into the form)');
  await fam.fill('[data-k="r0"][data-f="note"]', 'Stage like this'); await fam.selectOption('[data-k="r0"][data-f="fn"]', evId);
  await fam.click('[data-open="vip"]'); await fam.click('#add-v'); await fam.fill('#sec-vip .vip:last-of-type [data-f="name"]', 'Nana');
  await fam.setInputFiles('#sec-vip .vip:last-of-type input[type=file]', { name: 'nana.png', mimeType: 'image/png', buffer: png }); await fam.waitForSelector('#sec-vip .ph[data-pid]');
  await fam.click('#save'); await fam.waitForFunction(() => /Saved/.test(document.getElementById('saved').textContent));
  const it3 = T.client_itinerary.get(wed.key).data, nana = it3.vip.find(v => v.name === 'Nana');
  ok(it3.refs.length === 2 && it3.refs[0].note === 'Stage like this' && it3.refs[0].fn === evId && it3.refs.every(r => uploads.has(r.pid)), 'the form keeps only which photo is which (a note and the function for each)');
  ok(nana && nana.pid && !nana.photo && uploads.get(nana.pid).purpose === 'vip' && JSON.stringify(it3).length < 4000, 'Nana\'s photo is on Drive too: the form stays tiny (' + JSON.stringify(it3).length + ' characters)');
  await fam.screenshot({ path: path.join(SHOTS, 'client-refs.png'), fullPage: false });
  await cr.goto(B + '/crew.html'); await cr.click('.bnav .tab[data-tab="shoots"]'); await cr.waitForSelector('.shoot [data-act="vip"]'); await cr.click('.shoot [data-act="vip"]'); await cr.waitForSelector('.vipbox .ref-ph img.pid-ok');
  ok((await cr.$$('.vipbox .ref-ph')).length === 2 && /Ideas from the client \(2\)/.test(await cr.textContent('.vipbox')) && /Stage like this/.test(await cr.textContent('.vipbox')), 'the crew on that function see the reference photos with the family\'s line');
  await cr.click('.vipbox .ref-ph'); await cr.waitForSelector('#photo-view #pv-img[src^="blob:"]');
  ok(/Stage like this/.test(await cr.textContent('#photo-view')), 'tap → the full photo from Drive'); await cr.click('#photo-view [data-x="close"]');
  await cr.waitForSelector('.vipbox .vip-ph img[data-pid].pid-ok'); ok(true, 'Nana\'s photo shows for the crew (from Drive) next to Dadi\'s older one');
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 }); await owner.evaluate(() => window.MUTOS_CLIENTS.open()); await owner.waitForSelector('.sb-modal .cl-open[data-cl="' + wed.key + '"]');
  await openCl(owner, wed.key); await owner.click('.cp-page [data-see="' + wed.key + '"]'); await owner.waitForSelector('.sb-modal .cl-refs img.pid-ok');
  ok(/Reference photos from the client \(2\)/.test(await owner.textContent('.sb-modal .cl-refs')) && /Stage like this/.test(await owner.textContent('.sb-modal .cl-refs')), 'Clients → See answers shows the reference photos');
  driveOn = false;
  // kind of client (17 Nov 2026): a birthday client's page says "Your birthday" and has no couple card
  { const fd = T.client_feed.get(wed.key).data, before = JSON.stringify(fd.functions);
    fd.functions.forEach(f => { f.occasion = 'birthday'; });
    await fam.goto(B + '/client.html'); await fam.waitForSelector('.fn');
    ok(/Your event/.test(await fam.textContent('#top')) && !/Your birthday|Your wedding/.test(await fam.textContent('#top')) && !(await fam.$('[data-card="couple"]')), 'a birthday client: "Your event" (the same words for every client), no couple card');
    fd.functions = JSON.parse(before); }

  // a backdated client (a year ago) added while the desk is open is offered in Add jobs, and found by typing (17 Nov 2026)
  await owner.goto(B + '/desk.html'); await owner.waitForSelector('#add');
  { const id = 'old-' + crypto.randomUUID().slice(0, 8), d = new Date(Date.now() - 365 * 864e5).toISOString().slice(0, 10);
    T.docs.set('events/' + id, { collection: 'events', id, data: { id, name: 'Oldclient Wedding', wedding: 'Oldclient', date: d, slot: 'Evening', status: 'confirmed', assignments: [], equipmentIds: [], assistantIds: [] } }); }
  await owner.click('#add'); await owner.waitForSelector('#awq');
  await owner.fill('#awq', 'oldcl'); await owner.waitForSelector('#as h4');
  ok(await owner.$eval('#aw', el => el.value) === 'w:oldclient' && /Oldclient/.test(await owner.textContent('#as')), 'Add jobs: a client from a year ago (added after the page opened) is found by typing its name');
  await owner.click('#cx');
  // Add jobs lists the client's After shoot rows (24 Dec 2026); an other job typed there is added to After shoot and linked
  await owner.goto(B + '/desk.html'); await owner.waitForSelector('#add'); await owner.click('#add'); await owner.selectOption('#aw', wed.key); await owner.waitForSelector('#as .asrow');
  { const titles = await owner.$$eval('#as .asrow b', x => x.map(b => b.textContent)), mine = [...T.client_deliveries.values()].filter(d => d.wedding_key === wed.key);
    ok(titles.length === mine.length && mine.every(d => titles.includes(d.title)), 'Add jobs shows only this client\'s After shoot rows (' + titles.join(', ') + ')');
    const pen = mine.find(d => d.title === 'Pendrive');
    await owner.check('#as input[value="' + pen.id + '"]'); await owner.fill('#aot', 'Photo selection');
    ok(await owner.inputValue('#aok') === 'top' && !(await owner.isChecked('#aos')), 'typing "Photo selection": kind Photo selection, "Show to client" off by itself');
    await owner.selectOption('#ap', { index: 1 });
    const before = T.work_jobs.size; await owner.click('#go'); await owner.waitForFunction(() => /2 jobs added/.test(document.getElementById('toast').textContent));
    const sel = [...T.client_deliveries.values()].find(d => d.wedding_key === wed.key && d.title === 'Photo selection'), nj = [...T.work_jobs.values()].slice(before);
    ok(T.work_jobs.size - before === 2 && nj.some(j => j.delivery === pen.id && j.title === 'Pendrive') && sel && sel.hidden === true && nj.some(j => j.delivery === sel.id && j.title === 'Photo selection'),
      'ticked row → a job linked to it; "Photo selection" (Show to client off) is added to After shoot, team only, and linked');
    await owner.click('#add'); await owner.selectOption('#aw', wed.key); await owner.waitForSelector('#as .asrow');
    ok(await owner.$eval('#as input[value="' + pen.id + '"]', i => i.disabled), 'a row that already has a job is greyed out');
    await owner.click('#cx');
    // Editors: a table; a row opens the editor's jobs; "＋ Assign" lists the past clients' open deliveries in priority order
    const pastW = await owner.evaluate(async () => { const c = await mutosApp.client(), W = window.MutosWork, t = W.todayIST();
      return W.weddingsFrom(await W.loadDocs(c, 'events')).filter(w => w.last < t).sort((a, b) => b.last.localeCompare(a.last)).slice(0, 3).map(w => ({ key: w.key, title: w.title })); });
    ok(pastW.length === 3, 'three past clients in the data');
    const dA = crypto.randomUUID(), dB = crypto.randomUUID(), dC = crypto.randomUUID();
    T.client_deliveries.set(dA, { id: dA, wedding_key: pastW[0].key, title: 'Reel 1', status: 'waiting', sort: 0, due_on: istDay(-2) });
    T.client_deliveries.set(dB, { id: dB, wedding_key: pastW[1].key, title: 'Trailer', status: 'waiting', sort: 0 });
    T.client_deliveries.set(dC, { id: dC, wedding_key: pastW[2].key, title: 'Edited Photos', status: 'ready', sort: 0 });
    await owner.click('.bnav .tab[data-tab="editors"]'); await owner.waitForSelector('#tab-editors table.edt tr.edr');
    { const heads = await owner.$$eval('#tab-editors th', x => x.map(t => t.textContent.trim()).filter(Boolean)), tips = await owner.$$eval('#tab-editors th[title]', x => x.length);
      ok(heads.join('|').startsWith('Editor ▼|In hand|Overdue|Given|Completed|Not completed|Hours') || heads.join('|').startsWith('Editor|In hand ▼|Overdue|Given|Completed|Not completed|Hours'), 'Editors table columns: ' + heads.join(' | '));
      ok(tips === 6, 'every number column says what it counts (tooltip)'); }
    const ed = PP('Hamza') || [...T.people.values()].find(p => p.active);
    await owner.click('#tab-editors tr.edr[data-ed="' + ed.id + '"]'); await owner.waitForSelector('#tab-editors tr.edx .eddet');
    ok(/In hand · \d+/.test(await owner.textContent('#tab-editors tr.edx')) && /Completed this month/.test(await owner.textContent('#tab-editors tr.edx')), 'tapping a row opens his jobs: in hand, completed this month, not completed');
    // in hand leaves out rendered and sent to client (26 Dec 2026, Ravi)
    { const ids = ['rendered', 'sent', 'editing'].map(st => { const id = crypto.randomUUID(); T.work_jobs.set(id, { id, wedding_key: pastW[0].key, wedding_title: pastW[0].title, kind: 'reel', title: 'Hand test ' + st, assignee: ed.id, status: st, progress: 50, count_done: 0, round: 1, event_ids: [] }); return id; });
      const want = [...T.work_jobs.values()].filter(j => j.assignee === ed.id && ['todo', 'editing', 'changes', 'paused'].includes(j.status)).length;
      await owner.goto(B + '/desk.html?tab=editors'); await owner.waitForSelector('#tab-editors tr.edr[data-ed="' + ed.id + '"]');
      await owner.click('#tab-editors tr.edr[data-ed="' + ed.id + '"]'); await owner.waitForSelector('#tab-editors tr.edx .eddet');
      const cell = await owner.$eval('#tab-editors tr.edr[data-ed="' + ed.id + '"] td:nth-child(2)', t => t.textContent.trim()), det = await owner.textContent('#tab-editors tr.edx');
      ok(cell === String(want) && det.includes('In hand · ' + want) && det.includes('Hand test editing') && !/Hand test (rendered|sent)/.test(det.split('Completed this month')[0]), 'In hand counts to do / editing / changes / paused only: rendered and sent to client are left out (' + cell + ')');
      ids.forEach(id => T.work_jobs.delete(id)); }
    await owner.click('#tab-editors th button[data-es="name"]'); await owner.waitForSelector('#tab-editors th button[data-es="name"].on');
    ok(true, 'columns sort when their heading is tapped');
    // priority: the team moves the 2nd client to the top
    await owner.click('.bnav .tab[data-tab="deliveries"]'); await owner.waitForSelector('#tab-deliveries .statgrid');
    await owner.click('#tab-deliveries [data-dv="all"]'); await owner.waitForSelector('#tab-deliveries [data-dv="all"].on');
    const order = () => owner.$$eval('#tab-deliveries .drow[data-w]', x => x.map(r => r.dataset.w));
    const o1 = await order(), i1 = o1.indexOf(pastW[1].key);
    ok(i1 > 0 && !!(await owner.$('#tab-deliveries .drow [data-grip]')), 'each client row has a drag handle (⋮⋮) and its place number');
    for (let k = 0; k < i1 - 1; k++) { await owner.focus('#tab-deliveries .drow[data-w="' + pastW[1].key + '"] [data-grip]'); await owner.keyboard.press('ArrowUp'); }   // keys bring it next to the top row
    if (i1 > 1) await owner.waitForFunction(k => { const r = document.querySelectorAll('#tab-deliveries .drow[data-w]')[1]; return r && r.dataset.w === k && /Priority saved/.test(document.getElementById('toast').textContent); }, pastW[1].key);
    { const first = await owner.$eval('#tab-deliveries .drow[data-w]', r => r.dataset.w);
      await owner.$eval('#tab-deliveries .drow[data-w]', r => r.scrollIntoView({ block: 'center' }));
      const g = await owner.$('#tab-deliveries .drow[data-w="' + pastW[1].key + '"] [data-grip]'), top = await owner.$('#tab-deliveries .drow[data-w="' + first + '"] [data-grip]');
      await owner.evaluate(() => { document.getElementById('toast').textContent = ''; });
      const gb = await g.boundingBox(), tb = await top.boundingBox();
      await owner.mouse.move(gb.x + gb.width / 2, gb.y + gb.height / 2); await owner.mouse.down();
      await owner.mouse.move(tb.x + tb.width / 2, tb.y - 5, { steps: 8 }); await owner.mouse.up(); }
    await owner.waitForFunction(() => /Priority saved/.test(document.getElementById('toast').textContent));
    await owner.waitForFunction(k => { const r = document.querySelector('#tab-deliveries .drow[data-w]'); return r && r.dataset.w === k; }, pastW[1].key);
    ok(T.client_priority.get(pastW[1].key).rank === 1 && /^1/.test(await owner.textContent('#tab-deliveries .drow[data-w="' + pastW[1].key + '"] .drank.on')), 'dragged to the top: saved for the team as priority 1');
    { const g = await owner.$('#tab-deliveries .drow[data-w="' + pastW[1].key + '"] [data-grip]'); await g.focus(); await owner.keyboard.press('ArrowDown'); }
    for (let k = 0; k < 40 && T.client_priority.get(pastW[1].key).rank !== 2; k++) await owner.waitForTimeout(100);   // saved 0.7 s after the last key
    ok(T.client_priority.get(pastW[1].key).rank === 2, 'the arrow keys move a client one place too');
    // assign from the Editors table: the open deliveries in priority order, one tap gives a task
    await owner.click('.bnav .tab[data-tab="editors"]'); await owner.waitForSelector('#tab-editors [data-asg="' + ed.id + '"]');
    await owner.click('#tab-editors [data-asg="' + ed.id + '"]'); await owner.waitForSelector('.asgc');
    { const cl = await owner.$$eval('.asgc', x => x.map(c => c.dataset.w));
      ok(cl.includes(pastW[0].key) && cl.includes(pastW[1].key) && !cl.includes(pastW[2].key) && cl.indexOf(pastW[0].key) < cl.indexOf(pastW[1].key) && !(await owner.$('.asg[data-d="' + dC + '"]')),
        'Assign lists open deliveries of past clients in the team\'s priority order (ready ones left out)');
      ok(/late/.test(await owner.getAttribute('.asg[data-d="' + dA + '"]', 'class')), 'a delivery past its team due date shows red'); }
    await owner.fill('#asg-due', istDay(5)); await owner.click('.asg[data-d="' + dB + '"]'); await owner.waitForSelector('.asg[data-d="' + dB + '"].given');
    { const j = [...T.work_jobs.values()].find(x => x.delivery === dB);
      ok(j && j.assignee === ed.id && j.title === 'Trailer' && j.kind === 'trailer' && j.due === istDay(5) && j.wedding_key === pastW[1].key, 'one tap: the Trailer becomes his job, linked to the delivery, with the due date'); }
    await owner.click('#asg-x'); await owner.waitForSelector('.asgc', { state: 'detached' });
    // assign from the Deliveries tab (26 Dec 2026): tap a task → pick an editor; or the client's "Assign" → tick tasks → one editor
    const dD = crypto.randomUUID(), dE = crypto.randomUUID();
    T.client_deliveries.set(dD, { id: dD, wedding_key: pastW[0].key, title: 'Reel 2', status: 'waiting', sort: 1 });
    T.client_deliveries.set(dE, { id: dE, wedding_key: pastW[0].key, title: 'Full Video (Haldi)', status: 'waiting', sort: 2 });
    await owner.click('.bnav .tab[data-tab="deliveries"]'); await owner.waitForSelector('#tab-deliveries [data-dv="all"]');
    await owner.click('#tab-deliveries [data-dv="all"]'); await owner.waitForSelector('#tab-deliveries .dchip[data-d="' + dA + '"]');
    ok(/\S/.test(await owner.textContent('#tab-deliveries .dchip[data-d="' + dB + '"] .dwho')), 'a task with a job shows who has it');
    await owner.click('#tab-deliveries .dchip[data-d="' + dA + '"]'); await owner.waitForSelector('.dpe[data-pe="' + ed.id + '"]');
    ok(await owner.$eval('#dago', b => b.disabled), 'Assign stays off until an editor is picked');
    await owner.click('.dpe[data-pe="' + ed.id + '"]'); await owner.fill('#dad', istDay(4)); await owner.click('#dago');
    await owner.waitForFunction(id => !document.querySelector('#dago') && document.querySelector('#tab-deliveries .dchip[data-d="' + id + '"] .dwho'), dA);
    { const j = [...T.work_jobs.values()].find(x => x.delivery === dA);
      ok(j && j.assignee === ed.id && j.title === 'Reel 1' && j.due === istDay(4) && j.wedding_key === pastW[0].key, 'Deliveries → a task → editor → Assign: the job is made, linked, with the editor due');
      await owner.waitForFunction(() => true); ok(jobPings > 0, 'after assigning, the desk asks the server to send the editor\'s notice (' + jobPings + ')'); }
    await owner.click('#tab-deliveries .dchip[data-d="' + dA + '"]'); await owner.waitForSelector('#djob');
    ok(!(await owner.$('#dago')), 'a task that already has a job offers Open job, not Assign'); await owner.click('#dx');
    await owner.click('#tab-deliveries [data-asgw="' + pastW[0].key + '"]'); await owner.waitForSelector('#dk-go');
    { const listed = await owner.$$eval('.dtick input', x => x.map(i => i.value));
      ok(listed.includes(dD) && listed.includes(dE) && !listed.includes(dA), 'the client\'s Assign lists only tasks with no job'); }
    await owner.click('#dk-go'); await owner.waitForFunction(() => /Tick at least one/.test(document.getElementById('dk-err').textContent));
    await owner.click('#dk-all'); await owner.click('#dk-go'); await owner.waitForFunction(() => /Pick an editor/.test(document.getElementById('dk-err').textContent));
    ok(true, 'missing task or editor is named, nothing saved');
    await owner.click('.dpe[data-pe="' + ed.id + '"]'); await owner.click('#dk-go'); await owner.waitForSelector('#dk-go', { state: 'detached' });
    { const js = [...T.work_jobs.values()].filter(x => x.delivery === dD || x.delivery === dE);
      ok(js.length === 2 && js.every(j => j.assignee === ed.id) && js.some(j => j.title === 'Full Video (Haldi)'), 'ticked tasks → one job each for the picked editor'); }
    if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'desk-deliveries-assign.png'), fullPage: true });
    [dA, dB, dC, dD, dE].forEach(id => T.client_deliveries.delete(id)); [...T.work_jobs.values()].filter(x => [dA, dB, dD, dE].includes(x.delivery)).forEach(x => { x.delivery = null; });
  }

  // ── 11b. salary history from before the app ──
  [['2026-09', 15000, 20, 13500, 'Paid'], ['2026-10', 30000, 24, 29516, 'Paid']].forEach(([m, sal, pres, net, st]) => T.salary_history.set(PP('Imran').id + '|' + m, { person: PP('Imran').id, month: m, data: { profile: 'Photo/Album Designer', salary: sal, presents: pres, net, status: st, payment_note: 'UPI' } }));
  T.salary_history.set(PP('Hamza').id + '|2026-10', { person: PP('Hamza').id, month: '2026-10', data: { salary: 9000, presents: 12, half_days: 10, net: 6187 } });
  await owner.goto(B + '/attendance.html?tab=hist'); await owner.waitForSelector('#h-month');
  const ht = await owner.textContent('#tab-hist');
  ok(/Oct(ober)? 2026/.test(ht) && ht.includes('Imran') && ht.includes('29,516') && ht.includes('Hamza') && /2 people/.test(ht), 'Attendance → History shows the imported month with net pay per person');
  await owner.selectOption('#h-month', '2026-09'); await owner.waitForFunction(() => /13,500/.test(document.getElementById('tab-hist').textContent));
  ok(true, '… and earlier months');
  const imp = await as(IMRAN); await imp.goto(B + '/work.html'); await imp.waitForSelector('.bnav .tab[data-tab="pay"]'); await imp.click('.bnav .tab[data-tab="pay"]'); await imp.waitForSelector('#hist .evrow');
  const ih = await imp.textContent('#hist');
  ok(ih.includes('Before the app') && ih.includes('29,516') && !ih.includes('6,187'), 'Imran sees his own months before the app on his Pay tab (not Hamza\'s)');

  // ── 12. shooter profile and bill (board → Crew → profile) ──
  await owner.goto(B + '/board.html'); await owner.waitForSelector('#mh-desks .desk', { timeout: 20000 });
  const who = await owner.evaluate(() => { const a = window.__boardApi, st = a.state(), today = a.todayStr(), n = new Map();
    st.events.filter(e => e.status !== 'cancelled' && e.date >= today).forEach(e => e.assignments.forEach(x => { const p = st.shooters.find(s => s.id === x.memberId); if (p && !/team/i.test(p.role || '')) n.set(p.name, (n.get(p.name) || 0) + 1); }));
    return [...n.entries()].sort((x, y) => y[1] - x[1])[0]; });
  await owner.evaluate(n => { const st = window.__boardApi.state(); st.shooters.filter(s => s.name === n).forEach(s => { s.rateShort = 3000; s.rateFull = 6000; }); }, who[0]);
  await owner.click('[data-desk="shoots"]'); await owner.click('#mh-desk [data-tile="sb-manage-shooters"]'); await owner.waitForSelector('#sb-manage-list .sb-manage-row');
  const rowId = await owner.$$eval('#sb-manage-list .sb-manage-row[data-id]', (rs, n) => (rs.find(r => (r.querySelector('.sb-manage-name') || {}).textContent.trim().startsWith(n)) || {}).dataset.id, who[0]);
  await owner.click('#sb-manage-list .sb-manage-row[data-id="' + rowId + '"] .act-prof'); await owner.waitForSelector('#pf-bill');
  const prof = await owner.textContent('.sb-modal');
  ok(prof.includes(who[0]) && prof.includes('Coming up') && /upcoming/.test(prof) && /not billed yet/.test(prof), 'Crew → profile: one screen with roles, upcoming shoots, days off, not billed yet (' + who[0] + ')');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'profile.png') });
  await owner.click('#pf-bill'); await owner.waitForSelector('#pb-copy');
  if (process.env.SHOTS) await owner.screenshot({ path: path.join(SHOTS, 'bill.png') });
  const billRows = await owner.$$eval('.sb-modal .sb-table tbody tr', r => r.length);
  ok(billRows >= 2 && /₹/.test(await owner.textContent('.sb-modal .sb-table')), 'Bill lists what is not billed yet with date, type and rate, and the total');
  await owner.click('#pb-back'); await owner.waitForSelector('#pf-sched'); await owner.click('#pf-back'); await owner.waitForSelector('#sb-manage-list');
  ok(true, 'Back returns to the crew list');

  const errs = pages.flatMap(p => p.errs || []);
  ok(!errs.length, 'no page errors ' + errs.slice(0, 3).join(' | '));
  await browser.close(); server.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
