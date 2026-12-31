// My bill on crew.html (23 Dec 2026, Ravi: "all shooters billing needs to be done … in app only"; 069, 072, 073).
// What is not billed yet comes from crew_bills (built by the admin's board, billFeedFor); his bills from pay_bills. He asks for
// corrections (didn't do it, switched, make it full, +1 short, own kit, add a shoot, expense) and makes his bill up to any day;
// only the admin approves. Each approved bill is paid in 3 parts (50 / 25 / 25).
window.MutosBill = function (o) {
  // o: { c, me, $, esc, toast, today, dayName, stamp, viewOnly, getRow, getBill, getBills, getReqs, refresh }
  const { c, me, $, esc, toast, today, dayName, stamp } = o;
  const inr = n => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
  const KIND = { not_done: 'Didn\'t do it', switch: 'Switched', full: 'Make it full', extra: '+1 short', add: 'Added shoot', kit: 'Own kit', expense: 'Expense', accept: 'Bill accepted' };
  const EXP = { travel: 'Travel', fuel: 'Fuel', food: 'Food', stay: 'Stay', parking: 'Parking', gear: 'Gear rent', other: 'Other' };
  const STP = { pending: ['Waiting', 'wait'], approved: ['Approved', 'ok'], declined: ['Declined', 'no'], withdrawn: ['Withdrawn', 'mute'], cancelled: ['Cancelled', 'no'] };
  const billOf = () => (o.getBill && o.getBill()) || { unbilled: [], roles: [], crew: [] };
  const roleOf = rec => (billOf().roles || []).find(r => r.rec === rec);
  const billsOf = () => (o.getBills && o.getBills()) || [];
  const partsOf = b => [0.5, 0.25, 0.25].map((sh, n) => ({ i: 'i' + (n + 1), pct: sh * 100, amt: n < 2 ? Math.round(b.total * sh) : Math.round(b.total) - Math.round(b.total * 0.5) - Math.round(b.total * 0.25), paid: !!(b.paid || {})['i' + (n + 1)] }));
  const dueOf = b => b.status === 'approved' ? partsOf(b).filter(x => !x.paid).reduce((n, x) => n + x.amt, 0) : 0;
  const lineType = l => l.kind === 'rent' ? 'Gear rent' : l.kind === 'shoot' ? (/^full/.test(l.type || '') ? 'Full' : 'Short') + (/\+(\d+)/.test(l.type || '') ? ' + ' + l.type.split('+')[1] + ' short' : '') : l.kind === 'exp' ? 'Expense · ' + (l.type || '') : 'Correction';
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
    if (!e) { e = document.createElement('p'); e.className = 'err berr'; const go = bg.querySelector('#bm-go, #as-go, #ex-go, #mb-go'); (go ? go.parentNode : bg.querySelector('.sheet')).insertBefore(e, go || null); }
    e.textContent = msg;
  }
  async function call(fn, args, bg) {
    if (o.viewOnly()) { toast('Preview only.'); return null; }
    const go = bg && bg.querySelector('#bm-go, #as-go, #ex-go, #mb-go');
    if (go) { if (go.disabled) return null; go.disabled = true; go.dataset.t = go.textContent; go.textContent = 'Sending…'; }
    let data = null, error = null;
    try { ({ data, error } = await c.rpc(fn, args)); } catch (e) { error = { message: 'No connection. Try again.' }; }
    if (go) { go.disabled = false; go.textContent = go.dataset.t; }
    if (error || (data && data.error)) { fail(bg, (data && data.error) || (/could not find the function|schema cache/i.test(error.message || '') ? 'Could not send: the app needs an update from Muto\'s (' + fn + ').' : 'Could not send: ' + (error.message || 'try again.'))); return null; }
    if (bg) bg.remove();
    try { await o.refresh(); } catch (e) {}
    return data || {};
  }
  const send = async (p, bg) => !!(await call('bill_request_add', { p: Object.assign({ name: (o.getRow() && o.getRow().name) || me.name }, p) }, bg));
  function render() {
    const B = billOf(), rows = (B.unbilled || []).slice().sort((a, b) => a.date.localeCompare(b.date)), t = today(), reqs = o.getReqs().filter(r => r.kind !== 'accept');
    const bills = billsOf().slice().sort((a, b) => String(b.made_at).localeCompare(String(a.made_at)));
    const waiting = bills.find(b => b.status === 'pending'), done = bills.filter(b => b.status === 'approved'), lastNo = bills.find(b => b.status === 'declined' && (!done[0] || b.made_at > done[0].made_at));
    const pend = reqs.filter(r => r.status === 'pending'), unbilled = rows.reduce((n, r) => n + (r.amt || 0), 0), due = done.reduce((n, b) => n + dueOf(b), 0);
    $('bl-sum').innerHTML = '<div><b>' + inr(unbilled) + '</b><span>not billed yet</span></div><div><b>' + inr(due) + '</b><span>to be paid</span></div><div><b>' + pend.length + '</b><span>waiting</span></div>';
    $('bl-acts').hidden = false;
    $('bl-make').disabled = !!waiting;
    $('bl-wait').innerHTML = (waiting ? '<div class="bwait"><div><b>Bill up to ' + esc(dayName(waiting.upto)) + '</b><small>' + (waiting.asked_total != null ? inr(waiting.asked_total) + ' · ' : '') + 'Waiting for Muto\'s · ' + esc(stamp(waiting.made_at)) + '</small></div>' + (o.viewOnly() ? '' : '<button type="button" class="linkbtn" id="bl-wd">Withdraw</button>') + '</div>' : '') +
      (lastNo ? '<div class="bwait no"><div><b>Bill up to ' + esc(dayName(lastNo.upto)) + ' not approved</b><small>Muto\'s: ' + esc(lastNo.why || '') + '</small></div></div>' : '') +
      bills.filter(b => b.status === 'cancelled' && (!done[0] || b.cancelled_at > done[0].made_at)).slice(0, 1).map(b => '<div class="bwait no"><div><b>Bill ' + b.no + ' cancelled</b><small>Muto\'s: ' + esc(b.cancel_why || '') + ' · its shoots are back in "not billed yet"</small></div></div>').join('');
    $('bl-rows').innerHTML = rows.map(r => {
      const amt = (r.kind === 'shoot' && r.rate == null) ? '—' : (r.amt < 0 ? '−' + inr(-r.amt) : inr(r.amt));
      if (r.kind === 'rent') return '<div class="brow bexp brent" data-brow="' + esc(r.k) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>Gear rent' + (r.rate ? ' · ' + (r.u > 1 ? r.u + ' × ' : '') + inr(r.rate) + '/day' : ' · rent not set yet') + '</span></div><div class="ba">' + amt + '</div><span class="bm" aria-hidden="true"></span></div>';
      if (r.kind === 'exp') return '<div class="brow bexp" data-brow="' + esc(r.k) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>Expense</span></div><div class="ba">' + amt + '</div><span class="bm" aria-hidden="true"></span></div>';
      if (r.kind === 'adj') return '<div class="brow badj" data-brow="' + esc(r.k) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>' + (r.gone ? 'Billed before, now taken off' : 'Billed ' + inr(r.was) + ', now ' + inr(r.now)) + '</span></div><div class="ba">' + amt + '</div><span class="bm" aria-hidden="true"></span></div>';
      const rq = pend.filter(q => q.event_id === r.id);
      const type = (r.full ? 'Full' + (r.made ? ' (made full)' : '') : 'Short' + (r.madeShort ? ' (made short)' : '')) + (r.extra ? ' + ' + r.extra + ' short' : '') + (r.manual ? " · amount set by Muto's" : '');
      return '<div class="brow" data-brow="' + esc(r.k) + '"><div class="bd">' + esc(dayName(r.date)) + '</div><div class="bn"><b>' + esc(r.shoot) + '</b><span>' + esc([r.slot, r.role, type].filter(Boolean).join(' · ')) + '</span>' +
        rq.map(q => '<span class="pill wait">' + esc(KIND[q.kind]) + (o.viewOnly() ? '' : ' <button type="button" class="bx" data-bw="' + esc(q.id) + '" aria-label="Cancel this request">✕</button>') + '</span>').join('') + '</div><div class="ba">' + amt + '</div>' +
        (r.date <= t ? '<button type="button" class="bm" data-bm="' + esc(r.k) + '" aria-label="Correct ' + esc(r.shoot) + '">⋯</button>' : '<span class="bm" aria-hidden="true"></span>') + '</div>';
    }).join('') || '<div class="empty">Nothing waiting to be billed.</div>';
    $('bl-bills-h').hidden = !done.length;
    $('bl-bills').innerHTML = done.map(b => '<details class="bbill"><summary><div><b>Bill ' + b.no + ' · ' + inr(b.total) + '</b><small>Up to ' + esc(dayName(b.upto)) + ' · ' + (b.lines || []).length + ' lines</small></div><span class="pill ' + (dueOf(b) ? 'wait' : 'ok') + '">' + (dueOf(b) ? inr(dueOf(b)) + ' due' : 'Paid') + '</span></summary>' +
      '<div class="bparts">' + partsOf(b).map((x, i) => '<div class="' + (x.paid ? 'paid' : '') + '"><span>' + ['1st', '2nd', '3rd'][i] + ' · ' + x.pct + '%</span><b>' + inr(x.amt) + '</b><em>' + (x.paid ? '✓ Paid' : 'Not paid yet') + '</em></div>').join('') + '</div>' +
      (b.lines || []).map(l => '<div class="bline"><span>' + esc(dayName(l.date)) + ' · ' + esc(l.shoot) + ' <small>' + esc(lineType(l)) + '</small></span><span>' + (l.amt < 0 ? '−' + inr(-l.amt) : inr(l.amt)) + '</span></div>').join('') + '</details>').join('');
    $('bl-rq-h').hidden = !reqs.length;
    $('bl-rq').innerHTML = reqs.map(q => {
      const [l, k] = STP[q.status] || ['', ''], ev = rows.find(r => r.id === q.event_id) || {};
      const what = KIND[q.kind] + (q.kind === 'expense' ? ' · ' + (EXP[q.exp_what] || 'Other') + ' · ' + inr(q.amount) : '') + (q.kind === 'switch' && q.other_name ? ': ' + q.other_name : '') + (q.kind === 'add' ? ': ' + (q.ev_name || ev.shoot || 'shoot') : '');
      const sub = q.kind === 'expense' ? (q.ev_date ? dayName(q.ev_date) : '') + (q.ev_name ? ' · ' + q.ev_name : '') : (q.kind === 'add' ? (q.ev_date ? dayName(q.ev_date) : '') + (q.other_name ? ' · instead of ' + q.other_name : '') : [ev.shoot, q.ev_date ? dayName(q.ev_date) : ''].filter(Boolean).join(' · '));
      return '<div class="brq"><div><b>' + esc(what) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + (q.note ? '<small>“' + esc(q.note) + '”</small>' : '') + (q.why ? '<small>Muto\'s: ' + esc(q.why) + '</small>' : '') + '<small>' + esc(stamp(q.created_at)) + '</small></div>' +
        '<span class="pill ' + k + '">' + esc(l) + '</span>' + (q.status === 'pending' && !o.viewOnly() ? '<button type="button" class="linkbtn" data-bw="' + esc(q.id) + '">Cancel request</button>' : '') + '</div>';
    }).join('');
    $('bl-rows').querySelectorAll('[data-bm]').forEach(x => x.addEventListener('click', () => rowMenu(rows.find(r => r.k === x.dataset.bm))));
    // a team member cancels his own waiting request: on the shoot row (✕) or in the list (24 Dec 2026, Ravi)
    document.querySelectorAll('#bl-rq [data-bw], #bl-rows [data-bw]').forEach(x => x.addEventListener('click', async e => { e.stopPropagation(); if (await call('bill_request_withdraw', { p_id: x.dataset.bw })) toast('Request cancelled.'); }));
    const wd = $('bl-wd'); if (wd) wd.addEventListener('click', async () => { if (await call('pay_bill_withdraw', { p_id: waiting.id })) toast('Bill withdrawn.'); });
  }
  // "Make my bill": everything not billed yet up to the day he picks (never the future); Muto's approves, the rest goes on the next bill
  function makeBill() {
    if (o.viewOnly()) { toast('Preview only.'); return; }
    const rows = billOf().unbilled || [], t = today();
    const bg = sheet('<h3>Make my bill</h3>' +
      '<label class="bfield"><span>Up to</span><input type="date" class="in" id="mb-d" max="' + t + '" value="' + t + '"></label>' +
      '<div id="mb-sum" class="bmsum"></div>' +
      '<label class="bfield"><span>Note <span class="hint">(optional)</span></span><input class="in" id="mb-n" maxlength="300"></label>' +
      '<button type="button" class="pillbtn" id="mb-go" style="margin-top:12px;width:100%">Send bill to Muto\'s</button><button type="button" class="pillbtn light" data-x style="margin-top:8px;width:100%">Cancel</button>');
    const q = s => bg.querySelector(s);
    const pick = () => { const d = q('#mb-d').value || t; return rows.filter(r => r.date <= d); };
    const draw = () => { const l = pick(), tot = l.reduce((n, r) => n + (r.amt || 0), 0), miss = l.some(r => r.kind === 'shoot' && r.rate == null);
      q('#mb-sum').innerHTML = l.length ? '<div class="bline"><span>' + l.filter(r => r.kind === 'shoot').length + ' shoots' + (l.some(r => r.kind === 'exp') ? ' · ' + l.filter(r => r.kind === 'exp').length + ' expenses' : '') + (l.some(r => r.kind === 'rent') ? ' · ' + l.filter(r => r.kind === 'rent').length + ' gear rent days' : '') + (l.some(r => r.kind === 'adj') ? ' · ' + l.filter(r => r.kind === 'adj').length + ' corrections' : '') + '</span><b>' + inr(tot) + '</b></div><small class="sub">Paid in 3 parts: 50% · 25% · 25%</small>' + (miss ? '<small class="sub">Some rates are not set yet: Muto\'s fills them before approving.</small>' : '') : '<p class="empty">Nothing to bill up to this date.</p>';
      return { l, tot }; };
    q('#mb-d').addEventListener('change', draw); draw();
    q('#mb-go').addEventListener('click', async () => {
      const d = q('#mb-d').value, x = draw();
      if (!d) { fail(bg, 'Pick the last date of the bill.'); return; }
      if (d > t) { fail(bg, 'A bill can only go up to today.'); return; }
      if (!x.l.length) { fail(bg, 'Nothing to bill up to this date.'); return; }
      if (await call('pay_bill_make', { p_key: null, p_name: (o.getRow() && o.getRow().name) || me.name, p_upto: d, p_total: x.tot, p_note: q('#mb-n').value.trim() || null }, bg)) toast('Bill sent to Muto\'s.');
    });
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
    const rows = (billOf().unbilled || []).filter(r => r.kind === 'shoot');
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
  $('bl-make').addEventListener('click', makeBill);
  return { render };
};
