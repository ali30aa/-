'use strict';
/* تكسي العراق — أدوات مشتركة: خرائط OSM مجانية، بحث أماكن، مسارات، تنسيق أسعار */
window.Taxi = (() => {
  const CITIES = [
    { name: 'بغداد', lat: 33.3152, lng: 44.3661 },
    { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
    { name: 'الموصل', lat: 36.3350, lng: 43.1189 },
    { name: 'أربيل', lat: 36.1911, lng: 44.0094 },
    { name: 'النجف', lat: 32.0259, lng: 44.3463 },
    { name: 'كربلاء', lat: 32.6160, lng: 44.0249 },
    { name: 'كركوك', lat: 35.4681, lng: 44.3922 },
    { name: 'الحلة', lat: 32.4637, lng: 44.4200 },
    { name: 'الناصرية', lat: 31.0460, lng: 46.2578 },
    { name: 'السليمانية', lat: 35.5613, lng: 45.4347 },
    { name: 'العمارة', lat: 31.8442, lng: 47.1446 },
    { name: 'الديوانية', lat: 31.9900, lng: 44.9300 },
  ];
  const CATEGORIES = {
    economy: { name: 'اقتصادي', desc: 'الأوفر للتنقل اليومي', icon: '🚗' },
    super: { name: 'سوبر', desc: 'سيارات أحدث وراحة أكثر', icon: '🚙' },
    plus: { name: 'بلس', desc: 'فاخرة وواسعة', icon: '✨' },
  };
  const fmt = (n) => new Intl.NumberFormat('ar-IQ').format(Math.round(Number(n) || 0)) + ' د.ع';
  const fmtNum = (n) => new Intl.NumberFormat('ar-IQ').format(Math.round(Number(n) || 0));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function toast(msg, ms = 3200) {
    let t = $('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'حدث خطأ، حاول مرة أخرى');
    return data;
  }

  function initMap(id, center = [33.3152, 44.3661], zoom = 12) {
    const map = L.map(id, { zoomControl: false }).setView(center, zoom);
    L.control.zoom({ position: 'bottomleft' }).addTo(map);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(map);
    return map;
  }

  const pinIcon = (emoji, cls = '') => L.divIcon({
    className: 'pin-wrap', html: `<div class="pin ${cls}">${emoji}</div>`,
    iconSize: [38, 38], iconAnchor: [19, 34],
  });

  function haversineKm(a, b) {
    const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  /* مسار OSRM العام مع رجوع آمن لتقدير مستقيم */
  async function route(from, to) {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
      const res = await fetch(url);
      const data = await res.json();
      const r = data.routes && data.routes[0];
      if (!r) throw new Error('no route');
      return {
        distanceKm: r.distance / 1000,
        durationMin: Math.max(1, Math.round(r.duration / 60)),
        coords: r.geometry.coordinates.map(([lng, lat]) => [lat, lng]),
        estimated: false,
      };
    } catch {
      const d = haversineKm(from, to) * 1.35;
      return { distanceKm: d, durationMin: Math.max(2, Math.round(d / 32 * 60)), coords: [[from.lat, from.lng], [to.lat, to.lng]], estimated: true };
    }
  }

  /* بحث أماكن Nominatim داخل العراق — طلب واحد عند الكتابة مع تأخير من الواجهة */
  async function searchPlaces(q) {
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&countrycodes=iq&accept-language=ar&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('search failed');
    const data = await res.json();
    return data.map((p) => ({
      name: p.display_name.split(',').slice(0, 3).join('، '),
      lat: parseFloat(p.lat), lng: parseFloat(p.lon),
    }));
  }

  async function reverseName(lat, lng) {
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=ar&lat=${lat}&lon=${lng}`);
      const d = await res.json();
      if (d.display_name) return d.display_name.split(',').slice(0, 3).join('، ');
    } catch { /* رجوع صامت */ }
    return `نقطة على الخريطة (${lat.toFixed(4)}، ${lng.toFixed(4)})`;
  }

  function stars(r) {
    const full = Math.round(Number(r) || 0);
    return '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full);
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }

  return { CITIES, CATEGORIES, fmt, fmtNum, $, esc, toast, api, initMap, pinIcon, haversineKm, route, searchPlaces, reverseName, stars };
})();
