// Muto's app · one employee's attendance profile (12 Nov 2026, Ravi: "How to see attendance profile of an employee?").
// MutosAttProfile.open({ c, emp, shoots, month?, day?, owner?, fix?, onFix?, canPay?, isAdmin?, me?, onPaid? }) opens a full-screen sheet (owner + accountant, attendance.html):
// month summary, colour calendar (tap a day: in / lunch / out and corrections), habits over 3 months, requests and advances,
// payslips and the salary sheet from before the app. MutosAttProfile.summaryHtml(calc, emp) is also used on the employee's own Month tab.
// Reads only what RLS already allows (payroll roles read everyone; an employee reads their own rows). Needs payroll.js + att-data.js.
(function () {
  const A = () => window.MutosAtt, P = () => window.MutosPay;
  const esc = s => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
  const dn = d => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  const KIND = { in: 'Check-in', lunch_out: 'Lunch out', lunch_in: 'Back from lunch', out: 'Check-out' };

  // counts for one month (from MutosPay.monthCalc) → [label, value, tone]
  function counts(calc, emp) {
    const n = st => calc.days.filter(r => st.includes(r.status)).length;
    const leaveUsed = calc.days.filter(r => r.status === 'leave_paid' || r.status === 'leave').reduce((s, r) => s + (/^Half-day/.test(r.label || '') ? 0.5 : 1), 0);
    const paidUsed = calc.days.filter(r => r.status === 'leave_paid').reduce((s, r) => s + (/^Half-day/.test(r.label || '') ? 0.5 : 1), 0);
    const pl = Number(emp.paid_leave || 0);
    return [
      ['Present', n(['present', 'open']), 'ok'], ['Late', calc.lates, calc.lates >= 3 ? 'bad' : calc.lates ? 'wait' : 'ok'], ['Half days', n(['half']), n(['half']) ? 'wait' : 'ok'],
      ['Short days', n(['short']), 'mute'], ['Leave', leaveUsed, 'mute'], ['Paid leave left', calc.bank ? 'sick ' + calc.bank.sick + ' · paid ' + calc.bank.paid : pl ? Math.max(0, pl - paidUsed) + ' of ' + pl : 'none', 'mute'],
      ['Leaves this year', calc.bank ? calc.bank.used + (calc.bank.long ? ' · long leave taken' : '') : '', calc.bank && calc.bank.long > 1 ? 'bad' : 'mute'], ['Double cut', calc.cuts || 0, 'bad'],
      ['Office + shoot', n(['shoot_office']), 'ok'], ['Shoot days', n(['shoot', 'shoot_paid', 'shoot_office']), 'mute'], ['Absent', n(['absent']), n(['absent']) ? 'bad' : 'ok'], ['No check-out', n(['missing']), n(['missing']) ? 'bad' : 'ok']
    ].filter(x => x[0] === 'Present' || x[0] === 'Late' || x[0] === 'Absent' || x[0] === 'Paid leave left' || (x[0] === 'Leaves this year' && calc.bank) || (typeof x[1] === 'number' ? x[1] > 0 : x[1] !== ''));
  }
  const TONE = { ok: ['#dcebe6', '#1f4d43'], wait: ['#f2dfa7', '#5c4410'], bad: ['#fbe2dc', '#7a2d1e'], mute: ['#efe4d6', '#2a1e22'] };
  function summaryHtml(calc, emp) {
    return '<div class="ap-sum" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;margin-top:10px">' +
      counts(calc, emp).map(([k, v, t]) => '<div style="background:' + TONE[t][0] + ';color:' + TONE[t][1] + ';border-radius:14px;padding:8px 10px"><b style="display:block;font-size:20px;line-height:1.2">' + esc(v) + '</b><span style="font-size:11.5px">' + esc(k) + '</span></div>').join('') +
      '</div>' + (calc.lateCut ? '<p class="sub" style="margin:6px 0 0">' + calc.lateCut + ' day cut for late marks (every 3rd late = ½ day).</p>' : '');
  }

  // average first check-in (minutes after midnight, India time) on office days
  function avgIn(d, email) {
    const first = new Map();
    d.punches.filter(p => p.email === email && p.kind === 'in').forEach(p => { const m = P().istMin(p.at); if (!first.has(p.day) || m < first.get(p.day)) first.set(p.day, m); });
    const v = [...first.values()]; return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
  }

  function open(o) {
    const { c, emp } = o, shoots = o.shoots || [], today = A().todayIST();
    let month = o.day ? A().monthOf(o.day) : (o.month || A().monthOf(today)), sel = o.day || null, d = null, calc = null, fixing = !!(o.fix && o.day && o.owner);
    const bg = document.createElement('div'); bg.className = 'ap-bg'; bg.id = 'att-profile';
    bg.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(42,30,34,.45);display:flex;justify-content:center;align-items:flex-end';
    bg.innerHTML = '<div class="ap" role="dialog" aria-modal="true" aria-label="Attendance of ' + esc(emp.name) + '" style="background:var(--bg,#fbf6f2);width:100%;max-width:680px;max-height:96vh;overflow:auto;border-radius:24px 24px 0 0;padding:18px 16px max(20px,env(safe-area-inset-bottom))"></div>';
    document.body.appendChild(bg);
    const box = bg.querySelector('.ap');
    const close = () => { bg.remove(); document.removeEventListener('keydown', key); };
    const key = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    bg.addEventListener('click', e => { if (e.target === bg) close(); });

    const head = () => '<div style="display:flex;align-items:center;gap:10px"><span class="avatar soft" style="flex:none">' + esc((emp.name || '?').trim().charAt(0).toUpperCase()) + '</span><div style="flex:1;min-width:0"><h3 style="margin:0;font-size:20px">' + esc(emp.name) + '</h3><div class="sub" style="font-size:12.5px">' +
      esc([A().t12(emp.start_time) + ' start', 'off ' + A().WEEK[emp.weekly_off], A().rs(emp.monthly_salary) + '/month', emp.person_key ? 'also shoots (Type ' + emp.shoot_type + ')' : 'office only', emp.joined ? 'joined ' + dn(emp.joined) : '', emp.active ? '' : 'left'].filter(Boolean).join(' · ')) +
      '</div></div><button type="button" class="roundbtn" id="ap-close" aria-label="Close" style="flex:none;font-size:18px">✕</button></div>';

    async function load() {
      box.innerHTML = head() + '<p class="sub" style="margin-top:14px">Loading…</p>'; wire();
      try { d = await A().loadMonth(c, month, [emp.email]); }
      catch (e) { box.innerHTML = head() + '<p class="err">Could not load: ' + esc(e.message) + '</p>'; wire(); return; }
      calc = A().calcFor(emp, d, shoots, { upto: month === A().monthOf(today) ? today : null });
      draw(); habits(); extras(); paid();
      if (fixing) { fixForm(); box.querySelector('#ap-day').scrollIntoView({ block: 'nearest' }); }
    }
    function wire() { const x = box.querySelector('#ap-close'); if (x) x.addEventListener('click', close); }

    function draw() {
      const first = new Date(month + '-01T00:00:00Z').getUTCDay(), offset = (first + 6) % 7;
      let cal = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(x => '<span style="font-size:11px;color:var(--muted);text-align:center">' + x + '</span>').join('') + '<span></span>'.repeat(offset);
      P().monthDays(month).forEach(day => {
        const r = calc.days.find(x => x.date === day), s = r ? (A().STATUS[r.status] || ['', '#fff', '#000']) : ['', 'rgba(255,255,255,.5)', '#b9aaae'];
        const fixed = d.punches.some(p => p.email === emp.email && p.day === day && p.by_fix);
        cal += '<button type="button" data-d="' + day + '" title="' + esc(r ? s[0] : '') + '" style="border:0;border-radius:12px;min-height:46px;padding:4px 0;font:700 14px var(--font-body);cursor:pointer;box-shadow:var(--shadow);position:relative;background:' + s[1] + ';color:' + s[2] + (sel === day ? ';outline:2px solid var(--ink)' : '') + '">' + Number(day.slice(8)) +
          '<small style="display:block;font-size:9px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:0 2px">' + esc(r ? s[0] : '') + '</small>' + (fixed ? '<span title="corrected" style="position:absolute;top:3px;right:5px;font-size:9px">✎</span>' : '') + '</button>';
      });
      const used = new Set(calc.days.map(x => x.status));
      const r = sel && calc.days.find(x => x.date === sel);
      const taps = sel ? d.punches.filter(p => p.email === emp.email && p.day === sel).sort((a, b) => a.at.localeCompare(b.at)) : [];
      box.innerHTML = head() +
        '<div class="sechead" style="margin-top:14px"><button type="button" class="allbtn" id="ap-prev" aria-label="Previous month">‹</button><h2 id="ap-month">' + esc(A().monthLabel(month)) + '</h2><button type="button" class="allbtn" id="ap-next" aria-label="Next month"' + (month >= A().monthOf(today) ? ' disabled' : '') + '>›</button></div>' +
        summaryHtml(calc, emp) +
        '<div style="display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:5px;margin-top:12px" id="ap-cal">' + cal + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">' + Object.entries(A().STATUS).filter(([k]) => used.has(k)).map(([, s]) => '<span style="font-size:11px;border-radius:999px;padding:3px 9px;background:' + s[1] + ';color:' + s[2] + '">' + esc(s[0]) + '</span>').join('') + '</div>' +
        '<div id="ap-day" style="margin-top:12px">' + (r ? '<div class="card" style="background:var(--surface);border-radius:16px;padding:12px 14px;box-shadow:var(--shadow)"><b>' + esc(r.day + ' · ' + (r.label || '')) + '</b>' + (r.note ? '<div class="sub" style="font-size:12.5px">' + esc(r.note) + '</div>' : '') +
          (taps.length ? '<div style="margin-top:6px;font-size:13.5px;line-height:1.7">' + taps.map(p => esc(KIND[p.kind] || p.kind) + ' <b>' + esc(P().fmtT(P().istMin(p.at))) + '</b>' + (p.by_fix ? ' <span class="pill mute" style="font-size:11px">corrected</span>' : '') + (p.flag ? ' <span class="pill mute" style="font-size:11px">' + esc(String(p.flag).replace(/_/g, ' ')) + '</span>' : '')).join('<br>') + '</div>' : '<div class="sub" style="font-size:12.5px">No taps this day.</div>') +
          (r.marked || r.relief ? '<div class="ans ok" id="ap-markinfo" style="margin:8px 0 0;font-size:13px">' + (r.marked ? 'Marked by <b>' + esc(r.marked.by) + '</b> (was ' + esc(r.marked.was || '—') + ')' : 'Relief by <b>' + esc(r.relief.by) + '</b>') + ' · ' + esc((r.marked || r.relief).why) + '</div>' : '') +
          (o.owner && sel <= today ? '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px"><button type="button" class="chip" id="ap-fix">✎ Correct times</button>' + (r.status !== 'before' ? '<button type="button" class="chip" id="ap-mark">◐ Mark day</button>' : '') + '</div>' : '') + '</div>' : '<p class="sub">Tap a day to see the check-in, lunch and check-out times.</p>') + '</div>' +
        '<div class="sechead" style="margin-top:18px"><h2>Habits · last 3 months</h2></div><div id="ap-habits"><p class="sub">Loading…</p></div>' +
        '<div class="sechead" style="margin-top:18px"><h2>Requests</h2></div><div id="ap-req">' + reqHtml() + '</div>' +
        '<div class="sechead" style="margin-top:18px"><h2>Payslips</h2></div><div id="ap-slips"><p class="sub">Loading…</p></div>' +
        '<div class="sechead" style="margin-top:18px"><h2>Salary paid</h2>' + (o.canPay ? '<button type="button" class="allbtn" id="ap-pay">＋ Mark salary paid</button>' : '') + '</div><div id="ap-paid"><p class="sub">Loading…</p></div>';
      wire();
      box.querySelector('#ap-prev').addEventListener('click', () => { month = A().shiftMonth(month, -1); sel = null; load(); });
      box.querySelector('#ap-next').addEventListener('click', () => { if (month < A().monthOf(today)) { month = A().shiftMonth(month, 1); sel = null; load(); } });
      if (box.querySelector('#ap-fix')) box.querySelector('#ap-fix').addEventListener('click', fixForm);
      if (box.querySelector('#ap-mark')) box.querySelector('#ap-mark').addEventListener('click', markForm);
      if (box.querySelector('#ap-pay')) box.querySelector('#ap-pay').addEventListener('click', () => payForm());
      box.querySelectorAll('#ap-cal [data-d]').forEach(b => b.addEventListener('click', () => { sel = b.dataset.d; fixing = false; redraw(); box.querySelector('#ap-day').scrollIntoView({ block: 'nearest' }); }));
    }

    // redraw the top part, keeping the sections that are read separately
    function redraw() {
      const keep = ['#ap-habits', '#ap-slips', '#ap-paid'].map(q => [q, (box.querySelector(q) || {}).innerHTML]);
      draw(); keep.forEach(([q, h]) => { const x = box.querySelector(q); if (x && h != null) x.innerHTML = h; }); wirePaid();
    }

    // Salary paid (15 Dec 2026, supabase/066_salary_paid.sql): payments per month against the payslip's "to pay";
    // admin / manager add (o.canPay), the admin or whoever added it (same day) removes with a reason.
    let pays = [], slipNet = {}, payErr = null;
    const MODES = { bank: 'Bank', upi: 'UPI', cash: 'Cash', cheque: 'Cheque', other: 'Other' };
    const live = m => pays.filter(p => p.month === m && !p.cancelled_at);
    const paidOf = m => live(m).reduce((t, p) => t + Number(p.amount), 0);
    async function paid() {
      const [pr, sr] = await Promise.all([c.from('salary_payments').select('*').eq('email', emp.email).order('paid_on', { ascending: false }), c.from('payslips').select('month, data').eq('email', emp.email)]);
      payErr = pr.error ? pr.error.message : null; pays = pr.data || []; slipNet = {}; (sr.data || []).forEach(x => { slipNet[x.month] = Number(x.data && x.data.net) || 0; });
      paidHtml();
    }
    function paidHtml() {
      const el = box.querySelector('#ap-paid'); if (!el) return;
      if (payErr) { el.innerHTML = o.canPay ? '<p class="sub">' + (/salary_payments|does not exist|schema cache/i.test(payErr) ? 'Run 066_salary_paid.sql in Supabase first.' : esc(payErr)) + '</p>' : '<p class="sub">Not available yet.</p>'; return; }
      const months = [...new Set(Object.keys(slipNet).concat(pays.map(p => p.month)))].sort().reverse().slice(0, 12);
      if (!months.length) { el.innerHTML = '<div class="empty">No salary marked paid yet.</div>'; wirePaid(); return; }
      el.innerHTML = months.map(m => {
        const due = slipNet[m], got = paidOf(m), left = due != null ? Math.round(due - got) : null;
        const st = due == null ? (got ? ['ok', 'Paid ' + A().rs(got) + ' (month not locked yet)'] : ['mute', 'Month not locked yet'])
          : left <= 0 ? ['ok', left < 0 ? 'Paid · ' + A().rs(-left) + ' more than the payslip' : 'Paid'] : got > 0 ? ['wait', 'Part paid · ' + A().rs(left) + ' left'] : ['no', 'Not paid'];
        const lines = pays.filter(p => p.month === m).map(p => {
          const off = !!p.cancelled_at, mayX = !off && o.canPay && (o.isAdmin || (p.by_email === o.me && Date.now() - Date.parse(p.created_at) < 864e5));
          return '<div class="ap-pl" data-pid="' + p.id + '" style="display:flex;justify-content:space-between;gap:8px;align-items:center;font-size:13px;padding:5px 0;border-top:1px dashed var(--sand)' + (off ? ';opacity:.55;text-decoration:line-through' : '') + '"><span><b>' + A().rs(p.amount) + '</b> · ' + esc(dn(p.paid_on)) + ' · ' + esc(MODES[p.mode] || p.mode) + (p.ref ? ' · ' + esc(p.ref) : '') + (p.note ? '<br><span class="sub" style="font-size:12px">' + esc(p.note) + '</span>' : '') + (off ? '<br><span class="sub" style="font-size:12px;text-decoration:none">removed: ' + esc(p.cancel_why || '') + '</span>' : '') + '</span>' +
            (mayX ? '<button type="button" class="chip" data-pcx="' + p.id + '" aria-label="Remove this payment">Remove</button>' : '') + '</div>';
        }).join('');
        return '<div class="card ap-pm" data-pm="' + m + '" style="background:var(--surface);border-radius:14px;padding:10px 12px;margin:6px 0;box-shadow:var(--shadow)"><div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><span><b>' + esc(A().monthLabel(m)) + '</b>' + (due != null ? '<br><span class="sub" style="font-size:12px">To pay ' + A().rs(due) + (got ? ' · paid ' + A().rs(got) : '') + '</span>' : '') + '</span><span style="display:flex;gap:6px;align-items:center"><span class="pill ' + st[0] + '">' + esc(st[1]) + '</span>' +
          (o.canPay && (left == null || left > 0) ? '<button type="button" class="chip yes" data-pmark="' + m + '">Mark paid</button>' : '') + '</span></div>' + lines + '</div>';
      }).join('');
      wirePaid();
    }
    function wirePaid() {
      const el = box.querySelector('#ap-paid'); if (!el) return;
      el.querySelectorAll('[data-pmark]').forEach(b => b.onclick = () => payForm(b.dataset.pmark));
      el.querySelectorAll('[data-pcx]').forEach(b => b.onclick = async () => {
        const why = prompt('Why remove this payment? (kept in the log)', ''); if (why == null) return;
        const { data: r, error } = await c.rpc('salary_paid_cancel', { p_id: b.dataset.pcx, p_why: why });
        const msg = error ? error.message : r && r.error; if (msg) { alert(msg); return; }
        await paid(); if (o.onPaid) o.onPaid();
      });
      const add = box.querySelector('#ap-pay'); if (add) add.onclick = () => payForm();
    }
    function payForm(m) {
      const el = box.querySelector('#ap-paid'); if (!el) return;
      const opts = [...new Set(Object.keys(slipNet).concat([A().shiftMonth(A().monthOf(today), -1), A().monthOf(today)]))].sort().reverse().slice(0, 14);
      if (!m) m = opts.find(x => slipNet[x] != null && slipNet[x] - paidOf(x) > 0.5) || A().shiftMonth(A().monthOf(today), -1);
      const left = mm => slipNet[mm] != null ? Math.max(0, Math.round(slipNet[mm] - paidOf(mm))) : '';
      el.insertAdjacentHTML('afterbegin', '<div class="card" id="app-form" style="background:var(--surface);border-radius:16px;padding:12px 14px;margin:6px 0;box-shadow:var(--shadow)"><b>Mark ' + esc(emp.name) + '\'s salary paid</b>' +
        '<div class="form-grid" style="margin-top:8px"><label>Salary of<select class="in" id="app-m">' + opts.map(x => '<option value="' + x + '"' + (x === m ? ' selected' : '') + '>' + esc(A().monthLabel(x)) + (slipNet[x] != null ? ' · to pay ' + A().rs(slipNet[x] - paidOf(x)) : '') + '</option>').join('') + '</select></label>' +
        '<label>Amount ₹<input class="in" id="app-amt" inputmode="decimal" value="' + left(m) + '"></label>' +
        '<label>Paid on<input class="in" type="date" id="app-d" value="' + today + '" max="' + today + '"></label></div>' +
        '<div class="seg" id="app-mode" role="group" aria-label="How it was paid" style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">' + Object.entries(MODES).map(([k, v], i) => '<button type="button" class="chip' + (i === 0 ? ' yes' : '') + '" data-m="' + k + '" aria-pressed="' + (i === 0) + '">' + v + '</button>').join('') + '</div>' +
        '<div class="form-grid" style="margin-top:8px"><label>UTR / reference<input class="in" id="app-ref" maxlength="80" placeholder="optional"></label><label>Note<input class="in" id="app-note" maxlength="200" placeholder="optional"></label></div>' +
        '<div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn primary small" id="app-go">Mark paid</button><button type="button" class="chip" id="app-x">Cancel</button></div><p class="err" id="app-err" hidden></p></div>');
      const f = el.querySelector('#app-form'); let mode = 'bank';
      f.querySelector('#app-m').onchange = e => { f.querySelector('#app-amt').value = left(e.target.value); };
      f.querySelectorAll('#app-mode [data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; f.querySelectorAll('#app-mode [data-m]').forEach(x => { const on = x === b; x.classList.toggle('yes', on); x.setAttribute('aria-pressed', on); }); });
      f.querySelector('#app-x').onclick = () => f.remove();
      f.querySelector('#app-go').onclick = async () => {
        const err = t => { const x = f.querySelector('#app-err'); x.textContent = t; x.hidden = !t; };
        const amt = Number(String(f.querySelector('#app-amt').value).replace(/[,₹\s]/g, ''));
        if (!(amt > 0)) return err('Enter the amount paid.');
        const btn = f.querySelector('#app-go'); btn.disabled = true;
        const { data: r, error } = await c.rpc('salary_paid_add', { p_email: emp.email, p_month: f.querySelector('#app-m').value, p_amount: amt, p_paid_on: f.querySelector('#app-d').value, p_mode: mode, p_ref: f.querySelector('#app-ref').value, p_note: f.querySelector('#app-note').value });
        btn.disabled = false;
        const msg = error ? (/salary_paid_add|does not exist|schema cache/i.test(error.message) ? 'Run 066_salary_paid.sql in Supabase first.' : error.message) : r && r.error;
        if (msg) return err(msg);
        await paid(); if (o.onPaid) o.onPaid();
      };
      f.scrollIntoView({ block: 'nearest' });
    }

    // the admin corrects the day himself (15 Dec 2026, supabase/064_att_fix_day.sql): each entry gets a time or is removed,
    // a reason is required, and it is saved as a correction ("corrected", ✎ on the calendar) + one attendance-log line.
    const hhmm = m => m == null ? '' : String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(Math.round(m % 60)).padStart(2, '0');
    function nowOf(kind) {   // the time that counts now (same rule as payroll.js officeDay)
      const p = d.punches.filter(x => x.email === emp.email && x.day === sel && x.kind === kind).sort((a, b) => a.at.localeCompare(b.at));
      if (!p.length) return ''; const fx = p.filter(x => x.by_fix);
      return hhmm(P().istMin((fx.length ? fx[fx.length - 1] : kind === 'out' ? p[p.length - 1] : p[0]).at));
    }
    // '14:30' → '2:30'; and back: '2:30' + pm → '14:30', '6:32 pm' / '18:32' / '6.32' / '1830' / '7' all work; '' = cleared; null = not a time
    const to12 = v => { if (!v) return ''; const h = Number(v.slice(0, 2)), m = v.slice(3, 5); return (h % 12 || 12) + ':' + m; };
    function to24(text, ap) {
      const t = String(text || '').trim().toLowerCase(); if (!t) return '';
      const mm = t.match(/^(\d{1,2})(?:[:.\s]?(\d{2}))?\s*(a\.?m?\.?|p\.?m?\.?)?$/); if (!mm) return null;
      let h = Number(mm[1]); const m = Number(mm[2] || 0); if (m > 59 || h > 23) return null;
      const side = mm[3] ? (mm[3][0] === 'p' ? 'pm' : 'am') : (h >= 13 || h === 0 ? null : ap);
      if (side === 'pm' && h < 12) h += 12; else if (side === 'am' && h === 12) h = 0;
      return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0');
    }
    function fixForm() {
      const el = box.querySelector('#ap-day'); if (!el || !sel) return; fixing = true;
      const was = {}; Object.keys(KIND).forEach(k => { was[k] = nowOf(k); });
      el.innerHTML = '<div class="card" id="ap-fixform" style="background:var(--surface);border-radius:16px;padding:12px 14px;box-shadow:var(--shadow)"><b>Correct ' + esc(dn(sel)) + '</b>' +
        '<p class="sub" style="font-size:12.5px;margin:4px 0 8px">Change a time, or clear it if it should not be there (e.g. a lunch break tapped by mistake). ' + esc(emp.name) + ' will see it marked "corrected".</p>' +
        // 15 Dec 2026 (Ravi's screenshot: "Nothing changed"): the browser's own time box stays EMPTY until AM/PM is picked too, so a
        // typed 10:02 was never seen. Now a plain box ("10:02", "6:32 pm", "18:32") + an AM / PM switch that typing a pm / 24-hour time sets.
        Object.keys(KIND).map(k => { const v = to12(was[k]), ap = was[k] ? (Number(was[k].slice(0, 2)) >= 12 ? 'pm' : 'am') : (k === 'in' ? 'am' : 'pm');
          return '<div class="apf-row" style="display:flex;align-items:center;gap:8px;margin:6px 0"><label for="apf-' + k + '" style="flex:0 0 128px;font-size:14px">' + esc(KIND[k]) + '</label>' +
          '<input class="in" id="apf-' + k + '" data-k="' + k + '" data-ap="' + ap + '" value="' + v + '" inputmode="numeric" autocomplete="off" data-nosuggest placeholder="e.g. ' + (k === 'in' ? '10:00' : k === 'out' ? '7:30' : k === 'lunch_out' ? '2:00' : '2:30') + '" style="flex:1;min-width:0">' +
          '<span class="apf-ap" role="group" aria-label="AM or PM" style="display:inline-flex;border-radius:999px;background:var(--sand);padding:2px">' + ['am', 'pm'].map(x => '<button type="button" data-ap="' + x + '" data-for="' + k + '" aria-pressed="' + (x === ap) + '" style="border:0;border-radius:999px;padding:6px 10px;font:600 12.5px var(--font-body);cursor:pointer;background:' + (x === ap ? 'var(--ink);color:#fff' : 'transparent;color:var(--ink)') + '">' + x.toUpperCase() + '</button>').join('') + '</span>' +
          '<button type="button" class="chip apf-clr" data-clr="' + k + '" aria-label="Clear ' + esc(KIND[k]) + '">Clear</button></div>'; }).join('') +
        '<p class="sub" style="font-size:12px;margin:2px 0 8px">A check-out earlier than the check-in counts as after midnight.</p>' +
        '<input class="in" id="apf-why" placeholder="Why? e.g. forgot to check out, left at 7:30 pm" maxlength="200" style="width:100%">' +
        '<div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn primary small" id="apf-go">Save correction</button><button type="button" class="chip" id="apf-x">Cancel</button></div>' +
        '<p class="err" id="apf-err" hidden></p></div>';
      const setAp = (k, ap) => { const i = el.querySelector('#apf-' + k); i.dataset.ap = ap; el.querySelectorAll('.apf-ap [data-for="' + k + '"]').forEach(b => { const on = b.dataset.ap === ap; b.setAttribute('aria-pressed', on); b.style.background = on ? 'var(--ink)' : 'transparent'; b.style.color = on ? '#fff' : 'var(--ink)'; }); };
      el.querySelectorAll('.apf-ap [data-ap]').forEach(b => b.addEventListener('click', () => setAp(b.dataset.for, b.dataset.ap)));
      el.querySelectorAll('input[data-k]').forEach(i => i.addEventListener('input', () => { const t = i.value.toLowerCase(); if (/p\.?m?\.?\s*$/.test(t) || /\bp/.test(t)) setAp(i.dataset.k, 'pm'); else if (/a\.?m?\.?\s*$/.test(t)) setAp(i.dataset.k, 'am'); else { const h = Number((t.match(/^\s*(\d{1,2})/) || [])[1]); if (h >= 13 && h <= 23) setAp(i.dataset.k, 'pm'); } }));
      el.querySelectorAll('.apf-clr').forEach(b => b.addEventListener('click', () => { el.querySelector('#apf-' + b.dataset.clr).value = ''; }));
      el.querySelector('#apf-x').addEventListener('click', () => { fixing = false; redraw(); });
      el.querySelector('#apf-go').addEventListener('click', async () => {
        const err = m => { const x = el.querySelector('#apf-err'); x.textContent = m; x.hidden = !m; };
        const set = {}; let bad = null;
        el.querySelectorAll('input[data-k]').forEach(i => { const v = to24(i.value, i.dataset.ap); if (v == null) { bad = bad || i; return; } if (v !== was[i.dataset.k]) set[i.dataset.k] = v; });
        if (bad) { bad.focus(); return err(KIND[bad.dataset.k] + ': write the time like 10:30 or 6:45 pm.'); }
        const why = el.querySelector('#apf-why').value.trim();
        // 15 Dec 2026 (Ravi: "Any problem like such must be told in error instead of saying nothing changed"): say exactly why
        if (!Object.keys(set).length) {
          const kept = Object.keys(KIND).filter(k => was[k]);
          if (!kept.length) { el.querySelector('#apf-in').focus(); return err('All the boxes are empty. Type at least one time (e.g. check-in 10:00 AM), then save.'); }
          return err('These times are already saved for ' + dn(sel) + ': ' + kept.map(k => KIND[k] + ' ' + to12(was[k]) + ' ' + (Number(was[k].slice(0, 2)) >= 12 ? 'PM' : 'AM')).join(' · ') + '. Type a different time or tap Clear on the wrong one, or tap Cancel.');
        }
        if (!why) { el.querySelector('#apf-why').focus(); return err('Write why you are correcting this day.'); }
        const btn = el.querySelector('#apf-go'); btn.disabled = true; btn.textContent = 'Saving…';
        const { data: r, error } = await c.rpc('att_fix_day', { p_email: emp.email, p_day: sel, p_set: set, p_why: why });
        btn.disabled = false; btn.textContent = 'Save correction';
        const msg = error ? (/att_fix_day|does not exist|schema cache/i.test(error.message) ? 'Run 064_att_fix_day.sql in Supabase first.' : error.message) : r && r.error && /^Only the admin can correct/.test(r.error) && !o.isAdmin ? 'Run 065_manager_attendance.sql in Supabase first.' : r && r.error;
        if (msg) return err(msg);
        fixing = false; await load(); if (o.onFix) o.onFix(sel);
        const t = box.querySelector('#ap-day'); if (t) t.insertAdjacentHTML('afterbegin', '<div class="ans ok" style="margin:0 0 8px">✓ Corrected. It is in the attendance log with your name and reason.</div>');
      });
    }

    // 084 (30 Dec 2026, Ravi): mark a day present / half / absent / on shoot / paid leave, or give relief (keeps what it was, paid full)
    function markForm() {
      const el = box.querySelector('#ap-day'), r = sel && calc.days.find(x => x.date === sel); if (!el || !r) return;
      const mk = (d.marks || []).find(m => m.email === emp.email && m.day === sel && !m.cancelled_at);
      const canRelief = !mk && ['late', 'half', 'short', 'missing', 'shoot_office'].includes(r.status) && (r.status === 'late' || r.pay < 1);
      const OPTS = [['present', 'Present'], ['half', 'Half day'], ['absent', 'Absent'], ['shoot', 'On shoot'], ['leave', 'Paid leave']].filter(([k]) => !(mk && mk.set_status === k));
      let pick = null;
      el.innerHTML = '<div class="card" id="ap-markform" style="background:var(--surface);border-radius:16px;padding:12px 14px;box-shadow:var(--shadow)"><b>' + esc(dn(sel)) + '</b>' +
        '<div class="sub" style="font-size:12.5px;margin:2px 0 8px">Now: ' + esc(r.label || '') + '</div>' +
        '<div id="apm-opts" role="radiogroup" style="display:flex;flex-wrap:wrap;gap:6px">' +
          OPTS.map(([k, l]) => '<button type="button" class="chip" role="radio" aria-checked="false" data-mk="' + k + '">' + esc(l) + '</button>').join('') +
          (canRelief ? '<button type="button" class="chip" role="radio" aria-checked="false" data-mk="relief">✓ Relief</button>' : '') +
          (mk ? '<button type="button" class="chip" role="radio" aria-checked="false" data-mk="clear">↺ Back to normal</button>' : '') + '</div>' +
        '<p class="sub" id="apm-hint" style="font-size:12px;margin:8px 0 0" hidden></p>' +
        '<input class="in" id="apm-why" placeholder="Why?" maxlength="200" style="width:100%;margin-top:8px">' +
        '<div style="display:flex;gap:8px;margin-top:10px"><button type="button" class="btn primary small" id="apm-go">Save</button><button type="button" class="chip" id="apm-x">Cancel</button></div>' +
        '<p class="err" id="apm-err" hidden></p></div>';
      const err = m => { const x = el.querySelector('#apm-err'); x.textContent = m; x.hidden = !m; };
      const HINT = { relief: 'Stays "' + (r.label || '') + '", paid as a full day, late not counted.', clear: 'Back to what the check-ins say.', leave: 'Uses paid leave; unpaid if none is left.' };
      el.querySelectorAll('[data-mk]').forEach(b => b.addEventListener('click', () => {
        pick = b.dataset.mk; err('');
        el.querySelectorAll('[data-mk]').forEach(x => { const on = x === b; x.setAttribute('aria-checked', on); x.style.background = on ? 'var(--ink)' : ''; x.style.color = on ? '#fff' : ''; });
        const h = el.querySelector('#apm-hint'); h.textContent = HINT[pick] || ''; h.hidden = !HINT[pick];
      }));
      el.querySelector('#apm-x').addEventListener('click', () => redraw());
      el.querySelector('#apm-go').addEventListener('click', async () => {
        if (!pick) return err('Pick what this day should be.');
        const why = el.querySelector('#apm-why').value.trim(); if (!why) { el.querySelector('#apm-why').focus(); return err('Write why.'); }
        const btn = el.querySelector('#apm-go'); btn.disabled = true; btn.textContent = 'Saving…';
        const { data: res, error } = await c.rpc('att_mark_day', { p_email: emp.email, p_day: sel, p_status: ['relief', 'clear'].includes(pick) ? null : pick, p_relief: pick === 'relief', p_why: why });
        btn.disabled = false; btn.textContent = 'Save';
        const msg = error ? (/att_mark_day|does not exist|schema cache/i.test(error.message) ? 'Run 084_att_day_marks.sql in Supabase first.' : error.message) : res && res.error;
        if (msg) return err(msg);
        await load(); if (o.onFix) o.onFix(sel);
        const t = box.querySelector('#ap-day'); if (t) t.insertAdjacentHTML('afterbegin', '<div class="ans ok" style="margin:0 0 8px">✓ Saved. It is in the attendance log with your name and reason.</div>');
      });
    }

    function reqHtml() {
      const rs = d.requests.filter(r => r.email === emp.email).slice(0, 30);
      if (!rs.length) return '<div class="empty">No requests yet.</div>';
      const adv = rs.filter(r => r.kind === 'advance' && r.status === 'approved' && Number(r.amount) - Number(r.recovered || 0) > 0);
      return (adv.length ? '<div class="ans wait" style="margin:0 0 8px">Advance still to recover: <b>' + A().rs(adv.reduce((s, r) => s + Number(r.amount) - Number(r.recovered || 0), 0)) + '</b> (' + adv.map(r => A().rs(r.per_month) + '/month').join(', ') + ')</div>' : '') +
        rs.map(r => {
          const t = r.kind === 'leave' ? (r.half ? 'Half-day leave ' : 'Leave ') + dn(r.day) + (r.day_to && r.day_to !== r.day ? ' → ' + dn(r.day_to) : '')
            : r.kind === 'fix' ? 'Correction ' + dn(r.day) + ': ' + (KIND[r.fix_kind] || r.fix_kind) + ' at ' + A().t12(r.fix_time)
            : 'Advance ' + A().rs(r.amount) + (r.status === 'approved' ? ' · ' + A().rs(Number(r.amount) - Number(r.recovered || 0)) + ' left' : '');
          return '<div class="card" style="background:var(--surface);border-radius:14px;padding:10px 12px;margin:6px 0;box-shadow:var(--shadow);display:flex;justify-content:space-between;gap:10px;align-items:center"><div><b style="font-size:14px">' + esc(t) + '</b><div class="sub" style="font-size:12px">' + esc([r.reason, 'asked ' + dn(String(r.created_at).slice(0, 10)), r.note ? 'reply: ' + r.note : ''].filter(Boolean).join(' · ')) + '</div></div><span class="pill ' + ({ pending: 'wait', approved: 'ok', declined: 'no' }[r.status] || 'mute') + '">' + esc(r.status) + '</span></div>';
        }).join('');
    }

    async function habits() {
      const months = [0, -1, -2].map(n => A().shiftMonth(month, n));
      try {
        const ds = await Promise.all(months.map(m => m === month ? d : A().loadMonth(c, m, [emp.email])));
        const rows = months.map((m, i) => { const k = A().calcFor(emp, ds[i], shoots, { upto: m === A().monthOf(today) ? today : null }); const av = avgIn(ds[i], emp.email);
          return { m, lates: k.lates, absent: k.days.filter(x => x.status === 'absent').length, missing: k.days.filter(x => x.status === 'missing').length, av, paid: k.paidDays, work: k.workingDays }; });
        const el = box.querySelector('#ap-habits'); if (!el) return;
        const start = P().istMin('2000-01-01T' + String(emp.start_time || '10:00').slice(0, 5) + ':00+05:30');
        el.innerHTML = '<div class="tblwrap" style="margin-top:6px"><table class="tbl" style="width:100%"><thead><tr><th>Month</th><th class="n">Avg check-in</th><th class="n">Late</th><th class="n">Absent</th><th class="n">Paid days</th></tr></thead><tbody>' +
          rows.map(r => '<tr><td>' + esc(A().monthLabel(r.m)) + '</td><td class="n">' + (r.av == null ? '–' : esc(P().fmtT(r.av)) + (r.av - start > 15 ? ' <span style="color:#7a2d1e">●</span>' : '')) + '</td><td class="n">' + r.lates + '</td><td class="n">' + r.absent + (r.missing ? ' <span class="sub">+' + r.missing + ' no out</span>' : '') + '</td><td class="n">' + r.paid + ' / ' + r.work + '</td></tr>').join('') + '</tbody></table></div>' +
          (rows[0].lates > rows[1].lates && rows[1].lates >= rows[2].lates && rows[0].lates >= 2 ? '<p class="sub" style="margin-top:6px">Lates are going up month by month.</p>' : '');
      } catch (e) { const el = box.querySelector('#ap-habits'); if (el) el.innerHTML = '<p class="sub">Could not load: ' + esc(e.message) + '</p>'; }
    }

    async function extras() {
      const el = () => box.querySelector('#ap-slips');
      const { data: slips, error } = await c.from('payslips').select('month, data').eq('email', emp.email).order('month', { ascending: false });
      let hist = [];
      try { const pp = await c.from('people').select('id').eq('email', emp.email).maybeSingle(); if (pp && pp.data) { const h = await c.from('salary_history').select('month, data').eq('person', pp.data.id).order('month', { ascending: false }); hist = h.data || []; } } catch (x) { hist = []; }
      if (!el()) return;
      if (error) { el().innerHTML = '<p class="sub">Could not load payslips.</p>'; return; }
      el().innerHTML = ((slips || []).length ? slips.map(s => '<details class="card" style="background:var(--surface);border-radius:14px;padding:10px 12px;margin:6px 0;box-shadow:var(--shadow)"><summary style="display:flex;justify-content:space-between;gap:10px;cursor:pointer;list-style:none"><b>' + esc(A().monthLabel(s.month)) + '</b><span>Paid days ' + esc(s.data.paidDays) + ' · <b>' + A().rs(s.data.net) + '</b></span></summary>' +
        '<div style="margin-top:6px;font-size:13px">' + (s.data.lines || []).map(([k, v]) => '<div style="display:flex;justify-content:space-between;gap:10px;padding:4px 0;border-bottom:1px dashed var(--sand)"><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>').join('') + '</div></details>').join('') : '<div class="empty">No locked months yet.</div>') +
        (hist.length ? '<div class="sechead" style="margin-top:14px"><h2>Before the app</h2></div>' + hist.map(h => { const x = h.data || {}; return '<div class="card" style="background:var(--surface);border-radius:14px;padding:10px 12px;margin:6px 0;box-shadow:var(--shadow);display:flex;justify-content:space-between;gap:10px"><span><b>' + esc(A().monthLabel(h.month)) + '</b><br><span class="sub" style="font-size:12px">' + esc([x.presents != null ? x.presents + ' present' : '', x.half_days ? x.half_days + ' half day' : '', x.leave ? x.leave + ' leave' : '', x.late ? x.late + ' late' : '', x.status || ''].filter(Boolean).join(' · ')) + '</span></span><b>' + (x.net != null ? A().rs(x.net) : '–') + '</b></div>'; }).join('') : '');
    }

    load();
    return { close };
  }

  window.MutosAttProfile = { open, summaryHtml, counts };
})();
