// My bill on crew.html (23 Dec 2026, Ravi: "all shooters billing needs to be done … in app only"; 069_bill_requests.sql).
// The bill comes from the person's crew_feed page (data.bill, built by the board's billFeedFor). He asks for corrections
// (didn't do it, switched, make it full, +1 short, add a shoot) or accepts the bill; only the admin approves, on the board.
window.MutosBill = function (o) {
  // o: { c, me, $, esc, toast, today, dayName, stamp, viewOnly, getRow, getReqs, refresh }
  const { c, me, $, esc, toast, today, dayName, stamp } = o;
  const inr = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const KIND = { not_done: 'Didn\'t do it', switch: 'Switched', full: 'Make it full', extra: '+1 short', add: 'Added shoot', kit: 'Own kit', expense: 'Expense', accept: 'Bill accepted' };
  const EXP = { travel: 'Travel', fuel: 'Fuel', food: 'Food', stay: 'Stay', parking: 'Parking', gear: 'Gear rent', other: 'Other' };
  const STP = { pending: ['Waiting', 'wait'], approved: ['Approved', 'ok'], declined: ['Declined', 'no'], withdrawn: ['Withdrawn', 'mute'] };
  let season = null;
  const billOf = () => (o.getBill && o.getBill()) || { seasons: [], roles: [], crew: [] };
  const roleOf = rec => (billOf().roles || []).find(r => r.rec === rec);
  function sheet(html) {
    const bg = document.createElement('div'); bg.className = 'sheet-bg';
    bg.innerHTML = '<div class="sheet" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.appendChild(bg);
    bg.addEventListener('click', e => { if (e.target === bg) bg.remove(); });
    bg.querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => bg.remove()));
    return bg;
  }
  // an error is also written inside the open window (on a phone the window fills the screen)
  function fail(bg, msg) {
    toast(msg, true);
    if (!bg) return;
    let e = bg.querySelector('.berr');
    if (!e) { e = document.createElement('p'); e.className = 'err berr'; const go = bg.querySelector('#bm-go, #as-go, #ex-go'); (go ? go.parentNode : bg.querySelector('.sheet')).insertBefore(e, go || null); }
    e.textContent = msg;
  }
  async function send(p, bg) {
    if (o.viewOnly()) { toast('Preview only.'); return false; }
    const row = o.getRow(), go = bg && bg.querySelector('#bm-go, #as-go, #ex-go');
    if (go) { if (go.disabled) return false; go.disabled = true; go.dataset.t = go.textContent; go.textContent = 'Sending…'; }
    let data = null, error = null;
    try { ({ data, error } = await c.rpc('bill_request_add', { p: Object.assign({ name: (row && row.name) || me.name, season }, p) })); }
    catch (e) { error = { message: 'No connection. Try again.' }; }
    if (go) { go.disabled = false; go.textContent = go.dataset.t; }
    if (error || (data && data.error)) { fail(bg, (data && data.error) || (/bill_request/.test(error.message || '') ? 'Bill requests are not ready yet. Ask Muto\'s.' : error.message || 'Could not send. Try again.')); return false; }
    if (bg) bg.remove();
    try { await o.refresh(); } catch (e) {}
    return true;
  }
  function render() {
    const ss = billOf().seasons || [], reqsAll = o.getReqs();
    if (!ss.length) { $('bl-rows').innerHTML = '<div class="empty">No shoots on your bill yet.</div>'; $('bl-sum').innerHTML = ''; $('bl-seasons').innerHTML = ''; $('bl-acts').hidden = true; return; }
    $('bl-acts').hidden = false;
    const t = today();
    if (!season || !ss.some(x => x.id === season)) season = (ss.slice().reverse().find(x => x.rows.some(r => r.date <= t)) || ss[ss.length - 1]).id;
    const S = ss.find(x => x.id === season);
    $('bl-seasons').innerHTML = ss.length > 1 ? ss.map(x => '<button type="button" data-bs="' + esc(x.id) + '" class="' + (x.id === season ? 'on' : '') + '">' + esc(x.label) + '</button>').join('') : '<span class="sub">' + esc(S.label) + '</span>';
    $('bl-seasons').querySelectorAll('[data-bs]').forEach(x => x.addEventListener('click', () => { season = x.dataset.bs; render(); }));
    const reqs = reqsAll.filter(r => r.season === season || (!r.season && S.rows.some(x => x.id === r.event_id)));
    const pend = reqs.filter(r => r.status === 'pending' && r.kind !== 'accept');
    const acc = reqs.find(r => r.kind === 'accept');
    const accepted = acc && Math.round(Number(acc.amount)) === Math.round(S.total);
    $('bl-sum').innerHTML = '<div><b>' + (S.missing ? '—' : inr(S.total)) + '</b><span>' + (S.missing ? 'rate not set' : 'total') + '</span></div><div><b>' + S.rows.length + '</b><span>shoots</span></div><div><b>' + pend.length + '</b><span>waiting</span></div>';
    const parts = S.parts || [{ pct: 50, amt: Math.round(S.total * 0.5) }, { pct: 25, amt: Math.round(S.total * 0.25) }, { pct: 25, amt: Math.round(S.total * 0.25) }];
    $('bl-parts').innerHTML = S.missing ? '' : '<div class="bpart-h">Paid in 3 parts</div><div class="bparts">' + parts.map((x, i) => '<div class="' + (x.paid ? 'paid' : '') + '"><span>' + ['1st', '2nd', '3rd'][i] + ' · ' + x.pct + '%</span><b>' + inr(x.amt) + '</b><em>' + (x.paid ? '✓ Paid' : 'Not paid yet') + '</em></div>').join('') + '</div>';
    const ok = $('bl-ok');
    ok.textContent = accepted ? '✓ Accepted ' + inr(acc.amount) : '✓ My bill is correct';
    ok.disabled = !!accepted || !!pend.length || !!S.missing;
    $('bl-rows').innerHTML = S.rows.slice().sort((a, b) => a.date.localeCompare(b.date)).map(r => {
      if (r.exp) return '<div class="brow bexp" data-brow="' + esc(r.id) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>Expense</span></div><div class="ba">' + inr(r.amt) + '</div><span class="bm" aria-hidden="true"></span></div>';
      const rq = reqs.filter(q => q.event_id === r.id && q.kind !== 'accept' && q.status === 'pending');
      const type = (r.full ? 'Full' + (r.made ? ' (made full)' : '') : 'Short' + (r.madeShort ? ' (made short)' : '')) + (r.extra ? ' + ' + r.extra + ' short' : '');
      return '<div class="brow" data-brow="' + esc(r.id) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>' + esc([r.slot, r.role, type].filter(Boolean).join(' · ')) + '</span>' +
        rq.map(q => '<span class="pill wait">' + esc(KIND[q.kind]) + '</span>').join('') + '</div><div class="ba">' + (r.rate == null ? '—' : inr(r.amt)) + '</div>' +
        (r.date <= t ? '<button type="button" class="bm" data-bm="' + esc(r.id) + '" aria-label="Correct ' + esc(r.shoot) + '">⋯</button>' : '<span class="bm" aria-hidden="true"></span>') + '</div>';
    }).join('') || '<div class="empty">No shoots in this season.</div>';
    $('bl-rq-h').hidden = !reqs.length;
    $('bl-rq').innerHTML = reqs.map(q => {
      const [l, k] = STP[q.status] || ['', ''], ev = S.rows.find(r => r.id === q.event_id) || {};
      const what = KIND[q.kind] + (q.kind === 'expense' ? ' · ' + (EXP[q.exp_what] || 'Other') + ' · ' + inr(q.amount) : '') + (q.kind === 'switch' && q.other_name ? ': ' + q.other_name : '') + (q.kind === 'add' ? ': ' + (q.ev_name || ev.shoot || 'shoot') : '') + (q.kind === 'accept' ? ' · ' + inr(q.amount) : '');
      const sub = q.kind === 'accept' ? '' : q.kind === 'expense' ? (q.ev_date ? dayName(q.ev_date) : '') + (q.ev_name ? ' · ' + q.ev_name : '') : (q.kind === 'add' ? (q.ev_date ? dayName(q.ev_date) : '') + (q.other_name ? ' · instead of ' + q.other_name : '') : (ev.shoot || '') + (ev.date ? ' · ' + dayName(ev.date) : ''));
      return '<div class="brq"><div><b>' + esc(what) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + (q.note ? '<small>“' + esc(q.note) + '”</small>' : '') + (q.why ? '<small>Muto\'s: ' + esc(q.why) + '</small>' : '') + '<small>' + esc(stamp(q.created_at)) + '</small></div>' +
        '<span class="pill ' + k + '">' + esc(l) + '</span>' + (q.status === 'pending' && !o.viewOnly() && q.kind !== 'accept' ? '<button type="button" class="linkbtn" data-bw="' + esc(q.id) + '">Withdraw</button>' : '') + '</div>';
    }).join('');
    $('bl-rows').querySelectorAll('[data-bm]').forEach(x => x.addEventListener('click', () => rowMenu(S.rows.find(r => r.id === x.dataset.bm))));
    $('bl-rq').querySelectorAll('[data-bw]').forEach(x => x.addEventListener('click', async () => {
      const { data, error } = await c.rpc('bill_request_withdraw', { p_id: x.dataset.bw });
      if (error || (data && data.error)) { toast((data && data.error) || error.message, true); return; }
      toast('Withdrawn.'); o.refresh();
    }));
  }
  function rowMenu(r) {
    if (!r) return;
    const role = roleOf(r.rec) || {}, fullRate = role.full != null ? role.full : (r.short != null ? r.short * 2 : null);
    const acts = [['not_done', 'I didn\'t do this', r.rate == null ? '' : '−' + inr(r.amt)], ['switch', 'Switched with…', r.rate == null ? '' : '−' + inr(r.amt)]];
    if (r.type !== 'full' && !r.made) acts.push(['full', 'Make it full', fullRate == null || r.short == null ? '' : '+' + inr(fullRate - r.short)]);
    if (r.full) acts.push(['extra', 'Add a short (ran over)', r.short == null ? '' : '+' + inr(r.short)]);
    if (r.shooter && !r.kit) { const now = r.amt || 0, k = (r.full ? r.kitFull : r.kitShort), withKit = k == null ? null : k + (r.extra || 0) * (r.kitShort || 0); acts.push(['kit', 'I brought my own kit', withKit == null || withKit === now ? '' : '+' + inr(withKit - now)]); }
    const bg = sheet('<h3>' + esc(r.shoot) + '</h3><p class="sub">' + esc([dayName(r.date), r.slot, r.role].filter(Boolean).join(' · ')) + '</p>' +
      acts.map(([k, l, a]) => '<button type="button" class="bact" data-k="' + k + '"><span>' + esc(l) + '</span><em>' + esc(a) + '</em></button>').join('') +
      '<div id="bm-more"></div><button type="button" class="pillbtn light" data-x style="margin-top:14px;width:100%">Cancel</button>');
    const more = bg.querySelector('#bm-more');
    bg.querySelectorAll('[data-k]').forEach(x => x.addEventListener('click', () => {
      const k = x.dataset.k, crew = billOf().crew || [];
      bg.querySelectorAll('[data-k]').forEach(y => y.classList.toggle('on', y === x));
      more.innerHTML = (k === 'switch' ? '<label class="bfield"><span>Who did it</span><select class="in" id="bm-who"><option value="">Pick</option>' + crew.map(([ck, cn]) => '<option value="' + esc(ck) + '">' + esc(cn) + '</option>').join('') + '</select></label>' : '') +
        '<label class="bfield"><span>Note <span class="hint">(optional)</span></span><input class="in" id="bm-note" maxlength="300"></label><button type="button" class="pillbtn" id="bm-go" style="margin-top:12px;width:100%">Send for approval</button>';
      more.querySelector('#bm-go').addEventListener('click', async () => {
        const p = { kind: k, event_id: r.id, ev_date: r.date, rec_id: r.rec, note: more.querySelector('#bm-note').value.trim() };
        if (k === 'switch') { const sel = more.querySelector('#bm-who'); if (!sel.value) { fail(bg, 'Pick who did it.'); return; } p.other_key = sel.value; p.other_name = sel.options[sel.selectedIndex].text; }
        p.amount = k === 'not_done' || k === 'switch' ? -(r.amt || 0) : k === 'full' ? (fullRate != null && r.short != null ? fullRate - r.short : null) : k === 'kit' ? (r.kitShort != null ? (r.full ? r.kitFull : r.kitShort) + (r.extra || 0) * r.kitShort - (r.amt || 0) : null) : (r.short != null ? r.short : null);
        if (await send(p, bg)) toast('Sent to Muto\'s.');
      });
    }));
  }
  function addShoot() {
    if (o.viewOnly()) { toast('Preview only.'); return; }
    const roles = billOf().roles || [];
    if (!roles.length) { toast('You are not on the crew list. Ask Muto\'s.', true); return; }
    let picked = null, typed = false, type = 'short', slot = 'Evening';
    const bg = sheet('<h3>Add a shoot</h3>' +
      '<label class="bfield"><span>Date</span><input type="date" class="in" id="as-d" max="' + today() + '"></label>' +
      '<div id="as-list"></div>' +
      '<div id="as-typed" hidden><label class="bfield"><span>Shoot name</span><input class="in" id="as-n" maxlength="120" placeholder="e.g. Sharma Haldi"></label>' +
      '<div class="bfield"><span>Time</span><div class="bseg" id="as-slot"><button type="button" data-v="Morning">Morning</button><button type="button" data-v="Evening" class="on">Evening</button><button type="button" data-v="Full day">Full day</button></div></div></div>' +
      (roles.length > 1 ? '<label class="bfield"><span>Role</span><select class="in" id="as-r">' + roles.map(r => '<option value="' + esc(r.rec) + '">' + esc(r.label) + '</option>').join('') + '</select></label>' : '') +
      '<div class="bfield"><span>Event</span><div class="bseg" id="as-t"><button type="button" data-v="short" class="on">Short</button><button type="button" data-v="full">Full</button></div></div>' +
      '<div class="bfield" id="as-kitf" hidden><span>Kit</span><div class="bseg" id="as-k"><button type="button" data-v="0" class="on">Operator</button><button type="button" data-v="1">Own kit</button></div></div>' +
      '<div id="as-inst"></div>' +
      '<label class="bfield"><span>Note <span class="hint">(optional)</span></span><input class="in" id="as-note" maxlength="300"></label>' +
      '<div class="bline"><span>Amount</span><span id="as-amt">—</span></div>' +
      '<button type="button" class="pillbtn" id="as-go" style="margin-top:12px;width:100%">Send for approval</button><button type="button" class="pillbtn light" data-x style="margin-top:8px;width:100%">Cancel</button>');
    const q = s => bg.querySelector(s);
    const role = () => roles.find(r => r.rec === (q('#as-r') ? q('#as-r').value : roles[0].rec)) || roles[0];
    let kit = false;
    const amt = () => { const r = role(), v = kit && r.shooter ? (type === 'full' ? r.kitFull : r.kitShort) : (type === 'full' ? r.full : r.short); q('#as-amt').textContent = v == null ? 'rate not set' : inr(v); return v; };
    const kitShow = () => { const r = role(); q('#as-kitf').hidden = !r.shooter; kit = !!(r.shooter && r.ownKit); q('#as-k').querySelectorAll('button').forEach(y => y.classList.toggle('on', y.dataset.v === (kit ? '1' : '0'))); };
    const seg = (id, fn) => q(id).querySelectorAll('button').forEach(x => x.addEventListener('click', () => { q(id).querySelectorAll('button').forEach(y => y.classList.toggle('on', y === x)); fn(x.dataset.v); }));
    seg('#as-t', v => { type = v; amt(); });
    seg('#as-slot', v => { slot = v; });
    seg('#as-k', v => { kit = v === '1'; amt(); });
    if (q('#as-r')) q('#as-r').addEventListener('change', () => { kitShow(); amt(); });
    kitShow(); amt();
    const inst = list => { q('#as-inst').innerHTML = list && list.length ? '<label class="bfield"><span>Instead of <span class="hint">(optional)</span></span><select class="in" id="as-i"><option value="">Nobody</option>' + list.map(t => '<option value="' + esc(String(t.name || '').trim().toLowerCase()) + '">' + esc(t.name) + '</option>').join('') + '</select></label>' : ''; };
    q('#as-d').addEventListener('change', async () => {
      const d = q('#as-d').value; picked = null; typed = false; q('#as-typed').hidden = true; inst(null);
      if (!d) { q('#as-list').innerHTML = ''; return; }
      if (d > today()) { q('#as-list').innerHTML = '<p class="err">Only shoots already done.</p>'; return; }
      q('#as-list').innerHTML = '<p class="sub">Loading…</p>';
      const { data, error } = await c.rpc('bill_day_shoots', { p_date: d });
      const list = error ? [] : (data || []);
      q('#as-list').innerHTML = '<div class="bfield"><span>Which shoot</span>' + list.map((s, i) => '<button type="button" class="bpick" data-pi="' + i + '"><b>' + esc(s.name) + '</b><small>' + esc([s.slot, s.type === 'full' ? 'Full' : 'Short', (s.team || []).map(t => t.name).join(', ')].filter(Boolean).join(' · ')) + '</small></button>').join('') +
        '<button type="button" class="bpick" data-pi="typed"><b>Not in this list</b></button></div>';
      q('#as-list').querySelectorAll('[data-pi]').forEach(x => x.addEventListener('click', () => {
        q('#as-list').querySelectorAll('.bpick').forEach(y => y.classList.toggle('on', y === x));
        if (x.dataset.pi === 'typed') { picked = null; typed = true; q('#as-typed').hidden = false; inst(null); return; }
        typed = false; q('#as-typed').hidden = true; picked = list[Number(x.dataset.pi)];
        const tb = q('#as-t').querySelector('[data-v="' + (picked.type === 'full' ? 'full' : 'short') + '"]'); if (tb) tb.click();
        inst(picked.team || []);
      }));
    });
    q('#as-go').addEventListener('click', async () => {
      const d = q('#as-d').value;
      if (!d) { fail(bg, 'Pick the date.'); return; }
      if (!picked && !typed) { fail(bg, 'Pick the shoot, or "Not in this list".'); return; }
      const p = { kind: 'add', ev_date: d, ev_type: type, rec_id: role().rec, kit: kit && !!role().shooter, note: q('#as-note').value.trim(), amount: amt() };
      if (picked) { p.event_id = picked.id; p.ev_name = picked.name; p.ev_slot = picked.slot; const i = q('#as-i'); if (i && i.value) { p.other_key = i.value; p.other_name = i.options[i.selectedIndex].text; } }
      else { p.ev_name = q('#as-n').value.trim(); p.ev_slot = slot; if (!p.ev_name) { fail(bg, 'Type the shoot\'s name.'); return; } }
      if (await send(p, bg)) toast('Sent to Muto\'s.');
    });
  }
  function addExpense() {
    if (o.viewOnly()) { toast('Preview only.'); return; }
    let what = '', ev = null;
    const rows = ((billOf().seasons || []).find(x => x.id === season) || { rows: [] }).rows.filter(r => !r.exp);
    const bg = sheet('<h3>Add expense</h3>' +
      '<label class="bfield"><span>Date</span><input type="date" class="in" id="ex-d" max="' + today() + '" value="' + today() + '"></label>' +
      '<div class="bfield"><span>For</span><div class="bseg wrap" id="ex-w">' + Object.keys(EXP).map(k => '<button type="button" data-v="' + k + '">' + EXP[k] + '</button>').join('') + '</div></div>' +
      '<label class="bfield"><span>Amount ₹</span><input type="number" min="1" inputmode="numeric" class="in" id="ex-a" placeholder="0"></label>' +
      '<label class="bfield"><span>Shoot <span class="hint">(optional)</span></span><select class="in" id="ex-s"><option value="">Not for one shoot</option></select></label>' +
      '<label class="bfield"><span>Note <span class="hint" id="ex-nh">(optional)</span></span><input class="in" id="ex-n" maxlength="300" placeholder="e.g. Cab to venue and back"></label>' +
      '<button type="button" class="pillbtn" id="ex-go" style="margin-top:12px;width:100%">Send for approval</button><button type="button" class="pillbtn light" data-x style="margin-top:8px;width:100%">Cancel</button>');
    const q = s => bg.querySelector(s);
    const shoots = () => { const d = q('#ex-d').value, l = rows.filter(r => r.date === d), cur = q('#ex-s').value;
      q('#ex-s').innerHTML = '<option value="">Not for one shoot</option>' + l.map(r => '<option value="' + esc(r.id) + '"' + (r.id === cur || l.length === 1 ? ' selected' : '') + '>' + esc(r.shoot + (r.slot ? ' · ' + r.slot : '')) + '</option>').join(''); };
    q('#ex-d').addEventListener('change', shoots); shoots();
    q('#ex-w').querySelectorAll('button').forEach(x => x.addEventListener('click', () => { what = x.dataset.v; q('#ex-w').querySelectorAll('button').forEach(y => y.classList.toggle('on', y === x)); q('#ex-nh').textContent = what === 'other' ? '(needed)' : '(optional)'; }));
    q('#ex-go').addEventListener('click', async () => {
      const d = q('#ex-d').value, a = Number(q('#ex-a').value), n = q('#ex-n').value.trim(), sid = q('#ex-s').value;
      if (!d) { fail(bg, 'Pick the date.'); return; }
      if (d > today()) { fail(bg, 'Only expenses already made.'); return; }
      if (!what) { fail(bg, 'Pick what it was for.'); return; }
      if (!(a > 0)) { fail(bg, 'Type the amount.'); return; }
      if (what === 'other' && !n) { fail(bg, 'Write what the expense was for.'); return; }
      ev = rows.find(r => r.id === sid) || null;
      const p = { kind: 'expense', ev_date: d, exp_what: what, amount: a, note: n };
      if (ev) { p.event_id = ev.id; p.ev_name = ev.shoot; p.rec_id = ev.rec; }
      if (await send(p, bg)) toast('Expense sent to Muto\'s.');
    });
  }
  $('bl-exp').addEventListener('click', addExpense);
  $('bl-add').addEventListener('click', addShoot);
  $('bl-ok').addEventListener('click', async () => {
    const S = (billOf().seasons || []).find(x => x.id === season); if (!S) return;
    if (await send({ kind: 'accept', amount: S.total })) toast('Accepted ' + inr(S.total) + '.');
  });
  return { render };
};
