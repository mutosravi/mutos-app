// Evening reminder job: picks tomorrow's shoots, sends one encrypted notification per phone, cleans up dead sign-ups.
// Run: node tests/reminders.test.mjs   (the encryption itself is checked against an independent decoder separately)
import { runReminders, reminderFor, notifyDecisionApi, notifyDriveApi, notifyCardApi, notifyShootsApi, flushShootNotices, shootNoticeText, runLeadReminders, notifyJobsApi, flushJobNotices, jobNoticeText, notifyReviewApi, flushReviewNotices, reviewNoticeText, leadNoticeText, flushLeadNotices } from '../worker/index.js';
import { b64u } from '../worker/push.js';
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const pad = n => String(n).padStart(2, '0');
const ist = o => { const d = new Date(Date.now() + 5.5 * 3600e3 + o * 864e5); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
const tmr = ist(1);
const vk = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
const env = { SUPABASE_URL: 'https://db.test', SUPABASE_SECRET_KEY: 'sb_secret_x', VAPID_PUBLIC_KEY: b64u.enc(await crypto.subtle.exportKey('raw', vk.publicKey)), VAPID_PRIVATE_KEY: (await crypto.subtle.exportKey('jwk', vk.privateKey)).d, VAPID_SUBJECT: 'https://app.test' };
async function phone() { const k = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']); return { p256dh: b64u.enc(await crypto.subtle.exportKey('raw', k.publicKey)), auth: b64u.enc(crypto.getRandomValues(new Uint8Array(16))) }; }
const feeds = [
  { person_key: 'anurag', name: 'Anurag', data: { shoots: [{ id: 'e1', date: tmr, shoot: 'Akriti Mehndi', slot: 'Evening', report: '5:00 pm', venue: 'Taj, Gomti Nagar', gear: ['M3', '24-70'] }, { id: 'e9', date: ist(3), shoot: 'Later', slot: 'Morning' }] } },
  { person_key: 'basu', name: 'Basu', data: { shoots: [{ id: 'e2', date: tmr, shoot: 'Sharma Haldi', slot: 'Morning' }, { id: 'e3', date: tmr, shoot: 'Sharma Sangeet', slot: 'Evening', report: '6:00 pm' }] } },
  { person_key: 'nitesh', name: 'Nitesh', data: { shoots: [{ id: 'e4', date: ist(2), shoot: 'Not tomorrow', slot: 'Evening' }] } },
  { person_key: 'sahil', name: 'Sahil', data: { shoots: [{ id: 'e5', date: tmr, shoot: 'No phone signed up', slot: 'Evening' }] } }
];
const subs = [Object.assign({ endpoint: 'https://push.test/a1', person_key: 'anurag', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/b1', person_key: 'basu', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/b-gone', person_key: 'basu', fails: 0 }, await phone())];
const answers = [{ person_key: 'anurag', event_id: 'e1', confirm: 'yes' }];
const pushes = [], deleted = [], patched = [];
const fetchFn = async (url, opt = {}) => {
  const u = decodeURIComponent(url);
  if (u.startsWith('https://push.test/')) { pushes.push({ url, opt }); return { status: url.endsWith('gone') ? 410 : 201 }; }
  if (opt.method === 'DELETE') { deleted.push(u); return { ok: true }; }
  if (opt.method === 'PATCH') { patched.push(u); return { ok: true }; }
  ok(opt.headers.apikey === 'sb_secret_x' && !opt.headers.Authorization, 'database call uses the secret key header');
  const json = async () => u.includes('crew_feed') ? feeds : u.includes('push_subs') ? subs.filter(s => u.includes('"' + s.person_key + '"')) : answers;
  return { ok: true, json };
};
const r = await runReminders(env, fetchFn);
ok(r.day === tmr && r.people === 3, 'found 3 people with shoots tomorrow (' + r.day + ')');
ok(pushes.length === 3 && r.sent === 2, 'sent to 3 phones, 2 delivered (' + pushes.length + ', ' + r.sent + ')');
ok(!pushes.some(p => p.url.includes('nitesh')), 'nobody without a shoot tomorrow is notified');
const p0 = pushes[0].opt;
ok(p0.headers['Content-Encoding'] === 'aes128gcm' && /^vapid t=.+, k=/.test(p0.headers.Authorization) && p0.body.length > 86, 'encrypted, signed request');
ok(deleted.some(d => d.includes('b-gone')), 'dead sign-up removed');
ok(patched.filter(p => p.includes('a1') || p.includes('b1')).length === 2, 'delivered sign-ups marked ok');
const a = reminderFor(feeds[0].data.shoots.slice(0, 1), false), b = reminderFor(feeds[1].data.shoots, true);
console.log('  ', JSON.stringify(a)); console.log('  ', JSON.stringify(b));
ok(a.title === 'Tomorrow: Akriti Mehndi' && a.body.includes('Report 5:00 pm') && !a.body.includes('confirm'), 'single shoot text');
ok(b.title === '2 shoots tomorrow' && b.body.includes('Please confirm'), 'two shoots + confirm nudge');
// decision on a not-available request goes to the crew member's phone; only staff can send it
{
  const ID = '0b1f6a2e-1111-4c4c-8888-123456789abc';
  const rows = { [ID]: { id: ID, person_key: 'anurag', date: tmr, slot: 'Full day', status: 'approved' } };
  const pushed = [];
  const f2 = async (url, opt = {}) => {
    const u = decodeURIComponent(url);
    if (u.includes('/auth/v1/user')) { const t = opt.headers.Authorization.split(' ')[1]; return t === 'x' ? { ok: false } : { ok: true, json: async () => ({ email: t + '@x.com' }) }; }
    if (u.includes('/members?')) { const e = u.split('email=eq.')[1]; return { ok: true, json: async () => [{ role: e.startsWith('o@') ? 'owner' : 'crew' }] }; }
    if (u.includes('/crew_away?')) return { ok: true, json: async () => rows[ID] ? [rows[ID]] : [] };
    if (u.includes('/push_subs?')) return { ok: true, json: async () => subs.filter(s2 => s2.person_key === 'anurag') };
    if (u.startsWith('https://push.test/')) { pushed.push(url); return { status: 201 }; }
    return { ok: true, json: async () => ({}) };
  };
  const call = (tok, body) => notifyDecisionApi(new Request('https://app.test/api/notify-decision', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f2);
  let r = await call('o', { id: ID }); let j = await r.json();
  ok(r.status === 200 && j.sent === 1 && pushed.length === 1, 'owner decision is pushed to the crew member\'s phone');
  ok((await call('c', { id: ID })).status === 403, 'crew cannot send decisions');
  ok((await call('x', { id: ID })).status === 401, 'fake sign-in refused');
  ok((await call('o', { id: 'not-an-id' })).status === 400, 'only real request ids');
  rows[ID].status = 'pending'; r = await call('o', { id: ID }); j = await r.json(); ok(j.sent === 0, 'nothing sent while still pending');
}
// drive handover notice (008_drives.sql): only the giver can send it; it goes to the receiver's phones
{
  const MID = '22222222-2222-4222-8222-222222222222', SHREY = 'p-shrey', KUL = 'p-kul';
  const mv = { id: MID, drive: 'd1', from_person: KUL, to_person: SHREY, status: 'pending', given_by: 'kul@x.com', note: 'for Jyoti reel' };
  const phones = [Object.assign({ endpoint: 'https://push.test/s1', person_key: 'shrey-cine', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/s2', person_key: 'other', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/s3', person_key: 'email:boss@x.com', fails: 0 }, await phone())];
  const pushed = [], asked = [];
  const f3 = async (url, opt = {}) => {
    const u = String(url); asked.push(u);
    if (u.endsWith('/auth/v1/user')) { const t = (opt.headers.Authorization || '').slice(7); return t === 'x' ? { ok: false } : { ok: true, json: async () => ({ email: t === 'k' ? 'kul@x.com' : 'shrey@x.com' }) }; }
    if (u.includes('/drive_moves?')) return { ok: true, json: async () => [mv] };
    if (u.includes('/drives?')) return { ok: true, json: async () => [{ name: 'M 1' }] };
    if (u.includes('/people?select=id&skills=cs.')) return { ok: true, json: async () => [{ id: KUL }] };
    if (u.includes('/people?select=id,email,crew_keys&active=eq.true&id=')) { const ids = decodeURIComponent(u); return { ok: true, json: async () => [{ id: SHREY, email: 'shrey@x.com', crew_keys: ['shrey-cine', 'shrey-drone'] }, { id: KUL, email: 'kul@x.com', crew_keys: ['other'] }].filter(p => ids.includes('"' + p.id + '"')) }; }
    if (u.includes('/people?select=id,email,crew_keys')) return { ok: true, json: async () => [] };
    if (u.includes('/members?select=email&role=')) return { ok: true, json: async () => [{ email: 'boss@x.com' }] };
    if (u.includes('/members?select=email,person_key')) return { ok: true, json: async () => [] };
    if (u.includes('/people?select=name')) return { ok: true, json: async () => [{ name: 'Kuldeep' }] };
    if (u.includes('/push_subs?')) { const keys = decodeURIComponent(u.split('person_key=')[1]); return { ok: true, json: async () => phones.filter(x => keys.includes('"' + x.person_key + '"')) }; }
    if (u.startsWith('https://push.test/')) { pushed.push(u); return { status: 201 }; }
    return { ok: true, json: async () => ({}) };
  };
  const call = (tok, body) => notifyDriveApi(new Request('https://app.test/api/notify-drive', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f3);
  let r = await call('k', { id: MID }), j = await r.json();
  ok(r.status === 200 && j.sent === 1 && pushed[0] === 'https://push.test/s1', 'drive given: the receiver\'s phone gets the notice (any of their crew roles)');
  ok((await call('s', { id: MID })).status === 403, 'only the giver can send the drive notice');
  ok((await call('x', { id: MID })).status === 401 && (await call('k', { id: 'bad' })).status === 400, 'fake sign-in or id refused');
  mv.to_person = null; pushed.length = 0; r = await call('k', { id: MID }); j = await r.json();
  ok(j.sent === 2 && pushed.sort().join() === 'https://push.test/s2,https://push.test/s3', 'a return to the office notifies the drive keepers and the owner/managers (signed up by Gmail)');
  mv.status = 'accepted'; r = await call('k', { id: MID }); j = await r.json(); ok(j.sent === 0, 'nothing sent once it is answered');
}
// memory card notices (014 + 015): given → receiver; accepted / not received → giver; office returns → owner and managers
{
  const B1 = '33333333-3333-4333-8333-333333333333', SHREY = '44444444-4444-4444-8444-444444444444', SUP = '55555555-5555-4555-8555-555555555555';
  const M = id => id.replace(/^.{8}/, '66666666');
  const moves = [
    { id: M('11111111-1111-4111-8111-111111111111'), batch: B1, card: 'k1', from_person: SUP, to_person: SHREY, status: 'pending', given_by: 'sup+1@x.com', note: 'Sharma', answered_by: null },
    { id: M('11111111-1111-4111-8111-111111111112'), batch: B1, card: 'k2', from_person: SUP, to_person: SHREY, status: 'pending', given_by: 'sup+1@x.com', note: 'Sharma', answered_by: null }];
  const people = [{ id: SHREY, name: 'Shrey', email: 'shrey@x.com', crew_keys: ['shrey'] }, { id: SUP, name: 'Vikas', email: 'sup+1@x.com', crew_keys: [] }];
  const members = [{ email: 'o@x.com', role: 'owner', person_key: null }, { email: 'm@x.com', role: 'manager', person_key: null }, { email: 'shrey@x.com', role: 'crew', person_key: 'shrey' }, { email: 'sup+1@x.com', role: 'supervisor', person_key: null }];
  const phones = [['https://push.test/shrey', 'shrey'], ['https://push.test/sup', 'email:sup+1@x.com'], ['https://push.test/owner', 'email:o@x.com'], ['https://push.test/mgr', 'email:m@x.com']];
  const subs = []; for (const [endpoint, person_key] of phones) subs.push(Object.assign({ endpoint, person_key, fails: 0 }, await phone()));
  const pushed = []; let who = 'sup+1@x.com';
  const vals = (u, col) => { const m = u.match(new RegExp('[?&]' + col + '=in\\.\\(([^)]*)\\)')); return m ? m[1].split(',').map(x => x.replace(/"/g, '')) : null; };
  const f4 = async (url, opt = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/auth/v1/user')) { const t = (opt.headers.Authorization || '').slice(7); return t === 'x' ? { ok: false } : { ok: true, json: async () => ({ email: who }) }; }
    if (u.startsWith('https://push.test/')) { pushed.push(u); return { status: 201 }; }
    if (opt.method === 'PATCH' || opt.method === 'DELETE') return { ok: true };
    const j = d => ({ ok: true, json: async () => d });
    if (u.includes('/card_moves?')) { const ids = vals(u, 'id'); return j(u.includes('batch=eq.') ? moves.filter(m => u.includes('batch=eq.' + m.batch)) : moves.filter(m => ids.includes(m.id))); }
    if (u.includes('/cards?')) return j([{ id: 'k2', code: 'C10' }, { id: 'k1', code: 'C2' }].filter(k => vals(u, 'id').includes(k.id)));
    if (u.includes('/people?')) { const ids = vals(u, 'id'), mails = vals(u, 'email'), eq = u.match(/[?&](id|email)=eq\.([^&]*)/); return j(people.filter(p => ids ? ids.includes(p.id) : mails ? mails.includes(p.email) : eq ? p[eq[1]] === eq[2] : false)); }
    if (u.includes('/members?')) { const mails = vals(u, 'email'), roles = vals(u, 'role'); return j(members.filter(m => mails ? mails.includes(m.email) : roles ? roles.includes(m.role) : false)); }
    if (u.includes('/push_subs?')) { const keys = vals(u, 'person_key'); return j(subs.filter(x => keys.includes(x.person_key))); }
    return j([]);
  };
  const call = (tok, body) => notifyCardApi(new Request('https://app.test/api/notify-card', { method: 'POST', headers: { Authorization: 'Bearer ' + tok, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f4);
  let r = await call('t', { kind: 'give', batch: B1 }), j = await r.json();
  ok(j.sent === 1 && pushed.join() === 'https://push.test/shrey', 'cards given: the team leader\'s phone gets one notice for the whole batch');
  who = 'shrey@x.com'; ok((await call('t', { kind: 'give', batch: B1 })).status === 403, 'only the giver can send the "given" notice');
  ok((await call('x', { kind: 'give', batch: B1 })).status === 401 && (await call('t', { kind: 'give', batch: 'bad' })).status === 400, 'fake sign-in or id refused');
  moves.forEach(m => { m.status = 'accepted'; m.answered_by = 'shrey@x.com'; }); pushed.length = 0;
  r = await call('t', { kind: 'answer', moves: moves.map(m => m.id) }); j = await r.json();
  ok(j.sent === 1 && pushed.join() === 'https://push.test/sup', 'accepted: the giver (supervisor, signed up by Gmail with a +) gets "Shrey accepted C2, C10"');
  who = 'sup+1@x.com'; ok((await call('t', { kind: 'answer', moves: moves.map(m => m.id) })).status === 403, 'only the person who answered sends that notice');
  // Shrey returns the cards to the office: owner and manager are told; then the owner marks one "not received"
  moves.forEach(m => Object.assign(m, { status: 'pending', from_person: SHREY, to_person: null, given_by: 'shrey@x.com', answered_by: null })); pushed.length = 0; who = 'shrey@x.com';
  r = await call('t', { kind: 'give', batch: B1 }); j = await r.json();
  ok(j.sent === 2 && pushed.sort().join() === 'https://push.test/mgr,https://push.test/owner', 'a return to the office notifies the owner and the manager');
  moves[0].status = 'declined'; moves[0].answered_by = 'o@x.com'; moves[1].status = 'accepted'; moves[1].answered_by = 'o@x.com'; pushed.length = 0; who = 'o@x.com';
  r = await call('t', { kind: 'answer', moves: moves.map(m => m.id) }); j = await r.json();
  ok(j.sent === 2 && pushed.every(x => x === 'https://push.test/shrey'), 'Shrey gets one notice for the accepted card and one for the card marked not received');
  moves.forEach(m => { m.status = 'pending'; }); pushed.length = 0; r = await call('t', { kind: 'answer', moves: moves.map(m => m.id) }); j = await r.json();
  ok(j.sent === 0, 'nothing sent for handovers not answered yet');
}
// new shoot notices (018): one message per person, marked sent; only the owner/manager can ask for a send
{
  const q = [
    { id: 1, person_key: 'hamza', event_id: 'e1', shoot: 'Sharma Haldi', date: ist(3), slot: 'Morning', report: '9:00 am', venue: 'Taj', role: 'Candid' },
    { id: 2, person_key: 'basu', event_id: 'e2', shoot: 'Sharma Wedding', date: ist(4), slot: 'Evening' },
    { id: 3, person_key: 'basu', event_id: 'e3', shoot: 'Sharma Reception', date: ist(5), slot: 'Evening' },
    { id: 4, person_key: 'nophone', event_id: 'e4', shoot: 'X', date: ist(5), slot: 'Evening' }];
  const subsN = [Object.assign({ endpoint: 'https://push.test/h1', person_key: 'hamza', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/b1', person_key: 'basu', fails: 0 }, await phone())];
  const bodies = [], marked = []; let who = 'o@x.com';
  const f5 = async (url, opt = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/auth/v1/user')) return { ok: true, json: async () => ({ email: who }) };
    if (u.startsWith('https://push.test/')) { bodies.push(u); return { status: 201 }; }
    if (opt.method === 'PATCH') { if (u.includes('shoot_notices?')) marked.push({ u, b: JSON.parse(opt.body) }); return { ok: true }; }
    const j = d => ({ ok: true, json: async () => d });
    if (u.includes('/shoot_notices?')) return j(q.filter(x => !marked.some(m => m.u.includes('"' + x.id + '"'))));
    if (u.includes('/members?select=role')) return j(who === 'o@x.com' ? [{ role: 'owner' }] : [{ role: 'crew' }]);
    if (u.includes('/members?select=email&person_key=')) return j([{ email: u.split('person_key=eq.')[1] + '@x.com' }]);
    if (u.includes('/push_subs?')) return j(subsN.filter(x => u.includes('"' + x.person_key + '"')));
    return j([]);
  };
  const call = tok => notifyShootsApi(new Request('https://app.test/api/notify-shoots', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f5);
  who = 'c@x.com'; ok((await call('t')).status === 403, 'crew cannot trigger the new-shoot notices');
  who = 'o@x.com'; const j = await (await call('t')).json();
  ok(j.people === 3 && j.sent === 2 && bodies.sort().join() === 'https://push.test/b1,https://push.test/h1', 'one notice per person (Basu gets one for his two new shoots); nobody without a phone sign-up');
  ok(marked.length === 3 && marked.some(m => m.b.result === 'notices not turned on'), 'all queued rows are marked sent (with the result)');
  const again = await flushShootNotices(Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f5);
  ok(again.people === 0, 'nothing is sent twice');
}
// new jobs for editors (079): one message per editor, found by his People row (board keys + "email:" sign-up), marked sent
{
  const P1 = '11111111-1111-1111-1111-111111111111', P2 = '22222222-2222-2222-2222-222222222222', P3 = '33333333-3333-3333-3333-333333333333';
  const q = [
    { id: 1, job: 'j1', person: P1, title: 'Reel 2', client: 'Sharma Wedding', due: ist(4) },
    { id: 2, job: 'j2', person: P2, title: 'Trailer', client: 'Verma Wedding', due: null },
    { id: 3, job: 'j3', person: P2, title: 'Full Video (Haldi)', client: 'Verma Wedding', due: ist(9) },
    { id: 4, job: 'j4', person: P3, title: 'Teaser', client: 'X' }];
  const subsJ = [Object.assign({ endpoint: 'https://push.test/saif', person_key: 'email:saif@x.com', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/imran', person_key: 'imran', fails: 0 }, await phone())];
  const people = [{ id: P1, email: 'saif@x.com', crew_keys: [] }, { id: P2, email: null, crew_keys: ['imran'] }, { id: P3, email: 'nophone@x.com', crew_keys: [] }];
  const pushedJ = [], marked = []; let who = 'o@x.com';
  const f6 = async (url, opt = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/auth/v1/user')) return { ok: true, json: async () => ({ email: who }) };
    if (u.startsWith('https://push.test/')) { pushedJ.push(u); return { status: 201 }; }
    if (opt.method === 'PATCH') { if (u.includes('job_notices?')) marked.push({ u, b: JSON.parse(opt.body) }); return { ok: true }; }
    const j = d => ({ ok: true, json: async () => d });
    if (u.includes('/job_notices?')) return j(q.filter(x => !marked.some(m => m.u.includes('"' + x.id + '"'))));
    if (u.includes('/members?select=role')) return j(who === 'o@x.com' ? [{ role: 'manager' }] : [{ role: 'staff' }]);
    if (u.includes('/people?') && u.includes('&id=')) return j(people.filter(p => u.includes('"' + p.id + '"')));
    if (u.includes('/people?') && u.includes('&email=')) return j(people.filter(p => p.email && u.includes('"' + p.email + '"')));
    if (u.includes('/push_subs?')) return j(subsJ.filter(x => u.includes('"' + x.person_key + '"')));
    return j([]);
  };
  const callJ = tok => notifyJobsApi(new Request('https://app.test/api/notify-jobs', { method: 'POST', headers: { Authorization: 'Bearer ' + tok } }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f6);
  who = 'e@x.com'; ok((await callJ('t')).status === 403, 'an editor cannot trigger job notices');
  ok((await notifyJobsApi(new Request('https://app.test/api/notify-jobs', { method: 'POST' }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f6)).status === 401, 'no sign-in refused');
  who = 'o@x.com'; const j = await (await callJ('t')).json();
  ok(j.people === 3 && j.sent === 2 && pushedJ.sort().join() === 'https://push.test/imran,https://push.test/saif', 'one notice per editor (Imran gets one for his two new jobs, by his board key; Saif by his Gmail sign-up); nobody without a phone sign-up');
  ok(marked.length === 3 && marked.some(m => m.b.result === 'notices not turned on'), 'all queued job notices are marked sent (with the result)');
  ok((await flushJobNotices(Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f6)).people === 0, 'no job notice is sent twice');
  const t = jobNoticeText({ title: 'Reel 2', client: 'Sharma Wedding', due: ist(4) }, ist(0));
  ok(t.title === 'New job: Reel 2 · Sharma Wedding' && /^Due \d+ \w+ · Open My work/.test(t.body), 'words: "New job: Reel 2 · Sharma Wedding" · "Due 30 Dec · Open My work to start."');
  ok(/^Overdue since/.test(jobNoticeText({ title: 'X', due: ist(-2) }, ist(0)).body), 'a due date already past says so');
  // 087: a client's change request reaches the job's editor
  const tc = jobNoticeText({ kind: 'changes', title: 'Reel 1', client: 'Kapoor', note: 'Use the song we sent' }, ist(0));
  const ts = jobNoticeText({ kind: 'sel', title: 'Edited Photos', client: 'Kapoor', note: '412 photos on Google Drive' }, ist(0));
  ok(ts.title === 'Selected photos ready: Edited Photos · Kapoor' && /412 photos/.test(ts.body), 'selection words (088): "Selected photos ready: Edited Photos · Kapoor"');
  ok(tc.title === 'Client asked for changes: Reel 1 · Kapoor' && /"Use the song we sent"/.test(tc.body) && /My work/.test(tc.body), 'change request words: "Client asked for changes: Reel 1 · Kapoor" · the client\'s words');
}
// work finished by editors (080): one message to the admin, co-admin and managers, marked sent
{
  const q = [
    { id: 1, job: 'j1', kind: 'handover', title: 'Reel 2', client: 'Sharma Wedding', editor: 'Saif' },
    { id: 2, job: 'j2', kind: 'rendered', title: 'album', client: 'Verma Wedding', editor: 'Imran' }];
  const subsR = [Object.assign({ endpoint: 'https://push.test/own', person_key: 'email:o@x.com', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/co', person_key: 'email:co@x.com', fails: 0 }, await phone()),
    Object.assign({ endpoint: 'https://push.test/mg', person_key: 'email:m@x.com', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/ed', person_key: 'email:e@x.com', fails: 0 }, await phone())];
  const pushedR = [], bodiesR = [], marked = []; let who = 'e@x.com', queue = q.slice(0, 1);
  const f7 = async (url, opt = {}) => {
    const u = decodeURIComponent(String(url));
    if (u.endsWith('/auth/v1/user')) return { ok: true, json: async () => ({ email: who }) };
    if (u.startsWith('https://push.test/')) { pushedR.push(u); bodiesR.push(opt.body); return { status: 201 }; }
    if (opt.method === 'PATCH') { if (u.includes('review_notices?')) marked.push({ u, b: JSON.parse(opt.body) }); return { ok: true }; }
    const j = d => ({ ok: true, json: async () => d });
    if (u.includes('/review_notices?')) return j(queue.filter(x => !marked.some(m => m.u.includes('"' + x.id + '"'))));
    if (u.includes('/members?select=role&email')) return j(who === 'nobody@x.com' ? [] : [{ role: 'staff' }]);
    if (u.includes('/members?select=email&role=')) return j(u.includes('"manager"') && u.includes('"coadmin"') && u.includes('"owner"') ? [{ email: 'o@x.com' }, { email: 'co@x.com' }, { email: 'm@x.com' }] : []);
    if (u.includes('/push_subs?')) return j(subsR.filter(x => u.includes('"' + x.person_key + '"')));
    return j([]);
  };
  const callR = () => notifyReviewApi(new Request('https://app.test/api/notify-review', { method: 'POST', headers: { Authorization: 'Bearer t' } }), Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f7);
  who = 'nobody@x.com'; ok((await callR()).status === 403, 'someone without a login cannot trigger review notices');
  who = 'e@x.com'; let j = await (await callR()).json();
  ok(j.jobs === 1 && pushedR.sort().join() === 'https://push.test/co,https://push.test/mg,https://push.test/own', 'an editor\'s handover reaches the admin, co-admin and manager phones (not the editor)');
  ok(marked.length === 1 && marked[0].b.result === 'sent to 3 phone(s)', 'the queued notice is marked sent');
  ok((await flushReviewNotices(Object.assign({ SUPABASE_PUBLISHABLE_KEY: 'pub' }, env), f7)).jobs === 0, 'nothing is sent twice');
  let t = reviewNoticeText([q[0]]);
  ok(t.title === 'Ready to check: Reel 2 · Sharma Wedding' && /^Handed over by Saif/.test(t.body) && t.url === '/board.html?need=review', 'handover words: "Ready to check: Reel 2 · Sharma Wedding" · "Handed over by Saif…", opens Ready to check');
  t = reviewNoticeText([q[1]]);
  ok(t.title === 'Rendered: album · Verma Wedding' && /^Imran marked it rendered/.test(t.body) && t.url === '/desk.html?tab=jobs', 'rendered words: "Rendered: … · Imran marked it rendered", opens Jobs');
  t = reviewNoticeText(q);
  ok(t.title === '2 jobs finished by editors' && /Saif, Imran/.test(t.body) && t.url === '/board.html?need=review', 'several at once: one message "2 jobs finished by editors (Saif, Imran)"');
}
// swaps and changes (019): the words on the phone
{
  const t0 = ist(0), t1 = ist(1), t5 = ist(5);
  let m = shootNoticeText({ kind: 'removed', shoot: 'Sharma Wedding', date: t0, slot: 'Evening' }, t0);
  ok(/^Not on Sharma Wedding any more$/.test(m.title) && /^TODAY · Evening: you have been taken off/.test(m.body), 'swapped off today\'s shoot: "Not on Sharma Wedding any more · TODAY · Evening …"');
  m = shootNoticeText({ kind: 'new', shoot: 'Sharma Wedding', date: t0, slot: 'Evening', report: '5:00 pm', venue: 'Taj' }, t0);
  ok(m.title === 'New shoot TODAY: Sharma Wedding' && /Report 5:00 pm · Taj/.test(m.body), 'put on today\'s shoot: "New shoot TODAY: …" with report time and venue');
  m = shootNoticeText({ kind: 'changed', shoot: 'Sharma Haldi', date: t5, old_date: t1, slot: 'Morning', old_slot: 'Morning', venue: 'Clarks Awadh', old_venue: 'Taj', report: '9:00 am', old_report: '9:00 am' }, t0);
  ok(m.title === 'Changed: Sharma Haldi' && /^Date: .+ → .+ · Venue: Clarks Awadh\. Open the app/.test(m.body), 'date and venue change: "Changed: Sharma Haldi · Date: … → … · Venue: Clarks Awadh"');
  m = shootNoticeText({ kind: 'changed', shoot: 'Sharma Haldi', date: t1, old_date: t1, slot: 'Morning', report: '8:00 am', old_report: '9:00 am', venue: 'Taj', old_venue: 'Taj' }, t0);
  ok(m.title === 'Changed: Sharma Haldi (tomorrow)' && /Report: 9:00 am → 8:00 am/.test(m.body), 'report time moved for tomorrow: says "(tomorrow)"');
}
// enquiry follow-ups (050): one 7 pm push per person with tomorrow's follow-ups and overdue ones
{
  const t0 = ist(0), t1 = ist(1);
  const rows = [{ id: 'l1', name: 'Kapoor', status: 'contacted', next_follow: t1, next_note: 'send the booklet', assigned_to: 'm@x.com' },
    { id: 'l2', name: 'Bansal', status: 'new', next_follow: ist(-2), assigned_to: 'm@x.com' },
    { id: 'l3', name: 'Rao', status: 'quoted', next_follow: t1, assigned_to: null }];
  const lsubs = [Object.assign({ endpoint: 'https://push.test/m1', person_key: 'email:m@x.com', fails: 0 }, await phone()), Object.assign({ endpoint: 'https://push.test/o1', person_key: 'email:o@x.com', fails: 0 }, await phone())];
  const seen = [];
  const f2 = async (url, opt = {}) => {
    const u = decodeURIComponent(url); seen.push(u);
    if (u.startsWith('https://push.test/')) return { status: 201 };
    if (opt.method) return { ok: true };
    const json = async () => u.includes('/leads?') ? rows : u.includes('/members?') && u.includes('role=') ? [{ email: 'o@x.com', role: 'owner' }, { email: 'm@x.com', role: 'manager' }]
      : u.includes('push_subs') ? lsubs.filter(s => u.includes('"' + s.person_key + '"')) : [];
    return { ok: true, json };
  };
  const r = await runLeadReminders(env, f2);
  ok(seen.some(u => u.includes('/leads?') && u.includes('next_follow=lte.' + t1) && /status=in\.\("new","contacted","quoted"\)/.test(u)), 'reads open enquiries with a follow-up by tomorrow');
  ok(r.people === 2 && r.sent === 2, 'one push to each person who follows up (' + r.people + ', ' + r.sent + ')');
  const m = r.told.find(x => x.to === 'm@x.com'), o = r.told.find(x => x.to === 'o@x.com');
  ok(m && m.title === '1 enquiry to follow up tomorrow' && m.body === 'Tomorrow: Kapoor (send the booklet) · Overdue: Bansal', 'manager: "1 enquiry to follow up tomorrow · Tomorrow: Kapoor (send the booklet) · Overdue: Bansal"');
  ok(o && /Rao/.test(o.body), 'an enquiry nobody was given goes to the admin');
  ok(t0 < t1, 'dates in India time');
}
{ // new enquiries from the public lead page (082)
  let t = leadNoticeText([{ lead: 'L1', name: 'Priya', summary: 'Standard · Wedding, Haldi', total: 233500 }]);
  ok(t.title === 'New enquiry: Priya' && t.body === 'Standard · Wedding, Haldi · ₹2,33,500 + GST (estimate)' && t.url === '/sales.html?lead=L1', 'lead notice: "New enquiry: Priya · Standard · Wedding, Haldi · ₹2,33,500 + GST (estimate)", opens the lead');
  t = leadNoticeText([{ lead: 'a', name: 'Priya' }, { lead: 'b', name: 'Rohan' }]);
  ok(t.title === '2 new enquiries from the website' && /Priya, Rohan/.test(t.body) && t.url === '/sales.html?tab=leads', 'several enquiries: one message, opens Leads');
  const r = await flushLeadNotices({}, async () => { throw new Error('no call'); });
  ok(r.sent === 0, 'without the notification keys nothing is called');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED'); process.exit(fails ? 1 : 0);
