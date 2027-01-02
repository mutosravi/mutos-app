// Muto's app · salary calculator (same code on the employee page, the admin page and in tests).
// Rules decided by Ravi, 6 Nov 2026: 8 working hours a day (lunch excluded), 45-min lunch with check-out/in,
// 15-min grace, late up to 1 h 30 min (3 lates = ½ day cut; the late minutes are not cut again), half day after that, short days paid by hours,
// weekly off per person, paid leave only for some, holidays paid, working on a holiday when asked = holiday pay + day's pay,
// shoot day: Type A = paid office day (+ later start after an evening shoot), Type B = unpaid office day (office hours paid by the hour).
// From 1 Jan 2027 (Ravi, 2 Jan 2027; months from 2027-01 use these, earlier months the rules above):
// punch in by 10:15 for everyone, 10:16–10:59 = late (the 4th late of a month and every late after it = half day), after 10:59 = half day,
// check-out before the person's own end time (employees.end_time, else start + 8 h 45 min) = half day; 1 paid sick leave a month for
// everyone + the person's paid leave, unused ones carried forward (only approved leave uses them); no yearly total, but leave days in a
// row (a weekly off / holiday in between joins them) = a stretch: 3+ days = a long leave, one a year (a 2nd long leave in the same
// calendar year: every day cut double); days after the 5th of a stretch cut double (sick included) (Ravi, 2 Jan 2027);
// a working day away without approved leave (none, pending or declined) = double cut, never paid.
(function (root) {
  const pad = n => String(n).padStart(2, '0');
  const IST = 330; // minutes ahead of UTC
  // minutes after midnight, India time
  const istMin = iso => { const t = Date.parse(iso) / 60000 + IST; return ((t % 1440) + 1440) % 1440; };
  const hm = s => { const [h, m] = String(s || '0:0').split(':').map(Number); return h * 60 + (m || 0); };
  const fmtT = m => { m = Math.round(m); const h = Math.floor(m / 60) % 24; return ((h % 12) || 12) + ':' + pad(m % 60) + (h < 12 ? ' am' : ' pm'); };
  const fmtH = m => { m = Math.max(0, Math.round(m)); return Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
  const addDay = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const dayName = d => new Date(d + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
  const monthDays = month => { const [y, m] = month.split('-').map(Number); const n = new Date(Date.UTC(y, m, 0)).getUTCDate(); return Array.from({ length: n }, (_, i) => month + '-' + pad(i + 1)); };
  const RULES = { hours: 8, lunch: 45, grace: 15, lateUpto: 90, latesPerHalf: 3 };
  const RULES27 = { from: '2027-01-01', onTime: 10 * 60 + 15, lateUpto: 10 * 60 + 59, lateHalfFrom: 4, sickPerMonth: 1, longFrom: 3, freeDays: 5 };

  // one office day from its check-ins: { hours, inMin, outMin, late, kind: ok|late|half|open|missing, pay }
  function officeDay(list, start, opts) {
    // an approved correction (by_fix) wins over what was tapped: e.g. a check-out tapped by mistake at 2 pm, corrected to 7 pm
    const at = k => { const p = list.filter(x => x.kind === k).sort((a, b) => a.at.localeCompare(b.at)); if (!p.length) return null; const fx = p.filter(x => x.by_fix); return istMin((fx.length ? fx[fx.length - 1] : k === 'out' ? p[p.length - 1] : p[0]).at); };
    const inM = at('in'), outM = at('out'), lo = at('lunch_out'), li = at('lunch_in');
    if (inM == null) return null;
    if (outM == null) return { inMin: inM, kind: opts.isToday ? 'open' : 'missing', hours: 0, pay: 0 };
    const lunch = lo != null && li != null ? Math.max(0, li - lo) : RULES.lunch;
    const worked = Math.max(0, outM - inM - lunch);
    if (opts.v2) { // 2027 rules: on time / late / half by the clock; leaving before one's own end time = half day
      const v = opts.v2, lateBy = inM - v.onTime, early = outM < v.end;
      let kind = lateBy <= 0 ? 'ok' : inM <= v.lateUpto ? 'late' : 'half', why = kind === 'half' ? 'came ' + fmtT(inM) : '';
      if (early) { why = why ? why + ', left ' + fmtT(outM) : 'left ' + fmtT(outM); kind = 'half'; }
      const pay = kind === 'half' ? (worked >= 4 * 60 ? 0.5 : Math.round(worked / (RULES.hours * 60) * 100) / 100)
        : Math.max(0, 1 - Math.max(0, lunch - RULES.lunch) / (RULES.hours * 60)); // only a long lunch is cut, by the minute
      return { inMin: inM, outMin: outM, late: Math.max(0, lateBy), hours: worked / 60, worked, lunchAuto: lo == null, lunch, kind, pay, why, early };
    }
    const late = inM - start, endBy = start + RULES.hours * 60 + RULES.lunch, byHours = worked / (RULES.hours * 60);
    let kind = 'ok', pay;
    if (late <= RULES.grace) pay = Math.min(1, byHours);
    else if (late <= RULES.lateUpto) { kind = 'late'; pay = Math.min(1, (worked + late) / (RULES.hours * 60)); } // the late mark is the penalty for coming late; only leaving early or a long lunch is cut by hours
    else { kind = 'half'; pay = outM >= endBy ? 0.5 : Math.min(0.5, byHours); }
    return { inMin: inM, outMin: outM, late: Math.max(0, late), hours: worked / 60, worked, lunchAuto: lo == null, lunch, kind, pay };
  }

  function monthCalc(o) {
    const emp = o.emp, month = o.month, all = monthDays(month), upto = o.upto || all[all.length - 1], today = o.today || '';
    const settings = o.settings || {}, lateNight = settings.late_night_min == null ? 120 : settings.late_night_min;
    const typeA = emp.shoot_type === 'A';
    const shootOn = new Map(); (o.shoots || []).forEach(s => { if (!shootOn.has(s.date)) shootOn.set(s.date, []); shootOn.get(s.date).push(s); });
    const punchOn = new Map(); (o.punches || []).forEach(p => { if (!punchOn.has(p.day)) punchOn.set(p.day, []); punchOn.get(p.day).push(p); });
    const hol = d => (o.holidays || []).find(h => h.day === d && (!h.only_for || h.only_for.includes(emp.email)));
    const leaveOn = d => (o.leaves || []).find(l => l.status === 'approved' && l.day <= d && (l.day_to || l.day) >= d);
    const isOff = d => new Date(d + 'T00:00:00Z').getUTCDay() === Number(emp.weekly_off);
    // 084 (30 Dec 2026, Ravi): a day marked by hand (present / half / absent / shoot / leave) or given relief (paid full, late not counted)
    const markOn = d => (o.marks || []).filter(m => m.day === d && !m.cancelled_at && (!m.email || m.email === emp.email)).sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0];
    const workingDays = all.filter(d => !isOff(d)).length;
    const daily = workingDays ? Number(emp.monthly_salary || 0) / workingDays : 0;
    let leaveLeft = Number(emp.paid_leave || 0), lates = 0;
    const v2 = month >= RULES27.from.slice(0, 7);
    // 2027: the leave bank (sick + paid, carried forward) and the year's count, replayed from 1 Jan 2027 (or joining) to this month
    const bank = { sick: 0, paid: 0, year: '', used: 0 };
    const addMonth = m => { if (emp.joined && m < emp.joined.slice(0, 7)) return; bank.sick += RULES27.sickPerMonth; bank.paid += Number(emp.paid_leave || 0); };
    // stretches of leave days in a row (weekly off / holiday in between does not break one; a working or shoot day does)
    const overOn = {}, longYear = {};
    if (v2) {
      const leaveAmt = d => { if (isOff(d) || hol(d)) return 0; const mk = markOn(d); if (mk && mk.set_status) return mk.set_status === 'leave' ? 1 : 0; const lv = leaveOn(d); return lv ? (lv.half ? 0.5 : 1) : 0; };
      const last = (o.leaves || []).reduce((m, l) => l.status === 'approved' && (l.day_to || l.day) > m ? (l.day_to || l.day) : m, all[all.length - 1]);
      const stop = last < addDay(all[all.length - 1], 90) ? last : addDay(all[all.length - 1], 90);
      let cur = [];
      const close = () => {
        if (!cur.length) return;
        const n = cur.reduce((t, x) => t + x.a, 0), y = cur[0].d.slice(0, 4);
        let second = false;
        if (n >= RULES27.longFrom) { longYear[y] = (longYear[y] || 0) + 1; second = longYear[y] >= 2; }
        let cum = 0;
        cur.forEach(x => {
          const before = cum; cum += x.a;
          const ov = second ? x.a : Math.max(0, cum - RULES27.freeDays) - Math.max(0, before - RULES27.freeDays);
          if (ov > 0) overOn[x.d] = { a: round2(ov), why: second ? '2nd long leave this year' : 'day ' + Math.ceil(cum) + ' in a row' };
        });
        cur = [];
      };
      for (let d = RULES27.from; d <= stop; d = addDay(d, 1)) {
        if (emp.joined && d < emp.joined) continue;
        const a = leaveAmt(d);
        if (a > 0) cur.push({ d, a });
        else if (!(isOff(d) || hol(d))) close();
      }
      close();
    }
    const useLeave = (d, want, type) => {
      const y = d.slice(0, 4); if (bank.year !== y) { bank.year = y; bank.used = 0; }
      const ov = overOn[d], over = ov ? Math.min(want, ov.a) : 0, within = round2(want - over); bank.used = round2(bank.used + want);
      let paid = 0, fromSick = 0;
      if (type === 'sick') { fromSick = Math.min(within, bank.sick); bank.sick = round2(bank.sick - fromSick); }
      const fromPaid = Math.min(within - fromSick, bank.paid); bank.paid = round2(bank.paid - fromPaid); paid = round2(fromSick + fromPaid);
      return { paid, over, why: ov ? ov.why : '', n: bank.used };
    };
    if (v2) {
      for (let m = RULES27.from.slice(0, 7); m < month; m = addDay(m + '-28', 7).slice(0, 7)) {
        addMonth(m);
        monthDays(m).forEach(d => {
          if ((emp.joined && d < emp.joined) || isOff(d) || hol(d) || shootOn.has(d)) return;
          const mk = markOn(d);
          if (mk && mk.set_status) { if (mk.set_status === 'leave') useLeave(d, 1, 'planned'); return; }
          const lv = leaveOn(d); if (lv) useLeave(d, lv.half ? 0.5 : 1, lv.leave_type || 'planned');
        });
      }
      addMonth(month);
    }
    const reqOn = d => (o.leaves || []).find(l => l.status !== 'approved' && l.day <= d && (l.day_to || l.day) >= d);
    const onTimeFor = shift => ({ onTime: RULES27.onTime + shift, lateUpto: RULES27.lateUpto + shift, end: (emp.end_time ? hm(emp.end_time) : hm(emp.start_time) + RULES.hours * 60 + RULES.lunch) });
    const days = [];
    all.forEach(d => {
      if (d > upto) return;
      const p = punchOn.get(d) || [], sh = shootOn.get(d), h = hol(d), lv = leaveOn(d);
      const prevEvening = (shootOn.get(addDay(d, -1)) || []).some(s => /evening|full/i.test(s.slot || ''));
      const start = hm(emp.start_time) + (typeA && prevEvening ? lateNight : 0);
      const od = officeDay(p, start, { isToday: d === today, v2: v2 ? onTimeFor(typeA && prevEvening ? lateNight : 0) : null });
      const row = { date: d, day: dayName(d), pay: 0, cut: 0, status: '', note: '' };
      if (emp.joined && d < emp.joined) { row.status = 'before'; row.label = 'Before joining'; days.push(row); return; }
      const officePart = cap => od && od.kind !== 'open' && od.kind !== 'missing' ? Math.min(cap, od.worked / (RULES.hours * 60)) : 0;
      if (isOff(d)) { row.status = 'off'; row.label = 'Weekly off' + (sh ? ' · shoot' : '') + (h ? ' · ' + h.name : ''); }
      else if (h) {
        const base = h.half ? 0.5 : 1, asked = (h.ask_in || []).includes(emp.email);
        row.status = 'holiday'; row.label = (h.half ? 'Half-day holiday: ' : 'Holiday: ') + h.name; row.pay = base;
        if (od) {
          if (asked) { const extra = officePart(1); row.pay += extra; row.status = 'holiday_work'; row.note = 'Worked on holiday ' + fmtH(od.worked || 0) + ': +' + round2(extra) + ' day'; }
          else if (h.half) { row.pay += officePart(0.5); row.note = 'Worked the other half: ' + fmtH(od.worked || 0); }
          else row.note = 'Came in without being asked: not paid extra';
        }
      } else if (sh) {
        // came to the office too (e.g. office in the morning, evening shoot): shown as "Office + shoot", never as absent from the office
        // (12 Nov 2026, Ravi). Pay is unchanged: Type A = full paid day, Type B = office hours paid by the hour. No late mark on a shoot day.
        if (od) {
          row.status = 'shoot_office'; row.inAt = fmtT(od.inMin); if (od.outMin != null) row.outAt = fmtT(od.outMin);
          if (od.kind === 'open') { row.pay = typeA ? 1 : 0; row.label = 'In office since ' + fmtT(od.inMin) + ' · shoot today'; }
          else if (od.kind === 'missing') { row.pay = typeA ? 1 : 0; row.label = 'Office + shoot · no check-out'; if (!typeA) row.note = 'Office hours not paid until the check-out is fixed'; }
          else { row.pay = typeA ? 1 : officePart(1); row.hours = od.hours; row.label = 'Office ' + fmtH(od.worked) + ' + shoot'; }
          if (!typeA) row.note = row.note || 'Shoot day: office hours paid by the hour';
        }
        else if (typeA) { row.status = 'shoot_paid'; row.pay = 1; row.label = 'On shoot (paid office day)'; }
        else { row.status = 'shoot'; row.pay = 0; row.label = 'On shoot (unpaid office day)'; }
      } else if (lv && v2) {
        const want = lv.half ? 0.5 : 1, type = lv.leave_type || 'planned', u = useLeave(d, want, type);
        row.leaveType = type; row.emergency = !!lv.emergency; row.pay = u.paid; row.cut = u.over;
        row.status = u.paid ? 'leave_paid' : 'leave';
        row.label = (lv.half ? 'Half-day ' : '') + (type === 'sick' ? 'sick leave' : 'leave') + (u.paid ? ' (paid)' : ' (unpaid)') + (lv.emergency ? ' · emergency' : '');
        if (u.over) { row.label += ' · ' + u.why + ': double cut'; row.over = u.over; }
        row.label = row.label.charAt(0).toUpperCase() + row.label.slice(1);
        if (lv.half && od) { row.pay += officePart(0.5); row.note = 'Worked ' + fmtH(od.worked || 0); }
        else if (lv.half && (!today || d < today)) { row.cut += 0.5; row.uninformed = 0.5; row.note = 'Other half absent without leave: double cut'; }
      } else if (lv) {
        const want = lv.half ? 0.5 : 1, paid = Math.min(want, leaveLeft); leaveLeft -= paid;
        row.status = paid ? 'leave_paid' : 'leave'; row.pay = paid; row.label = (lv.half ? 'Half-day ' : '') + (paid ? 'paid leave' : 'unpaid leave');
        if (lv.half && od) { row.pay += officePart(0.5); row.note = 'Worked ' + fmtH(od.worked || 0); }
      } else if (od) {
        row.inAt = fmtT(od.inMin); if (od.outMin != null) row.outAt = fmtT(od.outMin);
        if (od.kind === 'open') { row.status = 'open'; row.label = 'In office since ' + fmtT(od.inMin); }
        else if (od.kind === 'missing') { row.status = 'missing'; row.label = 'No check-out: ask to fix'; }
        else {
          row.pay = od.pay; row.hours = od.hours;
          row.status = od.kind === 'late' ? 'late' : od.kind === 'half' ? 'half' : od.pay < 1 ? 'short' : 'present';
          row.label = { present: 'Present', late: 'Late (' + Math.round(od.late) + ' min)', half: 'Half day (' + (od.why || 'came ' + fmtT(od.inMin)) + ')', short: 'Short day' }[row.status] + ' · ' + fmtH(od.worked);
          if (od.kind === 'late') lates++;
          if (od.lunchAuto) row.note = 'Lunch not marked: 45 min deducted';
          else if (od.lunch > RULES.lunch) row.note = 'Lunch ' + Math.round(od.lunch) + ' min';
          if (typeA && prevEvening) row.note = (row.note ? row.note + ' · ' : '') + 'Late start allowed after evening shoot';
        }
      } else if (d === today) { row.status = 'today'; row.label = 'Not checked in yet'; }
      else if (v2) {
        const rq = reqOn(d); row.status = 'absent'; row.cut = 1; row.uninformed = 1;
        row.label = (rq ? (rq.status === 'declined' ? 'Leave declined' : 'Leave not approved yet') : 'Absent without leave') + ' · double cut';
      } else { row.status = 'absent'; row.label = 'Absent'; }
      if (od && od.inMin != null && !row.inAt) { row.inAt = fmtT(od.inMin); if (od.outMin != null) row.outAt = fmtT(od.outMin); }
      const mk = markOn(d);
      if (mk && row.status !== 'before') {
        const was = row.label, wasLate = row.status === 'late';
        if (mk.set_status) {
          const st = mk.set_status; row.cut = 0; delete row.uninformed; delete row.over;
          if (st === 'present') { row.status = 'present'; row.pay = 1; row.label = 'Present'; }
          else if (st === 'half') { row.status = 'half'; row.pay = 0.5; row.label = 'Half day'; }
          else if (st === 'absent') { row.status = 'absent'; row.pay = 0; row.label = 'Absent'; }
          else if (st === 'shoot') { row.status = typeA ? 'shoot_paid' : 'shoot'; row.pay = typeA ? 1 : 0; row.label = typeA ? 'On shoot (paid office day)' : 'On shoot (unpaid office day)'; }
          else if (st === 'leave' && v2) { const u = useLeave(d, 1, 'planned'); row.status = u.paid ? 'leave_paid' : 'leave'; row.pay = u.paid; row.cut = u.over; row.label = (u.paid ? 'Paid leave' : 'Unpaid leave') + (u.over ? ' · ' + u.why + ': double cut' : ''); }
          else if (st === 'leave') { const paid = Math.min(1, leaveLeft); leaveLeft -= paid; row.status = paid ? 'leave_paid' : 'leave'; row.pay = paid; row.label = paid ? 'Paid leave' : 'Unpaid leave (no paid leave left)'; }
          if (wasLate) lates--;
          row.label += ' · marked by ' + mk.by_name; row.marked = { by: mk.by_name, why: mk.why, was };
          row.note = 'Was: ' + (was || '—') + ' · Why: ' + mk.why;
        } else if (mk.relief && ['late', 'half', 'short', 'missing', 'shoot_office'].includes(row.status) && row.pay < 1) {
          row.pay = 1; if (wasLate) lates--;
          row.label = (row.label || '') + ' · relieved by ' + mk.by_name; row.relief = { by: mk.by_name, why: mk.why };
          row.note = (row.note ? row.note + ' · ' : '') + 'Paid as a full day · Why: ' + mk.why;
        } else if (mk.relief && row.status === 'late') {
          lates--; row.label = (row.label || '') + ' · relieved by ' + mk.by_name; row.relief = { by: mk.by_name, why: mk.why };
          row.note = (row.note ? row.note + ' · ' : '') + 'Late not counted · Why: ' + mk.why;
        }
      }
      // which shoot it was (2 Jan 2027, Ravi: "when it shows 'on shoot', please also show which shoot it was")
      if (sh && row.status !== 'before') {
        row.shootText = sh.filter(x => x.shoot).map(x => x.shoot + (x.slot ? ' (' + x.slot + ')' : '') + (x.venue ? ' · ' + x.venue : '')).join(', ');
        if (row.shootText) row.note = 'Shoot: ' + row.shootText + (row.note ? ' · ' + row.note : '');
      }
      days.push(row);
    });
    let lateHalf = 0;
    if (v2) { // the 4th late of the month and every late after it = half day (relieved lates are not counted)
      const lr = days.filter(r => r.status === 'late' && !r.relief); lates = lr.length;
      lr.forEach((r, i) => { r.lateNo = i + 1; if (i + 1 >= RULES27.lateHalfFrom) { r.status = 'half'; r.pay = Math.min(r.pay, 0.5); r.lateHalf = true; lateHalf++; r.label = 'Half day (late no. ' + (i + 1) + ' this month, came ' + r.inAt + ')' + r.label.replace(/^[^·]*/, ' '); } });
    }
    const lateCut = v2 ? 0 : Math.floor(lates / RULES.latesPerHalf) * 0.5;
    const cuts = round2(days.reduce((s, r) => s + (r.cut || 0), 0));
    const paidDays = Math.max(0, days.reduce((s, r) => s + r.pay, 0) - lateCut - cuts);
    const gross = Math.round(daily * round2(paidDays)); // from the paid days shown on the payslip, so anyone can check it
    const recovery = [];
    (o.advances || []).filter(a => a.status === 'approved').forEach(a => {
      const left = Number(a.amount || 0) - Number(a.recovered || 0); if (left <= 0) return;
      const amt = Math.min(left, Number(a.per_month) > 0 ? Number(a.per_month) : left); recovery.push({ id: a.id, amount: Math.round(amt), left: Math.round(left - amt) });
    });
    const recTotal = recovery.reduce((s, r) => s + r.amount, 0);
    const count = st => days.filter(r => r.status === st).length;
    const lines = [];
    const mName = new Date(month + '-01T12:00:00Z').toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    lines.push(['Working days in ' + mName + ' (weekly off excluded)', workingDays]);
    lines.push(['Day rate', inr(daily)]);
    if (count('before')) lines.push(['Days before joining (not paid)', count('before')]);
    const pd = (label, st) => { const n = count(st); if (n) lines.push([label, n]); };
    pd('Present (full days)', 'present'); pd('Late days', 'late'); pd('Half days', 'half'); pd('Short days (paid by hours)', 'short');
    pd('Paid leave', 'leave_paid'); pd('Unpaid leave', 'leave'); pd('Holidays (paid)', 'holiday'); pd('Worked on holiday (holiday + day)', 'holiday_work');
    pd('Shoot days, paid office days', 'shoot_paid'); pd(typeA ? 'Office + shoot days (paid office days)' : 'Office + shoot days (office hours paid)', 'shoot_office'); pd('Shoot days, unpaid office days', 'shoot'); pd('Absent', 'absent'); pd('No check-out (not paid until fixed)', 'missing');
    const nMarked = days.filter(r => r.marked).length, nRelief = days.filter(r => r.relief).length;
    if (nMarked) lines.push(['Days marked by hand', nMarked]);
    if (nRelief) lines.push(['Days given relief (paid full, late not counted)', nRelief]);
    if (v2) {
      const un = round2(days.reduce((s, r) => s + (r.uninformed || 0), 0)), ov = round2(days.reduce((s, r) => s + (r.over || 0), 0));
      if (lates) lines.push(['Late marks', lates + (lateHalf ? ' (' + lateHalf + ' from the 4th = half day)' : ' (the 4th late = half day)')]);
      if (un) lines.push(['Away without approved leave (double cut)', un + ' → −' + un + ' more']);
      if (ov) lines.push(['Leave after the 5th day in a row / 2nd long leave (double cut)', ov + ' → −' + ov + ' more']);
      lines.push(['Leave days this year', bank.year === month.slice(0, 4) ? bank.used : 0]);
      lines.push(['Long leave (3+ days) this year', (longYear[month.slice(0, 4)] || 0) ? 'taken' + (longYear[month.slice(0, 4)] > 1 ? ' (' + longYear[month.slice(0, 4)] + ' times)' : '') : 'not yet']);
      lines.push(['Leave left (carried forward)', 'sick ' + bank.sick + ' · paid ' + bank.paid]);
    } else if (lates) lines.push(['Late marks', lates + (lateCut ? ' → ' + lateCut + ' day cut' : ' (3 = ½ day cut)')]);
    lines.push(['Paid days', round2(paidDays)]);
    lines.push(['Salary for paid days', inr(gross)]);
    recovery.forEach(r => lines.push(['Advance recovery', '−' + inr(r.amount) + (r.left ? ' (' + inr(r.left) + ' left)' : ' (cleared)')]));
    return { email: emp.email, name: emp.name, month, upto, workingDays, daily, days, lates, lateCut, cuts, v2, bank: v2 ? { sick: bank.sick, paid: bank.paid, used: bank.year === month.slice(0, 4) ? bank.used : 0, long: longYear[month.slice(0, 4)] || 0 } : null, paidDays: round2(paidDays), gross, recovery, net: gross - recTotal, lines };
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  function inr(n) { return '₹' + Math.round(n).toLocaleString('en-IN'); }
  const api = { monthCalc, monthDays, fmtT, fmtH, istMin, RULES, RULES27 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MutosPay = api;
})(typeof window !== 'undefined' ? window : globalThis);
