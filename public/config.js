// Supabase project for the Muto's app (project "Mutos App") (Project Settings → API Keys).
// This is the PUBLISHABLE key, which is safe in a public page: the privacy rules in the database decide what each login can see.
// Never put the secret key here.
window.MUTOS_CONFIG = {
  supabaseUrl: 'https://plbixpdyxpayyzpzrvna.supabase.co',
  supabaseAnonKey: 'sb_publishable_BBsRicVGu4a7qv0Xv__3cA_5b8DLUQm',
  // public half of the studio's notification key (the private half is a Cloudflare secret)
  vapidPublicKey: 'BJCKtk7u3gQAIOhyRnGEL8---r-dNvatX1ygGSAzDyLPRtSsAZ67eZKQyVoh3OkCIsekKk74a1BDL010AqCjlhI' // phone reminders (public half; the private half is the Cloudflare secret VAPID_PRIVATE_KEY)
};

// The app's address is app.mutosstudio.com. A page opened on the old workers.dev address (an old link, or Google sign-in
// coming back there) moves to the same page on app.mutosstudio.com, keeping the sign-in that rides in the #… part.
// Otherwise a Home Screen app on iPhone shows it in a browser overlay. (localhost tests are not affected.)
window.MUTOS_CONFIG.home = 'https://app.mutosstudio.com';
if (/\.workers\.dev$/i.test(location.hostname)) location.replace(window.MUTOS_CONFIG.home + location.pathname + location.search + location.hash);

// Suggestions UNDER the box (14 Nov 2026, Ravi: "I needed suggestions but just under the box not above it … click somewhere at
// blank space to make it invisible"). Phones show a box's suggestion list (datalist) in the bar above the keyboard, so the browser's
// own suggestions are turned off and the app draws its own list right under the box:
//   · a box with a list (venues, names, vendors… that the board / pages give in a <datalist>), and
//   · any text box: what was typed in that same box before on this phone (up to 20, kept only on this phone).
// Tap a suggestion to fill it; tap anywhere else (or Esc) to hide it. Arrow keys + Enter work on a computer.
(function () {
  const KEY = 'mutos-recent', MAXR = 20;
  const skipType = /^(email|password|tel|number|date|time|datetime-local|month|week|search|url|checkbox|radio|file|range|color|hidden|submit|button)$/i;
  let recent = {}; try { recent = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { recent = {}; }
  const fieldKey = el => { const k = el.id || el.name || (el.dataset && el.dataset.f) || el.placeholder; return k ? location.pathname + '|' + k : null; };
  const usable = el => el && el.tagName === 'INPUT' && !skipType.test(el.type || 'text') && !el.readOnly && !el.disabled && !el.classList.contains('codein') && el.dataset.nosuggest == null && !/(^|-)q$/.test(el.id || '')   /* search boxes */
    && (!el.getAttribute('autocomplete') || el.getAttribute('autocomplete') === 'off');
  function remember(el) {
    const k = fieldKey(el), v = String(el.value || '').trim();
    if (!k || !v || v.length > 80) return;
    recent[k] = [v].concat((recent[k] || []).filter(x => x.toLowerCase() !== v.toLowerCase())).slice(0, MAXR);
    try { localStorage.setItem(KEY, JSON.stringify(recent)); } catch (e) {}
  }
  let box = null, cur = null, items = [], at = -1;
  function listOf(el) {
    const id = el.getAttribute('list'); if (id) { el.dataset.slist = id; el.removeAttribute('list'); }   // no native list (it shows above the keyboard)
    const dl = el.dataset.slist && document.getElementById(el.dataset.slist);
    const fromList = dl ? [...dl.querySelectorAll('option')].map(o => o.value || o.textContent).filter(Boolean) : [];
    return (recent[fieldKey(el)] || []).concat(fromList);
  }
  function hide() { if (box) box.hidden = true; items = []; at = -1; }
  function place() {
    if (!box || box.hidden || !cur || !document.contains(cur)) return hide();
    const r = cur.getBoundingClientRect();
    if (r.bottom < 0 || r.top > innerHeight) return hide();
    const below = innerHeight - r.bottom - 8, h = Math.min(264, Math.max(120, below));
    box.style.left = Math.max(8, r.left) + 'px'; box.style.width = Math.min(r.width, innerWidth - 16) + 'px'; box.style.maxHeight = h + 'px';
    box.style.top = (below >= 120 ? r.bottom + 4 : Math.max(8, r.top - h - 4)) + 'px';   // under the box; above only if there is no room
  }
  function show(el) {
    cur = el;
    const q = String(el.value || '').trim().toLowerCase(), seen = new Set();
    items = listOf(el).filter(v => { const l = String(v).toLowerCase(); if (seen.has(l)) return false; seen.add(l); return (!q || l.includes(q)) && l !== q; }).slice(0, 8);
    if (!items.length) return hide();
    if (!box) {
      box = document.createElement('div'); box.id = 'mutos-suggest'; box.setAttribute('role', 'listbox');
      box.style.cssText = 'position:fixed;z-index:2147483000;background:#fff;color:#2b1d22;border:1px solid #ead9d2;border-radius:14px;box-shadow:0 10px 30px rgba(40,20,25,.18);overflow:auto;-webkit-overflow-scrolling:touch;font:16px/1.3 -apple-system,system-ui,"Open Sans",sans-serif';
      // pointerdown + preventDefault: the box keeps the focus, so the tap fills it instead of closing first
      box.addEventListener('pointerdown', e => { e.preventDefault(); const b = e.target.closest('[data-i]'); if (b) pick(+b.dataset.i); });
      document.body.appendChild(box);
    }
    at = -1;
    box.innerHTML = items.map((v, i) => '<div role="option" data-i="' + i + '" style="padding:12px 14px;cursor:pointer;border-top:' + (i ? '1px solid #f3e8e3' : '0') + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])) + '</div>').join('');
    box.hidden = false; place();
  }
  function mark() { if (box) box.querySelectorAll('[data-i]').forEach(d => { d.style.background = +d.dataset.i === at ? '#f8ece7' : ''; }); }
  function pick(i) {
    if (!cur || items[i] == null) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(cur, items[i]);
    cur.dispatchEvent(new Event('input', { bubbles: true })); cur.dispatchEvent(new Event('change', { bubbles: true }));
    hide();
  }
  const start = () => {
    off(document);
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => { if (n.nodeType !== 1) return; if (/^(INPUT|TEXTAREA)$/.test(n.tagName) && !n.hasAttribute('autocomplete')) n.setAttribute('autocomplete', 'off'); else off(n); }))).observe(document.documentElement, { childList: true, subtree: true });
    // after the page's own focus handlers (the board fills its lists on focus)
    document.addEventListener('focusin', e => { const el = e.target; if (usable(el)) setTimeout(() => { if (document.activeElement === el) show(el); }, 0); else hide(); });
    document.addEventListener('input', e => { if (e.target === cur && e.isTrusted !== false) show(cur); });
    document.addEventListener('focusout', e => { if (e.target === cur) setTimeout(() => { if (document.activeElement !== cur) hide(); }, 150); });
    document.addEventListener('pointerdown', e => { if (box && !box.hidden && e.target !== cur && !box.contains(e.target)) hide(); }, true);   // tap on blank space
    document.addEventListener('change', e => { if (usable(e.target)) remember(e.target); }, true);
    document.addEventListener('keydown', e => {
      if (!box || box.hidden || e.target !== cur) return;
      if (e.key === 'Escape') { hide(); e.stopPropagation(); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; mark(); e.preventDefault(); }
      else if (e.key === 'Enter' && at >= 0) { pick(at); e.preventDefault(); }
    }, true);
    addEventListener('scroll', place, true); addEventListener('resize', place);
    if (window.visualViewport) visualViewport.addEventListener('resize', place);
  };
  // the browser's own suggestions stay off (they would show above the keyboard again); boxes with their own value keep it
  function off(root) { if (!root || !root.querySelectorAll) return; root.querySelectorAll('input:not([autocomplete]), textarea:not([autocomplete])').forEach(el => { el.setAttribute('autocomplete', 'off'); }); }
  window.MUTOS_SUGGEST = { show, hide, remember, _recent: () => recent };
  // phones and tablets only: on a computer the browser already shows its list under the box, so it is left as it is
  if (!(window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches)) return;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

// iPhone Home Screen app: after the keyboard closes, iOS can keep the screen "shrunk" by the keyboard's height, so the bottom bar
// floats in the middle of the page and the top bar slips away (20 Nov 2026, Ravi's screenshot). Known WebKit bug in standalone
// apps; the cure is to make WebKit measure the screen again by hiding and showing the page for one frame once the keyboard is
// gone (scroll position kept). Phones only; nothing happens when the height is already right.
(function () {
  if (!(window.matchMedia && matchMedia('(hover: none) and (pointer: coarse)').matches)) return;
  // only the Home Screen app: in Safari itself the height changes all the time with its address bar, and that is fine
  if (!(navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || window.MUTOS_TEST_STANDALONE)) return;
  let maxH = window.innerHeight, t = 0;
  const typing = () => { const a = document.activeElement; return !!(a && (a.matches('input, textarea, select') || a.isContentEditable)); };
  function heal() {
    if (typing()) return;
    const vv = window.visualViewport, h = window.innerHeight;
    if (maxH - h <= 4 && !(vv && vv.offsetTop > 1)) return;   // already right
    const x = window.scrollX, y = window.scrollY, b = document.body; if (!b) return;
    b.style.display = 'none'; void b.offsetHeight; b.style.display = '';
    window.scrollTo(x, y);
    window.MUTOS_VIEWPORT_HEALS = (window.MUTOS_VIEWPORT_HEALS || 0) + 1;
  }
  const later = ms => { clearTimeout(t); t = setTimeout(heal, ms); };
  window.addEventListener('resize', () => { if (!typing()) maxH = Math.max(maxH, window.innerHeight); });
  window.addEventListener('orientationchange', () => { maxH = 0; setTimeout(() => { maxH = window.innerHeight; }, 400); });
  document.addEventListener('focusout', e => { if (e.target && e.target.matches && e.target.matches('input, textarea, select, [contenteditable]')) later(160); }, true);
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => { if (!typing()) later(120); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') later(200); });
  window.addEventListener('pageshow', () => later(200));
  window.MUTOS_VIEWPORT = { heal, _max: () => maxH };
})();

// Phones: a fixed-size app screen and boxes that show their text in full (23 Nov 2026, Ravi: "Look at those dropdowns. They seem
// to be hidden and not visible enough. Also, this type of page can be zoomed in or out, which has no use. Stick it to a fixed
// visible size.")
//   · no pinch / double-tap zoom anywhere, except while a photo is open full screen (#photo-view), where zooming into it helps
//   · every box and dropdown at least 44px tall with room for its 16px text; date and time boxes stay inside the screen
//   · in windows and forms, boxes never shrink to fit: the window scrolls instead (the edit form squeezed dropdowns half-hidden)
(function () {
  if (typeof document === 'undefined') return;
  const touch = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
  const vp = document.querySelector('meta[name="viewport"]');
  if (vp && touch) vp.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover');
  const photoOpen = () => !!document.getElementById('photo-view');
  const stop = e => { if (!photoOpen()) e.preventDefault(); };
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, stop, { passive: false }));
  document.addEventListener('touchmove', e => { if (e.touches && e.touches.length > 1 && !photoOpen()) e.preventDefault(); }, { passive: false });
  if (!touch) return;
  const css = 'html{touch-action:manipulation;-webkit-text-size-adjust:100%;text-size-adjust:100%}' +
    'select,input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="file"]):not([type="color"]):not(.codein){min-height:44px;line-height:1.3;box-sizing:border-box;max-width:100%}' +
    'select{padding-top:8px!important;padding-bottom:8px!important;height:auto!important;text-overflow:ellipsis}' +
    'input[type="date"],input[type="time"],input[type="datetime-local"],input[type="month"]{-webkit-appearance:none;appearance:none;display:block;width:100%;min-width:0;text-align:left;background-clip:padding-box}' +
    'input[type="date"]::-webkit-date-and-time-value,input[type="time"]::-webkit-date-and-time-value{text-align:left;margin:0}' +
    '.sb-edit-form>*,.sb-two>div>*,.sb-modal>*:not(.sb-modal-list):not(.sb-edit-form),.sb-modal-list>*,.sheet>*{flex-shrink:0}' +
    '.sb-seg{min-height:44px}.sb-seg button{min-height:44px;font-size:14px}';
  const st = document.createElement('style'); st.id = 'mutos-phone-fit'; st.textContent = css;
  (document.head || document.documentElement).appendChild(st);
})();

// A folder path pasted from the Mac (1 Dec 2026, Ravi: "'/Volumes/Mutos- M2/Vishesh Haldi & Sangeet/Videos Cine (X2)' … that apostrophe,
// drive name need to be deleted everytime manually"): in the folder boxes the quote marks, "/Volumes/<disk>/" and Terminal's "\ " go
// by themselves, the folders and subfolders stay ("Vishesh Haldi & Sangeet/Videos Cine (X2)"). Only the box changes, before Save;
// nothing already saved is touched. The disk's name is handed to the page (event "mutos-path") to pick or check the drive.
(function () {
  const BOXES = ['cp-folder', 'it-p', 'fo-p', 'mv-to', 'xd-path', 'xf-path'];
  function clean(text) {
    let t = String(text == null ? '' : text).trim(), volume = '';
    const raw = t;
    t = t.replace(/^file:\/\//i, '');
    t = t.replace(/^['"‘’“”`]+|['"‘’“”`]+$/g, '').trim();
    t = t.replace(/\\(.)/g, '$1');                      // Terminal: "Vishesh\ Haldi" → "Vishesh Haldi"
    const m = t.match(/^\/Volumes\/([^/]+)\/?(.*)$/i);
    if (m) { volume = m[1].trim(); t = m[2]; }
    if (m || t !== raw) t = t.replace(/^\/+|\/+$/g, '');
    return { path: t, volume, changed: t !== raw };
  }
  // "Mutos- M2" = "M 2" = "M2": only letters and digits count, and the studio's own name is left out
  const norm = s => String(s || '').toLowerCase().replace(/muto'?s/g, '').replace(/[^a-z0-9]/g, '');
  function matchDrive(volume, list, nameOf) {
    const v = norm(volume); if (!v) return null;
    const hits = (list || []).filter(d => norm(nameOf ? nameOf(d) : d.name) === v);
    return hits.length === 1 ? hits[0] : null;
  }
  const same = (volume, name) => !!norm(volume) && norm(volume) === norm(name);
  window.MUTOS_PATH = { clean, matchDrive, same, norm };
  document.addEventListener('input', e => {
    const box = e.target; if (!box || !BOXES.includes(box.id)) return;
    const r = clean(box.value); if (!r.changed) return;
    box.value = r.path;
    try { box.setSelectionRange(r.path.length, r.path.length); } catch (x) {}
    if (r.volume) box.dispatchEvent(new CustomEvent('mutos-path', { bubbles: true, detail: { volume: r.volume, path: r.path } }));
  }, true);
})();

// Pull down to refresh (26 Dec 2026, Ravi: "stretching page downwards from the top in phone must refresh page as happens in other apps").
// A Home Screen app has no pull-to-refresh of its own. Touch screens in the Home Screen app only (a browser tab has its own):
// at the top of the page, with no window open and nothing being typed, pulling down shows a circle; letting go past the line
// reloads through nav.js's safe reload (asks when something is typed, waits for saves, uploads / downloads) or location.reload().
(function () {
  const touch = matchMedia('(hover: none) and (pointer: coarse)').matches;
  const standalone = window.navigator.standalone === true || matchMedia('(display-mode: standalone)').matches || window.MUTOS_TEST_STANDALONE;
  if (!touch || !standalone || window !== window.top) return;
  const LINE = 70, MAX = 110;
  const OPEN = '.sheet-bg, .sb-modal-overlay, #att-profile, #photo-view, #mdl, #fp, #mutos-ctx, #mutos-signedout';
  let el = null, y0 = 0, x0 = 0, pull = 0, on = false, busy = false;
  const ui = () => {
    if (el) return el;
    el = document.createElement('div'); el.id = 'mutos-ptr'; el.setAttribute('aria-hidden', 'true');
    el.innerHTML = '<span>↻</span>';
    const st = document.createElement('style');
    st.textContent = '#mutos-ptr{position:fixed;left:50%;top:0;z-index:7000;top:env(safe-area-inset-top,0px);width:38px;height:38px;margin-left:-19px;border-radius:50%;background:#fff;box-shadow:0 2px 10px rgba(42,30,34,.18);display:flex;align-items:center;justify-content:center;color:#2a1e22;font-size:20px;opacity:0;transform:translateY(-48px);pointer-events:none;transition:none}' +
      '#mutos-ptr.back{transition:transform .2s ease,opacity .2s ease}#mutos-ptr.ready{color:#9E4F62}#mutos-ptr.spin span{animation:mutosPtr .8s linear infinite}@keyframes mutosPtr{to{transform:rotate(360deg)}}';
    document.head.appendChild(st); document.body.appendChild(el); return el;
  };
  const show = p => { const e = ui(), d = Math.min(p, MAX); e.classList.remove('back'); e.style.opacity = String(Math.min(1, d / LINE));
    e.style.transform = 'translateY(' + (d - 30) + 'px)';
    e.firstChild.style.transform = 'rotate(' + Math.round(d / LINE * 270) + 'deg)'; e.classList.toggle('ready', d >= LINE); };
  const hide = () => { if (!el) return; el.classList.add('back'); el.classList.remove('ready', 'spin'); el.style.opacity = '0'; el.style.transform = 'translateY(-48px)'; };
  const atTop = () => (document.scrollingElement || document.documentElement).scrollTop <= 0;
  // a finger on a list that is itself scrolled down scrolls that list, not the page
  const innerScrolled = t => { for (let n = t; n && n !== document.body && n.nodeType === 1; n = n.parentElement) { const o = getComputedStyle(n).overflowY; if ((o === 'auto' || o === 'scroll') && n.scrollTop > 0) return true; } return false; };
  const typing = () => { const a = document.activeElement; return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT' || a.isContentEditable); };
  document.addEventListener('touchstart', e => {
    on = false; pull = 0;
    if (busy || e.touches.length !== 1 || !atTop() || typing() || document.querySelector(OPEN) || innerScrolled(e.target)) return;
    on = true; y0 = e.touches[0].clientY; x0 = e.touches[0].clientX;
  }, { passive: true });
  document.addEventListener('touchmove', e => {
    if (!on) return;
    const dy = e.touches[0].clientY - y0, dx = e.touches[0].clientX - x0;
    if (dy <= 0 || Math.abs(dx) > dy || !atTop()) { if (pull) hide(); pull = 0; if (dy < 0 || Math.abs(dx) > 12) on = false; return; }
    pull = dy * 0.5; show(pull);
    if (e.cancelable && pull > 4) e.preventDefault();   // no rubber band while the circle follows the finger
  }, { passive: false });
  const end = async () => {
    if (!on) return; on = false;
    if (pull < LINE) { pull = 0; hide(); return; }
    pull = 0; busy = true; const e = ui(); e.classList.add('back', 'spin'); e.style.transform = 'translateY(' + (LINE - 20) + 'px)';
    window.MUTOS_PTR_FIRED = (window.MUTOS_PTR_FIRED || 0) + 1;
    try { if (window.MUTOS_NAV && window.MUTOS_NAV.reload) await window.MUTOS_NAV.reload(); else location.reload(); } catch (x) { location.reload(); }
    setTimeout(() => { busy = false; hide(); }, 1200);   // a reload that was cancelled (confirm) puts the circle away
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', () => { on = false; pull = 0; hide(); }, { passive: true });
})();
