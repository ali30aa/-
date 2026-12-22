'use strict';
/* وصلني — عامل خدمة v58: هيكل التطبيق من الكاش فوراً مع تحديث خلفي، بلا لمس /api */
const CACHE = 'taxi-iraq-v159';
const SHELL = [
  '/', '/driver.html', '/admin.html', '/merchant.html',
  '/privacy.html', '/terms.html', '/cancellation.html', '/share.html',
  '/font.css', '/styles.css', '/expansions.css', '/common.js', '/i18n.js', '/service-art.js', '/ic-car-art.js', '/driver-vehicle-art.js', '/app.js', '/expansions.js', '/driver.js', '/nav-voice.js', '/nav-maplibre.js', '/nav-style.json?v=159', '/nav-voice/accepted-customer.mp3?v=148', '/nav-voice/accepted-store.mp3?v=148', '/nav-voice/arrived-customer.mp3?v=148', '/nav-voice/arrived-destination.mp3?v=148', '/nav-voice/arrived-pickup.mp3?v=148', '/nav-voice/arrived-second.mp3?v=148', '/nav-voice/arrived-store.mp3?v=148', '/nav-voice/d100.mp3?v=148', '/nav-voice/d1000.mp3?v=148', '/nav-voice/d200.mp3?v=148', '/nav-voice/d2000.mp3?v=148', '/nav-voice/d300.mp3?v=148', '/nav-voice/d400.mp3?v=148', '/nav-voice/d50.mp3?v=148', '/nav-voice/d500.mp3?v=148', '/nav-voice/d700.mp3?v=148', '/nav-voice/end-left.mp3?v=148', '/nav-voice/end-right.mp3?v=148', '/nav-voice/exit1.mp3?v=148', '/nav-voice/exit2.mp3?v=148', '/nav-voice/exit3.mp3?v=148', '/nav-voice/exit4.mp3?v=148', '/nav-voice/exit5.mp3?v=148', '/nav-voice/fork-left.mp3?v=148', '/nav-voice/fork-right.mp3?v=148', '/nav-voice/left.mp3?v=148', '/nav-voice/merge.mp3?v=148', '/nav-voice/near-customer.mp3?v=148', '/nav-voice/near-destination.mp3?v=148', '/nav-voice/near-pickup.mp3?v=148', '/nav-voice/near-second.mp3?v=148', '/nav-voice/near-store.mp3?v=148', '/nav-voice/now.mp3?v=148', '/nav-voice/picked-up.mp3?v=148', '/nav-voice/reroute.mp3?v=148', '/nav-voice/right.mp3?v=148', '/nav-voice/roundabout.mp3?v=148', '/nav-voice/second-stop.mp3?v=148', '/nav-voice/sharp-left.mp3?v=148', '/nav-voice/sharp-right.mp3?v=148', '/nav-voice/slight-left.mp3?v=148', '/nav-voice/slight-right.mp3?v=148', '/nav-voice/straight.mp3?v=148', '/nav-voice/then-straight.mp3?v=148', '/nav-voice/trip-end.mp3?v=148', '/nav-voice/trip-start.mp3?v=148', '/nav-voice/uturn.mp3?v=148', '/nav-voice/speed-bump.mp3?v=148', '/nav-voice/voice-on.mp3?v=148', '/driver-expansions.js', '/admin.js', '/admin-expansions.js', '/merchant.js', '/merchant-expansions.js', '/legal.js',
  '/manifest.webmanifest', '/manifest-admin.webmanifest',
  '/manifest-driver.webmanifest', '/manifest-merchant.webmanifest',
  '/icons/icon-192.png?v=135', '/icons/icon-512.png?v=135', '/icons/apple-touch-icon.png?v=135',
  '/icons/admin-192.png?v=134', '/icons/admin-512.png?v=134', '/icons/admin-apple-touch-icon.png?v=134',
  '/icons/driver-192.png?v=135', '/icons/driver-512.png?v=135', '/icons/driver-apple-touch-icon.png?v=135',
  '/icons/merchant-192.png?v=133', '/icons/merchant-512.png?v=133', '/icons/merchant-apple-touch-icon.png?v=133',
  '/socket.io/socket.io.js',
  '/vendor/leaflet.css',
  '/vendor/leaflet.js',
  '/vendor/maplibre-gl.css',
  '/vendor/maplibre-gl.js',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))).then(() => self.skipWaiting()));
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
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin) return;
  if (url.origin === location.origin
    && ((url.pathname.startsWith('/socket.io/') && url.pathname !== '/socket.io/socket.io.js')
      || url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')
      || url.pathname.startsWith('/updates/')
      || url.pathname.startsWith('/.well-known/') || url.pathname === '/healthz')) return;
  /* v157: التنقل من الشبكة أولاً (مهلة قصيرة ثم الكاش) — الكاش أولاً
     للصفحة كان يحتفظ بترويسات CSP القديمة فيحظر بلاطات MapLibre حتى
     بعد إصلاح الخادم، فيرى السائق الخريطة القديمة. الأصول بمطابقة
     دقيقة بلا ignoreSearch حتى تصل النسخ المرقّمة ?v= فوراً، مع
     تحديث خلفي (كاش أولاً مع تحديث خلفي للأصول). بلا حذف تطبيق وبلا فقدان جلسة. */
  const revalidate = fetch(e.request).then((res) => {
    if (res && (res.ok || res.type === 'opaque')) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy)).catch(() => {});
    }
    return res;
  });
  e.waitUntil(revalidate.catch(() => {}));
  if (e.request.mode === 'navigate') {
    const knownPages = ['/admin.html', '/driver.html', '/merchant.html',
      '/privacy.html', '/terms.html', '/cancellation.html', '/share.html'];
    const fallback = () => caches.match(knownPages.includes(url.pathname) ? url.pathname : '/');
    e.respondWith(Promise.race([
      revalidate,
      new Promise((resolve) => setTimeout(() => resolve(null), 3500)),
    ]).then((res) => res || fallback()).catch(() => fallback()));
    return;
  }
  e.respondWith(caches.match(e.request).then((cached) => cached || revalidate));
});

/* إشعارات دفع: نغمة واهتزاز النظام حتى والتطبيق مغلق، والضغط يفتح الشاشة الصحيحة */
self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = {}; }
  const title = data.title || 'وصلني';
  const url = data.url || '/';
  const icon = data.icon || (url.includes('driver') ? '/icons/driver-512.png'
    : url.includes('merchant') ? '/icons/merchant-512.png'
    : url.includes('admin') ? '/icons/admin-512.png' : '/icons/icon-512.png');
  e.waitUntil(self.registration.showNotification(title, {
    body: data.body && data.body !== title ? data.body : '',
    icon,
    image: icon,
    badge: '/icons/badge-96.png',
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
