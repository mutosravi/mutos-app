// Nightly backup of the whole team app into Cloudflare KV (a second company's storage, separate from Supabase).
// The file has the same shape as the board's "Save backup", so "Load backup" can restore it directly.
// Kept: the last 30 nightly copies, one per month for good, and the last 20 made by hand.
const KEEP_NIGHTLY = 30, KEEP_MANUAL = 20, PHOTO_SPLIT = 20e6;
const pad = n => String(n).padStart(2, '0');
export function istNow(ms = Date.now()) { const d = new Date(ms + 5.5 * 3600e3); return { date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()), time: pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + pad(d.getUTCSeconds()) }; }

function headersFor(env) { const k = env.SUPABASE_SECRET_KEY; return Object.assign({ apikey: k }, String(k).startsWith('eyJ') ? { Authorization: 'Bearer ' + k } : {}); }
export async function allRows(env, fetchFn, table, select, order) {
  const base = String(env.SUPABASE_URL).replace(/\/+$/, '') + '/rest/v1/' + table + '?select=' + select + '&order=' + order;
  const out = [];
  for (let off = 0; ; off += 1000) {
    const r = await fetchFn(base + '&limit=1000&offset=' + off, { headers: headersFor(env) });
    if (!r.ok) throw new Error(table + ': database ' + r.status + ' ' + (await r.text()).slice(0, 200));
    const rows = await r.json(); out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// every studio table (12 Nov 2026, Ravi: "download all data on everyday basis"), with a column that gives a stable order for paging.
// Left out on purpose: att_secret (the office code seed), push_subs (phones re-sign up), shoot_notices (sent already),
// crew_feed / gear_feed (rebuilt from the board).
export const STUDIO_TABLES = [
  ['people', 'id'], ['people_private', 'person'],
  ['employees', 'email'], ['att_settings', 'id'], ['att_punch', 'id'], ['att_requests', 'id'], ['att_log', 'id'], ['holidays', 'id'],
  ['payroll_runs', 'month'], ['payslips', 'month,email'], ['salary_history', 'person,month'], ['salary_payments', 'id'], ['bill_requests', 'id'], ['pay_bills', 'id'],
  ['work_jobs', 'id'], ['work_reports', 'id'],
  ['drives', 'id'], ['drive_items', 'id'], ['drive_moves', 'id'], ['drive_log', 'id'],
  ['cards', 'id'], ['card_moves', 'id'], ['card_uses', 'id'], ['card_copies', 'id'], ['card_log', 'id'], ['client_log', 'id'],
  ['client_links', 'token'], ['client_feed', 'wedding_key'], ['client_itinerary', 'wedding_key'], ['client_apply_log', 'id'],
  ['packages', 'id'], ['bookings', 'wedding_key'], ['booking_payments', 'id'],
  ['uploads', 'id'],   // which Google Drive file each photo is (026); the photos themselves are in the studio's Drive
  ['client_deliveries', 'id'], ['client_pay_claims', 'id'],   // after the shoot (035)
  ['client_requests', 'id'], ['client_visits', 'id'], ['client_priority', 'wedding_key'], ['att_marks', 'id'],   // service requests from families (044)
  ['phone_changes', 'id'],  // numbers the team changed themselves (039)
  ['team_photos', 'id'],   // profile photos and who approved them (040)
  // Sales desk (041): settings, number series, price list, parties, quotations / bills / GST invoices / purchases, accounts, money, log
  ['sales_settings', 'id'], ['sales_series', 'kind'], ['sale_items', 'id'], ['parties', 'id'], ['sales_docs', 'id'],
  ['bank_accounts', 'id'], ['money_txns', 'id'], ['sales_log', 'id'], ['leads', 'id'], ['lead_log', 'id']
];

export async function makeBackup(env, fetchFn = fetch) {
  const docs = await allRows(env, fetchFn, 'docs', 'collection,id,data', 'collection,id');
  const of = c => docs.filter(d => d.collection === c).map(d => Object.assign({}, d.data, { id: d.id }));
  // shooters' rates live in docs 'rates' since 070 (admin + co-admin only); the backup puts them back on each person, as the board keeps them
  const rates = new Map(docs.filter(d => d.collection === 'rates').map(d => [d.id, d.data || {}]));
  const withRates = list => list.map(p => rates.has(p.id) ? Object.assign({}, p, rates.get(p.id)) : p);
  const history = docs.filter(d => d.collection === 'history').map(d => Object.assign({}, d.data, { id: d.id })).sort((a, b) => String(b.t).localeCompare(String(a.t))).slice(0, 500);
  const extra = async t => { try { return await allRows(env, fetchFn, t, '*', t === 'crew_status' ? 'person_key,event_id' : t === 'members' ? 'email' : t === 'gear_log' ? 'at' : 'id'); } catch (e) { return []; } };
  const [members, crewAway, crewStatus, gearLog] = await Promise.all([extra('members'), extra('crew_away'), extra('crew_status'), extra('gear_log')]);
  // the studio's own tables; a table that cannot be read is listed in studio_errors (never silently empty)
  const studio = {}, studioErrors = {};
  await Promise.all(STUDIO_TABLES.map(async ([t, order]) => {
    try { studio[t] = await allRows(env, fetchFn, t, '*', order); } catch (e) { studioErrors[t] = String(e && e.message || e).slice(0, 200); }
  }));
  const b = {
    version: 4, studio, studio_errors: studioErrors, savedAt: new Date().toISOString(), source: 'Mutos team app · automatic backup',
    shooters: withRates(of('shooters')), assistants: withRates(of('assistants')), equipment: of('gear'), events: of('events'), unavailability: of('away'), seasons: of('seasons'), settings: of('settings'),
    history, app: { members, crew_away: crewAway, crew_status: crewStatus, gear_log: gearLog }
  };
  return b;
}

export async function runBackup(env, kind = 'nightly', fetchFn = fetch) {
  if (!env.BACKUPS) throw new Error('Backup storage is not connected yet.');
  const b = await makeBackup(env, fetchFn), now = istNow();
  let json = JSON.stringify(b);
  const st = b.studio || {}, rows = Object.values(st).reduce((n, l) => n + l.length, 0);
  const meta = { at: b.savedAt, shoots: b.events.length, people: b.shooters.length + b.assistants.length, gear: b.equipment.length, tables: Object.keys(st).length, rows, errors: Object.keys(b.studio_errors || {}).length, bytes: json.length };
  const name = kind === 'manual' ? 'manual/' + now.date + '-' + now.time : 'nightly/' + now.date;
  // one stored copy may be at most 25 MB: families' photos of important people go in a second copy when the file gets big
  let photos = null;
  if (json.length > PHOTO_SPLIT) {
    photos = {};
    (st.client_itinerary || []).forEach(it => { const v = it.data && Array.isArray(it.data.vip) ? it.data.vip : []; v.forEach((p, i) => { if (p && p.photo) { photos[it.wedding_key + '#' + i] = p.photo; p.photo = 'photos:' + it.wedding_key + '#' + i; } }); });
    json = JSON.stringify(b); meta.bytes = json.length; meta.photos = Object.keys(photos).length;
  }
  await env.BACKUPS.put(name, json, { metadata: meta });
  if (photos) await env.BACKUPS.put('photos/' + name, JSON.stringify(photos), { metadata: { at: b.savedAt, photos: meta.photos } });
  if (kind === 'nightly' && now.date.endsWith('-01')) {
    await env.BACKUPS.put('monthly/' + now.date.slice(0, 7), json, { metadata: meta });
    if (photos) await env.BACKUPS.put('photos/monthly/' + now.date.slice(0, 7), JSON.stringify(photos), { metadata: { at: b.savedAt, photos: meta.photos } });
  }
  // tidy up
  for (const [prefix, keep] of [['nightly/', KEEP_NIGHTLY], ['manual/', KEEP_MANUAL]]) {
    const names = (await listAll(env, prefix)).map(k => k.name).sort();
    for (const old of names.slice(0, Math.max(0, names.length - keep))) { await env.BACKUPS.delete(old); await env.BACKUPS.delete('photos/' + old); }
  }
  return { name, ...meta };
}

export async function listAll(env, prefix) {
  const out = []; let cursor;
  do { const r = await env.BACKUPS.list({ prefix, cursor }); out.push(...r.keys); cursor = r.list_complete ? null : r.cursor; } while (cursor);
  return out;
}
