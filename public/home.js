// Team app, owner and manager: the header, the Home screen (Today, Needs you, Quick menu, Coming up)
// and the bottom bar on phones. The shoot board stays loaded underneath; "Board" just shows it.
(function () {
  const app = window.mutosApp, ICON = n => window.MUTOS_ICON(n);
  const esc = s => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
  const pad = n => String(n).padStart(2, '0');
  const dstr = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const addDays = (s, n) => { const d = new Date(s + 'T12:00:00'); d.setDate(d.getDate() + n); return dstr(d); };
  let who = null, cardSum = null, myDay = null, phoneChanges = [], photoWait = [], leadDue = { due: 0, fresh: 0, mine: 0 };
  const sup = () => who && who.role === 'supervisor'; // supervisor: Shoots (add, itinerary), Work desk, Clients without money
  const api = () => window.__boardApi || null;
  const click = id => { const el = document.getElementById(id); if (el) el.click(); };
  // The Clients window in a tab of its own on a computer (10 Dec 2026, Ravi: "Client's tab does not open separately"): the
  // studio page opens board.html?only=clients as a tab; in that tab only the Clients window shows, full size, and it comes back
  // whenever a window opened from it (After shoot, Data, History…) closes.
  const ONLY = new URLSearchParams(location.search).get('only');
  if (ONLY === 'clients' || ONLY === 'client' || ONLY === 'billreq') document.documentElement.classList.add('mutos-only');
  // Bill requests as a tab of its own on a computer (24 Dec 2026, Ravi: "Bill requests open a new tab")
  window.MUTOS_BILLREQ_TAB = () => { const T = window.MUTOS_TABS;
    if (ONLY !== 'billreq' && window.top === window && T && T.wide && T.wide()) { T.open('/board.html?only=billreq'); return true; } return false; };
  const clientsTab = fresh => {
    const T = window.MUTOS_TABS;
    // (__mutosClientsInline: tests that drive the Clients window itself keep it inline)
    if (!ONLY && !window.__mutosClientsInline && window.top === window && T && T.wide && T.wide()) { T.open('/board.html?only=clients' + (fresh ? '&clients=new' : '')); return true; }
    return false;
  };
  const openClients = opts => { if (!clientsTab(opts && opts.fresh) && window.MUTOS_CLIENTS) window.MUTOS_CLIENTS.open(opts); };

  // ---------- which screen is showing: Home or Board ----------
  function view() { return location.hash === '#board' ? 'board' : 'home'; }
  function show(v, opts) {
    if (v !== view()) { if (opts && opts.replace) history.replaceState(null, '', v === 'board' ? '#board' : location.pathname + location.search); else if (v === 'board') location.hash = 'board'; else history.pushState(null, '', location.pathname + location.search); }
    apply();
  }
  function apply() {
    const v = view();
    document.body.classList.toggle('mh-view-home', v === 'home');
    document.body.classList.toggle('mh-view-board', v === 'board');
    document.querySelectorAll('[data-mh-view]').forEach(b => { const on = b.dataset.mhView === v; b.classList.toggle('on', on); b.setAttribute('aria-current', on ? 'page' : 'false'); });
    if (v === 'home') render(); else { try { sessionStorage.removeItem('mutos-desk-open'); } catch (e) {} }
  }
  window.addEventListener('hashchange', apply);
  window.addEventListener('popstate', apply);
  function toBoard(then) { show('board'); if (then) setTimeout(then, 60); }

  // ---------- header + bottom bar ----------
  function buildChrome() {
    const owner = who.role === 'owner';
    const bar = document.createElement('header');
    bar.id = 'mutos-bar'; bar.className = 'mh-bar';
    bar.innerHTML =
      '<a class="logo" href="#" data-mh-home aria-label="Muto\'s, Home"><b aria-hidden="true">Muto\'s</b></a>' +
      '<nav class="mh-tabs" aria-label="Main">' +
        '<button type="button" class="mh-t mh-desk" data-mh-view="home">' + ICON('home') + 'Home</button>' +
        '<button type="button" class="mh-t mh-desk" data-mh-view="board">' + ICON('board') + 'Board</button>' +
        '<button type="button" class="mh-t mh-bell" id="mutos-updates" aria-label="Team updates">' + ICON('bell') + '<span class="mh-desk-l">Team updates</span><b id="mutos-upd-n" class="mh-n" hidden></b></button>' +
        // the desks (20 Nov 2026, Ravi: "navigate to various desks without any hassle"): each opens its tools, like on Home
        '<button type="button" class="mh-t mh-desk" data-open-desk="work">' + ICON('film') + 'Work</button>' +
        '<button type="button" class="mh-t mh-desk" data-open-desk="gear">' + ICON('box') + 'Gear</button>' +
        '<button type="button" class="mh-t mh-desk" data-open-desk="clients">' + ICON('heart') + 'Clients</button>' +
        '<button type="button" class="mh-t mh-desk" data-open-desk="people">' + ICON('idcard') + 'People</button>' +
        '<button type="button" class="mh-t mh-desk" data-open-desk="sales">' + ICON('rupee') + 'Sales</button>' +
        '<button type="button" class="mh-t mh-desk" id="mutos-settings">' + ICON('settings') + 'Options</button>' +
        '<button type="button" class="mh-t mh-desk mh-out" id="mutos-out" aria-label="Sign out" title="Sign out">' + ICON('logout') + '</button>' +
      '</nav>' +
      '<div class="mh-who mh-desk-l"><span id="mutos-who"></span> <span id="mutos-feed"></span></div>' +
      '<span id="mutos-saving" hidden></span>';
    bar.querySelector('#mutos-who').textContent = who.email + ' · ' + (who.coadmin ? 'co-admin' : who.role === 'owner' ? 'admin' : who.role);
    bar.querySelector('#mutos-out').addEventListener('click', () => app.signOut());
    bar.querySelector('#mutos-updates').addEventListener('click', openUpdates);
    bar.querySelector('#mutos-settings').addEventListener('click', openMore);
    bar.querySelector('[data-mh-home]').addEventListener('click', e => { e.preventDefault(); show('home'); });
    if (sup()) { bar.querySelector('#mutos-updates').remove(); bar.querySelectorAll('[data-open-desk="gear"], [data-open-desk="people"], [data-open-desk="sales"]').forEach(x => x.remove()); } // day-off approvals, gear and people are not his
    document.body.insertBefore(bar, document.body.firstChild);
    // the bar sticks to the top; the board's date bar and rail sit under it
    const setH = () => document.documentElement.style.setProperty('--mh-bar-h', bar.offsetHeight + 'px');
    setH(); if (window.ResizeObserver) new ResizeObserver(setH).observe(bar); window.addEventListener('resize', setH);

    const home = document.createElement('main');
    home.id = 'mutos-home'; home.className = 'mh-home';
    home.innerHTML = '<div class="mh-wrap"><section class="hello"><span class="avatar" id="mh-av"></span><div><h1 id="mh-hello"></h1><p class="sub" id="mh-date"></p></div></section><div id="mh-inbox"></div><div id="mh-body"><div class="hero"><div class="hero-top"><span class="t">Today</span></div><p>Loading the board…</p></div></div></div>';
    bar.after(home);

    const nav = document.createElement('nav');
    nav.className = 'bnav mh-bnav'; nav.setAttribute('aria-label', 'Main');
    // phones: Home, Board and the desks at the bottom (20 Nov 2026, Ravi); People, Team updates and Settings under More
    nav.innerHTML = '<button type="button" class="tab" data-mh-view="home">' + ICON('home') + 'Home</button>' +
      '<button type="button" class="tab" data-mh-view="board">' + ICON('board') + 'Board</button>' +
      '<button type="button" class="tab" data-open-desk="work">' + ICON('film') + 'Work</button>' +
      (sup() ? '' : '<button type="button" class="tab" data-open-desk="gear">' + ICON('box') + 'Gear</button>') +
      '<button type="button" class="tab" data-open-desk="clients">' + ICON('heart') + 'Clients</button>' +
      '<button type="button" class="tab" id="mh-nav-more">' + ICON('settings') + (sup() ? 'Me' : 'More') + '<b class="dot" id="mh-nav-n" hidden></b></button>';
    document.body.appendChild(nav);
    document.querySelectorAll('[data-mh-view]').forEach(b => b.addEventListener('click', () => show(b.dataset.mhView)));
    document.querySelectorAll('[data-open-desk]').forEach(b => b.addEventListener('click', () => openDesk(b.dataset.openDesk)));
    nav.querySelector('#mh-nav-more').addEventListener('click', () => openMore(true));
    if (!sup()) {
      // keep the phone badge (on More, which has Team updates) in step with the header badge
      const n = bar.querySelector('#mutos-upd-n'), m = nav.querySelector('#mh-nav-n');
      new MutationObserver(() => { m.textContent = n.textContent; m.hidden = n.hidden; }).observe(n, { attributes: true, childList: true, characterData: true, subtree: true });
    }
  }
  function openUpdates() { if (window.MUTOS_UPDATES && api()) window.MUTOS_UPDATES.open(); else toast('Team updates open once the board has loaded.'); }
  function toast(m) { const a = api(); if (a) a.toast(m); }

  // "More" on phones; "Options" everywhere (called Settings until 17 Dec 2026, Ravi: "Rename 'settings' to 'options'")
  function openMore(phone) {
    closeMore();
    const owner = who.role === 'owner';
    const upd = document.getElementById('mutos-upd-n'), nUpd = upd && !upd.hidden ? upd.textContent : '';
    const deskRows = phone === true ? (sup() ? [['#desk-shoots', 'board', 'Shoots desk', 'Add shoots, call sheet, history']] : [
      ['#updates', 'bell', 'Team updates' + (nUpd ? ' (' + nUpd + ')' : ''), 'Days off, can\'t make it, to confirm'],
      ['#desk-shoots', 'board', 'Shoots desk', 'Crew, rentals, call sheet, billing'],
      ['#desk-people', 'idcard', 'People', 'Everyone at Muto\'s' + (owner ? ', attendance, salaries' : '')],
      ['#desk-sales', 'rupee', 'Sales desk', 'Quotations, bills, payments, banks, GST']]) : [];
    const rows = deskRows.concat(sup() ? [['#out', 'logout', 'Sign out', who.email]] : [
      ['/downloader.html', 'download', 'Downloader', 'Download from a Google Drive link'],
      owner && !who.coadmin && ['#logins', 'key', 'Team logins', 'Managers, co-admin, gear desk, who can sign in'],
      owner && ['#backups', 'cloud', 'Backups', 'Nightly copies, download or back up now'],
      owner && ['#gdrive', 'cloud', 'Photos on Google Drive', 'Where card and client photos are kept'],
      ['#logs', 'table', 'Logs (Excel)', 'Cards, drives and gear: every handover, note and copy'],
      ['#save', 'download', 'Save backup file', 'Download everything to this device'],
      ['#load', 'upload', 'Load backup file', 'Bring back a saved backup'],
      ['#excel', 'table', 'Export to Excel', 'All shoots in a spreadsheet'],
      ['#out', 'logout', 'Sign out', who.email]
    ]).filter(Boolean);
    const ov = document.createElement('div'); ov.className = 'sb-modal-overlay mh-sheet-bg'; ov.id = 'mh-more';
    ov.innerHTML = '<div class="sb-modal mh-sheet" role="dialog" aria-modal="true" aria-label="Options"><div class="mh-sheet-head"><b>Options</b><button type="button" class="mh-x" aria-label="Close">✕</button></div>' +
      rows.map(([href, ic, label, sub]) => (href.startsWith('/') ? '<a class="mh-row" href="' + href + '">' : '<button type="button" class="mh-row" data-act="' + href.slice(1) + '">') + '<span class="mh-ic">' + ICON(ic) + '</span><span><b>' + esc(label) + '</b><small>' + esc(sub) + '</small></span>' + (href.startsWith('/') ? '</a>' : '</button>')).join('') + '</div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', e => { if (e.target === ov) closeMore(); });
    ov.querySelector('.mh-x').addEventListener('click', closeMore);
    ov.querySelectorAll('[data-act]').forEach(b => b.addEventListener('click', () => {
      const a = b.dataset.act; closeMore();
      if (a === 'updates') openUpdates(); else if (a.startsWith('desk-')) openDesk(a.slice(5));
      else if (a === 'logins') { if (window.MUTOS_APP) window.MUTOS_APP.openLogins(); } else if (a === 'backups') { if (window.MUTOS_APP) window.MUTOS_APP.openBackups(); }
      else if (a === 'gdrive') { if (window.MutosPhotos) app.client().then(c => window.MutosPhotos.settings(c)); }
      else if (a === 'logs') { if (window.MUTOS_APP && window.MUTOS_APP.downloadLogs) window.MUTOS_APP.downloadLogs(); }
      else if (a === 'save') click('sb-backup'); else if (a === 'load') click('sb-restore'); else if (a === 'excel') click('sb-export');
      else if (a === 'out') app.signOut();
    }));
  }
  function closeMore() { const o = document.getElementById('mh-more'); if (o) o.remove(); }
  document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeMore(); closeDesk(true); } });

  // ---------- Home ----------
  // Home shows a few desks; each desk opens its own tools (decided 6 Nov: "main categories, then sub categories")
  const DESKS = [
    { k: 'shoots', ic: 'board', title: 'Shoots desk', cls: 'main', tools: [
      ['board', 'board', 'Shoot board', 'main'], ['mine', 'person', 'My shoots'], ['sb-new-wedding', 'plus', 'New client'], ['sb-manage-shooters', 'crew', 'Crew'], ['sb-manage-assistants', 'person', 'Assistants'],
      ['sb-rentals', 'truck', 'Rentals'], ['sb-callsheet', 'sheet', 'Call sheet'], ['sb-prewed', 'ring', 'Pre-wedding'], ['sb-planner', 'drone', 'Drones & freelancers'],
      ['sb-workload', 'bars', 'Workload'], ['sb-billing', 'rupee', 'Billing', '', 'owner'], ['/crew.html?me=1&tab=bill', 'rupee', 'My bill', '', 'mybill'], ['sync', 'sync', 'Sync Team Alignment'], ['/crew.html?preview=1', 'eye', 'Crew view'], ['sb-history', 'list', 'History']] },
    { k: 'work', ic: 'film', title: 'Work desk', tools: [
      ['/desk.html', 'film', 'Jobs', 'main'], ['/desk.html?tab=today', 'log', 'Daily reports'], ['/desk.html?tab=month', 'bars', 'Month'], ['/desk.html?tab=drives', 'drive', 'Drives'], ['/cards.html', 'card', 'Cards']] },
    { k: 'gear', ic: 'box', title: 'Gear desk', tools: [
      ['/gear.html', 'box', 'Gear desk', 'main'], ['sb-manage-gear', 'camera', 'Gear list'], ['sb-rentals', 'truck', 'Rentals']] },
    { k: 'clients', ic: 'heart', title: 'Clients', tools: [
      ['clients', 'heart', 'Clients', 'main'], ['clientdata', 'drive', 'Client data'], ['packages', 'money', 'Packages']] },
    { k: 'people', ic: 'idcard', title: 'People', tools: [
      ['/desk.html?tab=people', 'idcard', 'People', 'main'], ['teamphotos', 'camera', 'Profile photos'], ['/attendance.html', 'clock', 'Attendance', '', 'att'], ['/attendance.html?tab=hist', 'list', 'Salary history', '', 'att']] },
    // Sales desk (23 Nov 2026, Ravi: everything from myBillBook moves here; 041_sales.sql, public/sales.html), admin + manager only
    { k: 'sales', ic: 'rupee', title: 'Sales desk', tools: [
      ['/sales.html', 'rupee', 'Sales desk', 'main'], ['/sales.html?tab=leads', 'crew', 'Leads'], ['/sales.html?tab=bills', 'list', 'Quotations & bills'], ['/sales.html?new=quotation', 'plus', 'New quotation'],
      ['/sales.html?tab=parties', 'crew', 'Parties'], ['/sales.html?tab=money', 'money', 'Money & banks'], ['/sales.html?tab=gst', 'sheet', 'GST invoices']] },
    { k: 'settings', ic: 'settings', title: 'Options' }
  ];
  // what a supervisor gets from each desk (the rest he cannot change, see supervisor.js and 012_supervisor.sql)
  const SUP = { shoots: ['board', 'sb-new-wedding', 'sb-callsheet', 'sb-history', '/crew.html?me=1&tab=bill'], work: ['/desk.html', '/desk.html?tab=today', '/desk.html?tab=month', '/desk.html?tab=drives', '/cards.html'], clients: ['clients', 'clientdata'] };
  const desks = () => sup() ? DESKS.filter(d => SUP[d.k]) : DESKS;
  function deskTools(d) {
    const a = api();
    return (d.tools || []).filter(([k, , , , only]) => (k !== 'sync' || (a && a.canSyncTeam())) && (only !== 'owner' || who.role === 'owner') && (only !== 'mybill' || (!!who.personKey && who.role !== 'owner')) && (only !== 'att' || who.role === 'owner' || who.role === 'manager') && (!sup() || (SUP[d.k] || []).includes(k)));
  }
  // one line under each desk card: what needs attention there
  function deskLine(d, ctx) {
    if (d.k === 'shoots') return ctx.today + ' today' + (ctx.short ? ' · ' + ctx.short + ' short on crew' : '') + (ctx.inbox ? ' · ' + ctx.inbox + ' to confirm' : '');
    if (d.k === 'work') return cardSum && cardSum.hold && !sup() ? cardSum.hold + ' card' + (cardSum.hold > 1 ? 's' : '') + ' not copied' : 'Jobs, reports, drives, cards';
    if (d.k === 'gear') return ctx.rent ? ctx.rent + ' rentals to book' : 'Hand out, gear list, rentals';
    if (d.k === 'clients' && sup()) return ctx.cs && ctx.cs.toCheck ? ctx.cs.toCheck + ' to check' : 'Client Gmails and itineraries';
    if (d.k === 'shoots' && sup()) return ctx.today + ' today · add shoots, itinerary, client contact';
    if (d.k === 'clients') return ctx.cs ? [ctx.cs.toCheck ? ctx.cs.toCheck + ' to check' : '', ctx.cs.overdue ? ctx.cs.overdue + ' payment' + (ctx.cs.overdue > 1 ? 's' : '') + ' overdue' : ''].filter(Boolean).join(' · ') || 'Itineraries, packages, payments' : 'Itineraries, packages, payments';
    if (d.k === 'sales') return 'Quotations, bills, payments, banks';
    if (d.k === 'people') return (who.role === 'owner' || who.role === 'manager') ? 'People, attendance, salaries' : 'Everyone at Muto\'s';
    return 'Downloader, logins, backups, export';
  }
  function deskCount(d, ctx) { return d.k === 'work' ? (cardSum && !sup() ? cardSum.hold + cardSum.toOffice : 0) : d.k === 'shoots' ? ctx.short + ctx.inbox : d.k === 'gear' ? ctx.rent : d.k === 'clients' && ctx.cs ? ctx.cs.toCheck + ctx.cs.overdue : 0; }
  // going back to the desk a tool was opened from (20 Nov 2026, Ravi: "No page should take to home … It must always go back only")
  let curDesk = null, returnDesk = null, returnArmed = false, returnT = 0;
  const watchReturn = () => new MutationObserver(() => {
    if (!returnDesk) return;
    const open = document.querySelector('.sb-modal-overlay:not(#mh-desk), .sheet-bg');
    if (open) { returnArmed = true; return; }
    if (returnArmed) { const k = returnDesk; returnDesk = null; returnArmed = false; setTimeout(() => { if (!document.querySelector('.sb-modal-overlay, .sheet-bg')) openDesk(k); }, 60); }
  }).observe(document.body, { childList: true });
  function openDesk(k) {
    closeDesk(); curDesk = k; try { sessionStorage.setItem('mutos-desk-open', k); } catch (e) {}
    const d = desks().find(x => x.k === k); if (!d) return;
    if (k === 'settings') { openMore(); return; }
    const a = api(), rent = a ? a.rentalsToBook().length : 0, inbox = a ? a.inboxCount() : 0, cs = window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.summary ? window.MUTOS_CLIENTS.summary() : null;
    const ov = document.createElement('div'); ov.className = 'sb-modal-overlay mh-sheet-bg'; ov.id = 'mh-desk';
    ov.innerHTML = '<div class="sb-modal mh-sheet mh-desksheet" role="dialog" aria-modal="true" aria-label="' + esc(d.title) + '"><div class="mh-sheet-head"><b>' + esc(d.title) + '</b><button type="button" class="mh-x" aria-label="Close">✕</button></div>' +
      '<div class="tiles three" id="mh-tiles">' + deskTools(d).map(([k, ic, label, cls]) => {
        const n = k === '/cards.html' ? (cardSum && !sup() ? cardSum.hold + cardSum.toOffice : 0) : k === 'sb-rentals' ? rent : k === 'sync' ? inbox : k === 'clients' && cs ? cs.toCheck + cs.overdue : k === 'teamphotos' ? photoWait.length : 0;
        return (k.startsWith('/') ? '<a class="tile' + (cls ? ' ' + cls : '') + '" href="' + k + '">' : '<button type="button" class="tile' + (cls ? ' ' + cls : '') + '" data-tile="' + k + '">') + ICON(ic) + esc(label) + (n ? '<span class="count">' + n + '</span>' : '') + (k.startsWith('/') ? '</a>' : '</button>');
      }).join('') + '</div></div>';
    document.body.appendChild(ov);
    ov.addEventListener('click', e => { if (e.target === ov) closeDesk(true); });
    ov.querySelector('.mh-x').addEventListener('click', () => closeDesk(true));
    ov.querySelectorAll('[data-tile]').forEach(b => b.addEventListener('click', () => {
      const t = b.dataset.tile; closeDesk();
      if (!['board', 'mine', 'sync'].includes(t)) { returnDesk = k; returnArmed = false; clearTimeout(returnT); returnT = setTimeout(() => { if (!returnArmed) returnDesk = null; }, 8000); }
      runTile(t);
    }));
    ov.querySelectorAll('a.tile').forEach(a => a.addEventListener('click', () => { if (window.MUTOS_NAV) window.MUTOS_NAV.deskLeft(k); }));
  }
  // forget = the person closed the desk (✕, outside, Esc): a reload then stays on Home; a tool opened from it keeps the desk for a reload
  function closeDesk(forget) { const o = document.getElementById('mh-desk'); if (o) o.remove(); if (forget === true) { try { sessionStorage.removeItem('mutos-desk-open'); } catch (e) {} } }
  function runTile(k) {
    const a = api();
    if (k === 'board') toBoard(() => window.scrollTo(0, 0));
    else if (k === 'mine') toBoard(() => { const f = document.querySelector('#sb-filter-chips [data-filter="mine"]'); if (f && f.getAttribute('aria-pressed') !== 'true') f.click(); window.scrollTo(0, 0); });   // My shoots (20 Nov 2026)
    else if (k === 'sync') { if (a) { a.syncTeamSheet(); toast('Syncing Team Alignment…'); } }
    else if (k === 'clients') openClients();
    else if (k === 'clientdata') window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.data && window.MUTOS_CLIENTS.data();
    else if (k === 'packages') window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.packages && window.MUTOS_CLIENTS.packages();
    else if (k === 'teamphotos') loadTeamPhotos().then(photosWin);   // People desk: profile photos the team sent, any time (24 Nov 2026)
    else click(k); // the board's own buttons open their windows on top of Home
  }
  let renderT = null;
  function render() {
    clearTimeout(renderT);
    renderT = setTimeout(draw, 30);
  }
  function draw() {
    if (!who || view() !== 'home') return;
    const first = String(who.name || who.email).split(/[\s@]/)[0];
    document.getElementById('mh-av').textContent = first.charAt(0).toUpperCase();
    document.getElementById('mh-hello').textContent = 'Hello, ' + first.charAt(0).toUpperCase() + first.slice(1);
    const a = api(), t = dstr(new Date());
    document.getElementById('mh-date').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' }) + (a ? ' · ' + a.seasonOf(t).label.split(' · ')[0] : '');
    if (!a) return; // the board is still loading
    const st = a.state(), act = st.events.filter(a.isActive);
    const todayEv = act.filter(e => e.date === t), short = todayEv.filter(a.isShort), gear = todayEv.filter(e => !a.isShort(e) && a.isGearShort(e)), clash = todayEv.filter(a.hasConflict);
    const ready = todayEv.filter(e => !a.isShort(e) && !a.isGearShort(e) && !a.hasConflict(e));
    const next = act.filter(e => e.date > t).sort((x, y) => x.date.localeCompare(y.date))[0];
    // his own attendance (11 Nov 2026: the supervisor, or a manager, who is also an employee): check in / out on the team home
    const md = myDay ? '<a class="card myday" id="mh-myday" href="/me.html" style="display:flex;align-items:center;gap:12px;text-decoration:none;color:inherit;margin:0 0 14px;background:var(--surface);border-radius:20px;padding:14px 16px;box-shadow:var(--shadow);color:var(--rose)">' + window.MUTOS_ICON('clock', 26) + '<span style="flex:1;color:var(--ink)"><b style="display:block">My attendance</b><small class="sub">' + esc(myDay.text) + '</small></span><span class="pillbtn" style="min-height:38px;padding:0 14px;display:inline-flex;align-items:center">' + esc(myDay.action) + '</span></a>' : '';
    let h = '<div class="mh-col">' + md + '<section class="hero"><div class="hero-top"><span class="t">Today</span><span class="badge-w">' + todayEv.length + ' shoot' + (todayEv.length === 1 ? '' : 's') + '</span></div>';
    if (todayEv.length) {
      h += '<div class="statgrid"><button type="button" class="stat" data-filter-go="all"><b>' + ready.length + '</b><span>ready</span></button>' +
        '<button type="button" class="stat honey" data-filter-go="short"><b>' + short.length + '</b><span>short on crew</span></button>' +
        (clash.length ? '<button type="button" class="stat peach" data-filter-go="clash"><b>' + clash.length + '</b><span>double-booked</span></button>' : '<button type="button" class="stat peach" data-filter-go="gear"><b>' + gear.length + '</b><span>short on gear</span></button>') + '</div>' +
        '<button type="button" class="pillbtn" data-go-date="' + t + '">Open today on the board</button>';
    } else h += '<p>No shoots today.' + (next ? ' Next: <b>' + esc(next.name) + '</b>, ' + esc(a.formatDay(next.date)) + '.' : '') + '</p><button type="button" class="pillbtn" data-go-date="' + (next ? next.date : '') + '">' + (next ? 'Open ' + esc(a.formatDay(next.date)) + ' on the board' : 'Open the board') + '</button>';
    h += '</section>';
    // needs you
    const u = window.MUTOS_UPDATES && window.MUTOS_UPDATES.summary ? window.MUTOS_UPDATES.summary() : null;
    const week = act.filter(e => e.date >= t && e.date <= addDays(t, 6));
    const needs = [];
    if (u && (u.pending.length || u.cant.length)) needs.push(['updates', 'honey', u.pending.length + u.cant.length, u.pending.length ? 'Day-off requests' : 'Can\'t make it', u.pending.length && u.cant.length ? 'and "can\'t make it"' : u.pending.length ? 'waiting for you' : 'crew who can\'t come']);
    const inbox = a.inboxCount(); if (inbox) needs.push(['inbox', 'lilac', inbox, 'Team Alignment', 'bookings to confirm']);
    const rent = a.rentalsToBook().length; if (rent) needs.push(['rentals', 'peach', rent, 'Rentals to book', 'with the vendors']);
    const wShort = week.filter(a.isShort).length; if (wShort) needs.push(['short', 'blush', wShort, 'Short on crew', 'in the next 7 days']);
    const wClash = week.filter(a.hasConflict).length; if (wClash) needs.push(['clash', 'peach', wClash, 'Double-booked', 'in the next 7 days']);
    const csum = window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.summary ? window.MUTOS_CLIENTS.summary() : null;
    if (sup()) needs.length = 0; // crew, gear and day-off decisions are not his; client itineraries are (below)
    if (csum && csum.toCheck) needs.splice(Math.min(1, needs.length), 0, ['clients', 'lilac', csum.toCheck, 'Client itineraries', 'sent by clients · venues already on the board']);
    if (photoWait.length && !sup()) needs.push(['teamphotos', 'sand', photoWait.length, 'Profile photos to approve', 'clients see them once you approve']);
    if ((leadDue.due || leadDue.fresh) && !sup()) needs.splice(0, 0, ['leads', 'blush', leadDue.due + leadDue.fresh, leadDue.due ? 'Follow-ups due' : 'New enquiries', leadDue.due ? (leadDue.mine ? leadDue.mine + ' yours · ' : '') + 'enquiries to call back' + (leadDue.fresh ? ' · ' + leadDue.fresh + ' new' : '') : 'nobody has called them yet']);
    if (phoneChanges.length && !sup()) needs.push(['phones', 'sand', phoneChanges.length, 'Phone numbers changed', 'by the team themselves']);
    if (csum && csum.payToCheck && !sup()) needs.splice(0, 0, ['paycheck', 'lilac', csum.payToCheck, 'Payments to check', 'clients said "we paid"']);
    if (csum && csum.requests && !sup()) needs.splice(0, 0, ['requests', 'peach', csum.requests, 'Service requests', 'clients asked for something more']);
    if (csum && csum.review && !sup()) needs.splice(0, 0, ['review', 'lilac', csum.review, 'Ready to check', 'work the editors handed over']);
    if (csum && csum.expired && !sup()) needs.push(['explinks', 'sand', csum.expired, 'Expired download links', 'delete the files on Drive, then clear the link']);
    if (csum && csum.overdue && !sup()) needs.splice(0, 0, ['cpay', 'peach', csum.overdue, 'Payments overdue', 'from clients']);
    if (csum && csum.dueSoon && !sup()) needs.push(['cpay', 'sand', csum.dueSoon, 'Payments due', 'in the next 7 days']);
    if (u && u.unconf.length && !sup()) needs.push(['updates', 'sand', u.unconf.length, 'Not confirmed', 'by crew, next 7 days']);
    if (u && u.data.length && !sup()) needs.push(['updates', 'sand', u.data.length, 'Data handover', 'still with the crew']);
    // bills and corrections from the team near the top, never hidden under "All" (24 Dec 2026, Ravi: "I can't see bill request in needs you now")
    if (billReqN && who && who.role === 'owner') needs.splice(0, 0, ['billreq', 'honey', billReqN, 'Bills to approve', 'bills and corrections from the team']);
    // memory cards (014_cards.sql): returned to the office and waiting, footage not copied for over a day, lost
    if (cardSum && !sup()) {
      if (cardSum.lost) needs.splice(0, 0, ['cards', 'peach', cardSum.lost, 'Card lost', 'check it now']);
      if (cardSum.holdOld) needs.splice(Math.min(1, needs.length), 0, ['cards', 'peach', cardSum.holdOld, 'Cards not copied', 'on hold for over a day']);
    }
    // "All" stays open after visiting a section and coming back (3 Dec 2026, Ravi); "Show less" closes it again
    const allOn = needsAll() && needs.length > 4;
    h += '<div class="sechead"><h2>Needs you</h2>' + (needs.length > 4 ? '<button type="button" class="allbtn" id="mh-needs-all" aria-expanded="' + allOn + '">' + (allOn ? 'Show less' : 'All ' + needs.length + ICON('chev').replace('<svg', '<svg width="14" height="14"')) + '</button>' : '') + '</div>';
    h += needs.length ? '<div class="needs" id="mh-needs">' + needs.map(([k, cls, n, title, sub], i) => '<button type="button" class="need ' + cls + '" data-need="' + k + '" data-newtab="/board.html?need=' + k + '"' + (i > 3 && !allOn ? ' hidden' : '') + '><span class="n">' + n + (k === 'inbox' || (k === 'updates' && i === 0) ? ' new' : '') + '</span><strong>' + esc(title) + '</strong><span>' + esc(sub) + '</span></button>').join('') + '</div>'
      : '<div class="allclear">Nothing needs you right now. 🎉</div>';
    // quick menu
    const cs = window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.summary ? window.MUTOS_CLIENTS.summary() : null;
    const ctx = { today: todayEv.length, short: sup() ? 0 : wShort, inbox: sup() ? 0 : inbox, rent, cs: cs && sup() ? Object.assign({}, cs, { overdue: 0, dueSoon: 0 }) : cs };
    h += '</div><div class="mh-col"><div class="sechead"><h2>Desks</h2></div><div class="desks" id="mh-desks">' + desks().map(d => {
      const n = deskCount(d, ctx);
      return '<button type="button" class="desk' + (d.cls ? ' ' + d.cls : '') + '" data-desk="' + d.k + '">' + ICON(d.ic) + '<b>' + esc(d.title) + '</b><small>' + esc(deskLine(d, ctx)) + '</small>' + (n ? '<span class="count">' + n + '</span>' : '') + '</button>';
    }).join('') + '</div>';
    // coming up
    const up = act.filter(e => e.date >= t).sort((x, y) => x.date.localeCompare(y.date) || String(x.slot).localeCompare(String(y.slot))).slice(0, 6);
    h += '<div class="sechead"><h2>Coming up</h2><button type="button" class="allbtn" data-tile="board">All' + ICON('chev').replace('<svg', '<svg width="14" height="14"') + '</button></div>';
    h += up.length ? up.map(e => {
      const d = new Date(e.date + 'T12:00:00'), need = a.crewNeeded(e.coverage), have = a.crewCount(e);
      const pill = a.hasConflict(e) ? '<span class="pill no">Double-booked</span>' : a.isShort(e) ? '<span class="pill wait">' + have + ' of ' + need + ' crew</span>' : a.isGearShort(e) ? '<span class="pill wait">Gear short</span>' : '<span class="pill ok">Ready</span>';
      return '<button type="button" class="evrow" data-go-date="' + e.date + '"><span class="dblock"><b>' + d.getDate() + '</b><span>' + d.toLocaleDateString('en-IN', { month: 'short' }) + '</span></span><span class="txt"><b>' + esc(e.name) + '</b><span>' + esc([e.date === t ? 'Today' : e.date === addDays(t, 1) ? 'Tomorrow' : d.toLocaleDateString('en-IN', { weekday: 'short' }), e.slot, e.location].filter(Boolean).join(' · ')) + '</span></span>' + pill + '</button>';
    }).join('') : '<div class="allclear">No upcoming shoots on the board.</div>';
    h += '</div>';
    const body = document.getElementById('mh-body');
    const y = window.scrollY;
    body.innerHTML = h;
    window.scrollTo(0, y);
    // actions
    body.querySelectorAll('[data-filter-go]').forEach(b => b.addEventListener('click', () => toBoard(() => { const f = document.querySelector('#sb-filter-chips [data-filter="' + b.dataset.filterGo + '"]'); if (f) f.click(); a.goToDate(t); })));
    body.querySelectorAll('[data-go-date]').forEach(b => b.addEventListener('click', () => toBoard(() => { if (b.dataset.goDate) a.goToDate(b.dataset.goDate); })));
    body.querySelectorAll('[data-need]').forEach(b => b.addEventListener('click', () => runNeed(b.dataset.need)));
    const na = document.getElementById('mh-needs-all'); if (na) na.addEventListener('click', () => { needsAll(!allOn); render(); });
    body.querySelectorAll('[data-desk]').forEach(b => b.addEventListener('click', () => openDesk(b.dataset.desk)));
    body.querySelectorAll('[data-tile]').forEach(b => b.addEventListener('click', () => runTile(b.dataset.tile)));
  }
  const needsAll = v => { try { if (v === undefined) return sessionStorage.getItem('mutos-needs-all') === '1'; sessionStorage.setItem('mutos-needs-all', v ? '1' : '0'); } catch (e) { return false; } return v; };
  // a Needs you card (also from a link: board.html?need=<k>, e.g. opened in a new tab)
  function runNeed(k) {
    const a = api(); if (!a) return;
    {
      if (k === 'updates') openUpdates(); else if (k === 'inbox') a.openInbox(); else if (k === 'rentals') a.openRentals(); else if (k === 'clients') openClients({ fresh: true }); else if (k === 'cpay') openClients(); else if (k === 'paycheck') window.MUTOS_CLIENTS.payments(); else if (k === 'requests') window.MUTOS_CLIENTS.requests(); else if (k === 'explinks') window.MUTOS_CLIENTS.expired(); else if (k === 'review') window.MUTOS_CLIENTS.review(); else if (k === 'phones') phonesWin(); else if (k === 'billreq') { if (!window.MUTOS_BILLREQ_TAB() && a.openBillRequests) a.openBillRequests('pending'); } else if (k === 'leads') (window.MUTOS_GO || (u => location.assign(u)))('/sales.html?tab=leads'); else if (k === 'teamphotos') photosWin(); else if (k === 'cards') (window.MUTOS_GO || (u => location.assign(u)))(cardSum && cardSum.holdOld && !cardSum.toOffice ? '/cards.html?tab=copy' : '/cards.html');
      else if (k === 'short' || k === 'clash') toBoard(() => { const f = document.querySelector('#sb-filter-chips [data-filter="' + (k === 'short' ? 'short' : 'clash') + '"]'); if (f) f.click(); window.scrollTo(0, 0); });
    }
  }
  // links into this page (a phone notice, or a button opened in a new tab, 3 Dec 2026): ?clients=new · ?need=<k> · ?desk=<k> · ?tile=<k>
  function deepLink() {
    const q = new URLSearchParams(location.search), cl = q.get('clients'), need = q.get('need'), desk = q.get('desk'), tile = q.get('tile');
    if (!(cl || need || desk || tile)) return;
    ['clients', 'need', 'desk', 'tile'].forEach(k => q.delete(k));
    history.replaceState(history.state, '', location.pathname + (q.toString() ? '?' + q : '') + location.hash);
    let n = 0; const w = setInterval(() => {
      if (++n > 100) { clearInterval(w); return; }
      if (!api() || ((cl || need) && !window.MUTOS_CLIENTS)) return;
      clearInterval(w);
      setTimeout(() => { if (cl === 'new') window.MUTOS_CLIENTS.open({ fresh: true }); else if (need) runNeed(need); else if (desk && desks().some(x => x.k === desk)) { if (view() !== 'home') show('home'); openDesk(desk); } else if (tile) runTile(tile); }, 300);
    }, 200);
  }

  // the Clients tab (board.html?only=clients): the Clients window fills the tab and is always there
  // one client's page as its own tab (board.html?only=client&k=…, 18 Dec 2026): clients.js keeps it open until its ✕
  function onlyClient() {
    onlyCss();
    const k = new URLSearchParams(location.search).get('k') || '';
    const w = setInterval(() => { if (api() && window.MUTOS_CLIENTS && window.MUTOS_CLIENTS.page) { clearInterval(w); window.MUTOS_CLIENTS.page(k, { reload: true }); } }, 200);
  }
  function onlyCss() {
    if (document.getElementById('mutos-only-css')) return;
    const st = document.createElement('style'); st.id = 'mutos-only-css';
    st.textContent = 'html.mutos-only #mutos-bar,html.mutos-only #mutos-home,html.mutos-only .mh-bottom,html.mutos-only .mh-nav,html.mutos-only #mutos-back,html.mutos-only #mutos-reload{display:none!important}' +
      'html.mutos-only body{overflow:hidden}html.mutos-only .sb-modal-overlay{background:var(--bg,#fbf6f2);padding:12px;align-items:stretch}' +
      'html.mutos-only .sb-modal-overlay>.sb-modal{max-width:min(1100px,100%);max-height:none;height:100%;margin:0 auto;box-shadow:0 2px 14px rgba(42,30,34,.1)}';
    document.head.appendChild(st);
  }
  // the Bill requests tab (board.html?only=billreq): the window fills the tab and comes back when a window opened from it closes
  function onlyBillReq() {
    onlyCss(); let t = null;
    document.addEventListener('mutos:billreq', () => { try { if (window.top !== window) window.top.document.dispatchEvent(new Event('mutos:billreq')); } catch (e) {} });   // Home's count follows
    const ready = () => api() && api().openBillRequests;
    const show = () => { if (ready()) api().openBillRequests('pending'); };
    new MutationObserver(() => { clearTimeout(t); t = setTimeout(() => { if (!document.getElementById('sb-active-modal')) show(); }, 350); }).observe(document.body, { childList: true });
    const w = setInterval(() => { if (ready()) { clearInterval(w); show(); } }, 200);
  }
  function onlyClients() {
    onlyCss();
    let fresh = /[?&]clients=new/.test(location.search), t = null;
    const ready = () => api() && window.MUTOS_CLIENTS;
    const show = () => { if (!ready()) return; const o = fresh; fresh = false; window.MUTOS_CLIENTS.open(o ? { fresh: true } : undefined); };
    const back = () => { clearTimeout(t); t = setTimeout(() => { if (!document.getElementById('sb-active-modal')) show(); }, 350); };
    new MutationObserver(back).observe(document.body, { childList: true });
    window.addEventListener('message', e => { if (e.origin === location.origin && e.data && e.data.mutosClients === 'new') { fresh = true; show(); } });
    const w = setInterval(() => { if (ready()) { clearInterval(w); show(); } }, 200);
  }

  // my attendance today (anyone with an active employees row except the owner)
  async function loadMyDay() {
    if (!who || who.role === 'owner') return;
    try {
      const c = await app.client(), today = dstr(new Date());
      const e = await c.from('employees').select('email, active').eq('email', who.email).maybeSingle();
      if (e.error || !e.data || !e.data.active) { if (myDay) { myDay = null; render(); } return; }
      const p = await c.from('att_punch').select('kind, at').eq('email', who.email).eq('day', today);
      const list = (p.data || []).sort((x, y) => String(x.at).localeCompare(String(y.at))), last = list[list.length - 1];
      const tm = x => new Date(x.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
      const inP = list.find(x => x.kind === 'in');
      const next = !last ? { text: 'Not checked in yet today', action: 'Check in' } : last.kind === 'out' ? { text: 'Checked in ' + tm(inP || last) + ' · out ' + tm(last), action: 'Open' }
        : last.kind === 'lunch_out' ? { text: 'On lunch break since ' + tm(last), action: 'Back' } : { text: 'Checked in at ' + tm(inP || last), action: 'Check out' };
      if (myDay && myDay.text === next.text) return;
      myDay = next; render();
    } catch (e) {}
  }
  // phone numbers the team changed themselves (039): Needs you until the admin / manager has seen them
  // enquiries on the Sales desk (050): follow-ups due today or earlier, and new ones nobody has planned a follow-up for
  async function loadLeads() {
    if (!who || !['owner', 'manager'].includes(who.role)) return;
    try {
      const c = await app.client(), { data, error } = await c.from('leads').select('id, status, next_follow, assigned_to').in('status', ['new', 'contacted', 'quoted']).limit(1000);
      if (error) return;
      const t = dstr(new Date()), d = (data || []).filter(l => l.next_follow && l.next_follow <= t), f = (data || []).filter(l => l.status === 'new' && !l.next_follow);
      const next = { due: d.length, fresh: f.length, mine: d.filter(l => l.assigned_to === who.email).length };
      const was = JSON.stringify(leadDue); leadDue = next; if (was !== JSON.stringify(next)) render();
    } catch (e) {}
  }
  let billReqN = 0;
  async function loadBillReqs(tries) {
    if (!who || who.role !== 'owner') return;
    const a = api(); if (!a || !a.billReqCount) { if ((tries || 0) < 40) setTimeout(() => loadBillReqs((tries || 0) + 1), 1500); return; }   // the board attaches after its first load
    const n = await a.billReqCount(); if (n !== billReqN) { billReqN = n; render(); }
  }
  async function loadPhones() {
    if (!who || !['owner', 'manager'].includes(who.role)) return;
    try {
      const c = await app.client(), { data, error } = await c.from('phone_changes').select('*').is('seen_at', null).order('at', { ascending: false }).limit(200);
      if (error) return;
      const next = data || [], was = phoneChanges.map(x => x.id).join(); phoneChanges = next;
      if (was !== next.map(x => x.id).join()) render();
    } catch (e) {}
  }
  function phonesWin() {
    const a = api(); if (!a) return;
    const fmt = t => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const modal = a.makeModal(a.modalHead('Phone numbers changed', 'Your team changed these themselves. The board, crew pages and clients\' "Your team" card already use the new number.') +
      '<div class="sb-modal-list" id="ph-list">' + (phoneChanges.length ? phoneChanges.map(x => '<div class="sb-manage-row ph-row" style="display:block;padding:9px 8px"><b>' + esc(x.name) + '</b><br><span class="sb-manage-sub">' +
        esc((x.old_phone || 'no number') + ' → ' + x.new_phone + ' · ' + fmt(x.at)) + '</span></div>').join('') : '<p class="sb-modal-empty">Nothing new.</p>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="ph-later">Later</button><button type="button" id="ph-ok">Seen ✓</button></div>', false);
    modal.querySelector('#ph-later').addEventListener('click', a.closeModal);
    modal.querySelector('#ph-ok').addEventListener('click', async () => {
      const c = await app.client(), { data, error } = await c.rpc('phone_changes_seen', { p_ids: phoneChanges.map(x => x.id) });
      if (error || !data || data.error) { a.toast(error ? error.message : data.error); return; }
      phoneChanges = []; a.closeModal(); render();
    });
  }
  // profile photos the team sent (040): Needs you until the admin / manager approves or turns them down
  async function loadTeamPhotos() {
    if (!who || !['owner', 'manager'].includes(who.role)) return;
    try {
      const c = await app.client(), { data, error } = await c.from('team_photos').select('*').eq('status', 'pending').order('at', { ascending: true }).limit(100);
      if (error) return;
      const next = data || [], was = photoWait.map(x => x.id).join(); photoWait = next;
      if (was !== next.map(x => x.id).join()) render();
    } catch (e) {}
  }
  function photosWin() {
    const a = api(); if (!a) return;
    const fmt = t => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    const row = x => '<div class="sb-manage-row tp-row" data-tp="' + x.id + '" style="display:flex;gap:12px;align-items:center;padding:10px 8px">' +
      '<span class="tph" data-pid="' + esc(x.upload) + '" style="width:72px;height:72px;font-size:26px;border-radius:50%;flex:0 0 auto;background:#f1e2dc center/cover no-repeat;display:inline-flex;align-items:center;justify-content:center;color:#7d3a4b;cursor:zoom-in">' + esc(String(x.name || '?').charAt(0).toUpperCase()) + '</span>' +
      '<div style="flex:1;min-width:0"><b>' + esc(x.name) + '</b><br><span class="sb-manage-sub">sent ' + esc(fmt(x.at)) + '</span>' +
      '<div style="display:flex;gap:6px;margin-top:8px;flex-wrap:wrap"><button type="button" class="tp-ok">Approve ✓</button><button type="button" class="secondary tp-no">Not this one</button></div>' +
      '<div class="tp-why" hidden style="margin-top:8px"><input type="text" class="tp-wtxt" maxlength="200" placeholder="Why? (they see this), e.g. face not clear" style="width:100%"><button type="button" class="tp-send" style="margin-top:6px">Send</button></div></div></div>';
    const modal = a.makeModal(a.modalHead('Profile photos to approve', 'Once approved, clients see the photo on their "Your team" card and the team sees it on shoots. Tap a photo to see it big.') +
      '<div class="sb-modal-list" id="tp-list">' + (photoWait.length ? photoWait.map(row).join('') : '<p class="sb-modal-empty">Nothing waiting.</p>') + '</div>' +
      '<div class="sb-modal-foot"><button type="button" class="secondary" id="tp-close">Close</button></div>', false);
    app.client().then(c => { if (window.MutosPhotos) window.MutosPhotos.fill(modal, c); });
    modal.querySelector('#tp-close').addEventListener('click', a.closeModal);
    const decide = async (el, ok, why) => {
      const id = +el.dataset.tp, c = await app.client(), { data, error } = await c.rpc('team_photo_decide', { p_id: id, p_approve: ok, p_why: why || null });
      if (error || !data || data.error) { a.toast(error ? error.message : data.error); return; }
      photoWait = photoWait.filter(x => x.id !== id); el.remove(); a.toast(ok ? 'Approved' : 'Turned down, they will see why'); render();
      if (!modal.querySelector('.tp-row')) modal.querySelector('#tp-list').innerHTML = '<p class="sb-modal-empty">Nothing waiting.</p>';
    };
    modal.querySelectorAll('.tp-row').forEach(el => {
      el.querySelector('.tp-ok').addEventListener('click', () => decide(el, true));
      el.querySelector('.tp-no').addEventListener('click', () => { el.querySelector('.tp-why').hidden = false; el.querySelector('.tp-wtxt').focus(); });
      el.querySelector('.tp-send').addEventListener('click', () => { const w = el.querySelector('.tp-wtxt').value.trim(); if (!w) { a.toast('Write a short reason'); return; } decide(el, false, w); });
      el.querySelector('.tph').addEventListener('click', () => { const x = photoWait.find(y => y.id === +el.dataset.tp); if (x && window.MutosPhotos && window.MutosPhotos.view) app.client().then(c => window.MutosPhotos.view(c, [{ pid: x.upload, title: x.name }], 0)); });
    });
  }
  // memory cards for Needs you and the Work desk (quietly nothing before 014_cards.sql is run)
  async function loadCards() {
    try {
      const c = await app.client();
      const [k, m] = await Promise.all([c.from('cards').select('id, data, data_since, condition'), c.from('card_moves').select('id, to_person').eq('status', 'pending')]);
      if (k.error) return;
      const ks = k.data || [], day = Date.now() - 864e5;
      const next = { hold: ks.filter(x => x.data === 'hold').length, holdOld: ks.filter(x => x.data === 'hold' && x.data_since && new Date(x.data_since).getTime() < day).length,
        lost: ks.filter(x => x.condition === 'lost').length, toOffice: (m.data || []).filter(x => !x.to_person).length };
      if (JSON.stringify(next) === JSON.stringify(cardSum)) return;
      const was = cardSum; cardSum = next;
      if (was || next.hold || next.toOffice || next.lost) render();   // nothing to show: no redraw
    } catch (e) {}
  }

  // ---------- start ----------
  document.addEventListener('DOMContentLoaded', async () => {
    try { who = await app.me(); } catch (e) { return; }
    if (!who || !['owner', 'manager', 'supervisor'].includes(who.role)) return; // shim.js sends everyone else away
    buildChrome();
    watchReturn();
    apply();
    // Back from a page opened from a desk: that desk opens again
    { const k = window.MUTOS_NAV && window.MUTOS_NAV.deskBack(); if (k) setTimeout(() => openDesk(k), 200);
      // reloaded while a desk was open: open it again (3 Dec 2026, Ravi: reload stays on the same page)
      else { let d = null; try { const n = performance.getEntriesByType('navigation')[0]; if (n && n.type === 'reload') d = sessionStorage.getItem('mutos-desk-open'); else sessionStorage.removeItem('mutos-desk-open'); } catch (e) {}
        if (d && view() === 'home' && desks().some(x => x.k === d)) setTimeout(() => openDesk(d), 200); } }
    // redraw Home when the board changes (its summary line is redrawn on every change) and when Team updates change
    const watch = () => { const s = document.getElementById('sb-summary'); if (s) new MutationObserver(render).observe(s, { childList: true, subtree: true }); };
    watch();
    document.addEventListener('mutos:updates', render);
    loadTeamPhotos(); setInterval(loadTeamPhotos, 5 * 60 * 1000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadTeamPhotos(); });
    loadLeads(); setInterval(loadLeads, 5 * 60 * 1000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadLeads(); });
    loadBillReqs(); setInterval(loadBillReqs, 5 * 60 * 1000); document.addEventListener('mutos:billreq', () => loadBillReqs()); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadBillReqs(); });
    loadPhones(); setInterval(loadPhones, 5 * 60 * 1000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadPhones(); });
    loadCards(); setInterval(loadCards, 5 * 60 * 1000); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { loadCards(); loadMyDay(); } });
    loadMyDay(); setInterval(loadMyDay, 2 * 60 * 1000);
    // cards and drives given to me (or returned to the office): a banner above everything until accepted or "not received"
    if (window.MutosInbox) (async () => {
      try {
        const c = await app.client(), pr = await c.from('people').select('id, skills').eq('email', who.email).maybeSingle(), p = (pr && pr.data) || null;
        window.MutosInbox.mount(document.getElementById('mh-inbox'), { c, staff: ['owner', 'manager'].includes(who.role), personId: p ? p.id : null, keeper: !!(p && (p.skills || []).includes('data')), drivesHref: '/desk.html?tab=drives', toast, onChange: () => loadCards() });
      } catch (e) {}
    })();
    const wait = setInterval(() => { if (api()) { clearInterval(wait); render(); } }, 300);
    deepLink();
    if (ONLY === 'clients') onlyClients(); else if (ONLY === 'client') onlyClient(); else if (ONLY === 'billreq') onlyBillReq();
    // the board's own windows close back to whatever was showing; refresh Home when one closes
    new MutationObserver(() => { if (!document.getElementById('sb-active-modal')) render(); }).observe(document.body, { childList: true });
  });
})();
