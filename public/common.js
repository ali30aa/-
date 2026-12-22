'use strict';
window.__WASSALNI_WEB__ = 'v176';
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
    bike: '<rect x="1.8" y="4.5" width="5.6" height="5.6" rx="1.2" fill="currentColor" stroke="none"/><path d="M6.5 11.5h3.2l1.8-2.2h3.4l1.6 2.4" fill="currentColor" stroke="none"/><path d="M8.2 13.8h5.6l1.4 3.2H9.6z" fill="currentColor" stroke="none"/><circle cx="5.6" cy="17.6" r="3.1"/><circle cx="18.6" cy="17.6" r="3.1"/><path d="M5.6 17.6l3.6-4.4M13.8 13.2l4.8 4.4M15.4 9.4l1.8-3.6h2.6M16.2 11l2.4 6.6M7.2 17.9h6.4l2.2-1.6"/>',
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
      <rect x="92" y="44" width="34" height="18" rx="6" class="bike-engine"/>
      <path d="M70 68 L132 62 L140 70 L82 76 Z" class="bike-exhaust"/>
      <path d="M146 40 L176 62" class="bike-frame"/>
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
  /* v173: مركبة من الأعلى مثل سناب، تدور كلها باتجاه الحركة */
  const topVehicleSvg = (vt) => vt === 'motorbike'
    ? `<svg class="veh-top" viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="24" cy="42" rx="7" ry="2.4" fill="rgba(13,33,27,.28)"/><rect x="15" y="34" width="18" height="9" rx="3" fill="#f97316" stroke="#fff" stroke-width="1.6"/><rect x="21" y="15" width="6" height="21" rx="3" fill="#134e4a"/><rect x="20" y="8" width="8" height="9" rx="3.5" fill="#0d9488" stroke="#fff" stroke-width="1.4"/><path d="M14 12h20" stroke="#134e4a" stroke-width="3" stroke-linecap="round"/><circle cx="24" cy="6" r="3.4" fill="#111827"/><rect x="21.6" y="36" width="4.8" height="7" rx="2.2" fill="#111827"/></svg>`
    : vt === 'tuktuk'
    ? `<svg class="veh-top" viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="24" cy="43" rx="10" ry="2.6" fill="rgba(13,33,27,.28)"/><path d="M24 4c7 0 11 6 11 14v14c0 6-4 9-11 9S13 38 13 32V18C13 10 17 4 24 4z" fill="#f5b301" stroke="#fff" stroke-width="1.8"/><path d="M16 17c2-5 5-8 8-8s6 3 8 8z" fill="#164e63"/><rect x="16" y="21" width="16" height="11" rx="4" fill="#fef3c7"/><rect x="10" y="30" width="5" height="9" rx="2.4" fill="#111827"/><rect x="33" y="30" width="5" height="9" rx="2.4" fill="#111827"/><circle cx="24" cy="7" r="2.6" fill="#111827"/></svg>`
    : `<svg class="veh-top" viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="24" cy="43" rx="11" ry="2.8" fill="rgba(13,33,27,.30)"/><rect x="9" y="9" width="6" height="10" rx="2.6" fill="#111827"/><rect x="33" y="9" width="6" height="10" rx="2.6" fill="#111827"/><rect x="9" y="30" width="6" height="10" rx="2.6" fill="#111827"/><rect x="33" y="30" width="6" height="10" rx="2.6" fill="#111827"/><path d="M15 5h18c3 0 5 3 5 7v24c0 4-2 7-5 7H15c-3 0-5-3-5-7V12c0-4 2-7 5-7z" fill="#f97316" stroke="#ea580c" stroke-width="1.4"/><path d="M14 14c3-3 6-4.5 10-4.5S31 11 34 14l-1.6 5H15.6z" fill="#164e63"/><rect x="15" y="20" width="18" height="11" rx="3" fill="#e2e8f0"/><path d="M15.6 33h16.8l1.4 4.6c-3 1.6-6 2.4-9.8 2.4s-6.8-.8-9.8-2.4z" fill="#164e63"/><rect x="13" y="6" width="5" height="3" rx="1.4" fill="#fde68a"/><rect x="30" y="6" width="5" height="3" rx="1.4" fill="#fde68a"/><rect x="13" y="39" width="5" height="3" rx="1.4" fill="#fca5a5"/><rect x="30" y="39" width="5" height="3" rx="1.4" fill="#fca5a5"/></svg>`;
  const vehicleMapIcon = (active, vehicleType) => L.divIcon({
    className: 'pin-wrap',
    html: `<div class="pin-veh${active ? ' active' : ' nearby'}">`
      + `<span class="veh-rot">${topVehicleSvg(classVehicleType(vehicleType))}</span></div>`,
    iconSize: active ? [26, 26] : [22, 22], /* v175: أصغر أكثر بطلب علي */
    iconAnchor: active ? [13, 13] : [11, 11],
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
        if (opts.onMove) opts.onMove({ ...cur }, heading);
        return;
      }
      const from = { ...cur }; const fromHeading = heading;
      const dur = Math.min(2200, Math.max(500, gap * 0.9));
      const t0 = performance.now();
      if (raf) cancelAnimationFrame(raf);
      const step = (t) => {
        const k = Math.min(1, (t - t0) / dur);
        const e = k; /* خطي: بلا تأخر ثم لحاق */
        cur = { lat: from.lat + (next.lat - from.lat) * e, lng: from.lng + (next.lng - from.lng) * e };
        heading = lerpAngle(fromHeading, targetHeading, e);
        marker.setLatLng([cur.lat, cur.lng]); applyRotation();
        if (opts.onMove) opts.onMove({ ...cur }, heading);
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

  /* v173: الخط الباقي أمام المركبة فقط — إسقاط موقعها على المسار وقص ما عبرته */
  function remainingRouteCoords(coords, loc) {
    const pts = (coords || []).filter((c) => c && isFinite(c[0]) && isFinite(c[1]));
    if (pts.length < 2 || !loc || !isFinite(loc.lat) || !isFinite(loc.lng)) return pts;
    const kx = Math.cos(loc.lat * Math.PI / 180);
    let best = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const ax = (pts[i][1] - loc.lng) * kx, ay = pts[i][0] - loc.lat;
      const bx = (pts[i + 1][1] - loc.lng) * kx, by = pts[i + 1][0] - loc.lat;
      const dx = bx - ax, dy = by - ay; const len2 = dx * dx + dy * dy || 1e-12;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
      const px = ax + dx * t, py = ay + dy * t; const d2 = px * px + py * py;
      if (!best || d2 < best.d2) best = { i, t, d2, lat: pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, lng: pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t };
    }
    if (!best) return pts;
    return [[best.lat, best.lng], ...pts.slice(best.i + 1)];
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

  /* v166 نغمة طلب التوقف 4 باعتماد علي — MP3 صغير مضمّن، يُفك قفله بضغطة */
  const STOP_RING_SRC = 'data:audio/mpeg;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjYzLjE2LjEwMAAAAAAAAAAAAAAA//tQxAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAeAAAZTQAQEBAYGBggICApKSkpMTExOTk5QkJCQkpKSlJSUlpaWlpjY2Nra2tzc3Nze3t7hISEjIyMjJSUlJycnKWlpaWtra21tbW9vb29xsbGzs7O1tbW1t7e3ufn5+/v7+/39/f///8AAAAATGF2YzYzLjI0AAAAAAAAAAAAAAAAJAOOAAAAAAAAGU3Iff4MAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAP/7UMQAAApAXQoVt4AJfg8nfzrwAAsEmivp1uWejdnClZm0wex9H6YwZsGzSRxzgaQQEwCXfYuFgAwYIAwQCfDVhIxcyFk7NM0zrOhDEMVisVisePGd+/fv37+94gAAAAAHh4eHpAAAAABiBHVmgHkfgUAAAAABE0wFE0qAgYGp2YFgMYlEeaEl2GB6bengKDQfRHMYOkeYegg2YWFxxw4DX69R/rxKktX2cGSotqJLD//Hf7oYTicyn//+KfV30GJBp+BgKSUAAAAqm6KrBzD/+1LEBIIKQCsfneSAIRsFYgHP9EgUAdMCoGcwggEzCTDqMZM+Y5/yxz9wQhMsAuMx1xbjFBJOCggxg8gUGAmAIn6pbDsBAy09fdT0Nt/b9dXr/0ed/Zr/7nOT/+7oMakYxYZTGacMlQcwJMIEMF2F7zIpeVs0kgd9NIXEM0A/OUaqMrD8M2g3MRwMBQYiQFKheeJzVn9P7frZ+5X//9n//6vTv7EgEhikumZFIa1jpgpARAYWiL/mdgcsptjo/SYcQFvGDmA+RhSYiGYHUDGnnP/7UsQWAgpwKw4Of2LBX4Uh5d/skKhoIyYoBA4HRQUHcuHJecd3t/99Z/1XfV2Js+vd/+1te/0f62+z0qAsQQkMPAlMXwUMkgNM7QWNpBVPr2MNPAPmDm1wVYxBAEwMEICAjAIBfkwD4I5M5ijCDUGiQoBradOLwcHBmmt1bdT/q5zXb7P2/U7ySL7JSr1J9/o3/p1KMaEsxWbjFirMgxwwH4ItMFLGXDHkvPQ0mUf+M7H1M8QSOfKfMrTnM6wyMTALBQdCQGp5NpEJmea3qR+z//tSxB4DyXwrDg5/okFlhaGBz+xY3Kbr77dqv+jVv+j79H//1BcPmMiwZvUJsSLGCxhC5hhgu0aB/x8G4mD7hh3oXSYOuEGmFICPhghYNoeSvmfDhiYKCgRFNQRrEPxTPrqdsbS74MfQmz2mNTbXeKeuqnt6f6I1Vv2Uizn66gBoAYZhAYnAuY9gsZkBaayjweTPKaHmhhnDkA1ZhuoG+YGeDYmAoilRgMYPMb7qYtQDBqIS+YAkEnq9mw3eWe4P9e7iXR9mq399nv+vT2/t/Fv/+1LEKQJKpC0Orv9EgViI4YHP9Ej+3XSYvIxiA0mHVIYmi5gKYRAYHYMemKc9kpooQ+SZJv0Z9AMc3y8ZMFcZxBKYlgIEBqLAUrS68TmqL9f//////9/Z27NZ5H/bnvuo2d331p//b/c6vdY7+ioAJAoAFAGMIQxMTBiMjSxNAlcOR/TMyKm+TUGxVk60gA1EXY23zUzYUcx8EAwfA8DAIkWsRnb/yyX37ZO30/t623Nb9VjaXf3f7f/9v9PsMqHzQRo2QjOlPjBKgJ0wqcJCM//7UsQxAwngKw7O/6QBOwVhgb/oWJIRVjdcQeQwuYCQMCYBZDAchHcwJ4GbOPeMUfBoZG1uUfn6K475L9jvYet7zHMZg16Czt1H/9jKO3UvvgAAGFGGjCEQSkC0MR+goB/mALhghgAzk0ZFyHdALPUDO4XA5BEQMVhsApfASFIWtCSkKThgde3XX89Z2o/b9WjlerT/vbk/6t0cMb76v6pPTqSALDf793y8BhYOZAPGlp54nsaZeGRsTDLHtyJqrabp7GrtBh4KoI5cYp6TAHKr//tSxEACCkRHEy1+okEHhOMxv2yA9HTkuvZdbc/1f+j/32av/9fo9msAAAkPMMAyAzTMOqMwWwYjDmF7NQ+Hc8PA/w0BmETeZB4BpdDGHAmXeYbDUp1zKvRos1W2/nf3/v//Yu2b/oxfu/Lf1lfRrAYgBATuTdAgCRgHgilQDwwpxmTRKzbN0oWcwrgrDBABGMHkK4EgOmB0AQ7zUHXxl5gglNZKRmPT+e+j9XQuU08iy//bejdX/b+v+ikAQQwBcBIMB3CozAJACYwG0IFAAFv/+1LEVAII2CsRDPuCQTEE4ea8EACYBoFTGBsgo5hSoQyY24TdGaziSJh4DCwbtqLTmBAgApgD4AuYL2CFGAQAA5hGoHUBgUE6GLsOzJHoWIyRg9t3pl/YOYJO5Z09t/a1qtT2KfOMVMM//8t409v7eseb/mGP5d/7BgAEn8rSTA592nRmkRqFdH6Hqc7o6m/20gEAUYAAyRBMAIAMwCgExQCowVQejDtGeMgUi486ZATTRUMMhUZoxYwyDAbADCwBZgPAFsyiUKXCwqaVQoUMfP/7UsRogBI8kxQ5/AABTYbkX7yQARQU2CCm8KCvCjvCgpKChT+6/4pvKgAAAALCyyom7Bf8wgYypc1TA6N0wKAC8MGlCPzU7jeExrwPjNhlDDkEEjAgBUjmQwFN27z6jikT3I+zv/lv9n9XWnke33/1dHs6SISXMCFDGy8zZSNdiTmuwwRUHpMJmGpjZBc7wy9cIkPulA2MDzMYABxhDhcNA1RFkj6UNZ0119T35rp/3fy+y3s/3/0dH//2VUyhUJAA0YaamQLxndiYC8DKGArj//tSxFOCCUgpG61/ZEEfhWIFv/CIMpkevB6YxYKwGGEAvpgnoFYdIumumhmg2Y2EBAap98XaluX/93/I/7v6f//V/t/+j/+1YqawsBDjQCgnHRGBWAV5hIIi0cXteNGKtEuZhtoQ8YK8CBnbyBtCqZ6YGQC5hYAtV0mIw9Z//qn/5Ff4o3q6P9n6qv2tt/9nu///0oLYOAgQxcRMsJjUUU4x4MERA0zC0gYQ5YkfhMofIBD62BNVrYygYTFY0MKBswKCC/r7S1+pa+Z7vf/T+u//+1LEaAPI2DUQDf9kgTCGocGv7JC/+v3f9bv0ezq7H9CtIhUNFgtugX/MEIMmbNQ0OblMCWA1DBewsc0qRMtMZyC6TfRDKmQAAUDaw1t/I3ThnI7mJ771e3/Z/K/7f93/J99+r/bbrv21xFamqiAAAR5jkRo4ZwPxgPYI2YIEIcGWaxaxi8IG6eTSBqAbmTQsYkA4KDwcAVfPJHJTlkOpHfbV0f5/+r/b16rkfpQr9yP19nq41gSdpUCDpMYWEOMwAsEGMDaEzTO37nEwMIXAMP/7UsR8gglMKxAt/4RBHATjKa/oiLOBhzBIQLQ5JhNTNjLB0xcIBwS0KCXKlp6Hv99P0emuz+n/bs//o////uyifJS8IABg8AmIgYZJDZpwLH0aIbCMtUGMCC7J9edGrkmZVJhioTmFQgYEAaK0OyqHZdz/+63+T/3/1/7f/+r0e7J/S/u2UE1sCADGkTQJDfxT4ejA1wPEwiQKgNvTKVjIYxQQ4q7MZVAAShUMEQCqs3WOTk9ZfJ9bNZvp7d9/Zf9Wz/kk/+WLo3db72f6qm6F//tSxJGDCXArFE1/hEEchWHBr+yQzzBDDJoTUPjl+TAjgQQwU0OhNMeadzF3gc85QRzO4QMbAEHC4OBKXTQYHm6zZR9X27fu2bq/v38pxT/T//////FgAJnJVTMceNfCM4oEBGSTA+GM+3vgwAg4z22Q0wlMdCgMGoLK5daiuVT1Than2+uhv+r/b/V/p/21fV/+7/TVAAAnMZWtxi2yxCW2YwIQGQUDyYs6lJjng9BgWIIAgIgGXeZ+92IY5ro69aPT/t/cr/ZTsxvymn2ucnT/+1LEpgMIpDUQDn+GASCFYcWv7IgzYv9/6AgAAMBBAJTAFwEkwDgESBgCgYBOEomD/ANhiQQJmYDEHMGMCBthiyZMGar2okmAbgCySIGCqDAQwBExHUBAMFMAMbej3M5rVWberzy/bHGHqYuky7//Bp7LL1PLq0NQ1v+f8YlljKk3Wpsf7//+rFvXM76wVAqqVrNBs7IstfcohcxOhrbU9u1L03sY8+Moqayioxr57/8v//rVBdYAAhlsTrsoRXMBgBkwDgPzCcCuMQYEIxHF1//7UsS9AghwKQ4Nf4RA+oUi8c9swDS/SYMTsCAwNQUiYFIuyy2zMAAQmFxQeKlDUVpS1aUpli6aYplh6OWKONKdDiRkoNMlaWKykgBjYqyUW7Tor6SVGQoKF5iMwdcOmDCAhZhQAl2aRoIdGEhAWJ2qUaoRmVhgGJRIGaBBEM0wAKalr9vfbu9HR9P/V6vvR/p/y//71QAAAB7fO5JJhG3IXegEMJCTLDQ+MtMRsE4wXkmDaSRPMKII417QQYX3VUaW7EYn72yl2n91lbPZ/0/9//tSxNmACAAjHTXggCJpEiIDP4AAdnTTX/t/7af+sCIwwUUkvUBQgChUoYJqZ/0YDQCpmEDgIRh7YT8YrOYgHKzleZiZYO4eYbZtE9GeiOZHERiQClALVnUya7au2yVX0fV1/9f/u3ftv/qd+r6fs+UVUDMKDDJSk0RKN5hz3P4wc0JdMZ4B5DHngjMxJ95hPWfcwjGDxC09htDXrpMyI4x6XTFg8MSikwmDQgKK/kFa4Z2fiP1+h2xOzOLVZ8gv/Qu7/Wj0yq/dvn+hzm2C0Mv/+1LEygIKQH8qfeQAKSkFZHW/7MxkBAMwEOMKIzH0w1CrMDPByjDgAEExjIPLMeYUMzylEggxpoMPMJDBajBLgNEwLcB+A90kDemgRHQtsDaoesTqvtMm/+v+fo0XNq/93/b/0fTpvV8nH/b/yqpNAwOETDwqMflEzcjDZcPMGmChDF7QdExp0F8MWqbIj6rGgsxsYOuP83c3MxDQJ1MoEwxuNTEwmMIAwFA9ak/r///39d3b3rDlP2T/r2JY5XusR/2+b+3v3t7P6fpAFLjqhf/7UsTZggiQKyut+yZhSwWi6a/wkKb+v81lYYtSYJDBjQziY6Me0RYyGWoj3fXrMcUOw45hNDLjHhUwsCL4utEX+lr763/Zzn087/yP+n3dUW0Iq8x//V/9lUyzAQSMNi0xsUDMaRNaRYwXsKdMVEBtjFeAKsxnVdbP3rW5DHRQyEwiwEyMEHAmzAlAFgDuuwN8qA1KMDHjwBgglM0X18w3t//qPev1J/0jqkfkl9fp7K+qmvqlXbk6emiuowcCMMBzGQ4ywhNXSjrLEwYcHqMY//tSxOuCC4wtDA3/hIFvDSIVv9CYMAADJvBWkyVaEZPjgdljHthOk69kA16U8znNAyOIExNEAwOAMtUYFACgOgX////nKxlknmVvV+2i/TbQi2x3aoyDDWp3dj/fVk0+/+inWV0MY1OgYgAAABhIGEiFJGlpUAkCmBgwYdIZlBeHUzSYJ2ACmELC7hpyAvmYSABaHRmpogcAj8HCgYBooMMf+ktZXfZT7/o7f+Hs/1dyVdNNmj93+nsX1VCQ4uKEAwKGTIQQ0AdOFWDBMARsxLn/+1LE7QILqD8MDn+EgSSFZHXPbMwAhMdfD5jGOWZI49FbpMT5Duj42tN6vQ0klzK5aMUCsCgBMEIAysMi/n//9+93Lb+JuxXlP/d3qvsb2X6yV+Zo7v0XN7f8jUlD0GAgYGhSYRCYYikSZAIYaG0efcLQYXECHGObnR5/WZ9sY8ODwmErATRgkoB+YFUAOAesmBwiQGnLgYcaDbgs85+8paOqyS9d+l/06HSldjNjfyKEX9Xc53/7XX7K2qw1mAJoz/2vMlUkNChlR8FmEiCsZP/7UsT3g8xQaQwOfoTBpIfhQb/0kMABRnPDnmVJnWfHVzRkCDonZ4xrTWZedGKD5gIMyF1mSwNeVyX19HaVT1/bHIU9v7r/+jp+o/6rKn2f9GtGYQh5ghIYuimZPxsf2YGcE1GFxgnpgu4MKY5YTfH4TF+ZjpAJwYSWAkmCRABQKBUwB6AHBDgaIgBgBQN5xnF/tMf245v0L2JV/T/rK/0/p7NnZqr2dvu9ImEVVDUaACigAlKAE8eAlTAlwAowVAB1MURANTHbw5wxKFqSNVZY//tSxO+CCjQrH65/ZmF1iCHVv/CQBTDWw9A6FrzWLyM0JUx2WjCgvHQQlCJAZXsie+ZYQ3XmTp+PnHmlLatw73mOTUqx7WPapTPpULD2Peni6zjuotHtc8UOt+m6pS20VUEIoCABCcwQEYwpIMxQQQyroU5cTQwEsIQMfPFVT/YSXAx8ECnGhPQwT0AABwLqFdYA5ADSjQMCNCywXZzvvMkPr1p+3WbV/XXb+dusbtqbs/X1NTfFnimuxskS/0JXatjePFCbc0howWlrWQJDRMP/+1LE9gIMQEEMDv6GgTwFoyWfbJCaA7mE6AMELGIGACBi4wVaYXQp/mUQJkhg9wX2a/pRmhbmOzYYaIJgEPEIDVekCzai/9f//93Y6MZrOemvZ/0aKKSMx/7/f+70tfq8f617dykAQkCoqsSgERBAEiUwQTDDqlMjag4yvzBQAacxXAGlOswERzFTgAUD2IkA2oFwM9gYBhIgiKYAwcCwAf8fSKq/ovX6+r+o920qSm//kOKLRuEWm3d0MneyRr+637//TUgrJUmw4oBm5uAx9f/7UsT7ggsMPwwN/oTBxw1hmf4JUDJghQBsYgKABGLDhOBhBqi8YIWlumCThcRn6emSVYYmM5g0eBQOigEUgk00Ge/Xf//+g0u0uSrpyHC2zd2f9f1TqlxU8e/JI3+LNF6aGobKOZIrOGEAQAJolUBDITCgoAJTMGLAxLxzVDOMJNCEjGBRjo7osJgMXLAjAPuFsDd40A0UGwMpgIHF0AYRgLgEO8OSkta9s+3bX9vzd6TS/gT+917nO1sWllw39FLP7n3dNbuuxG1te2lYEMIq//tSxPQCDRCTCg7+hoFhB+HVr/CQsKZojmEGGyGfyhhNgfmTsBuZoAq5hOYfmr7dYYEw25jdkYYumAmAWGSEGTTae1GFc7+v//+6rFq1az1lv2bNa9Ppty3VoTuzH91zPo/0I10qAECC5k7SoACDoAqKAGgqA9jgKQYAeBUmE0A3piSQ+qcWgA+mIxAU52csGsBiZlCxjoBjQ6DgQnoz2GsUausI+qk0338ojv/0ReDt2M62KV+1u70oRL/0Pfbkt7vpQaS8pMdS2Jg5a5bwxoH/+1LE8YML7GsOzn6mQYGH4YWv8JA0Q456swugcDLxDQM5cWYwWtkjsW35MD4fwUDPBINQUA9GQICEA1AQtRj8HW2T6BJu3+/1HWvYvQtC70T1CnhhE2xVxKzY8gbVsFTq7U0rFlivRRk2FszWWuuP3MpURn1bktlF4kERk4BlqBJQwfcEiMKrHaDUeQZ4wqMBqPONTYRgzIHBxcPBqv3TgKly7////825RDd1H9rcdsQ15JmtSP7puib+p819lqH9iLK9PZLdVlwGLKBtx9sU8P/7UsTvggx0aQqufqZBTwfiJZ9skOOOnQCiZ+NZjIC5iC1pz7XxgQIY6BSqLYoNmKcWM+jfK/0bmX9B6Xm0uTr+3lJBO9L5OpfT0z3jhGVKZh5Kiyx3rxovXSmMwFG2alljCCUxWKNZ1TGEArMlJI01ik1TLOBjPNSDUC0x0WAAGwKRLuYa4UflE/RS6lq1OzUWpawOBk6Eg8DILGiwFaSPVAVcNEirhixqQkaLGrBDU8Ooh0JZYedQRUDR7oBXw7+lYCfyISxk8RfEsqWAoiAR//tSxPGCjJCRCq/wSoGVDSEBrxSoA1hlbVpLAp/J7q4c9rQVAODQwTXXAv5TVL5I0MUSAb4/DXQKqZQYUTUufUnFFwHgKDIkNGhUUbiwr/5oGRQSP//////+LC+VCos+LC4jMmQkK0xBTUUzLjEwMFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVX/+1LE6oIKnD8KDf9mQTiNIumuiNhVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVf/7UsT3Aw6QRQAN+2ZBTYnZSYeZyFVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV';
  function createStopRingtone() {
    let timer = null; let ringing = false; let buffer = null; let decoding = false;
    const audio = new Audio(STOP_RING_SRC);
    audio.preload = 'auto'; audio.volume = 1;
    function decode() {
      const ctx = ensureAudio();
      if (!ctx || buffer || decoding) return;
      decoding = true;
      try {
        const bin = atob(STOP_RING_SRC.split(',')[1]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        ctx.decodeAudioData(bytes.buffer.slice(0), (b) => { buffer = b; decoding = false; }, () => { decoding = false; });
      } catch { decoding = false; }
    }
    function unlock() {
      const ctx = ensureAudio();
      if (ctx) ctx.resume().catch(() => {});
      decode();
      /* فك قفل عنصر الصوت نفسه داخل ضغطة المستخدم (شرط iOS) */
      if (!ringing) {
        audio.muted = true;
        const p = audio.play();
        const done = () => { try { audio.pause(); audio.currentTime = 0; } catch {} audio.muted = false; };
        if (p && p.then) p.then(done).catch(() => { audio.muted = false; }); else done();
      }
    }
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('touchend', unlock, { passive: true });
    function burst() {
      if (!ringing) return;
      const ctx = ensureAudio();
      if (ctx && ctx.state === 'running' && buffer) {
        try {
          const src = ctx.createBufferSource(); const g = ctx.createGain();
          src.buffer = buffer; g.gain.value = 1;
          src.connect(g).connect(ctx.destination); src.start();
        } catch {}
      } else {
        decode();
        try { audio.muted = false; audio.currentTime = 0; const p = audio.play(); if (p && p.catch) p.catch(() => {}); } catch {}
      }
      if (navigator.vibrate) navigator.vibrate([300, 120, 300]);
    }
    return {
      start() { if (ringing) return; ringing = true; decode(); burst(); timer = setInterval(burst, 1800); },
      stop() { ringing = false; clearInterval(timer); timer = null; try { audio.pause(); } catch {} if (navigator.vibrate) navigator.vibrate(0); },
      unlock,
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
      <div class="notif-actions">
        <button class="notif-read-all" type="button" data-notif-read-all>${icon('check')} ${L('تمييز الكل كمقروء', 'Mark all as read')}</button>
        <button class="notif-clear-all" type="button" data-notif-clear-all>${icon('trash')} ${L('مسح الكل', 'Clear all')}</button>
      </div>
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
      const clearAllBtn = wrap.querySelector('[data-notif-clear-all]');
      if (clearAllBtn) clearAllBtn.disabled = !items.length;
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
    wrap.querySelector('[data-notif-clear-all]').addEventListener('click', async () => {
      if (!items.length) return;
      const ok = await confirmDialog(L('حذف كل الإشعارات؟ لا يمكن التراجع.',
        'Delete all notifications? This cannot be undone.'));
      if (!ok) return;
      try {
        await api('/api/notifications/clear-all', { method: 'POST', body: {}, token: getToken() });
        items = []; render(); renderNotifBadge(badge, 0);
        toast(L('تم مسح الإشعارات', 'Notifications cleared'));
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
    toast, confirmDialog, promptDialog, alertDialog, installBackGuard, session, api, isTransientError, verifyWithRetry, hideBootSplash, initMap, addMapTiles, MAP_TILE_URL, originIcon, destIcon, dest2Icon, glossyPinIcon, glossyPinHtml, mascotPinIcon, mascotPinHtml, gradientRouteLayer, remainingRouteCoords, meIcon, driverMapIcon, vehicleMapIcon, classVehicleType, customerMapIcon, createSmoothMarker, bearingDeg, lerpAngle, prefersReducedMotion, sourceMapIcon, homeMapIcon, mapLinks,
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
