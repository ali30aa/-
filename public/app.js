'use strict';
/* تكسي العراق — واجهة الراكب: حجز، تتبّع حي، دردشة، محفظة، كوبونات، دعم */
(() => {
  const { CITIES, CATEGORIES, fmt, $, esc, toast, api } = window.Taxi;
  const BAGHDAD = { lat: 33.3152, lng: 44.3661, name: 'بغداد (مركز المدينة)' };
  const AIRPORTS = [
    { name: 'مطار بغداد الدولي', lat: 33.2625, lng: 44.2346 },
    { name: 'مطار البصرة الدولي', lat: 30.5491, lng: 47.6621 },
    { name: 'مطار أربيل الدولي', lat: 36.2376, lng: 43.9632 },
    { name: 'مطار النجف الدولي', lat: 31.9892, lng: 44.4040 },
    { name: 'مطار السليمانية الدولي', lat: 35.5608, lng: 45.3147 },
    { name: 'مطار الموصل الدولي', lat: 36.3058, lng: 43.1474 },
    { name: 'مطار كركوك الدولي', lat: 35.4700, lng: 44.3450 },
  ];
  const FALLBACK_PRICING = {
    categories: {
      economy: { base: 1500, perKm: 500, perMin: 100, min: 3000 },
      super: { base: 2500, perKm: 750, perMin: 150, min: 5000 },
      plus: { base: 4000, perKm: 1100, perMin: 200, min: 8000 },
    },
    surge: 1, intercityPerKm: 450, intercityMin: 25000, airportFee: 5000,
  };
  const STATUS_AR = {
    searching: 'جارٍ البحث عن سائق', accepted: 'قبل السائق طلبك', arriving: 'السائق في الطريق إليك',
    arrived: 'السائق وصل إلى نقطة الانطلاق', in_progress: 'رحلتك جارية', completed: 'اكتملت الرحلة', cancelled: 'أُلغيت الرحلة',
  };
  const STATUS_STEP = { searching: 0, accepted: 1, arriving: 2, arrived: 3, in_progress: 4, completed: 5, cancelled: 0 };
  const ETA = { economy: 'يصل خلال 3–6 دقائق', super: 'يصل خلال 4–8 دقائق', plus: 'يصل خلال 5–10 دقائق' };

  /* ---------- الحالة ---------- */
  let user = null, token = null;
  try {
    user = JSON.parse(localStorage.getItem('taxi_user') || 'null');
    token = localStorage.getItem('taxi_token') || null;
  } catch { user = null; }
  let favorites = [];
  try { favorites = JSON.parse(localStorage.getItem('taxi_favs') || '[]'); } catch { favorites = []; }

  let config = null;
  let map = null, fromMarker = null, toMarker = null, driverMarker = null, myMarker = null, routeLine = null;
  let nearbyLayer = null, nearbyDrivers = [];
  let from = null, to = null, routeInfo = null, quotes = {};
  let category = 'economy', payment = 'cash', coupon = '', tripType = 'city';
  let socket = null, ride = null, requesting = false, selectedRate = 5;
  let gpsWatchId = null;
  const recentOwnChat = []; // لمنع تكرار صدى رسائلي
  const deductedRides = new Set();

  const isIntercity = () => tripType === 'intercity' || (routeInfo && routeInfo.distanceKm > 60);
  const isAirport = () => tripType === 'airport';
  const saveUser = () => {
    if (user) localStorage.setItem('taxi_user', JSON.stringify(user));
    else localStorage.removeItem('taxi_user');
    if (token) localStorage.setItem('taxi_token', token);
    else localStorage.removeItem('taxi_token');
  };
  const normalizeDigits = (s) => String(s || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));

  /* ---------- الخريطة ---------- */
  function initMapSafe() {
    try {
      map = window.Taxi.initMap('map');
      nearbyLayer = L.layerGroup().addTo(map);
      map.on('click', onMapClick);
      setTimeout(() => map && map.invalidateSize(), 300);
    } catch {
      map = null;
      toast('تعذّر تحميل الخريطة، لكن تقدر تحجز بالبحث عن الأماكن');
    }
  }

  async function onMapClick(e) {
    if (ride) { toast('عندك رحلة جارية الآن'); return; }
    const { lat, lng } = e.latlng;
    const which = !from ? 'from' : 'to';
    const input = which === 'from' ? $('fromInput') : $('toInput');
    input.value = 'جارٍ تحديد العنوان…';
    const name = await window.Taxi.reverseName(lat, lng);
    setPoint(which, { lat, lng, name });
    toast(which === 'from' ? 'تم تحديد نقطة الانطلاق 📍' : 'تم تحديد الوجهة 🏁');
  }

  function drawMarker(which) {
    if (!map) return;
    const place = which === 'from' ? from : to;
    const old = which === 'from' ? fromMarker : toMarker;
    if (old) { map.removeLayer(old); }
    let marker = null;
    if (place) {
      marker = L.marker([place.lat, place.lng], {
        icon: window.Taxi.pinIcon(which === 'from' ? '🟢' : '🏁', which === 'from' ? 'me' : 'dest'),
      }).addTo(map).bindTooltip(place.name);
    }
    if (which === 'from') fromMarker = marker; else toMarker = marker;
  }

  function setPoint(which, place, opts = {}) {
    if (which === 'from') { from = place; $('fromInput').value = place ? place.name : ''; }
    else { to = place; $('toInput').value = place ? place.name : ''; }
    hideSuggest(which);
    drawMarker(which);
    if (map && place && opts.fly !== false && !(from && to)) map.flyTo([place.lat, place.lng], Math.max(map.getZoom(), 13));
    updateRoute();
  }

  async function updateRoute() {
    if (!from || !to) {
      routeInfo = null; quotes = {};
      if (routeLine && map) { map.removeLayer(routeLine); routeLine = null; }
      $('routeInfo').classList.add('hidden');
      $('catsWrap').classList.add('hidden');
      $('fareBreakdown').classList.add('hidden');
      renderOrderBtn();
      return;
    }
    $('routeInfo').classList.remove('hidden');
    $('routeInfo').innerHTML = '<span class="muted small pulse">جارٍ حساب المسار والسعر الثابت…</span>';
    const info = await window.Taxi.route(from, to);
    if (!from || !to) return; // تغيّرت النقاط أثناء الحساب
    routeInfo = info;

    // مسافة طويلة = بين المحافظات تلقائياً
    if (info.distanceKm > 60 && tripType === 'city') {
      setTripType('intercity', { silent: true });
      toast('المسافة طويلة، فعّلنا لك وضع «بين المحافظات» 🛣️');
    }

    if (map) {
      if (routeLine) map.removeLayer(routeLine);
      routeLine = L.polyline(info.coords, { color: '#0a7a5c', weight: 5, opacity: 0.85 }).addTo(map);
      map.fitBounds(routeLine.getBounds(), { padding: [36, 36] });
    }
    renderRouteInfo();
    await fetchQuotes();
  }

  function renderRouteInfo() {
    if (!routeInfo) return;
    const badges = [
      isIntercity() ? '<span class="badge">🛣️ بين المحافظات</span>' : '',
      isAirport() ? '<span class="badge">✈️ رحلة مطار</span>' : '',
      routeInfo.estimated ? '<span class="badge gray">مسار تقديري</span>' : '',
    ].join(' ');
    $('routeInfo').innerHTML =
      `<b>${esc(from.name)}</b> ← <b>${esc(to.name)}</b><br>` +
      `<span class="muted small">المسافة ${routeInfo.distanceKm.toFixed(1)} كم • المدة التقريبية ${routeInfo.durationMin} دقيقة</span> ${badges}`;
  }

  /* ---------- الأسعار ---------- */
  function localQuote(cat) {
    const pricing = (config && config.pricing) || FALLBACK_PRICING;
    const p = (pricing.categories && pricing.categories[cat]) || FALLBACK_PRICING.categories[cat];
    const d = routeInfo.distanceKm, m = routeInfo.durationMin;
    let base = p.base, distanceFare, timeFare = Math.round(p.perMin * m), minFare = p.min;
    if (isIntercity()) {
      base = 0; timeFare = 0;
      distanceFare = Math.round(d * (pricing.intercityPerKm || FALLBACK_PRICING.intercityPerKm));
      minFare = pricing.intercityMin || FALLBACK_PRICING.intercityMin;
    } else {
      distanceFare = Math.round(p.perKm * d);
    }
    const airportFee = isAirport() ? (pricing.airportFee || FALLBACK_PRICING.airportFee) : 0;
    const surge = pricing.surge || 1;
    let fare = Math.round((base + distanceFare + timeFare + airportFee) * surge);
    const minApplied = fare < minFare;
    if (minApplied) fare = minFare;
    let discount = 0;
    const c = config && config.coupons && config.coupons.find((x) => x.code === coupon);
    if (c && coupon) discount = Math.round(fare * (c.percent || 0) / 100);
    return { fare, base, distanceFare, timeFare, airportFee, surge, discount, total: fare - discount, minApplied };
  }

  async function fetchQuotes() {
    if (!routeInfo) return;
    const payloadBase = {
      distanceKm: routeInfo.distanceKm, durationMin: routeInfo.durationMin,
      intercity: !!isIntercity(), airport: !!isAirport(), coupon: coupon || '',
    };
    const results = await Promise.all(Object.keys(CATEGORIES).map(async (cat) => {
      try {
        const q = await window.Taxi.api('/api/quote', {
          method: 'POST', body: JSON.stringify({ ...payloadBase, category: cat }),
        });
        return [cat, q];
      } catch {
        return [cat, localQuote(cat)]; // رجوع آمن حتى لا يتعطل الحجز
      }
    }));
    quotes = Object.fromEntries(results);
    renderRouteInfo();
    renderCats();
    renderFare();
    renderOrderBtn();
    updateCouponMsg();
  }

  function renderCats() {
    $('catsWrap').classList.remove('hidden');
    $('cats').innerHTML = Object.entries(CATEGORIES).map(([key, c]) => {
      const q = quotes[key];
      const near = nearbyDrivers.filter((d) => d.category === key).length;
      const eta = near ? `${ETA[key]} • ${near} قريب منك` : ETA[key];
      return `<button type="button" class="cat ${key === category ? 'on' : ''}" data-cat="${key}">
        <span class="ic">${c.icon}</span>
        <span class="meta"><b>${esc(c.name)}</b><span>${esc(c.desc)} • ${esc(eta)}</span></span>
        <span class="price">${q ? fmt(q.total) : '—'}</span>
      </button>`;
    }).join('');
    $('cats').querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        category = btn.dataset.cat;
        renderCats(); renderFare(); renderOrderBtn();
      });
    });
  }

  function renderFare() {
    const q = quotes[category];
    const box = $('fareBreakdown');
    if (!q) { box.classList.add('hidden'); return; }
    const lines = [];
    if (q.base) lines.push(`<div><span>أجرة الانطلاق</span><span>${fmt(q.base)}</span></div>`);
    if (q.distanceFare) lines.push(`<div><span>أجرة المسافة (${routeInfo.distanceKm.toFixed(1)} كم)</span><span>${fmt(q.distanceFare)}</span></div>`);
    if (q.timeFare) lines.push(`<div><span>أجرة الوقت (${routeInfo.durationMin} دقيقة)</span><span>${fmt(q.timeFare)}</span></div>`);
    if (q.airportFee) lines.push(`<div><span>رسوم المطار</span><span>${fmt(q.airportFee)}</span></div>`);
    if (q.surge && q.surge > 1) lines.push(`<div><span>طلب مرتفع ×${q.surge}</span><span></span></div>`);
    if (q.minApplied) lines.push(`<div><span>طُبّق الحد الأدنى للأجرة</span><span></span></div>`);
    if (q.discount) lines.push(`<div style="color:var(--green)"><span>خصم الكوبون ${esc(coupon)}</span><span>− ${fmt(q.discount)}</span></div>`);
    lines.push(`<div class="tot"><span>السعر الثابت النهائي</span><span>${fmt(q.total)}</span></div>`);
    box.innerHTML = lines.join('');
    box.classList.remove('hidden');
  }

  function renderOrderBtn() {
    const btn = $('orderBtn');
    const q = quotes[category];
    if (requesting) { btn.disabled = true; btn.textContent = 'جارٍ إرسال الطلب…'; return; }
    if (!from || !to || !q) {
      btn.disabled = true;
      btn.textContent = !from ? 'حدّد نقطة الانطلاق أولاً' : !to ? 'حدّد الوجهة لعرض السعر الثابت' : 'جارٍ حساب السعر…';
      return;
    }
    btn.disabled = false;
    const scheduled = $('schedInput').value;
    btn.textContent = !user
      ? `سجّل دخولك للطلب • ${fmt(q.total)}`
      : `${scheduled ? '🕐 جدولة الطلب' : '🚕 اطلب الآن'} • ${fmt(q.total)}`;
  }

  /* ---------- نوع الرحلة والمطارات ---------- */
  function setTripType(type, opts = {}) {
    tripType = type;
    document.querySelectorAll('#tripChips .chip').forEach((c) => c.classList.toggle('on', c.dataset.trip === type));
    $('airportRow').classList.toggle('hidden', type !== 'airport');
    if (type === 'airport') renderAirports();
    if (!opts.silent) {
      if (type === 'airport') toast('رحلة مطار ✈️ اختر المطار كوجهة أو حدّد وجهتك');
      else if (type === 'intercity') toast('وضع بين المحافظات 🛣️ سعر خاص للمسافات الطويلة');
      if (routeInfo) { renderRouteInfo(); fetchQuotes(); }
    }
  }

  function renderAirports() {
    const ref = from || (map ? { lat: map.getCenter().lat, lng: map.getCenter().lng } : BAGHDAD);
    const sorted = [...AIRPORTS].sort((a, b) =>
      window.Taxi.haversineKm(ref, a) - window.Taxi.haversineKm(ref, b));
    $('airportChips').innerHTML = sorted.map((a, i) =>
      `<button type="button" class="chip" data-airport="${i}">✈️ ${esc(a.name.replace(' الدولي', ''))}</button>`).join('');
    $('airportChips').querySelectorAll('[data-airport]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const a = sorted[Number(btn.dataset.airport)];
        setPoint('to', { lat: a.lat, lng: a.lng, name: a.name });
        toast(`الوجهة: ${a.name} ✈️`);
      });
    });
  }

  /* ---------- المدن ---------- */
  function renderCities() {
    $('cityChips').innerHTML = CITIES.map((c, i) =>
      `<button type="button" class="chip ${i === 0 ? 'on' : ''}" data-city="${i}">${esc(c.name)}</button>`).join('');
    $('cityChips').querySelectorAll('[data-city]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = CITIES[Number(btn.dataset.city)];
        $('cityChips').querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x === btn));
        if (map) map.flyTo([c.lat, c.lng], 12);
        if (tripType === 'airport') renderAirports();
        toast(`أنت الآن تستعرض ${c.name} — انقر على الخريطة أو ابحث عن مكان`);
      });
    });
  }

  /* ---------- بحث الأماكن ---------- */
  const suggestState = { from: [], to: [] };
  function hideSuggest(which) { $(which + 'Suggest').innerHTML = ''; }

  function attachSearch(which) {
    const input = $(which + 'Input');
    let timer = null, seq = 0;
    input.addEventListener('input', () => {
      // تعديل النص يدوياً يلغي النقطة المحددة سابقاً
      if (which === 'from' && from && input.value !== from.name) { from = null; drawMarker('from'); updateRoute(); }
      if (which === 'to' && to && input.value !== to.name) { to = null; drawMarker('to'); updateRoute(); }
      clearTimeout(timer);
      const q = input.value.trim();
      if (q.length < 2) { hideSuggest(which); return; }
      timer = setTimeout(async () => {
        const mySeq = ++seq;
        $(which + 'Suggest').innerHTML = '<div class="suggest"><p class="small muted" style="padding:12px 14px;margin:0">جارٍ البحث…</p></div>';
        try {
          const results = await window.Taxi.searchPlaces(q);
          if (mySeq !== seq) return;
          suggestState[which] = results;
          $(which + 'Suggest').innerHTML = results.length
            ? `<div class="suggest">${results.map((r, i) =>
                `<button type="button" data-idx="${i}">📍 ${esc(r.name)}</button>`).join('')}</div>`
            : '<div class="suggest"><p class="small muted" style="padding:12px 14px;margin:0">ما لقينا نتائج — جرّب اسماً آخر أو انقر على الخريطة</p></div>';
          $(which + 'Suggest').querySelectorAll('[data-idx]').forEach((btn) => {
            btn.addEventListener('click', () => setPoint(which, suggestState[which][Number(btn.dataset.idx)]));
          });
        } catch {
          if (mySeq === seq) {
            $(which + 'Suggest').innerHTML = '<div class="suggest"><p class="small muted" style="padding:12px 14px;margin:0">تعذّر البحث الآن — انقر على الخريطة لتحديد المكان</p></div>';
          }
        }
      }, 400);
    });
    input.addEventListener('blur', () => setTimeout(() => hideSuggest(which), 250));
  }

  /* ---------- GPS حقيقي ---------- */
  function showMyMarker(lat, lng) {
    if (!map) return;
    if (myMarker) myMarker.setLatLng([lat, lng]);
    else {
      myMarker = L.marker([lat, lng], { icon: window.Taxi.pinIcon('🧍', 'me') })
        .addTo(map).bindTooltip('موقعك الحالي');
    }
  }

  function startGpsWatch() {
    if (gpsWatchId !== null || !navigator.geolocation) return;
    gpsWatchId = navigator.geolocation.watchPosition(
      (pos) => showMyMarker(pos.coords.latitude, pos.coords.longitude),
      () => { /* صامت: التتبع إضافي */ },
      { enableHighAccuracy: true, maximumAge: 10000 },
    );
  }

  function locateMe(setAsFrom) {
    if (!navigator.geolocation) {
      toast('جهازك لا يدعم تحديد الموقع — حدّدنا بغداد كنقطة انطلاق');
      if (setAsFrom) setPoint('from', { ...BAGHDAD });
      return;
    }
    toast('جارٍ تحديد موقعك GPS… 🎯');
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude: lat, longitude: lng } = pos.coords;
        showMyMarker(lat, lng);
        startGpsWatch();
        if (map) map.flyTo([lat, lng], Math.max(map.getZoom(), 14));
        if (setAsFrom || !from) {
          const name = await window.Taxi.reverseName(lat, lng);
          setPoint('from', { lat, lng, name: `موقعي الحالي — ${name}` }, { fly: false });
          toast('تم تحديد موقعك كنقطة انطلاق 🎯');
        }
      },
      () => {
        toast('تعذّر الوصول لموقعك — تأكد من سماح الموقع، وحدّدنا بغداد مؤقتاً');
        if (map) map.flyTo([BAGHDAD.lat, BAGHDAD.lng], 12);
        if (setAsFrom && !from) setPoint('from', { ...BAGHDAD });
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 30000 },
    );
  }

  async function autoLocateIfAllowed() {
    try {
      if (!navigator.permissions) return;
      const perm = await navigator.permissions.query({ name: 'geolocation' });
      if (perm.state === 'granted') locateMe(true);
    } catch { /* تجاهل */ }
  }

  /* ---------- الأماكن المفضلة ---------- */
  function saveFavorites() { localStorage.setItem('taxi_favs', JSON.stringify(favorites)); }
  function renderFavorites() {
    const box = $('favChips');
    if (!favorites.length) {
      box.innerHTML = '<span class="muted small">لا أماكن محفوظة بعد — حدّد وجهة واحفظها كبيت أو عمل لتصلها بنقرة واحدة.</span>';
      return;
    }
    box.innerHTML = favorites.map((f, i) =>
      `<button type="button" class="chip fav-chip" data-fav="${i}">${esc(f.icon || '⭐')} ${esc(f.label)}<span class="del" data-del="${i}" title="حذف">✕</span></button>`).join('');
    box.querySelectorAll('[data-fav]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        const del = e.target.closest('[data-del]');
        const idx = Number(btn.dataset.fav);
        if (del) {
          const removed = favorites.splice(idx, 1)[0];
          saveFavorites(); renderFavorites();
          toast(`حذفنا «${removed.label}» من المفضلة`);
          return;
        }
        const f = favorites[idx];
        setPoint('to', { lat: f.lat, lng: f.lng, name: f.name });
        toast(`الوجهة: ${f.label} — ${f.name}`);
      });
    });
  }

  function saveFavorite(label, icon) {
    if (!to) { toast('حدّد الوجهة أولاً ثم احفظها'); $('toInput').focus(); return; }
    const existing = favorites.findIndex((f) => f.label === label);
    const entry = { label, icon, name: to.name, lat: to.lat, lng: to.lng };
    if (existing >= 0) favorites[existing] = entry; else favorites.push(entry);
    saveFavorites(); renderFavorites();
    toast(`حفظنا «${label}»: ${to.name} ⭐`);
  }

  /* ---------- تسجيل الدخول ---------- */
  function renderAuth() {
    const box = $('authBox');
    if (user) {
      box.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px">
          <div class="avatar" aria-hidden="true">🙂</div>
          <div style="flex:1;min-width:0">
            <b>أهلاً، ${esc(user.name)}</b>
            <div class="muted small" dir="ltr" style="text-align:right">${esc(user.phone)}</div>
            <div class="small">👛 رصيد المحفظة: <b style="color:var(--green)">${fmt(user.wallet || 0)}</b></div>
          </div>
          <button class="btn ghost sm" id="logoutBtn" type="button">خروج</button>
        </div>`;
      $('logoutBtn').addEventListener('click', () => {
        if (ride) { toast('أنهِ رحلتك الجارية قبل تسجيل الخروج'); return; }
        user = null; token = null; saveUser();
        if (socket) { socket.disconnect(); socket = null; }
        ensureSocket();
        renderAuth(); renderWallet(); renderPayChips(); renderOrderBtn();
        toast('تم تسجيل الخروج، نراك قريباً 👋');
      });
      return;
    }
    box.innerHTML = `
      <h3>📱 سجّل دخولك برقم هاتفك</h3>
      <p class="muted small">تقدر تتصفح وتحسب السعر بدون تسجيل، والطلب يحتاج دخولك حتى يتواصل وياك السائق.</p>
      <div class="field"><label for="phoneInput">رقم الهاتف</label>
        <input class="input" id="phoneInput" type="tel" inputmode="tel" placeholder="07xxxxxxxxx"
          autocomplete="tel" style="direction:ltr;text-align:left"></div>
      <button class="btn primary" id="otpBtn" type="button">إرسال رمز التحقق</button>
      <div id="otpStep" class="hidden">
        <div class="demo-code">
          <span class="small muted">رمز التحقق التجريبي (يظهر هنا للتجربة فقط)</span>
          <b id="demoCode">----</b>
        </div>
        <div class="field"><label for="nameInput">اسمك</label>
          <input class="input" id="nameInput" type="text" placeholder="مثلاً: علي محمد" autocomplete="name"></div>
        <div class="field"><label for="codeInput">رمز التحقق</label>
          <input class="input" id="codeInput" type="text" inputmode="numeric" placeholder="أدخل الرمز"
            autocomplete="one-time-code" style="direction:ltr;text-align:center;letter-spacing:6px;font-size:1.2rem"></div>
        <button class="btn yellow" id="verifyBtn" type="button">تأكيد الدخول ✓</button>
        <button class="btn ghost" id="resendBtn" type="button" style="margin-top:8px">إعادة إرسال الرمز</button>
      </div>`;

    const requestOtp = async () => {
      const phone = normalizeDigits($('phoneInput').value).replace(/[\s-]/g, '');
      if (!/^\+?\d{10,15}$/.test(phone)) { toast('أدخل رقم هاتف صحيح، مثل 07701234567'); $('phoneInput').focus(); return; }
      $('otpBtn').disabled = true; $('otpBtn').textContent = 'جارٍ الإرسال…';
      try {
        const res = await api('/api/auth/request-otp', { method: 'POST', body: JSON.stringify({ phone }) });
        $('otpStep').classList.remove('hidden');
        $('demoCode').textContent = res.demoCode || '----';
        if (res.demoCode) $('codeInput').value = res.demoCode;
        toast('وصل رمز التحقق التجريبي — أدخل اسمك وأكّد الدخول');
        $('nameInput').focus();
      } catch (err) {
        toast(err.message || 'تعذّر إرسال الرمز، حاول مرة أخرى');
      } finally {
        $('otpBtn').disabled = false; $('otpBtn').textContent = 'إرسال رمز التحقق';
      }
    };
    $('otpBtn').addEventListener('click', requestOtp);
    $('resendBtn').addEventListener('click', requestOtp);
    $('phoneInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') requestOtp(); });

    $('verifyBtn').addEventListener('click', async () => {
      const phone = normalizeDigits($('phoneInput').value).replace(/[\s-]/g, '');
      const code = normalizeDigits($('codeInput').value).trim();
      const name = $('nameInput').value.trim();
      if (!name) { toast('اكتب اسمك حتى يعرفك السائق'); $('nameInput').focus(); return; }
      if (!code) { toast('أدخل رمز التحقق'); $('codeInput').focus(); return; }
      $('verifyBtn').disabled = true; $('verifyBtn').textContent = 'جارٍ التأكيد…';
      try {
        const res = await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ phone, code, name }) });
        user = res.user; token = res.token || null; saveUser();
        ensureSocket();
        if (socket && socket.connected) socket.emit('register', { role: 'passenger', id: user.id, name: user.name });
        renderAuth(); renderWallet(); renderPayChips(); renderOrderBtn(); prefillSupport();
        toast(`أهلاً بيك ${user.name} 🎉 تقدر تطلب الآن`);
      } catch (err) {
        toast(err.message || 'الرمز غير صحيح، جرّب مرة أخرى');
        $('verifyBtn').disabled = false; $('verifyBtn').textContent = 'تأكيد الدخول ✓';
      }
    });
  }

  /* ---------- الدفع والكوبون ---------- */
  function renderPayChips() {
    document.querySelectorAll('#payChips .chip').forEach((c) =>
      c.classList.toggle('on', c.dataset.pay === payment));
    $('walletChip').textContent = user ? `👛 المحفظة (${fmt(user.wallet || 0)})` : '👛 المحفظة';
  }

  function updateCouponMsg() {
    const msg = $('couponMsg');
    if (!coupon) { msg.classList.add('hidden'); return; }
    const q = quotes[category];
    msg.classList.remove('hidden');
    if (q && q.discount > 0) {
      msg.style.color = 'var(--green)';
      msg.textContent = `✅ كوبون ${coupon} مفعّل — وفّرت ${fmt(q.discount)}`;
    } else if (routeInfo) {
      msg.style.color = 'var(--danger)';
      msg.textContent = `الكوبون ${coupon} غير صالح أو لا ينطبق على هذه الرحلة`;
    } else {
      msg.style.color = 'var(--muted)';
      msg.textContent = `سيُطبق كوبون ${coupon} عند حساب السعر`;
    }
  }

  function applyCoupon(code) {
    coupon = String(code || '').trim().toUpperCase();
    $('couponInput').value = coupon;
    if (!coupon) { updateCouponMsg(); if (routeInfo) fetchQuotes(); return; }
    if (config && Array.isArray(config.coupons) && config.coupons.length &&
        !config.coupons.some((c) => c.code === coupon)) {
      toast(`الكوبون ${coupon} غير موجود — شوف العروض المتاحة تحت 🎁`);
    } else {
      toast(`طبّقنا كوبون ${coupon} 🎟️`);
    }
    updateCouponMsg();
    if (routeInfo) fetchQuotes();
  }

  /* ---------- العروض ---------- */
  function renderOffers() {
    const coupons = (config && config.coupons) || [];
    const hero = $('heroCoupon');
    if (coupons.length) {
      const c = coupons[0];
      hero.innerHTML = `<span class="badge">🎁 عرض ترحيبي: خصم ${esc(c.percent)}%</span>
        <span class="code">${esc(c.code)}</span>
        <button type="button" class="btn yellow sm" id="heroCouponBtn">استخدام الكوبون</button>`;
      $('heroCouponBtn').addEventListener('click', () => {
        applyCoupon(c.code);
        $('bookCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    } else {
      hero.innerHTML = '<span class="badge">💰 سعر ثابت قبل التأكيد</span><span class="badge">🛣️ داخل المدينة وبين المحافظات والمطار</span>';
    }
    $('offersList').innerHTML = coupons.length
      ? coupons.map((c) => `
        <div class="offer" style="margin-bottom:10px">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <b style="flex:1">${esc(c.desc || 'خصم على رحلتك')}</b>
            <span class="badge">خصم ${esc(c.percent)}%</span>
          </div>
          <div style="display:flex;align-items:center;gap:10px;margin-top:8px;flex-wrap:wrap">
            <code dir="ltr" style="font-weight:900;letter-spacing:2px">${esc(c.code)}</code>
            <span style="flex:1"></span>
            <button type="button" class="btn yellow sm" data-coupon="${esc(c.code)}">استخدام الكوبون</button>
          </div>
        </div>`).join('')
      : '<p class="muted small">لا عروض متاحة حالياً — تابعنا، العروض تتجدد باستمرار 🎁</p>';
    $('offersList').querySelectorAll('[data-coupon]').forEach((btn) => {
      btn.addEventListener('click', () => {
        applyCoupon(btn.dataset.coupon);
        if (navigator.clipboard) navigator.clipboard.writeText(btn.dataset.coupon).catch(() => {});
        $('bookCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    });
  }

  /* ---------- الاتصال الحي ---------- */
  function ensureSocket() {
    if (socket || typeof window.io === 'undefined') return;
    socket = window.io();
    socket.on('connect', () => {
      if (user) socket.emit('register', { role: 'passenger', id: user.id, name: user.name });
    });
    socket.on('ride:update', (payload) => {
      const r = payload && payload.ride ? payload.ride : payload;
      if (r && r.id) onRideUpdate(r);
    });
    socket.on('driver:location', (loc) => {
      if (!loc || (ride && loc.rideId && loc.rideId !== ride.id)) return;
      showDriverMarker(loc.lat, loc.lng);
    });
    socket.on('chat', onChat);
    socket.on('drivers:nearby', (payload) => {
      nearbyDrivers = Array.isArray(payload) ? payload : (payload && payload.drivers) || [];
      renderNearby();
      if (routeInfo && Object.keys(quotes).length) renderCats();
    });
  }

  function renderNearby() {
    if (!map || !nearbyLayer) return;
    nearbyLayer.clearLayers();
    nearbyDrivers.forEach((d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      L.circleMarker([d.lat, d.lng], {
        radius: 8, color: '#fff', weight: 2, fillColor: '#ffc400', fillOpacity: 0.95,
      }).addTo(nearbyLayer).bindTooltip(`🚕 ${d.name || 'سائق قريب'}`);
    });
  }

  function showDriverMarker(lat, lng) {
    if (!map || typeof lat !== 'number' || typeof lng !== 'number') return;
    if (driverMarker) driverMarker.setLatLng([lat, lng]);
    else {
      driverMarker = L.marker([lat, lng], { icon: window.Taxi.pinIcon('🚗', 'car') })
        .addTo(map).bindTooltip('سائقك');
    }
  }

  /* ---------- طلب الرحلة ---------- */
  function requestRide() {
    if (!user) {
      toast('سجّل دخولك برقم هاتفك حتى تقدر تطلب 🚕');
      $('authCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
      const phone = $('phoneInput');
      if (phone) setTimeout(() => phone.focus(), 450);
      return;
    }
    const q = quotes[category];
    if (!from || !to || !q || !routeInfo) { toast('حدّد الانطلاق والوجهة أولاً'); return; }
    if (payment === 'wallet' && (user.wallet || 0) < q.total) {
      toast(`رصيد محفظتك ${fmt(user.wallet || 0)} لا يكفي (${fmt(q.total)}) — اشحنها أو ادفع نقدي`);
      switchView('wallet');
      return;
    }
    ensureSocket();
    if (!socket || !socket.connected) {
      toast('الاتصال بالخادم غير جاهز الآن — انتظر لحظة وحاول مرة أخرى');
      return;
    }
    const schedVal = $('schedInput').value;
    const scheduledAt = schedVal ? new Date(schedVal).toISOString() : null;
    if (schedVal && new Date(schedVal).getTime() < Date.now() - 60000) {
      toast('وقت الجدولة مضى — اختر وقتاً قادماً أو اتركه فارغاً للطلب الفوري');
      return;
    }
    requesting = true; renderOrderBtn();
    const payload = {
      passengerId: user.id, passengerName: user.name, phone: user.phone,
      from: { lat: from.lat, lng: from.lng, name: from.name },
      to: { lat: to.lat, lng: to.lng, name: to.name },
      category, payment, coupon: coupon || '', scheduledAt,
      intercity: !!isIntercity(), airport: !!isAirport(),
      distanceKm: routeInfo.distanceKm, durationMin: routeInfo.durationMin, total: q.total,
    };
    let acked = false;
    const timer = setTimeout(() => {
      if (!acked && !ride) {
        requesting = false; renderOrderBtn();
        toast('تأخر رد الخادم — تحقق من اتصالك وحاول مرة أخرى');
      }
    }, 20000);
    socket.emit('ride:request', payload, (res) => {
      acked = true; clearTimeout(timer);
      requesting = false; renderOrderBtn();
      if (res && res.ok && res.ride) {
        onRideUpdate(res.ride);
        toast(scheduledAt ? 'تمت جدولة رحلتك 🕐 سنجهّز لك سيارة بالموعد' : 'تم إرسال طلبك، نبحث عن سائق قريب 🚕');
      } else {
        toast((res && res.error) || 'تعذّر إرسال الطلب، حاول مرة أخرى');
      }
    });
  }

  /* ---------- حالة الرحلة ---------- */
  function setBookingVisible(visible) {
    ['heroCard', 'authCard', 'bookCard', 'offersCard'].forEach((id) =>
      $(id).classList.toggle('hidden', !visible));
  }

  function onRideUpdate(r) {
    ride = r;
    if (r.status === 'completed') { onRideCompleted(r); return; }
    if (r.status === 'cancelled') {
      toast('أُلغيت الرحلة — تقدر تطلب من جديد متى ما تريد');
      resetRideUI();
      return;
    }
    setBookingVisible(false);
    $('rateCard').classList.add('hidden');
    $('rideCard').classList.remove('hidden');
    $('rideCard').scrollIntoView({ behavior: 'smooth', block: 'start' });

    const searching = r.status === 'searching';
    $('rideTitle').textContent = STATUS_AR[r.status] || 'حالة الرحلة';
    $('rideSpinner').classList.toggle('hidden', !searching);
    $('rideHint').classList.toggle('hidden', !searching);
    if (searching) $('rideHint').textContent = 'نبحث لك عن أقرب سائق، لحظات ويصلك التأكيد…';

    const step = STATUS_STEP[r.status] ?? 0;
    document.querySelectorAll('#statusSteps .st').forEach((el, i) =>
      el.classList.toggle('on', i <= step));

    const d = r.driver;
    $('driverBox').classList.toggle('hidden', !d);
    $('chatWrap').classList.toggle('hidden', !d);
    if (d) {
      $('driverName').textContent = d.name || 'سائقك';
      $('driverStars').textContent = `${window.Taxi.stars(d.rating || 5)} ${Number(d.rating || 5).toFixed(1)}`;
      $('driverCar').textContent = d.car || '';
      $('driverPlate').textContent = d.plate || '—';
      if (typeof d.lat === 'number') showDriverMarker(d.lat, d.lng);
    }

    const catName = (CATEGORIES[r.category] || {}).name || r.category || '';
    $('rideMeta').innerHTML =
      `من <b>${esc(r.from && r.from.name)}</b> إلى <b>${esc(r.to && r.to.name)}</b><br>` +
      `${esc(catName)} • ${Number(r.distanceKm || 0).toFixed(1)} كم • ~${esc(r.durationMin)} دقيقة • ` +
      `الأجرة الثابتة <b style="color:var(--green)">${fmt(r.total)}</b> • ${payment === 'wallet' ? '👛 محفظة' : '💵 نقدي'}`;

    $('cancelRideBtn').classList.toggle('hidden', r.status === 'in_progress');
  }

  function resetRideUI() {
    ride = null;
    $('rideCard').classList.add('hidden');
    $('chatBox').innerHTML = '';
    if (driverMarker && map) { map.removeLayer(driverMarker); driverMarker = null; }
    setBookingVisible(true);
    renderOrderBtn();
  }

  function onRideCompleted(r) {
    ride = r;
    if (payment === 'wallet' && user && !deductedRides.has(r.id)) {
      deductedRides.add(r.id);
      user.wallet = Math.max(0, (user.wallet || 0) - (r.total || 0));
      saveUser(); renderAuth(); renderWallet(); renderPayChips();
    }
    $('rideCard').classList.add('hidden');
    $('chatBox').innerHTML = '';
    if (driverMarker && map) { map.removeLayer(driverMarker); driverMarker = null; }
    const driverName = r.driver && r.driver.name;
    $('rateSummary').innerHTML =
      `من <b>${esc(r.from && r.from.name)}</b> إلى <b>${esc(r.to && r.to.name)}</b><br>` +
      `الأجرة: <b style="color:var(--green)">${fmt(r.total)}</b> ${payment === 'wallet' ? '(خُصمت من محفظتك 👛)' : '(نقدي 💵)'}` +
      (driverName ? `<br>سائقك كان ${esc(driverName)}` : '');
    selectedRate = 5; renderRateStars();
    $('rateComment').value = '';
    $('rateCard').classList.remove('hidden');
    $('rateCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    toast('اكتملت رحلتك، حمداً لله على السلامة 🎉');
    loadHistory();
  }

  function renderRateStars() {
    document.querySelectorAll('#rateStars button').forEach((btn) =>
      btn.classList.toggle('on', Number(btn.dataset.star) <= selectedRate));
  }

  function finishRating(send) {
    if (send && ride && socket) {
      socket.emit('ride:rate', { rideId: ride.id, stars: selectedRate, comment: $('rateComment').value.trim() });
      toast('شكراً لتقييمك ⭐ رأيك يطوّر خدمتنا');
    }
    $('rateCard').classList.add('hidden');
    ride = null;
    setBookingVisible(true);
    renderOrderBtn();
    loadHistory();
  }

  /* ---------- الدردشة ---------- */
  function appendMsg(text, me, at) {
    const time = at ? new Date(at) : new Date();
    const hh = String(time.getHours()).padStart(2, '0');
    const mm = String(time.getMinutes()).padStart(2, '0');
    const div = document.createElement('div');
    div.className = 'msg' + (me ? ' me' : '');
    div.innerHTML = `${esc(text)}<small>${me ? 'أنت' : 'السائق'} • ${hh}:${mm}</small>`;
    $('chatBox').appendChild(div);
    $('chatBox').scrollTop = $('chatBox').scrollHeight;
  }

  function sendChat(text) {
    if (!ride || !socket) { toast('الدردشة متاحة بعد قبول السائق لطلبك'); return false; }
    socket.emit('chat', { rideId: ride.id, text });
    recentOwnChat.push({ text, at: Date.now() });
    appendMsg(text, true);
    return true;
  }

  function onChat(msg) {
    if (!msg || (ride && msg.rideId && msg.rideId !== ride.id)) return;
    const fromMe = user && (msg.from === user.id || msg.from === user.name || msg.from === 'passenger');
    if (fromMe) {
      const idx = recentOwnChat.findIndex((m) => m.text === msg.text && Date.now() - m.at < 10000);
      if (idx >= 0) { recentOwnChat.splice(idx, 1); return; } // صدى رسالتي
    }
    appendMsg(msg.text, !!fromMe, msg.at);
    if (!fromMe) toast('💬 رسالة جديدة من السائق');
  }

  /* ---------- مشاركة وطوارئ وإلغاء ---------- */
  async function shareRide() {
    if (!ride) return;
    const d = ride.driver;
    const text = `🚕 أنا في رحلة مع تكسي العراق\n` +
      `من: ${ride.from && ride.from.name}\nإلى: ${ride.to && ride.to.name}\n` +
      (d ? `السائق: ${d.name} — ${d.car || ''} — لوحة ${d.plate || ''}\n` : 'بانتظار تأكيد السائق\n') +
      `الأجرة الثابتة: ${fmt(ride.total)}\nرقم الرحلة: ${ride.id}`;
    try {
      if (navigator.share) { await navigator.share({ title: 'رحلتي — تكسي العراق', text }); return; }
      throw new Error('no share');
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        toast('نُسخت تفاصيل الرحلة — الصقها لأي شخص تريد يطمئن عليك 📤');
      } catch {
        toast(text, 8000);
      }
    }
  }

  /* ---------- سجل الرحلات ---------- */
  const placeName = (p) => (typeof p === 'string' ? p : (p && p.name) || '—');
  async function loadHistory() {
    const box = $('historyList');
    if (!user) {
      box.innerHTML = `<p class="muted">سجّل دخولك حتى تشوف رحلاتك السابقة هنا.</p>
        <button class="btn primary sm" id="historyLoginBtn" type="button">تسجيل الدخول</button>`;
      $('historyLoginBtn').addEventListener('click', () => {
        switchView('home');
        $('authCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return;
    }
    box.innerHTML = '<p class="muted small pulse">جارٍ تحميل رحلاتك…</p>';
    try {
      const res = await api(`/api/me/history?userId=${encodeURIComponent(user.id)}`);
      const rides = res.rides || [];
      if (!rides.length) {
        box.innerHTML = '<p class="muted">لا رحلات بعد — أول مشوار إلك يبدأ من الرئيسية 🚕</p>';
        return;
      }
      box.innerHTML = rides.map((r) => {
        const date = r.createdAt ? new Date(r.createdAt) : null;
        const dateStr = date && !isNaN(date) ? date.toLocaleString('ar-IQ', { dateStyle: 'medium', timeStyle: 'short' }) : '';
        const badgeCls = r.status === 'completed' ? 'green' : r.status === 'cancelled' ? 'red' : 'gray';
        return `<div class="list-item">
          <span style="font-size:24px">${(CATEGORIES[r.category] || {}).icon || '🚕'}</span>
          <div style="flex:1;min-width:0">
            <b>${esc(placeName(r.from))} ← ${esc(placeName(r.to))}</b>
            <div class="muted small">${esc((CATEGORIES[r.category] || {}).name || r.category || '')}` +
            `${r.driverName ? ` • السائق ${esc(r.driverName)}` : ''} • ${esc(dateStr)}</div>
            ${r.rating ? `<div class="small" style="color:var(--yellow2)">تقييمك: ${window.Taxi.stars(r.rating)}</div>` : ''}
          </div>
          <div style="text-align:left">
            <b style="color:var(--green)">${fmt(r.total)}</b><br>
            <span class="badge ${badgeCls}">${esc(STATUS_AR[r.status] || r.status || '')}</span>
          </div>
        </div>`;
      }).join('');
    } catch (err) {
      box.innerHTML = `<p class="muted">تعذّر تحميل السجل: ${esc(err.message)}</p>`;
    }
  }

  /* ---------- المحفظة ---------- */
  function renderWallet() {
    $('walletBalance').textContent = user ? fmt(user.wallet || 0) : 'سجّل دخولك أولاً';
  }

  /* ---------- الدعم ---------- */
  function prefillSupport() {
    if (!user) return;
    if (!$('supName').value) $('supName').value = user.name || '';
    if (!$('supPhone').value) $('supPhone').value = user.phone || '';
  }

  async function submitSupport() {
    const name = $('supName').value.trim();
    const phone = normalizeDigits($('supPhone').value).replace(/[\s-]/g, '');
    const message = $('supMsg').value.trim();
    if (!name) { toast('اكتب اسمك حتى نعرف نرد عليك'); $('supName').focus(); return; }
    if (!/^\+?\d{10,15}$/.test(phone)) { toast('أدخل رقم هاتف صحيح للرد عليك'); $('supPhone').focus(); return; }
    if (message.length < 5) { toast('اكتب رسالتك بتفصيل أكثر شوية'); $('supMsg').focus(); return; }
    $('supBtn').disabled = true; $('supBtn').textContent = 'جارٍ الإرسال…';
    try {
      await api('/api/support', { method: 'POST', body: JSON.stringify({ name, phone, message }) });
      $('supMsg').value = '';
      toast('وصلت تذكرتك لفريق الدعم ✅ سنرد عليك على رقم هاتفك');
    } catch (err) {
      toast(err.message || 'تعذّر إرسال التذكرة، حاول مرة أخرى');
    } finally {
      $('supBtn').disabled = false; $('supBtn').textContent = 'إرسال التذكرة';
    }
  }

  /* ---------- التنقل بين الأقسام ---------- */
  function switchView(view) {
    ['home', 'rides', 'wallet', 'help'].forEach((v) =>
      $('view-' + v).classList.toggle('hidden', v !== view));
    document.querySelectorAll('.bottomnav button').forEach((b) =>
      b.classList.toggle('on', b.dataset.view === view));
    document.querySelectorAll('.section-tabs .chip').forEach((b) =>
      b.classList.toggle('on', b.dataset.view === view));
    if (view === 'rides') loadHistory();
    if (view === 'wallet') renderWallet();
    if (view === 'help') prefillSupport();
    if (view === 'home' && map) setTimeout(() => map.invalidateSize(), 150);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  /* ---------- الإعدادات ---------- */
  async function loadConfig() {
    try {
      config = await api('/api/config');
    } catch {
      config = null; // نكمل بالأسعار الاحتياطية حتى لا تتعطل الواجهة
    }
    renderOffers();
    if (routeInfo) fetchQuotes();
  }

  /* ---------- ربط الأحداث ---------- */
  function bindEvents() {
    document.querySelectorAll('[data-view]').forEach((btn) =>
      btn.addEventListener('click', () => switchView(btn.dataset.view)));

    document.querySelectorAll('#tripChips .chip').forEach((chip) =>
      chip.addEventListener('click', () => setTripType(chip.dataset.trip)));

    $('fabLocate').addEventListener('click', () => locateMe(false));
    $('myLocBtn').addEventListener('click', () => locateMe(true));

    $('swapBtn').addEventListener('click', () => {
      if (!from && !to) { toast('حدّد الانطلاق والوجهة أولاً حتى نبدّل بينهما'); return; }
      const oldFrom = from, oldTo = to;
      from = oldTo; to = oldFrom;
      $('fromInput').value = from ? from.name : '';
      $('toInput').value = to ? to.name : '';
      drawMarker('from'); drawMarker('to');
      updateRoute();
      toast('بدّلنا الانطلاق والوجهة ⇅');
    });

    $('saveHomeBtn').addEventListener('click', () => saveFavorite('البيت', '🏠'));
    $('saveWorkBtn').addEventListener('click', () => saveFavorite('العمل', '💼'));
    $('saveFavBtn').addEventListener('click', () => {
      if (!to) { toast('حدّد الوجهة أولاً ثم احفظها'); $('toInput').focus(); return; }
      const label = (window.prompt('اسم المكان المفضل (مثلاً: بيت أهلي، الجامعة):') || '').trim();
      if (label) saveFavorite(label, '⭐');
    });

    document.querySelectorAll('#payChips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        if (chip.dataset.pay === 'wallet' && !user) {
          toast('المحفظة تحتاج تسجيل دخول أولاً 👛');
          $('authCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        payment = chip.dataset.pay;
        renderPayChips();
        toast(payment === 'wallet' ? 'الدفع من المحفظة 👛' : 'الدفع نقدي عند الوصول 💵');
      });
    });

    $('couponBtn').addEventListener('click', () => applyCoupon($('couponInput').value));
    $('couponInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCoupon($('couponInput').value); });
    $('schedInput').addEventListener('change', renderOrderBtn);
    $('orderBtn').addEventListener('click', requestRide);

    $('chatSend').addEventListener('click', () => {
      const text = $('chatInput').value.trim();
      if (!text) return;
      if (sendChat(text)) $('chatInput').value = '';
    });
    $('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('chatSend').click(); });

    $('shareBtn').addEventListener('click', shareRide);
    $('sosBtn').addEventListener('click', () => $('sosModal').classList.remove('hidden'));
    $('sosClose').addEventListener('click', () => $('sosModal').classList.add('hidden'));
    $('sosModal').addEventListener('click', (e) => { if (e.target === $('sosModal')) $('sosModal').classList.add('hidden'); });
    $('sosConfirm').addEventListener('click', () => {
      $('sosModal').classList.add('hidden');
      const sent = sendChat('🆘 طارئ! أحتاج مساعدة فورية أثناء هذه الرحلة، أرجو التواصل معي فوراً.');
      toast(sent
        ? '🆘 أرسلنا تنبيه الطوارئ للسائق وفريق الدعم — إذا الخطر فوري اتصل 104'
        : '🆘 إذا الخطر فوري اتصل بالشرطة 104 أو الإسعاف 122', 6000);
    });

    $('cancelRideBtn').addEventListener('click', () => {
      if (!ride || !socket) return;
      if (!window.confirm('متأكد تريد إلغاء الرحلة؟')) return;
      socket.emit('ride:cancel', { rideId: ride.id });
      toast('جارٍ إلغاء الرحلة…');
      // إن لم يصل تحديث من الخادم خلال ثوانٍ، نعيد الواجهة للحجز
      const cancelledId = ride.id;
      setTimeout(() => {
        if (ride && ride.id === cancelledId && ride.status !== 'in_progress' && ride.status !== 'completed') {
          toast('أُلغيت الرحلة — تقدر تطلب من جديد متى ما تريد');
          resetRideUI();
        }
      }, 4000);
    });

    document.querySelectorAll('#rateStars button').forEach((btn) =>
      btn.addEventListener('click', () => { selectedRate = Number(btn.dataset.star); renderRateStars(); }));
    $('rateBtn').addEventListener('click', () => finishRating(true));
    $('rateSkip').addEventListener('click', () => finishRating(false));

    $('historyRefresh').addEventListener('click', loadHistory);

    document.querySelectorAll('[data-topup]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!user) {
          toast('سجّل دخولك أولاً حتى تشحن محفظتك 👛');
          switchView('home');
          $('authCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        const amount = Number(btn.dataset.topup);
        user.wallet = (user.wallet || 0) + amount;
        saveUser(); renderWallet(); renderAuth(); renderPayChips();
        toast(`تم شحن ${fmt(amount)} تجريبياً — رصيدك الآن ${fmt(user.wallet)} 👛`);
      });
    });

    $('supBtn').addEventListener('click', submitSupport);
  }

  /* ---------- بدء التشغيل ---------- */
  function init() {
    initMapSafe();
    renderCities();
    renderFavorites();
    renderAuth();
    renderWallet();
    renderPayChips();
    renderOffers();
    attachSearch('from');
    attachSearch('to');
    bindEvents();
    renderOrderBtn();
    prefillSupport();

    const sched = $('schedInput');
    const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    sched.min = now.toISOString().slice(0, 16);

    ensureSocket();
    loadConfig();
    autoLocateIfAllowed();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
