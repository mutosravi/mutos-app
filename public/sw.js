// Shows the studio's reminders on the phone. No offline caching, so the app is never stale.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || "Muto's", {
    body: d.body || '', icon: '/icon-512.png', badge: '/icon-180.png', tag: d.tag || undefined, renotify: !!d.tag, data: { url: d.url || '/crew' }
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/crew';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(ws => {
    for (const w of ws) { if ('focus' in w) { if ('navigate' in w) w.navigate(url); return w.focus(); } }
    return self.clients.openWindow(url);
  }));
});
// "Download as one zip" in browsers without a save window (public/download.js, 11 Dec 2026): the page streams the zip here through a
// MessageChannel and a hidden frame opens /__mutos_dl/<id>/<name>, which the browser saves as an ordinary download. Nothing is cached.
const dls = new Map();
self.addEventListener('message', e => {
  const d = e.data;
  if (!d || !d.mutosDl || !e.ports[0]) return;
  const port = e.ports[0];
  const stream = new ReadableStream({
    pull(ctl) {
      return new Promise(res => {
        port.onmessage = m => {
          const v = m.data || {};
          if (v.chunk) ctl.enqueue(new Uint8Array(v.chunk));
          else if (v.done) { ctl.close(); port.postMessage('end'); }
          else if (v.error) { ctl.error(new Error(v.error)); port.postMessage({ failed: v.error }); }
          res();
        };
        port.postMessage('pull');
      });
    },
    cancel() { port.postMessage('cancel'); port.postMessage({ failed: 'The download was cancelled in the browser.' }); }
  }, { highWaterMark: 1 });
  dls.set(d.mutosDl, { stream, name: d.name, length: d.length });
  setTimeout(() => dls.delete(d.mutosDl), 120000);   // the frame asks for it within seconds
  port.postMessage('ready');
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== self.location.origin || !u.pathname.startsWith('/__mutos_dl/')) return;   // everything else: the network, as before
  const id = u.pathname.split('/')[2], d = dls.get(id);
  if (!d) { e.respondWith(new Response('This download has expired. Start it again from the app.', { status: 404 })); return; }
  dls.delete(id);
  const name = String(d.name || 'download.zip');
  const h = new Headers({ 'Content-Type': 'application/zip', 'Content-Disposition': "attachment; filename=\"" + name.replace(/[^\x20-\x7e]|["\\]/g, '_') + "\"; filename*=UTF-8''" + encodeURIComponent(name) });
  if (d.length) h.set('Content-Length', d.length);
  e.respondWith(new Response(d.stream, { headers: h }));
});
