// Muto's app · choose a folder like Finder (19 Dec 2026, Ravi: "I click a drive, it shows all the folders which are on main list of
// drive and I need to click on a specific folder to fetch the required sub folders"). Only the folders inside where you are show;
// tap to go deeper, ‹ or the path to go back. Used by the drive register (Copy / Move / Add data), the card copy form and the
// Downloader's "Add to Drive register".
// MutosFolderPicker.open({ root, key, lines: [{ path, size_label, files }], start, exclude: [paths], badge(lines) → html, onPick(path) })
// MutosFolderPicker.attach(input, getCtx): a 📁 button inside the box opens the picker (getCtx → { root, key, lines, badge }).
// New folders live in this page until something is put in them (extra(key)).
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const norm = p => String(p || '').split('/').map(s => s.trim()).filter(Boolean).join('/');
  const gbOf = t => { const m = String(t || '').replace(',', '.').match(/([\d.]+)\s*(tb|gb|mb|t|g|m)?/i); if (!m) return 0; const v = parseFloat(m[1]) || 0, u = (m[2] || 'gb').toLowerCase()[0]; return u === 't' ? v * 1000 : u === 'm' ? v / 1000 : v; };
  const gbText = g => !g ? '' : g >= 1000 ? (Math.round(g / 100) / 10) + ' TB' : Math.round(g) + ' GB';
  const made = new Map();
  const extra = key => { const k = String(key || ''); if (!made.has(k)) made.set(k, new Set()); return made.get(k); };
  const CSS = '#fp{position:fixed;inset:0;z-index:1400;background:rgba(42,30,34,.28);display:flex;align-items:center;justify-content:center;padding:16px}' +
    '#fp .fp-box{width:min(440px,100%);max-height:min(640px,92vh);background:#fff;border-radius:16px;box-shadow:0 14px 40px rgba(42,30,34,.25);display:flex;flex-direction:column;overflow:hidden;font-family:inherit;color:#2a1e22}' +
    '#fp .fp-top{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#fbf6f2;border-bottom:1px solid rgba(42,30,34,.1)}' +
    '#fp .fp-ic{width:34px;height:34px;border-radius:17px;border:0;background:#fff;box-shadow:0 1px 4px rgba(42,30,34,.14);font-size:17px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:#2a1e22;padding:0;flex:0 0 auto}' +
    '#fp .fp-ic:disabled{opacity:.35;cursor:default}#fp .fp-t{flex:1;font-weight:700;font-size:15px}' +
    '#fp .fp-cr{display:flex;flex-wrap:wrap;gap:2px 4px;align-items:center;padding:10px 14px 4px;font-size:13.5px}#fp .fp-cr button{border:0;background:none;padding:0;font:inherit;color:#9e4f62;font-weight:600;cursor:pointer}#fp .fp-cr b{font-weight:700}#fp .fp-cr i{font-style:normal;color:#6f5f63}' +
    '#fp .fp-q{margin:6px 14px 4px;border:0;background:#fbf6f2;border-radius:9px;padding:9px 11px;font:inherit;font-size:14px;outline:none}' +
    '#fp .fp-list{flex:1;overflow:auto;padding:4px 6px}' +
    '#fp .fp-row{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;text-align:left;font:inherit;color:inherit;padding:10px 8px;border-radius:10px;cursor:pointer}#fp .fp-row:hover{background:#fbf6f2}' +
    '#fp .fp-row[disabled]{opacity:.38;cursor:default}#fp .fp-row .fp-fi{width:34px;height:28px;border-radius:6px;background:#f6e7c1;display:flex;align-items:center;justify-content:center;font-size:16px;flex:0 0 auto}' +
    '#fp .fp-row .fp-nm{flex:1;min-width:0}#fp .fp-row .fp-nm b{display:block;font-size:14px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#fp .fp-row .fp-nm small{font-size:11.5px;color:#6f5f63}' +
    '#fp .fp-row .fp-bd{display:inline-flex;flex-direction:column;align-items:flex-end;font-size:11px}#fp .fp-row .fp-bd .pill{font-size:10.5px}#fp .fp-go2{color:#6f5f63;font-size:19px}' +
    '#fp .fp-empty{padding:18px;text-align:center;color:#6f5f63;font-size:13px}' +
    '#fp .fp-new{display:flex;align-items:center;gap:8px;margin:2px 14px 8px;border:0;background:none;padding:6px 0;color:#9e4f62;font:inherit;font-weight:700;font-size:13.5px;cursor:pointer}' +
    '#fp .fp-nfr{display:flex;gap:6px;margin:4px 14px 8px}#fp .fp-nfr input{flex:1;border:1px solid rgba(42,30,34,.18);border-radius:9px;padding:8px 10px;font:inherit;font-size:14px}#fp .fp-nfr button{border:0;border-radius:9px;padding:0 12px;font:inherit;font-weight:700;background:#9e4f62;color:#fff;cursor:pointer}#fp .fp-nfr #fp-nfx{background:#efe4d6;color:#2a1e22}' +
    '#fp .fp-foot{display:flex;align-items:center;gap:8px;padding:10px 12px;border-top:1px solid rgba(42,30,34,.1);background:#fbf6f2}#fp .fp-here{flex:1;min-width:0;font-size:12.5px;color:#6f5f63;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#fp .fp-here b{color:#2a1e22}' +
    '#fp .fp-ok{border:0;border-radius:10px;padding:10px 16px;background:#9e4f62;color:#fff;font:inherit;font-weight:700;font-size:14px;cursor:pointer}#fp .fp-ok:disabled{opacity:.45;cursor:default}' +
    '@media (max-width:700px){#fp{padding:0;align-items:stretch}#fp .fp-box{width:100%;max-height:none;height:100%;border-radius:0}}' +
    '.fp-wrap{position:relative;display:block}.fp-wrap>input{padding-right:46px !important;width:100%}.fp-btn{position:absolute;right:5px;top:50%;transform:translateY(-50%);border:0;background:#f4d9d0;border-radius:8px;width:36px;height:32px;font-size:16px;line-height:1;cursor:pointer;padding:0}';
  const css = () => { if (!document.getElementById('fp-css')) { const st = document.createElement('style'); st.id = 'fp-css'; st.textContent = CSS; document.head.appendChild(st); } };

  function open(o) {
    css();
    const old = document.getElementById('fp'); if (old) old.remove();
    const key = o.key || o.root || '', lines = (o.lines || []).filter(l => norm(l.path)), ex = (o.exclude || []).map(norm).filter(Boolean);
    const all = () => { const s = new Set(); lines.forEach(l => { const g = norm(l.path).split('/'); g.forEach((x, i) => s.add(g.slice(0, i + 1).join('/'))); }); extra(key).forEach(p => { const g = p.split('/'); g.forEach((x, i) => s.add(g.slice(0, i + 1).join('/'))); }); return s; };
    const has = p => !p || all().has(p);
    let P = norm(o.start); while (P && !has(P)) P = P.split('/').slice(0, -1).join('/');
    let q = '', adding = false;
    const blocked = p => ex.some(e => p === e || p.startsWith(e + '/'));
    const ov = document.createElement('div'); ov.id = 'fp'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    document.body.appendChild(ov);
    const close = () => { ov.remove(); document.removeEventListener('keydown', key2, true); };
    const key2 = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); if (P && !q) go(P.split('/').slice(0, -1).join('/')); else close(); } };
    document.addEventListener('keydown', key2, true);
    ov.addEventListener('click', e => { if (e.target === ov) close(); });
    const go = p => { P = p; q = ''; adding = false; draw(); };
    function draw() {
      const folders = [...all()], kids = folders.filter(p => P ? p.startsWith(P + '/') && p.slice(P.length + 1).indexOf('/') < 0 : p.indexOf('/') < 0)
        .filter(p => !q || p.split('/').pop().toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => a.split('/').pop().localeCompare(b.split('/').pop(), 'en', { numeric: true }));
      const inside = p => lines.filter(l => { const x = norm(l.path); return x === p || x.startsWith(p + '/'); });
      const subCount = p => new Set(folders.filter(f => f.startsWith(p + '/')).map(f => f.slice(p.length + 1).split('/')[0])).size;
      const segs = P ? P.split('/') : [];
      const row = p => { const ls = inside(p), n = subCount(p), direct = ls.filter(l => norm(l.path) === p).length, g = ls.reduce((s, l) => s + gbOf(l.size_label), 0);
        const meta = [n ? n + ' folder' + (n > 1 ? 's' : '') : '', direct ? direct + ' item' + (direct > 1 ? 's' : '') : '', gbText(g)].filter(Boolean).join(' · ') || 'Empty';
        return '<button type="button" class="fp-row" data-fp="' + esc(p) + '"' + (blocked(p) ? ' disabled' : '') + '><span class="fp-fi" aria-hidden="true">📁</span><span class="fp-nm"><b>' + esc(p.split('/').pop()) + '</b><small>' + esc(meta) + '</small></span>' +
          (o.badge && ls.length ? '<span class="fp-bd">' + o.badge(ls) + '</span>' : '') + '<span class="fp-go2" aria-hidden="true">›</span></button>'; };
      ov.innerHTML = '<div class="fp-box"><div class="fp-top"><button type="button" class="fp-ic" id="fp-up" aria-label="Up"' + (P ? '' : ' disabled') + '>‹</button><div class="fp-t">' + esc(o.title || 'Choose a folder') + '</div><button type="button" class="fp-ic" id="fp-x" aria-label="Close">✕</button></div>' +
        '<div class="fp-cr">💽 ' + (P ? '<button type="button" data-fpc="">' + esc(o.root || 'Drive') + '</button>' : '<b>' + esc(o.root || 'Drive') + '</b>') +
          segs.map((x, i) => ' <i>›</i> ' + (i === segs.length - 1 ? '<b>' + esc(x) + '</b>' : '<button type="button" data-fpc="' + esc(segs.slice(0, i + 1).join('/')) + '">' + esc(x) + '</button>')).join('') + '</div>' +
        '<input class="fp-q" id="fp-q" type="search" placeholder="Search in ' + esc(P ? segs[segs.length - 1] : (o.root || 'this drive')) + '" value="' + esc(q) + '" data-nosuggest autocomplete="off">' +
        '<div class="fp-list" id="fp-list">' + (kids.length ? kids.map(row).join('') : '<div class="fp-empty">' + (q ? 'No folder named "' + esc(q) + '" here' : 'No folders inside') + '</div>') + '</div>' +
        (adding ? '<div class="fp-nfr"><input id="fp-nf" maxlength="80" placeholder="Folder name" data-nosuggest autocomplete="off"><button type="button" id="fp-nfok">Add</button><button type="button" id="fp-nfx" aria-label="Cancel">✕</button></div>'
          : '<button type="button" class="fp-new" id="fp-new">＋ New folder</button>') +
        '<div class="fp-foot"><div class="fp-here">Into <b>' + esc(P ? segs.join(' › ') : 'top of ' + (o.root || 'the drive')) + '</b></div><button type="button" class="fp-ok" id="fp-go"' + (P && blocked(P) ? ' disabled' : '') + '>Choose</button></div></div>';
      const $ = s => ov.querySelector(s);
      $('#fp-x').addEventListener('click', close);
      $('#fp-up').addEventListener('click', () => go(P.split('/').slice(0, -1).join('/')));
      ov.querySelectorAll('[data-fpc]').forEach(b => b.addEventListener('click', () => go(b.dataset.fpc)));
      ov.querySelectorAll('.fp-row').forEach(b => b.addEventListener('click', () => go(b.dataset.fp)));
      const qi = $('#fp-q'); qi.addEventListener('input', () => { q = qi.value; const pos = qi.selectionStart; draw(); const n = ov.querySelector('#fp-q'); n.focus(); try { n.setSelectionRange(pos, pos); } catch (e) {} });
      const nb = $('#fp-new'); if (nb) nb.addEventListener('click', () => { adding = true; draw(); const i = ov.querySelector('#fp-nf'); if (i) i.focus(); });
      const nf = $('#fp-nf');
      if (nf) {
        const add = () => { const name = norm(nf.value.replace(/\//g, ' ')); if (!name) { nf.focus(); return; }
          const p = (P ? P + '/' : '') + name; adding = false; if (!all().has(p)) extra(key).add(p); go(p); };
        $('#fp-nfok').addEventListener('click', add); $('#fp-nfx').addEventListener('click', () => { adding = false; draw(); });
        nf.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
      }
      $('#fp-go').addEventListener('click', () => { close(); if (o.onPick) o.onPick(P); });
    }
    draw();
    return { close };
  }

  function attach(input, getCtx) {
    if (!input || input.dataset.fpAttached) return;
    input.dataset.fpAttached = '1'; css();
    const wrap = document.createElement('span'); wrap.className = 'fp-wrap';
    input.parentNode.insertBefore(wrap, input); wrap.appendChild(input);
    const b = document.createElement('button'); b.type = 'button'; b.className = 'fp-btn'; b.setAttribute('aria-label', 'Browse folders'); b.title = 'Browse'; b.textContent = '📁';
    wrap.appendChild(b);
    b.addEventListener('click', async e => {
      e.preventDefault(); e.stopPropagation();
      const ctx = await getCtx(); if (!ctx) return;
      open(Object.assign({ start: input.value }, ctx, { onPick: p => {
        input.value = p; input.dataset.touched = '1';
        input.dispatchEvent(new Event('input', { bubbles: true })); input.dispatchEvent(new Event('change', { bubbles: true }));
      } }));
    });
    return b;
  }
  window.MutosFolderPicker = { open, attach, extra, norm };
})();
