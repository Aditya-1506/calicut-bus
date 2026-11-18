// Keeps the app opening on a bad connection, and shows bus arrival notifications when the app is closed.
self.addEventListener('install', function (e) { e.waitUntil(caches.open('cb2').then(function (c) { return c.add('/'); })); self.skipWaiting(); });
self.addEventListener('activate', function (e) { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (e) {
  var u = new URL(e.request.url);
  if (u.pathname != '/') return;
  e.respondWith(fetch(e.request).then(function (r) { var c = r.clone(); caches.open('cb2').then(function (k) { k.put('/', c); }); return r; })
    .catch(function () { return caches.match('/'); }));
});
self.addEventListener('push', function (e) {
  var m = {}; try { m = e.data.json(); } catch (x) { m = { title: 'Calicut Bus', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'Calicut Bus', { body: m.body || '', tag: m.tag, renotify: true, icon: '/icon.svg', badge: '/icon.svg',
    vibrate: [300, 150, 300, 150, 300], requireInteraction: true, data: { url: m.url || '/' } }));
});
self.addEventListener('notificationclick', function (e) {
  e.notification.close(); var url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (cs) {
    for (var i = 0; i < cs.length; i++) if ('focus' in cs[i]) { cs[i].navigate(url); return cs[i].focus(); }
    return self.clients.openWindow(url);
  }));
});
