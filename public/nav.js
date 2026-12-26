// Going back, everywhere in the studio app (20 Nov 2026, Ravi: "There must be always a back button on any page. No page should
// take to home or desk's home when pressed back. It must always go back only.")
//   · a "‹ Back" button at the start of every page's top bar (header.hdr or the Home bar #mutos-bar): it closes an open window or
//     sheet first, else goes to the page you came from; only when you came from nowhere in the app does it go to your first page
//   · the phone's back gesture / browser Back closes an open window or sheet instead of leaving the page (each open window adds one
//     step to the history; closing it with its own button takes that step away again)
//   · coming Back to the studio Home from a page opened from a desk reopens that desk (home.js calls MUTOS_NAV.deskLeft / deskBack)
// Families (client.html), the sign-in page and the office kiosk do not load this.
(function () {
  const OPEN = '.sheet-bg, .sb-modal-overlay, #att-profile, #photo-view';
  let role = null, pushed = false, ignore = 0, leaving = false;
  window.addEventListener('beforeunload', () => { leaving = true; });
  window.addEventListener('pageshow', () => { leaving = false; });
  const openOnes = () => [...document.querySelectorAll(OPEN)].filter(el => el.isConnected && getComputedStyle(el).display !== 'none');
  const sameOrigin = u => { try { return new URL(u).origin === location.origin; } catch (e) { return false; } };
  const fromApp = () => !!document.referrer && sameOrigin(document.referrer) && !/\/(index\.html)?$/.test(new URL(document.referrer).pathname);
  let moved = false;   // a step taken inside this page (Home ⇄ Board)
  const homePath = () => (window.mutosApp && role ? window.mutosApp.homeFor(role) : '/');
  const onHome = () => location.pathname === homePath() && !location.hash;
  // inside a tab of the studio page (tabs.js, computers): the page lives in a frame
  const shell = (() => { try { return window.parent !== window && window.parent.MUTOS_TABS ? window.parent.MUTOS_TABS : null; } catch (e) { return null; } })();
  const canBack = () => shell ? moved : history.length > 1 && (fromApp() || moved);

  // close the top window / sheet the way its own buttons would
  function closeTop() {
    const list = openOnes(), top = list[list.length - 1]; if (!top) return false;
    // a window's own "← Back" first (it goes to the window before), then its close / cancel
    const x = ['[id$="-back"]', '.mh-x', '#dclose', '[id$="-cx"]', '[id$="-close"]', '[id$="-x"]', '#cl-done', '[id$="-done"]', '.ap-close'].map(q => top.querySelector(q)).find(Boolean);
    if (x) x.click(); else if (top.id === 'sb-active-modal') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    else top.remove();
    if (top.isConnected) top.remove();
    return true;
  }
  // something typed in an open window that a reload would lose
  const typedInWindow = () => openOnes().some(w => [...w.querySelectorAll('input, textarea')].some(i => i.type !== 'checkbox' && i.type !== 'radio' && i.type !== 'file' && i.value !== i.defaultValue && i.value.trim() !== ''));
  async function reload() {
    const r = document.getElementById('mutos-reload');
    if (typedInWindow() && !confirm('Reload? What you typed in the open window will be lost.')) return;
    let up = 0; try { up = window === window.top || window.__mutosUploadPage ? Number(window.top.__mutosUploading) || 0 : 0; } catch (e) {}
    if (up && !confirm('Uploads to Google Drive are still going. Reloading stops them (you can pick the folder again later). Reload?')) return;
    let dn = 0; try { dn = window === window.top ? Number(window.__mutosDownloading) || 0 : 0; } catch (e) {}   // the Downloader runs in the studio window
    if (dn && !confirm('Downloads are still going. Reloading pauses them (tap ⬇ → Resume afterwards: what is saved is skipped). Reload?')) return;
    if (r) { r.disabled = true; r.classList.add('spin'); }
    // the board saves 0.35 s after a change: wait until nothing has been on its way for 0.6 s (at most 8 s)
    const busy = () => (window.__mutosInflight ? window.__mutosInflight() : 0) > 0;
    const until = Date.now() + 8000; let quietSince = busy() ? 0 : Date.now();
    while (Date.now() < until) {
      await new Promise(x => setTimeout(x, 100));
      if (busy()) quietSince = 0; else if (!quietSince) quietSince = Date.now(); else if (Date.now() - quietSince >= 600) break;
    }
    leaving = true; window.__mutosLeaving = true;
    location.reload();
  }
  function back() {
    if (closeTop()) return;
    if (canBack()) { history.back(); return; }
    if (shell) { shell.home(); return; }
    if (!onHome()) location.href = homePath();
  }

  // one history step while something is open, so Back closes it
  let t = 0;
  function reconcile() {
    clearTimeout(t);
    t = setTimeout(() => {
      const any = openOnes().length > 0;
      if (any && !pushed) { history.pushState({ mutosSheet: 1 }, '', location.href); pushed = true; }
      else if (!any && pushed) {
        pushed = false;
        if (!leaving && history.state && history.state.mutosSheet) { ignore++; history.back(); }   // take our step away again (only if nothing moved on since)
      }
      paint();
    }, 30);
  }
  window.addEventListener('popstate', e => {
    if (ignore) { ignore--; return; }
    if (pushed) {   // Back while a window was open: close it, stay here
      pushed = false; closeTop(); reconcile(); return;
    }
    if (e.state && e.state.mutosSheet && !openOnes().length) { ignore++; history.back(); return; }   // a leftover step: skip it
    moved = true; paint();
  }, true);
  window.addEventListener('hashchange', () => { moved = true; paint(); });
  new MutationObserver(reconcile).observe(document.documentElement, { childList: true, subtree: true });

  // the button
  function paint() {
    const b = document.getElementById('mutos-back'); if (!b) return;
    b.hidden = !shell && !openOnes().length && !canBack() && onHome();
  }
  function mount() {
    const host = document.querySelector('#mutos-bar, header.hdr');
    if (!host) return false;
    if (document.getElementById('mutos-back')) return true;
    const b = document.createElement('button');
    b.type = 'button'; b.id = 'mutos-back'; b.className = 'mutos-back'; b.setAttribute('aria-label', 'Back'); b.innerHTML = '<span aria-hidden="true">‹</span> Back';
    b.addEventListener('click', back);
    host.insertBefore(b, host.firstChild);
    // ↻ Reload, right after Back (24 Nov 2026, Ravi: "Reload button on every desk or page"; a Home Screen app has no reload of its own).
    // Inside a computer tab it reloads only that tab. It first lets the board's last saves reach the server.
    const r = document.createElement('button');
    r.type = 'button'; r.id = 'mutos-reload'; r.className = 'mutos-back mutos-reload'; r.title = 'Reload'; r.setAttribute('aria-label', 'Reload this page');
    r.innerHTML = '<span aria-hidden="true">↻</span>';
    r.addEventListener('click', reload);
    b.after(r);
    paint(); return true;
  }
  const style = document.createElement('style');
  style.textContent = '.mutos-reload{padding:0;width:36px;justify-content:center;margin-left:-2px}.mutos-reload span{font-size:19px;margin-top:0}.mutos-reload.spin span{display:inline-block;animation:mutosSpin .8s linear infinite}@keyframes mutosSpin{to{transform:rotate(360deg)}}' + '.mutos-back{display:inline-flex;align-items:center;gap:4px;min-height:36px;padding:0 12px 0 8px;margin-right:6px;border:0;border-radius:999px;background:#fff;box-shadow:0 1px 3px rgba(42,30,34,.12);color:#2a1e22;font:600 14px/1 inherit;cursor:pointer;flex:0 0 auto}.mutos-back span{font-size:22px;line-height:1;margin-top:-2px}.mutos-back[hidden]{display:none}';
  document.head.appendChild(style);
  // On a phone every window opens as its own page with "‹ Back" on top, not as a pop-up over the page
  // (23 Nov 2026, Ravi: "Do not open anything as pop up. Open them as the next page with back option.")
  // The bar sits in the window's backdrop before the window itself, so nothing inside the window changes; computers keep pop-ups.
  const PAGE_W = 700;
  const isPhone = () => window.matchMedia('(max-width: ' + PAGE_W + 'px)').matches;
  const panelOf = el => el.querySelector(':scope > .sheet, :scope > .sb-modal, :scope > [role=dialog]') || [...el.children].find(c => !c.classList.contains('mutos-pagebar'));
  const titleOf = p => { const h = p && p.querySelector('.sb-modal-title, .mh-sheet-head b, h3, h2, h1'); return h ? h.textContent.replace(/\s+/g, ' ').trim().slice(0, 60) : ''; };
  function pages() {
    document.querySelectorAll('.sheet-bg, .sb-modal-overlay').forEach(ov => {
      if (!ov.isConnected) return;
      let bar = ov.querySelector(':scope > .mutos-pagebar');
      if (!bar) {
        bar = document.createElement('div'); bar.className = 'mutos-pagebar';
        bar.innerHTML = '<button type="button" class="mutos-back mutos-pageback" aria-label="Back"><span aria-hidden="true">‹</span> Back</button><b class="mutos-pagetitle"></b>';
        bar.querySelector('button').addEventListener('click', e => { e.stopPropagation(); const list = openOnes(); if (list[list.length - 1] === ov) closeTop(); else ov.remove(); });
        bar.addEventListener('click', e => e.stopPropagation());
        ov.insertBefore(bar, ov.firstChild);
      }
      const t = titleOf(panelOf(ov)), tb = bar.querySelector('.mutos-pagetitle');
      if (tb.textContent !== t) tb.textContent = t;
    });
  }
  const pstyle = document.createElement('style');
  pstyle.textContent = '.mutos-pagebar{display:none}' +
    '@media (max-width:' + PAGE_W + 'px){' +
    '.sheet-bg,.sb-modal-overlay{display:flex!important;flex-direction:column!important;align-items:stretch!important;justify-content:flex-start!important;padding:0!important;background:var(--bg,#fbf6f3)!important;z-index:1200!important;animation:mutosPageIn .18s ease-out}' +
    '.mutos-pagebar{display:flex;align-items:center;gap:8px;flex:0 0 auto;padding:max(8px,env(safe-area-inset-top)) 12px 8px;background:var(--bg,#fbf6f3);border-bottom:1px solid rgba(42,30,34,.08);position:relative;z-index:3}' +
    '.mutos-pagetitle{font:700 16px/1.2 inherit;color:#2a1e22;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.sheet-bg>.sheet,.sb-modal-overlay>.sb-modal,.sheet-bg>:not(.mutos-pagebar),.sb-modal-overlay>:not(.mutos-pagebar){flex:1 1 auto!important;width:100%!important;max-width:none!important;max-height:none!important;min-height:0!important;height:auto!important;margin:0!important;border-radius:0!important;box-shadow:none!important;overflow:auto;-webkit-overflow-scrolling:touch}' +
    '.sheet-bg>.sheet{padding-bottom:max(24px,env(safe-area-inset-bottom))!important}' +
    '}' +
    '@keyframes mutosPageIn{from{transform:translateX(24px);opacity:.6}to{transform:none;opacity:1}}';
  document.head.appendChild(pstyle);
  new MutationObserver(() => { clearTimeout(pages.t); pages.t = setTimeout(pages, 0); }).observe(document.documentElement, { childList: true, subtree: true });

  function start() { if (!mount()) { let n = 0; const iv = setInterval(() => { if (mount() || ++n > 100) clearInterval(iv); }, 100); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  if (window.mutosApp) window.mutosApp.me().then(m => { role = m && m.role; paint(); }).catch(() => {});

  if (shell) {
    document.addEventListener('click', e => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a[href]'); if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      let u; try { u = new URL(a.getAttribute('href'), location.href); } catch (x) { return; }
      if (u.origin !== location.origin || !/\.html$/.test(u.pathname) || u.pathname === location.pathname) return;
      e.preventDefault();
      if (/\/board\.html$/.test(u.pathname)) shell.home(); else if (!shell.open(u.pathname + u.search + u.hash)) location.href = u.href;
    }, true);
  }
  // desks on the studio Home: remember the desk a page was opened from, reopen it when coming Back
  const KEY = 'mutos-desk-return';
  // Reload stays on the same page (3 Dec 2026, Ravi: "Whenever a page is reloaded, it must reload to the same page and not the
  // home page or main page of the desk"): pages call keep(tab) when their tab changes; the address gets ?tab=<tab>, so a reload
  // (↻, pull-down, the browser) opens that tab again. One-time openers (?new=, ?doc=, ?lead=, ?drive=…) are dropped when the
  // person moves to another tab, so a reload never reopens an old form.
  const ONCE = ['new', 'what', 'doc', 'lead', 'link', 'client', 'drive', 'item'];
  function keep(tab) {
    try {
      const u = new URL(location.href), was = u.searchParams.get('tab');
      if (was === tab) return;
      if (was !== null || performance.now() > 2500) ONCE.forEach(k => u.searchParams.delete(k));
      u.searchParams.set('tab', tab);
      history.replaceState(history.state, '', u.pathname + u.search + u.hash);
      if (window.parent !== window && window.parent.MUTOS_TABS && window.parent.MUTOS_TABS.saveNow) window.parent.MUTOS_TABS.saveNow();
    } catch (e) {}
  }
  // ── Open in a new tab (3 Dec 2026, Ravi: "Give a right click option on buttons wherever possible to open that in new tab") ──
  // On a computer, a right-click on a button that leads somewhere shows a small menu: Open in new tab · Open in new window · Copy
  // link; ⌘/Ctrl-click and middle-click open a new tab straight away (like a link). Buttons that lead somewhere: [data-newtab="url"],
  // page tabs (.tab[data-tab], the Sales menu [data-go]), the Studio Home desks / tiles / top bar. Real links keep the browser's menu.
  const fine = () => { try { return matchMedia('(hover: hover) and (pointer: fine)').matches; } catch (e) { return false; } };
  const here = () => location.pathname.replace(/\/$/, '/index.html');
  function linkOf(t) {
    if (!t || !t.closest || t.closest('a[href]')) return null;
    const el = t.closest('[data-newtab], .tab[data-tab], [data-desk], [data-open-desk], [data-tile], [data-mh-view], .mb-side [data-go], .mb-bottom [data-go]');
    if (!el || el.disabled) return null;
    const d = el.dataset;
    if (d.newtab) return d.newtab;
    if (d.go && /sales\.html$/.test(here()) && d.go !== 'more') return '/sales.html?tab=' + encodeURIComponent(d.go);
    if (d.tab && el.classList.contains('tab')) return here() + '?tab=' + encodeURIComponent(d.tab);
    if (d.desk || d.openDesk) return '/board.html?desk=' + encodeURIComponent(d.desk || d.openDesk);
    if (d.tile && el.tagName !== 'A') return d.tile === 'board' ? '/board.html#board' : '/board.html?tile=' + encodeURIComponent(d.tile);
    if (d.mhView) return d.mhView === 'board' ? '/board.html#board' : '/board.html';
    return null;
  }
  const openNew = (url, win) => { const w = window.open(url, '_blank', win ? 'noopener,width=1280,height=860' : 'noopener'); if (w) try { w.opener = null; } catch (e) {} };
  let menu = null;
  const closeMenu = () => { if (menu) { menu.remove(); menu = null; } };
  function showMenu(x, y, url) {
    closeMenu();
    if (!document.getElementById('mutos-ctx-css')) { const st = document.createElement('style'); st.id = 'mutos-ctx-css';
      st.textContent = '#mutos-ctx{position:fixed;z-index:5000;min-width:200px;background:#fff;border:1px solid rgba(42,30,34,.12);border-radius:10px;box-shadow:0 10px 30px rgba(42,30,34,.18);padding:5px;font:14px/1.2 -apple-system,"Segoe UI",Roboto,"Open Sans",sans-serif;color:#2a1e22}' +
        '#mutos-ctx button{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;padding:8px 10px;border-radius:6px;font:inherit;color:inherit;text-align:left;cursor:pointer}' +
        '#mutos-ctx button:hover,#mutos-ctx button:focus-visible{background:#9e4f62;color:#fff;outline:none}#mutos-ctx hr{border:0;border-top:1px solid rgba(42,30,34,.1);margin:4px 6px}#mutos-ctx kbd{margin-left:auto;font:12px inherit;opacity:.6}';
      document.head.appendChild(st); }
    const mac = /Mac/.test(navigator.platform || '');
    menu = document.createElement('div'); menu.id = 'mutos-ctx'; menu.setAttribute('role', 'menu');
    menu.innerHTML = '<button type="button" role="menuitem" data-act="tab">Open in new tab<kbd>' + (mac ? '⌘' : 'Ctrl') + '-click</kbd></button><button type="button" role="menuitem" data-act="win">Open in new window</button><hr><button type="button" role="menuitem" data-act="copy">Copy link</button>';
    document.body.appendChild(menu);
    const r = menu.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + 'px'; menu.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + 'px';
    menu.addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act; closeMenu();
      if (act === 'copy') { const full = new URL(url, location.href).href; (navigator.clipboard ? navigator.clipboard.writeText(full) : Promise.reject()).catch(() => prompt('Copy this link', full)); }
      else openNew(url, act === 'win'); });
    menu.querySelector('button').focus();
  }
  document.addEventListener('contextmenu', e => { if (!fine()) return; const url = linkOf(e.target); if (!url) { closeMenu(); return; } e.preventDefault(); showMenu(e.clientX, e.clientY, url); });
  // ⌘/Ctrl-click or Shift-click: a new tab / window instead of the button's own action (capture: before the page's handlers)
  window.addEventListener('click', e => { if (!(e.metaKey || e.ctrlKey || e.shiftKey) || e.button !== 0) return; const url = linkOf(e.target); if (!url) return; e.preventDefault(); e.stopImmediatePropagation(); openNew(url, e.shiftKey && !(e.metaKey || e.ctrlKey)); }, true);
  window.addEventListener('auxclick', e => { if (e.button !== 1) return; const url = linkOf(e.target); if (!url) return; e.preventDefault(); openNew(url); }, true);
  window.addEventListener('mousedown', e => { if (e.button === 1 && linkOf(e.target)) e.preventDefault(); }, true);   // no auto-scroll circle
  document.addEventListener('pointerdown', e => { if (menu && !menu.contains(e.target)) closeMenu(); }, true);
  document.addEventListener('keydown', e => { if (menu && e.key === 'Escape') { e.stopPropagation(); closeMenu(); } }, true);
  window.addEventListener('blur', closeMenu); window.addEventListener('scroll', closeMenu, true); window.addEventListener('resize', closeMenu);

  window.MUTOS_NAV = {
    back, canBack, pages, isPhone, keep, linkOf, reload,
    deskLeft(k) { try { sessionStorage.setItem(KEY, JSON.stringify({ k, at: Date.now() })); } catch (e) {} },
    deskBack() {
      try {
        const nav = performance.getEntriesByType('navigation')[0], v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
        sessionStorage.removeItem(KEY);
        return v && nav && nav.type === 'back_forward' && Date.now() - v.at < 6 * 3600e3 ? v.k : null;
      } catch (e) { return null; }
    }
  };
})();
