'use strict';
/* وصلني — عامل خدمة: هيكل التطبيق فقط، بلا لمس /api أو /socket.io */
const CACHE = 'taxi-iraq-v50';
const SHELL = [
  '/', '/driver.html', '/admin.html', '/merchant.html',
  '/privacy.html', '/terms.html', '/cancellation.html', '/share.html',
  '/font.css', '/styles.css', '/expansions.css', '/common.js', '/i18n.js', '/service-art.js', '/app.js', '/expansions.js', '/driver.js', '/driver-expansions.js', '/admin.js', '/admin-expansions.js', '/merchant.js', '/merchant-expansions.js', '/legal.js',
  '/manifest.webmanifest', '/manifest-admin.webmanifest',
  '/manifest-driver.webmanifest', '/manifest-merchant.webmanifest',
  '/icons/icon-192.png', '/icons/icon-512.png', '/icons/apple-touch-icon.png',
  '/icons/admin-192.png', '/icons/admin-512.png', '/icons/admin-apple-touch-icon.png',
  '/icons/driver-192.png', '/icons/driver-512.png', '/icons/driver-apple-touch-icon.png',
  '/icons/merchant-192.png', '/icons/merchant-512.png', '/icons/merchant-apple-touch-icon.png',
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
    const knownPages = ['/admin.html', '/driver.html', '/merchant.html',
      '/privacy.html', '/terms.html', '/cancellation.html', '/share.html'];
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })
      .then((r) => r || caches.match(knownPages.includes(url.pathname) ? url.pathname : '/'))));
    return;
  }
  /* شبكة أولاً لملفات الهيكل (JS/CSS): الكاش أولاً كان يقدّم نسخة قديمة
     بعد كل نشر (دبوس/إصلاح لا يظهر عند المستخدم) — الكاش احتياط دون اتصال فقط. */
  e.respondWith(fetch(e.request).then((res) => {
    if (res && res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
    }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

/* إشعارات دفع: نغمة واهتزاز النظام حتى والتطبيق مغلق، والضغط يفتح الشاشة الصحيحة */
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'وصلني';
  const url = data.url || '/';
  const icon = url.includes('driver') ? '/icons/driver-192.png'
    : url.includes('merchant') ? '/icons/merchant-192.png' : '/icons/icon-192.png';
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    icon,
    badge: icon,
    tag: data.tag || 'wassalni',
    renotify: true,
    requireInteraction: /offer|call|merchant-order/.test(data.tag || ''),
    vibrate: [350, 120, 350, 120, 500],
    data: { url },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const win of wins) {
      const path = new URL(win.url).pathname;
      const targetPath = new URL(url, self.location.origin).pathname;
      if (path === targetPath && 'focus' in win) return win.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow(url);
    return undefined;
  })());
});
