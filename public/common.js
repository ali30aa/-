'use strict';
window.__WASSALNI_WEB__ = 'v165';
/* وصلني — أدوات مشتركة: أيقونات SVG، جلسات، خرائط OSM، بحث أماكن، مسارات، تنسيق */
window.Taxi = (() => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => new Intl.NumberFormat('ar-IQ-u-nu-latn').format(Math.round(Number(n) || 0)) + ' د.ع';
  const fmtNum = (n) => new Intl.NumberFormat('ar-IQ-u-nu-latn').format(Math.round(Number(n) || 0));
  const fmtKm = (n) => (Math.round((Number(n) || 0) * 10) / 10).toLocaleString('ar-IQ-u-nu-latn') + ' كم';
  const fmtDate = (t) => t ? new Date(t).toLocaleDateString((()=>{try{return localStorage.getItem('wassalni-lang')==='en'?'en-GB':'ar-IQ-u-nu-latn';}catch{return 'ar-IQ-u-nu-latn';}})(), { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
  const fmtTime = (t) => t ? new Date(t).toLocaleTimeString((()=>{try{return localStorage.getItem('wassalni-lang')==='en'?'en-GB':'ar-IQ-u-nu-latn';}catch{return 'ar-IQ-u-nu-latn';}})(), { hour: 'numeric', minute: '2-digit' }) : '—';
  /* خصم الصنف (v69): يقبل صنف الكتالوج الخام (price قبل الخصم مع
   * discountType/Value) أو عرض الزبون/سطر الطلب (price بعد الخصم مع
   * originalPrice/discountAmount) ويعيد السعرين ونسبة الخصم. */
  function itemPricing(item) {
    const it = item || {};
    const originalPrice = Math.round(Number(it.originalPrice != null ? it.originalPrice : it.price) || 0);
    let finalPrice;
    if (it.finalPrice != null) finalPrice = Math.round(Number(it.finalPrice) || 0);
    else if (it.originalPrice != null && it.discountAmount) finalPrice = Math.round(Number(it.price) || 0);
    else if (it.discountType === 'percent') finalPrice = originalPrice - Math.round(originalPrice * (Number(it.discountValue) || 0) / 100);
    else if (it.discountType === 'amount') finalPrice = originalPrice - Math.round(Number(it.discountValue) || 0);
    else finalPrice = originalPrice;
    finalPrice = Math.max(0, Math.min(originalPrice, finalPrice));
    const discountAmount = Math.max(0, originalPrice - finalPrice);
    const discountPercent = discountAmount > 0 && originalPrice > 0
      ? Math.round(discountAmount / originalPrice * 100) : 0;
    return { originalPrice, finalPrice, discountAmount, discountPercent,
      discountType: it.discountType || null, discountValue: Number(it.discountValue) || 0,
      hasDiscount: discountAmount > 0 };
  }
  function itemPriceHtml(item) {
    const d = itemPricing(item);
    if (!d.hasDiscount) return `<span class="price-now num">${fmt(d.finalPrice)}</span>`;
    return `<span class="price-now num">${fmt(d.finalPrice)}</span> `
      + `<s class="price-old num" title="السعر قبل الخصم">${fmt(d.originalPrice)}</s> `
      + `<span class="discount-badge">خصم ${fmtNum(d.discountPercent)}%</span>`;
  }
  const fmtDateTime = (t) => t ? fmtDate(t) + ' • ' + fmtTime(t) : '—';

  /* v108: النص غير قابل للتحديد/النسخ في التطبيقات جميعها — الضغط المطول
     لا يحدد نصاً ولا تظهر مقابض تحديد ولا قائمة نسخ (مع user-select:none
     في styles.css). حقول الإدخال وحدها تبقى قابلة للكتابة والتحديد
     داخلها طبيعياً حتى لا تنكسر النماذج. */
  const isEditableTarget = (t) => !!(t && t.closest
    && t.closest('input,textarea,select,[contenteditable="true"]'));
  document.addEventListener('selectstart', (e) => {
    if (!isEditableTarget(e.target)) e.preventDefault();
  });
  document.addEventListener('contextmenu', (e) => {
    if (!isEditableTarget(e.target)) e.preventDefault();
  });
  document.addEventListener('dragstart', (e) => {
    if (!isEditableTarget(e.target)) e.preventDefault();
  });

  /* ---------- أيقونات SVG مرسومة (خطوط نظيفة، بلا إيموجي) ---------- */
  const P = {
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.7 3.8 9S14.5 18.4 12 21c-2.5-2.6-3.8-5.7-3.8-9S9.5 5.6 12 3z"/>',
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
    card: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19M6 15h4"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
    history: '<path d="M3.5 12a8.5 8.5 0 1 1 2.5 6"/><path d="M3.5 12H7M3.5 12l.2-3.5M12 8v4.5l3 1.8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c1.2-3.6 4-5.4 7.5-5.4s6.3 1.8 7.5 5.4"/>',
    users: '<circle cx="9" cy="8.5" r="3.5"/><path d="M2.8 20c1-3.2 3.3-4.8 6.2-4.8s5.2 1.6 6.2 4.8"/><path d="M15.5 5.4a3.5 3.5 0 0 1 0 6.2M18.6 15.5c1.3.7 2.2 2 2.7 4"/>',
    headset: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="2.8" y="13" width="4" height="6.5" rx="2"/><rect x="17.2" y="13" width="4" height="6.5" rx="2"/><path d="M19.5 19.5c0 1.4-1.6 2-4 2"/>',
    logout: '<path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13A1.5 1.5 0 0 1 18.5 20H14"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
    mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7"/>',
    volume: '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4z"/><path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11"/>',
    bell: '<path d="M6 16.5v-5a6 6 0 0 1 12 0v5l1.6 3.2H4.4L6 16.5z"/><path d="M10 22a2.2 2.2 0 0 0 4 0"/>',
    'volume-off': '<path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4z"/><path d="M15.5 9.5l5 5M20.5 9.5l-5 5"/>',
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
    tuktuk: '<path d="M5 15.5V9.8A3.8 3.8 0 0 1 8.8 6h4.4A3.8 3.8 0 0 1 17 9.8v5.7"/><path d="M3.5 15.5h17v3h-2M3.5 18.5h2M8 18.5h8"/><circle cx="6.5" cy="18.5" r="1.7"/><circle cx="12" cy="18.5" r="1.7"/><circle cx="17.5" cy="18.5" r="1.7"/><path d="M5 12h12"/>',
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
    instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r="1.15" fill="currentColor" stroke="none"/>',
    cake: '<path d="M4 21h16"/><path d="M5 21v-6.5A2.5 2.5 0 0 1 7.5 12h9A2.5 2.5 0 0 1 19 14.5V21"/><path d="M5 16.5c1.8 1.6 3.6 1.6 5.3 0 1.8 1.6 3.6 1.6 5.4 0 1.1 1 2.2 1.3 3.3.8"/><path d="M12 12V9.5"/><path d="M12 6.2c1-1.2 1-2.4 0-3.7-1 1.3-1 2.5 0 3.7z"/>',
    leaf: '<path d="M5 19C5 11 10 5.5 19.5 4.5c.8 9.5-4 15-12 15"/><path d="M5 19c2.5-5 6-8.5 10.5-11"/><path d="M5 19c-1 1-1.4 2-1.5 3"/>',

    donut: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3.2"/><path d="M7.5 8.5h.01M16 7h.01M17.5 13h.01M9 17h.01M13.5 16.5h.01"/>',
    baklava: '<path d="M12 3.5l8 5-8 5-8-5 8-5z"/><path d="M4 12.5l8 5 8-5M4 16.5l8 5 8-5"/>',
    kunafa: '<circle cx="12" cy="13" r="7.5"/><path d="M6 10c2-1.6 4-1.6 6 0s4 1.6 6 0M6.5 15.5c2-1.4 3.8-1.4 5.5 0s3.5 1.4 5.5 0"/><circle cx="12" cy="13" r="1.6"/>',
    choco: '<rect x="6" y="3.5" width="12" height="17" rx="2"/><path d="M6 9h12M6 14.5h12M12 3.5v17"/>',
    icecream: '<path d="M7 10h10l-5 10.5L7 10z"/><path d="M8.5 14h7M9.8 17h4.4"/><path d="M7.5 10a4.5 4.5 0 1 1 9 0"/>',
    cookie: '<circle cx="12" cy="12" r="8.5"/><path d="M9 9h.01M14.5 8h.01M10 14.5h.01M15.5 14h.01M12.5 17h.01"/>',
    croissant: '<path d="M4 15c-1.5-4 1-8.5 5.5-9.5C8 8 9 10 11 11c1.8.9 4 .5 5.5-1 2.8 1.8 3.8 5.5 2.5 8.5-3.5-1.8-11.5-1.8-15-3.5z"/><path d="M9.5 7.5c.8 2.4 2.4 4 4.8 4.8"/>',
    burger: '<path d="M4.5 10a7.5 5 0 0 1 15 0z"/><path d="M3.5 13.5h17M4.5 17.5h15a2 2 0 0 1-2 2.5h-11a2 2 0 0 1-2-2.5z"/><path d="M8 7.5h.01M12 6.5h.01M16 7.5h.01"/>',
    pizza: '<path d="M12 21L3.5 6.5A13 13 0 0 1 20.5 6.5L12 21z"/><path d="M3.5 6.5a13 13 0 0 1 17 0"/><circle cx="10" cy="10" r="1.6"/><circle cx="14.5" cy="12.5" r="1.6"/><circle cx="11.5" cy="15.5" r="1.3"/>',
    grill: '<path d="M5 3.5l11 11M8 3l11 11M11 2.8l11 11"/><rect x="6.5" y="6.5" width="4.6" height="4.6" rx="1.4" transform="rotate(45 8.8 8.8)"/><rect x="11" y="11" width="4.6" height="4.6" rx="1.4" transform="rotate(45 13.3 13.3)"/>',
    pot: '<path d="M4.5 10h15v6a5 5 0 0 1-5 5h-5a5 5 0 0 1-5-5v-6z"/><path d="M3 10h18M8 6.5c0-1.5 1.8-1.5 1.8-3M13 6.5c0-1.5 1.8-1.5 1.8-3"/>',
    fish: '<path d="M3 12c3-4.5 7-6.5 11-6.5 3 0 5.5 2 7 6.5-1.5 4.5-4 6.5-7 6.5C10 18.5 6 16.5 3 12z"/><circle cx="16.5" cy="10.5" r="1.2"/><path d="M3 12l-1-4M3 12l-1 4"/>',
    chicken: '<path d="M15.5 4a4.5 4.5 0 0 1 4 6.5c.8 3.5-1.5 7-5 8l-3.5 3.5"/><circle cx="9" cy="20" r="1.8"/><path d="M10.5 18.5l2-2M15.5 4c1.8-1.5 4-.8 4.8 1"/>',
    breakfast: '<circle cx="12" cy="12" r="4"/><path d="M12 5.5c4 0 7 2.8 7 6.5s-3 6.5-7 6.5-7-2.8-7-6.5 3-6.5 7-6.5z"/>',
    nuts: '<path d="M12 3.5c4 3 6 6.5 6 10a6 6 0 0 1-12 0c0-3.5 2-7 6-10z"/><path d="M12 7v13"/>',
    chips: '<path d="M6.5 4h11l1 16.5h-13L6.5 4z"/><path d="M6.5 8h11M6 16.5h12"/><circle cx="12" cy="12.2" r="2.2"/>',
    dairy: '<path d="M9.5 3.5h5V7l1.8 2.5V20a1.5 1.5 0 0 1-1.5 1.5h-5.6A1.5 1.5 0 0 1 7.7 20V9.5L9.5 7V3.5z"/><path d="M7.7 13h8.6"/>',
    juice: '<path d="M6.5 8h11l-1.3 12a2 2 0 0 1-2 1.8h-4.4a2 2 0 0 1-2-1.8L6.5 8z"/><path d="M6.5 12h11M14 8l2.5-4.5"/>',
    meat: '<path d="M14.5 4.5a5.5 5.5 0 0 1 5 8c-.8 3-3.5 5-6.5 5L9.5 21"/><circle cx="7.5" cy="19.5" r="2"/><path d="M9 18l2.5-2.5"/>',
    cleaning: '<path d="M10 3.5h4v4h-4zM12 7.5V10"/><path d="M8 10h8l1 10.5H7L8 10z"/><path d="M14 3.5h4.5l1.5 2"/>',
    care: '<path d="M9.5 3.5h5M10.5 3.5v4L8 10v9.5A1.5 1.5 0 0 0 9.5 21h5A1.5 1.5 0 0 0 16 19.5V10l-2.5-2.5v-4"/><path d="M12 12.5c1.8 1.6 1.8 3.4 0 5-1.8-1.6-1.8-3.4 0-5z"/>',
    tomato: '<circle cx="12" cy="13.5" r="7"/><path d="M12 6.5c-.5-2-2-3-4-3.2M12 6.5c.5-2 2-3 4-3.2M8.5 6.8h7"/>',
    apple: '<path d="M12 8c-1.5-2.5-5-2.8-7-.5C3.2 9.8 4.5 15 7 18.5c1.2 1.7 3 2 5 .8 2 1.2 3.8.9 5-.8 2.5-3.5 3.8-8.7 2-11-2-2.3-5.5-2-7 .5z"/><path d="M12 8c0-2.2 1.2-4 3.2-4.8"/>',
    carrot: '<path d="M14.5 9.5c2.5 2.5 1 7-3 10.5L5 21l1-6.5c3.5-4 6-7.5 8.5-5z"/><path d="M14.5 9.5c.5-2.5 2.5-4.5 5-5-.3 2.7-2 4.8-5 5zM10 13.5l2.5 2.5M8 16.5l2 2"/>',
    herbs: '<path d="M12 21V11"/><path d="M12 11C12 7 9.5 4.5 5.5 4c.3 4.2 2.5 6.8 6.5 7z"/><path d="M12 13c0-4 2.5-6.5 6.5-7-.3 4.2-2.5 6.8-6.5 7z"/>',
    pill: '<rect x="3.5" y="8.5" width="17" height="7" rx="3.5" transform="rotate(-45 12 12)"/><path d="M8.5 8.5l7 7"/>',
    pharmacy: '<path d="M12 3v18M3 12h18"/><circle cx="12" cy="12" r="9.5"/>',
    vitamin: '<path d="M9 3.5h6M10 3.5v3.2L7.8 9v10a1.8 1.8 0 0 0 1.8 1.8h4.8A1.8 1.8 0 0 0 16.2 19V9L14 6.7V3.5"/><path d="M7.8 13.5h8.4"/><circle cx="12" cy="17" r="1.6"/>',
    skin: '<path d="M12 20.5S5 16 5 10.6A4 4 0 0 1 12 8a4 4 0 0 1 7 2.6c0 5.4-7 9.9-7 9.9z"/><path d="M12 3.5v2M5.8 5.2l1.4 1.4M18.2 5.2l-1.4 1.4"/>',
    baby: '<circle cx="12" cy="9" r="5.5"/><path d="M12 3.5c.8-1.6 2.6-2 4-1.2M6.5 21c.8-3.4 2.8-5 5.5-5s4.7 1.6 5.5 5"/><circle cx="10" cy="9" r=".9" fill="currentColor" stroke="none"/><circle cx="14" cy="9" r=".9" fill="currentColor" stroke="none"/><path d="M10.2 12c1.1.9 2.5.9 3.6 0"/>',
    device: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M9.5 12h2l1.2-2.6 1.8 4.4 1-1.8h1"/><path d="M10.5 6.5h3"/>',
    aid: '<rect x="3.5" y="7" width="17" height="13" rx="2.5"/><path d="M9 7V5.2A1.7 1.7 0 0 1 10.7 3.5h2.6A1.7 1.7 0 0 1 15 5.2V7"/><path d="M12 10.5v6M9 13.5h6"/>',
  };
  const icon = (name, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || P.dot}</svg>`;
  const starIcon = (filled, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="${filled ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">${P.star}</svg>`;
  /* شعار «وصلني» داخل الواجهة: أيقونة الشخصية المعتمدة لكل تطبيق
     (زبون برتقالية، سائق فيروزية، متجر، إدارة) */
  function brandArt(cls = '') {
    const body = document.body ? document.body.className : '';
    const src = body.includes('driver-body') ? '/icons/driver-192.png?v=135'
      : body.includes('merchant-body') ? '/icons/merchant-192.png?v=133'
      : body.includes('admin-body') ? '/icons/admin-192.png?v=134'
      : '/icons/icon-192.png?v=135';
    return `<img class="brand-art ${cls}" src="${src}" alt="" aria-hidden="true">`;
  }
  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      if (!el.dataset.done) {
        el.innerHTML = el.dataset.icon === 'brand' ? brandArt() : icon(el.dataset.icon, el.dataset.iconCls || '');
        el.dataset.done = '1';
      }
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

  /* ---------- رسوم خدمات فاخرة مرسومة بالكود (بطاقات الرئيسية) ----------
   * مشاهد SVG مفصّلة بتدرجات وظلال وإضاءة لكل خدمة — بلا صور خارجية ولا إيموجي. */
  let artUid = 0;
  function serviceArt(kind) {
    const u = 'a' + (++artUid) + kind;
    const defs = (inner) => `<defs>${inner}</defs>`;
    const lin = (id, stops, x2 = 1, y2 = 1) =>
      `<linearGradient id="${u}${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${
        stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>`;
    const rad = (id, stops) =>
      `<radialGradient id="${u}${id}" cx=".38" cy=".32" r=".85">${
        stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</radialGradient>`;
    const sparkles = (pts) => pts.map(([x, y, s]) =>
      `<path d="M${x} ${y - s} L${x + s * .28} ${y - s * .28} L${x + s} ${y} L${x + s * .28} ${y + s * .28} L${x} ${y + s} L${x - s * .28} ${y + s * .28} L${x - s} ${y} L${x - s * .28} ${y - s * .28} Z" fill="#fff" opacity=".9"/>`).join('');
    const wheel = (cx, cy, r) => `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#15211d"/>
      <circle cx="${cx}" cy="${cy}" r="${r * .68}" fill="url(#${u}rim)"/>
      ${[0, 72, 144, 216, 288].map((a) => {
        const rad2 = a * Math.PI / 180;
        return `<line x1="${cx}" y1="${cy}" x2="${(cx + Math.cos(rad2) * r * .6).toFixed(1)}" y2="${(cy + Math.sin(rad2) * r * .6).toFixed(1)}" stroke="#5b6d66" stroke-width="${(r * .16).toFixed(1)}" stroke-linecap="round"/>`;
      }).join('')}
      <circle cx="${cx}" cy="${cy}" r="${r * .2}" fill="#e8f2ee" stroke="#8fa89e" stroke-width="1"/>`;
    const rimDef = rad('rim', [[0, '#ffffff'], [.55, '#c9d8d1'], [1, '#7e948a']]);

    if (kind === 'taxi') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('body', [[0, '#0bb5a0'], [.45, '#00795f'], [1, '#043f34']])
        + lin('glass', [[0, '#dff7ff'], [.6, '#8fd3e8'], [1, '#3d7f9e']])
        + lin('road', [[0, '#2c3e38'], [1, '#16241f']], 0, 1) + rimDef
        + `<radialGradient id="${u}glow"><stop offset="0" stop-color="#fff6c9"/><stop offset="1" stop-color="#fff6c9" stop-opacity="0"/></radialGradient>`)}
      <circle cx="188" cy="20" r="11" fill="#ffd34d"/><circle cx="188" cy="20" r="17" fill="#ffd34d" opacity=".25"/>
      <g fill="#ffffff" opacity=".85"><ellipse cx="34" cy="22" rx="17" ry="7"/><ellipse cx="47" cy="18" rx="12" ry="6"/>
      <ellipse cx="150" cy="14" rx="13" ry="5.5"/></g>
      <g fill="#043f34" opacity=".16"><rect x="6" y="34" width="16" height="46" rx="2"/><rect x="26" y="24" width="13" height="56" rx="2"/>
      <rect x="176" y="30" width="15" height="50" rx="2"/><rect x="195" y="42" width="12" height="38" rx="2"/></g>
      <rect x="0" y="88" width="220" height="30" fill="url(#${u}road)"/>
      <g fill="#ffc61a"><rect x="8" y="101" width="26" height="4" rx="2"/><rect x="52" y="101" width="26" height="4" rx="2"/>
      <rect x="96" y="101" width="26" height="4" rx="2"/><rect x="140" y="101" width="26" height="4" rx="2"/>
      <rect x="184" y="101" width="26" height="4" rx="2"/></g>
      <ellipse cx="110" cy="94" rx="88" ry="7" fill="#000" opacity=".28"/>
      <path d="M18 78 C20 64 34 57 54 54 L72 36 C78 29 87 25 97 25 L138 25 C149 25 157 30 164 38 L176 52 C192 55 202 62 204 72 C205 79 201 83 194 83 L184 83 A19 19 0 0 0 146 83 L78 83 A19 19 0 0 0 40 83 L27 83 C20 83 17 82 18 78 Z" fill="url(#${u}body)"/>
      <path d="M18 78 C20 64 34 57 54 54 L72 36 C78 29 87 25 97 25 L138 25 C149 25 157 30 164 38 L176 52 C192 55 202 62 204 72 L204 74 L18 74 Z" fill="#ffffff" opacity=".14"/>
      <path d="M78 51 L90 34 C93 30 97 28 102 28 L112 28 L112 51 Z" fill="url(#${u}glass)"/>
      <path d="M118 28 L136 28 C144 28 150 32 155 38 L163 48 C164 50 163 51 160 51 L118 51 Z" fill="url(#${u}glass)"/>
      <path d="M84 49 L96 31 L102 31 L92 49 Z" fill="#ffffff" opacity=".55"/>
      <path d="M124 49 L138 31 L143 33 L132 49 Z" fill="#ffffff" opacity=".4"/>
      <rect x="98" y="13" width="34" height="13" rx="4" fill="#ffc61a" stroke="#d99e00" stroke-width="1.6"/>
      <text x="115" y="23.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#433200" letter-spacing="1">TAXI</text>
      <path d="M22 68 L200 68" stroke="#ffffff" stroke-width="2" opacity=".35"/>
      <g>${Array.from({ length: 12 }, (_, i) =>
        `<rect x="${34 + i * 13}" y="70" width="6.5" height="6.5" fill="${i % 2 ? '#0d211b' : '#ffc61a'}"/>`).join('')}</g>
      <path d="M112 54 L112 80 M70 56 C66 66 65 74 66 81 M158 55 C162 65 163 73 162 81" stroke="#032e26" stroke-width="1.8" fill="none" opacity=".45"/>
      <rect x="96" y="58" width="11" height="3.4" rx="1.7" fill="#d9efe7"/><rect x="128" y="58" width="11" height="3.4" rx="1.7" fill="#d9efe7"/>
      <ellipse cx="196" cy="63" rx="17" ry="8" fill="url(#${u}glow)" opacity=".8"/>
      <path d="M188 59 L202 62 C203 65 202 68 199 68 L189 67 Z" fill="#fff3b0" stroke="#f5a800" stroke-width="1.2"/>
      <path d="M20 62 L31 60 L31 67 L21 68 Z" fill="#ff6b5e"/>
      <rect x="196" y="74" width="8" height="5" rx="2" fill="#cfded7"/>
      ${wheel(59, 83, 16)}${wheel(165, 83, 16)}
      ${sparkles([[206, 34, 5], [16, 44, 4]])}
      </svg>`;
    }
    if (kind === 'motorbike') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('tank', [[0, '#ffd34d'], [.55, '#f5a800'], [1, '#c77400']])
        + lin('suit', [[0, '#0bb5a0'], [1, '#043f34']])
        + lin('road', [[0, '#2c3e38'], [1, '#16241f']], 0, 1) + rimDef)}
      <g stroke="#ffffff" stroke-width="4" stroke-linecap="round" opacity=".55">
        <path d="M6 34 H44"/><path d="M0 48 H34"/><path d="M10 62 H40"/></g>
      <rect x="0" y="92" width="220" height="26" fill="url(#${u}road)"/>
      <g fill="#ffc61a"><rect x="14" y="103" width="28" height="4" rx="2"/><rect x="66" y="103" width="28" height="4" rx="2"/>
      <rect x="118" y="103" width="28" height="4" rx="2"/><rect x="170" y="103" width="28" height="4" rx="2"/></g>
      <ellipse cx="112" cy="96" rx="82" ry="6.5" fill="#000" opacity=".28"/>
      ${wheel(52, 84, 19)}${wheel(176, 84, 19)}
      <path d="M52 84 L92 58 L128 62 L150 84 M92 58 L104 84 L150 84" fill="none" stroke="#22332d" stroke-width="7" stroke-linejoin="round"/>
      <path d="M150 84 L168 44 L182 40" fill="none" stroke="#33473f" stroke-width="6" stroke-linecap="round"/>
      <path d="M84 52 C96 40 118 38 132 46 C138 50 136 58 128 60 L96 62 C86 62 79 58 84 52 Z" fill="url(#${u}tank)"/>
      <path d="M92 50 C102 43 116 42 126 46" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".65"/>
      <path d="M58 50 L92 46 L96 54 L64 58 Z" fill="#22332d"/>
      <path d="M132 46 L158 34 L170 42 L146 58 Z" fill="url(#${u}suit)"/>
      <path d="M158 40 L186 52 L192 62 L172 62 L156 50 Z" fill="#dff7ff" opacity=".75"/>
      <ellipse cx="190" cy="60" rx="7" ry="5" fill="#fff3b0" stroke="#f5a800" stroke-width="1.4"/>
      <rect x="14" y="34" width="38" height="30" rx="7" fill="url(#${u}suit)"/>
      <path d="M14 46 H52" stroke="#ffc61a" stroke-width="5"/>
      <circle cx="33" cy="55" r="4.5" fill="#ffc61a"/>
      <path d="M96 84 L132 78 L138 86 L104 90 Z" fill="#8fa89e"/>
      <circle cx="108" cy="72" r="10" fill="#33473f"/><circle cx="108" cy="72" r="5" fill="#c9d8d1"/>
      <path d="M92 44 C84 30 92 16 106 12 L132 20 C140 24 140 34 132 40 L108 48 Z" fill="url(#${u}suit)"/>
      <path d="M104 46 L88 66 L98 72 L116 54 Z" fill="#22332d"/>
      <path d="M124 30 L150 44 L146 54 L118 42 Z" fill="url(#${u}suit)"/>
      <circle cx="150" cy="48" r="6" fill="#f2c49b"/>
      <path d="M116 14 a17 17 0 0 1 30 8 l-4 8 -30 -4 Z" fill="url(#${u}tank)"/>
      <path d="M128 22 L146 26 L143 33 L126 30 Z" fill="#16302a"/>
      <path d="M116 16 a17 17 0 0 1 14 -5" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>
      ${sparkles([[202, 22, 5], [24, 18, 4]])}
      </svg>`;
    }
    if (kind === 'restaurant') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('dome', [[0, '#ffffff'], [.45, '#d7e6df'], [1, '#93a89e']])
        + lin('gold', [[0, '#ffd34d'], [1, '#f5a800']])
        + rad('plate', [[0, '#ffffff'], [1, '#d7e6df']]))}
      <circle cx="110" cy="56" r="47" fill="#ffffff" opacity=".35"/>
      <g fill="none" stroke="#ffffff" stroke-width="4.5" stroke-linecap="round" opacity=".85">
        <path d="M84 34 C78 26 90 22 84 13"/><path d="M110 30 C104 22 116 18 110 8"/><path d="M136 34 C130 26 142 22 136 13"/></g>
      <ellipse cx="110" cy="98" rx="76" ry="8" fill="#7a2d12" opacity=".22"/>
      <ellipse cx="110" cy="90" rx="80" ry="13" fill="url(#${u}plate)"/>
      <ellipse cx="110" cy="88" rx="62" ry="9" fill="#eef6f2"/>
      <path d="M48 86 a62 52 0 0 1 124 0 Z" fill="url(#${u}dome)"/>
      <path d="M66 78 a48 40 0 0 1 26 -34" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round" opacity=".8"/>
      <path d="M48 86 H172" stroke="url(#${u}gold)" stroke-width="5" stroke-linecap="round"/>
      <circle cx="110" cy="30" r="8" fill="url(#${u}gold)"/>
      <circle cx="107" cy="27" r="2.6" fill="#fff" opacity=".85"/>
      <g stroke="#c9d8d1" stroke-width="4" stroke-linecap="round">
        <path d="M26 52 V92"/><path d="M19 40 V54 M26 40 V54 M33 40 V54"/><path d="M19 54 H33"/></g>
      <path d="M194 40 C202 52 202 66 194 74 V94" fill="none" stroke="#c9d8d1" stroke-width="4.5" stroke-linecap="round"/>
      <circle cx="52" cy="96" r="7" fill="#e5483d"/><path d="M52 89 q3 -5 8 -5" fill="none" stroke="#0a8a5f" stroke-width="3" stroke-linecap="round"/>
      <circle cx="170" cy="97" r="6" fill="#7ac74f"/><circle cx="181" cy="100" r="5" fill="#e5483d"/>
      <g fill="#0a8a5f"><ellipse cx="64" cy="100" rx="8" ry="3.4" transform="rotate(-18 64 100)"/>
      <ellipse cx="158" cy="101" rx="8" ry="3.4" transform="rotate(16 158 101)"/></g>
      ${sparkles([[188, 24, 6], [30, 26, 5], [164, 52, 4]])}
      </svg>`;
    }
    if (kind === 'market') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('wall', [[0, '#ffffff'], [1, '#dff0e8']], 0, 1)
        + lin('awning', [[0, '#0bb5a0'], [1, '#00795f']])
        + lin('cart', [[0, '#ffd34d'], [1, '#f5a800']]))}
      <ellipse cx="110" cy="104" rx="88" ry="7" fill="#043f34" opacity=".18"/>
      <rect x="34" y="34" width="118" height="66" rx="8" fill="url(#${u}wall)"/>
      <rect x="46" y="52" width="42" height="48" rx="5" fill="#bfe6f2"/>
      <path d="M50 96 L74 56 L82 56 L60 96 Z" fill="#ffffff" opacity=".55"/>
      <rect x="98" y="52" width="42" height="34" rx="5" fill="#eaf5ef"/>
      <g><rect x="102" y="58" width="8" height="11" rx="2" fill="#e5483d"/><rect x="113" y="55" width="8" height="14" rx="2" fill="#f5a800"/>
      <rect x="124" y="59" width="8" height="10" rx="2" fill="#0a8a5f"/>
      <rect x="102" y="73" width="8" height="10" rx="2" fill="#3d7f9e"/><rect x="113" y="71" width="8" height="12" rx="2" fill="#7ac74f"/>
      <rect x="124" y="74" width="8" height="9" rx="2" fill="#e58bb1"/></g>
      <path d="M26 40 L38 16 H148 L160 40 Z" fill="url(#${u}awning)"/>
      <g fill="#ffffff" opacity=".9"><path d="M52 16 L58 40 H70 L66 16 Z"/><path d="M88 16 L90 40 H102 L100 16 Z"/>
      <path d="M124 16 L122 40 H134 L138 16 Z"/></g>
      <path d="M26 40 a11 9 0 0 0 22 0 a11 9 0 0 0 22 0 a11 9 0 0 0 22 0 a11 9 0 0 0 22 0 a11 9 0 0 0 22 0 a12 9 0 0 0 24 0 Z" fill="#006b54"/>
      <rect x="66" y="6" width="54" height="15" rx="7.5" fill="#ffc61a"/>
      <circle cx="80" cy="13.5" r="4" fill="#fff"/><path d="M90 10 h20 M90 16 h14" stroke="#8a6400" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M140 62 L196 62 L188 94 L150 94 Z" fill="none" stroke="#33473f" stroke-width="5" stroke-linejoin="round"/>
      <path d="M146 74 H192 M149 84 H189 M158 62 L162 94 M176 62 L174 94" stroke="#8fa89e" stroke-width="3"/>
      <path d="M132 56 L142 62" stroke="#33473f" stroke-width="5" stroke-linecap="round"/>
      <circle cx="156" cy="102" r="6" fill="#22332d"/><circle cx="184" cy="102" r="6" fill="#22332d"/>
      <path d="M150 62 C146 48 156 40 164 46 C160 54 158 58 158 62 Z" fill="#7ac74f"/>
      <path d="M164 62 C164 48 176 42 182 50 C176 56 174 59 174 62 Z" fill="#0a8a5f"/>
      <rect x="178" y="38" width="10" height="24" rx="4" fill="#e5483d"/><rect x="180.5" y="33" width="5" height="7" rx="2" fill="#f5a800"/>
      <path d="M146 62 L152 44 L162 48 L158 62 Z" fill="#f2c49b"/>
      <circle cx="196" cy="52" r="8" fill="#f5a800"/><path d="M196 44 q2 -6 8 -7" fill="none" stroke="#0a8a5f" stroke-width="3" stroke-linecap="round"/>
      ${sparkles([[204, 18, 5], [18, 62, 4]])}
      </svg>`;
    }
    if (kind === 'sweets') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('cake', [[0, '#fff7ed'], [1, '#fde68a']], 0, 1)
        + lin('icing', [[0, '#f9a8d4'], [1, '#ec4899']], 0, 1)
        + lin('plate', [[0, '#ffffff'], [1, '#e7e5e4']], 0, 1))}
      <circle cx="110" cy="58" r="48" fill="#ffffff" opacity=".35"/>
      <ellipse cx="110" cy="102" rx="78" ry="8" fill="#831843" opacity=".2"/>
      <ellipse cx="110" cy="96" rx="82" ry="11" fill="url(#${u}plate)"/>
      <rect x="52" y="58" width="116" height="38" rx="10" fill="url(#${u}cake)"/>
      <path d="M52 68 a10 10 0 0 1 10-10 h96 a10 10 0 0 1 10 10 v6 c-8 8-14-4-22 3 c-8 7-14-5-22 2 c-8 7-14-5-22 2 c-8 7-14-5-22 2 c-8 7-16-3-28-3 Z" fill="url(#${u}icing)"/>
      <rect x="68" y="34" width="84" height="28" rx="9" fill="url(#${u}cake)"/>
      <path d="M68 43 a9 9 0 0 1 9-9 h66 a9 9 0 0 1 9 9 v4 c-7 7-12-3-19 2 c-7 6-12-4-19 2 c-7 6-12-4-19 2 c-7 6-15-2-27-2 Z" fill="url(#${u}icing)"/>
      <g><circle cx="84" cy="28" r="8" fill="#e11d48"/><circle cx="110" cy="23" r="9" fill="#e11d48"/><circle cx="136" cy="28" r="8" fill="#e11d48"/>
      <path d="M84 21 q2-6 8-7 M110 15 q2-6 8-7 M136 21 q2-6 8-7" fill="none" stroke="#15803d" stroke-width="3" stroke-linecap="round"/>
      <circle cx="81" cy="25" r="2.4" fill="#fff" opacity=".85"/><circle cx="107" cy="20" r="2.6" fill="#fff" opacity=".85"/><circle cx="133" cy="25" r="2.4" fill="#fff" opacity=".85"/></g>
      <g fill="#f59e0b"><circle cx="72" cy="84" r="3"/><circle cx="96" cy="89" r="3"/><circle cx="122" cy="84" r="3"/><circle cx="146" cy="89" r="3"/></g>
      ${sparkles([[190, 26, 6], [28, 34, 5], [176, 62, 4]])}
      </svg>`;
    }
    if (kind === 'vegetables') {
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('crate', [[0, '#d97706'], [1, '#92400e']], 0, 1)
        + lin('leaf', [[0, '#4ade80'], [1, '#15803d']]))}
      <circle cx="110" cy="56" r="48" fill="#ffffff" opacity=".32"/>
      <ellipse cx="110" cy="104" rx="80" ry="7" fill="#14532d" opacity=".22"/>
      <g><path d="M58 58 C44 40 52 22 68 18 C76 34 72 50 62 60 Z" fill="url(#${u}leaf)"/>
      <path d="M92 54 C86 32 100 16 116 16 C120 34 112 50 98 56 Z" fill="#22c55e"/>
      <path d="M128 56 C128 34 144 20 158 24 C156 42 146 54 134 58 Z" fill="url(#${u}leaf)"/>
      <circle cx="76" cy="58" r="15" fill="#e11d48"/><circle cx="112" cy="52" r="17" fill="#f97316"/>
      <circle cx="146" cy="58" r="15" fill="#eab308"/>
      <circle cx="70" cy="52" r="4" fill="#fff" opacity=".7"/><circle cx="105" cy="45" r="4.5" fill="#fff" opacity=".7"/><circle cx="140" cy="52" r="4" fill="#fff" opacity=".7"/>
      <path d="M76 44 q2-7 9-8 M112 36 q2-7 9-8 M146 44 q2-7 9-8" fill="none" stroke="#15803d" stroke-width="3.4" stroke-linecap="round"/></g>
      <path d="M38 66 H182 L172 102 H48 Z" fill="url(#${u}crate)"/>
      <path d="M42 78 H178 M46 90 H174" stroke="#78350f" stroke-width="4" opacity=".55"/>
      <path d="M72 66 L76 102 M110 66 V102 M148 66 L144 102" stroke="#78350f" stroke-width="4" opacity=".45"/>
      <rect x="32" y="60" width="156" height="10" rx="5" fill="#b45309"/>
      ${sparkles([[194, 24, 6], [24, 30, 5]])}
      </svg>`;
    }
    if (kind === 'pharmacy') {
      /* صيدلية كاملة: واجهة وهلال أخضر وعلب أدوية وحبة كبيرة */
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('phWall', [[0, '#ffffff'], [1, '#e0f2fe']], 0, 1)
        + lin('phAwning', [[0, '#22c55e'], [1, '#15803d']])
        + lin('phPill', [[0, '#38bdf8'], [1, '#0369a1']]))}
      <ellipse cx="104" cy="104" rx="88" ry="7" fill="#075985" opacity=".18"/>
      <rect x="30" y="34" width="122" height="66" rx="8" fill="url(#${u}phWall)"/>
      <rect x="42" y="54" width="44" height="46" rx="5" fill="#bae6fd"/>
      <path d="M46 96 L70 58 L78 58 L58 96 Z" fill="#ffffff" opacity=".55"/>
      <rect x="96" y="54" width="44" height="32" rx="5" fill="#f0fdf4"/>
      <g><rect x="100" y="60" width="9" height="13" rx="2" fill="#0ea5e9"/><rect x="112" y="57" width="9" height="16" rx="2" fill="#22c55e"/>
      <rect x="124" y="61" width="9" height="12" rx="2" fill="#f59e0b"/>
      <rect x="100" y="76" width="9" height="8" rx="2" fill="#ec4899"/><rect x="112" y="75" width="9" height="9" rx="2" fill="#38bdf8"/>
      <rect x="124" y="77" width="9" height="7" rx="2" fill="#a855f7"/></g>
      <path d="M22 42 L34 18 H148 L160 42 Z" fill="url(#${u}phAwning)"/>
      <g fill="#ffffff" opacity=".92"><path d="M50 18 L56 42 H68 L64 18 Z"/><path d="M86 18 L88 42 H100 L98 18 Z"/>
      <path d="M122 18 L120 42 H132 L136 18 Z"/></g>
      <path d="M22 42 a11.5 9 0 0 0 23 0 a11.5 9 0 0 0 23 0 a11.5 9 0 0 0 23 0 a11.5 9 0 0 0 23 0 a11.5 9 0 0 0 23 0 a11.5 9 0 0 0 23 0 Z" fill="#166534"/>
      <circle cx="91" cy="12" r="11" fill="#ffffff" stroke="#16a34a" stroke-width="2.6"/>
      <path d="M91 5.5 a7.5 7.5 0 1 0 6 12.6 A8.6 8.6 0 0 1 91 5.5 Z" fill="#16a34a"/>
      <g transform="rotate(-32 178 76)">
        <rect x="148" y="64" width="60" height="24" rx="12" fill="url(#${u}phPill)"/>
        <path d="M148 76 a12 12 0 0 1 12-12 h18 v24 h-18 a12 12 0 0 1-12-12 Z" fill="#ffffff"/>
        <path d="M156 70 h14" stroke="#bae6fd" stroke-width="3.4" stroke-linecap="round"/>
      </g>
      <circle cx="176" cy="38" r="9" fill="#f59e0b"/><path d="M176 32v12M170 38h12" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round"/>
      ${sparkles([[204, 16, 5], [16, 64, 4]])}
      </svg>`;
    }
    if (kind === 'tuktuk') {
      /* تك تك كامل من الجانب: مظلة ومقعد وسائق وثلاث عجلات ظاهرة كلها */
      return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
      ${defs(lin('tukBody', [[0, '#c4b5fd'], [.45, '#8b5cf6'], [1, '#5b21b6']])
        + lin('tukGlass', [[0, '#e0f2fe'], [1, '#7dd3fc']])
        + lin('tukRoad', [[0, '#3b3654'], [1, '#211d33']], 0, 1) + rimDef)}
      <circle cx="192" cy="18" r="10" fill="#fde68a"/><circle cx="192" cy="18" r="16" fill="#fde68a" opacity=".3"/>
      <g fill="#ffffff" opacity=".85"><ellipse cx="36" cy="20" rx="17" ry="7"/><ellipse cx="49" cy="16" rx="11" ry="5.5"/></g>
      <rect x="0" y="92" width="220" height="26" fill="url(#${u}tukRoad)"/>
      <g fill="#fde68a"><rect x="10" y="103" width="26" height="4" rx="2"/><rect x="56" y="103" width="26" height="4" rx="2"/>
      <rect x="102" y="103" width="26" height="4" rx="2"/><rect x="148" y="103" width="26" height="4" rx="2"/>
      <rect x="190" y="103" width="24" height="4" rx="2"/></g>
      <ellipse cx="110" cy="96" rx="84" ry="6.5" fill="#000" opacity=".28"/>
      <path d="M34 84 L34 52 C34 34 48 24 68 23 L128 23 C146 23 156 32 160 46 L168 62 C180 65 188 71 189 79 C190 85 186 88 179 88 L172 88 A17 17 0 0 0 138 88 L86 88 A17 17 0 0 0 52 88 L42 88 C36 88 34 87 34 84 Z" fill="url(#${u}tukBody)"/>
      <path d="M34 84 L34 52 C34 34 48 24 68 23 L128 23 C146 23 156 32 160 46 L164 55 L34 55 Z" fill="#ffffff" opacity=".16"/>
      <path d="M46 52 L46 40 C46 32 52 28 61 28 L84 28 L84 52 Z" fill="url(#${u}tukGlass)"/>
      <path d="M92 28 L122 28 C134 28 142 34 146 44 L149 52 L92 52 Z" fill="url(#${u}tukGlass)"/>
      <path d="M52 50 L64 30 L70 30 L60 50 Z" fill="#ffffff" opacity=".55"/>
      <path d="M100 50 L116 30 L121 32 L108 50 Z" fill="#ffffff" opacity=".4"/>
      <rect x="40" y="58" width="34" height="20" rx="6" fill="#4c1d95" opacity=".55"/>
      <path d="M42 63 H72 M42 69 H72 M42 75 H72" stroke="#fde68a" stroke-width="2.6" stroke-linecap="round" opacity=".8"/>
      <path d="M88 58 L88 84 M152 58 C156 66 157 76 156 84" stroke="#2e1065" stroke-width="2" fill="none" opacity=".5"/>
      <rect x="96" y="62" width="11" height="3.4" rx="1.7" fill="#ede9fe"/>
      <path d="M34 70 H168" stroke="#fde68a" stroke-width="3" opacity=".85"/>
      <ellipse cx="184" cy="68" rx="14" ry="7" fill="#fef9c3" opacity=".55"/>
      <path d="M174 64 L188 67 C189 70 188 73 185 73 L175 72 Z" fill="#fef3c7" stroke="#f59e0b" stroke-width="1.2"/>
      <path d="M36 64 L45 63 L45 70 L36 71 Z" fill="#fb7185"/>
      <rect x="92" y="12" width="36" height="13" rx="4" fill="#fde68a" stroke="#d97706" stroke-width="1.6"/>
      <text x="110" y="22.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#451a03">تك تك</text>
      ${wheel(69, 88, 15)}${wheel(155, 88, 15)}
      ${sparkles([[204, 38, 5], [16, 44, 4]])}
      </svg>`;
    }
    /* بين المحافظات: طريق سريع بمنظر ولوحة إرشادية */
    return `<svg class="svc-art-svg" viewBox="0 0 220 118" aria-hidden="true">
    ${defs(lin('sky', [[0, '#bfe9f7'], [1, '#eafaf3']], 0, 1)
      + lin('hill', [[0, '#37b58a'], [1, '#00795f']], 0, 1)
      + lin('road', [[0, '#46564f'], [1, '#22332d']], 0, 1)
      + lin('car', [[0, '#ffd34d'], [1, '#f5a800']]))}
    <rect x="0" y="0" width="220" height="118" fill="url(#${u}sky)"/>
    <circle cx="186" cy="20" r="12" fill="#ffd34d"/><circle cx="186" cy="20" r="19" fill="#ffd34d" opacity=".25"/>
    <g fill="#ffffff" opacity=".9"><ellipse cx="36" cy="20" rx="18" ry="7"/><ellipse cx="50" cy="16" rx="12" ry="6"/></g>
    <path d="M0 66 L44 34 L78 58 L108 30 L146 60 L220 38 L220 118 L0 118 Z" fill="url(#${u}hill)" opacity=".55"/>
    <path d="M0 82 L52 54 L96 76 L140 50 L220 74 L220 118 L0 118 Z" fill="url(#${u}hill)"/>
    <path d="M86 118 L104 66 H118 L140 118 Z" fill="url(#${u}road)"/>
    <path d="M110 112 L111 100 M111.5 94 L112 84 M112.5 78 L113 70" stroke="#ffc61a" stroke-width="3.4" stroke-linecap="round"/>
    <g stroke="#0a6b4f" stroke-width="3.4" stroke-linecap="round" fill="none">
      <path d="M30 92 C30 80 30 74 28 66"/><path d="M28 66 C20 58 12 58 7 62 M28 66 C26 56 20 50 13 50 M28 66 C32 56 39 52 46 54 M28 66 C36 60 43 61 48 65"/></g>
    <g stroke="#0a6b4f" stroke-width="3" stroke-linecap="round" fill="none">
      <path d="M196 96 C196 86 196 80 195 74"/><path d="M195 74 C188 67 181 67 177 70 M195 74 C193 66 188 61 182 61 M195 74 C199 66 205 63 211 64"/></g>
    <rect x="152" y="52" width="5" height="34" rx="2" fill="#5b6d66"/>
    <rect x="128" y="34" width="56" height="22" rx="6" fill="#00795f" stroke="#ffffff" stroke-width="2.4"/>
    <path d="M138 45 H168 M160 38 L168 45 L160 52" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
    <g>
      <ellipse cx="66" cy="104" rx="34" ry="5" fill="#000" opacity=".22"/>
      <path d="M38 100 C40 90 50 86 60 85 L68 76 C71 72 76 70 81 70 L92 70 C97 70 101 73 104 77 L108 84 C116 86 120 90 120 96 C120 100 117 101 113 101 L108 101 A9 9 0 0 0 90 101 L66 101 A9 9 0 0 0 48 101 L43 101 C39 101 37 101 38 100 Z" fill="url(#${u}car)"/>
      <path d="M70 84 L78 74 L86 74 L86 84 Z M90 74 L92 74 C96 74 99 76 101 80 L103 84 L90 84 Z" fill="#dff7ff"/>
      <circle cx="57" cy="101" r="8" fill="#15211d"/><circle cx="57" cy="101" r="3.6" fill="#e8f2ee"/>
      <circle cx="99" cy="101" r="8" fill="#15211d"/><circle cx="99" cy="101" r="3.6" fill="#e8f2ee"/>
      <path d="M40 92 H118" stroke="#ffffff" stroke-width="2" opacity=".5"/>
    </g>
    ${sparkles([[206, 52, 4], [14, 34, 4]])}
    </svg>`;
  }

  const CATEGORIES = {
    economy: { name: 'اقتصادية', desc: 'الأوفر لتنقلاتك اليومية' },
    super: { name: 'سوبر', desc: 'سيارات أحدث وراحة أكثر' },
    plus: { name: 'بلس VIP', desc: 'واسعة وفاخرة للمشاوير المهمة' },
    tuktuk: { name: 'تك تك', desc: 'مشوار اقتصادي قريب' },
  };
  const TAXI_CATEGORIES = ['economy', 'super', 'plus'];
  const vehicleLabel = (d) => (d && d.vehicleType === 'motorbike') ? 'دراجة نارية' : (d && (d.vehicleType === 'intercity-car' || d.driverClass === 'intercity')) ? 'سيارة بين المحافظات' : (d && d.vehicleType === 'tuktuk') ? 'تك تك' : 'سيارة';
  /* v98 أصناف السائقين */
  const DRIVER_CLASSES = { local: 'تكسي داخلي', intercity: 'تكسي محافظات', tuktuk: 'تك تك', delivery: 'دلفري' };
  const driverClassOf = (d) => (d && DRIVER_CLASSES[d.driverClass]) ? d.driverClass
    : (d && d.vehicleType === 'tuktuk') ? 'tuktuk' : (d && d.vehicleType === 'motorbike') ? 'delivery' : 'local';
  const driverClassLabel = (d) => DRIVER_CLASSES[driverClassOf(d)];
  /* v103: سيارات الصالون الشغالة بالعراق لصنف المحافظات + أخرى حرة */
  const SALOON_CAR_TYPES = ['جارجر','أوباما / كرايسلر','سوناتا','إلنترا','أفانتي','أزيرا / غرانديور','كامري','كورولا','كراون','أوبتيما / K5','سيراتو / فورتي','كادينزا','أكسنت','ريو','بيكانتو / مورنينغ','آي تن','صني','ألتيما','ماليبو','فيوجن','دورنكو','سورنتو','توسان','سبورتاج','كريتا','سيلتوس','أوكتافيا','جيتا / باسات','بيجو','رينو سامسونغ','لكزس','مرسيدس','بي إم دبليو','أخرى'];
  const STATUS = {
    searching: 'جارٍ البحث عن سائق', pending_confirmation: 'بانتظار تأكيد الإدارة', no_driver: 'تعذّر العثور على سائق', scheduled: 'رحلة مجدولة',
    awaiting_payment: 'بانتظار إتمام الدفع',
    accepted: 'قبل السائق رحلتك', arriving: 'السائق في الطريق إليك', arrived: 'السائق وصل',
    in_progress: 'الرحلة جارية', completed: 'اكتملت الرحلة', cancelled: 'أُلغيت الرحلة',
    open: 'مفتوحة', closed: 'مغلقة', online: 'متصل', offline: 'غير متصل', suspended: 'موقوف',
    pending: 'قيد المراجعة', approved: 'معتمدة', rejected: 'مرفوضة', banned: 'محظور',
    /* حالات طلبات التوصيل */
    new: 'تم استلام الطلب', pending_merchant: 'بانتظار موافقة المطعم/المتجر', preparing: 'جاري تحضير الطلب', ready: 'في انتظار الدلفري',
    assigned: 'الدلفري في طريقه إلى المصدر', at_source: 'وصل الدلفري إلى المصدر',
    picked_up: 'استلم الدلفري الطلب', on_the_way: 'الطلب في طريقه إليك', at_customer: 'وصل الدلفري إليك',
    delivered: 'تم التوصيل',
  };
  const statusLabel = (s) => STATUS[s] || s || '—';
  const ORDER_STATUS = {
    awaiting_payment: 'بانتظار إتمام الدفع', pending_merchant: 'بانتظار موافقة المطعم/المتجر',
    accepted: 'جاري تحضير الطلب', new: 'تم استلام الطلب', preparing: 'جاري تحضير الطلب',
    ready: 'في انتظار الدلفري', assigned: 'الدلفري في طريقه إلى المصدر',
    at_source: 'وصل الدلفري إلى المصدر', picked_up: 'استلم الدلفري الطلب',
    on_the_way: 'الطلب في طريقه إليك', at_customer: 'وصل الدلفري إليك',
    delivered: 'تم التوصيل', cancelled: 'أُلغي الطلب',
  };
  const orderStatusLabel = (s) => ORDER_STATUS[s] || STATUS[s] || s || '—';
  const ORDER_ACTIVE = ['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing', 'ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
  const paymentLabel = (p) => ({ cash: 'نقداً', wallet: 'المحفظة', superqi: 'سوبر كي', family: 'المحفظة العائلية' }[p] || p || 'نقداً');
  const orderTypeLabel = (t) => ({ market: 'سوبر ماركت', sweets: 'حلويات', vegetables: 'خضروات', pharmacy: 'صيدلية' }[t] || 'مطعم');
  const ratingText = (r) => (r === null || r === undefined || Number(r) === 0)
    ? '<span class="badge badge-new">جديد</span>'
    : `<span class="rating">${starIcon(true, 'ic-star')}${Number(r).toLocaleString('ar-IQ-u-nu-latn', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>`;

  function toast(msg, ms = 3400) {
    let t = $('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), ms);
  }

  /* ---------- نوافذ داخلية بهوية وصلني (بدل confirm/alert/prompt الأصلية) ---------- */
  let dialogQueue = Promise.resolve();
  let activeDialogCancel = null;
  function appDialog(message, opts = {}) {
    const run = () => new Promise((resolve) => {
      const en = (() => { try { return localStorage.getItem('wassalni-lang') === 'en'; } catch { return false; } })();
      const wrap = document.createElement('div');
      wrap.className = 'modal-wrap app-dialog-wrap';
      wrap.setAttribute('role', 'dialog');
      wrap.setAttribute('aria-modal', 'true');
      wrap.setAttribute('aria-label', opts.title || (en ? 'Wassalni' : 'وصلني'));
      const danger = Boolean(opts.danger);
      wrap.innerHTML = `<div class="modal app-dialog">
        <div class="sheet-handle"></div>
        <div class="app-dialog-brand">${brandArt()}</div>
        ${opts.title ? `<h2>${esc(opts.title)}</h2>` : ''}
        <p class="app-dialog-msg">${esc(message || '')}</p>
        ${opts.input ? `<label class="app-dialog-label">${esc(opts.inputLabel || '')}
          <input class="input app-dialog-input" type="${esc(opts.inputType || 'text')}"
            value="${esc(opts.defaultValue || '')}" placeholder="${esc(opts.placeholder || '')}"
            ${opts.inputMode ? `inputmode="${esc(opts.inputMode)}"` : ''} autocomplete="off"></label>` : ''}
        <div class="app-dialog-actions">
          ${opts.hideCancel ? '' : `<button class="btn btn-outline" type="button" data-dialog-cancel>${esc(opts.cancelText || (en ? 'Cancel' : 'إلغاء'))}</button>`}
          <button class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" type="button" data-dialog-ok>${esc(opts.confirmText || (en ? 'Confirm' : 'تأكيد'))}</button>
        </div>
      </div>`;
      document.body.appendChild(wrap);
      requestAnimationFrame(() => wrap.classList.add('on'));
      const input = wrap.querySelector('.app-dialog-input');
      const okBtn = wrap.querySelector('[data-dialog-ok]');
      let done = false;
      const finish = (value) => {
        if (done) return; done = true;
        activeDialogCancel = null;
        wrap.classList.remove('on');
        setTimeout(() => wrap.remove(), 260);
        resolve(value);
      };
      activeDialogCancel = () => finish(opts.input ? null : false);
      okBtn.addEventListener('click', () => finish(opts.input ? (input ? input.value : '') : true));
      const cancelBtn = wrap.querySelector('[data-dialog-cancel]');
      if (cancelBtn) cancelBtn.addEventListener('click', () => finish(opts.input ? null : false));
      wrap.addEventListener('click', (e) => { if (e.target === wrap) finish(opts.input ? null : false); });
      wrap.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') finish(opts.input ? null : false);
        if (e.key === 'Enter' && opts.input) { e.preventDefault(); finish(input ? input.value : ''); }
      });
      setTimeout(() => { if (input) { input.focus(); input.select(); } else okBtn.focus(); }, 80);
    });
    dialogQueue = dialogQueue.then(run, run);
    return dialogQueue;
  }
  const confirmDialog = (message, opts = {}) => appDialog(message, {
    danger: /حذف|إلغاء|رفض|حظر|استعادة|cancel|delete|remove/i.test(String(message || '')), ...opts,
  });
  const promptDialog = (message, defaultValue = '', opts = {}) =>
    appDialog(message, { ...opts, input: true, defaultValue });
  const alertDialog = (message, opts = {}) => appDialog(message, { ...opts, hideCancel: true });

  /* ---------- زر رجوع الجهاز/المتصفح: تنقّل داخلي بلا خروج من البرنامج ---------- */
  let backGuardHandler = null;
  let backGuardInstalled = false;
  function closeTopLayer() {
    if (activeDialogCancel) { activeDialogCancel(); return true; }
    if (document.querySelector('#offerModal.on')) return true; // عرض طلب جارٍ: لا يُغلق بالرجوع
    const layers = document.querySelectorAll(
      '.wx-modal.on, .modal-wrap.on, .chat-panel.on, .panel.on, .drawer.on');
    const top = layers[layers.length - 1];
    if (!top) return false;
    top.classList.remove('on');
    document.querySelectorAll('.overlay.on').forEach((el) => el.classList.remove('on'));
    return true;
  }
  function installBackGuard(onBack) {
    backGuardHandler = typeof onBack === 'function' ? onBack : null;
    if (backGuardInstalled) return;
    backGuardInstalled = true;
    const sentinel = () => {
      try { history.pushState({ wassalniBackGuard: true }, '', window.location.href); } catch { /* تجاهل */ }
    };
    sentinel();
    window.addEventListener('popstate', () => {
      let handled = false;
      try { handled = closeTopLayer(); } catch { handled = false; }
      if (!handled && backGuardHandler) {
        try { backGuardHandler(); } catch { /* لا خروج حتى عند خطأ التنقل */ }
      }
      sentinel(); // حتى من الرئيسية: الرجوع يبقى داخل البرنامج
    });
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
    /* v131: بلا مهلة كان طلب الدخول يعلّق للأبد على شبكة ضعيفة/VPN
       أو خادم نائم، فيبدو أن الزر لا يعمل ولا رسالة تظهر. مهلة 25
       ثانية ثم خطأ واضح قابل لإعادة المحاولة. */
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 25000) : null;
    try {
      res = await fetch(path, {
        method, headers, credentials: 'same-origin',
        signal: ctrl ? ctrl.signal : undefined,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      const timedOut = err && err.name === 'AbortError';
      const e = new Error(timedOut
        ? 'تأخر رد الخادم — تحقق من الإنترنت واضغط مجدداً'
        : 'تعذّر الاتصال بالخادم، تحقق من الإنترنت وحاول مجدداً');
      e.status = 0; e.transient = true; // شبكة/نوم خادم: لا تُمسح الجلسة أبداً
      throw e;
    } finally { if (timer) clearTimeout(timer); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const e = new Error(data.error || data.message || 'حدث خطأ، حاول مرة أخرى');
      e.status = res.status; e.data = data;
      if ([502, 503, 504].includes(res.status)) e.transient = true;
      throw e;
    }
    return data;
  }

  /* خطأ عابر (شبكة، نوم Render، 502/503/504) لا يعني انتهاء الجلسة */
  const isTransientError = (e) => !e || e.transient === true || !e.status
    || [502, 503, 504].includes(e.status);
  /** تحقق من الجلسة مع إعادة محاولة للعابر فقط؛ 401/403 حاسمة فوراً. */
  async function verifyWithRetry(path, token, tries = 4) {
    const delays = [700, 1800, 4000];
    let last = null;
    for (let i = 0; i < tries; i++) {
      try { return await api(path, { token }); }
      catch (e) {
        if (!isTransientError(e)) throw e;
        last = e;
        if (i < tries - 1) await new Promise((r) => setTimeout(r, delays[i] || 4000));
      }
    }
    throw last;
  }
  function hideBootSplash() {
    const el = $('bootSplash');
    if (!el) return;
    el.classList.add('hide');
    setTimeout(() => el.remove(), 400);
  }

  /* ---------- خريطة بأسلوب ويز بلا أي شعار/صورة ويز (v141) ----------
     بلاطات OpenStreetMap القياسية المجانية بلا مفتاح (CARTO صارت
     تطلب API KEY وتظهر رسالتها على الخريطة، فأزيلت نهائياً)، مع
     تنسيق CSS خفيف يقرب الألوان لأسلوب ويز: طرق أوضح وتشبع أعلى.
     بلا ازدحام وهمي. */
  const MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
  const MAP_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';
  function addMapTiles(map) {
    return L.tileLayer(MAP_TILE_URL, {
      maxZoom: 19, attribution: MAP_ATTRIBUTION, className: 'wassalni-tiles',
    }).addTo(map);
  }
  function initMap(id, center = [33.3152, 44.3661], zoom = 12) {
    if (typeof L === 'undefined') throw new Error('تعذّر تحميل الخريطة — تحقق من اتصالك ثم حدّث الصفحة');
    const map = L.map(id, { zoomControl: false, attributionControl: true }).setView(center, zoom);
    addMapTiles(map);
    return map;
  }
  /* v139 نموذج أ المعتمد: دبابيس لامعة واقعية حلوة احترافية —
     مبدأ برتقالي بأيقونة شخص بيضاء، مقصد فيروزي بعلم أبيض، مقصد
     ثانٍ كحلي بنجمة بيضاء، تسمية صغيرة بجانب كل دبوس. ألغت دبابيس
     شخصية 8ب على الخريطة (أيقونات التطبيق كما هي). الارتكاز عند
     رأس الدبوس المدبب. */
  const GLOSSY_PINS = {
    from: { body: '#f97316', dark: '#c2410c', light: '#fdba74', label: 'مبدأ', labelEn: 'Pickup',
      glyph: '<circle cx="28" cy="21" r="6.5" fill="#fff"/><path d="M16.5 38c2.5-6 6.5-8.5 11.5-8.5S37 32 39.5 38z" fill="#fff"/>' },
    to: { body: '#0d9488', dark: '#115e59', light: '#5eead4', label: 'مقصد', labelEn: 'Destination',
      glyph: '<path d="M23 13v24" stroke="#fff" stroke-width="3" stroke-linecap="round"/><path d="M23 14c5-2.6 9 1.8 14-.6v11c-5 2.4-9-2-14 .6z" fill="#fff"/>' },
    to2: { body: '#1e40af', dark: '#172554', light: '#93c5fd', label: 'مقصد ثانٍ', labelEn: 'Second stop',
      glyph: '<path d="M28 13l3.6 7.6 8.4 1.1-6.1 5.8 1.5 8.3L28 31.7l-7.4 4.1 1.5-8.3-6.1-5.8 8.4-1.1z" fill="#fff"/>' },
  };
  function glossyPinHtml(kind) {
    const c = GLOSSY_PINS[kind] || GLOSSY_PINS.to;
    const en = (() => { try { return localStorage.getItem('wassalni-lang') === 'en'; } catch { return false; } })();
    const uid = 'gp' + (++svgUid);
    return `<div class="pin-glossy pin-glossy-${kind}">`
      + `<svg viewBox="0 0 56 72" aria-hidden="true">`
      + `<defs><linearGradient id="${uid}" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0" stop-color="${c.light}"/><stop offset=".45" stop-color="${c.body}"/>`
      + `<stop offset="1" stop-color="${c.dark}"/></linearGradient></defs>`
      + `<ellipse cx="28" cy="68" rx="11" ry="3" fill="rgba(13,33,27,.28)"/>`
      + `<path d="M28 69C28 69 6 43 6 26.5 6 14.4 15.8 4 28 4s22 10.4 22 22.5C50 43 28 69 28 69z" `
      + `fill="url(#${uid})" stroke="#ffffff" stroke-width="2.5"/>`
      + `<ellipse cx="19" cy="15" rx="6.5" ry="9" fill="#ffffff" opacity=".26" transform="rotate(-18 19 16)"/>`
      + c.glyph
      + `</svg><span class="pin-glossy-label"><i></i>${en ? c.labelEn : c.label}</span></div>`;
  }
  const glossyPinIcon = (kind) => L.divIcon({
    className: 'pin-wrap', html: glossyPinHtml(kind),
    iconSize: [80, 38], iconAnchor: [14, 35],
  });
  const mascotPinHtml = glossyPinHtml;
  const mascotPinIcon = glossyPinIcon;
  const originIcon = () => glossyPinIcon('from');
  const destIcon = () => glossyPinIcon('to');
  const dest2Icon = () => glossyPinIcon('to2');
  /* v139 خط مسار عريض أزرق←بنفسجي بإطار أبيض وظل
     خفيف وأطراف دائرية، مقسّماً على إحداثيات الطريق الحقيقي نفسه. */
  function gradientRouteLayer(coords, opts = {}) {
    const pts = (coords || []).filter((c) => c && isFinite(c[0]) && isFinite(c[1]));
    const group = L.layerGroup();
    if (pts.length < 2) return group;
    const stops = opts.stops || [[29, 78, 216], [124, 58, 237], [37, 99, 235]];
    const colorAt = (t) => {
      const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
      const i = Math.min(stops.length - 2, Math.floor(x)); const f = x - i;
      const rgb = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
      return `rgb(${rgb.join(',')})`;
    };
    L.polyline(pts, { color: 'rgba(13,33,27,.18)', weight: 13, opacity: .5,
      lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(group);
    L.polyline(pts, { color: '#ffffff', weight: 11, opacity: .95,
      lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(group);
    const segCount = Math.min(48, Math.max(8, pts.length - 1));
    for (let sIdx = 0; sIdx < segCount; sIdx++) {
      const a = Math.floor(sIdx * (pts.length - 1) / segCount);
      const b = Math.max(a + 1, Math.floor((sIdx + 1) * (pts.length - 1) / segCount));
      L.polyline(pts.slice(a, b + 1), { color: colorAt(segCount === 1 ? 0 : sIdx / (segCount - 1)),
        weight: 7.5, opacity: .98, lineJoin: 'round', lineCap: 'round',
        dashArray: opts.estimated ? '2 9' : null, interactive: false }).addTo(group);
    }
    return group;
  }
  const meIcon = () => L.divIcon({
    className: 'pin-wrap', html: '<div class="pin-me"><span></span></div>',
    iconSize: [24, 24], iconAnchor: [12, 12],
  });
  /* ---------- علامات خريطة نظيفة: شارة مركبة دائرية ودبوس انطلاق ---------- */
  let svgUid = 0;
  const prefersReducedMotion = () => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
  };
  /* اتجاه السير بالدرجات: 0 = شمال، 90 = شرق */
  function bearingDeg(a, b) {
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const lat1 = a.lat * Math.PI / 180; const lat2 = b.lat * Math.PI / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  /* دوران بأقصر طريق زاوي حتى لا تلفّ العلامة دورة كاملة عند عبور الشمال */
  function lerpAngle(from, to, t) {
    let d = ((to - from) % 360 + 540) % 360 - 180;
    return from + d * t;
  }
  /* علامة مركبة نظيفة: دائرة بهوية وصلني فيها أيقونة سيارة/دراجة خطية
     وسهم اتجاه صغير يدور مع اتجاه السير. active = المعيّنة (أكبر نابضة). */
  /* v144: صنف التسجيل يحكم أيقونة الخريطة: داخلي سيارة تكسي،
     تك تك تك تك، دلفري ماطور، محافظات بلا أيقونة مركبة على خريطة */
  const classVehicleType = (d) => {
    const cls = d && typeof d === 'object' ? driverClassOf(d) : d;
    return cls === 'tuktuk' ? 'tuktuk' : cls === 'delivery' ? 'motorbike'
      : cls === 'local' || cls === 'intercity' ? 'car'
      : d === 'tuktuk' || d === 'motorbike' ? d : 'car';
  };
  const vehicleMapIcon = (active, vehicleType) => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-veh${active ? ' active' : ' nearby'}">`
      + `${active ? '<span class="veh-pulse"></span>' : ''}`
      + `<span class="veh-rot"><span class="veh-dir"></span></span>`
      + `<span class="veh-badge">${icon(classVehicleType(vehicleType) === 'motorbike' ? 'bike' : classVehicleType(vehicleType) === 'tuktuk' ? 'tuktuk' : 'car')}</span></div>`,
    iconSize: active ? [48, 48] : [36, 36],
    iconAnchor: active ? [24, 24] : [18, 18],
  });
  const driverMapIcon = vehicleMapIcon;
  /* الزبون عند السائق: دبوس انطلاق واضح بهوية وصلني، بعد التعيين فقط. */
  const customerMapIcon = () => glossyPinIcon('from');
  /* علامة مركبة تتحرك بسلاسة بين تحديثات GPS: استيفاء موضع ودوران، بلا قفزات.
     قفزة GPS بعيدة (>2كم) أو تقليل الحركة = انتقال فوري صادق. */
  function createSmoothMarker(map, latlng, ic, opts = {}) {
    const marker = L.marker(latlng, { icon: ic, interactive: false, keyboard: false, zIndexOffset: opts.zIndexOffset || 600 }).addTo(map);
    let cur = { lat: latlng[0], lng: latlng[1] };
    let heading = typeof opts.heading === 'number' ? opts.heading : 0;
    let raf = null; let lastAt = Date.now();
    const applyRotation = () => {
      const el = marker.getElement && marker.getElement();
      const rot = el && el.querySelector('.veh-rot');
      if (rot) rot.style.transform = `rotate(${heading}deg)`;
    };
    marker.on('add', applyRotation);
    requestAnimationFrame(applyRotation);
    function moveTo(next, nextHeading) {
      const distKm = haversineKm(cur, next);
      const now = Date.now();
      const gap = now - lastAt; lastAt = now;
      let targetHeading = heading;
      if (distKm > 0.008) targetHeading = bearingDeg(cur, next);
      else if (typeof nextHeading === 'number' && Number.isFinite(nextHeading)) targetHeading = nextHeading;
      if (prefersReducedMotion() || distKm > 2 || distKm < 0.0005) {
        if (raf) cancelAnimationFrame(raf); raf = null;
        cur = { lat: next.lat, lng: next.lng }; heading = targetHeading;
        marker.setLatLng([cur.lat, cur.lng]); applyRotation();
        return;
      }
      const from = { ...cur }; const fromHeading = heading;
      const dur = Math.min(3800, Math.max(850, gap * 0.95));
      const t0 = performance.now();
      if (raf) cancelAnimationFrame(raf);
      const step = (t) => {
        const k = Math.min(1, (t - t0) / dur);
        const e = k < .5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        cur = { lat: from.lat + (next.lat - from.lat) * e, lng: from.lng + (next.lng - from.lng) * e };
        heading = lerpAngle(fromHeading, targetHeading, e);
        marker.setLatLng([cur.lat, cur.lng]); applyRotation();
        raf = k < 1 ? requestAnimationFrame(step) : null;
      };
      raf = requestAnimationFrame(step);
    }
    return {
      marker,
      moveTo,
      setIcon(nextIcon) { marker.setIcon(nextIcon); requestAnimationFrame(applyRotation); },
      bindTooltip(...args) { marker.bindTooltip(...args); return this; },
      getLatLng: () => ({ ...cur }),
      getHeading: () => heading,
      remove() { if (raf) cancelAnimationFrame(raf); map.removeLayer(marker); },
    };
  }
  const sourceMapIcon = (type) => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-source">${icon({ market: 'store', sweets: 'cake', vegetables: 'leaf', pharmacy: 'pharmacy' }[type] || 'food')}</div>`,
    iconSize: [40, 40], iconAnchor: [20, 20],
  });
  const homeMapIcon = () => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-home">${icon('home')}</div>`,
    iconSize: [42, 42], iconAnchor: [21, 21],
  });
  /* روابط ملاحة خارجية بإحداثيات دقيقة: Waze وGoogle Maps وApple Maps */
  function mapLinks(lat, lng) {
    if (typeof lat !== 'number' || typeof lng !== 'number') return null;
    const ll = `${lat},${lng}`;
    return {
      waze: `https://waze.com/ul?ll=${ll}&navigate=yes`,
      google: `https://www.google.com/maps/dir/?api=1&destination=${ll}&travelmode=driving`,
      apple: `https://maps.apple.com/?daddr=${ll}&dirflg=d`,
    };
  }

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

  /* مسار OSRM عبر نقاط متعددة (دلفري ← مطعم ← بيت الزبون) مع رجوع آمن */
  async function routeThrough(points) {
    const pts = (points || []).filter((pt) => pt && typeof pt.lat === 'number' && typeof pt.lng === 'number');
    if (pts.length < 2) return null;
    try {
      const coords = pts.map((pt) => `${pt.lng},${pt.lat}`).join(';');
      const res = await fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=full&geometries=geojson`);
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
      let d = 0;
      const coords = [];
      for (let i = 0; i < pts.length; i++) {
        coords.push([pts[i].lat, pts[i].lng]);
        if (i > 0) d += haversineKm(pts[i - 1], pts[i]) * 1.35;
      }
      return { distanceKm: d, durationMin: Math.max(2, Math.round(d / 30 * 60)), coords, estimated: true };
    }
  }

  /* بحث أماكن Nominatim داخل العراق */
  async function searchPlaces(q, near) {
    let url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&countrycodes=iq&accept-language=${(()=>{try{return localStorage.getItem('wassalni-lang')==='en'?'en':'ar';}catch{return 'ar';}})()}&q=${encodeURIComponent(q)}`;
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
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=${(()=>{try{return localStorage.getItem('wassalni-lang')==='en'?'en':'ar';}catch{return 'ar';}})()}&lat=${lat}&lon=${lng}`,
        { signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
      const d = await res.json();
      if (d.display_name) return d.display_name.split(',').slice(0, 3).map((s) => s.trim()).join('، ');
    } catch { /* رجوع صامت */ }
    return `نقطة على الخريطة (${lat.toFixed(4)}، ${lng.toFixed(4)})`;
  }

  /* المحافظة والقضاء من إحداثيات (لمنطقة عمل السائق في الإدارة) */
  async function reverseArea(lat, lng) {
    try {
      const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=ar&lat=${lat}&lon=${lng}`,
        { signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(6000) : undefined });
      const d = await res.json(); const a = d.address || {};
      return { governorate: a.state || a.province || a.region || '',
        district: a.county || a.city_district || a.district || a.city || a.town || a.village || '' };
    } catch { return { governorate: '', district: '' }; }
  }
  /* إذن الموقع: طلب واضح مرة واحدة عند فعل صريح من المستخدم فقط.
     الفتح التلقائي لا يطلب الإذن ولا يزعج برسالة «فعّل الموقع»؛
     يستخدم الموقع فقط إن كان الإذن ممنوحاً أصلاً. */
  async function geolocationPermissionState() {
    try {
      if (!navigator.permissions || !navigator.permissions.query) return 'unknown';
      const st = await navigator.permissions.query({ name: 'geolocation' });
      return st.state; // granted | prompt | denied
    } catch { return 'unknown'; }
  }
  let geolocateInFlight = null;
  function geolocate() {
    if (geolocateInFlight) return geolocateInFlight;
    geolocateInFlight = new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error('جهازك لا يدعم تحديد الموقع'));
      navigator.geolocation.getCurrentPosition(
        (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
        (e) => reject(new Error(e && e.code === 1
          ? 'إذن الموقع مرفوض — فعّله من إعدادات الهاتف لتطبيق وصلني، أو اختر النقطة على الخريطة بنفسك'
          : 'تعذّر تحديد موقعك الآن — تأكد أن GPS مفعّل، أو اختر النقطة على الخريطة بنفسك')),
        { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
      );
    }).finally(() => { geolocateInFlight = null; });
    return geolocateInFlight;
  }
  async function geolocateIfGranted() {
    if ((await geolocationPermissionState()) !== 'granted') return null;
    try { return await geolocate(); } catch { return null; }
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

  /* هورن سيارة هادئ عبر WebAudio (v107، والضغط المطول v108) — يصدر فقط
     بضغطة المستخدم، بلا ملف صوت خارجي. hornStart يبدأ الصوت مع بدء
     الضغط ويستمر بهدوء ما دام الإصبع ضاغطاً، وhornStop يوقفه عند رفع
     الإصبع، وhorn ضغطة قصيرة واحدة. لا تراكم عند التكرار. */
  let hornNodes = null;
  let hornGain = null;
  let hornHolding = false;
  let hornSafetyTimer = null;
  let hornLastAt = 0;
  function hornStart() {
    if (hornHolding) return; /* ضغط مستمر أصلاً — لا هورن ثانٍ فوقه */
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const t0 = audioCtx.currentTime;
      const master = audioCtx.createGain();
      master.gain.setValueAtTime(0.0001, t0);
      master.gain.exponentialRampToValueAtTime(0.07, t0 + 0.03);
      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass'; filter.frequency.value = 900; filter.Q.value = 0.7;
      filter.connect(master).connect(audioCtx.destination);
      hornGain = master;
      hornNodes = [370, 466].map((f) => {
        const o = audioCtx.createOscillator();
        o.type = 'sawtooth'; o.frequency.value = f;
        o.connect(filter);
        o.start(t0);
        return o;
      });
      hornHolding = true;
      /* أمان: إن ضاع حدث رفع الإصبع لا يبقى الصوت عالقاً */
      clearTimeout(hornSafetyTimer);
      hornSafetyTimer = setTimeout(hornStop, 15000);
    } catch { /* الصوت اختياري */ }
  }
  function hornStop() {
    clearTimeout(hornSafetyTimer);
    hornSafetyTimer = null;
    if (!hornHolding && !hornNodes) return;
    hornHolding = false;
    try {
      const t0 = audioCtx ? audioCtx.currentTime : 0;
      if (hornGain && audioCtx) {
        hornGain.gain.cancelScheduledValues(t0);
        hornGain.gain.setValueAtTime(Math.max(hornGain.gain.value, 0.0001), t0);
        hornGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.09);
      }
      if (hornNodes) hornNodes.forEach((n) => { try { n.stop(t0 + 0.12); } catch { /* انتهى أصلاً */ } });
    } catch { /* الصوت اختياري */ }
    hornNodes = null;
    hornGain = null;
  }
  function horn() {
    const nowMs = Date.now();
    if (nowMs - hornLastAt < 180) return; /* ضغطات أسرع من الهورن نفسه لا تتراكم */
    hornLastAt = nowMs;
    hornStart();
    setTimeout(hornStop, 380); /* ضغطة قصيرة واحدة */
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

  /* مفتوح الآن؟ علم isOpen وساعات العمل بتوقيت العراق (HH:MM، وقد تعبر منتصف الليل) */
  function baghdadMinutes(now = new Date()) {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
      }).formatToParts(now);
      return Number(parts.find((x) => x.type === 'hour')?.value || 0) * 60
        + Number(parts.find((x) => x.type === 'minute')?.value || 0);
    } catch { return (now.getUTCHours() * 60 + now.getUTCMinutes() + 180) % 1440; }
  }
  function isOpenNow(e) {
    if (!e || e.active === false) return false;
    if (typeof e.isOpenNow === 'boolean' && e.openTime && e.closeTime) {
      // قيمة الخادم طازجة عند التحميل؛ بعدها نحسب محلياً بتوقيت بغداد
    }
    if (e.isOpen === false) return false;
    const { openTime, closeTime } = e;
    if (!openTime || !closeTime || openTime === closeTime) return e.isOpen !== false;
    const cur = baghdadMinutes();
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
        || 'حُظر حسابك من إدارة وصلني. تواصل مع الدعم للاستفسار.';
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

  /* ---------- دعم واتساب والروابط القانونية (زبون/سائق/تاجر) ----------
   * الرقم الافتراضي 07800546064، ويحلّ محله رقم الإدارة من
   * GET /api/public-settings فور وصوله. الرابط دائماً بصيغة دولية
   * https://wa.me/9647xxxxxxxx بينما يظهر الرقم محلياً 07xxxxxxxxx. */
  const DEFAULT_SUPPORT_WHATSAPP = '07800546064';
  function whatsappParts(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    if (!digits) digits = DEFAULT_SUPPORT_WHATSAPP;
    let intl = digits;
    if (digits.startsWith('0')) intl = '964' + digits.slice(1);
    const local = intl.startsWith('964') && intl.length === 13
      ? '0' + intl.slice(3) : digits;
    return { local, url: 'https://wa.me/' + intl };
  }
  function normalizePublicSettings(raw) {
    const s = raw && typeof raw === 'object' ? raw : {};
    const wa = whatsappParts(s.supportWhatsapp);
    return {
      supportWhatsapp: wa.local,
      whatsappUrl: wa.url,
      supportEmail: String(s.supportEmail || '').trim(),
      privacyEmail: String(s.privacyEmail || '').trim(),
    };
  }
  let publicSettingsCache = null;
  let publicSettingsAt = 0;
  let publicSettingsPromise = null;
  async function loadPublicSettings(force = false) {
    if (publicSettingsCache && !force && Date.now() - publicSettingsAt < 60000) {
      return publicSettingsCache;
    }
    if (publicSettingsPromise && !force) return publicSettingsPromise;
    publicSettingsPromise = api('/api/public-settings')
      .then((data) => {
        publicSettingsCache = normalizePublicSettings(data.settings || data);
        publicSettingsAt = Date.now();
        return publicSettingsCache;
      })
      .catch(() => normalizePublicSettings(null)) // الافتراضي يبقى ظاهراً عند انقطاع الشبكة
      .finally(() => { publicSettingsPromise = null; });
    return publicSettingsPromise;
  }
  /* تحديث أي روابط واتساب ثابتة في الصفحة (القوائم الجانبية) بالرقم المضبوط */
  function hydrateSupportLinks(root = document) {
    return loadPublicSettings().then((s) => {
      root.querySelectorAll('[data-support-whatsapp]').forEach((a) => {
        a.href = s.whatsappUrl;
        a.target = '_blank';
        a.rel = 'noopener';
      });
      root.querySelectorAll('[data-support-whatsapp-number]').forEach((el) => {
        el.textContent = s.supportWhatsapp;
      });
      return s;
    });
  }
  function legalLinksHtml() {
    return `<div class="card legal-links-card"><h3>${icon('doc')} الشروط والسياسات</h3>
      <a class="legal-link" href="/terms.html">${icon('doc')}<span>شروط الاستخدام</span><span class="chev">${icon('back')}</span></a>
      <a class="legal-link" href="/cancellation.html">${icon('refresh')}<span>سياسة الإلغاء والاسترداد</span><span class="chev">${icon('back')}</span></a>
      <a class="legal-link" href="/privacy.html">${icon('shield')}<span>سياسة الخصوصية</span><span class="chev">${icon('back')}</span></a>
    </div>`;
  }
  /* بطاقة تواصل الدعم: زر واتساب ظاهر بالرقم، وبريد الدعم/الخصوصية إن ضُبطا */
  function supportContactHtml(settings, { legal = true } = {}) {
    const s = normalizePublicSettings(settings);
    return `<div class="card support-contact-card"><h3>${icon('headset')} دعم وصلني</h3>
      <p class="muted small" style="line-height:1.8;margin-bottom:12px">راسلنا واتساب لأي استفسار عن مشوار أو طلب أو حسابك، وسنرد عليك من رقم الدعم الرسمي.</p>
      <a class="btn btn-whatsapp" data-support-whatsapp href="${esc(s.whatsappUrl)}" target="_blank" rel="noopener">
        ${icon('chat')}<span>واتساب الدعم</span><b class="num" data-support-whatsapp-number>${esc(s.supportWhatsapp)}</b></a>
      ${s.supportEmail ? `<p class="support-email-line">بريد الدعم:
        <a href="mailto:${esc(s.supportEmail)}"><b class="num">${esc(s.supportEmail)}</b></a></p>` : ''}
      ${s.privacyEmail ? `<p class="support-email-line">بريد الخصوصية:
        <a href="mailto:${esc(s.privacyEmail)}"><b class="num">${esc(s.privacyEmail)}</b></a></p>` : ''}
    </div>${legal ? legalLinksHtml() : ''}`;
  }
  /* يرسم البطاقة فوراً بالافتراضي ثم يحدّثها بإعدادات الإدارة عند وصولها */
  function mountSupportContact(el, opts) {
    if (!el) return Promise.resolve(null);
    el.innerHTML = supportContactHtml(publicSettingsCache, opts);
    return loadPublicSettings().then((s) => {
      if (el.isConnected) el.innerHTML = supportContactHtml(s, opts);
      return s;
    });
  }

  /* ---------- صورة من الاستوديو: تصغير وضغط على الجهاز ثم رفع ---------- */
  function compressImageFile(file, maxDim = 1200, quality = 0.82) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(jpeg|png|webp|heic|heif)$/.test(file.type || '')) {
        // بعض الهواتف لا تعلن نوع HEIC بدقة؛ نجرّب فكّها كصورة رغم ذلك
        if (!file || !(file.type || '').startsWith('image/')) {
          reject(new Error('اختر صورة من الاستوديو')); return;
        }
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const scale = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * scale));
          const h = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          URL.revokeObjectURL(url);
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch (e) { URL.revokeObjectURL(url); reject(new Error('تعذّرت معالجة الصورة، جرّب صورة أخرى')); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('تعذّرت قراءة الصورة، جرّب صورة JPG أو PNG')); };
      img.src = url;
    });
  }
  async function uploadImageFile(file, token) {
    const dataUrl = await compressImageFile(file);
    const data = await api('/api/uploads/image', { method: 'POST', body: { dataUrl }, token });
    return data.url;
  }
  /* حقل صورة كامل: زر استوديو + معاينة + تغيير/حذف + رابط اختياري ثانوي.
     القيمة النهائية في input مخفي [data-ef=key] ليلتقطها نموذج الإدارة. */
  function imageFieldHtml(key, label, value) {
    const v = value || '';
    return `<div class="field span-2 image-field" data-image-field="${esc(key)}">
      <label>${esc(label || 'الصورة')}</label>
      <div class="image-picker">
        <span class="image-preview">${v
          ? `<img src="${esc(v)}" alt="" data-image-preview>`
          : `<span class="image-preview-empty" data-image-empty>${icon('image')}</span><img alt="" data-image-preview class="hidden">`}</span>
        <span class="image-picker-actions">
          <label class="btn btn-primary btn-sm image-pick-btn">${icon('image')} اختيار صورة من الاستوديو
            <input type="file" accept="image/*" data-image-file class="hidden"></label>
          <button class="btn btn-ghost btn-sm ${v ? '' : 'hidden'}" type="button" data-image-remove>${icon('trash')} حذف الصورة</button>
          <span class="small muted" data-image-note>من معرض هاتفك — تُصغَّر وتُضغط تلقائياً قبل الرفع</span>
        </span>
      </div>
      <input type="hidden" data-ef="${esc(key)}" value="${esc(v)}">
      <input class="input ltr image-url-input" type="url" data-image-url placeholder="أو رابط صورة (اختياري)" value="${v && !v.startsWith('/uploads/') ? esc(v) : ''}">
    </div>`;
  }
  function bindImageFields(root, tokenFn) {
    root.querySelectorAll('[data-image-field]').forEach((wrap) => {
      const hidden = wrap.querySelector('[data-ef]');
      const fileEl = wrap.querySelector('[data-image-file]');
      const preview = wrap.querySelector('[data-image-preview]');
      const empty = wrap.querySelector('[data-image-empty]');
      const removeBtn = wrap.querySelector('[data-image-remove]');
      const urlEl = wrap.querySelector('[data-image-url]');
      const note = wrap.querySelector('[data-image-note]');
      const show = (url) => {
        hidden.value = url || '';
        if (url) {
          preview.src = url; preview.classList.remove('hidden');
          if (empty) empty.classList.add('hidden');
          removeBtn.classList.remove('hidden');
        } else {
          preview.removeAttribute('src'); preview.classList.add('hidden');
          if (empty) empty.classList.remove('hidden');
          removeBtn.classList.add('hidden');
        }
      };
      fileEl.addEventListener('change', async () => {
        const file = fileEl.files && fileEl.files[0];
        fileEl.value = '';
        if (!file) return;
        note.textContent = 'جارٍ تصغير الصورة ورفعها…';
        try {
          const localPreview = await compressImageFile(file, 480, 0.7).catch(() => null);
          if (localPreview) show(localPreview);
          const url = await uploadImageFile(file, tokenFn());
          show(url);
          urlEl.value = '';
          note.textContent = 'رُفعت الصورة من الاستوديو بنجاح';
          toast('رُفعت الصورة من الاستوديو');
        } catch (e) {
          show(hidden.value && !hidden.value.startsWith('data:') ? hidden.value : '');
          note.textContent = 'من معرض هاتفك — تُصغَّر وتُضغط تلقائياً قبل الرفع';
          toast(e.message);
        }
      });
      removeBtn.addEventListener('click', () => { show(''); urlEl.value = ''; });
      urlEl.addEventListener('input', () => show(urlEl.value.trim()));
    });
  }

  /* صورة من رابط الإدارة مع بديل أيقونة عند غيابها/فشلها — بلا صور وهمية */
  function thumbHtml(url, iconName, cls = '') {
    if (!url) return `<span class="thumb thumb-empty ${cls}">${icon(iconName)}</span>`;
    return `<span class="thumb ${cls}"><img src="${esc(url)}" alt="" loading="lazy"
      onerror="this.parentNode.classList.add('thumb-empty');this.remove()"></span>`;
  }

  /* ---------- تحقق OTP برقم الهاتف (راكب/سائق) ----------
   * الكود يولّده مزود الرسائل ويرسله SMS/واتساب؛ الواجهة تطلب الإرسال
   * وتجمع الكود فقط، ولا تعرف أي كود مسبقاً ولا تعرضه. */
  const otpChannelLabel = (channel) => (channel === 'whatsapp' ? 'واتساب' : 'رسالة SMS');
  function createOtpController({ role, purpose, getPhone, box, codeInput, note, resendBtn, onError }) {
    let verificationId = null;
    let sentPhone = null;
    let countdown = 0;
    let timer = null;
    function renderResend() {
      if (!resendBtn) return;
      resendBtn.disabled = countdown > 0;
      resendBtn.textContent = countdown > 0
        ? `إعادة إرسال الكود بعد ${fmtNum(countdown)} ثانية`
        : 'إعادة إرسال الكود';
    }
    function startCountdown(sec) {
      countdown = Math.max(0, Math.round(sec) || 0);
      clearInterval(timer);
      renderResend();
      if (!countdown) return;
      timer = setInterval(() => {
        countdown--;
        if (countdown <= 0) { countdown = 0; clearInterval(timer); }
        renderResend();
      }, 1000);
    }
    async function send() {
      const phone = getPhone();
      try {
        const data = await api('/api/auth/otp/request', {
          method: 'POST', body: { role, phone, purpose },
        });
        verificationId = data.verificationId;
        sentPhone = phone;
        if (box) box.classList.remove('hidden');
        if (note) {
          note.textContent = `أرسلنا كوداً من ٦ أرقام عبر ${otpChannelLabel(data.channel)} إلى ${phone}. أدخله هنا لإكمال العملية.`;
        }
        if (codeInput) { codeInput.value = ''; codeInput.focus(); }
        startCountdown(data.resendAfterSec || 60);
        return data;
      } catch (e) {
        if (e.data && e.data.resendAfterSec) startCountdown(e.data.resendAfterSec);
        throw e;
      }
    }
    function reset() {
      verificationId = null;
      sentPhone = null;
      countdown = 0;
      clearInterval(timer);
      if (box) box.classList.add('hidden');
      if (codeInput) codeInput.value = '';
      renderResend();
    }
    if (resendBtn) {
      resendBtn.addEventListener('click', async () => {
        if (countdown > 0) return;
        resendBtn.disabled = true;
        try { await send(); toast('أُرسل كود جديد'); }
        catch (e) { if (onError) onError(e); else toast(e.message); renderResend(); }
      });
    }
    if (codeInput) {
      codeInput.addEventListener('input', () => {
        codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
      });
    }
    return {
      send, reset,
      hasCodeFor: (phone) => Boolean(verificationId && sentPhone === phone),
      payload: () => ({ verificationId, otpCode: codeInput ? codeInput.value.trim() : '' }),
      get verificationId() { return verificationId; },
    };
  }

  /* ---------- إضافة التطبيق إلى الشاشة الرئيسية (آيفون أولاً) ---------- */
  function bindInstallGuide({ appName, icon, colorDesc, buttonSelector }) {
    let deferredInstall = null;
    const isStandalone = () => window.navigator.standalone === true
      || window.matchMedia('(display-mode: standalone)').matches;
    const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    function refresh() {
      document.querySelectorAll(buttonSelector)
        .forEach((el) => el.classList.toggle('hidden', isStandalone()));
    }
    let modal = document.getElementById('installGuideModal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'installGuideModal';
      modal.className = 'modal-wrap';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-label', `إضافة ${appName} إلى الشاشة الرئيسية`);
      modal.innerHTML = `
        <div class="modal">
          <div class="sheet-handle"></div>
          <div class="install-head">
            <img src="${icon}" alt="" width="64" height="64">
            <div><h2>${appName} على شاشتك</h2>
            <p class="sub">أيقونة ${colorDesc} مختلفة عن باقي تطبيقات وصلني، تفتح ${appName} مباشرة بملء الشاشة.</p></div>
          </div>
          <ol class="install-steps" id="installGuideStepsIos">
            <li>تأكد أنك فتحت هذه الصفحة في متصفح <b>Safari</b> على آيفونك.</li>
            <li>اضغط زر <b>المشاركة</b> أسفل الشاشة (مربع يخرج منه سهم للأعلى).</li>
            <li>مرّر القائمة واضغط <b>«إضافة إلى الشاشة الرئيسية»</b>.</li>
            <li>اترك الاسم <b>«${appName}»</b> واضغط <b>«إضافة»</b> أعلى الشاشة.</li>
            <li>افتح الأيقونة الجديدة من شاشتك وسجّل دخولك مرة واحدة؛ ستبقى جلستك محفوظة داخلها.</li>
          </ol>
          <p class="small muted hidden" id="installGuideNote" style="line-height:1.8;margin-top:12px"></p>
          <div style="display:flex;gap:10px;margin-top:16px">
            <button id="btnInstallGuideClose" class="btn btn-primary" type="button">فهمت</button>
          </div>
        </div>`;
      document.body.appendChild(modal);
      modal.querySelector('#btnInstallGuideClose')
        .addEventListener('click', () => modal.classList.remove('on'));
      modal.addEventListener('click', (e) => { if (e.target === modal) modal.classList.remove('on'); });
    }
    async function open() {
      if (deferredInstall) {
        deferredInstall.prompt();
        try { await deferredInstall.userChoice; } catch { /* أغلق المستخدم */ }
        deferredInstall = null;
        refresh();
        return;
      }
      const ios = isIos();
      modal.querySelector('#installGuideStepsIos').classList.toggle('hidden', !ios);
      const note = modal.querySelector('#installGuideNote');
      if (ios) {
        const inApp = /FBAN|FBAV|Instagram|Line\/|Twitter|WhatsApp/.test(navigator.userAgent);
        note.textContent = inApp
          ? 'تنبيه: أنت داخل متصفح تطبيق آخر. انسخ رابط هذه الصفحة وافتحه في Safari أولاً، ثم اتبع الخطوات.'
          : 'ملاحظة: تسجيل الدخول داخل الأيقونة الجديدة منفصل عن Safari، سجّل دخولك فيها مرة واحدة وستبقى جلستك محفوظة.';
      } else {
        note.textContent = `على أندرويد: افتح قائمة المتصفح (النقاط الثلاث) واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»، وستظهر أيقونة «${appName}» ${colorDesc}.`;
      }
      note.classList.remove('hidden');
      modal.classList.add('on');
    }
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
    window.addEventListener('appinstalled', refresh);
    document.querySelectorAll(buttonSelector)
      .forEach((el) => el.addEventListener('click', open));
    refresh();
  }


  /* ---------- صوت التنبيه: نغمة متكررة قوية حتى إيقافها ---------- */
  let audioUnlocked = false;
  function ensureAudio() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
      return audioCtx;
    } catch { return null; }
  }
  document.addEventListener('pointerdown', () => {
    const ctx = ensureAudio();
    if (ctx) ctx.resume().then(() => { audioUnlocked = ctx.state === 'running'; }).catch(() => {});
  }, { passive: true });

  /* v164 نغمة طلب التوقف 4 باعتماد علي */
  const STOP_RING_SRC = 'data:audio/wav;base64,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';
  function createStopRingtone() {
    let timer = null; let audio = null; let ringing = false;
    function burst() {
      if (!ringing) return;
      try { audio = audio || new Audio(STOP_RING_SRC); audio.currentTime = 0; const p = audio.play(); if (p && p.catch) p.catch(() => {}); } catch {}
      if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    }
    return {
      start() { if (ringing) return; ringing = true; burst(); timer = setInterval(burst, 2500); },
      stop() { ringing = false; clearInterval(timer); timer = null; if (audio) { try { audio.pause(); } catch {} } },
    };
  }
  function createAlertRingtone(opts = {}) {
    let timer = null; let muted = false; let ringing = false; const activeNodes = new Set();
    function burst() {
      if (!ringing || muted) return;
      const ctx = ensureAudio();
      if (!ctx || ctx.state !== 'running') {
        if (opts.onBlocked) opts.onBlocked();
      } else {
        audioUnlocked = true;
        /* v130: نغمات قابلة للتخصيص — التاجر بيانو (نغمة 11 المعتمدة) */
        const notes = opts.notes || [988, 1319, 988, 1568];
        const step = opts.step || 0.22;
        notes.forEach((freq, i) => {
          const o = ctx.createOscillator(); const g = ctx.createGain();
          o.type = 'triangle'; o.frequency.value = freq;
          const t0 = ctx.currentTime + i * step;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.exponentialRampToValueAtTime(0.5, t0 + 0.03);
          g.gain.exponentialRampToValueAtTime(0.0001, t0 + step + 0.25);
          o.connect(g).connect(ctx.destination);
          activeNodes.add(o); activeNodes.add(g);
          o.onended = () => { activeNodes.delete(o); activeNodes.delete(g); };
          o.start(t0); o.stop(t0 + step + 0.3);
        });
      }
      if (navigator.vibrate) navigator.vibrate([350, 120, 350, 120, 500]);
    }
    return {
      start() {
        if (ringing) return;
        ringing = true; muted = false;
        burst();
        timer = setInterval(burst, opts.interval || 1800);
      },
      stop() {
        ringing = false; muted = false;
        clearInterval(timer); timer = null;
        /* إسكات النغمات المجدولة فوراً عند الإجابة، لا انتظار انتهاء الدفعة */
        activeNodes.forEach((node) => {
          try { if (node.stop) node.stop(); } catch { /* منتهية */ }
          try { node.disconnect(); } catch { /* مفصولة */ }
        });
        activeNodes.clear();
        if (navigator.vibrate) navigator.vibrate(0);
      },
      toggleMute() {
        muted = !muted;
        if (muted && navigator.vibrate) navigator.vibrate(0);
        if (!muted) burst();
        return muted;
      },
      get ringing() { return ringing; },
      get muted() { return muted; },
      get blocked() { return !audioUnlocked && (!audioCtx || audioCtx.state !== 'running'); },
    };
  }

  /* ---------- مكالمة صوتية داخل التطبيق (WebRTC) ----------
     الإشارة عبر Socket.io، والخادم يتحقق أن الطرفين طرفا مشوار/طلب نشط.
     لا أرقام هاتف تظهر في المكالمة. STUN عام فقط؛ على الشبكات الصارمة قد
     يفشل الاتصال فنعرض رسالة صادقة وبديل الاتصال الهاتفي. */
  function createVoiceCall(opts = {}) {
    const getSocket = opts.getSocket || (() => null);
    const ring = createAlertRingtone();
    let pc = null; let localStream = null; let remoteAudio = null;
    let state = 'idle'; let ctx = null; let callId = null;
    let pendingOffer = null; let pendingIce = [];
    let startedAt = 0; let timerInt = null; let mutedMic = false;
    let isCaller = false; let iceRestartTried = false; let connectTimer = null;
    let statsInt = null; let lastAudioBytes = 0; let audioHeard = false;
    let iceServersCache = null; let remoteStream = null;
    let offerSent = false; const outgoingIce = [];
    let overlay = null; let els = {}; let miniBar = null; let miniEls = {};
    let minimized = false; let currentStatus = ''; let wakeLock = null;
    let backgroundedDuringCall = false; let unlockNodes = null;
    function ensureOverlay() {
      if (overlay) return overlay;
      overlay = document.createElement('div');
      overlay.className = 'call-overlay hidden';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-label', 'مكالمة داخل التطبيق');
      overlay.innerHTML = `
        <div class="call-card">
          <div class="call-avatar" data-call-avatar>؟</div>
          <div class="call-name" data-call-name>—</div>
          <div class="call-status" data-call-status>—</div>
          <div class="call-timer num hidden" data-call-timer>00:00</div>
          <p class="call-note hidden" data-call-note></p>
          <button type="button" class="call-sound hidden" data-call-sound>${icon('phone')}<span>اضغط لتشغيل الصوت</span></button>
          <div class="call-actions">
            <button type="button" class="call-btn call-accept hidden" data-call-accept aria-label="قبول المكالمة">${icon('phone')}<span>قبول</span></button>
            <button type="button" class="call-btn call-mute hidden" data-call-mute aria-label="كتم المايك">${icon('mic')}<span data-call-mute-label>كتم</span></button>
            <button type="button" class="call-btn call-minimize hidden" data-call-minimize aria-label="تصغير المكالمة">${icon('chevD')}<span>تصغير</span></button>
            <button type="button" class="call-btn call-end" data-call-end aria-label="إنهاء المكالمة">${icon('phone')}<span data-call-end-label>إنهاء</span></button>
          </div>
          <a class="call-fallback hidden" data-call-fallback href="#">الاتصال الهاتفي بدلاً من ذلك</a>
        </div>`;
      document.body.appendChild(overlay);
      els = {
        avatar: overlay.querySelector('[data-call-avatar]'),
        name: overlay.querySelector('[data-call-name]'),
        status: overlay.querySelector('[data-call-status]'),
        timer: overlay.querySelector('[data-call-timer]'),
        note: overlay.querySelector('[data-call-note]'),
        accept: overlay.querySelector('[data-call-accept]'),
        mute: overlay.querySelector('[data-call-mute]'),
        end: overlay.querySelector('[data-call-end]'),
        endLabel: overlay.querySelector('[data-call-end-label]'),
        fallback: overlay.querySelector('[data-call-fallback]'),
        sound: overlay.querySelector('[data-call-sound]'),
        minimize: overlay.querySelector('[data-call-minimize]'),
      };
      els.sound.addEventListener('click', () => { unlockCallAudio(); playRemote(true); });
      els.accept.addEventListener('click', acceptIncoming);
      els.end.addEventListener('click', () => endCall(true));
      els.mute.addEventListener('click', toggleMute);
      els.minimize.addEventListener('click', minimizeCall);
      /* الضغط خارج البطاقة يصغّر المكالمة ولا ينهيها */
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay && state !== 'incoming') minimizeCall();
      });
      return overlay;
    }
    function ensureMiniBar() {
      if (miniBar) return miniBar;
      miniBar = document.createElement('div');
      miniBar.className = 'call-mini hidden';
      miniBar.setAttribute('role', 'status');
      miniBar.setAttribute('aria-label', 'مكالمة جارية مصغّرة');
      miniBar.innerHTML = `
        <button type="button" class="call-mini-main" data-call-mini-open aria-label="فتح شاشة المكالمة">
          <span class="call-mini-icon">${icon('phone')}</span>
          <span class="call-mini-text"><b data-call-mini-name>—</b><small data-call-mini-status>مكالمة جارية</small></span>
          <span class="call-mini-timer num" data-call-mini-timer>00:00</span>
        </button>
        <button type="button" class="call-mini-btn call-mini-mute" data-call-mini-mute aria-label="كتم المايك">${icon('mic')}</button>
        <button type="button" class="call-mini-btn call-mini-end" data-call-mini-end aria-label="إنهاء المكالمة">${icon('phone')}</button>`;
      document.body.appendChild(miniBar);
      miniEls = {
        open: miniBar.querySelector('[data-call-mini-open]'),
        name: miniBar.querySelector('[data-call-mini-name]'),
        status: miniBar.querySelector('[data-call-mini-status]'),
        timer: miniBar.querySelector('[data-call-mini-timer]'),
        mute: miniBar.querySelector('[data-call-mini-mute]'),
        end: miniBar.querySelector('[data-call-mini-end]'),
      };
      miniEls.open.addEventListener('click', restoreCall);
      miniEls.mute.addEventListener('click', (e) => { e.stopPropagation(); toggleMute(); });
      miniEls.end.addEventListener('click', (e) => { e.stopPropagation(); endCall(true); });
      return miniBar;
    }
    function callDurationText() {
      if (!startedAt || state !== 'active') return '00:00';
      const sec = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
      return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
    }
    function syncMuteUi() {
      ensureOverlay(); ensureMiniBar();
      els.mute.classList.toggle('on', mutedMic);
      const label = els.mute.querySelector('[data-call-mute-label]');
      if (label) label.textContent = mutedMic ? 'إلغاء الكتم' : 'كتم';
      miniEls.mute.classList.toggle('on', mutedMic);
      miniEls.mute.setAttribute('aria-label', mutedMic ? 'إلغاء كتم المايك' : 'كتم المايك');
    }
    function toggleMute() {
      mutedMic = !mutedMic;
      if (localStream) localStream.getAudioTracks().forEach((t) => { t.enabled = !mutedMic; });
      syncMuteUi();
    }
    function minimizeCall() {
      if (state === 'idle' || state === 'incoming') return;
      minimized = true;
      render(currentStatus);
    }
    function restoreCall() {
      if (state === 'idle') return;
      minimized = false;
      render(currentStatus);
      unlockCallAudio();
    }
    function render(statusText) {
      ensureOverlay(); ensureMiniBar();
      if (typeof statusText === 'string') currentStatus = statusText;
      if (state === 'idle' || state === 'incoming') minimized = false;
      const peerName = (ctx && ctx.peerName) || 'الطرف الآخر';
      overlay.classList.toggle('hidden', state === 'idle' || minimized);
      miniBar.classList.toggle('hidden', state === 'idle' || !minimized);
      document.body.classList.toggle('call-minimized', state !== 'idle' && minimized);
      els.name.textContent = peerName;
      els.avatar.textContent = peerName.trim().charAt(0);
      els.status.textContent = currentStatus || '';
      els.accept.classList.toggle('hidden', state !== 'incoming');
      els.mute.classList.toggle('hidden', state !== 'active');
      els.minimize.classList.toggle('hidden', !['calling', 'connecting', 'active'].includes(state));
      els.timer.classList.toggle('hidden', state !== 'active');
      els.timer.textContent = callDurationText();
      els.endLabel.textContent = state === 'incoming' ? 'رفض' : 'إنهاء';
      const fb = ctx && ctx.fallbackPhone;
      els.fallback.classList.toggle('hidden', !fb);
      if (fb) els.fallback.href = 'tel:' + fb;
      miniEls.name.textContent = peerName;
      miniEls.status.textContent = state === 'active' ? 'مكالمة جارية' : (currentStatus || 'جارٍ الاتصال…');
      miniEls.timer.textContent = callDurationText();
      miniEls.timer.classList.toggle('hidden', state !== 'active');
      miniEls.mute.classList.toggle('hidden', state !== 'active');
      syncMuteUi();
      updateMediaSession();
    }
    function setNote(text) {
      ensureOverlay();
      els.note.textContent = text || '';
      els.note.classList.toggle('hidden', !text);
    }
    /* عنصر الصوت البعيد يُنشأ ويُفتح داخل لمسة المستخدم (الاتصال/القبول)
       لا عند وصول المسار — iOS يرفض play() خارج لمسة فيصمت الطرف الآخر
       رغم نجاح الاتصال، وهذا كان سبب «أجاب ولا صوت». */
    function ensureRemoteAudio() {
      if (remoteAudio) return remoteAudio;
      remoteAudio = document.createElement('audio');
      remoteAudio.autoplay = true;
      remoteAudio.playsInline = true;
      remoteAudio.setAttribute('playsinline', '');
      remoteAudio.setAttribute('webkit-playsinline', '');
      remoteAudio.muted = false; remoteAudio.volume = 1;
      remoteAudio.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;bottom:0;inset-inline-start:0';
      remoteAudio.addEventListener('pause', () => {
        if (state === 'active' && remoteStream && document.visibilityState === 'visible') {
          setTimeout(() => { if (state === 'active' && remoteAudio && remoteAudio.paused) playRemote(false); }, 350);
        }
      });
      document.body.appendChild(remoteAudio);
      return remoteAudio;
    }
    function unlockCallAudio() {
      ensureRemoteAudio();
      const actx = ensureAudio();
      if (actx && actx.state === 'suspended') actx.resume().catch(() => {});
      if (remoteStream) {
        if (remoteAudio.srcObject !== remoteStream) remoteAudio.srcObject = remoteStream;
        playRemote(false);
        return;
      }
      /* تشغيل مسار صامت حقيقي داخل لمسة الاتصال/القبول يفتح عنصر الصوت
         على آيفون، فعند وصول صوت الطرف الآخر يبدأ مباشرة بلا زر إضافي.
         تشغيل عنصر فارغ وحده كان يُرفض أو يُوقف فيبقى الصوت صامتاً. */
      try {
        if (actx && !unlockNodes) {
          const dest = actx.createMediaStreamDestination();
          const osc = actx.createOscillator(); const gain = actx.createGain();
          gain.gain.value = 0;
          osc.connect(gain).connect(dest); osc.start();
          unlockNodes = { osc, gain, stream: dest.stream };
        }
        if (unlockNodes && remoteAudio.srcObject !== unlockNodes.stream) {
          remoteAudio.srcObject = unlockNodes.stream;
        }
      } catch { /* يبقى زر تشغيل الصوت احتياطاً صادقاً */ }
      remoteAudio.muted = false; remoteAudio.volume = 1;
      remoteAudio.play().catch(() => {});
    }
    function stopUnlockStream() {
      if (!unlockNodes) return;
      try { unlockNodes.osc.stop(); } catch { /* منتهية */ }
      try { unlockNodes.osc.disconnect(); unlockNodes.gain.disconnect(); } catch { /* مفصولة */ }
      unlockNodes = null;
    }
    function updateMediaSession() {
      try {
        if (!('mediaSession' in navigator)) return;
        if (state === 'idle') {
          navigator.mediaSession.metadata = null;
          navigator.mediaSession.playbackState = 'none';
          return;
        }
        if (typeof MediaMetadata !== 'undefined') {
          navigator.mediaSession.metadata = new MediaMetadata({
            title: (ctx && ctx.peerName) || 'مكالمة وصلني',
            artist: 'مكالمة صوتية داخل وصلني',
            album: 'وصلني',
          });
        }
        navigator.mediaSession.playbackState = state === 'active' ? 'playing' : 'paused';
        const handlers = {
          play: () => { unlockCallAudio(); playRemote(false); },
          pause: () => { unlockCallAudio(); playRemote(false); },
          hangup: () => endCall(true),
        };
        Object.entries(handlers).forEach(([action, handler]) => {
          try { navigator.mediaSession.setActionHandler(action, handler); } catch { /* إجراء غير مدعوم */ }
        });
      } catch { /* Media Session اختيارية */ }
    }
    async function requestWakeLock() {
      try {
        if (state === 'idle' || document.visibilityState !== 'visible') return;
        if (!wakeLock && navigator.wakeLock && navigator.wakeLock.request) {
          wakeLock = await navigator.wakeLock.request('screen');
          wakeLock.addEventListener('release', () => { wakeLock = null; });
        }
      } catch { wakeLock = null; }
    }
    function releaseWakeLock() {
      if (wakeLock) { try { wakeLock.release(); } catch { /* محرّر */ } wakeLock = null; }
    }
    function resumeCallAudioAfterReturn() {
      if (state === 'idle') return;
      const wasBackgrounded = backgroundedDuringCall;
      backgroundedDuringCall = false;
      unlockCallAudio();
      if (localStream) localStream.getAudioTracks().forEach((t) => { t.enabled = !mutedMic; });
      if (remoteStream) playRemote(false);
      requestWakeLock();
      if (wasBackgrounded && ['calling', 'connecting', 'active'].includes(state)) {
        render(state === 'active' ? 'المكالمة ما تزال قائمة' : currentStatus);
        if (state === 'active') {
          setTimeout(() => { if (state === 'active') render('مكالمة جارية'); }, 2500);
        }
      } else {
        render(currentStatus);
      }
      if (pc && pc.connectionState === 'disconnected') tryIceRestart();
    }
    /* الخروج من التطبيق أو تبديل التطبيقات لا ينهي المكالمة من طرفنا:
       لا نوقف المسارات ولا نغلق الاتصال عند إخفاء الصفحة، ونستأنف الصوت فور العودة. */
    document.addEventListener('visibilitychange', () => {
      if (state === 'idle') return;
      if (document.visibilityState === 'hidden') {
        backgroundedDuringCall = true;
        if (remoteStream) playRemote(false);
      } else {
        resumeCallAudioAfterReturn();
      }
    });
    window.addEventListener('pagehide', () => {
      if (state !== 'idle') backgroundedDuringCall = true;
    });
    window.addEventListener('pageshow', resumeCallAudioAfterReturn);
    window.addEventListener('focus', resumeCallAudioAfterReturn);
    window.addEventListener('online', resumeCallAudioAfterReturn);
    function playRemote(fromTap) {
      const el = ensureRemoteAudio();
      if (remoteStream && el.srcObject !== remoteStream) el.srcObject = remoteStream;
      el.muted = false; el.volume = 1;
      const p = el.play();
      if (p && p.catch) p.catch(() => {
        /* التشغيل التلقائي مرفوض: زر واضح يضغطه المستخدم فيعمل الصوت */
        ensureOverlay();
        els.sound.classList.remove('hidden');
        if (document.visibilityState === 'visible' && minimized) minimized = false;
        render('اضغط لتشغيل الصوت');
        if (fromTap) setNote('إن بقي الصوت صامتاً ارفع صوت الهاتف وتأكد أنه ليس على الصامت، أو استخدم الاتصال الهاتفي.');
      });
      if (p && p.then) p.then(() => {
        ensureOverlay(); els.sound.classList.add('hidden');
      }).catch(() => {});
    }
    async function loadIceServers() {
      if (iceServersCache) return iceServersCache;
      const fallback = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
      ];
      try {
        const token = opts.getToken ? opts.getToken() : null;
        const data = await Promise.race([
          api('/api/call/ice-servers', { token }),
          new Promise((resolve) => setTimeout(() => resolve(null), 4000)),
        ]);
        if (data && Array.isArray(data.iceServers) && data.iceServers.length) {
          iceServersCache = data.iceServers;
          return iceServersCache;
        }
      } catch { /* STUN احتياطي */ }
      return fallback;
    }
    function emitSignal(type, data = {}, onAck) {
      const s = getSocket();
      if (!s || !ctx) { if (onAck) onAck({ ok: false, error: 'الاتصال بالخادم غير جاهز' }); return; }
      if (onAck) s.emit('call:signal', { kind: ctx.kind, id: ctx.id, callId, type, ...data }, onAck);
      else s.emit('call:signal', { kind: ctx.kind, id: ctx.id, callId, type, ...data });
    }
    function cleanup() {
      ring.stop();
      clearInterval(timerInt); timerInt = null;
      clearInterval(statsInt); statsInt = null;
      clearTimeout(connectTimer); connectTimer = null;
      remoteStream = null; audioHeard = false; lastAudioBytes = 0; iceRestartTried = false;
      if (pc) { try { pc.close(); } catch { /* مغلقة */ } pc = null; }
      if (localStream) { localStream.getTracks().forEach((t) => t.stop()); localStream = null; }
      stopUnlockStream();
      if (remoteAudio) { remoteAudio.srcObject = null; remoteAudio.remove(); remoteAudio = null; }
      pendingOffer = null; pendingIce = []; mutedMic = false;
      offerSent = false; outgoingIce.length = 0;
      minimized = false; currentStatus = ''; backgroundedDuringCall = false;
      releaseWakeLock();
      if (overlay) overlay.classList.add('hidden');
      if (miniBar) miniBar.classList.add('hidden');
      document.body.classList.remove('call-minimized');
    }
    function finish(message) {
      cleanup();
      state = 'idle'; ctx = null; callId = null; startedAt = 0;
      render('');
      if (message) toast(message);
      if (opts.onEnd) opts.onEnd();
    }
    function endCall(notifyPeer) {
      if (state === 'idle') return;
      if (notifyPeer) emitSignal(state === 'incoming' ? 'reject' : 'end');
      finish(state === 'active' ? 'انتهت المكالمة' : null);
    }
    /* رسائل مايك عربية واضحة بدل أخطاء المتصفح الخام مثل
       «Could not start audio source» التي ظهرت على أندرويد */
    function micErrorMessage(e) {
      const name = (e && e.name) || '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        return 'إذن المايكروفون غير مفعّل. فعّله من إعدادات الهاتف ← التطبيقات ← وصلني ← الأذونات ← الميكروفون، ثم اضغط الاتصال مجدداً';
      }
      if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
        return 'تعذّر تشغيل المايكروفون. تأكد أن إذن الميكروفون مفعّل من إعدادات التطبيق، وأغلق أي تطبيق آخر يستخدم المايك، ثم حاول مجدداً';
      }
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        return 'لم يُعثر على مايكروفون متاح في هذا الجهاز. جرّب الاتصال الهاتفي بدلاً من ذلك';
      }
      return 'تعذّر بدء المكالمة داخل التطبيق. حاول مجدداً أو استخدم الاتصال الهاتفي';
    }
    async function getMic() {
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        const err = new Error('المكالمات داخل التطبيق تحتاج اتصالاً آمناً HTTPS');
        err.name = 'SecurityError';
        throw err;
      }
      /* قيود متدرجة الاحتياط: بعض أجهزة أندرويد وWebView ترفض
         echoCancellation/noiseSuppression بخطأ NotReadableError
         («Could not start audio source») فننزل لقيود أبسط ثم audio:true.
         رفض الإذن الصريح لا يُعاد تجريبه حتى لا تتكرر النوافذ. */
      const attempts = [
        { audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false },
        { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false },
        { audio: true, video: false },
      ];
      let lastErr = null;
      for (const constraints of attempts) {
        try {
          return await Promise.race([
            navigator.mediaDevices.getUserMedia(constraints),
            new Promise((_, reject) => setTimeout(() => {
              const e = new Error('مهلة الميكروفون'); e.name = 'AbortError'; reject(e);
            }, 15000)),
          ]);
        } catch (e) {
          lastErr = e;
          if (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')) throw e;
        }
      }
      throw lastErr || new Error('تعذّر تشغيل المايكروفون');
    }
    function makePc(iceServers) {
      const peer = new RTCPeerConnection({
        iceServers: iceServers && iceServers.length ? iceServers : [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
        iceCandidatePoolSize: 4,
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      });
      peer.onicecandidate = (e) => {
        if (e.candidate) {
          /* مرشحات المتصل قد تجهز قبل إرسال العرض فتصل الطرف الآخر قبله
             وتُسقَط لجهلها بالمكالمة — تُحجز وتُرسل بعد العرض مباشرة */
          if (isCaller && !offerSent) outgoingIce.push(e.candidate.toJSON());
          else emitSignal('ice', { candidate: e.candidate.toJSON() });
        }
      };
      peer.oniceconnectionstatechange = () => {
        if (!pc || peer !== pc) return;
        if (peer.iceConnectionState === 'failed' && state !== 'idle') {
          if (!tryIceRestart()) {
            setNote('فشل الاتصال الصوتي المباشر على هذه الشبكة — غالباً تحتاج خادم ترحيل TURN لم يُضبط بعد من الإدارة. جرّب شبكة واي فاي أخرى أو الاتصال الهاتفي.');
            minimized = false; render('تعذّر الاتصال الصوتي');
          }
        }
      };
      peer.ontrack = (e) => {
        /* Safari قد لا يملأ e.streams — نبني المسار من المسار الصوتي نفسه */
        remoteStream = (e.streams && e.streams[0]) || new MediaStream([e.track]);
        if (e.track) {
          e.track.enabled = true;
          e.track.onunmute = () => { ring.stop(); playRemote(false); };
        }
        ring.stop(); // فتح الخط يوقف الرنين فوراً
        ensureRemoteAudio();
        remoteAudio.onplaying = () => {
          ensureOverlay(); els.sound.classList.add('hidden'); updateMediaSession();
        };
        playRemote(false);
      };
      peer.onconnectionstatechange = () => {
        if (!pc || peer !== pc) return;
        if (peer.connectionState === 'connected' && state !== 'active') {
          state = 'active'; startedAt = Date.now(); ring.stop();
          clearTimeout(connectTimer); connectTimer = null;
          playRemote(false);
          startAudioStats();
          render('مكالمة جارية');
          requestWakeLock();
          clearInterval(timerInt);
          timerInt = setInterval(() => {
            const text = callDurationText();
            els.timer.textContent = text;
            if (miniEls.timer) miniEls.timer.textContent = text;
          }, 500);
        } else if (peer.connectionState === 'disconnected' && state !== 'idle') {
          render('إعادة الاتصال…');
          setTimeout(() => {
            if (pc === peer && peer.connectionState === 'disconnected') tryIceRestart();
          }, 6000);
        } else if (peer.connectionState === 'failed' && state !== 'idle') {
          if (!tryIceRestart()) {
            setNote('تعذّر إنشاء اتصال صوتي مباشر على هذه الشبكة (قد تحتاج الشبكة خادم TURN). جرّب شبكة أخرى أو الاتصال الهاتفي من شاشة المشوار.');
            minimized = false; render('تعذّر الاتصال الصوتي');
          }
        } else if (peer.connectionState === 'closed' && state !== 'idle') {
          finish(null);
        }
      };
      return peer;
    }
    function startAudioStats() {
      clearInterval(statsInt);
      statsInt = setInterval(async () => {
        if (!pc || state !== 'active') return;
        try {
          const stats = await pc.getStats();
          let bytes = 0;
          stats.forEach((r) => {
            if (r.type === 'inbound-rtp' && (r.kind === 'audio' || r.mediaType === 'audio')) {
              bytes += Number(r.bytesReceived || 0);
            }
          });
          if (bytes > lastAudioBytes + 200) {
            lastAudioBytes = bytes;
            if (!audioHeard) audioHeard = true;
          }
        } catch { /* إحصاءات اختيارية */ }
      }, 2000);
    }
    function tryIceRestart() {
      if (!pc || iceRestartTried || state === 'idle') return false;
      if (!isCaller) {
        /* المتصل به يطلب من المتصل إعادة ICE بدل الاستسلام */
        iceRestartTried = true;
        emitSignal('restart-request');
        armConnectTimeout();
        return true;
      }
      iceRestartTried = true;
      setNote('نعيد محاولة الاتصال الصوتي مرة أخرى…');
      (async () => {
        try {
          const offer = await pc.createOffer({ iceRestart: true, offerToReceiveAudio: true });
          await pc.setLocalDescription(offer);
          emitSignal('offer', { sdp: pc.localDescription, restart: true });
        } catch { /* تبقى الرسالة الصادقة */ }
      })();
      return true;
    }
    function armConnectTimeout() {
      clearTimeout(connectTimer);
      connectTimer = setTimeout(() => {
        if (state === 'connecting' || state === 'calling') {
          if (tryIceRestart()) { armConnectTimeout(); return; }
          setNote('تعذّر توصيل الصوت على هذه الشبكة — غالباً تحتاج خادم ترحيل TURN لم يُضبط بعد من الإدارة. جرّب شبكة أخرى أو الاتصال الهاتفي من شاشة المشوار.');
          minimized = false; render('تعذّر الاتصال الصوتي');
        }
      }, 25000);
    }
    async function start(callCtx) {
      unlockCallAudio(); // داخل لمسة زر الاتصال قبل أي انتظار
      if (state !== 'idle') { toast('عندك مكالمة جارية الآن'); return false; }
      const s = getSocket();
      if (!s || !s.connected) { toast('الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً'); return false; }
      ctx = callCtx; isCaller = true; iceRestartTried = false; audioHeard = false;
      callId = 'call-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      state = 'calling'; minimized = false; startedAt = 0;
      setNote('');
      render('جارٍ الاتصال…');
      try {
        localStream = await getMic();
        localStream.getAudioTracks().forEach((t) => { t.enabled = true; });
        pc = makePc(await loadIceServers());
        localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
        const offer = await pc.createOffer({ offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        const ack = await new Promise((resolve) => {
          let done = false;
          const to = setTimeout(() => { if (!done) { done = true; resolve({ ok: false, error: 'لا رد من الطرف الآخر' }); } }, 45000);
          s.emit('call:signal',
            { kind: ctx.kind, id: ctx.id, callId, type: 'offer', sdp: pc.localDescription },
            (res) => { if (!done) { done = true; clearTimeout(to); resolve(res || { ok: true }); } });
        });
        if (!ack.ok) { const err = new Error(ack.error || 'تعذّر بدء المكالمة'); err.fromServer = true; throw err; }
        offerSent = true;
        while (outgoingIce.length) emitSignal('ice', { candidate: outgoingIce.shift() });
        armConnectTimeout();
        render('بانتظار الرد…');
        return true;
      } catch (e) {
        const msg = e && e.fromServer ? e.message : micErrorMessage(e);
        finish(null);
        toast(msg, 5200);
        return false;
      }
    }
    async function acceptIncoming() {
      ring.stop(); // أول فعل عند الإجابة: تتوقف النغمة فوراً
      unlockCallAudio(); // داخل لمسة زر القبول: هذا ما يسمح بتشغيل الصوت على آيفون
      if (state !== 'incoming' || !pendingOffer) return;
      state = 'connecting';
      render('جارٍ التوصيل…');
      try {
        localStream = await getMic();
        localStream.getAudioTracks().forEach((t) => { t.enabled = true; });
        pc = makePc(await loadIceServers());
        localStream.getTracks().forEach((t) => pc.addTrack(t, localStream));
        await pc.setRemoteDescription(pendingOffer);
        for (const c of pendingIce) { try { await pc.addIceCandidate(c); } catch { /* مرشح قديم */ } }
        pendingIce = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        emitSignal('answer', { sdp: pc.localDescription }, (ack) => {
          if (!ack || !ack.ok) setNote('تعذّر إرسال جواب المكالمة للخادم — تحقق من اتصالك وحاول مجدداً.');
        });
        armConnectTimeout();
        playRemote(false);
      } catch (e) {
        emitSignal('reject');
        finish(null);
        toast(micErrorMessage(e), 6500);
      }
    }
    async function handleSignal(p = {}) {
      if (!p || !p.type) return;
      if (p.type === 'offer') {
        if (p.restart && pc && callId === p.callId && state !== 'idle' && state !== 'incoming') {
          try {
            await pc.setRemoteDescription(p.sdp);
            for (const c of pendingIce) { try { await pc.addIceCandidate(c); } catch { /* قديم */ } }
            pendingIce = [];
            const ans = await pc.createAnswer();
            await pc.setLocalDescription(ans);
            emitSignal('answer', { sdp: pc.localDescription });
            if (state !== 'active') { state = 'connecting'; render('جارٍ التوصيل…'); }
          } catch { /* إعادة تفاوض فاشلة: تبقى الحالة الصادقة */ }
          return;
        }
        if (state !== 'idle') {
          /* اتصال متزامن من الطرفين: الأصغر callId يفوز حتى لا يموت الطرفان بـbusy */
          const glare = state === 'calling' && ctx && ctx.kind === p.kind && ctx.id === p.id
            && String(p.callId) < String(callId);
          if (!glare) {
            const s = getSocket();
            if (s) s.emit('call:signal', { kind: p.kind, id: p.id, callId: p.callId, type: 'busy' });
            return;
          }
          cleanup(); // نتخلى عن محاولتنا ونستقبل مكالمته
        }
        isCaller = false; iceRestartTried = false; audioHeard = false;
        ctx = { kind: p.kind, id: p.id, peerName: p.fromName || 'مكالمة واردة', fallbackPhone: p.fallbackPhone || null };
        callId = p.callId;
        pendingOffer = p.sdp;
        pendingIce = [];
        state = 'incoming'; minimized = false; startedAt = 0; 
        emitSignal('ringing'); // يؤكد للمتصل أن الرنين وصل جهاز الطرف الآخر فعلاً
        setNote('');
        render('مكالمة واردة');
        ring.start();
        setTimeout(() => {
          if (state === 'incoming' && callId === p.callId) { emitSignal('reject'); finish('فاتتك مكالمة داخل التطبيق'); }
        }, 45000);
        return;
      }
      if (!callId || p.callId !== callId) return;
      if (p.type === 'ringing') {
        if (state === 'calling') render('يرن الآن…');
      } else if (p.type === 'restart-request') {
        iceRestartTried = false;
        tryIceRestart();
      } else if (p.type === 'answer' && pc) {
        try { await pc.setRemoteDescription(p.sdp); } catch { /* وصف مكرر */ }
        for (const c of pendingIce) { try { await pc.addIceCandidate(c); } catch { /* مرشح قديم */ } }
        pendingIce = [];
        ring.stop();
        if (state === 'calling') { state = 'connecting'; render('جارٍ التوصيل…'); }
        playRemote(false);
      } else if (p.type === 'ice' && p.candidate) {
        if (pc && pc.remoteDescription) {
          try { await pc.addIceCandidate(p.candidate); } catch { /* مرشح قديم */ }
        } else pendingIce.push(p.candidate);
      } else if (p.type === 'reject') {
        finish('رفض الطرف الآخر المكالمة');
      } else if (p.type === 'busy') {
        finish('الطرف الآخر مشغول بمكالمة الآن');
      } else if (p.type === 'end') {
        finish('انتهت المكالمة');
      }
    }
    return {
      start, handleSignal,
      end: () => endCall(true),
      minimize: minimizeCall,
      restore: restoreCall,
      get state() { return state; },
      get active() { return state !== 'idle'; },
      get minimized() { return minimized; },
    };
  }


  /* ---------- تفعيل إشعارات الدفع (نغمة حتى والتطبيق مغلق) ---------- */
  function urlBase64ToUint8Array(base64) {
    const padding = '='.repeat((4 - (base64.length % 4)) % 4);
    const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
  }
  const isIosDevice = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
  function pushSupported() {
    return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  }
  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  }
  /* تطبيق أندرويد الأصلي (APK): إذن النظام وحده لا يعني أن الجهاز مسجل
     لاستقبال الطلبات. الحالة الصحيحة = إذن ممنوح + اشتراك/رمز مسجل فعلاً
     عند الخادم لهذا الحساب وهذا الجهاز. إن كان الإذن ممنوحاً نسجل تلقائياً
     دون انتظار ضغط زر، ولا نعتمد على علم localStorage قديم. */
  const nativeBridge = () => (window.WassalniNative && window.WassalniNative.getFcmToken)
    ? window.WassalniNative : null;
  const nativePush = () => Boolean(nativeBridge());
  function nativePermissionState() {
    const bridge = nativeBridge();
    if (!bridge) return 'unsupported';
    try {
      return bridge.getPushPermissionState ? bridge.getPushPermissionState() : 'unknown';
    } catch { return 'unknown'; }
  }
  function nativeTransportState() {
    const bridge = nativeBridge();
    if (!bridge) return 'unsupported';
    try {
      return bridge.getPushTransportState ? bridge.getPushTransportState() : 'unknown';
    } catch { return 'unknown'; }
  }
  async function waitForFcmToken(timeoutMs = 30000) {
    const bridge = nativeBridge();
    if (!bridge) return '';
    if (nativeTransportState() === 'unavailable') return '';
    let token = '';
    try { token = bridge.requestFcmToken ? bridge.requestFcmToken() : bridge.getFcmToken(); } catch { token = ''; }
    const started = Date.now();
    let lastRequest = started;
    while (!token && Date.now() - started < timeoutMs) {
      await new Promise((r) => setTimeout(r, 500));
      try { token = bridge.getFcmToken(); } catch { token = ''; }
      if (!token && bridge.requestFcmToken && Date.now() - lastRequest >= 5000) {
        lastRequest = Date.now();
        try { bridge.requestFcmToken(); } catch { /* سنعيد المحاولة */ }
      }
    }
    return token || '';
  }
  async function pushServerStatus(getToken, body) {
    const auth = getToken && getToken();
    if (!auth) return { registered: false, authenticated: false };
    const data = await api('/api/push/status', { method: 'POST', token: auth, body });
    return { ...data, authenticated: true };
  }
  async function registerNativePush(getToken, { requestPermission = false, timeoutMs = 30000 } = {}) {
    const bridge = nativeBridge();
    if (!bridge) throw new Error('هذا التطبيق لا يدعم إشعارات الدفع الأصلية');
    if (requestPermission && bridge.requestPushPermission) {
      try { bridge.requestPushPermission(); } catch { /* حالة الإذن تُقرأ بعدها */ }
    }
    if (nativeTransportState() === 'unavailable') {
      throw new Error('إذن الإشعارات موجود، لكن تسجيل هذا التطبيق لاستقبال الطلبات غير مكتمل بعد — حدّث التطبيق من داخله ثم حاول مجدداً');
    }
    /* رمز FCM لا يتطلب إذن الإشعارات؛ نطلبه صراحة ونعيد المحاولة أثناء
       الانتظار، فأول إصدار رمز قد يحتاج اتصالاً بخدمات غوغل. */
    const token = await waitForFcmToken(timeoutMs);
    if (!token) {
      const detail = bridge.getFcmTokenError ? bridge.getFcmTokenError() : '';
      throw new Error('تعذّر الحصول على رمز إشعارات الجهاز — تأكد من الإنترنت وخدمات غوغل ثم حاول مجدداً'
        + (detail ? ` (${detail})` : ''));
    }
    const status = await pushServerStatus(getToken, { fcmToken: token });
    if (!status.registered) {
      let deviceId = '';
      try {
        deviceId = localStorage.getItem('wassalni-device-id') || '';
        if (!deviceId) {
          deviceId = 'dev-' + Math.random().toString(36).slice(2) + Date.now().toString(36);
          localStorage.setItem('wassalni-device-id', deviceId);
        }
      } catch { deviceId = ''; }
      await api('/api/push/fcm-token', {
        method: 'POST', token: getToken(), body: { token, platform: 'android', deviceId },
      });
      const verified = await pushServerStatus(getToken, { fcmToken: token });
      if (!verified.registered) throw new Error('لم يثبت تسجيل إشعارات هذا الجهاز عند الخادم — حاول مجدداً');
    }
    try { localStorage.setItem('wassalni-fcm-registered', '1'); } catch { /* تجاهل */ }
    return token;
  }
  async function enableNativePush(getToken) {
    const bridge = nativeBridge();
    const token = await registerNativePush(getToken, { requestPermission: true });
    /* انتظر قرار المستخدم في نافذة الإذن قليلاً؛ الرمز سُجّل على أي حال،
       لكن الإشعار لن يظهر حتى يُسمح به من إعدادات الهاتف. */
    if (bridge && bridge.getPushPermissionState) {
      for (let i = 0; i < 20 && bridge.getPushPermissionState() !== 'granted'; i += 1) {
        await new Promise((r) => setTimeout(r, 500));
      }
      if (bridge.getPushPermissionState() !== 'granted') {
        throw new Error('سُجّل الجهاز، لكن الإشعارات غير مسموحة — فعّلها من إعدادات الهاتف لتطبيق وصلني');
      }
    }
    return token;
  }
  async function registerWebPush(getToken, { requestPermission = false } = {}) {
    if (!pushSupported()) {
      throw new Error(isIosDevice() && !isStandalone()
        ? 'على آيفون: أضف التطبيق إلى الشاشة الرئيسية أولاً من زر المشاركة في Safari، ثم افتحه من أيقونته وفعّل الإشعارات'
        : 'هذا المتصفح لا يدعم إشعارات الدفع');
    }
    let perm = Notification.permission;
    if (perm !== 'granted' && requestPermission) perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      throw new Error('لم يُسمح بالإشعارات — فعّلها من إعدادات المتصفح/الهاتف ثم حاول مجدداً');
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      const keyRes = await api('/api/push/key');
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
      });
    }
    const status = await pushServerStatus(getToken, { endpoint: sub.endpoint });
    if (!status.registered) {
      await api('/api/push/subscribe', {
        method: 'POST', token: getToken(), body: { subscription: sub.toJSON() },
      });
      const verified = await pushServerStatus(getToken, { endpoint: sub.endpoint });
      if (!verified.registered) throw new Error('لم يثبت تسجيل إشعارات هذا الجهاز عند الخادم — حاول مجدداً');
    }
    return sub;
  }
  const pushStateInFlight = new Map();
  async function resolvePushState(getToken, { autoRegister = true } = {}) {
    const auth = getToken && getToken();
    if (nativePush()) {
      const permission = nativePermissionState();
      const transport = nativeTransportState();
      /* v117: رمز FCM لا يحتاج إذن الإشعارات، والإذن يتحكم بالعرض فقط.
         كان الرجوع المبكر عند غياب الإذن يمنع تسجيل الرمز أصلاً على
         أندرويد 13+ (الإذن غير ممنوح افتراضياً)، فلا يصل إشعار خارجي
         حتى لمن حدّث. نسجّل الرمز عند توفر جلسة ونقل صالح، ونبقي حالة
         العرض صادقة حسب الإذن. لا طلب إذن تلقائي هنا. */
      if (!auth) {
        return { state: 'unregistered', permission, registered: false, transport: 'fcm',
          reason: 'login-required' };
      }
      if (transport === 'unavailable') {
        return { state: 'unregistered', permission, registered: false, transport: 'fcm',
          reason: 'transport-unavailable' };
      }
      try {
        if (autoRegister) {
          await registerNativePush(getToken, { timeoutMs: 8000 });
        } else {
          const token = await waitForFcmToken(8000);
          if (!token) throw new Error('fcm-token-unavailable');
          const status = await pushServerStatus(getToken, { fcmToken: token });
          if (!status.registered) {
            return { state: 'unregistered', permission, registered: false, transport: 'fcm' };
          }
        }
        if (permission !== 'granted') {
          return { state: permission === 'denied' ? 'denied' : 'default', permission,
            registered: true, transport: 'fcm' };
        }
        return { state: 'on', permission, registered: true, transport: 'fcm' };
      } catch (e) {
        if (permission !== 'granted') {
          return { state: permission === 'denied' ? 'denied' : 'default', permission,
            registered: false, transport: 'fcm', reason: 'registration-failed',
            error: e.message };
        }
        return { state: 'unregistered', permission, registered: false, transport: 'fcm',
          reason: 'registration-failed', error: e.message };
      }
    }
    if (!pushSupported()) {
      return { state: isIosDevice() && !isStandalone() ? 'ios-install' : 'unsupported',
        permission: 'unsupported', registered: false, transport: 'web' };
    }
    const permission = Notification.permission;
    if (permission !== 'granted') {
      return { state: permission === 'denied' ? 'denied' : 'default', permission,
        registered: false, transport: 'web' };
    }
    if (!auth) {
      return { state: 'unregistered', permission, registered: false, transport: 'web',
        reason: 'login-required' };
    }
    try {
      if (autoRegister) {
        await registerWebPush(getToken);
      } else {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (!sub) return { state: 'unregistered', permission, registered: false, transport: 'web' };
        const status = await pushServerStatus(getToken, { endpoint: sub.endpoint });
        if (!status.registered) {
          return { state: 'unregistered', permission, registered: false, transport: 'web' };
        }
      }
      return { state: 'on', permission, registered: true, transport: 'web' };
    } catch (e) {
      return { state: 'unregistered', permission, registered: false, transport: 'web',
        reason: 'registration-failed', error: e.message };
    }
  }
  function pushState(getToken, options = {}) {
    const auth = getToken && getToken();
    const key = `${auth || 'guest'}:${options.autoRegister === false ? 'check' : 'auto'}`;
    if (!pushStateInFlight.has(key)) {
      const pending = resolvePushState(getToken, options)
        .then((result) => {
          try {
            window.dispatchEvent(new CustomEvent('wassalni:push-state', { detail: result }));
          } catch { /* تجاهل */ }
          return result;
        })
        .finally(() => pushStateInFlight.delete(key));
      pushStateInFlight.set(key, pending);
    }
    return pushStateInFlight.get(key);
  }
  async function enablePush(getToken) {
    if (nativePush()) return enableNativePush(getToken);
    return registerWebPush(getToken, { requestPermission: true });
  }
  /* زر تفعيل واضح داخل كل تطبيق مع شرح المنصة وحدّ APK بصدق */
  function bindPushButton(btn, getToken) {
    if (!btn) return;
    const label = btn.querySelector('[data-push-label]') || btn;
    const hint = btn.parentElement && btn.parentElement.querySelector('[data-push-hint]');
    const setHint = (enabled) => { if (hint) hint.classList.toggle('hidden', enabled); };
    function renderState(result) {
      if (!result) return;
      if (result.state === 'on') {
        label.textContent = 'الإشعارات مفعّلة — تصلك نغمة حتى والتطبيق مغلق';
        setHint(true);
      } else if (result.state === 'denied') {
        label.textContent = 'الإشعارات محظورة — فعّلها من إعدادات الهاتف';
        setHint(false);
      } else if (result.state === 'ios-install') {
        label.textContent = 'الإشعارات: أضف التطبيق للشاشة الرئيسية أولاً';
        setHint(false);
      } else if (result.state === 'unsupported') {
        label.textContent = 'الإشعارات غير مدعومة هنا';
        setHint(false);
      } else if (result.state === 'unregistered' && result.permission === 'granted') {
        label.textContent = 'إكمال تسجيل إشعارات الطلبات';
        setHint(false);
      } else {
        label.textContent = 'تفعيل إشعارات الطلبات (نغمة والتطبيق مغلق)';
        setHint(false);
      }
    }
    let lastAuth = getToken && getToken();
    async function refresh() {
      lastAuth = getToken && getToken();
      renderState(await pushState(getToken, { autoRegister: true }));
    }
    /* تسجيل الدخول قد يحدث بعد ربط الزر؛ عند تغير الجلسة نعيد الفحص
       والتسجيل التلقائي بدل بقاء حالة قديمة من وضع الضيف. */
    setInterval(() => {
      const auth = getToken && getToken();
      if (auth !== lastAuth) refresh();
    }, 3000);
    window.addEventListener('wassalni:push-state', (e) => renderState(e.detail));
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh();
    });
    btn.addEventListener('click', async () => {
      if (!getToken()) { toast('سجّل دخولك أولاً ثم فعّل الإشعارات'); return; }
      try {
        await enablePush(getToken);
        toast('فُعّلت الإشعارات — ستصلك نغمة عند الطلبات حتى والتطبيق مغلق');
      } catch (e) { toast(e.message, 6500); }
      refresh();
    });
    refresh();
  }

  /* ---------- مركز الإشعارات داخل التطبيق: الجرس v75 ----------
   * الضغط على الجرس يفتح قائمة إشعارات حقيقية من الخادم (طلبات وحالتها
   * وعروض وتحديثات) مع عدّاد غير المقروء وتمييز كمقروء، ولا علاقة له
   * بدعم المتصفح لإشعارات الدفع: تفعيل الدفع يبقى بزرّه في القائمة. */
  /* v125 نموذج 1: أيقونة كل إشعار حسب نوعه الحقيقي من وسمه،
     فالمشوار سيارة لا حقيبة تسوق، وطلب التوصيل حقيبة، وهكذا. */
  const NOTIF_ICONS = { ride: 'car', request: 'car', order: 'bag', seat: 'ticket',
    offer: 'ticket', update: 'bell', support: 'headset', wallet: 'wallet',
    rating: 'star', document: 'doc', table: 'calendar', alert: 'alert' };
  function notifKind(n) {
    const tag = String((n && n.tag) || '');
    if (/^intercity-seat-/.test(tag)) return 'seat';
    if (/^(ride-offer|ride|shared|recurring|moving)-/.test(tag)) return 'ride';
    if (/^(order-offer|merchant-order|order)-/.test(tag)) return 'order';
    if (/^table-/.test(tag)) return 'table';
    if (/^(smart-offer|coupon|offer)-/.test(tag)) return 'offer';
    if (/^update-/.test(tag)) return 'update';
    if (/^support-/.test(tag)) return 'support';
    if (/^(referral|early-bonus|payout|family)-/.test(tag)) return 'wallet';
    if (/^doc-/.test(tag)) return 'document';
    if (/تقييم|نجوم/.test(String((n && n.title) || ''))) return 'rating';
    const k = n && n.kind;
    if (k === 'request') return 'ride';
    if (k === 'order') return 'order';
    return NOTIF_ICONS[k] ? k : 'alert';
  }
  function notifLang() {
    try { return localStorage.getItem('wassalni-lang') === 'en'
      || document.documentElement.lang === 'en' ? 'en' : 'ar'; } catch { return 'ar'; }
  }
  function notifRelativeTime(t, lang) {
    const diff = Date.now() - Number(t || 0);
    const min = Math.floor(diff / 60000);
    if (lang === 'en') {
      if (min < 1) return 'Just now';
      if (min < 60) return min + (min === 1 ? ' minute ago' : ' minutes ago');
      const h = Math.floor(min / 60);
      if (h < 24) return h + (h === 1 ? ' hour ago' : ' hours ago');
      const d = Math.floor(h / 24);
      if (d === 1) return 'Yesterday';
      if (d < 7) return d + ' days ago';
      return fmtDate(t);
    }
    if (min < 1) return 'الآن';
    if (min < 60) return 'قبل ' + min + (min === 1 ? ' دقيقة' : min === 2 ? ' دقيقتين' : ' دقيقة');
    const h = Math.floor(min / 60);
    if (h < 24) return 'قبل ' + h + (h === 1 ? ' ساعة' : h === 2 ? ' ساعتين' : ' ساعة');
    const d = Math.floor(h / 24);
    if (d === 1) return 'أمس';
    if (d === 2) return 'قبل يومين';
    if (d < 7) return 'قبل ' + d + ' أيام';
    return fmtDate(t);
  }
  function notifAppQuery(app) {
    const bridge = window.WassalniNative;
    let code = 0;
    try { code = bridge && bridge.getAppVersionCode ? Number(bridge.getAppVersionCode()) || 0 : 0; } catch { code = 0; }
    return `app=${encodeURIComponent(app || 'customer')}${code ? '&versionCode=' + code : ''}`;
  }
  async function fetchNotifications(getToken, app) {
    return api('/api/notifications?' + notifAppQuery(app), { token: getToken() });
  }
  function renderNotifBadge(badge, count) {
    if (!badge) return;
    const n = Number(count) || 0;
    badge.textContent = n > 99 ? '99+' : String(n);
    badge.classList.toggle('hidden', n <= 0);
    badge.classList.toggle('notif-count', n > 0);
  }
  async function refreshNotificationBadge(getToken, badge, app) {
    if (!badge || !getToken || !getToken()) { renderNotifBadge(badge, 0); return 0; }
    try {
      const data = await fetchNotifications(getToken, app);
      renderNotifBadge(badge, data.unreadCount);
      return data.unreadCount || 0;
    } catch { return 0; }
  }
  function openNotifications({ getToken, app = 'customer', badge = null, onOpen = null } = {}) {
    document.querySelectorAll('.notif-center-wrap').forEach((el) => el.remove());
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap notif-center-wrap';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-label', 'الإشعارات');
    const lang = notifLang();
    const L = (ar, en) => (lang === 'en' ? en : ar);
    wrap.setAttribute('aria-label', L('الإشعارات', 'Notifications'));
    wrap.innerHTML = `<div class="modal notif-center">
      <div class="sheet-handle"></div>
      <div class="notif-head">
        <div class="notif-head-tx">
          <h2>${L('الإشعارات', 'Notifications')}</h2>
          <p class="notif-unread-line" data-notif-unread-line></p>
        </div>
        <button class="icon-btn notif-close" type="button" data-notif-close aria-label="${L('إغلاق', 'Close')}">${icon('x')}</button>
      </div>
      <button class="notif-read-all" type="button" data-notif-read-all>${icon('check')} ${L('تمييز الكل كمقروء', 'Mark all as read')}</button>
      <div class="notif-list" data-notif-list>${skeleton(4)}</div>
    </div>`;
    document.body.appendChild(wrap);
    document.body.classList.add('notif-open'); // v146: إخفاء شريط التحديث فوق الإشعارات
    requestAnimationFrame(() => wrap.classList.add('on'));
    const close = () => {
      wrap.classList.remove('on');
      document.body.classList.remove('notif-open');
      setTimeout(() => wrap.remove(), 220);
    };
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
    wrap.querySelector('[data-notif-close]').addEventListener('click', close);
    const listEl = wrap.querySelector('[data-notif-list]');
    let items = [];
    function render() {
      const unread = items.filter((n) => n.unread).length;
      const line = wrap.querySelector('[data-notif-unread-line]');
      if (line) {
        line.innerHTML = unread
          ? `<i class="notif-unread-dot"></i>${lang === 'en'
            ? `You have ${unread} unread notification${unread === 1 ? '' : 's'}`
            : `لديك ${unread} ${unread === 1 ? 'إشعار غير مقروء' : 'إشعارات غير مقروءة'}`}`
          : L('لا إشعارات غير مقروءة', 'No unread notifications');
      }
      const readAllBtn = wrap.querySelector('[data-notif-read-all]');
      if (readAllBtn) readAllBtn.disabled = !unread;
      if (!items.length) {
        listEl.innerHTML = `<div class="notif-empty">
          <span class="notif-empty-ic">${icon('bell')}</span>
          <b>${L('لا إشعارات بعد', 'No notifications yet')}</b>
          <p>${L('طلباتك وحالتها والعروض والتحديثات ستظهر هنا أولاً بأول.',
            'Your rides, orders, offers and updates will appear here.')}</p>
        </div>`;
        return;
      }
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const groups = [
        { label: L('اليوم', 'Today'), list: items.filter((n) => Number(n.createdAt) >= today.getTime()) },
        { label: L('سابقاً', 'Earlier'), list: items.filter((n) => Number(n.createdAt) < today.getTime()) },
      ].filter((g) => g.list.length);
      listEl.innerHTML = groups.map((g) => `
        <div class="notif-group">${g.label}</div>
        ${g.list.map((n) => { const kind = notifKind(n); return `
        <button class="notif-item${n.unread ? ' unread' : ''}" type="button" data-notif-id="${esc(n.id)}">
          <span class="notif-ic tone-${esc(kind)}">${icon(NOTIF_ICONS[kind] || 'bell')}</span>
          <span class="notif-main">
            <span class="notif-title">${esc(n.title)}</span>
            ${n.body ? `<span class="notif-body">${esc(n.body)}</span>` : ''}
          </span>
          <span class="notif-meta">
            <span class="notif-time">${esc(notifRelativeTime(n.createdAt, lang))}</span>
            ${n.unread ? `<i class="notif-unread-dot" aria-label="${L('غير مقروء', 'Unread')}"></i>` : ''}
          </span>
        </button>`; }).join('')}`).join('');
      listEl.querySelectorAll('[data-notif-id]').forEach((el) => {
        el.addEventListener('click', async () => {
          const n = items.find((x) => x.id === el.dataset.notifId);
          if (!n) return;
          if (n.unread) {
            n.unread = false; n.readAt = Date.now(); render();
            try {
              const data = await api(`/api/notifications/${encodeURIComponent(n.id)}/read`,
                { method: 'POST', body: {}, token: getToken() });
              renderNotifBadge(badge, data.unreadCount);
            } catch { /* التمييز المحلي يكفي الآن ويُعاد عند الفتح */ }
          }
          close();
          if (onOpen) { onOpen(n); return; }
          if (notifKind(n) === 'update') {
            const bridge = window.WassalniNative;
            if (bridge && bridge.startUpdateDownload && n.url) {
              try {
                if (bridge.startUpdateDownload(new URL(n.url, window.location.origin).href)) return;
              } catch { /* نكمل للفحص الأصلي */ }
            }
            if (bridge && bridge.checkForUpdate) { bridge.checkForUpdate(); return; }
          }
          const target = n.url || '/';
          if (target !== window.location.pathname) window.location.href = target;
        });
      });
    }
    wrap.querySelector('[data-notif-read-all]').addEventListener('click', async () => {
      items.forEach((n) => { n.unread = false; n.readAt = Date.now(); });
      render(); renderNotifBadge(badge, 0);
      try {
        await api('/api/notifications/read-all', { method: 'POST', body: {}, token: getToken() });
      } catch (e) { toast(e.message); }
    });
    (async () => {
      try {
        const data = await fetchNotifications(getToken, app);
        items = data.notifications || [];
        renderNotifBadge(badge, data.unreadCount);
        render();
      } catch (e) {
        listEl.innerHTML = emptyState('alert', L('تعذّر تحميل الإشعارات', 'Could not load notifications'), e.message)
          + '<button class="btn btn-ghost" type="button" data-notif-retry>حاول مجدداً</button>';
        const retry = listEl.querySelector('[data-notif-retry]');
        if (retry) retry.addEventListener('click', () => { close(); openNotifications({ getToken, app, badge, onOpen }); });
      }
    })();
    return wrap;
  }
  /* ربط جرس أي تطبيق: عدّاد حي يُحدَّث عند الفتح والعودة وكل دقيقة،
     والضغط يفتح مركز الإشعارات — لا رسالة دعم متصفح أبداً. */
  function bindNotificationBell(btn, { getToken, app = 'customer', badge = null, onOpen = null, onGuest = null } = {}) {
    if (!btn) return;
    const refresh = () => refreshNotificationBadge(getToken, badge, app);
    btn.addEventListener('click', () => {
      if (!getToken || !getToken()) { if (onGuest) onGuest(); else toast('سجّل دخولك أولاً لعرض إشعاراتك'); return; }
      openNotifications({ getToken, app, badge, onOpen });
    });
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refresh();
    });
    window.addEventListener('wassalni:notification', refresh);
    let lastAuth = getToken && getToken();
    setInterval(() => {
      const auth = getToken && getToken();
      if (auth !== lastAuth) { lastAuth = auth; refresh(); }
    }, 3000);
    setInterval(refresh, 60000);
    refresh();
  }

  /* ---------- v112: تنبيه تحديث ثابت لتطبيق أندرويد القديم ----------
   * بطلب صاحب المنصة: من إصدار APK عنده أقدم من المعلن يبقى شريط
   * «تحديث الآن» ظاهراً بكل فتحة، بلا زر «لاحقاً» ولا أي تأجيل، حتى
   * يحدّث فعلاً — خصوصاً السائق والتاجر حتى توصلهم الإشعارات والتطبيق
   * مغلق. الشريط نحيف أعلى الشاشة ويزيح المحتوى (styles.css) فلا يحجب
   * الشاشة ولا يمنع الاستخدام. المتصفح والآيفون بلا جسر أصلي فلا يظهر
   * لهما شيء، والمحدّث لا يظهر له شيء. لا إعادة بناء APK: الشريط من
   * طبقة الويب المشتركة فيصل للإصدارات القديمة نفسها. */
  const APP_UPDATE_BY_PACKAGE = {
    'com.wassalni.app': 'customer', 'com.wassalni.driver': 'driver',
    'com.wassalni.merchant': 'merchant', 'com.wassalni.admin': 'admin',
  };
  /* v117: الإصدارات القديمة جداً (قبل جسر WassalniNative، مثل 1.3)
     لا تملك getAppVersionCode فكان الشريط يعاملها كمتصفح ولا يظهر
     أبداً، رغم أنها أقدم من المعلن حتماً. بصمة WassalniAndroid في
     وكيل المستخدم موجودة في تلك الإصدارات نفسها، وهي تميّز تطبيق
     أندرويد القديم عن متصفح أندرويد العادي والآيفون. */
  function isLegacyAndroidApp() {
    try { return /WassalniAndroid/.test(navigator.userAgent || ''); }
    catch { return false; }
  }
  function appUpdateDecision({ hasNative, currentCode, latestCode, legacy } = {}) {
    const current = Number(currentCode) || 0;
    const latest = Number(latestCode) || 0;
    if (legacy) return latest > 0;
    return Boolean(hasNative && current > 0 && latest > current);
  }
  function currentAppKey() {
    const path = window.location.pathname || '/';
    return path.includes('driver') ? 'driver'
      : path.includes('merchant') ? 'merchant'
        : path.includes('admin') ? 'admin' : 'customer';
  }
  function nativeAppUpdateTarget() {
    const bridge = window.WassalniNative;
    let currentCode = 0;
    try {
      currentCode = bridge && bridge.getAppVersionCode
        ? Number(bridge.getAppVersionCode()) || 0 : 0;
    } catch { currentCode = 0; }
    if (!currentCode) {
      /* تطبيق أندرويد قديم بلا جسر إصدار: معروف أنه قديم، رقمه غير معروف */
      return isLegacyAndroidApp()
        ? { bridge: null, app: currentAppKey(), currentCode: 0, legacy: true }
        : null;
    }
    let app = null;
    for (const getter of ['getPackageName', 'getAppPackage', 'getAppKey']) {
      try {
        const value = bridge[getter] ? String(bridge[getter]() || '') : '';
        if (APP_UPDATE_BY_PACKAGE[value]) { app = APP_UPDATE_BY_PACKAGE[value]; break; }
        if (['customer', 'driver', 'merchant', 'admin'].includes(value)) { app = value; break; }
      } catch { /* جرّب التالي */ }
    }
    if (!app) app = currentAppKey();
    return { bridge, app, currentCode };
  }
  /* v113: إبلاغ الخادم بإصدار APK المثبت مربوطاً بالحساب المسجل حتى
     ترى الإدارة من حدّث ومن بعده قديم. المتصفح/الآيفون يبلّغ حضوره
     فقط بلا رقم إصدار. بلا جلسة لا إبلاغ، وبخنق خمس دقائق. */
  const APP_ROLE_BY_KEY = { customer: 'passenger', driver: 'driver', merchant: 'merchant', admin: 'admin' };
  let lastAppVersionReport = { key: '', at: 0 };
  async function reportAppVersion(target) {
    const app = target ? target.app : currentAppKey();
    const role = APP_ROLE_BY_KEY[app];
    const saved = role ? session.get(role) : null;
    const token = saved && saved.token;
    if (!token) return false;
    const platform = target ? 'android' : 'web';
    const versionCode = target && !target.legacy ? target.currentCode : null;
    const key = `${app}|${platform}|${versionCode || (target && target.legacy ? 'legacy' : '')}|${token}`;
    const now = Date.now();
    if (lastAppVersionReport.key === key && now - lastAppVersionReport.at < 5 * 60 * 1000) {
      return false;
    }
    lastAppVersionReport = { key, at: now };
    await api('/api/app-version/report', {
      method: 'POST', token,
      body: { app, platform, versionCode, legacy: Boolean(target && target.legacy) },
    });
    return true;
  }
  let appUpdateBannerEl = null;
  let appUpdateShownKey = '';
  let appUpdateCheckInFlight = null;
  function syncAppUpdateBannerHeight() {
    if (!appUpdateBannerEl || !document.body || !document.body.style
      || !document.body.style.setProperty) return;
    const height = Number(appUpdateBannerEl.offsetHeight) || 0;
    if (height > 0) {
      document.body.style.setProperty('--app-update-banner-h', `${height}px`);
    }
  }
  function removeAppUpdateBanner() {
    if (appUpdateBannerEl) appUpdateBannerEl.remove();
    appUpdateBannerEl = null;
    appUpdateShownKey = '';
    if (document.body && document.body.classList) {
      document.body.classList.remove('has-app-update-banner');
    }
    if (document.body && document.body.style && document.body.style.removeProperty) {
      document.body.style.removeProperty('--app-update-banner-h');
    }
  }
  /* v120: ضغطة واحدة تحدّث مباشرة بلا نسخ رابط في كل المسارات.
     الجسر الجديد ينزّل بمدير تنزيلات أندرويد. الجسر القديم والقديم
     بلا جسر: فحص كود WebView في أقدم APK (1.3) أظهر أنه بلا مستمع
     تنزيل وبلا جسر، لكن shouldOverrideUrlLoading فيه يفتح خارجياً
     (ACTION_VIEW) أي رابط يحوي «google.com/maps» — كان مخصصاً لروابط
     الخرائط. نلحق تلك العلامة بجزء الرابط بعد # (لا يصل للخادم ولا
     يغيّر ملف APK) فيفتح أندرويد رابط التحديث الرسمي نفسه خارج
     WebView ويبدأ المتصفح/مدير التنزيلات تنزيله مرئياً، ثم يطلب
     موافقة التثبيت فوق الحالي. لا نسخ ولا لصق ولا ضغطة ثانية. */
  function directUpdateUrl(url) {
    const raw = String(url || '');
    if (!raw) return '';
    return raw.includes('#') ? raw : `${raw}#google.com/maps`;
  }
  function showAppUpdateBanner(target, release) {
    const en = (() => { try { return localStorage.getItem('wassalni-lang') === 'en'; } catch { return false; } })();
    const shownKey = `${target.app}|${release.versionCode}|${release.downloadUrl || ''}`;
    if (appUpdateBannerEl && appUpdateShownKey === shownKey) {
      document.body.classList.add('has-app-update-banner');
      return;
    }
    appUpdateShownKey = shownKey;
    if (!appUpdateBannerEl) {
      appUpdateBannerEl = document.createElement('div');
      appUpdateBannerEl.id = 'appUpdateBanner';
      appUpdateBannerEl.className = 'app-update-banner';
      appUpdateBannerEl.setAttribute('role', 'status');
      document.body.appendChild(appUpdateBannerEl);
    }
    appUpdateBannerEl.innerHTML = `
      <span class="app-update-ic">${icon('download')}</span>
      <span class="app-update-tx">
        <b>${en ? 'Update available' : 'يتوفر تحديث جديد'}</b>
        <span data-app-update-status>${en
          ? `Version ${esc(release.versionName || '')} installs over the current app`
          : `الإصدار ${esc(release.versionName || '')} يثبت فوق الحالي دون حذف`}</span>
      </span>
      <button class="app-update-btn" type="button" data-app-update-now>${en ? 'Update now' : 'تحديث الآن'}</button>`;
    document.body.classList.add('has-app-update-banner');
    syncAppUpdateBannerHeight();
    const btn = appUpdateBannerEl.querySelector('[data-app-update-now]');
    const statusEl = appUpdateBannerEl.querySelector('[data-app-update-status]');
    const setStatus = (ar, enText) => {
      if (statusEl) statusEl.textContent = en ? enText : ar;
      syncAppUpdateBannerHeight();
    };
    const armRetry = (ms) => setTimeout(() => {
      btn.disabled = false;
      btn.textContent = en ? 'Update now' : 'تحديث الآن';
      setStatus('إن لم يظهر التنزيل أو التثبيت، اضغط تحديث الآن مجدداً لفتح التنزيل مباشرة',
        'If no download or install prompt appeared, tap Update now again to open the download directly');
    }, ms);
    const openDirectDownload = () => {
      const url = directUpdateUrl(release.downloadUrl);
      if (!url) return false;
      btn.textContent = en ? 'Downloading…' : 'جارٍ التنزيل…';
      setStatus('بدأ التنزيل — وافق على التثبيت فوق الحالي دون حذف',
        'Download started — approve installing over the current app');
      /* تنقّل يلتقطه WebView القديم ويحوّله لفتح خارجي مباشر،
         فتبقى صفحة التطبيق كما هي ويبدأ تنزيل APK خارجها */
      window.location.href = url;
      armRetry(25000);
      return true;
    };
    let updateAttempts = 0;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = en ? 'Starting…' : 'جارٍ البدء…';
      updateAttempts += 1;
      const bridge = target.bridge;
      /* v131: إن علّق تنزيل الجسر (مدير تنزيلات متوقف على شبكة/VPN)
         فالضغطة التالية تفتح رابط APK الرسمي خارجياً مباشرة بدل
         إعادة المسار العالق نفسه، فلا تعليق أبدي عند «جارٍ التنزيل». */
      if (updateAttempts > 1 && openDirectDownload()) return;
      if (bridge && bridge.startUpdateDownload && release.downloadUrl) {
        let started = false;
        try { started = bridge.startUpdateDownload(release.downloadUrl) !== false; }
        catch { started = false; }
        if (started) {
          btn.textContent = en ? 'Downloading…' : 'جارٍ التنزيل…';
          setStatus('بدأ التنزيل — وافق على التثبيت فوق الحالي دون حذف',
            'Download started — approve installing over the current app');
          armRetry(25000);
          return;
        }
      }
      /* جسر قديم أو بلا جسر أو فشل الجسر الجديد: تنزيل مباشر خارجي
         بضغطة واحدة، بلا checkForUpdate وبلا نسخ رابط */
      if (!openDirectDownload()) {
        btn.disabled = false;
        btn.textContent = en ? 'Update now' : 'تحديث الآن';
        setStatus('تعذّر بدء التنزيل — تحقق من الإنترنت واضغط تحديث الآن مجدداً',
          'Could not start the download — check your connection and tap Update now again');
      }
    });
  }
  async function checkAppUpdate() {
    const target = nativeAppUpdateTarget();
    reportAppVersion(target).catch(() => { /* يُعاد عند العودة للتطبيق */ });
    if (!target) { removeAppUpdateBanner(); return false; }
    if (!appUpdateCheckInFlight) {
      appUpdateCheckInFlight = (async () => {
        const release = await api('/api/app-version?app=' + encodeURIComponent(target.app));
        const needed = appUpdateDecision({
          hasNative: Boolean(target.bridge), currentCode: target.currentCode,
          latestCode: release.versionCode, legacy: Boolean(target.legacy),
        });
        if (needed) showAppUpdateBanner(target, release);
        else removeAppUpdateBanner();
        return needed;
      })().finally(() => { appUpdateCheckInFlight = null; });
    }
    return appUpdateCheckInFlight;
  }
  /* فحص عند كل فتحة وعودة للتطبيق، وإعادة دورية أثناء بقائه مفتوحاً */
  checkAppUpdate().catch(() => { /* شبكة/نوم خادم: يُعاد عند العودة */ });
  window.addEventListener('focus', () => checkAppUpdate().catch(() => {}));
  window.addEventListener('online', () => checkAppUpdate().catch(() => {}));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkAppUpdate().catch(() => {});
  });
  if (typeof setInterval === 'function') {
    setInterval(() => checkAppUpdate().catch(() => {}), 5 * 60 * 1000);
  }

  /* روابط واتساب الثابتة في القوائم تُحدَّث برقم الإدارة المضبوط */
  if (typeof document.querySelector === 'function'
    && document.querySelector('[data-support-whatsapp]')) hydrateSupportLinks();

  if ('serviceWorker' in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let swReloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !swReloaded) { swReloaded = true; window.location.reload(); }
    });
    window.addEventListener('load', () => {
      /* v157: تحديث فوري بلا حذف — عامل الخدمة لا يُقرأ من كاش HTTP،
         وفحص النسخة من الخادم: إن اختلفت عن نسخة الصفحة حدّثنا عامل
         الخدمة وأعدنا التحميل مرة واحدة لكل نسخة (الجلسة محفوظة). */
      navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          if (!reg || !reg.update) return;
          const check = () => reg.update().catch(() => {});
          const checkWebVersion = async () => {
            try {
              const res = await fetch('/api/web-version', { cache: 'no-store' });
              if (!res.ok) return;
              const data = await res.json();
              if (!data || !data.version || data.version === window.__WASSALNI_WEB__) return;
              const guard = 'wassalni-web-reload-' + data.version;
              if (sessionStorage.getItem(guard)) return;
              sessionStorage.setItem(guard, '1');
              await reg.update().catch(() => {});
              window.location.reload();
            } catch (_) { /* شبكة/نوم خادم: يُعاد عند العودة */ }
          };
          check(); checkWebVersion();
          setInterval(() => { check(); checkWebVersion(); }, 5 * 60 * 1000);
          document.addEventListener('visibilitychange', () => { if (!document.hidden) { check(); checkWebVersion(); } });
          window.addEventListener('focus', () => { check(); checkWebVersion(); });
          window.addEventListener('online', () => { check(); checkWebVersion(); });
        })
        .catch(() => {});
    });
  }

  /* ---------- لوحة عراقية وصورة سائق ---------- */
  const PLATE_GOVERNORATES = {11:'بغداد',12:'نينوى',13:'ميسان',14:'البصرة',15:'الأنبار',16:'القادسية',17:'المثنى',18:'بابل',19:'كربلاء',20:'ديالى',21:'السليمانية',22:'أربيل',23:'حلبجة',24:'دهوك',25:'كركوك',26:'صلاح الدين',27:'ذي قار',28:'النجف',29:'واسط'};
  function parsePlate(v){
    const raw=String(v||'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).trim().toUpperCase();
    const m=raw.match(/^(\d{2})\s*([A-Z])\s*(\d{1,5})$/);
    if(!m||!PLATE_GOVERNORATES[m[1]])return null;
    return {governorate:m[1],governorateName:PLATE_GOVERNORATES[m[1]],letter:m[2],number:String(parseInt(m[3],10))};
  }
  function plateHtml(plate,vehicleType){
    const p=parsePlate(plate);
    if(!p)return plate?`<span class="plate num">${esc(plate)}</span>`:'';
    const kr=['21','22','23','24'].includes(p.governorate)?'<small>KR</small>':'';
    return `<span class="iq-plate ${vehicleType==='motorbike'?'iq-plate-bike':'iq-plate-taxi'}" dir="ltr" title="لوحة ${esc(p.governorateName)}" aria-label="رقم اللوحة ${esc(p.governorate)} ${esc(p.letter)} ${esc(p.number)} محافظة ${esc(p.governorateName)}"><span class="iq-plate-strip"><b>IRQ</b>${kr}<i>🇮🇶</i></span><span class="iq-plate-main"><small>${esc(p.governorateName)}</small><b>${esc(p.governorate)} ${esc(p.letter)} ${esc(p.number)}</b></span></span>`;
  }
  function driverAvatarHtml(driver,cls=''){
    const name=(driver&&driver.name)||'س';
    if(driver&&driver.photoUrl)return `<span class="avatar avatar-photo ${cls}"><img src="${esc(driver.photoUrl)}" alt="صورة ${esc(name)}" loading="lazy" onerror="this.remove()"></span>`;
    return `<span class="avatar ${cls}">${esc(name.trim().charAt(0)||'س')}</span>`;
  }
  function plateFieldsHtml(prefix,value){
    const p=parsePlate(value)||{governorate:'11',letter:'',number:''};
    const opts=Object.entries(PLATE_GOVERNORATES).map(([c,n])=>`<option value="${c}" ${p.governorate===c?'selected':''}>${c} — ${n}</option>`).join('');
    return `<div class="field span-2 plate-fields" data-plate-fields="${esc(prefix)}">
      <label>رقم اللوحة العراقية *</label>
      <div class="plate-input-row">
        <select class="input" data-plate-gov aria-label="محافظة اللوحة">${opts}</select>
        <input class="input ltr plate-letter" data-plate-letter maxlength="1" placeholder="A" value="${esc(p.letter)}" aria-label="حرف اللوحة" autocomplete="off">
        <input class="input ltr plate-number" data-plate-number inputmode="numeric" maxlength="5" placeholder="12345" value="${esc(p.number)}" aria-label="رقم اللوحة" autocomplete="off">
      </div>
      <div class="plate-preview" data-plate-preview>${plateHtml(value)||'<span class="small muted">مثال: 11 A 12345 — بغداد</span>'}</div>
      <span class="small muted">اختر المحافظة ثم حرفاً لاتينياً واحداً ثم الرقم كما في لوحتك تماماً.</span>
    </div>`;
  }
  function readPlateFields(root){
    const wrap=root.querySelector('[data-plate-fields]'); if(!wrap)return {};
    return {plateGovernorate:wrap.querySelector('[data-plate-gov]').value,
      plateLetter:wrap.querySelector('[data-plate-letter]').value.trim().toUpperCase(),
      plateNumber:wrap.querySelector('[data-plate-number]').value.replace(/\D/g,'')};
  }
  function validPlateParts(x){return Boolean(x&&PLATE_GOVERNORATES[x.plateGovernorate]&&/^[A-Z]$/.test(x.plateLetter||'')&&/^\d{1,5}$/.test(x.plateNumber||'')&&!/^0+$/.test(x.plateNumber));}
  function bindPlateFields(root){
    root.querySelectorAll('[data-plate-fields]').forEach((wrap)=>{
      const upd=()=>{const x=readPlateFields(wrap.parentNode||wrap);
        const pv=wrap.querySelector('[data-plate-preview]');
        pv.innerHTML=validPlateParts(x)?plateHtml(`${x.plateGovernorate} ${x.plateLetter} ${x.plateNumber}`):'<span class="small muted">مثال: 11 A 12345 — بغداد</span>';};
      wrap.querySelectorAll('select,input').forEach(el=>el.addEventListener('input',upd));
    });
  }
  function cropSquareDataUrl(file,size=512){
    return new Promise((resolve,reject)=>{
      const url=URL.createObjectURL(file); const img=new Image();
      img.onload=()=>{try{
        const side=Math.min(img.naturalWidth,img.naturalHeight);
        const canvas=document.createElement('canvas');canvas.width=size;canvas.height=size;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,size,size);
        ctx.drawImage(img,(img.naturalWidth-side)/2,(img.naturalHeight-side)/2,side,side,0,0,size,size);
        URL.revokeObjectURL(url);resolve(canvas.toDataURL('image/jpeg',0.82));
      }catch(e){URL.revokeObjectURL(url);reject(new Error('تعذّرت معالجة الصورة، جرّب صورة أخرى'));}};
      img.onerror=()=>{URL.revokeObjectURL(url);reject(new Error('تعذّرت قراءة الصورة، جرّب صورة JPG أو PNG'));};
      img.src=url;
    });
  }
  function driverPhotoFieldHtml(value){
    return `<div class="field span-2 image-field" data-driver-photo-field>
      <label>الصورة الشخصية للسائق *</label>
      <div class="image-picker">
        <span class="image-preview driver-photo-preview">${value?`<img src="${esc(value)}" alt="" data-photo-preview>`:`<span class="image-preview-empty" data-photo-empty>${icon('user')}</span><img alt="" data-photo-preview class="hidden">`}</span>
        <span class="image-picker-actions">
          <label class="btn btn-primary btn-sm image-pick-btn">${icon('image')} اختيار صورة من الاستوديو
            <input type="file" accept="image/*" data-photo-file class="hidden"></label>
          <span class="small muted" data-photo-note>صورة وجه واضحة — تُقصّ مربعة وتُضغط تلقائياً، وتظهر للزبون</span>
        </span>
      </div>
      <input type="hidden" data-photo-data value="">
      <input type="hidden" data-photo-url value="${esc(value||'')}">
    </div>`;
  }
  function bindDriverPhotoField(root){
    root.querySelectorAll('[data-driver-photo-field]').forEach((wrap)=>{
      const fileEl=wrap.querySelector('[data-photo-file]'),preview=wrap.querySelector('[data-photo-preview]'),
        empty=wrap.querySelector('[data-photo-empty]'),note=wrap.querySelector('[data-photo-note]'),
        dataEl=wrap.querySelector('[data-photo-data]'),urlEl=wrap.querySelector('[data-photo-url]');
      fileEl.addEventListener('change',async()=>{
        const file=fileEl.files&&fileEl.files[0];fileEl.value='';if(!file)return;
        note.textContent='جارٍ قصّ الصورة وضغطها…';
        try{const dataUrl=await cropSquareDataUrl(file);dataEl.value=dataUrl;urlEl.value='';
          preview.src=dataUrl;preview.classList.remove('hidden');if(empty)empty.classList.add('hidden');
          note.textContent='الصورة جاهزة وستُحفظ مع الحساب';}
        catch(e){note.textContent=e.message;toast(e.message);}
      });
    });
  }
  function readDriverPhoto(root){
    const wrap=root.querySelector('[data-driver-photo-field]');if(!wrap)return{};
    return {photoDataUrl:wrap.querySelector('[data-photo-data]').value||undefined,
      photoUrl:wrap.querySelector('[data-photo-url]').value||undefined};
  }

  return {
    $, esc, fmt, fmtNum, fmtKm, fmtDate, fmtTime, fmtDateTime, itemPricing, itemPriceHtml,
    icon, starIcon, hydrateIcons, brandArt, carArt, bikeArt, serviceArt, CATEGORIES, TAXI_CATEGORIES, vehicleLabel, DRIVER_CLASSES, driverClassOf, driverClassLabel, SALOON_CAR_TYPES,
    statusLabel, orderStatusLabel, ORDER_ACTIVE, orderTypeLabel, paymentLabel, ratingText,
    toast, confirmDialog, promptDialog, alertDialog, installBackGuard, session, api, isTransientError, verifyWithRetry, hideBootSplash, initMap, addMapTiles, MAP_TILE_URL, originIcon, destIcon, dest2Icon, glossyPinIcon, glossyPinHtml, mascotPinIcon, mascotPinHtml, gradientRouteLayer, meIcon, driverMapIcon, vehicleMapIcon, classVehicleType, customerMapIcon, createSmoothMarker, bearingDeg, lerpAngle, prefersReducedMotion, sourceMapIcon, homeMapIcon, mapLinks,
    haversineKm, route, routeThrough, searchPlaces, reverseName, reverseArea, geolocate, geolocateIfGranted, geolocationPermissionState, beep, horn, shareText, hornStart, hornStop,
    skeleton, emptyState, docStatus, isOpenNow, hoursLabel, onBanned,
    changePasswordHtml, bindChangePassword, thumbHtml, compressImageFile, uploadImageFile, imageFieldHtml, bindImageFields,
    DEFAULT_SUPPORT_WHATSAPP, whatsappParts, normalizePublicSettings, loadPublicSettings,
    hydrateSupportLinks, legalLinksHtml, supportContactHtml, mountSupportContact,
    appUpdateDecision, checkAppUpdate, reportAppVersion, isLegacyAndroidApp, directUpdateUrl,
    createOtpController, otpChannelLabel, PLATE_GOVERNORATES, parsePlate, plateHtml, driverAvatarHtml, plateFieldsHtml, readPlateFields, validPlateParts, bindPlateFields, driverPhotoFieldHtml, bindDriverPhotoField, readDriverPhoto, cropSquareDataUrl, bindInstallGuide, createAlertRingtone, createStopRingtone, createVoiceCall, enablePush, bindPushButton, pushSupported, pushState, openNotifications, bindNotificationBell, refreshNotificationBadge,
  };
})();

/* v136: منع pinch/double-tap zoom في iOS (الخريطة مستثناة) */
(function(){var inMap=function(e){return e.target&&e.target.closest&&e.target.closest('.leaflet-container')};
['gesturestart','gesturechange','gestureend'].forEach(function(t){document.addEventListener(t,function(e){if(!inMap(e))e.preventDefault()},{passive:false})});
var last=0;document.addEventListener('touchend',function(e){if(inMap(e))return;var n=Date.now();if(n-last<350&&e.touches.length===0)e.preventDefault();last=n},{passive:false});
document.addEventListener('touchmove',function(e){if(e.touches.length>1&&!inMap(e))e.preventDefault()},{passive:false});})();
