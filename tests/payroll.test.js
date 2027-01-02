// Salary rules (public/payroll.js). Run: node tests/payroll.test.js
const P = require('../public/payroll.js');
let fails = 0; const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (a, b) => Math.abs(a - b) < 0.01;
const at = (day, t) => new Date(day + 'T' + t + ':00+05:30').toISOString();
const punches = (day, ...pairs) => pairs.map(([kind, t]) => ({ day, kind, at: at(day, t) }));
const month = '2026-11', days = P.monthDays(month);
const wd = d => new Date(d + 'T00:00:00Z').getUTCDay();
const workdays = days.filter(d => wd(d) !== 0); // weekly off Sunday
const emp = { email: 'a@x.com', name: 'A', monthly_salary: 30000, start_time: '10:00', weekly_off: 0, paid_leave: 1, shoot_type: 'B' };
const [d1, d2, d3, d4, d5, d6, d7, d8, d9, d10, d11, d12, d13, d14] = workdays;
const day = (r, d) => r.days.find(x => x.date === d);

// ── office days ──
let p = [
  ...punches(d1, ['in', '09:58'], ['lunch_out', '13:00'], ['lunch_in', '13:40'], ['out', '19:00']),   // on time
  ...punches(d2, ['in', '10:30'], ['out', '18:50']),                                                 // late, stays till end
  ...punches(d3, ['in', '10:40'], ['out', '18:00']),                                                 // late and leaves early
  ...punches(d4, ['in', '12:00'], ['out', '19:00']),                                                 // after 1 h 30 → half day
  ...punches(d5, ['in', '10:00'], ['out', '15:00']),                                                 // leaves early, lunch not marked
  ...punches(d6, ['in', '10:20'], ['lunch_out', '13:00'], ['lunch_in', '14:30'], ['out', '18:50']),  // late #3, long lunch
  ...punches(d7, ['in', '10:00'])                                                                     // forgot to check out
];
let r = P.monthCalc({ emp, month, punches: p, upto: d7 });
ok(day(r, d1).status === 'present' && day(r, d1).pay === 1, 'on time, 8 h+ → full day');
ok(day(r, d2).status === 'late' && day(r, d2).pay === 1, 'late but stays till end time → full day + late mark');
ok(day(r, d3).status === 'late' && near(day(r, d3).pay, (7 * 60 + 20 - 45 + 40) / 480), 'late and leaves early → paid by hours, late minutes not cut twice (' + day(r, d3).pay.toFixed(3) + ')');
ok(day(r, d4).status === 'half' && day(r, d4).pay === 0.5, 'more than 1 h 30 late → half day');
ok(day(r, d5).status === 'short' && near(day(r, d5).pay, (5 * 60 - 45) / 480) && /45 min deducted/.test(day(r, d5).note), 'leaves early, lunch not marked → 45 min deducted, paid by hours');
ok(day(r, d6).status === 'late' && /Lunch 90 min/.test(day(r, d6).note) && near(day(r, d6).pay, (8 * 60 + 30 - 90 + 20) / 480), 'long lunch → extra minutes unpaid');
ok(day(r, d7).status === 'missing' && day(r, d7).pay === 0, 'no check-out → not paid until fixed');
ok(r.lates === 3 && r.lateCut === 0.5, '3 late marks → ½ day cut');
const expPaid = 1 + 1 + (7 * 60 + 20 - 45 + 40) / 480 + 0.5 + (5 * 60 - 45) / 480 + (8 * 60 + 30 - 90 + 20) / 480 - 0.5;
ok(near(r.paidDays, Math.round(expPaid * 100) / 100), 'paid days add up: ' + r.paidDays);
ok(r.workingDays === workdays.length && near(r.daily, 30000 / workdays.length), 'day rate = salary ÷ working days without weekly off (' + r.workingDays + ' days)');
ok(Math.abs(r.gross - r.daily * r.paidDays) <= 1, 'salary = day rate × paid days (₹' + r.gross + ')');

// ── holidays, leave, shoots, advances ──
const sundays = days.filter(d => wd(d) === 0);
r = P.monthCalc({
  emp: Object.assign({}, emp, { shoot_type: 'B' }), month,
  holidays: [{ day: d1, name: 'Diwali', ask_in: ['a@x.com'] }, { day: d2, name: 'Rain', ask_in: [] }, { day: sundays[1], name: 'On a Sunday' }, { day: d3, name: 'Only others', only_for: ['b@x.com'] }],
  punches: [...punches(d1, ['in', '10:00'], ['out', '18:45']), ...punches(d2, ['in', '10:00'], ['out', '18:45']), ...punches(d3, ['in', '10:00'], ['out', '18:45']), ...punches(d4, ['in', '10:00'], ['out', '13:45'])],
  shoots: [{ date: d4, slot: 'Evening' }, { date: d5, slot: 'Full day' }],
  leaves: [{ day: d6, day_to: d7, status: 'approved' }, { day: d8, status: 'declined' }],
  advances: [{ id: 'adv1', amount: 10000, per_month: 2500, recovered: 0, status: 'approved' }, { id: 'adv2', amount: 5000, per_month: 0, recovered: 5000, status: 'approved' }, { id: 'adv3', amount: 4000, status: 'pending' }]
});
ok(day(r, d1).status === 'holiday_work' && day(r, d1).pay === 2, 'asked to come in on a holiday → holiday pay + a day\'s pay');
ok(day(r, d2).status === 'holiday' && day(r, d2).pay === 1 && /without being asked/.test(day(r, d2).note), 'came in on a holiday without being asked → holiday pay only, flagged');
ok(day(r, sundays[1]).status === 'off', 'holiday on the weekly off → just the off day');
ok(day(r, d3).status === 'present', 'holiday for other people only → normal day');
ok(day(r, d4).status === 'shoot_office' && near(day(r, d4).pay, (3 * 60 + 45 - 45) / 480) && /Office .* \+ shoot/.test(day(r, d4).label) && day(r, d4).inAt, 'Type B: office in the morning + shoot → shown "Office + shoot" with the times, office hours paid by the hour');
ok(day(r, d5).status === 'shoot' && day(r, d5).pay === 0, 'Type B: shoot day = unpaid office day');
ok(day(r, d6).status === 'leave_paid' && day(r, d6).pay === 1 && day(r, d7).status === 'leave' && day(r, d7).pay === 0, 'paid leave used up (1 a month), then unpaid leave');
ok(day(r, d8).status === 'absent', 'declined leave → absent');
ok(r.recovery.length === 1 && r.recovery[0].amount === 2500 && r.recovery[0].left === 7500 && r.net === r.gross - 2500, 'advance recovered ₹2,500 a month; cleared and pending advances ignored');

// ── Type A ──
r = P.monthCalc({
  emp: Object.assign({}, emp, { shoot_type: 'A' }), month, settings: { late_night_min: 120 },
  shoots: [{ date: d1, slot: 'Evening' }, { date: d3, slot: 'Morning' }],
  punches: [...punches(d2, ['in', '11:50'], ['out', '20:35']), ...punches(d4, ['in', '10:40'], ['out', '19:30'])]
});
ok(day(r, d1).status === 'shoot_paid' && day(r, d1).pay === 1, 'Type A: shoot day = paid office day');
{ // Type A who also came to the office on a shoot day: "Office + shoot", still a full paid day, no late mark even at 11:30
  const ra = P.monthCalc({ emp: Object.assign({}, emp, { shoot_type: 'A' }), month, shoots: [{ date: d1, slot: 'Evening' }], punches: punches(d1, ['in', '11:30'], ['out', '15:00']) });
  ok(day(ra, d1).status === 'shoot_office' && day(ra, d1).pay === 1 && ra.lates === 0 && day(ra, d1).inAt === '11:30 am', 'Type A: office in the morning + shoot → "Office + shoot", full paid day, no late mark');
  const ro = P.monthCalc({ emp: Object.assign({}, emp, { shoot_type: 'B' }), month, today: d1, upto: d1, shoots: [{ date: d1, slot: 'Evening' }], punches: punches(d1, ['in', '10:00']) });
  ok(day(ro, d1).status === 'shoot_office' && /In office since 10:00 am/.test(day(ro, d1).label), 'shoot day, checked in and not out yet → "In office since …", not "On shoot"');
  ok(ra.lines.some(l => /Office \+ shoot days/.test(l[0])), 'the payslip lists the office + shoot days');
}
ok(day(r, d2).status === 'present' && /Late start allowed/.test(day(r, d2).note), 'Type A: after an evening shoot, starting at 11:50 is not late');
ok(day(r, d4).status === 'late', 'Type A: after a morning shoot, normal start time');
const rb = P.monthCalc({ emp: Object.assign({}, emp, { shoot_type: 'B' }), month, shoots: [{ date: d1, slot: 'Evening' }], punches: punches(d2, ['in', '11:50'], ['out', '20:35']) });
ok(day(rb, d2).status === 'half', 'Type B: no late-night rule');

// ── joining date ──
r = P.monthCalc({ emp: Object.assign({}, emp, { joined: d5 }), month, punches: punches(d5, ['in', '10:00'], ['out', '18:45']) , upto: d5 });
ok(day(r, d4).status === 'before' && day(r, d4).pay === 0 && day(r, d5).status === 'present' && r.days.filter(x => x.status === 'absent').length === 0, 'days before joining are not counted as absent');
// ── so far / today ──
r = P.monthCalc({ emp, month, upto: d3, today: d3, punches: punches(d3, ['in', '09:55']) });
ok(r.days.length === days.indexOf(d3) + 1 && day(r, d3).status === 'open', 'this month so far stops at today; today shows "in office"');
// ── a check-out tapped by mistake, then corrected (Ravi, 11 Nov) ──
{
  const wrong = punches(d1, ['in', '10:00'], ['out', '14:00']);
  let x = P.monthCalc({ emp, month, punches: wrong, upto: d1 });
  ok(day(x, d1).pay < 1 && day(x, d1).outAt === '2:00 pm', 'mistaken check-out at 2 pm alone: a short day');
  const fixed = wrong.concat([{ day: d1, kind: 'out', at: at(d1, '19:00'), by_fix: true }]);
  x = P.monthCalc({ emp, month, punches: fixed, upto: d1 });
  ok(day(x, d1).status === 'present' && day(x, d1).pay === 1 && day(x, d1).outAt === '7:00 pm', 'after the approved correction to 7 pm: full day, out 7:00 pm');
  const fixIn = punches(d2, ['in', '11:45'], ['out', '19:00']).concat([{ day: d2, kind: 'in', at: at(d2, '10:00'), by_fix: true }]);
  x = P.monthCalc({ emp, month, punches: fixIn, upto: d2 });
  ok(day(x, d2).inAt === '10:00 am' && day(x, d2).pay === 1, 'a corrected check-in also wins over the tapped one');
}
// ── marked by hand / relief (084; 30 Dec 2026, Ravi) ──
{
  const pp = [...punches(d1, ['in', '10:30'], ['out', '18:50']), ...punches(d2, ['in', '10:30'], ['out', '18:50']), ...punches(d3, ['in', '10:30'], ['out', '18:50']),
    ...punches(d4, ['in', '12:00'], ['out', '19:00']), ...punches(d5, ['in', '10:00'], ['out', '19:00'])];
  let x = P.monthCalc({ emp, month, punches: pp, upto: d6 });
  ok(x.lates === 3 && x.lateCut === 0.5 && day(x, d6).status === 'absent', 'before marks: 3 lates = ½ day cut, d6 absent');
  const marks = [
    { day: d1, relief: true, by_name: 'Tushar', why: 'traffic jam' },
    { day: d4, relief: true, by_name: 'Ravi', why: 'doctor' },
    { day: d5, set_status: 'half', by_name: 'Ravi', why: 'left for personal work' },
    { day: d6, set_status: 'shoot', by_name: 'Ravi', why: 'was on a shoot' },
    { day: d2, set_status: 'present', by_name: 'Old', why: 'cancelled one', cancelled_at: '2026-12-01' }
  ];
  x = P.monthCalc({ emp, month, punches: pp, upto: d6, marks });
  ok(day(x, d1).status === 'late' && /relieved by Tushar/.test(day(x, d1).label) && day(x, d1).relief, 'relief: still shows Late, "relieved by Tushar"');
  ok(x.lates === 2 && x.lateCut === 0, 'a relieved late is not counted: 2 lates, no cut');
  ok(day(x, d4).status === 'half' && day(x, d4).pay === 1 && /relieved by Ravi/.test(day(x, d4).label), 'relief on a half day: still "Half day", paid full');
  ok(day(x, d5).status === 'half' && day(x, d5).pay === 0.5 && /marked by Ravi/.test(day(x, d5).label) && /Was: Present/.test(day(x, d5).note), 'marked half day: paid ½, says what it was');
  ok(day(x, d6).status === 'shoot' && day(x, d6).pay === 0 && /marked by Ravi/.test(day(x, d6).label), 'absent marked "on shoot" (Type B: unpaid office day)');
  ok(day(x, d2).status === 'late' && !day(x, d2).marked, 'a cancelled mark does nothing');
  ok(x.lines.some(l => l[0] === 'Days marked by hand' && l[1] === 2) && x.lines.some(l => /relief/.test(l[0]) && l[1] === 2), 'payslip lists marked and relieved days');
  const y = P.monthCalc({ emp, month, punches: [], upto: d2, marks: [{ day: d1, set_status: 'leave', by_name: 'R', why: 'x' }, { day: d2, set_status: 'leave', by_name: 'R', why: 'y' }] });
  ok(day(y, d1).status === 'leave_paid' && day(y, d1).pay === 1 && day(y, d2).status === 'leave' && day(y, d2).pay === 0, 'marked leave uses paid leave, then unpaid');
}

// ── rules from 1 Jan 2027 ──
{
  const J = '2027-01', jd = P.monthDays(J).filter(d => wd(d) !== 0); // Sunday off
  const e27 = { email: 'b@x.com', name: 'B', monthly_salary: 26000, start_time: '10:00', end_time: '18:45', weekly_off: 0, paid_leave: 0, shoot_type: 'B' };
  const full = d => punches(d, ['in', '10:05'], ['out', '18:50']);
  const late = (d, t) => punches(d, ['in', t], ['out', '18:50']);
  let pu = [...full(jd[0]), ...punches(jd[1], ['in', '10:15'], ['out', '18:45']), ...late(jd[2], '10:16'), ...late(jd[3], '10:40'), ...late(jd[4], '10:59'),
    ...late(jd[5], '10:30'), ...late(jd[6], '10:20'), ...late(jd[7], '11:00'), ...punches(jd[8], ['in', '10:00'], ['out', '17:30']),
    ...punches(jd[9], ['in', '10:00'], ['out', '12:00'])];
  let x = P.monthCalc({ emp: e27, month: J, punches: pu, upto: jd[9] });
  ok(x.v2, '2027 month uses the new rules');
  ok(day(x, jd[0]).status === 'present' && day(x, jd[0]).pay === 1 && day(x, jd[1]).status === 'present', 'punch in till 10:15 = on time, full day');
  ok(day(x, jd[2]).status === 'late' && day(x, jd[2]).pay === 1 && day(x, jd[4]).status === 'late', '10:16 and 10:59 = late (full pay)');
  ok(day(x, jd[5]).status === 'half' && day(x, jd[5]).pay === 0.5 && day(x, jd[5]).lateNo === 4 && /late no\. 4/.test(day(x, jd[5]).label), '4th late of the month = half day');
  ok(day(x, jd[6]).status === 'half' && day(x, jd[6]).lateNo === 5, '5th late = half day too');
  ok(day(x, jd[7]).status === 'half' && /came 11:00 am/.test(day(x, jd[7]).label) && !day(x, jd[7]).lateNo, 'after 10:59 = half day (not a late mark)');
  ok(day(x, jd[8]).status === 'half' && day(x, jd[8]).pay === 0.5 && /left 5:30 pm/.test(day(x, jd[8]).label), 'check-out before own end time = half day');
  ok(day(x, jd[9]).status === 'half' && near(day(x, jd[9]).pay, 75 / 480), 'leaving after 2 h: paid by hours (under 4 h)');
  ok(x.lates === 5 && x.lateCut === 0, 'late marks counted, no old ½-day-per-3 cut');
  // relief on the 2nd late moves the count: the 4th late becomes the 3rd
  x = P.monthCalc({ emp: e27, month: J, punches: pu, upto: jd[9], marks: [{ day: jd[3], relief: true, by_name: 'Ravi', why: 'traffic' }] });
  ok(day(x, jd[5]).status === 'late' && day(x, jd[5]).lateNo === 3 && day(x, jd[6]).status === 'half', 'relief on a late: not counted, the next late shifts');

  // absence and leave
  const lv = (d, o) => Object.assign({ kind: 'leave', status: 'approved', day: d, leave_type: 'planned' }, o);
  x = P.monthCalc({ emp: e27, month: J, punches: [...full(jd[0])], upto: jd[5], leaves: [lv(jd[1], { leave_type: 'sick' }), lv(jd[2]), lv(jd[3], { status: 'declined' }), lv(jd[4], { status: 'pending' })] });
  ok(day(x, jd[1]).status === 'leave_paid' && day(x, jd[1]).pay === 1 && day(x, jd[1]).cut === 0, 'approved sick leave = paid (1 a month)');
  ok(day(x, jd[2]).status === 'leave' && day(x, jd[2]).pay === 0 && day(x, jd[2]).cut === 0, 'approved planned leave with no paid leave = unpaid, single cut');
  ok(day(x, jd[3]).status === 'absent' && day(x, jd[3]).cut === 1 && /declined/.test(day(x, jd[3]).label), 'declined leave = double cut');
  ok(day(x, jd[4]).cut === 1 && /not approved/.test(day(x, jd[4]).label), 'pending (unapproved) leave = double cut');
  ok(day(x, jd[5]).status === 'absent' && day(x, jd[5]).cut === 1 && /without leave/.test(day(x, jd[5]).label), 'uninformed absence = double cut');
  ok(x.cuts === 3 && x.paidDays === 0, 'extra cuts 3; paid days (1 worked + 1 sick − 3) never below 0');
  ok(x.bank.sick === 0 && x.bank.used === 2, 'sick used, 2 leaves counted this year');

  // carry forward into February; sick only on sick; 6 days in a row (Mon–Sat): the 6th is cut double
  const e2 = Object.assign({}, e27, { paid_leave: 1 });
  const F = '2027-02', fd = P.monthDays(F).filter(d => wd(d) !== 0);
  x = P.monthCalc({ emp: e2, month: F, punches: [], upto: fd[5], leaves: [lv(fd[0]), lv(fd[1]), lv(fd[2]), lv(fd[3], { leave_type: 'sick' }), lv(fd[4], { leave_type: 'sick' }), lv(fd[5])] });
  ok(day(x, fd[0]).pay === 1 && day(x, fd[1]).pay === 1 && day(x, fd[2]).pay === 0, 'January\'s unused paid leave carried: 2 paid planned leaves, the 3rd unpaid');
  ok(day(x, fd[3]).pay === 1 && day(x, fd[4]).pay === 1, 'two sick leaves paid (January\'s sick carried)');
  ok(day(x, fd[5]).cut === 1 && day(x, fd[5]).over === 1 && /day 6 in a row/.test(day(x, fd[5]).label) && !day(x, fd[4]).cut, 'the 6th day in a row = double cut even if approved; the first 5 are not');
  ok(x.bank.long === 1, 'that stretch is the year\'s long leave');
  { // stretches (Ravi, 2 Jan 2027): a weekly off joins days; a working day breaks; no yearly total; a 2nd long leave = all days double
    const e3 = Object.assign({}, e27, { paid_leave: 2 });
    const M = '2027-03', md = P.monthDays(M), sat = md.find(d => wd(d) === 6), mon = md.find(d => d > sat && wd(d) === 1);
    let y = P.monthCalc({ emp: e3, month: M, punches: [], upto: md[md.length - 1], leaves: [lv(sat), lv(mon)] });
    ok(y.bank.long === 0 && !day(y, sat).cut && !day(y, mon).cut, 'Sat + Mon around the Sunday off = one stretch of 2 days: not a long leave');
    const w = md.filter(d => wd(d) !== 0);
    const spread = [w[0], w[2], w[4], w[6], w[8], w[10], w[12]];   // 7 single days, each with a working day between
    y = P.monthCalc({ emp: e3, month: M, punches: [], upto: md[md.length - 1], leaves: spread.map(d => lv(d)) });
    ok(spread.every(d => !day(y, d).cut) && y.bank.used === 7, '7 single leave days in a month: no yearly limit, no double cut (7 days counted)');
    const a = w.slice(0, 3), b = w.slice(10, 13);   // two 3-day leaves in March
    y = P.monthCalc({ emp: e3, month: M, punches: [], upto: md[md.length - 1], leaves: [lv(a[0], { day_to: a[2] }), lv(b[0], { day_to: b[2] })] });
    ok(a.every(d => !day(y, d).cut) && b.every(d => day(y, d).cut === 1 && /2nd long leave/.test(day(y, d).label)) && y.bank.long === 2, 'a 2nd long leave (3+ days) in the same year: approved, but every day cut double');
    // a long leave in January makes March's 3-day leave the 2nd
    y = P.monthCalc({ emp: e3, month: M, punches: [], upto: md[md.length - 1], leaves: [lv(jd[10], { day_to: jd[12] }), lv(a[0], { day_to: a[2] })] });
    ok(a.every(d => day(y, d).cut === 1), 'January\'s long leave counts: March\'s 3-day leave is the 2nd of the year');
    // the last days of January + the first of February = one stretch
    const jl = jd.slice(-2), f0 = P.monthDays('2027-02').filter(d => wd(d) !== 0)[0];
    y = P.monthCalc({ emp: e3, month: J, punches: [], upto: jd[jd.length - 1], leaves: [lv(jl[0], { day_to: f0 })] });
    ok(y.bank.long === 1 && y.bank.used === 2, 'a stretch across the month end (Sunday in between not counted as leave) = one long leave');
    y = P.monthCalc({ emp: e3, month: M, punches: [], upto: md[md.length - 1], leaves: [lv(sat, { day_to: mon })] });
    ok(y.bank.long === 0 && y.bank.used === 2, 'a Sat–Mon request: the Sunday off is not a leave day (2 days, not long)');
  }
  // a January leave counts in February's bank and year count
  x = P.monthCalc({ emp: e2, month: F, punches: [], upto: fd[0], leaves: [lv(jd[1], { leave_type: 'sick' }), lv(fd[0])] });
  ok(x.bank.used === 2 && x.bank.sick === 1 && x.bank.paid === 1, 'bank replayed from January (' + JSON.stringify(x.bank) + ')');
  // half-day leave and absent the other half
  x = P.monthCalc({ emp: e2, month: J, punches: [], upto: jd[0], leaves: [lv(jd[0], { half: true })] });
  ok(day(x, jd[0]).pay === 0.5 && day(x, jd[0]).cut === 0.5, 'half-day leave, other half not in office = double cut on that half');
  // December keeps the old rules
  x = P.monthCalc({ emp: e27, month: '2026-12', punches: [], upto: '2026-12-02' });
  ok(!x.v2 && day(x, '2026-12-01').cut === 0, 'December 2026 keeps the old rules');
}
{ // which shoot it was (2 Jan 2027, Ravi)
  const e = { email: 'c@x.com', name: 'C', monthly_salary: 26000, start_time: '10:00', weekly_off: 0, paid_leave: 0, shoot_type: 'B' };
  const r = P.monthCalc({ emp: e, month: '2027-01', upto: '2027-01-05', shoots: [{ date: '2027-01-04', slot: 'Evening', shoot: 'Sharma Haldi', venue: 'Taj Lucknow' }] });
  const d = r.days.find(x => x.date === '2027-01-04');
  ok(d.status === 'shoot' && d.shootText === 'Sharma Haldi (Evening) · Taj Lucknow' && /^Shoot: Sharma Haldi/.test(d.note), 'an "on shoot" day names the shoot (' + d.note + ')');
}
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
process.exit(fails ? 1 : 0);
