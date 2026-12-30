// Muto's app · Drive register screens, shared by the Work desk (desk.html) and My work (mywork.html).
// MutosDrives.mount(el, opts) draws the list + search; tapping a drive opens its sheet (details, what is on it, give → accept, history).
// opts: { c, me (my person id or null), staff, owner, keeper, toast(msg, bad), weddings: [{ key, title }] }
(function () {
  const W = window.MutosWork, esc = W.esc;
  const WHAT = [['raw', 'Raw'], ['project', 'Project'], ['render', 'Render'], ['final', 'Final output'], ['backup', 'Backup copy'], ['other', 'Other']];
  const whatLabel = k => (WHAT.find(x => x[0] === k) || [k, k])[1];
  const STATUS = { in_use: 'In use', delivered: 'Delivered to client', faulty: 'Faulty', retired: 'Retired' };
  if (!document.getElementById('dq-badge-css')) { const st = document.createElement('style'); st.id = 'dq-badge-css';
    st.textContent = '.dq-badges{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 10px}' +
      '.dq-badge{display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;border:0;border-radius:14px;padding:8px 14px;font:inherit;cursor:pointer;box-shadow:0 1px 3px rgba(42,30,34,.12);text-align:left}' +
      '.dq-badge b{font-size:15px}.dq-badge span{font-size:12px;opacity:.85}' +
      '.dq-badge.ok{background:#e2efe9;color:#2f6156}.dq-badge.out{background:#e3ebf5;color:#2f5480}.dq-badge.wait{background:#f8ecd2;color:#7a5a18}' +
      '.dq-badge.no{background:#f6e0dc;color:#8f2e1f}.dq-badge.grey{background:#eee9e4;color:#6b625c}';
    document.head.appendChild(st); }
  // sizes typed as "600 GB", "1.2 TB", "800MB" → GB (for the storage bar); folder view (028, 18 Nov 2026)
  const gbOf = t => { const m = String(t || '').replace(',', '.').match(/([\d.]+)\s*(tb|gb|mb|t|g|m)?/i); if (!m) return 0; const v = parseFloat(m[1]) || 0, u = (m[2] || 'gb').toLowerCase()[0]; return u === 't' ? v * 1000 : u === 'm' ? v / 1000 : v; };
  const gbText = g => g >= 1000 ? (Math.round(g / 100) / 10) + ' TB' : Math.round(g) + ' GB';
  const when = ts => ts ? new Date(ts).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: '2-digit', hour: 'numeric', minute: '2-digit' }) : '';

  function mount(el, opts) {
    const c = opts.c, toast = opts.toast;
    let drives = [], items = [], moves = [], dir = [], copies = [], cardsAll = [], goneLinks = [], famBuilt = null, view = 'all', q = '', bkF = 'notfull', bkQ = '', tLvl = 'all', tSort = (() => { try { return localStorage.getItem('mutos-tree-sort') || 'name'; } catch (e) { return 'name'; } })(), bkSort = (() => { try { return localStorage.getItem('mutos-bk-sort') || 'status'; } catch (e) { return 'status'; } })();
    // a folder = one line of the register: its file count (typed, or from the card copy), the cards whose footage is in it, its other copies
    const filesOf = it => it.files != null ? it.files : (copies.filter(x => (x.items || []).includes(it.id)).reduce((n, x) => n + (x.files || 0), 0) || null);
    const cardsIn = it => { const ids = new Set(copies.filter(x => (x.items || []).includes(it.id) || (it.from_item && (x.items || []).includes(it.from_item))).map(x => x.card)); return cardsAll.filter(k => ids.has(k.id)); };
    // another copy = a real link only (4 Dec 2026, Ravi: two different cards of the same function and style made lines with the same
    // name, and each showed as the other's backup): a line copied / backed up / moved from this one (from_item), or the other copy of
    // the SAME card in the SAME round. Two lines that only share a name are NOT copies.
    // Copies of copies count too (6 Dec 2026, Ravi: SC Srivastava on M2 was backed up to the NAS and from the NAS to the
    // "SC Srivastava HDD", but M2 showed only "on NAS"): every line joined by from_item links (also through a copy that was later
    // removed or moved) or by being copies of the same card round is one family, and every family member on another drive is a copy.
    function family() {
      if (famBuilt) return famBuilt;
      const up = new Map(), find = a => { let r = a; while (up.has(r) && up.get(r) !== r) r = up.get(r); let x = a; while (x !== r) { const n = up.get(x); up.set(x, r); x = n; } return r; };
      const join = (a, b) => { if (!a || !b) return; if (!up.has(a)) up.set(a, a); if (!up.has(b)) up.set(b, b); const ra = find(a), rb = find(b); if (ra !== rb) up.set(ra, rb); };
      items.forEach(x => { if (!up.has(x.id)) up.set(x.id, x.id); if (x.from_item) join(x.id, x.from_item); });
      goneLinks.forEach(x => join(x.id, x.from_item));
      const rounds = new Map(); copies.forEach(x => { const k = x.card + '|' + x.cycle; if (!rounds.has(k)) rounds.set(k, []); rounds.get(k).push(...(x.items || [])); });
      rounds.forEach(ids => { for (let i = 1; i < ids.length; i++) join(ids[0], ids[i]); });
      const groups = new Map(); items.forEach(x => { const r = find(x.id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x); });
      return (famBuilt = { find, groups });
    }
    const copiesOf = it => { const f = family(); return (f.groups.get(f.find(it.id)) || []).filter(x => x.id !== it.id && x.drive !== it.drive); };
    const clientOf = it => { const w = (opts.weddings || []).find(x => x.key === it.wedding_key); return w ? w.title : String(it.title).split(' · ')[0].trim(); };
    const nameOf = id => id ? ((dir.find(p => p.id === id) || {}).name || 'someone') : 'the office';
    const holderText = d => d.status === 'delivered' ? 'Delivered to client' : d.holder ? 'With ' + nameOf(d.holder) : 'In the office';
    const pendingOf = d => moves.find(m => m.drive === d.id && m.status === 'pending');
    const forMe = m => m.status === 'pending' && ((m.to_person && m.to_person === opts.me) || (!m.to_person && (opts.keeper || opts.staff)));
    const canGive = d => d.status === 'in_use' && (opts.staff || (d.holder && d.holder === opts.me) || (!d.holder && opts.keeper));
    // drive details: only the studio (owner, manager). Data on a drive: the studio or whoever has it.
    // A drive keeper only hands over and receives (Ravi, 11 Nov 2026; 016_keeper_handover_only.sql)
    const canEdit = d => opts.staff || (d.holder && d.holder === opts.me); // may ADD data (holder too)
    const canChange = d => !!opts.staff; // change / move / copy / rename / delete what is already there (30 Dec 2026, Ravi: holders only add)

    const pageAll = async mk => { const out = []; for (let from = 0; from < 200000; from += 1000) { const r = await mk().order('id').range(from, from + 999); if (r.error) return from ? { data: out } : r; out.push(...(r.data || [])); if (!r.data || r.data.length < 1000) break; } return { data: out }; };   // Supabase sends at most 1000 rows per read
    async function load() {
      const [d, i, m, p, cc, ck, gl] = await Promise.all([
        c.from('drives').select('*').order('name'),
        pageAll(() => c.from('drive_items').select('*').is('removed_at', null)),
        c.from('drive_moves').select('*').eq('status', 'pending'),
        c.rpc('people_directory'),
        pageAll(() => c.from('card_copies').select('id, card, cycle, backup, drive_name, items, files')),
        pageAll(() => c.from('cards').select('id, code, data, cycle')),
        pageAll(() => c.from('drive_items').select('id, from_item').not('removed_at', 'is', null).not('from_item', 'is', null))   // links through copies that were removed or moved
      ]);
      if (d.error) throw d.error;
      drives = d.data || []; items = i.error ? [] : (i.data || []); moves = m.error ? [] : (m.data || []); dir = p.error ? [] : (p.data || []);
      copies = cc.error ? [] : (cc.data || []); cardsAll = ck.error ? [] : (ck.data || []); goneLinks = gl && !gl.error ? (gl.data || []) : [];
      famBuilt = null;
    }
    async function refresh() { await load(); render(); if (opts.onChange) opts.onChange(waiting()); }
    const waiting = () => moves.filter(forMe).length;

    function render() {
      const mine = drives.filter(d => d.holder && d.holder === opts.me);
      const VIEWS = [['all', 'All'], opts.me ? ['mine', 'With me (' + mine.length + ')'] : null, ['studio', 'Studio'], ['client', 'Client drives'], ['out', 'With someone'], ['waiting', 'Being handed over'], ['delivered', 'Delivered'], ['backup', 'Backup by client']].filter(Boolean);
      const inView = d => ({ all: d.status !== 'delivered' && d.status !== 'retired', mine: d.holder && d.holder === opts.me, studio: d.owner_type === 'studio' && d.status !== 'retired', client: d.owner_type === 'client' && d.status !== 'delivered',
        out: !!d.holder, waiting: !!pendingOf(d), delivered: d.status === 'delivered', backup: false })[view];
      const s = q.trim().toLowerCase();
      const hitItems = s.length > 1 ? items.filter(it => (it.title + ' ' + (it.note || '') + ' ' + (it.path || '')).toLowerCase().includes(s)) : [];
      // a search lists, in this order (1 Dec 2026, Ravi): drives by their own name (best match first), then the MAIN folders with that
      // name (one row per drive + folder, not every subfolder), then single lines, then drives that only hold matching data
      const nat = (x, y) => String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
      const dRank = d => { const n = String(d.name || '').toLowerCase(); return n === s ? 0 : n.startsWith(s) ? 1 : n.split(/[^a-z0-9]+/).some(w => w.startsWith(s)) ? 2 : n.includes(s) ? 3 : 4; };
      const byName = s ? drives.filter(d => (d.name + ' ' + (d.client_name || '') + ' ' + (d.model || '') + ' ' + (d.notes || '')).toLowerCase().includes(s)).sort((x, y) => dRank(x) - dRank(y) || nat(x.name, y.name)) : [];
      const list = s ? byName : drives.filter(inView);
      const byData = s ? drives.filter(d => !byName.includes(d) && hitItems.some(it => it.drive === d.id)).sort((x, y) => nat(x.name, y.name)) : [];
      const folders = [], seen = {}, loose = [];
      hitItems.forEach(it => {
        const segs = pathOf(it).split('/'), i = segs.findIndex(g => g.toLowerCase().includes(s));
        if (i < 0) { loose.push(it); return; }
        const path = segs.slice(0, i + 1).join('/'), k = it.drive + '|' + path;
        if (!seen[k]) { seen[k] = { drive: it.drive, path, depth: i, exact: segs[i].toLowerCase() === s }; folders.push(seen[k]); }
      });
      folders.forEach(f => { const inside = items.filter(it => it.drive === f.drive && (pathOf(it) === f.path || pathOf(it).startsWith(f.path + '/')));
        f.n = inside.length; f.subs = [...new Set(inside.map(it => pathOf(it).slice(f.path.length + 1).split('/')[0]).filter(Boolean))]; f.d = drives.find(x => x.id === f.drive) || {}; });
      folders.sort((x, y) => x.depth - y.depth || (y.exact - x.exact) || nat(x.path.split('/').pop(), y.path.split('/').pop()) || nat(x.d.name || '', y.d.name || ''));
      const inbox = moves.filter(forMe);
      el.innerHTML =
        (inbox.length ? '<div class="sechead" style="margin-top:10px"><h2>Waiting for you to accept</h2></div>' + inbox.map(m => { const d = drives.find(x => x.id === m.drive) || { name: '?' }; return '<div class="card"><div class="row2"><div><b>' + esc(d.name) + '</b><div class="meta">From ' + esc(nameOf(m.from_person)) + (m.given_by_person && m.given_by_person !== m.from_person ? ', given by ' + esc(nameOf(m.given_by_person)) : '') + (m.to_person ? '' : ' → back to the office') + ' · ' + esc(when(m.given_at)) + (m.note ? ' · ' + esc(m.note) : '') + '</div></div></div><div class="pillrow" style="margin-top:8px"><button type="button" class="pillbtn light" data-no="' + m.id + '">Not received</button><button type="button" class="pillbtn" data-yes="' + m.id + '">I have it ✓</button></div></div>'; }).join('') : '') +
        '<div class="tools"><input class="in" type="search" id="dq" placeholder="Find a drive or a wedding (e.g. Jyoti)" value="' + esc(q) + '" style="flex:1 1 220px">' + (opts.staff ? '<button type="button" class="pillbtn" id="dadd" style="min-height:40px">＋ Add drive</button>' : '') + '</div>' +
        (s ? '' : '<div class="chips" style="margin:6px 0">' + VIEWS.map(([k, l]) => '<button type="button" class="chip-b' + (view === k ? ' on' : '') + '" data-dv="' + k + '">' + esc(l) + '</button>').join('') + '</div>') +
        (s && list.length ? '<div class="sechead"><h2>Drives</h2></div><div class="dq-badges" id="dq-drives">' + list.map(driveBadge).join('') + '</div>' : '') +
        (!s && view === 'backup' ? clientBackup() : !s && list.length ? list.map(driveRow).join('') : s ? '' : '<div class="empty">' + (drives.length ? 'No drives here.' : 'No drives yet.' + (opts.staff ? ' Run the drive import or tap ＋ Add drive.' : '')) + '</div>') +
        (folders.length ? '<div class="sechead"><h2>Folders</h2></div><div id="dq-folders">' + folders.slice(0, 40).map(f => '<button type="button" class="card jrow dq-fold" data-fd="' + esc(f.drive) + '" data-fp="' + esc(f.path) + '" style="border-top:0;padding:10px 14px"><span class="nm">📁 ' + esc(f.path.split('/').pop()) + '</span><span class="meta" style="grid-column:auto">on <b>' + esc(f.d.name || '?') + '</b></span>' +
          '<span class="meta">💽 ' + esc([f.d.name || '?'].concat(f.path.split('/')).join(' › ')) + ' · ' + f.n + ' item' + (f.n === 1 ? '' : 's') + (f.subs.length ? ' · ' + esc(f.subs.slice(0, 4).join(', ')) + (f.subs.length > 4 ? ' +' + (f.subs.length - 4) : '') : '') + ' · ' + esc(holderText(f.d)) + '</span></button>').join('') + '</div>' : '') +
        (s && hitItems.length ? '<details class="dq-lines"' + (folders.length ? '' : ' open') + '><summary class="meta" style="cursor:pointer;margin:12px 0 4px">' + hitItems.length + ' matching line' + (hitItems.length === 1 ? '' : 's') + '</summary>' + (loose.concat(hitItems.filter(it => !loose.includes(it)))).slice(0, 60).map(it => { const d = drives.find(x => x.id === it.drive) || {}; return '<button type="button" class="card jrow" data-d="' + esc(d.id) + '" data-it="' + esc(it.id) + '" style="border-top:0;padding:10px 14px"><span class="nm">' + esc(it.title) + ' · ' + esc(whatLabel(it.what)) + '</span><span class="meta" style="grid-column:auto">on <b>' + esc(d.name || '?') + '</b></span><span class="meta">' + esc([d.name || '?'].concat(pathOf(it).split('/')).join(' › ')) + ' · ' + esc(holderText(d)) + (it.size_label ? ' · ' + esc(it.size_label) : '') + '</span></button>'; }).join('') + '</details>' : '') +
        (byData.length ? '<div class="sechead"><h2>Drives with this data</h2></div><div class="dq-badges">' + byData.map(driveBadge).join('') + '</div>' : '') +
        (s && !list.length && !hitItems.length ? '<div class="empty">Nothing found for "' + esc(q.trim()) + '".</div>' : '');
      // a search shows drives as coloured badges (1 Dec 2026, Ravi): green = in the office, blue = with someone, amber = being handed
      // over, red = not in use (full / faulty), grey = delivered or retired; folders and lines stay as rows
      // Backup by client (5 Dec 2026, Ravi: "A filter to see client's name whose data is not fully backed up … with client's main name and
      // not his sub folders. Sub folders which are not backed up can be seen after opening his main folder"): one row per client
      // (clientOf), counting every raw line and backup copy that needs another copy (needsCopy, same rule as the folder badges);
      // opening a client lists his main folder on each drive with its badge, and a tap opens that folder in the drive.
      function clientBackup() {
        const live = drives.filter(d => d.status !== 'retired').map(d => d.id), by = new Map();
        items.forEach(it => { if (!live.includes(it.drive)) return; const n = clientOf(it) || 'Not in a folder'; if (!by.has(n)) by.set(n, []); by.get(n).push(it); });
        // levels (6 Dec 2026, Ravi: "Filtering option for data backed up, single backup and even double backup … sorted by date, size"):
        // each line's number of other copies; the client's level is his weakest line (none / part / once / twice = 2 or more)
        const rows = [];
        by.forEach((list, name) => { const need = list.filter(needsCopy); if (!need.length) return;
          const ns = need.map(it => copiesOf(it).length), safe = ns.filter(n => n > 0).length, min = Math.min(...ns);
          const fam = family(), seen = new Set(); let gb = 0; need.forEach(it => { const r = fam.find(it.id); if (seen.has(r)) return; seen.add(r); gb += gbOf(it.size_label); });
          const last = list.reduce((m, it) => (it.added_at || '') > m ? it.added_at || '' : m, '');
          rows.push({ name, list, need: need.length, safe, min, gb, last, st: !safe ? 'none' : safe < need.length ? 'part' : min >= 2 ? 'twice' : 'once' }); });
        const inF = (r, k) => k === 'all' || (k === 'notfull' ? r.st === 'none' || r.st === 'part' : k === 'full' ? r.st === 'once' || r.st === 'twice' : r.st === k);
        const cnt = k => rows.filter(r => inF(r, k)).length;
        const F = [['notfull', 'Not fully backed up'], ['none', 'Not backed up'], ['part', 'Partly'], ['once', 'Single backup'], ['twice', 'Double backup +'], ['full', 'All backed up'], ['all', 'All']];
        const S = [['status', 'Least backed up first'], ['new', 'Newest copies first'], ['old', 'Oldest copies first'], ['big', 'Biggest first'], ['small', 'Smallest first'], ['az', 'Name A–Z'], ['za', 'Name Z–A']];
        const RANK = { none: 0, part: 1, once: 2, twice: 3 };
        const cmp = { status: (a, b) => RANK[a.st] - RANK[b.st] || (a.safe / a.need) - (b.safe / b.need) || nat(a.name, b.name),
          new: (a, b) => String(b.last).localeCompare(String(a.last)) || nat(a.name, b.name), old: (a, b) => String(a.last).localeCompare(String(b.last)) || nat(a.name, b.name),
          big: (a, b) => b.gb - a.gb || nat(a.name, b.name), small: (a, b) => a.gb - b.gb || nat(a.name, b.name), az: (a, b) => nat(a.name, b.name), za: (a, b) => nat(b.name, a.name) };
        const bq = bkQ.trim().toLowerCase();
        const show = rows.filter(r => inF(r, bkF) && (!bq || r.name.toLowerCase().includes(bq))).sort(cmp[bkSort] || cmp.status);
        const pill = r => r.st === 'twice' ? '<span class="pill ok">✓✓ ' + (r.min > 2 ? r.min + ' backups' : 'Double backup') + '</span>' : r.st === 'once' ? '<span class="pill ok">✓ Single backup</span>'
          : r.st === 'part' ? '<span class="pill wait">⚠ Partly · ' + r.safe + ' of ' + r.need + '</span>' : '<span class="pill no">✗ Not backed up</span>';
        const gbText = g => !g ? '' : g >= 1000 ? (Math.round(g / 100) / 10) + ' TB' : Math.round(g) + ' GB';
        const mainOf = (it, name) => { const segs = pathOf(it).split('/'), n = name.toLowerCase(); const i = segs.findIndex(g => g.toLowerCase().includes(n) || (g.length > 2 && n.includes(g.toLowerCase()))); return segs.slice(0, (i < 0 ? 0 : i) + 1).join('/'); };
        const inner = r => { const f = new Map(); r.list.forEach(it => { const k = it.drive + '|' + mainOf(it, r.name); if (!f.has(k)) f.set(k, []); f.get(k).push(it); });
          return [...f.entries()].map(([k, list]) => { const [dr, path] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)], d = drives.find(x => x.id === dr) || {};
            return { d, path, list, html: '<button type="button" class="rep bkf" data-fd="' + esc(dr) + '" data-fp="' + esc(path) + '" style="display:flex;width:100%;text-align:left;justify-content:space-between;gap:8px;align-items:center;border:0;border-top:1px solid var(--line,#eee);background:none;font:inherit;color:inherit;cursor:pointer;padding:9px 2px">' +
              '<span>📁 <b>' + esc(path.split('/').pop()) + '</b><br><span class="meta" style="display:inline">💽 ' + esc([d.name || '?'].concat(path.split('/')).join(' › ')) + ' · ' + list.length + ' item' + (list.length === 1 ? '' : 's') + ' · ' + esc(holderText(d)) + '</span></span>' +
              '<span style="flex:0 0 auto;display:flex;align-items:center;gap:4px"><span style="display:inline-flex;flex-direction:column;align-items:flex-end">' + backupBadge(list) + '</span> ›</span></button>' }; })
            .sort((a, b) => nat(a.d.name || '', b.d.name || '') || nat(a.path, b.path)).map(x => x.html).join(''); };
        return '<div class="chips" id="bk-f" style="margin:2px 0 6px">' + F.map(([k, l]) => '<button type="button" class="chip-b' + (bkF === k ? ' on' : '') + '" data-bkf="' + k + '">' + esc(l) + ' (' + cnt(k) + ')</button>').join('') + '</div>' +
          '<div style="display:flex;gap:8px;margin:0 0 8px;flex-wrap:wrap"><input class="in" type="search" id="bk-q" placeholder="Find a client" value="' + esc(bkQ) + '" style="flex:1 1 200px;min-width:0" data-nosuggest>' +
          '<select class="in" id="bk-sort" aria-label="Sort" style="flex:0 1 220px">' + S.map(([k, l]) => '<option value="' + k + '"' + (bkSort === k ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></div>' +
          (show.length ? '<div id="bk-list">' + show.map(r => '<details class="card bkc" data-bkc="' + esc(r.name) + '" style="padding:0 14px;margin-bottom:8px"><summary style="display:flex;justify-content:space-between;gap:8px;align-items:center;padding:11px 0;cursor:pointer;list-style:none">' +
            '<span><b>' + esc(r.name) + '</b><br><span class="meta bkc-meta" style="display:inline">' + esc([r.need + ' item' + (r.need === 1 ? '' : 's') + ' · ' + (r.need - r.safe ? (r.need - r.safe) + ' without a second copy' : r.min >= 2 ? 'every item on 3+ drives' : 'every item on 2 drives'),
              gbText(r.gb), r.last ? 'last copied ' + W.dayShort(String(r.last).slice(0, 10)) : ''].filter(Boolean).join(' · ')) + '</span></span>' + pill(r) + '</summary>' +
            '<div class="bkc-in" style="padding-bottom:8px">' + inner(r) + '</div></details>').join('') + '</div>'
            : '<div class="empty">' + (rows.length ? 'No client here.' : 'Nothing on the drives needs a backup yet.') + '</div>');
      }
      function driveBadge(d) {
        const pm = pendingOf(d), k = pm ? 'wait' : d.status === 'delivered' || d.status === 'retired' ? 'grey' : d.status !== 'in_use' ? 'no' : d.holder ? 'out' : 'ok';
        const where = pm ? '→ ' + nameOf(pm.to_person) : d.status !== 'in_use' ? STATUS[d.status] : d.holder ? nameOf(d.holder) : 'Office';
        return '<button type="button" class="dq-badge ' + k + '" data-d="' + d.id + '" title="' + esc(holderText(d)) + '"><b>💽 ' + esc(d.name) + '</b><span>' + esc(where) + '</span></button>';
      }
      function driveRow(d) {
          const n = items.filter(it => it.drive === d.id).length, pm = pendingOf(d);
          return '<button type="button" class="card jrow" data-d="' + d.id + '" style="border-top:0;padding:11px 14px"><span class="nm">' + esc(d.name) + (d.owner_type === 'client' ? ' <span class="pill mute">client</span>' : '') + '</span>' +
            '<span>' + (pm ? '<span class="pill wait">→ ' + esc(nameOf(pm.to_person)) + ', waiting</span>' : d.status !== 'in_use' ? '<span class="pill no">' + esc(STATUS[d.status]) + '</span>' : d.holder ? '<span class="pill ok">' + esc(nameOf(d.holder)) + '</span>' : '<span class="pill mute">Office</span>') + '</span>' +
            '<span class="meta">' + esc([[d.size_label, d.kind].filter(Boolean).join(' '), d.model, d.free_label ? d.free_label + ' free' : '', d.cleaned_on ? 'cleaned ' + W.dayShort(d.cleaned_on) : '', n ? n + ' item' + (n > 1 ? 's' : '') : 'nothing listed yet', d.client_name && d.client_name !== d.name ? d.client_name : ''].filter(Boolean).join(' · ')) + '</span></button>';
      }
      el.querySelectorAll('[data-dv]').forEach(b => b.addEventListener('click', () => { view = b.dataset.dv; render(); }));
      el.querySelectorAll('[data-bkf]').forEach(b => b.addEventListener('click', () => { bkF = b.dataset.bkf; render(); }));
      const bks = el.querySelector('#bk-sort'); if (bks) bks.addEventListener('change', () => { bkSort = bks.value; try { localStorage.setItem('mutos-bk-sort', bkSort); } catch (e) {} render(); });
      const bkq = el.querySelector('#bk-q'); if (bkq) bkq.addEventListener('input', () => { bkQ = bkq.value; clearTimeout(render.b); render.b = setTimeout(() => { render(); const x = el.querySelector('#bk-q'); if (x) { x.focus(); x.setSelectionRange(x.value.length, x.value.length); } }, 300); });
      const dq = el.querySelector('#dq'); dq.addEventListener('input', () => { q = dq.value; clearTimeout(render.t); render.t = setTimeout(() => { render(); const x = el.querySelector('#dq'); x.focus(); x.setSelectionRange(x.value.length, x.value.length); }, 300); });
      const add = el.querySelector('#dadd'); if (add) add.addEventListener('click', () => editDrive(null));
      el.querySelectorAll('[data-d]').forEach(b => b.addEventListener('click', () => { if (b.dataset.it) openAt({ drive: b.dataset.d, item: b.dataset.it }); else openDrive(drives.find(d => d.id === b.dataset.d)); }));
      el.querySelectorAll('[data-fd]').forEach(b => b.addEventListener('click', () => openDrive(drives.find(d => d.id === b.dataset.fd), b.dataset.fp)));
      el.querySelectorAll('[data-yes]').forEach(b => b.addEventListener('click', () => answer(b.dataset.yes, true)));
      el.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', () => answer(b.dataset.no, false)));
    }
    async function rpc(fn, args, ok) {
      const { data, error } = await c.rpc(fn, args);
      if (error || !data || data.error) { toast((data && data.error) || (error && error.message) || 'Could not save.', true); return null; }
      if (ok) toast(ok); return data;
    }
    async function answer(id, yes) { if (await rpc('drive_answer', { p_move: id, p_accept: yes }, yes ? 'Accepted. The drive is now your responsibility.' : 'Marked as not received. The giver still has it.')) { document.querySelectorAll('.sheet-bg').forEach(x => x.remove()); await refresh(); } }
    async function notify(id) {
      try { const s = await c.auth.getSession(); const tok = s && s.data && s.data.session && s.data.session.access_token; if (tok) fetch('/api/notify-drive', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ id }) }).catch(() => {}); } catch (e) {}
    }

    // ---------- a drive like a file browser (19 Dec 2026, Ravi: "give a select button which remains permanent on top right just like
    // ios … once selected the three dot button gives option to copy, move, rename and delete"; "make that three dots option button
    // permanent with options like add new folder"; "App should behave clean and professional and not descriptive"): the page shows
    // only the path and the folders. ⋯ = the drive's options; Select → tap rows → ⋯ = Copy · Move · Rename · Delete.
    // Nothing pops up over the list (the old move bar at the bottom is gone). Tap = open, only in Select mode does a tap pick.
    const DRV_CSS = '.dh{position:sticky;top:-20px;margin:-20px -18px 6px;padding:14px 18px 10px;background:var(--surface,#fff);z-index:3;border-bottom:1px solid var(--line,rgba(42,30,34,.1));border-radius:inherit;border-bottom-left-radius:0;border-bottom-right-radius:0}' +
      '.dh-row{display:flex;align-items:center;gap:6px}.dh-t{flex:1;min-width:0;margin:0 !important;font-size:18px !important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.dh-txt{border:0;background:transparent;font:inherit;font-size:15px;font-weight:700;color:var(--rose,#9e4f62);padding:6px 8px;cursor:pointer}' +
      '.dh-ic{width:36px;height:36px;border-radius:18px;border:0;background:var(--bg,#fbf6f2);box-shadow:0 1px 4px rgba(42,30,34,.14);font-size:18px;line-height:1;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;color:var(--ink,#2a1e22);padding:0;flex:0 0 auto}' +
      '.dh-ic.on{background:var(--rose,#9e4f62);color:#fff}.dh-ic:disabled{opacity:.4;cursor:default}' +
      '.dh-info{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12px;color:var(--muted,#6f5f63);min-height:18px}.dh-bar{flex:1;height:5px;border-radius:3px;background:var(--sand,#efe4d6);overflow:hidden}.dh-bar i{display:block;height:100%;background:var(--rose,#9e4f62)}' +
      '.dh-info .x{font-weight:700}.dh-pend{margin:8px 0 0 !important;display:flex;align-items:center;gap:8px;flex-wrap:wrap}.dh-pend span{flex:1;min-width:140px}' +
      '#dtree .drow{display:flex;width:100%;align-items:center;gap:10px;border:0;border-top:1px solid var(--line,rgba(42,30,34,.08));background:none;font:inherit;color:inherit;text-align:left;cursor:pointer;padding:10px 2px}' +
      '#dtree .drow:first-of-type{border-top:0}#dtree .drow.picked{background:#fbf1ee}#dtree .dfi{width:34px;height:28px;border-radius:6px;background:#f6e7c1;display:flex;align-items:center;justify-content:center;font-size:16px;flex:0 0 auto}#dtree .dfi.f{background:#e6d8ec}' +
      '#dtree .dnm{flex:1;min-width:0}#dtree .dnm b{display:block;font-weight:600;font-size:14px;overflow:hidden;text-overflow:ellipsis}#dtree .dnm small{font-size:12px;color:var(--muted,#6f5f63)}' +
      '#dtree .dbd{display:inline-flex;flex-direction:column;align-items:flex-end;flex:0 0 auto}#dtree .dgo{color:var(--muted,#6f5f63);font-size:18px;flex:0 0 auto}' +
      '#dtree .dci{width:22px;height:22px;border-radius:11px;border:1.8px solid rgba(42,30,34,.3);flex:0 0 auto;display:flex;align-items:center;justify-content:center;color:#fff;font-size:13px}#dtree .picked .dci{background:var(--rose,#9e4f62);border-color:var(--rose,#9e4f62)}' +
      '#dtree .dfoot{margin-top:8px;padding-top:8px;border-top:1px solid var(--line,rgba(42,30,34,.08));font-size:12px;color:var(--muted,#6f5f63)}#dtree .dempty{padding:18px 0;text-align:center;color:var(--muted,#6f5f63);font-size:13.5px}' +
      '.dmenu{position:fixed;z-index:1350;min-width:220px;max-width:min(300px,calc(100vw - 24px));background:#fff;border-radius:14px;box-shadow:0 12px 34px rgba(42,30,34,.24);overflow:hidden;padding:4px 0}' +
      '.dmenu button{display:flex;align-items:center;gap:10px;width:100%;border:0;background:none;font:inherit;font-size:14.5px;color:var(--ink,#2a1e22);text-align:left;padding:10px 14px;cursor:pointer}.dmenu button:hover{background:var(--bg,#fbf6f2)}' +
      '.dmenu button[disabled]{color:rgba(42,30,34,.32);cursor:default;background:none}.dmenu .dm-ic{width:20px;text-align:center;flex:0 0 auto}.dmenu small{margin-left:auto;font-size:12px;color:var(--muted,#6f5f63)}.dmenu .dm-del{color:var(--no-ink,#7a2d1e)}' +
      '.dmenu .dm-sep{height:6px;background:var(--bg,#fbf6f2);margin:4px 0}.dmenu .dm-on::after{content:"✓";margin-left:auto;color:var(--rose,#9e4f62);font-weight:700}' +
      '.fo-kv{display:flex;justify-content:space-between;gap:12px;padding:9px 0;border-top:1px solid var(--line,rgba(42,30,34,.08));font-size:14px}.fo-kv>span:first-child{color:var(--muted,#6f5f63)}.fo-kv>span:last-child{text-align:right}' +
      '@media (max-width:700px){.dh-x{display:none}.dh .dh-t{display:none}.dh .dh-row{justify-content:flex-end}}';
    const drvCss = () => { if (!document.getElementById('drv-css')) { const st = document.createElement('style'); st.id = 'drv-css'; st.textContent = DRV_CSS; document.head.appendChild(st); } };
    // one small menu under a button; an entry with kids opens its own list (Sort, Show)
    function menu(btn, list) {
      document.querySelectorAll('.dmenu').forEach(x => x.remove());
      const m = document.createElement('div'); m.className = 'dmenu'; m.setAttribute('role', 'menu');
      const tidy = L => L.filter(Boolean).filter((x, i, A) => !(x === '-' && (i === 0 || A[i - 1] === '-' || i === A.length - 1)));
      const draw = (L0, back) => { const L = tidy(L0);
        m.innerHTML = (back ? '<button type="button" data-dmb><span class="dm-ic">‹</span>' + esc(back) + '</button><div class="dm-sep"></div>' : '') +
          L.map((x, i) => x === '-' ? '<div class="dm-sep"></div>' : '<button type="button" role="menuitem" data-mi="' + i + '" data-m="' + esc(x.k || '') + '"' + (x.dis ? ' disabled' : '') + ' class="' + (x.danger ? 'dm-del' : '') + (x.on ? ' dm-on' : '') + '"><span class="dm-ic">' + (x.ic || '') + '</span>' + esc(x.label) + (x.sub ? '<small>' + esc(x.sub) + '</small>' : x.kids ? '<small>›</small>' : '') + '</button>').join('');
        const LL = L;
        m.querySelectorAll('[data-mi]').forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const x = LL[+b.dataset.mi]; if (!x || x === '-' || x.dis) return;
          if (x.kids) { draw(x.kids, x.label); return; } close(); x.run(); }));
        const bk = m.querySelector('[data-dmb]'); if (bk) bk.addEventListener('click', e => { e.stopPropagation(); draw(list); });
      };
      const close = () => { m.remove(); btn.classList.remove('on'); document.removeEventListener('click', outside, true); document.removeEventListener('keydown', esc2, true); };
      const outside = e => { if (!m.contains(e.target) && e.target !== btn) close(); };
      const esc2 = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); close(); } };
      draw(list); document.body.appendChild(m); btn.classList.add('on');
      const r = btn.getBoundingClientRect();
      m.style.top = Math.min(r.bottom + 6, window.innerHeight - m.offsetHeight - 8) + 'px';
      m.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
      setTimeout(() => { document.addEventListener('click', outside, true); document.addEventListener('keydown', esc2, true); }, 0);
      return { close };
    }
    const virt = d => window.MutosFolderPicker ? window.MutosFolderPicker.extra(d.id) : new Set();
    const linesFor = id => items.filter(it => it.drive === id).map(it => ({ path: pathOf(it), size_label: it.size_label, files: filesOf(it), _it: it }));
    const pickerCtx = id => { const dd = drives.find(x => x.id === id) || {}; return { root: dd.name, key: id, lines: linesFor(id), badge: ls => backupBadge(ls.map(l => l._it).filter(Boolean)) }; };
    const reopen = async (id, P) => { document.querySelectorAll('.sheet-bg').forEach(x => { if (x.querySelector('#dtree, .fo-crumbs, #xf-go, #it-add, #dremoved, #dhist, #dr-go, #nf-go')) x.remove(); }); await refresh(); openDrive(drives.find(x => x.id === id), P || ''); };

    async function openDrive(d, startPath) {
      if (!d) return;
      drvCss();
      const its = items.filter(it => it.drive === d.id), pm = pendingOf(d), edit = canEdit(d) && d.status === 'in_use';
      const cap = gbOf(d.size_label), used = sumGb(its);
      const free = d.free_label ? d.free_label + ' free' : cap ? gbText(Math.max(0, cap - used)) + ' free' : '';
      const where = d.status !== 'in_use' ? STATUS[d.status] || d.status : holderText(d).replace('In the office', 'Office');
      const bg = W.sheet('<div class="dh"><div class="dh-row"><h3 class="dh-t" id="dtitle">💽 ' + esc(d.name) + '</h3>' +
          (edit && canChange(d) ? '<button type="button" class="dh-txt" id="dsel">Select</button>' : '') +
          '<button type="button" class="dh-ic" id="dmore" aria-label="More options">⋯</button><button type="button" class="dh-ic dh-x" id="dclose" aria-label="Close">✕</button></div>' +
          '<div class="dh-info" id="dinfo"></div>' +
          (pm && forMe(pm) ? '<div class="ans wait dh-pend"><span>' + esc(d.name) + ' handed to you' + (pm.note ? ' · ' + esc(pm.note) : '') + '</span><button type="button" class="pillbtn light" id="dno">Not received</button><button type="button" class="pillbtn" id="dyes">I have it ✓</button></div>'
            : pm ? '<div class="ans wait dh-pend"><span>→ ' + esc(nameOf(pm.to_person)) + ' · waiting</span></div>' : '') + '</div>' +
        '<div id="dtree"></div>');
      const st = bg._st = { d, P: '', sel: false, picks: new Set(), info: '<span>' + esc(where) + '</span>' + (cap ? '<span class="dh-bar"><i style="width:' + Math.min(100, Math.round(used / cap * 100)) + '%' + (used / cap > 0.9 ? ';background:var(--no-ink,#b23a26)' : '') + '"></i></span>' : '<span style="flex:1"></span>') + '<span>' + esc(free) + '</span>' };
      const g = id => bg.querySelector(id), on = (id, f) => { const x = g(id); if (x) x.addEventListener('click', f); };
      on('#dclose', () => bg.remove());
      on('#dyes', () => answer(pm.id, true)); on('#dno', () => answer(pm.id, false));
      on('#dsel', () => { st.sel = !st.sel; st.picks.clear(); drawTree(bg, d, items.filter(x => x.drive === d.id), st.P); });
      on('#dmore', e => {
        const its2 = items.filter(x => x.drive === d.id);
        if (st.sel) { selMenu(e.currentTarget, bg); return; }
        const LV = [['all', 'All'], ['none', 'No backup'], ['part', 'Partly backed up'], ['once', 'Single backup'], ['twice', 'Double backup +']];
        const TS = [['name', 'Name'], ['new', 'Newest'], ['old', 'Oldest'], ['big', 'Biggest'], ['small', 'Smallest'], ['files', 'Most files']];
        const redraw = () => drawTree(bg, d, items.filter(x => x.drive === d.id), st.P);
        menu(e.currentTarget, [
          edit ? { k: 'newfolder', ic: '📁', label: 'New folder', run: () => newFolder(d, bg) } : null,
          edit ? { k: 'add', ic: '＋', label: 'Add data here', run: () => addSheet(d, st.P) } : null,
          edit ? '-' : null,
          its2.length ? { k: 'sort', ic: '↕', label: 'Sort', sub: (TS.find(x => x[0] === tSort) || TS[0])[1], kids: TS.map(([k, l]) => ({ k: 'sort-' + k, label: l, on: tSort === k, run: () => { tSort = k; try { localStorage.setItem('mutos-tree-sort', k); } catch (x) {} redraw(); } })) } : null,
          its2.length ? { k: 'show', ic: '◐', label: 'Show', sub: (LV.find(x => x[0] === tLvl) || LV[0])[1], kids: LV.map(([k, l]) => ({ k: 'show-' + k, label: l, on: tLvl === k, run: () => { tLvl = k; redraw(); } })) } : null,
          '-',
          pm && (opts.staff || pm.given_by === opts.email) ? { k: 'takeback', ic: '↩', label: 'Take back the handover', run: async () => { if (await rpc('drive_cancel', { p_move: pm.id }, 'Handover taken back.')) { bg.remove(); await refresh(); } } }
            : !pm && canGive(d) ? { k: 'give', ic: '⇄', label: 'Hand over', run: () => give(d, bg) } : null,
          opts.staff ? { k: 'deleted', ic: '🗑', label: 'Recently deleted', run: () => deletedSheet(d) } : null,
          { k: 'history', ic: '🕑', label: 'History', run: () => historySheet(d) },
          opts.staff ? { k: 'details', ic: '✎', label: 'Drive details', run: () => { bg.remove(); editDrive(d); } } : null,
          opts.staff && d.status === 'in_use' ? { k: 'clean', ic: '✓', label: 'Mark drive cleaned', run: () => clean(d, its2, bg) } : null,
          opts.owner ? { k: 'fix', ic: '⌖', label: 'Correct where it is', run: () => fix(d, bg) } : null
        ]);
      });
      const sp = startPath && (its.some(it => under(it, startPath)) || [...virt(d)].some(p => p === startPath || p.startsWith(startPath + '/'))) ? startPath : '';
      drawTree(bg, d, its, sp);
    }
    function newFolder(d, bg) {
      const st = bg._st, P = st.P;
      const s = W.sheet('<h3>New folder</h3><p class="sub" style="margin:-4px 0 10px">💽 ' + esc([d.name].concat(P ? P.split('/') : []).join(' › ')) + '</p>' +
        '<div class="form-grid"><label class="wide">Name<input class="in" id="nf-name" maxlength="80" data-nosuggest autocomplete="off"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="nf-x">Cancel</button><button type="button" class="pillbtn" id="nf-go">Create</button></div>');
      const i = s.querySelector('#nf-name'); setTimeout(() => i.focus(), 50);
      const go = () => { const name = i.value.trim().replace(/\//g, ' ').replace(/\s+/g, ' '); if (!name) { toast('Type a name.', true); return; }
        const p = (P ? P + '/' : '') + name, its = items.filter(x => x.drive === d.id);
        if (its.some(it => under(it, p)) || virt(d).has(p)) { toast('"' + name + '" is already here.', true); return; }
        virt(d).add(p); s.remove(); drawTree(bg, d, its, p); };
      s.querySelector('#nf-go').addEventListener('click', go); s.querySelector('#nf-x').addEventListener('click', () => s.remove());
      i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }
    function addSheet(d, P) {
      const s = W.sheet('<h3>Add data</h3><div class="form-grid"><label class="wide">Folder<input class="in" id="it-p" maxlength="200" placeholder="Top of ' + esc(d.name) + '" value="' + esc(P || '') + '" data-nosuggest></label>' +
        '<label class="wide">Client · function<input class="in" id="it-t" list="dl-wed" maxlength="160" placeholder="e.g. Jyoti & Amit · Haldi"></label>' +
        '<label>Type<select class="in" id="it-w">' + WHAT.map(([k, l]) => '<option value="' + k + '">' + l + '</option>').join('') + '</select></label><label>Size<input class="in" id="it-s" maxlength="20" placeholder="600 GB"></label>' +
        '<label>Files<input class="in" id="it-f" type="number" min="0" inputmode="numeric" placeholder="812"></label>' +
        '<label class="wide">Note<input class="in" id="it-n" maxlength="300"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="it-x">Cancel</button><button type="button" class="pillbtn" id="it-add">Add</button></div>' +
        '<datalist id="dl-wed">' + (opts.weddings || []).map(w => '<option value="' + esc(w.title) + '">').join('') + '</datalist>');
      const g = q2 => s.querySelector(q2);
      if (window.MutosFolderPicker) window.MutosFolderPicker.attach(g('#it-p'), () => pickerCtx(d.id));
      watchPath(s, 'it-p', d.name);
      g('#it-x').addEventListener('click', () => s.remove());
      g('#it-add').addEventListener('click', async () => {
        const t = g('#it-t').value.trim(); if (!t) { toast('Write the client and function.', true); return; }
        const w = (opts.weddings || []).find(x => x.title.toLowerCase() === t.toLowerCase().split(' · ')[0]);
        const path = g('#it-p').value.split('/').map(x => x.trim()).filter(Boolean).join('/') || null;
        const fv = g('#it-f').value.trim(), row = { drive: d.id, title: t, path, what: g('#it-w').value, size_label: g('#it-s').value.trim() || null, note: g('#it-n').value.trim() || null, wedding_key: w ? w.key : null };
        if (fv) row.files = Math.max(0, Math.round(Number(fv)) || 0);
        const { error } = await c.from('drive_items').insert(row);
        if (error) { toast('Could not add: ' + error.message, true); return; }
        if (path) virt(d).delete(path);
        toast('Added to ' + d.name + '.'); await reopen(d.id, path || '');
      });
    }
    async function deletedSheet(d) {
      const s = W.sheet('<h3>Recently deleted</h3><p class="sub" style="margin:-4px 0 8px">💽 ' + esc(d.name) + '</p><div id="dremoved"><p class="sub">Loading…</p></div>' +
        '<div class="pillrow" style="margin-top:12px"><button type="button" class="pillbtn light" id="drm-x">Close</button></div>');
      s.querySelector('#drm-x').addEventListener('click', () => s.remove());
      const { data: all } = await pageAll(() => c.from('drive_items').select('*').eq('drive', d.id));
      const allGone = (all || []).filter(it => it.removed_at).sort((a, b) => String(b.removed_at).localeCompare(String(a.removed_at))), box = s.querySelector('#dremoved');
      if (!allGone.length) { box.innerHTML = '<p class="sub">Nothing deleted.</p>'; return; }
      // lines marked deleted together (same moment, same reason, not moved) come back together (drive_restore_lines, 033)
      const groups = new Map(); allGone.filter(it => !it.moved_to).forEach(it => { const k = it.removed_at + '|' + (it.removed_why || ''); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(it); });
      const together = [...groups.values()].filter(x => x.length > 1).slice(0, 10), inGroup = new Set(together.flat().map(it => it.id));
      const gone = allGone.filter(it => !inGroup.has(it.id)).slice(0, 40);
      box.innerHTML = together.map((list, i) => '<div class="rep dgone-grp" style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span>📁 <b>' + esc([...new Set(list.map(it => (it.path || it.title)))].slice(0, 4).join(', ')) + '</b> · ' + list.length + ' items' +
          '<br><span class="meta" style="display:inline">' + esc(when(list[0].removed_at)) + (list[0].removed_why ? ' · ' + esc(list[0].removed_why) : '') + '</span></span><button type="button" class="chip" data-backall="' + i + '" style="flex:0 0 auto">Restore all</button></div>').join('') +
        gone.map(it => '<div class="rep" style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span><b>' + esc(it.title) + '</b> · ' + esc(whatLabel(it.what)) +
          '<br><span class="meta" style="display:inline">' + esc(when(it.removed_at)) + (it.removed_why ? ' · ' + esc(it.removed_why) : '') + '</span></span>' +
          (it.moved_to ? '<span class="meta" style="flex:0 0 auto">moved</span>' : '<button type="button" class="chip" data-back="' + it.id + '" style="flex:0 0 auto">Restore</button>') + '</div>').join('');
      box.querySelectorAll('[data-backall]').forEach(b => b.addEventListener('click', async () => {
        const list = together[+b.dataset.backall], why = prompt('Why restore these ' + list.length + ' items?', 'Removed by mistake'); if (!why) return;
        if (await rpc('drive_restore_lines', { p_drive: d.id, p_items: list.map(it => it.id), p_why: why }, list.length + ' items restored.')) await reopen(d.id, list[0].path || '');
      }));
      box.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', async () => {
        const why = prompt('Why restore it?', 'Removed by mistake'); if (!why) return;
        const it = allGone.find(x => x.id === b.dataset.back);
        if (await rpc('drive_item_restore', { p_item: b.dataset.back, p_why: why }, 'Restored.')) await reopen(d.id, it && it.path || '');
      }));
    }
    async function historySheet(d) {
      const s = W.sheet('<h3>History</h3><p class="sub" style="margin:-4px 0 8px">💽 ' + esc(d.name) + '</p><div id="dhist" class="sub">Loading…</div>' +
        '<div class="pillrow" style="margin-top:12px"><button type="button" class="pillbtn light" id="dh-x">Close</button></div>');
      s.querySelector('#dh-x').addEventListener('click', () => s.remove());
      const { data: log } = await c.from('drive_log').select('*').eq('drive', d.id).order('at', { ascending: false }).limit(60);
      const h = s.querySelector('#dhist'); h.innerHTML = (log || []).length ? log.map(l => '<div class="rep"><span class="meta" style="display:inline">' + esc(when(l.at)) + '</span> · ' + esc(l.what) + '</div>').join('') : 'Nothing yet.';
    }

    // ---------- the drive like a Finder window (029): folders → subfolders → what is inside ----------
    // a line sits in its folder (path, e.g. "Sharma/Haldi/Candid"); older lines without one sit under the client's name
    const pathOf = it => it.path || clientOf(it) || 'Not in a folder';
    // a path pasted from the Mac names its disk (config.js MUTOS_PATH, 1 Dec 2026): say when it is not this drive
    function watchPath(root, boxId, driveName) {
      const box = root.querySelector('#' + boxId); if (!box || box.dataset.pathWatch) return; box.dataset.pathWatch = '1';
      box.addEventListener('mutos-path', e => {
        const want = typeof driveName === 'function' ? driveName(e.detail.volume) : driveName;
        let n = box.parentNode.querySelector('.path-note'); if (!n) { n = document.createElement('span'); n.className = 'hint path-note'; box.insertAdjacentElement('afterend', n); }
        const ok = want && window.MUTOS_PATH.same(e.detail.volume, want);
        n.textContent = ok ? '✓ Path from ' + e.detail.volume + ' = ' + want : '⚠ This path is from "' + e.detail.volume + '"' + (want ? ', not ' + want + '. Check the drive.' : ': pick the drive.');
        n.style.color = ok ? '' : 'var(--c-red)';
      });
    }
    const under = (it, P) => !P || pathOf(it) === P || pathOf(it).startsWith(P + '/');
    const sumGb = list => list.reduce((n, it) => n + gbOf(it.size_label), 0), sumFiles = list => list.reduce((n, it) => n + (filesOf(it) || 0), 0);
    // 27 Nov 2026 (Ravi): a folder is "backed up" only when EVERY raw line and every backup copy in it (subfolders too) has a copy on another drive;
    // a backup copy whose original was deleted is the only copy left, so the folder says "partly backed up" instead of a green tick
    const needsCopy = it => (it.what === 'raw' || it.what === 'backup') && !it.no_backup;
    // 28 Nov 2026 (Ravi): the drive(s) holding the other copy show right under the badge, so nobody has to open the folder to find it
    const copyDrives = list => { const ids = []; list.forEach(it => copiesOf(it).forEach(x => { if (!ids.includes(x.drive)) ids.push(x.drive); }));
      return ids.map(id => (drives.find(y => y.id === id) || {}).name || '?').sort((a, b) => a.localeCompare(b, undefined, { numeric: true })); };
    const onDrives = list => { const n = copyDrives(list); return n.length ? '<span class="bk-on" style="display:block;font-size:11.5px;line-height:1.3;margin-top:2px;opacity:.8;text-align:right">on ' + esc(n.slice(0, 3).join(', ') + (n.length > 3 ? ' +' + (n.length - 3) : '')) + '</span>' : ''; };
    function backupBadge(list) {
      const need = list.filter(needsCopy), safe = need.filter(it => copiesOf(it).length);
      if (!need.length) return list.some(it => it.no_backup) && list.filter(it => it.what === 'raw').every(it => it.no_backup) && list.some(it => it.what === 'raw') ? '<span class="pill mute">no backup needed</span>'
        : list.some(it => copiesOf(it).length) ? '<span class="pill ok">✓ copies</span>' + onDrives(list) : '';
      if (safe.length === need.length) return '<span class="pill ok">✓ backed up</span>' + onDrives(need);
      if (safe.length) return '<span class="pill wait" title="' + (need.length - safe.length) + ' item' + (need.length - safe.length === 1 ? '' : 's') + ' inside with no other copy">⚠ Partly backed up · ' + safe.length + ' of ' + need.length + '</span>' + onDrives(safe);
      return need.some(it => it.what === 'raw') ? '<span class="pill wait">no backup</span>' : '<span class="pill wait">only copy</span>';
    }
    function drawTree(bg, d, its, P) {
      const box = bg.querySelector('#dtree'); if (!box) return;
      const st = bg._st || (bg._st = { d, P: '', sel: false, picks: new Set(), info: '' });
      if (st.P !== P) st.picks.clear();
      st.P = P;
      const here = its.filter(it => under(it, P)), sub = new Map(), inside = [];
      here.forEach(it => { const rest = P ? pathOf(it).slice(P.length + 1) : pathOf(it); if (!rest) { inside.push(it); return; } const k = rest.split('/')[0]; if (!sub.has(k)) sub.set(k, []); sub.get(k).push(it); });
      // folders made in this page with nothing in them yet (New folder)
      virt(d).forEach(p => { if (P ? p.startsWith(P + '/') : true) { const k = (P ? p.slice(P.length + 1) : p).split('/')[0]; if (k && !sub.has(k)) sub.set(k, []); } });
      const segs = P ? P.split('/') : [];
      const crumbs = '<div class="dcrumbs" style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:2px 0 4px;padding:4px 0;font-size:14px">💽 <button type="button" class="x" data-cd="" style="font-weight:700">' + esc(d.name) + '</button>' +
        segs.map((x, i) => ' › <button type="button" class="x" data-cd="' + esc(segs.slice(0, i + 1).join('/')) + '"' + (i === segs.length - 1 ? ' style="font-weight:700;text-decoration:none"' : '') + '>' + esc(x) + '</button>').join('') + '</div>';
      const lvlOf = list => { const need = list.filter(needsCopy); if (!need.length) return 'nb'; const ns = need.map(it => copiesOf(it).length), m = Math.min(...ns);
        return !ns.some(n => n > 0) ? 'none' : m === 0 ? 'part' : m >= 2 ? 'twice' : 'once'; };
      const lvOk = list => tLvl === 'all' || (list.length && lvlOf(list) === tLvl);
      const newest = list => list.reduce((m, it) => (it.added_at || '') > m ? it.added_at || '' : m, '');
      const ord = (A, B, nameA, nameB) => ({ new: () => String(newest(B)).localeCompare(String(newest(A))), old: () => String(newest(A)).localeCompare(String(newest(B))),
        big: () => sumGb(B) - sumGb(A), small: () => sumGb(A) - sumGb(B), files: () => (sumFiles(B) || 0) - (sumFiles(A) || 0) }[tSort] || (() => 0))() || nameA.localeCompare(nameB, 'en', { numeric: true });
      const subs = [...sub.entries()].filter(([, l]) => lvOk(l)).sort((a, b) => ord(a[1], b[1], a[0], b[0]));
      const ins = inside.filter(it => lvOk([it])).sort((a, b) => ord([a], [b], a.title, b.title));
      const ci = '<span class="dci" aria-hidden="true">✓</span>';
      const folderRow = ([name, list]) => { const full = P ? P + '/' + name : name, f = sumFiles(list), gb = sumGb(list), nSub = new Set(list.map(it => pathOf(it)).filter(x => x.startsWith(full + '/')).map(x => x.slice(full.length + 1).split('/')[0])).size;
        const meta = list.length ? [nSub ? nSub + ' folder' + (nSub > 1 ? 's' : '') : '', list.length + ' item' + (list.length === 1 ? '' : 's'), f ? f + ' files' : '', gb ? gbText(gb) : ''].filter(Boolean).join(' · ') : 'Empty';
        const pk = 'f:' + full;
        return '<button type="button" class="drow dsub' + (st.picks.has(pk) ? ' picked' : '') + '" data-cd="' + esc(full) + '" data-pk="' + esc(pk) + '">' + (st.sel ? ci : '') + '<span class="dfi" aria-hidden="true">📁</span>' +
          '<span class="dnm"><b>' + esc(name) + '</b><small>' + esc(meta) + '</small></span><span class="dbd">' + (list.length ? backupBadge(list) : '') + '</span>' + (st.sel ? '' : '<span class="dgo" aria-hidden="true">›</span>') + '</button>'; };
      const itemRow = it => { const f = filesOf(it), cp = copiesOf(it), pk = 'i:' + it.id;
        return '<button type="button" class="drow dfolder' + (st.picks.has(pk) ? ' picked' : '') + '" data-fo="' + it.id + '" data-pk="' + esc(pk) + '">' + (st.sel ? ci : '') + '<span class="dfi f" aria-hidden="true">🗂</span>' +
          '<span class="dnm"><b>' + esc(it.title) + '</b><small>' + esc([whatLabel(it.what), f != null ? f + ' files' : '', it.size_label || ''].filter(Boolean).join(' · ')) + '</small></span>' +
          '<span class="dbd">' + (cp.length ? '<span class="pill ok">✓ ' + cp.length + ' more cop' + (cp.length > 1 ? 'ies' : 'y') + '</span>' + onDrives([it]) : it.no_backup ? '<span class="pill mute">no backup needed</span>' : it.what === 'raw' ? '<span class="pill wait">no backup</span>' : it.what === 'backup' ? '<span class="pill wait">only copy</span>' : '') + '</span>' +
          (st.sel ? '' : '<span class="dgo" aria-hidden="true">›</span>') + '</button>'; };
      const total = sumGb(here);
      box.innerHTML = crumbs +
        (!subs.length && !ins.length ? '<div class="dempty">' + (!here.length && !sub.size ? (its.length ? 'Empty folder' : 'Nothing listed yet') : 'Nothing with this backup level · <button type="button" class="x" id="dt-clear">Show all</button>') + '</div>'
          : subs.map(folderRow).join('') + ins.map(itemRow).join('')) +
        (here.length ? '<div class="dfoot">' + here.length + ' item' + (here.length === 1 ? '' : 's') + (total ? ' · ' + gbText(total) : '') + '</div>' : '');
      // the header follows Select mode: "N selected", Cancel, Select all, ⋯ only with something picked
      const t = bg.querySelector('#dtitle'), sel = bg.querySelector('#dsel'), more = bg.querySelector('#dmore'), info = bg.querySelector('#dinfo');
      if (st.sel) {
        const pk = [...st.picks], gbSel = pk.reduce((n, k) => n + (k[0] === 'f' ? sumGb(its.filter(it => under(it, k.slice(2)))) : gbOf((its.find(x => x.id === k.slice(2)) || {}).size_label)), 0);
        if (t) t.textContent = pk.length ? pk.length + ' selected' : 'Select items';
        if (sel) sel.textContent = 'Cancel';
        if (more) more.disabled = !pk.length;
        if (info) { const n = subs.length + ins.length; info.innerHTML = n ? '<button type="button" class="x" id="dselall">' + (pk.length === n ? 'Deselect all' : 'Select all') + '</button><span style="flex:1"></span><span>' + (gbSel ? gbText(gbSel) : '') + '</span>' : ''; }
        const sa = bg.querySelector('#dselall'); if (sa) sa.addEventListener('click', () => {
          const all = [...box.querySelectorAll('.drow')].map(r => r.dataset.pk), full = all.every(k => st.picks.has(k));
          st.picks.clear(); if (!full) all.forEach(k => st.picks.add(k)); drawTree(bg, d, its, P); });
      } else {
        if (t) t.textContent = '💽 ' + d.name;
        if (sel) sel.textContent = 'Select';
        if (more) more.disabled = false;
        if (info) info.innerHTML = st.info || '';
      }
      const cl = box.querySelector('#dt-clear'); if (cl) cl.addEventListener('click', () => { tLvl = 'all'; drawTree(bg, d, its, P); });
      box.querySelectorAll('.dcrumbs [data-cd]').forEach(b => b.addEventListener('click', () => drawTree(bg, d, its, b.dataset.cd)));
      box.querySelectorAll('.drow').forEach(b => b.addEventListener('click', () => {
        if (st.sel) { const k = b.dataset.pk; if (st.picks.has(k)) st.picks.delete(k); else st.picks.add(k); drawTree(bg, d, its, P); return; }
        if (b.dataset.cd != null) drawTree(bg, d, its, b.dataset.cd); else openFolder(items.find(it => it.id === b.dataset.fo), d, bg);
      }));
    }
    // ⋯ in Select mode: what can be done with what is picked
    function selMenu(btn, bg) {
      const st = bg._st, d = st.d, pk = [...st.picks]; if (!pk.length) return;
      const its = items.filter(x => x.drive === d.id);
      menu(btn, [
        { k: 'copy', ic: '⧉', label: 'Copy', run: () => xfer(d, its, pk, 'copy', st.P) },
        { k: 'move', ic: '➜', label: 'Move', run: () => xfer(d, its, pk, 'move', st.P) },
        { k: 'rename', ic: '✎', label: 'Rename', dis: pk.length !== 1, sub: pk.length !== 1 ? 'one only' : '', run: () => renameSheet(d, its, pk[0], st.P) },
        '-',
        { k: 'delete', ic: '🗑', label: 'Delete', danger: true, run: () => delPicked(d, its, pk, st.P) }
      ]);
    }
    // the lines behind picked folders (with their subfolders) and items; folders made here with nothing in them are "empty"
    const linesOfPicks = (its, pk) => { const ids = new Set(), words = [], empty = [];
      pk.filter(k => k[0] === 'f').forEach(k => { const S = k.slice(2), ls = its.filter(it => under(it, S)); if (!ls.length) empty.push(S); ls.forEach(it => ids.add(it.id)); words.push(S.split('/').pop()); });
      pk.filter(k => k[0] === 'i').forEach(k => { const it = its.find(x => x.id === k.slice(2)); if (it && !ids.has(it.id)) { ids.add(it.id); words.push(it.title); } });
      return { ids: [...ids], words, empty }; };
    function delPicked(d, its, pk, P) {
      const { ids, words, empty } = linesOfPicks(its, pk);
      empty.forEach(S => [...virt(d)].forEach(p => { if (p === S || p.startsWith(S + '/')) virt(d).delete(p); }));
      if (!ids.length) { const bg = [...document.querySelectorAll('.sheet-bg')].find(x => x._st && x._st.d.id === d.id); if (bg) { bg._st.picks.clear(); drawTree(bg, d, its, P); } toast('Empty folder removed.'); return; }
      const parent = [...document.querySelectorAll('.sheet-bg')].find(x => x._st && x._st.d.id === d.id);
      deleteLines(d, ids, words, parent, P);
    }
    // Copy / Move (19 Dec 2026): a drive drop-down (this drive first) and the folder, with 📁 to browse folder by folder.
    // Copy to another drive = a backup (034, admin / manager); copy on the same drive = just a copy (068); move on the same drive = 030;
    // move to another drive = 034.
    function xfer(d, its, pk, mode, P) {
      const copy = mode === 'copy', { ids, words, empty } = linesOfPicks(its, pk);
      if (!ids.length) { toast(empty.length ? 'This folder is empty: nothing to ' + mode + '.' : 'Select folders or files first.', true); return; }
      const list = drives.filter(x => x.status === 'in_use' && (x.id === d.id || !copy || opts.staff)).sort((a, b) => a.id === d.id ? -1 : b.id === d.id ? 1 : a.name.localeCompare(b.name, 'en', { numeric: true }));
      const what = pk.length === 1 ? '"' + words[0] + '"' : pk.length + ' items';
      const s = W.sheet('<h3>' + (copy ? 'Copy ' : 'Move ') + esc(what) + '</h3><p class="sub" style="margin:-4px 0 10px">💽 ' + esc([d.name].concat(P ? P.split('/') : []).join(' › ')) + ' · ' + ids.length + ' item' + (ids.length === 1 ? '' : 's') + (sumGb(its.filter(it => ids.includes(it.id))) ? ' · ' + gbText(sumGb(its.filter(it => ids.includes(it.id)))) : '') + '</p>' +
        '<div class="form-grid"><label class="wide">Drive<select class="in" id="xf-drive">' + list.map(x => '<option value="' + x.id + '">' + esc(x.name + (x.id === d.id ? ' (this drive)' : ' · ' + holderText(x).replace('In the office', 'Office'))) + '</option>').join('') + '</select></label>' +
        '<label class="wide">Folder<input class="in" id="xf-path" maxlength="200" placeholder="Top of the drive" value="' + esc(P || '') + '" data-nosuggest></label></div>' +
        '<div id="xf-note" style="margin:2px 0 4px"></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="xf-x">Cancel</button><button type="button" class="pillbtn" id="xf-go">' + (copy ? 'Copy here' : 'Move here') + '</button></div>');
      const g = q2 => s.querySelector(q2), dst = () => drives.find(x => x.id === g('#xf-drive').value) || d;
      const exclude = () => !copy && dst().id === d.id ? pk.filter(k => k[0] === 'f').map(k => k.slice(2)) : [];
      if (window.MutosFolderPicker) window.MutosFolderPicker.attach(g('#xf-path'), () => Object.assign(pickerCtx(dst().id), { exclude: exclude() }));
      const note = () => { const same = dst().id === d.id;
        g('#xf-note').innerHTML = copy ? (same ? '<span class="pill wait">Same drive · not a backup</span>' : '<span class="pill ok">Backup</span>') : ''; };
      g('#xf-drive').addEventListener('change', () => { note(); if (dst().id !== d.id) g('#xf-path').value = ''; else g('#xf-path').value = P || ''; });
      g('#xf-path').addEventListener('mutos-path', e => { const m = window.MUTOS_PATH.matchDrive(e.detail.volume, list); if (m && m.id !== g('#xf-drive').value) { g('#xf-drive').value = m.id; note(); } }, true);
      watchPath(s, 'xf-path', () => dst().name);
      note();
      g('#xf-x').addEventListener('click', () => s.remove());
      g('#xf-go').addEventListener('click', async () => {
        const to = dst(), same = to.id === d.id, D = g('#xf-path').value.split('/').map(x => x.trim()).filter(Boolean).join('/');
        const moves = new Map();
        for (const k of pk.filter(k => k[0] === 'f')) {
          const S = k.slice(2), name = S.split('/').pop(), base = (D ? D + '/' : '') + name;
          if (same && base === S) { toast(copy ? 'Pick another folder: "' + name + '" is already there.' : name + ' is already in this folder.', true); return; }
          if (same && (D === S || D.startsWith(S + '/'))) { toast('A folder cannot go inside itself (' + name + ').', true); return; }
          its.filter(it => under(it, S)).forEach(it => moves.set(it.id, base + pathOf(it).slice(S.length)));
        }
        for (const k of pk.filter(k => k[0] === 'i')) { const it = its.find(x => x.id === k.slice(2)); if (!it || moves.has(it.id)) continue;
          if (same && (D || '') === pathOf(it)) { toast(copy ? 'Pick another folder: "' + it.title + '" is already there.' : it.title + ' is already in this folder.', true); return; }
          if (!D && same) { toast('Pick a folder for ' + it.title + '.', true); return; }
          moves.set(it.id, D || pathOf(it)); }
        if (!moves.size) return;
        const arr = [...moves].map(([id, path]) => ({ id, path })), whereTo = to.name + (D ? ' › ' + D.split('/').join(' › ') : '');
        let r;
        if (same && !copy) r = await rpc('drive_set_paths', { p_drive: d.id, p_moves: arr, p_label: 'Moved ' + words.join(', ') + ' to ' + (D || 'the top of ' + d.name) });
        else if (same) r = await rpc('drive_copy_here', { p_drive: d.id, p_moves: arr });
        else r = await rpc('drive_folders_to_drive', { p_drive: d.id, p_moves: arr, p_to: to.id, p_copy: copy });
        if (!r) return;
        const n = r.done != null ? r.done : r.moved != null ? r.moved : moves.size;
        empty.forEach(S => [...virt(d)].forEach(p => { if (p === S || p.startsWith(S + '/')) virt(d).delete(p); }));
        if (D) virt(to).delete(D);
        toast((copy ? 'Copied' : 'Moved') + ' to ' + whereTo + ' · ' + n + ' item' + (n === 1 ? '' : 's') + (r.skipped ? ' · ' + r.skipped + ' already there' : '') + ((r.cards || []).length ? ' · cards copied ✓: ' + r.cards.join(', ') : ''));
        s.remove(); await reopen(to.id, D);
      });
    }
    function renameSheet(d, its, k, P) {
      const isF = k[0] === 'f', S = k.slice(2), it = isF ? null : its.find(x => x.id === S);
      const old = isF ? S.split('/').pop() : it ? it.title : '';
      const s = W.sheet('<h3>Rename</h3><p class="sub" style="margin:-4px 0 10px">💽 ' + esc([d.name].concat((isF ? S : pathOf(it)).split('/')).join(' › ')) + '</p>' +
        '<div class="form-grid"><label class="wide">Name<input class="in" id="dr-name" maxlength="' + (isF ? 80 : 160) + '" value="' + esc(old) + '" data-nosuggest autocomplete="off"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="dr-x">Cancel</button><button type="button" class="pillbtn" id="dr-go">Rename</button></div>');
      const i = s.querySelector('#dr-name'); setTimeout(() => { i.focus(); i.select(); }, 50);
      s.querySelector('#dr-x').addEventListener('click', () => s.remove());
      const go = async () => {
        const name = i.value.trim().replace(/\s+/g, ' ');
        if (!name) { toast('Type a name.', true); return; }
        if (name === old) { toast('Type a different name.', true); return; }
        if (isF) {
          if (name.includes('/')) { toast('A folder name cannot have "/" in it.', true); return; }
          const parent = S.split('/').slice(0, -1).join('/'), base = (parent ? parent + '/' : '') + name;
          if (its.some(x => under(x, base)) || virt(d).has(base)) { toast('"' + name + '" is already here.', true); return; }
          const moves = its.filter(x => under(x, S)).map(x => ({ id: x.id, path: base + pathOf(x).slice(S.length) }));
          [...virt(d)].forEach(p => { if (p === S || p.startsWith(S + '/')) { virt(d).delete(p); virt(d).add(base + p.slice(S.length)); } });
          if (moves.length && !(await rpc('drive_set_paths', { p_drive: d.id, p_moves: moves, p_label: 'Renamed ' + old + ' to ' + name }))) return;
          toast('Renamed to ' + name + '.'); s.remove(); await reopen(d.id, P);
        } else {
          const { error } = await c.from('drive_items').update({ title: name }).eq('id', it.id);
          if (error) { toast('Could not rename: ' + error.message, true); return; }
          toast('Renamed to ' + name + '.'); s.remove(); await reopen(d.id, P);
        }
      };
      s.querySelector('#dr-go').addEventListener('click', go);
      i.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    }
    // a file (one line of the register): its details; its own ⋯ = Edit · Copy · Move · Rename · No backup needed · Delete
    function openFolder(it, d, parent) {
      if (!it) return;
      drvCss();
      const f = filesOf(it), cp = copiesOf(it), ks = cardsIn(it), edit = canChange(d) && d.status === 'in_use';
      const ST = { empty: ['ok', 'Free'], hold: ['no', 'Hold · not copied'], single: ['wait', 'Single copy'], copied: ['ok', 'Copied ✓'] };
      const segs = pathOf(it).split('/'), crumb = (label, P, last) => '<button type="button" class="x" data-go="' + esc(P) + '"' + (last ? ' style="font-weight:700"' : '') + '>' + esc(label) + '</button>';
      const crumbs = '<div class="dcrumbs fo-crumbs" style="display:flex;flex-wrap:wrap;gap:4px;align-items:center;margin:6px 0 0;font-size:13.5px">💽 ' + crumb(d.name, '', false) +
        segs.map((x, i) => ' › ' + crumb(x, segs.slice(0, i + 1).join('/'), i === segs.length - 1)).join('') + '</div>';
      const kv = (k, v) => v ? '<div class="fo-kv"><span>' + esc(k) + '</span><span>' + v + '</span></div>' : '';
      const badge = cp.length ? '<span class="pill ok">✓ ' + cp.length + ' more cop' + (cp.length > 1 ? 'ies' : 'y') + '</span>' : it.no_backup ? '<span class="pill mute">No backup needed' + (it.no_backup_why ? ' · ' + esc(it.no_backup_why) : '') + '</span>' : it.what === 'raw' ? '<span class="pill wait">No backup</span>' : it.what === 'backup' ? '<span class="pill wait">Only copy</span>' : '';
      const bg = W.sheet('<div class="dh"><div class="dh-row"><h3 class="dh-t">🗂 ' + esc(it.title) + '</h3><button type="button" class="dh-ic" id="fmore" aria-label="More options">⋯</button><button type="button" class="dh-ic dh-x" id="fo-x" aria-label="Close">✕</button></div>' + crumbs + '</div>' +
        kv('Type', esc(whatLabel(it.what))) + kv('Files', f != null ? esc(String(f)) : '') + kv('Size', esc(it.size_label || '')) + kv('Added', esc(when(it.added_at))) + kv('Note', esc(it.note || '')) + kv('Backup', badge) +
        (cp.length ? '<h4>Copies</h4>' + cp.map(x => { const dd = drives.find(y => y.id === x.drive) || {}; return '<div class="rep">💽 <b>' + esc(dd.name || '?') + '</b> · ' + esc(whatLabel(x.what)) + ' · ' + esc(holderText(dd)) + '</div>'; }).join('') : '') +
        (ks.length ? '<h4>Cards</h4>' + ks.map(k => { const s2 = ST[k.data] || ['mute', k.data]; return '<span class="pill ' + s2[0] + '" style="margin:0 6px 6px 0;display:inline-block">' + esc(k.code) + ' · ' + esc(s2[1]) + '</span>'; }).join('') : ''));
      bg.querySelectorAll('.fo-crumbs [data-go]').forEach(b => b.addEventListener('click', () => {
        bg.remove(); if (!parent || !document.body.contains(parent)) { openDrive(d, b.dataset.go); return; }
        drawTree(parent, d, items.filter(x => x.drive === d.id), b.dataset.go); const t = parent.querySelector('#dtree'); if (t) t.scrollIntoView({ block: 'start' });
      }));
      bg.querySelector('#fo-x').addEventListener('click', () => bg.remove());
      const its = items.filter(x => x.drive === d.id), P = pathOf(it), pk = ['i:' + it.id], staffRaw = opts.staff && it.what === 'raw' && !cp.length;
      bg.querySelector('#fmore').addEventListener('click', e => {
        const L = [
          edit ? { k: 'edit', ic: '✎', label: 'Edit', run: () => editItem(it, d, P) } : null,
          '-',
          edit ? { k: 'copy', ic: '⧉', label: 'Copy', run: () => xfer(d, its, pk, 'copy', P) } : null,
          edit ? { k: 'move', ic: '➜', label: 'Move', run: () => xfer(d, its, pk, 'move', P) } : null,
          edit ? { k: 'rename', ic: 'Aa', label: 'Rename', run: () => renameSheet(d, its, pk[0], P) } : null,
          staffRaw && !it.no_backup ? { k: 'nobk', ic: '○', label: 'No backup needed', run: () => noBackup(it, d, P) } : null,
          opts.staff && it.no_backup ? { k: 'needbk', ic: '●', label: 'Needs a backup', run: async () => { if (!(await rpc('drive_need_backup', { p_item: it.id }))) return; toast(it.title + ' needs a backup again.'); await reopen(d.id, P); } } : null,
          '-',
          edit ? { k: 'delete', ic: '🗑', label: 'Delete', danger: true, run: () => deleteLines(d, [it.id], [it.title], parent, P) } : null
        ].filter(Boolean).filter((x, i, a) => !(x === '-' && (i === 0 || a[i - 1] === '-' || i === a.length - 1)));
        menu(e.currentTarget, L.length ? L : [{ k: 'none', label: 'View only', dis: true }]);
      });
    }
    function editItem(it, d, P) {
      const f = filesOf(it);
      const s = W.sheet('<h3>Edit</h3><p class="sub" style="margin:-4px 0 10px">🗂 ' + esc(it.title) + '</p><div class="form-grid">' +
        '<label>Files<input class="in" id="fo-f" type="number" min="0" inputmode="numeric" value="' + (f != null ? f : '') + '"></label><label>Size<input class="in" id="fo-s" maxlength="20" value="' + esc(it.size_label || '') + '" placeholder="120 GB"></label>' +
        '<label class="wide">Note<input class="in" id="fo-n" maxlength="300" value="' + esc(it.note || '') + '"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="fo-cx">Cancel</button><button type="button" class="pillbtn" id="fo-save">Save</button></div>');
      const g = q2 => s.querySelector(q2);
      g('#fo-cx').addEventListener('click', () => s.remove());
      g('#fo-save').addEventListener('click', async () => {
        const fv = g('#fo-f').value.trim(), row = { size_label: g('#fo-s').value.trim() || null, note: g('#fo-n').value.trim() || null, files: fv === '' ? null : Math.max(0, Math.round(Number(fv)) || 0) };
        const fNow = f != null ? f : null;
        if (row.size_label === (it.size_label || null) && row.note === (it.note || null) && row.files === fNow) { toast('Nothing to save: change the files, size or note first.', true); return; }
        const { error } = await c.from('drive_items').update(row).eq('id', it.id);
        if (error) { toast('Could not save: ' + error.message, true); return; }
        toast('Saved.'); s.remove(); await reopen(d.id, P);
      });
    }
    function noBackup(it, d, P) {
      const s = W.sheet('<h3>No backup needed</h3><p class="sub" style="margin:-4px 0 10px">🗂 ' + esc(it.title) + '</p><div class="form-grid"><label class="wide">Why<input class="in" id="fo-nbw" maxlength="200" placeholder="e.g. client took the raw"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="fo-nbx">Cancel</button><button type="button" class="pillbtn light" id="fo-nbf">Cards free</button><button type="button" class="pillbtn" id="fo-nbc">Cards copied</button></div>');
      const go = async free => { const r = await rpc('drive_no_backup', { p_item: it.id, p_why: s.querySelector('#fo-nbw').value || '', p_free: free }); if (!r) return;
        toast('No backup needed for ' + it.title + '.' + (r.cards && r.cards.length ? ' ' + r.cards.join(', ') + (r.cards.length > 1 ? ' are' : ' is') + ' now ' + (free ? 'free' : 'Copied ✓') + '.' : '')); s.remove(); await reopen(d.id, P); };
      s.querySelector('#fo-nbx').addEventListener('click', () => s.remove());
      s.querySelector('#fo-nbc').addEventListener('click', () => go(false)); s.querySelector('#fo-nbf').addEventListener('click', () => go(true));
    }

    function give(d, parent) {
      const bg = W.sheet('<h3>Hand over ' + esc(d.name) + '</h3><div class="form-grid">' +
        '<label class="wide">To<select class="in" id="gto"><option value="">Pick a person</option>' + (d.holder ? '<option value="office">Back to the office</option>' : '') + dir.filter(p => p.id !== d.holder).map(p => '<option value="' + p.id + '">' + esc(p.name) + (p.keeper ? ' · drive keeper' : '') + '</option>').join('') + '</select></label>' +
        '<label class="wide">Note<input class="in" id="gnote" maxlength="300"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="gcx">Cancel</button><button type="button" class="pillbtn" id="ggo">Hand over</button></div>');
      bg.querySelector('#gcx').addEventListener('click', () => bg.remove());
      bg.querySelector('#ggo').addEventListener('click', async () => {
        const v = bg.querySelector('#gto').value; if (!v) { toast('Pick who gets it.', true); return; }
        const r = await rpc('drive_give', { p_drive: d.id, p_to: v === 'office' ? null : v, p_note: bg.querySelector('#gnote').value.trim() || null });
        if (!r) return;
        notify(r.id); bg.remove(); parent.remove(); await refresh();
        toast('Handed over. Waiting for ' + (v === 'office' ? 'a drive keeper' : nameOf(v)) + ' to accept.');
      });
    }
    function fix(d, parent) {
      const bg = W.sheet('<h3>Correct where ' + esc(d.name) + ' is</h3><div class="form-grid"><label class="wide">Now with<select class="in" id="fto"><option value="office">In the office</option>' + dir.map(p => '<option value="' + p.id + '"' + (p.id === d.holder ? ' selected' : '') + '>' + esc(p.name) + '</option>').join('') + '</select></label><label class="wide">Why<input class="in" id="fwhy" maxlength="200"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="fcx">Cancel</button><button type="button" class="pillbtn" id="fgo">Save</button></div>');
      bg.querySelector('#fcx').addEventListener('click', () => bg.remove());
      bg.querySelector('#fgo').addEventListener('click', async () => { const v = bg.querySelector('#fto').value; if (await rpc('drive_set_holder', { p_drive: d.id, p_person: v === 'office' ? null : v, p_why: bg.querySelector('#fwhy').value.trim() || null }, 'Corrected.')) { bg.remove(); parent.remove(); await refresh(); } });
    }
    // "Deleted from drive" for folders (033_drive_delete_folders.sql): first a check of what it does (only copies, cards that go back on
    // hold), then the reason; deleting the ONLY copy needs a tick and is for the admin / a manager only
    const DEL_WHY = ['Client delivered', 'Space needed', 'Duplicate', 'Corrupt / unreadable'];
    async function deleteLines(d, ids, words, parent, P) {
      const chk = await rpc('drive_delete_lines', { p_drive: d.id, p_items: ids, p_why: 'check', p_check: true, p_last_ok: false }); if (!chk) return;
      const last = chk.last || [], cards = chk.cards || [], n = chk.count;
      const cardWord = k => k.after === 'hold' ? '<b>' + esc(k.code) + '</b> goes back <b style="color:var(--no-ink,#b23a26)">ON HOLD</b> (no copy left: do not format)' : '<b>' + esc(k.code) + '</b> becomes single copy (backup needed)';
      const bg = W.sheet('<h3>Delete</h3><p class="sub" style="margin:-4px 0 10px">💽 ' + esc(d.name) + ' · <b>' + esc(words.join(', ')) + '</b> · ' + n + ' item' + (n === 1 ? '' : 's') + '</p>' +
        (last.length ? '<div class="ans wait" id="dl-last" style="margin:0 0 10px;border-color:var(--no-ink,#b23a26)"><b>⚠ The only copy of ' + last.length + ' item' + (last.length > 1 ? 's' : '') + '</b> (no backup or copy on any other drive):<ul style="margin:4px 0 0 18px;padding:0">' +
          last.map(x => '<li>' + esc(x.title) + (x.path ? ' <span class="meta" style="display:inline">(' + esc(x.path) + ')</span>' : '') + (x.no_backup ? ' · no backup needed' : '') + '</li>').join('') + '</ul></div>'
          : '<div class="ans ok" id="dl-safe" style="margin:0 0 10px">✓ All have another copy</div>') +
        (cards.length ? '<div class="ans wait" id="dl-cards" style="margin:0 0 10px">Cards: ' + cards.map(cardWord).join(' · ') + '</div>' : '') +
        '<div class="form-grid"><label class="wide">Why<select class="in" id="dl-why">' + DEL_WHY.map(x => '<option>' + esc(x) + '</option>').join('') + '<option value="">Something else…</option></select></label>' +
        '<label class="wide" id="dl-otherbox" hidden>Write why<input class="in" id="dl-other" maxlength="200" data-nosuggest></label></div>' +
        (last.length ? (opts.staff ? '<label style="display:flex;gap:8px;align-items:center;margin:8px 0"><input type="checkbox" id="dl-ok"> I know this is the only copy and it is gone</label>'
          : '<p class="sub" id="dl-noperm" style="color:var(--no-ink,#b23a26)">Only the admin or a manager can mark the only copy as deleted. Untick those items, or ask them.</p>') : '') +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="dl-cx">Cancel</button><button type="button" class="pillbtn" id="dl-go"' + (last.length && !opts.staff ? ' disabled' : '') + '>Delete</button></div>');
      const g = q => bg.querySelector(q);
      g('#dl-why').addEventListener('change', () => { g('#dl-otherbox').hidden = !!g('#dl-why').value; });
      g('#dl-cx').addEventListener('click', () => bg.remove());
      g('#dl-go').addEventListener('click', async () => {
        const why = g('#dl-why').value || g('#dl-other').value.trim(); if (!why) { toast('Write why it was deleted.', true); return; }
        if (last.length && !(g('#dl-ok') && g('#dl-ok').checked)) { toast('Tick "I know this is the only copy" first.', true); return; }
        const r = await rpc('drive_delete_lines', { p_drive: d.id, p_items: ids, p_why: why, p_check: false, p_last_ok: !!last.length }); if (!r) return;
        bg.remove();
        toast(r.deleted + ' deleted from ' + d.name + '.' + ((r.cards || []).length ? ' Cards: ' + r.cards.map(k => k.code + ' ' + (k.after === 'hold' ? 'on hold' : 'single')).join(', ') + '.' : ''));
        const left = items.filter(it => it.drive === d.id && !it.removed_at && !ids.includes(it.id));
        await reopen(d.id, P && (left.some(it => under(it, P)) || [...virt(d)].some(p => p === P || p.startsWith(P + '/'))) ? P : '');
      });
    }
    function clean(d, its, parent) {
      const bg = W.sheet('<h3>Mark ' + esc(d.name) + ' cleaned</h3><p class="sub" style="margin:-4px 0 8px">Tick what was deleted</p>' +
        (its.length ? '<div class="checks" id="cl-it">' + its.map(it => '<label><input type="checkbox" value="' + it.id + '">' + esc(it.title) + ' · ' + esc(whatLabel(it.what)) + '</label>').join('') + '</div>' : '') +
        '<div class="form-grid" style="margin-top:10px"><label>Cleaned on<input class="in" type="date" id="cl-d" value="' + W.todayIST() + '"></label><label>Free space now<input class="in" id="cl-f" maxlength="20" placeholder="e.g. 1.6 TB"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="clcx">Cancel</button><button type="button" class="pillbtn" id="clgo">Save</button></div>');
      bg.querySelector('#clcx').addEventListener('click', () => bg.remove());
      bg.querySelector('#clgo').addEventListener('click', async () => {
        const ids = [...bg.querySelectorAll('#cl-it input:checked')].map(i => i.value);
        if (ids.length) { const { error } = await c.from('drive_items').update({ removed_at: new Date().toISOString(), removed_why: 'cleaned' }).in('id', ids); if (error) { toast('Could not save: ' + error.message, true); return; } }
        const { error } = await c.from('drives').update({ cleaned_on: bg.querySelector('#cl-d').value || W.todayIST(), free_label: bg.querySelector('#cl-f').value.trim() || null }).eq('id', d.id);
        if (error) { toast('Could not save: ' + error.message, true); return; }
        bg.remove(); parent.remove(); await refresh(); toast('Saved.');
      });
    }
    function editDrive(d) {
      const x = d || { kind: 'HDD', owner_type: 'studio', status: 'in_use' };
      const sel = (id, opts2, v) => '<select class="in" id="' + id + '">' + opts2.map(([k, l]) => '<option value="' + k + '"' + (k === v ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select>';
      const bg = W.sheet('<h3>' + (d ? 'Edit ' + esc(d.name) : 'Add a drive') + '</h3><div class="form-grid">' +
        '<label>Name (as the team says it)<input class="in" id="e-n" maxlength="60" value="' + esc(x.name || '') + '" placeholder="e.g. M 10"></label>' +
        '<label>Whose<select class="in" id="e-o"><option value="studio"' + (x.owner_type === 'studio' ? ' selected' : '') + '>Muto\'s drive</option><option value="client"' + (x.owner_type === 'client' ? ' selected' : '') + '>Client\'s drive</option></select></label>' +
        '<label>Client (if theirs)<input class="in" id="e-c" maxlength="120" value="' + esc(x.client_name || '') + '"></label>' +
        '<label>Type' + sel('e-k', [['HDD', 'Hard disk'], ['SSD', 'SSD'], ['NAS', 'NAS'], ['Card', 'Memory card'], ['Other', 'Other']], x.kind) + '</label>' +
        '<label>Size<input class="in" id="e-s" maxlength="20" value="' + esc(x.size_label || '') + '" placeholder="2 TB"></label>' +
        '<label>Model<input class="in" id="e-m" maxlength="60" value="' + esc(x.model || '') + '" placeholder="Crucial X9"></label>' +
        '<label>Format<input class="in" id="e-f" maxlength="40" value="' + esc(x.format || '') + '" placeholder="exFAT"></label>' +
        '<label>Free space<input class="in" id="e-fr" maxlength="20" value="' + esc(x.free_label || '') + '"></label>' +
        (d ? '<label>Status' + sel('e-st', Object.entries(STATUS), x.status) + '</label>' : '') +
        '<label class="wide">Notes<input class="in" id="e-no" maxlength="500" value="' + esc(x.notes || '') + '"></label></div>' +
        '<div class="pillrow"><button type="button" class="pillbtn light" id="e-cx">Cancel</button><button type="button" class="pillbtn" id="e-go">Save</button></div>' +
        (d && opts.owner ? '<p style="margin-top:10px"><button type="button" class="x" id="e-del" style="color:var(--no-ink)">Delete this drive from the register</button></p>' : ''));
      const g = id => bg.querySelector(id);
      g('#e-cx').addEventListener('click', () => bg.remove());
      g('#e-go').addEventListener('click', async () => {
        const row = { name: g('#e-n').value.trim(), owner_type: g('#e-o').value, client_name: g('#e-c').value.trim() || null, kind: g('#e-k').value, size_label: g('#e-s').value.trim() || null, model: g('#e-m').value.trim() || null, format: g('#e-f').value.trim() || null, free_label: g('#e-fr').value.trim() || null, notes: g('#e-no').value.trim() || null };
        if (!row.name) { toast('Give the drive a name.', true); return; }
        if (drives.some(o => o.name.toLowerCase() === row.name.toLowerCase() && (!d || o.id !== d.id))) { toast('There is already a drive called ' + row.name + '.', true); return; }
        if (d) row.status = g('#e-st').value;
        const { error } = d ? await c.from('drives').update(row).eq('id', d.id) : await c.from('drives').insert(row);
        if (error) { toast('Could not save: ' + error.message, true); return; }
        bg.remove(); await refresh(); toast(d ? 'Saved.' : row.name + ' added (in the office).');
      });
      const del = g('#e-del'); if (del) del.addEventListener('click', async () => {
        if (!confirm('Delete ' + d.name + ' and its list from the register? Use status "Retired" instead if it just stopped being used.')) return;
        const { error } = await c.from('drives').delete().eq('id', d.id); if (error) { toast('Could not delete: ' + error.message, true); return; }
        bg.remove(); await refresh(); toast('Deleted.');
      });
    }

    // open a drive straight at a line's folder, with that line's panel open (Client data, an editor's "Where is the data?"):
    // by ids, or by drive name + title when only those are known
    async function openAt(o) {
      if (!drives.length) await load();
      const d = drives.find(x => x.id === o.drive) || drives.find(x => o.driveName && x.name === o.driveName); if (!d) { toast('That drive is not in the register any more.', true); return false; }
      const it = items.find(x => x.id === o.item && x.drive === d.id) || (o.title ? items.find(x => x.drive === d.id && x.title === o.title) : null);
      openDrive(d, it ? pathOf(it) : '');
      if (it) { const all = document.querySelectorAll('.sheet-bg'), b = all.length && all[all.length - 1].querySelector('.dfolder[data-fo="' + it.id + '"]'); if (b) b.click(); }
      else if (o.item) toast('No longer on ' + d.name + ' · see Recently deleted.', true);
      return true;
    }
    return { refresh, waiting, render, openAt };
  }
  window.MutosDrives = { mount, WHAT, whatLabel };
})();
