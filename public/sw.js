'use strict';
/* وصلني — عامل خدمة: هيكل التطبيق فقط، بلا لمس /api أو /socket.io */
const CACHE = 'taxi-iraq-v18';
const SHELL = [
  '/', '/driver.html', '/admin.html', '/merchant.html',
  '/styles.css', '/common.js', '/app.js', '/driver.js', '/admin.js', '/merchant.js',
  '/manifest.webmanifest', '/manifest-admin.webmanifest',
  '/manifest-driver.webmanifest', '/manifest-merchant.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png',
  '/icons/admin-192.png', '/icons/admin-512.png', '/icons/admin-apple-touch-icon.png',
  '/icons/driver-192.png', '/icons/driver-512.png', '/icons/driver-apple-touch-icon.png',
  '/icons/merchant-192.png', '/icons/merchant-512.png', '/icons/merchant-apple-touch-icon.png',
  '/icons/marker-taxi.png', '/icons/marker-bike.png', '/icons/marker-person.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/socket.io/') || url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/') || url.pathname.startsWith('/.well-known/') || url.pathname === '/healthz') return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })
      .then((r) => r || caches.match(['/admin.html', '/driver.html', '/merchant.html'].includes(url.pathname) ? url.pathname : '/'))));
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => {
    const net = fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => hit);
    return hit || net;
  }));
});
