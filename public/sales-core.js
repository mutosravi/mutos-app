// Sales desk helpers shared by sales.html (the desk) and bill.html (the share link). 041_sales.sql (+ 052) does the same sums on the
// server: a line = qty × rate, less disc % ; then the overall discount (052) before GST; GST only on a GST invoice (or a purchase line with GST), CGST + SGST in the home
// state, IGST outside; the total is rounded to the rupee.
(function () {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
  const inr = (n, dec) => { const v = Number(n) || 0; return (v < 0 ? '−₹' : '₹') + Math.abs(v).toLocaleString('en-IN', { minimumFractionDigits: dec ? 2 : 0, maximumFractionDigits: 2 }); };
  const KIND = { quotation: 'Quotation', invoice: 'Bill', gst_invoice: 'GST invoice', purchase: 'Purchase' };
  const TITLE = { quotation: 'QUOTATION / ESTIMATE', invoice: 'BILL OF SUPPLY', gst_invoice: 'TAX INVOICE', purchase: 'PURCHASE' };
  const TXN = { in: 'Payment in', out: 'Payment out', expense: 'Expense', transfer: 'Transfer' };

  function lineCalc(l, kind) {
    const q = l.qty === '' || l.qty == null ? 1 : Number(l.qty), r = Number(l.rate) || 0, d = Math.min(Math.max(Number(l.disc) || 0, 0), 100);
    const g = kind === 'gst_invoice' || (kind === 'purchase' && Number(l.gst) > 0) ? (l.gst === '' || l.gst == null ? 18 : Number(l.gst)) : 0;
    const amt = q * r, disc = amt * d / 100, taxable = amt - disc;
    return { qty: q, amt, disc, taxable, gst: g, tax: taxable * g / 100, total: taxable + taxable * g / 100 };
  }
  // same as sales_docs_rules() (041 + 052): sameState = the place of supply is the business's own state;
  // xd = the overall discount { v, mode: 'amt' ₹ off | 'pct' % off | 'total' final amount }, taken off before GST, spread over the lines
  function calc(lines, kind, sameState, xd) {
    let sub = 0, dis = 0, txb = 0, tx = 0;
    (lines || []).forEach(l => { const c = lineCalc(l, kind); sub += c.amt; dis += c.disc; txb += c.taxable; tx += c.tax; });
    const gross = txb + tx, v = xd ? Number(xd.v) || 0 : 0, mode = xd && xd.mode || 'amt';
    let x = 0, err = '';
    if (v > 0 && txb > 0) {
      if (mode === 'pct') { if (v > 100) err = 'More than 100 %'; else x = txb * v / 100; }
      else if (mode === 'total') { if (v > Math.round(gross)) err = 'More than the total before the discount (' + inr(Math.round(gross)) + ')'; else x = txb * (1 - v / gross); }
      else { if (v > txb + 0.005) err = 'More than the bill (' + inr(txb, true) + ')'; else x = v; }
      x = Math.min(r2(x), txb);
    }
    const f = txb > 0 ? (txb - x) / txb : 1;
    txb -= x; tx *= f; dis += x;
    const t = { subtotal: r2(sub), discount: r2(dis), extra: r2(x), extraErr: err, before: Math.round(gross), taxable: r2(txb), cgst: 0, sgst: 0, igst: 0 };
    if (tx > 0 && sameState === false) t.igst = r2(tx); else { t.cgst = r2(tx / 2); t.sgst = r2(tx / 2); }
    t.total = Math.round(txb + tx); t.round_off = r2(t.total - (t.taxable + t.cgst + t.sgst + t.igst));
    return t;
  }
  // the overall discount's words on a bill: "Overall discount (10 %)"
  const xdLabel = d => 'Overall discount' + (d.extra_disc_mode === 'pct' ? ' (' + Number(d.extra_disc) + ' %)' : '');

  // deliverables of all lines, merged (053's sales_deliv_titles does the same for the client's After shoot list):
  // the same item on several functions = one row, numbers added up, functions named → [{ text, fns, title }]
  const dKey = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/([a-z]{3,})s\b/g, '$1').trim();
  // onceText = Sales settings `once_deliv` ("Trailer"): such an item on several functions counts once (the biggest count, no functions named)
  const onceKeys = t => String(t == null ? 'Trailer' : t).split(/\s*[,;\n]\s*/).map(dKey).filter(Boolean);
  function mergeDeliverables(lines, onceText) {
    const once = onceKeys(onceText);
    const parts = [];
    (lines || []).forEach((l, li) => {
      const pre = String((String(l.event || '').trim()) || l.name || '').replace(/\s*\((standard|premium)\)\s*$/i, '').trim();
      String(l.deliverables || '').split(/\s*(?:[,;\n·]|\s-\s)\s*(?![^(]*\))/).forEach((raw, m) => {
        const part = String(raw || '').trim().replace(/^\.+|\.+$/g, ''); if (!part) return;
        const mm = part.match(/^(\d{1,6})\s/), num = mm ? Number(mm[1]) : null, rest = mm ? part.replace(/^\d{1,6}\s+/, '').trim() : part;
        parts.push({ pre, part, num, rest, k: dKey(rest), n: (li + 1) * 100 + m + 1 });
      });
    });
    const groups = new Map();
    parts.forEach(p => { if (!groups.has(p.k)) groups.set(p.k, []); groups.get(p.k).push(p); });
    return [...groups.values()].map(g => {
      const n = Math.min(...g.map(p => p.n)), allNum = g.every(p => p.num != null);
      const big = g.slice().sort((a, b) => (b.num == null ? -1 : b.num) - (a.num == null ? -1 : a.num) || a.n - b.n)[0];
      const isOnce = once.some(o => (' ' + g[0].k + ' ').includes(' ' + o + ' '));
      const most = g.reduce((a, p) => p.num != null && (a == null || p.num > a) ? p.num : a, null);
      const text = g.length === 1 ? g[0].part : isOnce ? (most != null ? most + ' ' : '') + big.rest : allNum ? g.reduce((a, p) => a + p.num, 0) + ' ' + big.rest : big.rest;
      let fns = []; g.slice().sort((a, b) => a.n - b.n).forEach(p => { if (p.pre && !fns.includes(p.pre)) fns.push(p.pre); });
      if (isOnce && fns.length > 1) fns = [];   // one for the whole booking
      const title = (!fns.length ? text : fns.length === 1 ? fns[0] + ': ' + text
        : (text + ' (' + fns.join(', ') + ')').length <= 80 ? text + ' (' + fns.join(', ') + ')' : text + ' (' + fns.length + ' functions)').slice(0, 80);
      return { text, fns, title, n };
    }).sort((a, b) => a.n - b.n);
  }
  // ₹ in words, Indian style: "Two Lakh Forty Eight Thousand Rupees Only"
  function words(n) {
    n = Math.round(Number(n) || 0); if (!n) return 'Zero Rupees Only';
    const a = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
    const b = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
    const two = x => x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : '');
    const three = x => (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') + (x % 100 ? two(x % 100) : '');
    const parts = []; const cr = Math.floor(n / 1e7), lk = Math.floor(n / 1e5) % 100, th = Math.floor(n / 1e3) % 100, rest = n % 1000;
    if (cr) parts.push(three(cr) + ' Crore'); if (lk) parts.push(two(lk) + ' Lakh'); if (th) parts.push(two(th) + ' Thousand'); if (rest) parts.push(three(rest));
    return (n < 0 ? 'Minus ' : '') + parts.join(' ') + ' Rupees Only';
  }
  const day = d => { if (!d) return ''; const x = new Date(d + 'T00:00:00'); return isNaN(x) ? String(d) : x.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); };

  // The printed quotation / bill — design "G" finalised by Ravi on 3 Dec 2026 (canvas "Muto's quotation designs"):
  // page 1 = arched champagne page, Muto's Studio logo, kind, client · phone, number / date / valid until / place of supply,
  // ONE ROW PER EVENT (# · event & coverage · date · location · hours · rate · disc · amount; hours instead of quantity),
  // subtotal row, Deliveries (merged), Notes, Payment terms with each instalment's amount, totals and words;
  // page 2 = terms in full, bank details + UPI QR, Instagram, the company's details. No signature.
  const CSS = "@import url('https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@0,500;0,600;1,400&family=Nunito+Sans:wght@400;600;700&display=swap');" +
    '.mdoc{--ro:#A9786F;--mu:#8B7A6E;--ink:#3A302C;--gd:#D9C29A;--ln:#E5D3BF;--ln2:#EFE3D5;--soft:#F7EEE6;max-width:820px;margin:0 auto;color:var(--ink);font:11.5px/1.5 "Nunito Sans",system-ui,sans-serif;display:flex;flex-direction:column;gap:18px}' +
    '.mdoc *{box-sizing:border-box}.mdoc .leaf{background:#F4ECE2;padding:28px;border-radius:8px}' +
    '.mdoc .pg{background:#FFFDF9;border:1px solid var(--gd);border-radius:180px 180px 6px 6px;padding:50px 46px 28px;display:flex;flex-direction:column;gap:20px}.mdoc .p2 .pg{border-radius:6px;padding:40px 46px 28px}' +
    '.mdoc .sf{font-family:"EB Garamond",Georgia,serif}.mdoc .mu{color:var(--mu)}.mdoc .rose{color:var(--ro)}' +
    '.mdoc .hd{display:flex;flex-direction:column;align-items:center;gap:6px;text-align:center}.mdoc .hd img{width:240px;max-width:70%;height:auto;opacity:.9}' +
    '.mdoc .kind{font-family:"EB Garamond",serif;letter-spacing:.3em;color:var(--ro);font-size:13px;margin-top:12px}.mdoc .who{font-family:"EB Garamond",serif;font-size:18px;font-weight:600}' +
    '.mdoc .meta{display:flex;flex-wrap:wrap;justify-content:center;gap:2px 14px;font-size:10.5px;color:var(--mu)}' +
    '.mdoc .stamp{display:inline-block;border:2px solid #b23b3b;color:#b23b3b;border-radius:6px;padding:2px 10px;font-weight:800;letter-spacing:.1em;transform:rotate(-4deg)}' +
    '.mdoc .tr{display:grid;grid-template-columns:18px minmax(0,1fr) 72px 74px 52px 62px 60px 70px;gap:8px;padding:9px 8px;border-bottom:1px solid var(--ln2);align-items:baseline;break-inside:avoid}' +
    '.mdoc .tr.th,.mdoc .tr.tf{background:var(--soft);border:0;font-weight:700}.mdoc .tr.th{font-size:9.5px;letter-spacing:.08em;color:#8B6A60;padding:8px}.mdoc .tr.tf .l{font-size:10px;letter-spacing:.08em;color:#8B6A60}' +
    '.mdoc .tr .n{font-family:"EB Garamond",serif;font-size:16px;font-weight:600;line-height:1.2}.mdoc .tr .x{font-size:10px;color:var(--mu)}.mdoc .tr .r{text-align:right}.mdoc .tr .c{text-align:center}.mdoc .tr .b{font-weight:700}' +
    '.mdoc .tr .dp{color:var(--ro)}.mdoc .tr .dp small{display:block;font-size:9px}.mdoc .tr .mob{display:none}' +
    '.mdoc .two{display:flex;gap:28px;align-items:flex-start}.mdoc .two>*{min-width:0}.mdoc .two>:first-child{flex:1.15;display:flex;flex-direction:column;gap:12px}.mdoc .two>:last-child{flex:1}' +
    '.mdoc .h{font-family:"EB Garamond",serif;font-weight:600;color:var(--ro);font-size:17px;line-height:1.2;margin-bottom:2px}.mdoc .h.s{font-size:15px}' +
    '.mdoc .dlv{margin:0;padding:0;list-style:none;line-height:1.65}.mdoc .dlv span{color:var(--mu)}' +
    '.mdoc .plan{max-width:300px;line-height:1.6}.mdoc .plan div{display:flex;justify-content:space-between;gap:12px}.mdoc .plan b{font-weight:600;white-space:nowrap}' +
    '.mdoc .tot{display:flex;flex-direction:column;gap:3px;font-size:11.5px}.mdoc .tot div{display:flex;justify-content:space-between;gap:10px}.mdoc .tot .dis{color:var(--ro)}' +
    '.mdoc .tot .big{border-top:1px solid var(--gd);border-bottom:1px solid var(--gd);padding:8px 0;margin-top:4px;align-items:baseline}.mdoc .tot .big span{font-family:"EB Garamond",serif;font-size:17px;font-weight:600}' +
    '.mdoc .tot .big b{font-family:"EB Garamond",serif;font-size:26px;font-weight:600}.mdoc .tot .bal b{font-size:20px}' +
    '.mdoc .wl{font-size:9.5px;color:var(--ro);letter-spacing:.08em;margin-top:4px;display:block!important}.mdoc .words{font-size:10.5px;color:#6E5F57;display:block!important}' +
    '.mdoc .note{display:flex;justify-content:space-between;gap:10px;font-size:9.5px;color:var(--mu);border-top:1px solid var(--ln2);padding-top:8px;margin-top:auto}' +
    '.mdoc .p2h{display:flex;justify-content:space-between;align-items:center;gap:12px;border-bottom:1px solid var(--ln);padding-bottom:12px}.mdoc .p2h img{width:150px;height:auto}.mdoc .p2h div{text-align:right;font-size:10.5px;color:#6E5F57}' +
    '.mdoc .terms{columns:2;column-gap:28px;font-size:9.5px;line-height:1.55;color:#4E423C}.mdoc .terms div{break-inside:avoid;margin-bottom:4px}' +
    '.mdoc .pay{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:20px}.mdoc .pay>div{background:var(--soft);border-radius:4px;padding:14px 18px}' +
    '.mdoc .bk{display:grid;grid-template-columns:86px minmax(0,1fr);gap:4px 10px;font-size:11px}.mdoc .bk span:nth-child(odd){color:var(--mu)}' +
    '.mdoc .upi{display:flex;gap:14px;align-items:center}.mdoc .upiqr{width:92px;height:92px;flex:none;background:#fff;padding:4px;border:1px solid var(--gd);border-radius:4px}.mdoc .upiqr img,.mdoc .upiqr svg{width:100%;height:100%;display:block}' +
    '.mdoc .bye{text-align:center;display:flex;flex-direction:column;gap:4px;margin-top:auto}.mdoc .bye .sf{font-style:italic;font-size:16px;color:var(--mu)}' +
    '.mdoc .co{border-top:1px solid var(--ln);padding-top:12px;font-size:10px;line-height:1.7;color:#6E5F57}.mdoc .co b{font-family:"EB Garamond",serif;font-size:15px;font-weight:600;color:var(--ink);display:block}' +
    '@media screen and (max-width:640px){.mdoc:not(.paper) .leaf{padding:8px}.mdoc:not(.paper) .pg{border-radius:90px 90px 6px 6px;padding:32px 14px 18px;gap:16px}.mdoc:not(.paper) .p2 .pg{border-radius:6px;padding:22px 14px 18px}' +
    '.mdoc:not(.paper) .tr{grid-template-columns:18px minmax(0,1fr) auto;row-gap:2px}.mdoc:not(.paper) .tr.th{display:none}.mdoc:not(.paper) .tr .hide{display:none}.mdoc:not(.paper) .tr .mob{display:block;font-size:10.5px;color:#6E5F57;grid-column:2/4}' +
    '.mdoc:not(.paper) .two{flex-direction:column;gap:16px}.mdoc:not(.paper) .two>*{width:100%}.mdoc:not(.paper) .terms{columns:1}.mdoc:not(.paper) .pay{grid-template-columns:1fr}.mdoc:not(.paper) .p2h{flex-direction:column;align-items:flex-start}.mdoc:not(.paper) .p2h div{text-align:left}}' +
    // Paper (5 Dec 2026, Ravi: "quotation pdf looks unprofessional with this footer. Complete every page with the design"):
    // every page is a full A4 leaf (no browser margins, so no URL / date / page-number lines), the frame drawn on each page,
    // and a page that is too long is scaled down to fit (paper(), below) instead of being cut across two pages.
    '.mdoc.paper{max-width:none;width:210mm;margin:0;gap:0;display:block}' +
    '.mdoc.paper .leaf{width:calc(210mm / var(--z,1));height:calc(297mm / var(--z,1));zoom:var(--z,1);padding:9mm;border-radius:0;display:flex;flex-direction:column;overflow:hidden;break-after:page;page-break-after:always}' +
    '.mdoc.paper .leaf:last-child{break-after:auto;page-break-after:auto}.mdoc.paper .leaf.measure{height:auto!important}.mdoc.paper .leaf.grow{height:auto;min-height:calc(297mm / var(--z,1));overflow:visible}' +
    '.mdoc.paper .pg{flex:1 1 auto;min-height:0;padding:44px 36px 22px;gap:16px}.mdoc.paper .p2 .pg{padding:32px 36px 22px}' +
    '@media print{@page{size:A4;margin:0}html,body{margin:0!important;padding:0!important;background:#F4ECE2!important;-webkit-print-color-adjust:exact;print-color-adjust:exact}.noprint{display:none!important}' +
    '.mdoc:not(.paper){max-width:none;gap:0}.mdoc:not(.paper) .leaf{border-radius:0;padding:9mm;min-height:297mm}.mdoc:not(.paper) .pg{padding:36px 30px 20px;gap:16px}' +
    '.mdoc .p2{break-before:page}.mdoc .two,.mdoc .pay,.mdoc .co{break-inside:avoid}}';

  // Lay the document out as A4 pages before printing; a page taller than A4 is scaled (down to 60 %) so its frame stays whole.
  function paper(on, only) {
    (only ? [only] : [...document.querySelectorAll('.mdoc')]).forEach(m => {
      const leaves = [...m.querySelectorAll('.leaf')];
      if (!on) { m.classList.remove('paper'); leaves.forEach(l => { l.style.removeProperty('--z'); l.classList.remove('grow', 'measure'); }); return; }
      m.classList.add('paper');
      const H = 297 * 96 / 25.4;
      leaves.forEach(l => {
        let z = 1; l.classList.remove('grow');
        for (let i = 0; i < 4; i++) {
          l.style.setProperty('--z', String(z)); l.classList.add('measure');
          const h = l.scrollHeight * z; l.classList.remove('measure');
          if (h <= H + 1) break;
          z = Math.floor(z * H / h * 1000) / 1000;
          if (z < 0.6) { z = 0.6; l.style.setProperty('--z', '0.6'); l.classList.add('grow'); break; }
        }
        l.style.setProperty('--z', String(z));
      });
    });
  }
  // Download PDF (5 Dec 2026, Ravi: "add download button for quotation"): the same A4 pages as Print, saved as a real .pdf file.
  // A copy of the document is laid out off screen as paper (paper(), below), each page drawn to an image (html2canvas) and put
  // on its own A4 page (jsPDF); both libraries are in /vendor and load only when someone downloads. On a phone the file goes to
  // the share sheet (Save to Files, WhatsApp…) when the phone can share files, otherwise it downloads.
  const loadJs = src => new Promise((ok, no) => { if (document.querySelector('script[data-src="' + src + '"]')) { const t = setInterval(() => { if (loadJs.done[src]) { clearInterval(t); ok(); } }, 50); return; }
    const x = document.createElement('script'); x.src = src; x.dataset.src = src; x.onload = () => { loadJs.done[src] = 1; ok(); }; x.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(x); });
  loadJs.done = {};
  async function pdfBlob(src) {
    await Promise.all([window.html2canvas ? 0 : loadJs('/vendor/html2canvas-1.4.1.min.js'), window.jspdf ? 0 : loadJs('/vendor/jspdf-2.5.1.umd.min.js')]);
    try { await document.fonts.ready; } catch (e) {}
    const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-12000px;top:0;width:210mm;background:#F4ECE2;z-index:-1';
    const copy = src.cloneNode(true); box.appendChild(copy); document.body.appendChild(box);
    try {
      paper(true, copy);
      const leaves = [...copy.querySelectorAll('.leaf')];
      leaves.forEach(l => { const z = +l.style.getPropertyValue('--z') || 1; l.style.zoom = '1'; l.dataset.z = z; });   // drawn unzoomed (html2canvas does not do zoom), A4-shaped, then fitted onto A4
      const pdf = new window.jspdf.jsPDF({ unit: 'mm', format: 'a4', compress: true });
      for (const [i, l] of leaves.entries()) {
        const cv = await window.html2canvas(l, { scale: Math.min(3, 2 / (+l.dataset.z || 1)), backgroundColor: '#F4ECE2', useCORS: true, logging: false });
        if (i) pdf.addPage('a4');
        pdf.addImage(cv.toDataURL('image/jpeg', 0.9), 'JPEG', 0, 0, 210, 297);
      }
      return pdf.output('blob');
    } finally { box.remove(); }
  }
  // only Chrome / Edge / Firefox print our A4 pages as they are (no margins, no address lines); Safari (Mac and iPhone) adds its own,
  // so there Print makes the PDF instead
  const printsClean = () => !!window.chrome || /firefox/i.test(navigator.userAgent || '');
  async function downloadPdf(src, name) {
    const blob = await pdfBlob(src), file = name.replace(/[\\/:*?"<>|]+/g, '-') + '.pdf';
    const f = new File([blob], file, { type: 'application/pdf' });
    if (matchMedia('(hover: none) and (pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: name }); return 'shared'; }
      catch (e) {
        if (e && e.name === 'AbortError') return 'cancelled';
        // making the PDF took a few seconds, so the phone no longer counts it as a tap: one more tap opens the share sheet
        return await new Promise(done => {
          const ov = document.createElement('div'); ov.className = 'noprint'; ov.id = 'pdf-ready';
          ov.style.cssText = 'position:fixed;inset:0;z-index:3000;background:rgba(30,20,24,.45);display:flex;align-items:flex-end;justify-content:center;padding:16px';
          ov.innerHTML = '<div style="background:#fff;border-radius:18px;padding:18px;width:100%;max-width:420px;font:15px/1.4 system-ui,sans-serif;color:#2a1e22;text-align:center"><b style="display:block;font-size:17px;margin-bottom:4px">PDF ready</b>' + esc(file) +
            '<div style="display:flex;gap:8px;margin-top:14px"><button type="button" data-x style="flex:1;border:1px solid #ddd;background:#fff;border-radius:999px;padding:12px;font:inherit">Close</button><button type="button" data-go style="flex:2;border:0;background:#2a1e22;color:#fff;border-radius:999px;padding:12px;font:inherit;font-weight:600">Save / Share PDF</button></div></div>';
          document.body.appendChild(ov);
          ov.querySelector('[data-x]').onclick = () => { ov.remove(); done('cancelled'); };
          ov.querySelector('[data-go]').onclick = async () => { try { await navigator.share({ files: [f], title: name }); ov.remove(); done('shared'); } catch (e2) { if (e2 && e2.name === 'AbortError') return; ov.remove(); location.href = URL.createObjectURL(blob); done('saved'); } };
        });
      }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return 'saved';
  }
  // any file (statements, 9 Dec 2026): the phone's share sheet when it can share files, else a download
  async function saveBlob(blob, file, type) {
    const f = new File([blob], file, { type: type || blob.type });
    if (matchMedia('(hover: none) and (pointer: coarse)').matches && navigator.canShare && navigator.canShare({ files: [f] })) {
      try { await navigator.share({ files: [f], title: file }); return 'shared'; } catch (e) { if (e && e.name === 'AbortError') return 'cancelled'; }
    }
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = file; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000); return 'saved';
  }
  if (typeof window !== 'undefined' && window.addEventListener) {
    window.addEventListener('beforeprint', () => paper(true));
    window.addEventListener('afterprint', () => paper(false));
  }

  const TITLE2 = { quotation: 'QUOTATION', invoice: 'BILL OF SUPPLY', gst_invoice: 'TAX INVOICE', purchase: 'PURCHASE' };
  const LOGO = '/logo-studio.png';
  const m2 = n => inr(n, Math.round(Number(n) * 100) % 100 !== 0);   // paise only when there are some
  // "30% Booking Amount; 60% Before Event; 10% During Final Delivery" + total → [{ label, pct, amount }] (the last % takes what is left)
  function payPlan(text, total) {
    const parts = String(text || '').split(/[;\n]+/).map(x => x.trim()).filter(Boolean);
    const rows = parts.map(p => { const m = p.match(/(\d+(?:\.\d+)?)\s*%/); return m ? { pct: Number(m[1]), label: p.replace(m[0], '').replace(/^[\s,:–-]+|[\s,:–-]+$/g, '') } : null; });
    if (!rows.length || rows.some(x => !x)) return null;
    const sum = rows.reduce((a, x) => a + x.pct, 0); let used = 0;
    rows.forEach((x, i) => { x.amount = i === rows.length - 1 && Math.abs(sum - 100) < 0.01 ? Math.round(total) - used : Math.round(total * x.pct / 100); used += x.amount; x.label = x.label ? x.label.charAt(0).toUpperCase() + x.label.slice(1) : ''; });
    return rows;
  }
  // the UPI QR on page 2: drawn after the page is on screen (public/vendor/qrcode-generator-1.4.4.js, MIT, loaded once)
  let qrLib = null;
  function fillQr(root) {
    const els = [...(root || document).querySelectorAll('.upiqr[data-upi]')]; if (!els.length) return Promise.resolve();
    qrLib = qrLib || new Promise((ok, no) => { if (window.qrcode) return ok(window.qrcode); const sc = document.createElement('script'); sc.src = '/vendor/qrcode-generator-1.4.4.js'; sc.onload = () => ok(window.qrcode); sc.onerror = no; document.head.appendChild(sc); });
    return qrLib.then(q => els.forEach(el => { try { const qr = q(0, 'M'); qr.addData(el.dataset.upi); qr.make(); el.innerHTML = qr.createSvgTag({ cellSize: 3, margin: 0, scalable: true }); } catch (e) { el.remove(); } })).catch(() => els.forEach(el => el.remove()));
  }
  // the printable bill (d = a sales_docs row or sales_doc_view(); party = { name, phone, gstin, address, state }; co = settings)
  function docHtml(d, party, co, banks) {
    co = co || {}; party = party || {}; const gst = d.kind === 'gst_invoice', pur = d.kind === 'purchase', q = d.kind === 'quotation';
    const lines = d.lines || [];
    const nm = l => String((String(l.event || '').trim()) || l.name || '').replace(/\s*\((standard|premium)\)\s*$/i, '').trim();
    const isFn = l => !!(String(l.event || '').trim() || l.date);
    const nFn = lines.filter(isFn).length, nIt = lines.length - nFn;
    const tierOf = l => { const t = (String(l.name || '').match(/\((standard|premium)\)\s*$/i) || [])[1] || l.tier || ''; return t ? t.charAt(0).toUpperCase() + t.slice(1).toLowerCase() : ''; };
    const hoursOf = l => { const c = lineCalc(l, d.kind); if (!isFn(l)) return c.qty + (l.unit ? ' ' + l.unit : ''); const h = Number(l.hours) || 0; const days = c.qty !== 1 ? ' × ' + c.qty : '';
      if (h) return h + ' hrs' + days; if (l.type === 'full' || /wedding/i.test(nm(l) + ' ' + (l.name || ''))) return 'Full day' + days; return days ? c.qty + ' ' + (l.unit || '') : '–'; };
    const sub = l => { const parts = []; const t = tierOf(l); if (isFn(l) && t) parts.push(t); else if (isFn(l) && l.name && nm({ name: l.name }) !== nm(l)) parts.push(String(l.name).trim());
      if (l.desc) parts.push(String(l.desc).replace(/\s*\n\s*/g, ', ')); if (Number(l.club) && Number(l.disc) === Number(l.club)) parts.push('Clubbed with Wedding · ' + Number(l.club) + '% off'); if (gst) parts.push('GST ' + lineCalc(l, d.kind).gst + '%'); return esc(parts.join(' · ')); };
    let ld = 0;
    const rows = lines.map((l, i) => {
      const c = lineCalc(l, d.kind); ld += c.disc;
      const dsc = c.disc ? '<span class="r dp hide">' + m2(c.disc) + '<small>(' + Number(l.disc) + '%)</small></span>' : '<span class="r mu hide">–</span>';
      const mob = [l.date ? day(l.date) : '', l.place, hoursOf(l), m2(c.amt) + (c.disc ? ' − ' + Number(l.disc) + '%' : '')].filter(x => x && x !== '–').map(esc).join(' · ');
      return '<div class="tr"><span class="mu">' + (i + 1) + '</span><div><div class="n">' + esc(nm(l)) + '</div><div class="x">' + sub(l) + '</div></div>' +
        '<span class="hide">' + esc(l.date ? day(l.date) : '') + '</span><span class="hide">' + esc(l.place || '') + '</span><span class="c hide">' + esc(hoursOf(l)) + '</span>' +
        '<span class="r hide">' + m2(Number(l.rate) || 0) + '</span>' + dsc + '<span class="r b">' + m2(c.taxable) + '</span><div class="mob">' + mob + '</div></div>';
    }).join('');
    ld = r2(ld);
    const xa = Number(d.extra_disc_amt) || 0, afterLines = r2(Number(d.subtotal) - ld), bal = r2(d.total - (d.paid || 0));
    const countWord = [nFn ? nFn + (nFn === 1 ? ' EVENT' : ' EVENTS') : '', nIt ? nIt + (nIt === 1 ? ' ITEM' : ' ITEMS') : ''].filter(Boolean).join(' + ');
    const table = '<div><div class="tr th"><span>#</span><span>' + (nFn ? 'EVENT &amp; COVERAGE' : 'ITEM') + '</span><span>DATE</span><span>LOCATION</span><span class="c">HOURS</span><span class="r">RATE</span><span class="r">DISC.</span><span class="r">AMOUNT</span></div>' + rows +
      '<div class="tr tf"><span></span><span class="l">SUBTOTAL' + (countWord ? ' · ' + countWord : '') + '</span><span class="hide"></span><span class="hide"></span><span class="hide"></span><span class="hide"></span><span class="r rose hide">' + (ld ? m2(ld) : '') + '</span><span class="r">' + m2(afterLines) + '</span></div></div>';
    const dl = mergeDeliverables(lines, co.once_deliv), nNames = new Set(lines.filter(isFn).map(nm)).size;
    const fnsOf = x => x.fns.length > 3 && x.fns.length === nNames ? 'all ' + nNames + ' events' : x.fns.join(', ');
    const terms = pur ? (d.terms || '') : (d.terms || co.terms || ''), payTxt = pur ? (d.pay_terms || '') : (d.pay_terms || co.pay_terms || '');
    const plan = !pur && payTxt ? payPlan(payTxt, d.total) : null;
    const trow = (k, v, cls) => '<div' + (cls ? ' class="' + cls + '"' : '') + '><span>' + k + '</span>' + (cls && /big/.test(cls) ? '<b>' + v + '</b>' : '<span>' + v + '</span>') + '</div>';
    const left = (dl.length ? '<div><div class="h">Deliveries</div><ul class="dlv">' + dl.map(x => '<li>' + esc(x.text) + (x.fns.length ? ' <span>· ' + esc(fnsOf(x)) + '</span>' : '') + '</li>').join('') + '</ul></div>' : '') +
      (d.notes ? '<div><div class="h s">Notes</div><div style="white-space:pre-line">' + esc(d.notes) + '</div></div>' : '') +
      (payTxt ? '<div><div class="h s">Payment terms</div>' + (plan ? '<div class="plan">' + plan.map(x => '<div><span>' + x.pct + '% ' + esc(x.label) + '</span><b>' + inr(x.amount) + '</b></div>').join('') + '</div>' : '<div>' + esc(payTxt) + '</div>') + '</div>' : '');
    const totals = '<div class="tot">' + trow('Subtotal', m2(afterLines)) +
      (xa ? '<div class="dis"><span>' + xdLabel(d) + '</span><span>− ' + m2(xa) + '</span></div>' : '') +
      (gst ? trow('Taxable value', m2(d.taxable)) + (Number(d.igst) ? trow('IGST', m2(d.igst)) : trow('CGST', m2(d.cgst)) + trow('SGST', m2(d.sgst))) : '') +
      (Number(d.round_off) ? trow('Round off', m2(d.round_off)) : '') + trow('Total Amount', m2(d.total), 'big') +
      '<span class="wl">TOTAL AMOUNT (IN WORDS)</span><span class="words">' + words(d.total) + '</span>' +
      (!q && Number(d.paid) ? trow('Received', m2(d.paid)) + trow('Balance', m2(bal), 'big bal') : '') + '</div>';
    const page1 = '<div class="leaf p1"><div class="pg">' +
      '<div class="hd"><img src="' + LOGO + '" alt="Muto\'s Studio"><div class="kind">' + TITLE2[d.kind] + '</div>' +
        '<div class="who">' + esc(party.name || '') + (party.phone ? ' · ' + esc(party.phone) : '') + '</div>' +
        ((party.address || party.gstin) ? '<div class="meta">' + [party.address, party.gstin ? 'GSTIN ' + party.gstin : ''].filter(Boolean).map(esc).join(' · ') + '</div>' : '') +
        '<div class="meta"><span>No. ' + esc(d.number) + '</span><span>' + day(d.doc_date) + '</span>' + (d.due_date ? '<span>' + (q ? 'Valid until ' : 'Due ') + day(d.due_date) + '</span>' : '') +
        (!pur && (d.supply_state || co.state) ? '<span>Place of supply ' + esc(d.supply_state || co.state) + '</span>' : '') + (d.title ? '<span>' + esc(d.title) + '</span>' : '') + '</div>' +
        (d.status === 'cancelled' ? '<div><span class="stamp">CANCELLED</span></div>' : '') + '</div>' +
      table + '<div class="two"><div>' + left + '</div>' + totals + '</div>' +
      '<div class="note"><span>' + (pur ? '' : 'Terms, bank details &amp; our details overleaf') + (co.instagram ? ' · ' + esc(String(co.instagram).replace(/^https?:\/\/(www\.)?/, '')) : '') + '</span></div>' +
      '</div></div>';
    const tl = String(terms).split(/\n+/).map(x => x.trim()).filter(Boolean);
    const bk = (banks || []).filter(Boolean), upi = (bk.find(b => b.upi) || {}).upi || co.upi || '';
    const ig = co.instagram ? String(co.instagram).replace(/^https?:\/\/(www\.)?/, '') : '';
    const page2 = '<div class="leaf p2"><div class="pg">' +
      '<div class="p2h"><img src="' + LOGO + '" alt="Muto\'s Studio"><div>' + (TITLE2[d.kind].charAt(0) + TITLE2[d.kind].slice(1).toLowerCase()) + ' <b>' + esc(d.number) + '</b> · ' + esc(party.name || '') + (party.phone ? ' · ' + esc(party.phone) : '') + '</div></div>' +
      (tl.length ? '<div><div class="h" style="font-size:20px;margin-bottom:8px">Terms &amp; Conditions</div><div class="terms">' + tl.map(t => '<div>' + esc(t.replace(/^(\d+)\s*[-.)]\s*/, '$1. ')) + '</div>').join('') + '</div></div>' : '') +
      (!pur && (bk.length || upi) ? '<div class="pay">' + (bk.length ? '<div><div class="h">Bank Details</div>' + bk.map(b => '<div class="bk">' + (b.bank ? '<span>Bank</span><span>' + esc(b.bank) + '</span>' : '') + (b.acc_no ? '<span>Account No.</span><span>' + esc(b.acc_no) + '</span>' : '') +
          (b.ifsc ? '<span>IFSC</span><span>' + esc(b.ifsc) + '</span>' : '') + '</div>').join('<div style="height:8px"></div>') + '</div>' : '<span></span>') +
        (upi ? '<div class="upi"><div class="upiqr" data-upi="' + esc('upi://pay?pa=' + upi + '&pn=' + (co.name || 'Mutos') + '&cu=INR') + '"></div><div><div class="h">Scan to pay</div><div>UPI ID <b>' + esc(upi) + '</b></div><div class="mu" style="font-size:10px">PhonePe · Google Pay · Paytm · any UPI app</div></div></div>' : '<span></span>') + '</div>' : '') +
      (pur ? '' : '<div class="bye"><div class="sf">Thank you for trusting us with your story.</div>' + (ig ? '<div style="font-size:10.5px;color:#6E5F57">Follow our work on Instagram <b class="rose">' + esc(ig) + '</b></div>' : '') + '</div>') +
      '<div class="co"><b>' + esc(co.name || "Muto's Films") + '</b>' + (co.address ? '<div>' + esc(co.address) + '</div>' : '') +
        '<div>' + [co.phone, co.email, co.website, ig].filter(Boolean).map(esc).join(' · ') + '</div>' +
        '<div>' + [co.pan ? 'PAN ' + co.pan : '', co.gstin && d.kind !== 'invoice' ? 'GSTIN ' + co.gstin : '', co.udyam ? (/udyam/i.test(co.udyam) ? co.udyam : 'UDYAM ' + co.udyam) : ''].filter(Boolean).map(esc).join(' · ') + '</div></div>' +
      '</div></div>';
    return '<div class="mdoc">' + page1 + page2 + '</div>';
  }
  window.MutosSales = { esc, r2, inr, KIND, TITLE, TXN, lineCalc, calc, xdLabel, mergeDeliverables, payPlan, fillQr, words, day, CSS, docHtml, paper, pdfBlob, downloadPdf, printsClean, saveBlob, loadJs };
})();
