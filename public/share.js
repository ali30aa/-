'use strict';
/* v176: رابط تتبع المشوار المشترك — ملف خارجي لأن CSP يحظر السكربت
   الداخلي في share.html فكانت الصفحة عالقة على «جارٍ تحميل حالة
   المشوار…» بلا خارطة (علي 2026-12-22 «التتبع مو شغال»). */
try {
  var a11y = JSON.parse(localStorage.getItem('wassalni-a11y') || '{}');
  var dark = a11y.theme === 'dark'
    || (a11y.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
} catch (e) { /* بلا تفضيل محفوظ */ }
(() => {
  const token = new URLSearchParams(location.search).get('token') || '';
  let lang = 'ar';
  try { lang = localStorage.getItem('wassalni-lang') === 'en' ? 'en' : 'ar'; } catch (e) {}
  const T = {
    ar: {
      title: 'تتبع مشوار وصلني', sub: 'رابط مشاركة حي — بلا حساب',
      loading: 'جارٍ تحميل حالة المشوار…',
      noToken: 'رابط التتبع ناقص', noTokenSub: 'افتح الرابط كاملاً كما وصلك من صاحب المشوار.',
      expired: 'انتهى رابط التتبع أو أُوقف', expiredSub: 'قد يكون المشوار انتهى أو أوقف صاحبه المشاركة. اطلب منه رابطاً جديداً إن كان المشوار جارياً.',
      failed: 'تعذّر تحميل حالة المشوار', failedSub: 'تحقق من اتصالك — سنحاول مجدداً تلقائياً خلال ثوانٍ.',
      live: 'مباشر', updated: 'آخر تحديث', destination: 'الوجهة', pickup: 'نقطة الانطلاق',
      etaLabel: 'الوصول المتوقع', etaMin: (n) => 'نحو ' + n + (n === 1 ? ' دقيقة' : ' دقائق'),
      noEta: 'يُحسب عند انطلاق السائق',
      privacy: 'يعرض هذا الرابط حالة المشوار وموقع السائق والوجهة فقط، ولا يعرض رقم هاتف أو اسماً كاملاً. يتحدّث تلقائياً.',
      driverHere: 'السائق هنا الآن',
      stages: ['قُبل الطلب', 'في الطريق', 'وصل السائق', 'المشوار جارٍ', 'وصل بالسلامة'],
      status: {
        scheduled: 'المشوار مجدول ولم يبدأ بعد', searching: 'جارٍ البحث عن سائق',
        awaiting_payment: 'المشوار بانتظار إتمام الدفع', accepted: 'قبل سائق المشوار',
        arriving: 'السائق في الطريق إلى نقطة الانطلاق', arrived: 'السائق وصل وينتظر الراكب',
        in_progress: 'المشوار جارٍ الآن', completed: 'اكتمل المشوار ووصل الراكب بالسلامة',
        cancelled: 'أُلغي هذا المشوار', no_driver: 'تعذّر العثور على سائق لهذا المشوار',
      },
      langBtn: 'English', docTitle: 'تتبع مشوار — وصلني',
    },
    en: {
      title: 'Wassalni ride tracking', sub: 'Live share link — no account needed',
      loading: 'Loading ride status…',
      noToken: 'This tracking link is incomplete', noTokenSub: 'Open the full link exactly as the rider sent it.',
      expired: 'This tracking link has ended or was stopped', expiredSub: 'The ride may be over, or the rider stopped sharing. Ask them for a new link if the ride is still going.',
      failed: 'Could not load the ride status', failedSub: 'Check your connection — we will retry automatically in a few seconds.',
      live: 'Live', updated: 'Last updated', destination: 'Destination', pickup: 'Pickup point',
      etaLabel: 'Estimated arrival', etaMin: (n) => 'about ' + n + (n === 1 ? ' minute' : ' minutes'),
      noEta: 'Calculated once the driver sets off',
      privacy: 'This link shows only the ride status, driver location and destination — never a phone number or full name. It refreshes automatically.',
      driverHere: 'The driver is here now',
      stages: ['Accepted', 'On the way', 'Driver arrived', 'Ride under way', 'Arrived safely'],
      status: {
        scheduled: 'The ride is scheduled and has not started yet', searching: 'Finding a driver',
        awaiting_payment: 'The ride is awaiting payment', accepted: 'A driver accepted the ride',
        arriving: 'The driver is heading to the pickup point', arrived: 'The driver has arrived and is waiting',
        in_progress: 'The ride is under way now', completed: 'The ride is complete — arrived safely',
        cancelled: 'This ride was cancelled', no_driver: 'No driver could be found for this ride',
      },
      langBtn: 'العربية', docTitle: 'Ride tracking — Wassalni',
    },
  };
  const STAGE_INDEX = {
    accepted: 0, arriving: 1, arrived: 2, in_progress: 3, completed: 4,
    searching: -1, scheduled: -1, awaiting_payment: -1, cancelled: -1, no_driver: -1,
  };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let map = null; let marker = null; let pickupPin = null; let destPin = null;
  let routeLine = null; let lastData = null; let timer = null; let stopped = false;
  let curPos = null; let heading = 0; let raf = null; let fitted = false;

  function applyLang() {
    const t = T[lang];
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';
    document.title = t.docTitle;
    $('shareTitle').textContent = t.title;
    $('shareSub').textContent = t.sub;
    $('shareLangBtn').textContent = t.langBtn;
    const loading = $('shareLoading');
    if (loading) loading.textContent = t.loading;
    if (lastData) render(lastData);
  }
  $('shareLangBtn').addEventListener('click', () => {
    lang = lang === 'en' ? 'ar' : 'en';
    try { localStorage.setItem('wassalni-lang', lang); } catch (e) {}
    applyLang();
  });
  $('shareBrand').innerHTML =
    '<svg class="brand-art" viewBox="0 0 96 96" aria-hidden="true">'
    + '<rect width="96" height="96" rx="24" fill="#00795f"/>'
    + '<path d="M50 12a26 26 0 0 1 26 26c0 17-26 42-26 42S24 55 24 38a26 26 0 0 1 26-26z" fill="#ffc61a"/>'
    + '<circle cx="50" cy="38" r="17" fill="#00795f"/>'
    + '<text x="50" y="48" text-anchor="middle" font-size="27" font-weight="900" fill="#fff">و</text></svg>';

  /* سيارة برتقالية صغيرة من الأعلى مثل خارطة الزبون (v174/v175) */
  const CAR_SVG = '<svg class="share-car" viewBox="0 0 48 48" aria-hidden="true">'
    + '<ellipse cx="24" cy="43" rx="11" ry="2.8" fill="rgba(13,33,27,.30)"/>'
    + '<rect x="9" y="9" width="6" height="10" rx="2.6" fill="#111827"/>'
    + '<rect x="33" y="9" width="6" height="10" rx="2.6" fill="#111827"/>'
    + '<rect x="9" y="30" width="6" height="10" rx="2.6" fill="#111827"/>'
    + '<rect x="33" y="30" width="6" height="10" rx="2.6" fill="#111827"/>'
    + '<path d="M15 5h18c3 0 5 3 5 7v24c0 4-2 7-5 7H15c-3 0-5-3-5-7V12c0-4 2-7 5-7z" fill="#f97316" stroke="#ea580c" stroke-width="1.4"/>'
    + '<path d="M14 14c3-3 6-4.5 10-4.5S31 11 34 14l-1.6 5H15.6z" fill="#164e63"/>'
    + '<rect x="15" y="20" width="18" height="11" rx="3" fill="#e2e8f0"/>'
    + '<path d="M15.6 33h16.8l1.4 4.6c-3 1.6-6 2.4-9.8 2.4s-6.8-.8-9.8-2.4z" fill="#164e63"/>'
    + '<rect x="13" y="6" width="5" height="3" rx="1.4" fill="#fde68a"/>'
    + '<rect x="30" y="6" width="5" height="3" rx="1.4" fill="#fde68a"/></svg>';

  function bearing(a, b) {
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const lat1 = a.lat * Math.PI / 180; const lat2 = b.lat * Math.PI / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  function applyRotation() {
    const el = marker && marker.getElement && marker.getElement();
    const rot = el && el.querySelector('.share-car-rot');
    if (rot) rot.style.transform = 'rotate(' + heading + 'deg)';
  }
  function initMap() {
    if (typeof L === 'undefined' || map) return;
    map = L.map('shareMap', { zoomControl: false, attributionControl: true })
      .setView([33.3152, 44.3661], 12);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '&copy; OpenStreetMap',
    }).addTo(map);
    setTimeout(() => { try { map.invalidateSize(); } catch (e) {} }, 60);
  }
  const validLoc = (loc) => loc && typeof loc.lat === 'number' && typeof loc.lng === 'number';
  function pinIcon(kind) {
    return L.divIcon({
      className: 'pin-wrap', iconSize: [28, 36], iconAnchor: [14, 34],
      html: '<div class="share-pin ' + kind + '"></div>',
    });
  }
  function showOnMap(data) {
    initMap();
    if (!map) return;
    const driver = validLoc(data.driverLocation) ? data.driverLocation : null;
    const pickup = validLoc(data.pickup) ? data.pickup : null;
    const dest = validLoc(data.destination) ? data.destination : null;
    const inTrip = data.status === 'in_progress' || data.status === 'completed';
    /* مرحلياً مثل خارطة الزبون: قبل بدء الرحلة المبدأ فقط، وبعدها المقصد فقط */
    if (pickup && !inTrip) {
      if (!pickupPin) pickupPin = L.marker([pickup.lat, pickup.lng], { icon: pinIcon('from') }).addTo(map);
      else pickupPin.setLatLng([pickup.lat, pickup.lng]);
    } else if (pickupPin) { map.removeLayer(pickupPin); pickupPin = null; }
    if (dest && inTrip) {
      if (!destPin) destPin = L.marker([dest.lat, dest.lng], { icon: pinIcon('to') }).addTo(map);
      else destPin.setLatLng([dest.lat, dest.lng]);
    } else if (destPin) { map.removeLayer(destPin); destPin = null; }
    const target = inTrip ? dest : pickup;
    if (driver && target) {
      const pts = [[driver.lat, driver.lng], [target.lat, target.lng]];
      if (!routeLine) {
        routeLine = L.polyline(pts, { color: '#5b3df5', weight: 5, opacity: .85,
          lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(map);
      } else routeLine.setLatLngs(pts);
    } else if (routeLine) { map.removeLayer(routeLine); routeLine = null; }
    if (!driver) return;
    if (!marker) {
      curPos = { lat: driver.lat, lng: driver.lng };
      marker = L.marker([driver.lat, driver.lng], {
        icon: L.divIcon({
          className: 'pin-wrap', iconSize: [26, 26], iconAnchor: [13, 13],
          html: '<div class="share-car-wrap" title="' + esc(T[lang].driverHere)
            + '"><span class="share-car-rot">' + CAR_SVG + '</span></div>',
        }),
        interactive: false, keyboard: false, zIndexOffset: 600,
      }).addTo(map);
      marker.on('add', applyRotation);
      requestAnimationFrame(applyRotation);
    } else {
      /* حركة سلسة بين التحديثات، تدور باتجاه السير */
      const from = curPos || { lat: driver.lat, lng: driver.lng };
      const to = { lat: driver.lat, lng: driver.lng };
      const dist = Math.hypot(to.lat - from.lat, to.lng - from.lng);
      if (dist > 0.00002) heading = bearing(from, to);
      if (raf) cancelAnimationFrame(raf);
      const start = performance.now(); const dur = 2600;
      const step = (now) => {
        const k = Math.min(1, (now - start) / dur);
        curPos = { lat: from.lat + (to.lat - from.lat) * k,
          lng: from.lng + (to.lng - from.lng) * k };
        marker.setLatLng([curPos.lat, curPos.lng]);
        applyRotation();
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    }
    if (!fitted) {
      const bounds = [[driver.lat, driver.lng]];
      if (target) bounds.push([target.lat, target.lng]);
      if (bounds.length > 1) map.fitBounds(L.latLngBounds(bounds).pad(0.25));
      else map.setView([driver.lat, driver.lng], 15);
      fitted = true;
    } else if (!map.getBounds().pad(-0.15).contains([driver.lat, driver.lng])) {
      map.panTo([driver.lat, driver.lng]);
    }
  }
  function message(title, sub) {
    $('shareBody').innerHTML = '<div class="empty" style="padding:14px 0 4px">'
      + '<p class="empty-t">' + esc(title) + '</p>'
      + '<p class="empty-s">' + esc(sub) + '</p></div>';
  }
  function render(data) {
    lastData = data;
    const t = T[lang];
    const status = data.status || '';
    const stageKey = data.stage || status;
    const idx = STAGE_INDEX[stageKey] != null ? STAGE_INDEX[stageKey]
      : (STAGE_INDEX[status] != null ? STAGE_INDEX[status] : -1);
    const finished = ['completed', 'cancelled', 'no_driver'].includes(status);
    const eta = typeof data.etaMin === 'number' && !finished
      ? t.etaMin(Math.max(1, Math.round(data.etaMin))) : null;
    const updated = data.updatedAt
      ? new Date(data.updatedAt).toLocaleTimeString(lang === 'en' ? 'en-GB' : 'ar-IQ-u-nu-latn',
          { hour: 'numeric', minute: '2-digit', second: '2-digit' })
      : null;
    $('shareBody').innerHTML =
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">'
      + '<h2 style="font-size:20px;font-weight:900">' + esc(t.status[status] || status || '—') + '</h2>'
      + (finished ? '' : '<span class="share-live-dot"><i></i>' + esc(t.live) + '</span>')
      + '</div>'
      + '<div class="share-eta"><div><div class="muted">' + esc(t.etaLabel) + '</div>'
      + '<div class="eta-big">' + esc(eta || '—') + '</div></div>'
      + '<div class="muted">' + esc(eta ? '' : t.noEta)
      + (data.destinationName
          ? '<br>' + esc(t.destination) + ': <b>' + esc(data.destinationName) + '</b>' : '')
      + (updated ? '<br>' + esc(t.updated) + ': <span class="num">' + esc(updated) + '</span>' : '')
      + '</div></div>'
      + '<div class="share-steps">' + t.stages.map((label, i) =>
          '<div class="share-step ' + (i < idx || status === 'completed' ? 'done' : i === idx ? 'now' : '')
          + '"><i></i>' + esc(label) + '</div>').join('') + '</div>'
      + '<p class="share-note">' + esc(t.privacy) + '</p>';
    showOnMap(data);
    if (finished) stopPolling();
  }
  function stopPolling() {
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
  }
  async function load() {
    if (!token) { message(T[lang].noToken, T[lang].noTokenSub); stopPolling(); return; }
    try {
      /* مهلة صريحة: لا تعليق أبدي على «جارٍ التحميل» */
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const killer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
      const res = await fetch('/api/public/ride-share/' + encodeURIComponent(token),
        { credentials: 'omit', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined });
      if (killer) clearTimeout(killer);
      if (res.status === 404 || res.status === 410) {
        message(T[lang].expired, T[lang].expiredSub);
        stopPolling();
        return;
      }
      if (!res.ok) throw new Error('http ' + res.status);
      render(await res.json());
    } catch (e) {
      if (!lastData) message(T[lang].failed, T[lang].failedSub);
    }
  }
  applyLang();
  initMap();
  load();
  timer = setInterval(() => { if (!stopped && !document.hidden) load(); }, 3000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !stopped) load();
  });
  window.addEventListener('resize', () => { try { map && map.invalidateSize(); } catch (e) {} });
})();
