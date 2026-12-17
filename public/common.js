'use strict';
/* تكسي العراق — أدوات مشتركة: أيقونات SVG، جلسات، خرائط OSM، بحث أماكن، مسارات، تنسيق */
window.Taxi = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => new Intl.NumberFormat('ar-IQ-u-nu-latn').format(Math.round(Number(n) || 0)) + ' د.ع';
  const fmtNum = (n) => new Intl.NumberFormat('ar-IQ-u-nu-latn').format(Math.round(Number(n) || 0));
  const fmtKm = (n) => (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('ar-IQ-u-nu-latn') + ' كم';
  const fmtDate = (t) => t ? new Date(t).toLocaleDateString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const fmtTime = (t) => t ? new Date(t).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' }) : '—';
  const fmtDateTime = (t) => t ? fmtDate(t) + ' • ' + fmtTime(t) : '—';

  /* ---------- أيقونات SVG مرسومة (خطوط نظيفة، بلا إيموجي) ---------- */
  const P = {
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    back: '<path d="M9 5l7 7-7 7"/>',
    chevD: '<path d="M5 9l7 7 7-7"/>',
    pin: '<path d="M12 21s-7-5.6-7-11a7 7 0 0 1 14 0c0 5.4-7 11-7 11z"/><circle cx="12" cy="10" r="2.8"/>',
    flag: '<path d="M5 21V4"/><path d="M5 4h12l-2.5 4L17 12H5"/>',
    nav: '<path d="M21 3L10.5 13.5"/><path d="M21 3l-6.8 18-3.7-7.5L3 9.8 21 3z"/>',
    target: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    home: '<path d="M3.5 11L12 3.5 20.5 11"/><path d="M5.5 9.5V21h13V9.5"/><path d="M9.5 21v-6h5v6"/>',
    briefcase: '<rect x="3" y="7.5" width="18" height="12.5" rx="2.5"/><path d="M9 7.5V6a3 3 0 0 1 6 0v1.5M3 13h18"/>',
    heart: '<path d="M12 20.5S4 15.5 4 9.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8c0 5.7-8 10.7-8 10.7z"/>',
    wallet: '<path d="M3.5 7A2.5 2.5 0 0 1 6 4.5h12.5v3H6a2.5 2.5 0 0 0 0 5h14.5v7H6A2.5 2.5 0 0 1 3.5 17V7z"/><circle cx="16.8" cy="15.5" r="1.3" fill="currentColor" stroke="none"/>',
    cash: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><circle cx="12" cy="12" r="3"/><path d="M6 9.5h.01M18 14.5h.01"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 1 2.5 6"/><path d="M3.5 12H7M3.5 12l.2-3.5M12 8v4.5l3 1.8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/>',
    users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.8 20c1-3.2 3.3-4.8 6.2-4.8s5.2 1.6 6.2 4.8"/><path d="M15.5 5.4a3.5 3.5 0 0 1 0 6.2M18.6 15.5c1.3.7 2.2 2 2.7 4"/>',
    headset: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="2.8" y="13" width="4" height="6.5" rx="2"/><rect x="17.2" y="13" width="4" height="6.5" rx="2"/><path d="M19.5 19.5c0 1.4-1.6 2-4 2"/>',
    logout: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13A1.5 1.5 0 0 1 18.5 20H14"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
    phone: '<path d="M5 3.5h4l1.5 5-2.3 1.7a12.5 12.5 0 0 0 5.6 5.6l1.7-2.3 5 1.5v4A2 2 0 0 1 18.4 21C10 20.4 3.6 14 3 5.6A2 2 0 0 1 5 3.5z"/>',
    chat: '<path d="M21 12a8 8 0 0 1-8 8H4l2.3-2.9A8 8 0 1 1 21 12z"/><path d="M8.5 11h.01M12 11h.01M15.5 11h.01"/>',
    share: '<circle cx="6" cy="12" r="2.6"/><circle cx="17.5" cy="5.5" r="2.6"/><circle cx="17.5" cy="18.5" r="2.6"/><path d="M8.3 10.8l6.9-4M8.3 13.2l6.9 4"/>',
    shield: '<path d="M12 3l7 2.6v5.6c0 4.8-3 8-7 9.8-4-1.8-7-5-7-9.8V5.6L12 3z"/><path d="M12 8v5M12 16.2h.01"/>',
    check: '<path d="M4.5 12.5l5 5L19.5 7"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="M20.5 20.5L16 16"/>',
    swap: '<path d="M7 4v13M7 4L3.8 7.2M7 4l3.2 3.2M17 20V7M17 20l3.2-3.2M17 20l-3.2-3.2"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    plane: '<path d="M21 15.5v-2l-8.5-5V3.8a1.8 1.8 0 0 0-3.6 0v4.7L.5 13.5v2l8.4-2.4v5l-2.4 1.7v1.7l4.2-1.2 4.2 1.2v-1.7l-2.4-1.7v-5L21 15.5z"/>',
    road: '<path d="M5 21L9.5 3M19 21L14.5 3M12 18v-2.5M12 12.5V10M12 7V4.5"/>',
    ticket: '<path d="M3.5 8.5A2.5 2.5 0 0 1 6 6h12a2.5 2.5 0 0 1 2.5 2.5v2a2.8 2.8 0 0 0 0 5.5v2A2.5 2.5 0 0 1 18 20.5H6A2.5 2.5 0 0 1 3.5 18v-2a2.8 2.8 0 0 0 0-5.5v-2z"/><path d="M13.5 6v2M13.5 11v2M13.5 16v2"/>',
    settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>',
    doc: '<path d="M6 2.8h8L19 8v13.2H6z"/><path d="M13.8 2.8V8H19M9 13h6M9 16.8h6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M9.5 7V4h5v3M6.5 7l1 13.5h9l1-13.5M10 11v6M14 11v6"/>',
    copy: '<rect x="9" y="9" width="11.5" height="11.5" rx="2"/><path d="M5.5 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v.5"/>',
    send: '<path d="M21 3L10.5 13.5"/><path d="M21 3l-6.8 18-3.7-7.5L3 9.8 21 3z"/>',
    refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5V8h-4.5"/>',
    alert: '<path d="M12 3.5L22 20H2L12 3.5z"/><path d="M12 10v4.5M12 17.2h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6h.01"/>',
    power: '<path d="M12 3v8"/><path d="M6.3 6.5a8 8 0 1 0 11.4 0"/>',
    download: '<path d="M12 4v11M7 10.5l5 5 5-5M4.5 20h15"/>',
    edit: '<path d="M4 20h4.5L20 8.5a2.4 2.4 0 0 0-3.4-3.4L5 16.6V20z"/><path d="M14.5 7l3.5 3.5"/>',
    ban: '<circle cx="12" cy="12" r="9"/><path d="M5.8 5.8l12.4 12.4"/>',
    list: '<path d="M8.5 6h12M8.5 12h12M8.5 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
    gauge: '<path d="M4 15a8 8 0 1 1 16 0"/><path d="M12 15l4.2-4.2"/><path d="M2.8 19h18.4"/>',
    map: '<path d="M9 4L3.5 6v14L9 18l6 2 5.5-2V4L15 6 9 4z"/><path d="M9 4v14M15 6v14"/>',
    key: '<circle cx="8" cy="14.5" r="4.5"/><path d="M11.3 11.2L20 2.5M16.5 6l3 3M13.8 8.7l2.4 2.4"/>',
    car: '<path d="M4 16.5L5.6 9.8A2 2 0 0 1 7.5 8.2h9a2 2 0 0 1 1.9 1.6L20 16.5"/><path d="M3 16.5h18v3.2h-2.2M3 19.7h2.2M8.5 19.7h7"/><circle cx="7" cy="19.7" r="1.7"/><circle cx="17" cy="19.7" r="1.7"/><path d="M3 13.5h18"/>',
    star: '<path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6-5.4-2.9-5.4 2.9 1.1-6L3.2 9.6l6.1-.8L12 3.2z"/>',
    dot: '<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
    install: '<path d="M12 3v10M7.5 9L12 13.5 16.5 9"/><path d="M4 17.5V20a1.5 1.5 0 0 0 1.5 1.5h13A1.5 1.5 0 0 0 20 20v-2.5"/>',
    wheel: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.6"/><path d="M3.2 10.5h6.2M14.6 10.5h6.2M12 14.6V21"/>',
    bike: '<circle cx="5.5" cy="16.5" r="3.6"/><circle cx="18.5" cy="16.5" r="3.6"/><path d="M5.5 16.5L9 9.5h4l2.2 4.2M13 9.5l2.6-4h2.9M9 9.5H6.2M12.5 16.5h6M15.2 13.7l3.3 2.8"/>',
    food: '<path d="M4 17.5h16"/><path d="M5.5 17.5a6.5 6.5 0 0 1 13 0"/><path d="M12 8.2V6.4"/><circle cx="12" cy="5" r="1.3"/><path d="M3 20.5h18"/>',
    store: '<path d="M4 10.5L5.2 4.5h13.6L20 10.5"/><path d="M4 10.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0"/><path d="M5.5 13.2V20h13v-6.8"/><path d="M9.5 20v-4.5h5V20"/>',
    basket: '<path d="M5 9.5h14l-1.6 9.2a2 2 0 0 1-2 1.6H8.6a2 2 0 0 1-2-1.6L5 9.5z"/><path d="M8.5 9.5L12 3.8l3.5 5.7M9.3 13.5v3.4M12 13.5v3.4M14.7 13.5v3.4"/>',
    bag: '<path d="M5.5 8h13l-1 12.5h-11L5.5 8z"/><path d="M8.8 10.5V6.8a3.2 3.2 0 0 1 6.4 0v3.7"/>',
    box: '<path d="M12 3l8.5 4.2v9.6L12 21l-8.5-4.2V7.2L12 3z"/><path d="M3.5 7.2L12 11.4l8.5-4.2M12 11.4V21"/>',
    minus: '<path d="M5 12h14"/>',
    image: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><circle cx="9" cy="10" r="1.8"/><path d="M4.5 17.5l4.7-4.2 3.4 3 3-2.6 4 3.6"/>',
    sliders: '<path d="M5 7h9M18 7h1M5 12h3M12 12h7M5 17h11M20 17h-1"/><circle cx="16" cy="7" r="2.1"/><circle cx="10" cy="12" r="2.1"/><circle cx="18" cy="17" r="2.1"/>',
    lock: '<rect x="5" y="10.5" width="14" height="9.5" rx="2.5"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5"/><circle cx="12" cy="15.2" r="1.5" fill="currentColor" stroke="none"/>',
  };
  const icon = (name, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.dot}</svg>`;
  const starIcon = (filled, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">${P.star}</svg>`;
  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      if (!el.dataset.done) { el.innerHTML = icon(el.dataset.icon, el.dataset.iconCls || ''); el.dataset.done = '1'; }
    });
  }

  /* رسم سيارة جانبي لفئات الرحلات — ثلاث صور مختلفة بألوان الهوية */
  function carArt(kind) {
    const body = {
      economy: 'M14 62 C20 46 34 40 52 37 L66 22 C70 17 76 14 84 14 L128 14 C138 14 144 18 150 25 L162 37 C182 40 196 46 202 56 C205 61 204 66 198 66 L186 66 A17 17 0 0 0 152 66 L66 66 A17 17 0 0 0 32 66 L20 66 C14 66 12 66 14 62 Z',
      super: 'M10 62 C16 44 34 38 54 35 L72 18 C77 13 84 11 92 11 L132 11 C142 11 149 15 155 22 L168 35 C188 38 200 45 205 55 C207 61 205 66 199 66 L187 66 A17 17 0 0 0 153 66 L67 66 A17 17 0 0 0 33 66 L18 66 C12 66 9 66 10 62 Z',
      plus: 'M8 62 C12 46 28 40 48 37 L62 20 C67 14 74 11 83 11 L140 11 C150 11 157 15 163 22 L174 36 C192 39 202 46 206 56 C208 62 206 66 200 66 L188 66 A17 17 0 0 0 154 66 L68 66 A17 17 0 0 0 34 66 L16 66 C10 66 7 66 8 62 Z',
    }[kind] || '';
    const glass = {
      economy: 'M70 35 L82 20 L104 20 L104 35 Z M110 35 L110 20 L126 20 C133 20 138 23 143 29 L149 35 Z',
      super: 'M76 33 L90 17 L108 17 L108 33 Z M114 33 L114 17 L130 17 C138 17 143 20 148 26 L154 33 Z',
      plus: 'M66 35 L80 17 L104 17 L104 35 Z M110 35 L110 17 L138 17 C146 17 152 21 157 28 L162 35 Z',
    }[kind] || '';
    const taxiSign = kind === 'economy'
      ? '<rect x="96" y="2" width="24" height="10" rx="3" class="car-sign"/><text x="108" y="10" text-anchor="middle" class="car-sign-t">TAXI</text>' : '';
    return `<svg class="car-art" viewBox="0 0 216 84" aria-hidden="true">${taxiSign}
      <path d="${body}" class="car-body"/><path d="${glass}" class="car-glass"/>
      <path d="M14 52 L202 52" class="car-line"/>
      <circle cx="49" cy="66" r="13" class="car-wheel"/><circle cx="49" cy="66" r="5.5" class="car-hub"/>
      <circle cx="169" cy="66" r="13" class="car-wheel"/><circle cx="169" cy="66" r="5.5" class="car-hub"/>
      <rect x="188" y="46" width="12" height="5" rx="2.5" class="car-light"/><rect x="15" y="46" width="10" height="5" rx="2.5" class="car-tail"/>
    </svg>`;
  }

  /* رسم دراجة نارية جانبي بألوان الهوية (لخدمة الدراجة وبطاقاتها) */
  function bikeArt() {
    return `<svg class="car-art bike-art" viewBox="0 0 216 84" aria-hidden="true">
      <circle cx="42" cy="62" r="17" class="car-wheel"/><circle cx="42" cy="62" r="6" class="car-hub"/>
      <circle cx="176" cy="62" r="17" class="car-wheel"/><circle cx="176" cy="62" r="6" class="car-hub"/>
      <path d="M42 62 L78 34 L112 34 L140 54 L176 62" class="bike-frame"/>
      <path d="M78 34 L96 58 L128 58 L112 34" class="bike-frame thin"/>
      <path d="M60 30 L96 26 L104 34 L72 38 Z" class="car-body"/>
      <path d="M118 30 L146 22 L158 30 L140 40 L122 40 Z" class="car-body"/>
      <path d="M146 22 L162 10 L178 12" class="bike-frame"/>
      <rect x="172" y="8" width="16" height="6" rx="3" class="car-light"/>
      <rect x="30" y="34" width="34" height="9" rx="4.5" class="bike-seat"/>
      <rect x="8" y="18" width="30" height="22" rx="5" class="bike-box"/>
      <path d="M14 29h18" class="car-line"/>
    </svg>`;
  }

  const CATEGORIES = {
    economy: { name: 'اقتصادية', desc: 'الأوفر لتنقلاتك اليومية' },
    super: { name: 'سوبر', desc: 'سيارات أحدث وراحة أكثر' },
    plus: { name: 'بلس VIP', desc: 'واسعة وفاخرة للمشاوير المهمة' },
    motorbike: { name: 'دراجة', desc: 'الأسرع داخل الزحام للمشاوير القصيرة' },
  };
  const TAXI_CATEGORIES = ['economy', 'super', 'plus'];
  const vehicleLabel = (d) => (d && d.vehicleType === 'motorbike') ? 'دراجة نارية' : 'سيارة';
  const STATUS = {
    searching: 'جارٍ البحث عن سائق', no_driver: 'لا سائق متاح الآن', scheduled: 'رحلة مجدولة',
    accepted: 'قبل السائق رحلتك', arriving: 'السائق في الطريق إليك', arrived: 'السائق وصل',
    in_progress: 'الرحلة جارية', completed: 'اكتملت الرحلة', cancelled: 'أُلغيت الرحلة',
    open: 'مفتوحة', closed: 'مغلقة', online: 'متصل', offline: 'غير متصل', suspended: 'موقوف',
    pending: 'قيد المراجعة', approved: 'معتمدة', rejected: 'مرفوضة', banned: 'محظور',
    /* حالات طلبات التوصيل */
    new: 'طلب جديد', preparing: 'جارٍ التحضير', ready: 'جاهز للاستلام',
    assigned: 'أُسند إلى سائق', picked_up: 'استلمه السائق', on_the_way: 'في الطريق إليك',
    delivered: 'تم التسليم',
  };
  const statusLabel = (s) => STATUS[s] || s || '—';
  const ORDER_ACTIVE = ['new', 'preparing', 'ready', 'assigned', 'picked_up', 'on_the_way'];
  const orderTypeLabel = (t) => (t === 'market' ? 'سوبر ماركت' : 'مطعم');
  const ratingText = (r) => (r === null || r === undefined || Number(r) === 0)
    ? '<span class="badge badge-new">جديد</span>'
    : `<span class="rating">${starIcon(true, 'ic-star')}${Number(r).toLocaleString('ar-IQ-u-nu-latn', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>`;

  function toast(msg, ms = 3400) {
    let t = $('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
  }

  /* ---------- جلسات localStorage + API بـ Bearer ---------- */
  const session = {
    get(role) { try { return JSON.parse(localStorage.getItem('taxi_' + role + '_session') || 'null'); } catch { return null; } },
    set(role, data) { try { localStorage.setItem('taxi_' + role + '_session', JSON.stringify(data)); } catch { /* تجاهل */ } },
    clear(role) { try { localStorage.removeItem('taxi_' + role + '_session'); } catch { /* تجاهل */ } },
  };
  async function api(path, { method = 'GET', body, token } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    let res;
    try {
      res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
      throw new Error('تعذّر الاتصال بالخادم، تحقق من الإنترنت وحاول مجدداً');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || data.message || 'حدث خطأ، حاول مرة أخرى');
      e.status = res.status; e.data = data;
      throw e;
    }
    return data;
  }

  /* ---------- خريطة OSM نظيفة ---------- */
  function initMap(id, center = [33.3152, 44.3661], zoom = 12) {
    const map = L.map(id, { zoomControl: false, attributionControl: true }).setView(center, zoom);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    }).addTo(map);
    return map;
  }
  const originIcon = () => L.divIcon({
    className: 'pin-wrap', html: '<div class="pin-origin"><span></span></div>',
    iconSize: [26, 26], iconAnchor: [13, 13],
  });
  const destIcon = () => L.divIcon({
    className: 'pin-wrap', html: `<div class="pin-dest">${icon('pin')}</div>`,
    iconSize: [40, 48], iconAnchor: [20, 44],
  });
  const meIcon = () => L.divIcon({
    className: 'pin-wrap', html: '<div class="pin-me"><span></span></div>',
    iconSize: [24, 24], iconAnchor: [12, 12],
  });
  const driverMapIcon = (active, vehicleType) => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-driver${active ? ' active' : ''}">${icon(vehicleType === 'motorbike' ? 'bike' : 'car')}</div>`,
    iconSize: [38, 38], iconAnchor: [19, 19],
  });
  const sourceMapIcon = (type) => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-source">${icon(type === 'market' ? 'store' : 'food')}</div>`,
    iconSize: [40, 40], iconAnchor: [20, 20],
  });

  function haversineKm(a, b) {
    const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }

  /* مسار OSRM العام، مع تقدير مستقيم مُعلَن عند الفشل */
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

  /* بحث أماكن Nominatim داخل العراق */
  async function searchPlaces(q, near) {
    let url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&countrycodes=iq&accept-language=ar&q=${encodeURIComponent(q)}`;
    if (near) url += `&viewbox=${near.lng - 0.35},${near.lat + 0.3},${near.lng + 0.35},${near.lat - 0.3}`;
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('تعذّر البحث الآن');
    const data = await res.json();
    return data.map((p) => {
      const parts = p.display_name.split(',').map((s) => s.trim()).filter(Boolean);
      return {
        name: parts.slice(0, 2).join('، '),
        detail: parts.slice(2, 5).join('، '),
        lat: parseFloat(p.lat), lng: parseFloat(p.lon),
      };
    });
  }
  async function reverseName(lat, lng) {
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=ar&lat=${lat}&lon=${lng}`);
      const d = await res.json();
      if (d.display_name) return d.display_name.split(',').slice(0, 3).map((s) => s.trim()).join('، ');
    } catch { /* رجوع صامت */ }
    return `نقطة على الخريطة (${lat.toFixed(4)}، ${lng.toFixed(4)})`;
  }

  function geolocate() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('جهازك لا يدعم تحديد الموقع'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        () => reject(new Error('تعذّر تحديد موقعك — فعّل إذن الموقع أو اختر النقطة على الخريطة')),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
      );
    });
  }

  /* صوت تنبيه قصير عبر WebAudio (لطلبات السائق) */
  let audioCtx = null;
  function beep(times = 3) {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      for (let i = 0; i < times; i++) {
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        const t0 = audioCtx.currentTime + i * 0.35;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.25, t0 + 0.03);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);
        o.connect(g).connect(audioCtx.destination);
        o.start(t0); o.stop(t0 + 0.3);
      }
    } catch { /* الصوت اختياري */ }
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 300]);
  }

  async function shareText(title, text) {
    if (navigator.share) {
      try { await navigator.share({ title, text }); return 'shared'; } catch { return 'cancelled'; }
    }
    try { await navigator.clipboard.writeText(text); return 'copied'; } catch { return 'failed'; }
  }

  const skeleton = (n = 3) => Array.from({ length: n }, () => '<div class="skel-row"><div class="skel skel-dot"></div><div class="skel-lines"><div class="skel skel-line w70"></div><div class="skel skel-line w45"></div></div></div>').join('');
  const emptyState = (iconName, title, sub) =>
    `<div class="empty"><div class="empty-ic">${icon(iconName)}</div><p class="empty-t">${esc(title)}</p>${sub ? `<p class="empty-s">${esc(sub)}</p>` : ''}</div>`;

  /* حالة مستندات السائق بأشكالها المحتملة من الخادم */
  function docStatus(driver) {
    const d = (driver && driver.documents) || {};
    if (d.status) return d.status;
    const vals = [d.license, d.registration, d.insurance].filter(Boolean);
    if (vals.includes('rejected')) return 'rejected';
    if (vals.length && vals.every((v) => v === 'approved')) return 'approved';
    return 'pending';
  }

  /* مفتوح الآن؟ يعتمد على علم isOpen وساعات العمل إن وُجدت (HH:MM، وقد تعبر منتصف الليل) */
  function isOpenNow(e) {
    if (!e || e.active === false) return false;
    if (e.isOpen === false) return false;
    const { openTime, closeTime } = e;
    if (!openTime || !closeTime || openTime === closeTime) return e.isOpen !== false;
    const now = new Date();
    const cur = now.getHours() * 60 + now.getMinutes();
    const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return (h || 0) * 60 + (m || 0); };
    const o = toMin(openTime); const c = toMin(closeTime);
    return o < c ? (cur >= o && cur < c) : (cur >= o || cur < c);
  }
  const hoursLabel = (e) => (e && e.openTime && e.closeTime)
    ? `من ${e.openTime} إلى ${e.closeTime}` : '';

  /* حظر الحساب: اعرض رسالة الخادم وسجّل الخروج فوراً */
  function onBanned(socket, logoutFn) {
    if (!socket) return;
    socket.on('account:banned', (payload) => {
      const msg = (payload && (payload.error || payload.message || payload.reason))
        || 'حُظر حسابك من إدارة تكسي العراق. تواصل مع الدعم للاستفسار.';
      toast(msg, 9000);
      try { logoutFn(false); } catch { /* الخروج يتم رغم أي خطأ */ }
      toast(msg, 9000);
    });
  }

  /* بطاقة تغيير كلمة السر المشتركة (راكب/سائق) */
  function changePasswordHtml() {
    return `<div class="card"><h3>${icon('lock')} تغيير كلمة السر</h3>
      <div class="field"><label>كلمة السر الحالية</label>
        <div class="input-wrap"><span>${icon('key')}</span>
        <input class="input" type="password" data-pw-current autocomplete="current-password" placeholder="كلمة السر الحالية"></div></div>
      <div class="field"><label>كلمة السر الجديدة</label>
        <div class="input-wrap"><span>${icon('key')}</span>
        <input class="input" type="password" data-pw-new autocomplete="new-password" placeholder="٦ أحرف على الأقل"></div></div>
      <div class="field"><label>تأكيد كلمة السر الجديدة</label>
        <div class="input-wrap"><span>${icon('key')}</span>
        <input class="input" type="password" data-pw-confirm autocomplete="new-password" placeholder="أعد كتابة الجديدة"></div></div>
      <button class="btn btn-primary" type="button" data-pw-save>${icon('check')} حفظ كلمة السر الجديدة</button>
    </div>`;
  }
  function bindChangePassword(root, tokenFn) {
    const btn = root.querySelector('[data-pw-save]');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const currentPassword = root.querySelector('[data-pw-current]').value;
      const newPassword = root.querySelector('[data-pw-new]').value;
      const confirmPw = root.querySelector('[data-pw-confirm]').value;
      if (!currentPassword || !newPassword) { toast('أدخل كلمة السر الحالية والجديدة'); return; }
      if (newPassword.length < 6) { toast('كلمة السر الجديدة ٦ أحرف على الأقل'); return; }
      if (newPassword !== confirmPw) { toast('تأكيد كلمة السر لا يطابق الجديدة'); return; }
      btn.disabled = true;
      try {
        await api('/api/auth/change-password', {
          method: 'POST', body: { currentPassword, newPassword }, token: tokenFn(),
        });
        root.querySelectorAll('[data-pw-current],[data-pw-new],[data-pw-confirm]')
          .forEach((el) => { el.value = ''; });
        toast('غُيّرت كلمة السر بنجاح');
      } catch (e) { toast(e.message); }
      finally { btn.disabled = false; }
    });
  }

  /* صورة من رابط الإدارة مع بديل أيقونة عند غيابها/فشلها — بلا صور وهمية */
  function thumbHtml(url, iconName, cls = '') {
    if (!url) return `<span class="thumb thumb-empty ${cls}">${icon(iconName)}</span>`;
    return `<span class="thumb ${cls}"><img src="${esc(url)}" alt="" loading="lazy"
      onerror="this.parentNode.classList.add('thumb-empty');this.remove()"></span>`;
  }

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
  }

  return {
    $, esc, fmt, fmtNum, fmtKm, fmtDate, fmtTime, fmtDateTime,
    icon, starIcon, hydrateIcons, carArt, bikeArt, CATEGORIES, TAXI_CATEGORIES, vehicleLabel,
    statusLabel, ORDER_ACTIVE, orderTypeLabel, ratingText,
    toast, session, api, initMap, originIcon, destIcon, meIcon, driverMapIcon, sourceMapIcon,
    haversineKm, route, searchPlaces, reverseName, geolocate, beep, shareText,
    skeleton, emptyState, docStatus, isOpenNow, hoursLabel, onBanned,
    changePasswordHtml, bindChangePassword, thumbHtml,
  };
})();
