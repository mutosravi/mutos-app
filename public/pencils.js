// Pencilled dates on the board (29 Nov 2026, Ravi; supabase/049_booking_to_board.sql): functions on quotations that are sent but not
// booked. Read with sales_pencils() (studio logins only; no money in it) when the board opens, every 5 minutes and when the app comes back
// to the front; the board draws them as dashed "✎ Quoted · not booked" cards (window.__mutosPencils + the 'mutos-pencils' event).
(function () {
  if (!window.mutosApp) return;
  let c = null, last = '', busy = false;
  async function load() {
    if (busy) return; busy = true;
    try {
      const me = await window.mutosApp.me();
      if (!me || !['owner', 'manager', 'supervisor'].includes(me.role)) return;
      window.__mutosPencilRole = me.role;
      c = c || await window.mutosApp.client();
      const { data, error } = await c.rpc('sales_pencils');
      if (error) return;   // 049 not run yet: nothing pencilled
      const sig = JSON.stringify(data || []);
      if (sig === last) return; last = sig;
      window.__mutosPencils = Array.isArray(data) ? data : [];
      window.dispatchEvent(new Event('mutos-pencils'));
    } catch (e) { /* offline: try again later */ } finally { busy = false; }
  }
  window.MUTOS_PENCILS = { load };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', load); else load();
  setInterval(load, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
})();
