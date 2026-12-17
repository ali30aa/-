'use strict';
/* وصلني — واجهة الراكب: خريطة حية، حجز بسعر ثابت، تتبع، دفع نقدي/محفظة، تقييم */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDateTime, fmtTime, icon, starIcon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, user: null, socket: null, map: null,
    from: null, to: null, routeInfo: null, category: 'economy', payment: 'cash',
    coupon: null, flags: { scheduled: false, intercity: false },
    quotes: {}, ride: null, nearby: [], favorites: [], recent: [],
    picking: null, pickReturn: 'stageSearch', pickFlow: false, activeField: 'to', chatUnread: 0, rating: 0, driverLoc: null,
    markers: {}, smooth: {}, nearbySmooth: new Map(), nearbyLayer: null, searchTimer: null, installPrompt: null, doneRideId: null,
    /* الخدمات والتوصيل */
    service: 'taxi', config: null,
    sources: [], sourcesType: 'restaurant', sourcesCat: '', source: null, sourceCat: '',
    cart: null, deliveryPlace: null, orderPayment: 'cash',
    order: null, activeOrder: null, orderDriverLoc: null, orderChatUnread: 0, orderDismissedId: null, chatCtx: 'ride', sessionExpiresAt: null, superQiEnabled: false,
    otpRequired: false, otpChannel: 'sms', configLoaded: false, configError: false,
    sourcesLoaded: false, pendingCoupon: null,
  };

  const voiceCall = T.createVoiceCall({ getSocket: () => S.socket });

  /* ---------- مراحل البطاقة ---------- */
  const STAGES = ['stageAuth', 'stageSearch', 'stageOptions', 'stageSearching',
    'stageNoDriver', 'stageScheduled', 'stageTracking', 'stageDone',
    'stageSources', 'stageSource', 'stageCheckout', 'stageOrder'];
  let currentStage = null;
  /* الخريطة تظهر فقط في تدفق المشوار وتتبع الطلب — الرئيسية والمطاعم/المتاجر صفحات كاملة بلا خريطة */
  const MAP_STAGES = ['stageSearch', 'stageOptions', 'stageSearching', 'stageNoDriver',
    'stageScheduled', 'stageTracking', 'stageDone', 'stageOrder'];
  function showStage(id) {
    if (currentStage !== id) { $('sheet').scrollTop = 0; currentStage = id; }
    $('homeScreen').classList.add('hidden');
    $('sheet').classList.remove('hidden');
    document.body.classList.toggle('map-hidden', !MAP_STAGES.includes(id));
    document.body.dataset.stage = id;
    STAGES.forEach((s) => $(s).classList.toggle('on', s === id));
    requestAnimationFrame(() => {
      const h = $('sheet').offsetHeight;
      document.documentElement.style.setProperty('--sheet-h', h + 'px');
      if (S.map) S.map.invalidateSize();
    });
  }
  /* الشاشة الرئيسية أول ما يراه الزبون بعد الدخول — تحية وخدمات، بلا خريطة */
  function showHome() {
    currentStage = 'home';
    document.body.dataset.stage = 'home';
    STAGES.forEach((s) => $(s).classList.remove('on'));
    $('sheet').classList.add('hidden');
    document.body.classList.add('map-hidden');
    $('homeScreen').classList.remove('hidden');
    document.querySelectorAll('[data-nav]').forEach((el) =>
      el.classList.toggle('on', el.dataset.nav === 'home'));
    renderActiveRideBanner();
    renderActiveOrderBanner();
    renderHomeCart();
    renderWelcomeOffer();
    renderOffers();
    refreshWelcomeState();
    if (typeof closeHomeSearch === 'function') closeHomeSearch(true);
  }
  function renderHomeCart() {
    const slot = $('homeCartSlot');
    if (!slot) return;
    if (!S.cart || !cartCount()) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<button class="active-order-banner" type="button" data-home-cart>
      ${icon('basket')}
      <span><b>سلتك من ${esc(S.cart.sourceName || '')} بانتظار التأكيد</b>
      <span>${fmtNum(cartCount())} أصناف • ${fmt(cartSubtotal())} — اضغط لإكمال الطلب</span></span>
      <span class="chev">${icon('back')}</span>
    </button>`;
    slot.querySelector('[data-home-cart]').addEventListener('click', openCheckout);
  }
  function renderActiveRideBanner() {
    const slot = $('activeRideSlot');
    if (!slot) return;
    const r = S.ride;
    const active = r && ['scheduled', 'searching', 'awaiting_payment',
      'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status);
    if (!active) { slot.innerHTML = ''; return; }
    const label = {
      scheduled: `مشوارك مجدول ${fmtDateTime(r.scheduledAt)}`,
      searching: 'جارٍ البحث عن سائق لمشوارك',
      awaiting_payment: 'مشوارك بانتظار إتمام الدفع',
      accepted: 'قبل سائق مشوارك', arriving: 'سائقك في الطريق إليك',
      arrived: 'سائقك وصل', in_progress: 'مشوارك جارٍ الآن',
    }[r.status] || 'مشوارك جارٍ';
    slot.innerHTML = `<button class="active-order-banner" type="button" data-active-ride>
      ${icon('car')}
      <span><b>${esc(label)}</b>
      <span>${esc(shortAddress(r.from && r.from.name, 'نقطة الانطلاق'))} ← ${esc(shortAddress(r.to && r.to.name, 'الوجهة'))} • ${fmt(r.total)} — اضغط للتتبع أو الإلغاء</span></span>
      <span class="chev">${icon('back')}</span>
    </button>`;
    slot.querySelector('[data-active-ride]')
      .addEventListener('click', () => onRideUpdate(S.ride));
  }
  /* عروض حقيقية من الإدارة فقط — إن لم ينشر الخادم عروضاً لا يظهر القسم أصلاً */
  function renderOffers() {
    const section = $('offersSection');
    if (!section) return;
    const offers = ((S.config && (S.config.coupons || S.config.offers)) || [])
      .filter((c) => c && c.code && c.active !== false);
    if (!offers.length && S.configError) {
      section.classList.remove('hidden');
      $('offersList').innerHTML = `<button class="offer-banner" type="button" data-offers-retry>
        ${icon('alert')}<span><b>تعذّر تحميل العروض والإعدادات</b>
        <span>اضغط لإعادة المحاولة — لا يعني هذا أنه لا عروض</span></span></button>`;
      $('offersList').querySelector('[data-offers-retry]')
        .addEventListener('click', () => loadConfig(true));
      return;
    }
    section.classList.toggle('hidden', !offers.length);
    if (!offers.length) { $('offersList').innerHTML = ''; return; }
    $('offersList').innerHTML = offers.map((c) => `
      <button class="offer-banner" type="button" data-offer="${esc(c.code)}">
        ${icon('ticket')}
        <span><b>خصم ${fmtNum(c.percent || 0)}٪ على مشوارك</b>
        <span>${esc(c.desc || 'استخدم الرمز عند طلب مشوار')}</span></span>
        <span class="offer-code ltr">${esc(c.code)}</span>
      </button>`).join('');
    $('offersList').querySelectorAll('[data-offer]').forEach((el) =>
      el.addEventListener('click', () => {
        S.pendingCoupon = el.dataset.offer;
        $('couponInput').value = el.dataset.offer;
        toast(`سيُطبق رمز ${el.dataset.offer} على مشوارك هذا بدل أي رمز سابق`);
        selectService('taxi');
      }));
  }

  /* عرض ترحيبي: يظهر فقط إن فعّلت الإدارة كوبون أول طلب (config.marketing)
   * وكان هذا الحساب مستحقاً فعلاً (user.firstOrderEligible من الخادم).
   * بعد أول مشوار/طلب مكتمل أو أثناء طلب أول نشط يختفي تلقائياً. */
  function renderWelcomeOffer() {
    const slot = $('welcomeOfferSlot');
    if (!slot) return;
    const fo = S.config && S.config.marketing && S.config.marketing.firstOrder;
    const eligible = Boolean(S.user && S.user.firstOrderEligible === true);
    if (!fo || fo.enabled !== true || !eligible) { slot.innerHTML = ''; return; }
    const value = fo.type === 'amount'
      ? `خصم ${fmt(fo.amount || 0)}`
      : `خصم ${fmtNum(fo.percent || 0)}٪`;
    const cap = fo.type !== 'amount' && fo.maxDiscount > 0
      ? ` بحد أقصى ${fmt(fo.maxDiscount)}` : '';
    const until = fo.validUntil
      ? ` صالح حتى ${T.fmtDate(fo.validUntil)}.` : '';
    slot.innerHTML = `<div class="welcome-offer" role="status">
      ${icon('ticket')}
      <span><b>عرض ترحيبي: ${esc(value)}${esc(cap)} على أول مشوار أو طلب توصيل</b>
      <span>يُطبق تلقائياً عند تأكيد أول طلب — بلا رمز، ولا يجتمع مع رمز خصم مدخل.${esc(until)}</span></span>
      <span class="welcome-badge">أول طلب</span>
    </div>`;
  }
  let welcomeRefreshAt = 0;
  /* تحديث دوري هادئ عند فتح الرئيسية حتى يظهر/يختفي العرض مع تغيّر الإدارة أو الاستحقاق */
  function refreshWelcomeState() {
    if (!S.user || Date.now() - welcomeRefreshAt < 20000) return;
    welcomeRefreshAt = Date.now();
    loadConfig(true);
    refreshMe();
  }

  /* ---------- خريطة وعلامات ---------- */
  function initMap() {
    try {
      S.map = T.initMap('map', [33.3152, 44.3661], 12);
    } catch (e) {
      S.map = null;
      toast(e.message, 6500);
      return;
    }
    S.nearbyLayer = L.layerGroup().addTo(S.map);
    S.map.on('movestart', () => { if (S.picking) $('centerPin').classList.add('pin-lifted'); });
    S.map.on('move', () => { if (S.picking) updatePickAddr(); });
    S.map.on('moveend', () => {
      $('centerPin').classList.remove('pin-lifted');
      if (S.picking) updatePickAddr(true);
    });
  }
  function setMarker(key, latlng, ic, label) {
    if (!S.map || typeof L === 'undefined') return null;
    if (S.markers[key]) {
      S.markers[key].setLatLng(latlng);
      if (ic) S.markers[key].setIcon(ic);
    } else {
      S.markers[key] = L.marker(latlng, { icon: ic }).addTo(S.map);
    }
    if (label) {
      S.markers[key].bindTooltip(label, {
        permanent: true, direction: 'top', offset: [0, -18], className: 'map-label',
      });
    }
    return S.markers[key];
  }
  function clearMarker(key) {
    if (S.markers[key] && S.map) { S.map.removeLayer(S.markers[key]); delete S.markers[key]; }
    else if (S.markers[key]) delete S.markers[key];
    if (S.smooth[key]) { S.smooth[key].remove(); delete S.smooth[key]; }
  }
  /* ارتفاع البطاقة السفلية فعلياً — حتى لا تختبئ العلامات والمسار خلفها */
  function sheetHeight() {
    const el = $('sheet');
    return el && !el.classList.contains('hidden') ? el.offsetHeight : 0;
  }
  /* تأطير نقاط داخل الجزء المرئي من الخريطة فوق البطاقة وتحت الشريط العلوي */
  function fitVisible(pts, animate = true) {
    if (!S.map || !pts || !pts.length) return;
    const valid = pts.filter((p) => p && isFinite(p[0]) && isFinite(p[1]));
    if (!valid.length) return;
    S.map.fitBounds(L.latLngBounds(valid), {
      animate: animate && !T.prefersReducedMotion(),
      paddingTopLeft: [34, 96],
      paddingBottomRight: [34, sheetHeight() + 34],
      maxZoom: 16,
    });
  }
  /* عنوان مختصر مقروء: أول جزأين مفيدين بلا تكرار، مهما طال نص الخريطة الأصلي */
  function shortAddress(name, fallback = 'نقطة على الخريطة') {
    const raw = String(name || '').replace(/\s+/g, ' ').trim();
    if (!raw) return fallback;
    const seen = new Set(); const parts = [];
    raw.split(/[،,؛;|/\\]+/).forEach((seg) => {
      const s = seg.replace(/\s+/g, ' ').trim();
      if (!s) return;
      const key = s.replace(/[\u064B-\u0652]/g, '').toLowerCase();
      if (seen.has(key)) return;
      seen.add(key); parts.push(s);
    });
    let out = parts.slice(0, 2).join('، ') || raw;
    if (out.length > 46) out = out.slice(0, 45).trim() + '…';
    return out;
  }
  /* مركبة حية على خريطة الزبون: علامة نظيفة تتحرك بسلاسة وسهمها يدور مع الاتجاه
     بين تحديثات GPS الحقيقية فقط — لا تُرسم أي مركبة بلا موقع حقيقي من الخادم. */
  function setVehicleMarker(key, loc, vehicleType, label, heading) {
    if (!S.map || typeof L === 'undefined') return null;
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') { clearMarker(key); return null; }
    if (!S.smooth[key]) {
      S.smooth[key] = T.createSmoothMarker(S.map, [loc.lat, loc.lng],
        T.vehicleMapIcon(true, vehicleType), { heading: heading ?? undefined });
      S.smooth[key].vehicleType = vehicleType;
      if (label) S.smooth[key].bindTooltip(label, {
        permanent: true, direction: 'top', offset: [0, -30], className: 'map-label',
      });
    } else {
      if (S.smooth[key].vehicleType !== vehicleType) {
        S.smooth[key].setIcon(T.vehicleMapIcon(true, vehicleType));
        S.smooth[key].vehicleType = vehicleType;
      }
      S.smooth[key].moveTo({ lat: loc.lat, lng: loc.lng }, heading);
    }
    return S.smooth[key];
  }
  /* كاميرا هادئة تتبع التكسي إن خرجت من إطار الخريطة، بلا قفزات مزعجة */
  function followVehicle(loc) {
    if (!loc || !S.map || !MAP_STAGES.includes(currentStage)) return;
    const pt = L.latLng(loc.lat, loc.lng);
    const size = S.map.getSize();
    const p = S.map.latLngToContainerPoint(pt);
    const visibleBottom = size.y - sheetHeight() - 28;
    if (p.x < 36 || p.x > size.x - 36 || p.y < 104 || p.y > visibleBottom) {
      const target = L.point(size.x / 2, Math.max(120, visibleBottom / 2));
      const centerPt = S.map.latLngToContainerPoint(S.map.getCenter()).add(p.subtract(target));
      S.map.panTo(S.map.containerPointToLatLng(centerPt),
        { animate: !T.prefersReducedMotion(), duration: .8 });
    }
  }
  /* خط مسار حي من التكسي إلى الزبون، ثم إلى الوجهة بعد الركوب */
  let rideRouteSeq = 0; let rideRouteThrottle = 0;
  async function drawRideLiveRoute(force = false) {
    const ride = S.ride;
    if (!ride || !S.driverLoc || !['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      clearMarker('rideLiveRoute'); clearMarker('rideLiveCase'); return;
    }
    const now = Date.now();
    if (!force && now - rideRouteThrottle < 9000) return;
    rideRouteThrottle = now;
    const target = ride.status === 'in_progress' ? ride.to : ride.from;
    const seq = ++rideRouteSeq;
    const r = await T.route(S.driverLoc, target);
    if (seq !== rideRouteSeq || !S.ride || S.ride.id !== ride.id || !r) return;
    clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
    S.markers.rideLiveCase = L.polyline(r.coords, {
      color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round',
    }).addTo(S.map);
    S.markers.rideLiveRoute = L.polyline(r.coords, {
      color: '#f5b301', weight: 5, opacity: .98, lineJoin: 'round',
      dashArray: r.estimated ? '2 9' : null,
    }).addTo(S.map);
    if (S.smooth.driver) S.smooth.driver.marker.bringToFront();
  }
  function drawRoute() {
    if (!S.map || typeof L === 'undefined') return;
    if (S.markers.route) { S.map.removeLayer(S.markers.route); delete S.markers.route; }
    if (S.markers.routeCase) { S.map.removeLayer(S.markers.routeCase); delete S.markers.routeCase; }
    if (!S.routeInfo || !S.from || !S.to) return;
    const coords = S.routeInfo.coords;
    S.markers.routeCase = L.polyline(coords, { color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round' }).addTo(S.map);
    S.markers.route = L.polyline(coords, {
      color: '#00795f', weight: 5, opacity: .95, lineJoin: 'round',
      dashArray: S.routeInfo.estimated ? '2 9' : null,
    }).addTo(S.map);
    fitVisible(coords);
  }
  function renderNearby() {
    const seen = new Set();
    S.nearby.forEach((d) => {
      // سيارات حقيقية مؤهلة متصلة فقط؛ الخادم يستبعد سائقك المعيّن أصلاً
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number' || !d.id) return;
      seen.add(d.id);
      if (!S.map) return;
      let sm = S.nearbySmooth.get(d.id);
      if (!sm) {
        sm = T.createSmoothMarker(S.map, [d.lat, d.lng],
          T.vehicleMapIcon(false, d.vehicleType),
          { heading: typeof d.heading === 'number' ? d.heading : undefined, zIndexOffset: 300 });
        S.nearbySmooth.set(d.id, sm);
      } else {
        sm.moveTo({ lat: d.lat, lng: d.lng }, typeof d.heading === 'number' ? d.heading : undefined);
      }
    });
    S.nearbySmooth.forEach((sm, id) => {
      if (!seen.has(id)) { sm.remove(); S.nearbySmooth.delete(id); }
    });
    const n = seen.size;
    /* شارة إيجابية فقط عند وجود سائقين — بلا أي تنبيه مسبق عند عدم وجودهم */
    $('nearbyPill').classList.toggle('hidden', !S.user || n === 0);
    $('nearbyText').textContent = n > 0
      ? `${fmtNum(n)} ${n === 1 ? 'سائق متصل الآن' : 'سائقين متصلين الآن'}` : '';
    $('homeDriversNote').classList.toggle('hidden', n === 0);
    $('homeDriversText').textContent = n > 0
      ? `يوجد ${fmtNum(n)} ${n === 1 ? 'سائق متصل' : 'سائقين متصلين'} الآن — السيارات على الخريطة حقيقية ومباشرة.` : '';
  }

  async function locateMe(moveMap = true) {
    const btn = $('btnGps'); btn.classList.add('busy');
    try {
      const p = await T.geolocate();
      setMarker('me', [p.lat, p.lng], T.meIcon());
      if (moveMap && S.map) S.map.flyTo([p.lat, p.lng], Math.max(S.map.getZoom(), 14), { duration: .8 });
      return p;
    } finally { btn.classList.remove('busy'); }
  }

  /* ---------- جلسة ومصادقة ---------- */
  function saveSession() {
    session.set('passenger', { token: S.token, user: S.user, sessionExpiresAt: S.sessionExpiresAt });
  }
  function applyUser(user) {
    S.user = user;
    S.favorites = Array.isArray(user.favorites) ? user.favorites : S.favorites;
    const first = (user.name || '').trim().split(' ')[0];
    $('homeGreeting').textContent = first ? `أهلاً ${first}` : 'أهلاً بك في وصلني';
    $('homeWallet').textContent = fmt(user.wallet || 0);
    $('drawerName').textContent = user.name || 'راكب';
    $('drawerPhone').textContent = user.phone || '';
    $('drawerAvatar').textContent = (user.name || 'ر').trim().charAt(0);
    $('drawerWallet').textContent = fmt(user.wallet || 0);
    $('walletBalanceNote').textContent = 'المتاح: ' + fmt(
      typeof user.walletAvailable === 'number' ? user.walletAvailable : (user.wallet || 0));
    renderFavorites();
    renderWelcomeOffer();
  }
  async function refreshMe() {
    try {
      const data = await T.verifyWithRetry('/api/me', S.token);
      if (data.token) S.token = data.token; // استُعيدت من الكوكي
      const user = data.user || data.passenger || data;
      if (data.sessionExpiresAt) S.sessionExpiresAt = data.sessionExpiresAt;
      if (user && user.id) { applyUser({ ...S.user, ...user }); saveSession(); }
    } catch (e) {
      // انقطاع شبكة أو نوم الخادم لا يمسح الدخول؛ فقط انتهاء/حظر حقيقي
      if (e.status === 401 || e.status === 403) logout(false);
    }
  }
  function enterApp() {
    showHome();
    connectSocket();
    renderNearby();
    loadRecent();
    loadConfig();
    loadActiveOrder();
    locateMe(false).then(async (p) => {
      if (!S.from) {
        const name = await T.reverseName(p.lat, p.lng);
        setFrom({ name, lat: p.lat, lng: p.lng }, false);
      }
      if (S.map) S.map.flyTo([p.lat, p.lng], 13, { duration: .8 });
    }).catch(() => { /* يبقى مركز بغداد حتى يختار الراكب */ });
  }
  /* تحقق OTP: يظهر فقط عندما يعلن الخادم إلزامه (مفعّل + مزود مضبوط) */
  function showFormError(id, msg) {
    const el = $(id);
    el.textContent = msg;
    el.classList.add('on');
  }
  const regOtp = T.createOtpController({
    role: 'passenger', purpose: 'register',
    getPhone: () => $('regPhone').value.replace(/[\s-]/g, ''),
    box: $('regOtpBox'), codeInput: $('regOtpCode'), note: $('regOtpNote'),
    resendBtn: $('btnRegOtpResend'),
    onError: (e) => showFormError('regError', e.message),
  });
  const resetOtp = T.createOtpController({
    role: 'passenger', purpose: 'reset',
    getPhone: () => $('resetPhone').value.replace(/[\s-]/g, ''),
    box: $('resetOtpBox'), codeInput: $('resetOtpCode'), note: $('resetOtpNote'),
    resendBtn: $('btnResetOtpResend'),
    onError: (e) => showFormError('resetError', e.message),
  });
  function updateOtpUi() {
    $('btnForgot').classList.toggle('hidden', S.configLoaded && !S.otpRequired);
    const hint = $('regOtpHint');
    hint.classList.toggle('hidden', !S.otpRequired);
    if (S.otpRequired) {
      hint.textContent = `لحماية حسابك سنرسل كود تحقق من ٦ أرقام عبر ${T.otpChannelLabel(S.otpChannel)} إلى رقم هاتفك قبل إنشاء الحساب.`;
    }
    const phone = $('regPhone').value.replace(/[\s-]/g, '');
    $('btnRegister').textContent = !S.otpRequired ? 'إنشاء الحساب'
      : regOtp.hasCodeFor(phone) ? 'تأكيد الكود وإنشاء الحساب' : 'إرسال كود التحقق';
    const resetPhone = $('resetPhone').value.replace(/[\s-]/g, '');
    $('btnReset').textContent = resetOtp.hasCodeFor(resetPhone)
      ? 'تأكيد الكود وتغيير كلمة السر' : 'إرسال كود التحقق';
  }
  async function authSubmit(kind, ev) {
    ev.preventDefault();
    const isLogin = kind === 'login';
    const errEl = $(isLogin ? 'loginError' : 'regError');
    const btn = $(isLogin ? 'btnLogin' : 'btnRegister');
    errEl.classList.remove('on');
    const phone = $(isLogin ? 'loginPhone' : 'regPhone').value.replace(/[\s-]/g, '');
    const password = $(isLogin ? 'loginPassword' : 'regPassword').value;
    if (!/^07\d{9}$/.test(phone)) {
      showFormError(errEl.id, 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
      return;
    }
    if (!isLogin && !$('regName').value.trim()) { showFormError('regError', 'أدخل اسمك'); return; }
    if (!isLogin && password.length < 6) { showFormError('regError', 'كلمة السر قصيرة، يجب أن تكون 6 أحرف على الأقل'); return; }
    if (!isLogin && S.otpRequired && regOtp.hasCodeFor(phone)
      && !/^\d{6}$/.test(regOtp.payload().otpCode)) {
      showFormError('regError', 'أدخل كود التحقق من ٦ أرقام الذي وصلك');
      $('regOtpCode').focus(); return;
    }
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> لحظة…';
    try {
      if (!isLogin && S.otpRequired && !regOtp.hasCodeFor(phone)) {
        await regOtp.send();
        toast('أرسلنا كود التحقق إلى رقم هاتفك');
        return;
      }
      const body = isLogin
        ? { role: 'passenger', phone, password }
        : {
          role: 'passenger', name: $('regName').value.trim(), phone, password,
          ...(regOtp.hasCodeFor(phone) ? regOtp.payload() : {}),
        };
      const data = await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      S.token = data.token;
      S.sessionExpiresAt = data.sessionExpiresAt || null;
      regOtp.reset();
      applyUser(data.user || data.passenger || {});
      saveSession();
      toast(isLogin ? 'أهلاً بعودتك' : 'تم إنشاء حسابك، أهلاً بك في وصلني');
      enterApp();
    } catch (e) {
      // فُعّل الإلزام بعد تحميل الصفحة: اطلب الكود الآن بدل رفض ميت
      if (!isLogin && e.data && e.data.otpRequired && !regOtp.hasCodeFor(phone)) {
        S.otpRequired = true;
        try {
          await regOtp.send();
          showFormError('regError', 'أرسلنا كود تحقق إلى رقم هاتفك، أدخله ثم أكّد إنشاء الحساب');
        } catch (e2) { showFormError('regError', e2.message); }
      } else {
        showFormError(errEl.id, e.message);
      }
    } finally { btn.disabled = false; btn.innerHTML = old; updateOtpUi(); }
  }
  function openReset() {
    $('formLogin').classList.add('hidden');
    $('formRegister').classList.add('hidden');
    $('formReset').classList.remove('hidden');
    $('tabLogin').classList.add('on');
    $('tabRegister').classList.remove('on');
    if (!$('resetPhone').value) $('resetPhone').value = $('loginPhone').value;
    updateOtpUi();
  }
  async function resetSubmit(ev) {
    ev.preventDefault();
    const errEl = $('resetError');
    errEl.classList.remove('on');
    const phone = $('resetPhone').value.replace(/[\s-]/g, '');
    const newPassword = $('resetPassword').value;
    if (!/^07\d{9}$/.test(phone)) { showFormError('resetError', 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً'); return; }
    if (newPassword.length < 6) { showFormError('resetError', 'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل'); return; }
    if (resetOtp.hasCodeFor(phone) && !/^\d{6}$/.test(resetOtp.payload().otpCode)) {
      showFormError('resetError', 'أدخل كود التحقق من ٦ أرقام الذي وصلك');
      $('resetOtpCode').focus(); return;
    }
    const btn = $('btnReset');
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> لحظة…';
    try {
      if (!resetOtp.hasCodeFor(phone)) {
        await resetOtp.send();
        toast('أرسلنا كود التحقق إلى رقم هاتفك');
        return;
      }
      await api('/api/auth/reset-password', {
        method: 'POST',
        body: { role: 'passenger', phone, newPassword, code: resetOtp.payload().otpCode, verificationId: resetOtp.verificationId },
      });
      resetOtp.reset();
      $('resetPassword').value = '';
      $('loginPhone').value = phone;
      $('loginPassword').value = '';
      switchTab(true);
      toast('غُيّرت كلمة السر بنجاح، سجّل الدخول بها الآن');
    } catch (e) {
      showFormError('resetError', e.message);
    } finally { btn.disabled = false; btn.innerHTML = old; updateOtpUi(); }
  }
  async function logout(callServer = true) {
    const token = S.token;
    if (callServer) {
      try {
        await Promise.race([
          api('/api/auth/logout', { method: 'POST', token }),
          new Promise((resolve) => setTimeout(resolve, 3500)),
        ]);
      } catch { /* الخادم يمسح الكوكيز حتى لو كانت الجلسة منتهية */ }
    }
    session.clear('passenger');
    S.token = null; S.user = null; S.sessionExpiresAt = null;
    S.ride = null; S.order = null; S.activeOrder = null; S.cart = null;
    S.source = null; S.sources = []; S.sourcesLoaded = false;
    S.from = null; S.to = null; S.routeInfo = null; S.quotes = {};
    S.coupon = null; S.pendingCoupon = null; S.recent = []; S.favorites = [];
    S.deliveryPlace = null; S.nearby = []; S.driverLoc = null; S.orderDriverLoc = null;
    S.chatUnread = 0; S.orderChatUnread = 0; S.orderDismissedId = null;
    S.flags = { scheduled: false, intercity: false };
    ['activeRideSlot', 'activeOrderSlot', 'homeCartSlot', 'offersList',
      'recentList', 'searchRecentList', 'favChips', 'searchFavList',
      'homeSearchResults', 'searchResults', 'chatMessages'].forEach((id) => {
      const el = $(id); if (el) el.innerHTML = '';
    });
    ['loginPassword', 'regPassword', 'resetPassword', 'inputFrom', 'inputTo',
      'couponInput', 'deliveryAddress', 'orderNote', 'homeSearchInput',
      'sourcesSearch', 'sourceSearch', 'scheduleInput'].forEach((id) => {
      const el = $(id); if (el) el.value = '';
    });
    ['recentSection', 'searchRecentSection', 'favSection', 'searchFavSection',
      'offersSection'].forEach((id) => { const el = $(id); if (el) el.classList.add('hidden'); });
    Object.keys(S.markers).slice().forEach(clearMarker);
    S.nearbySmooth.forEach((sm) => sm.remove()); S.nearbySmooth.clear();
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    closeDrawer(); closePanel();
    $('chatPanel').classList.remove('on');
    $('nearbyPill').classList.add('hidden');
    $('homeDriversNote').classList.add('hidden');
    renderChatBadge(); renderOrderChatBadge(); renderFavorites();
    showStage('stageAuth');
  }
  /* ---------- سوكيت ---------- */
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => S.socket.emit('register', { token: S.token }));
    S.socket.on('drivers:nearby', (payload) => {
      S.nearby = Array.isArray(payload) ? payload : (payload.drivers || []);
      renderNearby();
    });
    T.onBanned(S.socket, logout);
    S.socket.on('auth:error', (p) => {
      if (p && (p.status === 401 || p.status === 403)) {
        toast('انتهت جلستك — سجّل دخولك مجدداً', 5200);
        logout(false);
      }
    });
    S.socket.on('disconnect', () => {
      S.nearby = [];
      renderNearby();
      $('orderLiveChip').classList.add('hidden');
    });
    S.socket.on('ride:update', ({ ride }) => { if (ride) onRideUpdate(ride); });
    S.socket.on('source:updated', (payload) => {
      // التاجر فعّل/أطفأ صنفاً أو عدّل متجره: ينعكس فوراً دون تحديث يدوي
      if (!payload) return;
      if (S.source && S.source.id === payload.sourceId
        && ['stageSource', 'stageCheckout'].includes(currentStage)) {
        refreshOpenSource();
      } else if (currentStage === 'stageSources' && S.sourcesType === payload.type) {
        openSources(S.sourcesType, { category: S.sourcesCat });
      }
    });
    S.socket.on('order:update', (payload) => {
      const order = payload && (payload.order || payload);
      if (order && order.id) onOrderUpdate(order);
    });
    S.socket.on('order:message', (payload) => {
      const msg = normalizeOrderMsg(payload);
      if (!msg || !S.order || msg.orderId !== S.order.id) return;
      if (S.chatCtx === 'order' && $('chatPanel').classList.contains('on')) appendChat(msg);
      else if (msg.fromRole !== 'passenger') { S.orderChatUnread += 1; renderOrderChatBadge(); }
      if (S.order) {
        S.order.messages = Array.isArray(S.order.messages) ? S.order.messages : [];
        if (!S.order.messages.some((m) => m.at === msg.at && m.text === msg.text)) S.order.messages.push(msg);
      }
    });
    S.socket.on('driver:location', (p) => {
      if (p.orderId && S.order && p.orderId === S.order.id) {
        S.orderDriverLoc = { lat: p.lat, lng: p.lng };
        if (typeof p.etaMin === 'number') {
          S.order.etaMin = p.etaMin; S.order.etaAt = p.etaAt;
          S.order.routeDistanceKm = p.routeDistanceKm; S.order.etaEstimated = p.etaEstimated;
        }
        const vt = S.order.driver && S.order.driver.vehicleType;
        setVehicleMarker('orderDriver', S.orderDriverLoc, vt, 'الدلفري',
          typeof p.heading === 'number' ? p.heading : undefined);
        updateOrderEta();
        drawOrderRouteThrottled();
        followOrderDriver();
        return;
      }
      if (!S.ride || p.rideId !== S.ride.id) return;
      S.driverLoc = { lat: p.lat, lng: p.lng };
      if (typeof p.etaMin === 'number') S.etaMin = p.etaMin;
      if (typeof p.routeDistanceKm === 'number') S.ride.routeDistanceKm = p.routeDistanceKm;
      setVehicleMarker('driver', S.driverLoc, S.ride.driver && S.ride.driver.vehicleType, 'تكسيك',
        typeof p.heading === 'number' ? p.heading : undefined);
      updateEta();
      drawRideLiveRoute();
      followVehicle(S.driverLoc);
    });
    S.socket.on('call:signal', (p) => voiceCall.handleSignal(p));
    S.socket.on('account:fraud-warning', (p) => { if (p && p.message) toast(p.message, 8000); });
    S.socket.on('account:fraud-suspended', (p) => { if (p && p.error) toast(p.error, 9000); });
    S.socket.on('wallet:update', (p) => {
      if (p && typeof p.wallet === 'number' && S.user) {
        S.user.wallet = p.wallet;
        applyUser(S.user);
        refreshMe(); // يجلب المتاح/المحجوز الطازجين
      }
    });
    S.socket.on('chat', (msg) => {
      if (!S.ride || msg.rideId !== S.ride.id) return;
      if (S.chatCtx === 'ride') appendChat(msg);
      if (!$('chatPanel').classList.contains('on') && msg.fromRole !== 'passenger') {
        S.chatUnread += 1; renderChatBadge();
      }
    });
  }

  /* ---------- نقاط الرحلة ---------- */
  function invalidateRoute() {
    routeSeq++;
    S.routeInfo = null;
    S.quotes = {};
    clearMarker('route'); clearMarker('routeCase');
    if (currentStage === 'stageOptions') renderQuotes();
  }
  function setFrom(place, move = true) {
    const changed = JSON.stringify(S.from) !== JSON.stringify(place);
    S.from = place;
    $('inputFrom').value = place ? place.name : '';
    if (place) setMarker('from', [place.lat, place.lng], T.originIcon()); else clearMarker('from');
    if (place && move && S.map) S.map.flyTo([place.lat, place.lng], Math.max(S.map.getZoom(), 14));
    if (changed) invalidateRoute();
    maybeRoute();
  }
  function setTo(place) {
    const changed = JSON.stringify(S.to) !== JSON.stringify(place);
    S.to = place;
    $('inputTo').value = place ? place.name : '';
    if (place) setMarker('to', [place.lat, place.lng], T.destIcon()); else clearMarker('to');
    if (changed) invalidateRoute();
    maybeRoute();
  }
  let routeSeq = 0;
  async function maybeRoute() {
    if (!S.from || !S.to) { S.routeInfo = null; drawRoute(); return; }
    const from = { ...S.from }; const to = { ...S.to };
    const seq = ++routeSeq;
    const info = await T.route(from, to);
    if (seq !== routeSeq
      || JSON.stringify(S.from) !== JSON.stringify(from)
      || JSON.stringify(S.to) !== JSON.stringify(to)) return;
    S.routeInfo = info;
    drawRoute();
    if ($('stageOptions').classList.contains('on')) loadQuotes();
  }
  async function goOptions() {
    if (!S.from) { toast('حدّد نقطة الانطلاق أولاً'); showStage('stageSearch'); $('inputFrom').focus(); return; }
    if (!S.to) { toast('اختر وجهتك أولاً'); showStage('stageSearch'); $('inputTo').focus(); return; }
    showStage('stageOptions');
    if (!S.routeInfo) await maybeRoute();
    drawRoute();
    if (S.pendingCoupon) {
      $('couponInput').value = S.pendingCoupon;
      S.pendingCoupon = null;
      applyCoupon();
    } else loadQuotes();
  }

  /* ---------- بحث الأماكن ---------- */
  function placeRow(place, ic = 'pin') {
    return `<button class="place-result" type="button" data-lat="${place.lat}" data-lng="${place.lng}" data-name="${esc(place.name)}">
      <span class="row-ic">${icon(ic)}</span>
      <span class="row-main"><span class="row-title">${esc(place.name)}</span>
      ${place.detail ? `<br><span class="row-sub">${esc(place.detail)}</span>` : ''}</span></button>`;
  }
  function bindPlaceRows(container, onPick) {
    container.querySelectorAll('.place-result').forEach((el) => {
      el.addEventListener('click', () => onPick({
        name: el.dataset.name, lat: parseFloat(el.dataset.lat), lng: parseFloat(el.dataset.lng),
      }));
    });
  }
  let placeSearchSeq = 0;
  function invalidateTypedPlace(field) {
    const input = $(field === 'from' ? 'inputFrom' : 'inputTo');
    const place = field === 'from' ? S.from : S.to;
    if (place && input.value.trim() !== place.name) {
      if (field === 'from') { S.from = null; clearMarker('from'); }
      else { S.to = null; clearMarker('to'); }
      invalidateRoute();
    }
  }
  function onSearchInput(field) {
    S.activeField = field;
    invalidateTypedPlace(field);
    const q = $(field === 'from' ? 'inputFrom' : 'inputTo').value.trim();
    clearTimeout(S.searchTimer);
    const seq = ++placeSearchSeq;
    const box = $('searchResults');
    if (q.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="searching-note"><span class="spinner"></span>جارٍ البحث عن الأماكن…</div>';
    S.searchTimer = setTimeout(async () => {
      const stillCurrent = () => seq === placeSearchSeq && S.activeField === field
        && $(field === 'from' ? 'inputFrom' : 'inputTo').value.trim() === q;
      try {
        const near = S.from || (S.map
          ? { lat: S.map.getCenter().lat, lng: S.map.getCenter().lng }
          : { lat: 33.3152, lng: 44.3661 });
        const results = await T.searchPlaces(q, near);
        if (!stillCurrent()) return;
        if (!results.length) {
          box.innerHTML = T.emptyState('search', 'ما لقينا نتائج', 'جرّب اسم حي أو معلم معروف، أو اختر النقطة على الخريطة.');
          return;
        }
        box.innerHTML = results.map((r) => placeRow(r)).join('');
        bindPlaceRows(box, (place) => {
          if (!stillCurrent()) return;
          box.innerHTML = '';
          if (field === 'from') { setFrom(place); $('inputTo').focus(); }
          else { setTo(place); goOptions(); }
        });
      } catch {
        if (!stillCurrent()) return;
        box.innerHTML = T.emptyState('alert', 'تعذّر البحث الآن', 'تحقق من اتصالك أو اختر النقطة على الخريطة مباشرة.');
      }
    }, 450);
  }

  /* اختيار على الخريطة */
  let pickAddrTimer = null;
  let pickSeq = 0;
  let pickResolved = null;
  function startPicking(field, returnStage = 'stageSearch', flow = false) {
    if (!S.map) { toast('الخريطة غير متاحة الآن — تحقق من اتصالك وحدّث الصفحة', 5500); return; }
    S.picking = field;
    S.pickReturn = returnStage;
    S.pickFlow = flow;
    document.body.classList.remove('map-hidden');
    if (S.map) setTimeout(() => S.map.invalidateSize(), 60);
    $('centerPin').classList.remove('hidden');
    $('pickBar').classList.remove('hidden');
    $('sheet').classList.add('hidden');
    $('pickTitle').textContent = field === 'from' ? 'حدّد نقطة الانطلاق بالدبوس'
      : field === 'delivery' ? 'حدّد عنوان التوصيل بالدبوس' : 'حدّد المقصد بالدبوس';
    $('btnPickConfirm').textContent = field === 'from' ? 'تأكيد نقطة الانطلاق'
      : field === 'delivery' ? 'تأكيد عنوان التوصيل' : 'تأكيد المقصد';
    $('btnPickCancel').textContent = flow ? 'بحث أو مفضلة بدلاً من الدبوس' : 'إلغاء';
    const target = field === 'from' ? S.from : field === 'delivery' ? S.deliveryPlace : S.to;
    if (target && typeof target.lat === 'number' && S.map) S.map.flyTo([target.lat, target.lng], 15);
    pickResolved = null;
    $('btnPickConfirm').disabled = true;
    $('pickAddr').textContent = 'جارٍ تحديد العنوان…';
    updatePickAddr(true);
  }
  function stopPicking() {
    S.picking = null;
    $('centerPin').classList.add('hidden');
    $('pickBar').classList.add('hidden');
    $('sheet').classList.remove('hidden');
    showStage(S.pickReturn || 'stageSearch');
  }
  function updatePickAddr(now = false) {
    if (!S.map) return;
    clearTimeout(pickAddrTimer);
    const seq = ++pickSeq;
    pickResolved = null;
    $('btnPickConfirm').disabled = true;
    $('pickAddr').textContent = 'جارٍ تحديد العنوان…';
    const run = async () => {
      const c = S.map.getCenter();
      const name = await T.reverseName(c.lat, c.lng);
      if (seq !== pickSeq || !S.picking) return;
      const nowCenter = S.map.getCenter();
      if (Math.abs(nowCenter.lat - c.lat) > 0.00001
        || Math.abs(nowCenter.lng - c.lng) > 0.00001) {
        updatePickAddr(true);
        return;
      }
      pickResolved = { name, lat: c.lat, lng: c.lng };
      $('pickAddr').textContent = name;
      $('pickAddr').classList.add('pick-addr-live');
      $('btnPickConfirm').disabled = false;
    };
    if (now) run(); else pickAddrTimer = setTimeout(run, 500);
  }

  /* ---------- المفضلة والسابق ---------- */
  function renderFavorites() {
    const favs = S.favorites || [];
    $('favSection').classList.toggle('hidden', !favs.length);
    $('searchFavSection').classList.toggle('hidden', !favs.length);
    $('favChips').innerHTML = favs.map((f, i) =>
      `<button class="chip" type="button" data-fav="${i}">${icon(f.label === 'البيت' ? 'home' : f.label === 'العمل' ? 'briefcase' : 'heart')}<span>${esc(f.label || f.name)}</span></button>`).join('');
    $('searchFavList').innerHTML = favs.map((f) => placeRow({ name: f.label ? `${f.label} — ${f.name}` : f.name, lat: f.lat, lng: f.lng }, 'heart')).join('');
    $('favChips').querySelectorAll('[data-fav]').forEach((el) => {
      el.addEventListener('click', () => { const f = favs[Number(el.dataset.fav)]; setTo({ name: f.name, lat: f.lat, lng: f.lng }); goOptions(); });
    });
    bindPlaceRows($('searchFavList'), (p) => { setTo(p); goOptions(); });
  }
  async function loadRecent() {
    try {
      const data = await api('/api/me/history', { token: S.token });
      const rides = data.rides || [];
      const active = rides.find((r) => ['scheduled', 'searching', 'awaiting_payment',
        'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status));
      if (active && !S.ride) { S.ride = active; renderActiveRideBanner(); }
      const seen = new Set(); S.recent = [];
      rides.forEach((r) => {
        if (r.to && r.to.name && !seen.has(r.to.name)) { seen.add(r.to.name); S.recent.push(r.to); }
      });
      S.recent = S.recent.slice(0, 4);
      $('recentSection').classList.toggle('hidden', !S.recent.length);
      $('searchRecentSection').classList.toggle('hidden', !S.recent.length);
      const html = S.recent.map((p) => placeRow(p, 'history')).join('');
      $('recentList').innerHTML = html;
      $('searchRecentList').innerHTML = html;
      bindPlaceRows($('recentList'), (p) => { setTo(p); goOptions(); });
      bindPlaceRows($('searchRecentList'), (p) => { setTo(p); goOptions(); });
    } catch { /* السابق اختياري */ }
  }

  /* ---------- التسعير والفئات ---------- */
  function quoteCategories() {
    return T.TAXI_CATEGORIES; // مشاوير الأفراد بسيارات التكسي فقط — الدراجات للدلفري
  }
  let quoteSeq = 0;
  async function loadQuotes() {
    if (!S.routeInfo || !S.from || !S.to) { S.quotes = {}; renderQuotes(); return; }
    const seq = ++quoteSeq;
    const r = S.routeInfo;
    const from = { ...S.from }; const to = { ...S.to };
    const couponCode = S.coupon ? S.coupon.code : null;
    if (!T.TAXI_CATEGORIES.includes(S.category)) S.category = 'economy';
    $('optTitle').textContent = 'اختر فئة الرحلة';
    const autoIntercity = r.distanceKm > 60;
    if (autoIntercity && !S.flags.intercity) {
      S.flags.intercity = true;
      $('flagIntercity').classList.add('on');
      const qEl = $('quickIntercity');
      if (qEl) qEl.classList.add('on');
    }
    $('optSub').textContent = autoIntercity
      ? 'مسافة طويلة — تُحسب بتسعيرة بين المحافظات، والسعر ثابت'
      : 'السعر ثابت — تدفع ما تراه هنا';
    $('flagRow').classList.remove('hidden');
    $('optRouteSummary').innerHTML = `${icon('nav')}<span><b>${fmtKm(r.distanceKm)}</b> • نحو <b>${fmtNum(r.durationMin)} دقيقة</b>${r.estimated ? ' • مسافة تقريبية' : ''}<br><span class="muted">${esc(S.from.name)} ← ${esc(S.to.name)}</span><br><button class="mini-btn" type="button" data-edit-pin="from">${icon('pin')} تعديل الانطلاق بالدبوس</button> <button class="mini-btn" type="button" data-edit-pin="to">${icon('pin')} تعديل المقصد بالدبوس</button></span>`;
    $('optRouteSummary').querySelectorAll('[data-edit-pin]').forEach((el) => el.addEventListener('click', () => startPicking(el.dataset.editPin, 'stageOptions', true)));
    $('catList').innerHTML = quoteCategories().map((c) => `
      <button class="cat-card ${S.category === c ? 'on' : ''}" type="button" data-cat="${c}">
        <span class="check-badge">${icon('check')}المختارة</span>
        ${T.carArt(c)}
        <span class="cat-info"><span class="cat-name">${T.CATEGORIES[c].name}</span>
        <span class="cat-desc">${T.CATEGORIES[c].desc}</span></span>
        <span class="cat-price"><span class="amount">…</span><br><span class="eta">${fmtNum(r.durationMin)} دقيقة</span></span>
      </button>`).join('');
    $('catList').querySelectorAll('[data-cat]').forEach((el) => {
      el.addEventListener('click', () => { S.category = el.dataset.cat; renderQuotes(); });
    });
    const intercity = S.flags.intercity || r.distanceKm > 60;
    S.quotes = {};
    renderQuotes();
    try {
      const results = await Promise.all(quoteCategories().map((c) =>
        api('/api/quote', {
          method: 'POST',
          body: {
            from, to,
            distanceKm: r.distanceKm, durationMin: r.durationMin, category: c,
            intercity, coupon: couponCode || undefined,
          },
        }).then((q) => [c, q])));
      if (seq !== quoteSeq
        || JSON.stringify(S.from) !== JSON.stringify(from)
        || JSON.stringify(S.to) !== JSON.stringify(to)
        || (S.coupon ? S.coupon.code : null) !== couponCode
        || S.routeInfo !== r) return;
      S.quotes = Object.fromEntries(results);
    } catch (e) {
      if (seq !== quoteSeq) return;
      toast(e.message);
      S.quotes = {};
    }
    renderQuotes();
  }
  function renderQuotes() {
    document.querySelectorAll('#catList .cat-card').forEach((el) => {
      const c = el.dataset.cat;
      el.classList.toggle('on', S.category === c);
      const q = S.quotes[c];
      el.querySelector('.amount').textContent = q ? fmt(q.total) : '—';
    });
    const q = S.quotes[S.category];
    $('confirmPrice').textContent = q ? fmt(q.total) : '—';
    $('btnConfirmRide').textContent = S.flags.scheduled ? 'جدولة الرحلة' : 'اطلب الآن';
    const box = $('fareBreakdown');
    if (!q) { box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    const b = q.breakdown || q;
    const lines = [
      q.intercity ? ['تسعيرة بين المحافظات', 'مفعّلة لهذه المسافة'] : null,
      ['أجرة الانطلاق', fmt(b.base)],
      b.distanceFare ? [`المسافة (${fmtKm(q.distanceKm ?? S.routeInfo.distanceKm)})`, fmt(b.distanceFare)] : null,
      b.timeFare ? [`الوقت (${fmtNum(q.durationMin ?? S.routeInfo.durationMin)} دقيقة)`, fmt(b.timeFare)] : null,
      b.surgeAmount ? [`زيادة وقت الذروة (×${Number(q.surge || 1).toLocaleString('ar-IQ-u-nu-latn')})`, fmt(b.surgeAmount)] : null,
      b.minAdjustment ? ['إكمال الحد الأدنى للأجرة', fmt(b.minAdjustment)] : null,
      b.discount ? [`خصم الكوبون ${S.coupon ? '(' + esc(S.coupon.code) + ')' : ''}`, '<span class="disc">−' + fmt(b.discount) + '</span>'] : null,
      b.roundingAdjustment ? ['تقريب الأجرة', (b.roundingAdjustment > 0 ? '+' : '−') + fmt(Math.abs(b.roundingAdjustment))] : null,
    ].filter(Boolean);
    box.innerHTML = lines.map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('')
      + `<div class="fare-line total"><span>المجموع الثابت</span><b>${fmt(q.total)}</b></div>`
      + '<p class="small muted" style="margin-top:7px">هذا هو السعر النهائي قبل التأكيد — لا مفاجآت عند الوصول.</p>';
    updatePayState();
  }
  function updatePayState() {
    if (S.payment === 'superqi' && !S.superQiEnabled) S.payment = 'cash';
    $('payCash').classList.toggle('on', S.payment === 'cash');
    $('payWallet').classList.toggle('on', S.payment === 'wallet');
    $('paySuperQi').classList.toggle('hidden', !S.superQiEnabled);
    $('paySuperQi').classList.toggle('on', S.payment === 'superqi');
    const balance = S.user
      ? (typeof S.user.walletAvailable === 'number' ? S.user.walletAvailable : (S.user.wallet || 0)) : 0;
    $('walletBalanceNote').textContent = 'المتاح: ' + fmt(balance)
      + (S.user && S.user.walletReserved
        ? ` (محجوز ${fmt(S.user.walletReserved)} لطلبات/مشاوير جارية)` : '');
    const q = S.quotes[S.category];
    const insufficient = S.payment === 'wallet' && q && balance < q.total;
    $('btnConfirmRide').disabled = !q || insufficient;
    if (insufficient) toast('رصيد المحفظة المتاح لا يكفي لهذه الرحلة — اختر الدفع نقداً');
  }
  async function applyCoupon() {
    const code = $('couponInput').value.trim().toUpperCase();
    const msg = $('couponMsg');
    if (!code) { S.coupon = null; msg.className = 'coupon-msg'; loadQuotes(); return; }
    $('btnCoupon').disabled = true;
    try {
      const data = await api('/api/coupon/validate', { method: 'POST', body: { code }, token: S.token });
      if (data.valid === false || data.ok === false) throw new Error(data.error || 'هذا الرمز غير صالح');
      const percent = data.percent ?? (data.coupon && data.coupon.percent);
      S.coupon = { code, percent };
      msg.textContent = percent ? `تم تطبيق خصم ${fmtNum(percent)}٪ بالرمز ${code}` : `تم تطبيق الرمز ${code}`;
      msg.className = 'coupon-msg on ok';
      loadQuotes();
    } catch (e) {
      S.coupon = null;
      msg.textContent = e.message || 'هذا الرمز غير صالح أو منتهٍ';
      msg.className = 'coupon-msg on err';
      loadQuotes();
    } finally { $('btnCoupon').disabled = false; }
  }

  /* ---------- طلب الرحلة وتتبعها ---------- */
  function rideSummaryHtml(ride, includeFare = true) {
    const from = shortAddress(ride.from && ride.from.name, 'نقطة الانطلاق');
    const to = shortAddress(ride.to && ride.to.name, 'الوجهة');
    const meta = [T.CATEGORIES[ride.category]?.name || ride.category,
      fmtKm(ride.distanceKm), T.paymentLabel(ride.payment)].filter(Boolean).join(' • ');
    return `<span class="route-lines" dir="rtl">
      <span class="route-line"><i class="rf-dot from"></i><b title="${esc((ride.from && ride.from.name) || '')}">${esc(from)}</b></span>
      <span class="route-line"><i class="rf-dot to"></i><b title="${esc((ride.to && ride.to.name) || '')}">${esc(to)}</b></span>
      <span class="route-meta muted">${esc(meta)}${includeFare ? ` • <b class="route-fare">${fmt(ride.total)}</b>` : ''}</span>
    </span>`;
  }
  function confirmRide() {
    if (!S.socket || !S.socket.connected) { toast('الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً'); return; }
    let scheduledAt = null;
    if (S.flags.scheduled) {
      const v = $('scheduleInput').value;
      if (!v) { toast('اختر موعد الانطلاق للرحلة المجدولة'); return; }
      scheduledAt = new Date(v).getTime();
      if (scheduledAt < Date.now() + 10 * 60000) { toast('اختر موعداً بعد ١٠ دقائق على الأقل من الآن'); return; }
    }
    const btn = $('btnConfirmRide');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> جارٍ إرسال الطلب…';
    const payload = {
      from: S.from, to: S.to, category: S.category, payment: S.payment,
      coupon: S.coupon ? S.coupon.code : undefined,
      distanceKm: S.routeInfo.distanceKm, durationMin: S.routeInfo.durationMin,
      intercity: S.flags.intercity || S.routeInfo.distanceKm > 60,
      scheduledAt,
    };
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; btn.disabled = false; renderQuotes(); toast('تأخر رد الخادم، حاول مرة أخرى'); }
    }, 12000);
    S.socket.emit('ride:request', payload, (ack) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      btn.disabled = false; renderQuotes();
      if (!ack || ack.ok === false) { toast((ack && ack.error) || 'تعذّر إنشاء الرحلة'); return; }
      onRideUpdate(ack.ride);
      if (ack.payment && ack.payment.formUrl) {
        toast('حوّلناك لإتمام الدفع بسوبر كي…');
        setTimeout(() => { window.location.href = ack.payment.formUrl; }, 350);
      }
    });
  }

  const STEP_DEFS = [
    ['accepted', 'قُبل الطلب', 'check'], ['arriving', 'في الطريق إليك', 'car'],
    ['arrived', 'وصل السائق', 'pin'], ['in_progress', 'الرحلة جارية', 'nav'], ['completed', 'وصلت', 'flag'],
  ];
  function renderSteps(status) {
    const order = STEP_DEFS.map(([s]) => s);
    const idx = order.indexOf(status);
    $('trackSteps').innerHTML = STEP_DEFS.map(([s, label, ic], i) => `
      <div class="step ${i < idx ? 'done' : i === idx ? 'now' : ''}">
        <span class="step-dot">${icon(i < idx ? 'check' : ic)}</span>${label}
      </div>`).join('');
  }
  let etaTimer = null;
  async function updateEta() {
    const ride = S.ride;
    if (!ride || !S.driverLoc) return;
    const target = ride.status === 'in_progress' ? ride.to : ride.from;
    const straight = typeof ride.routeDistanceKm === 'number'
      ? ride.routeDistanceKm : T.haversineKm(S.driverLoc, target) * 1.35;
    const etaMin = typeof S.etaMin === 'number'
      ? Math.max(1, Math.round(S.etaMin))
      : Math.max(1, Math.round(straight * 1.35 / 30 * 60));
    const label = ride.status === 'in_progress' ? 'الوصول المتوقع إلى وجهتك' : 'وصول السائق المتوقع إليك';
    $('trackStatusSub').textContent = ride.status === 'arrived'
      ? 'السائق بانتظارك عند نقطة الانطلاق'
      : `${label}: نحو ${fmtNum(etaMin)} ${etaMin === 1 ? 'دقيقة' : 'دقائق'} • المسافة المتبقية ${fmtKm(straight)}`;
    clearTimeout(etaTimer);
    if (typeof S.etaMin === 'number') return;
    etaTimer = setTimeout(async () => {
      if (!S.ride || S.ride.id !== ride.id || !S.driverLoc) return;
      const r = await T.route(S.driverLoc, target);
      if (!S.ride || S.ride.id !== ride.id) return;
      $('trackStatusSub').textContent = ride.status === 'arrived'
        ? 'السائق بانتظارك عند نقطة الانطلاق'
        : `${label}: نحو ${fmtNum(Math.max(1, r.durationMin))} دقائق • يبعد ${fmtKm(r.distanceKm)} بالطريق`;
    }, 600);
  }
  function onRideUpdate(ride) {
    const prevStatus = S.ride && S.ride.id === ride.id ? S.ride.status : null;
    S.ride = ride;
    renderActiveRideBanner();
    if (typeof ride.etaMin === 'number') S.etaMin = ride.etaMin;
    if (ride.driver && typeof ride.driver.lat === 'number'
      && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      S.driverLoc = { lat: ride.driver.lat, lng: ride.driver.lng };
      setVehicleMarker('driver', S.driverLoc, ride.driver.vehicleType, 'تكسيك',
        typeof ride.driver.heading === 'number' ? ride.driver.heading : undefined);
    }
    renderNearby();
    switch (ride.status) {
      case 'awaiting_payment':
        $('searchingSummary').innerHTML = rideSummaryHtml(ride);
        $('searchingText').textContent = 'أتمم الدفع بسوبر كي ليبدأ البحث عن سائق. جلستك وحسابك محفوظان وستعود هنا بعد الدفع.';
        $('btnPayNow').classList.remove('hidden');
        showStage('stageSearching');
        break;
      case 'searching':
        clearMarker('driver'); clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
        S.driverLoc = null;
        $('searchingSummary').innerHTML = rideSummaryHtml(ride);
        $('searchingText').textContent = 'نرسل طلبك إلى أقرب سائق متاح قربك الآن';
        $('btnPayNow').classList.add('hidden');
        showStage('stageSearching');
        break;
      case 'no_driver':
        showStage('stageNoDriver');
        break;
      case 'scheduled':
        $('schedDetails').innerHTML = `${icon('calendar')}<span><b>${esc(shortAddress(ride.from.name, 'نقطة الانطلاق'))}</b> ← <b>${esc(shortAddress(ride.to.name, 'الوجهة'))}</b><br>
          <span class="muted">الانطلاق: ${fmtDateTime(ride.scheduledAt)} • </span><b>${fmt(ride.total)}</b></span>`;
        showStage('stageScheduled');
        break;
      case 'accepted': case 'arriving': case 'arrived': case 'in_progress': {
        const d = ride.driver || {};
        $('trackStatusTitle').textContent = {
          accepted: 'قبل سائق رحلتك', arriving: 'سائقك في الطريق إليك',
          arrived: 'سائقك وصل', in_progress: 'رحلتك جارية، طريق السلامة',
        }[ride.status];
        $('driverAvatar').outerHTML = T.driverAvatarHtml({ name: d.name || ride.driverName, photoUrl: d.photoUrl }).replace('class="avatar', 'id="driverAvatar" class="avatar');
        $('driverName').textContent = d.name || ride.driverName || 'السائق';
        $('driverRating').innerHTML = T.ratingText(d.rating);
        $('driverCar').textContent = [
          d.vehicleType ? T.vehicleLabel(d) : null,
          d.car || T.CATEGORIES[ride.category]?.name,
          d.color,
        ].filter(Boolean).join(' • ');
        $('driverPlate').outerHTML = `<span id="driverPlate">${T.plateHtml(d.plate, d.vehicleType) || '—'}</span>`;
        $('trackFare').textContent = fmt(ride.total);
        const call = $('btnCallDriver');
        if (d.phone) { call.href = 'tel:' + d.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
        else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
        $('trackRoute').innerHTML = rideSummaryHtml(ride, false);
        $('btnCancelRide').classList.toggle('hidden', ride.status === 'in_progress');
        renderSteps(ride.status);
        if (prevStatus !== ride.status) {
          if (ride.status === 'arrived') { toast('سائقك وصل إلى نقطة الانطلاق'); T.beep(2); }
          if (ride.status === 'accepted') toast('قبل سائق رحلتك، تابع موقعه على الخريطة');
        }
        if (ride.from) setMarker('from', [ride.from.lat, ride.from.lng], T.originIcon(), 'نقطة الانطلاق');
        if (ride.to) setMarker('to', [ride.to.lat, ride.to.lng], T.destIcon(), 'الوجهة');
        showStage('stageTracking');
        updateEta();
        drawRideLiveRoute(true);
        if (S.driverLoc && ride.from && prevStatus !== ride.status) {
          const pts = [[S.driverLoc.lat, S.driverLoc.lng],
            [ride.from.lat, ride.from.lng], [ride.to.lat, ride.to.lng]];
          fitVisible(pts);
        }
        break;
      }
      case 'completed': {
        if (S.doneRideId === ride.id) break;
        S.doneRideId = ride.id;
        clearMarker('driver'); clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
        $('doneFare').textContent = fmt(ride.total);
        $('doneDriverName').textContent = (ride.driver && ride.driver.name) || ride.driverName || 'السائق';
        $('donePayNote').textContent = ride.payment === 'wallet'
          ? 'خُصمت الأجرة من محفظتك. شكراً لركوبك معنا.'
          : ride.payment === 'superqi'
            ? 'دُفعت الأجرة بسوبر كي. شكراً لركوبك معنا.'
            : 'ادفع الأجرة نقداً للسائق. شكراً لركوبك معنا.';
        const f = ride.fare || {};
        $('doneDetails').innerHTML = [
          ['من', esc(shortAddress(ride.from.name, 'نقطة الانطلاق'))], ['إلى', esc(shortAddress(ride.to.name, 'الوجهة'))],
          ['الفئة', T.CATEGORIES[ride.category]?.name || ride.category],
          ['المسافة', fmtKm(ride.distanceKm)],
          f.discount ? ['خصم الكوبون', '<span class="disc">−' + fmt(f.discount) + '</span>'] : null,
          ['الدفع', T.paymentLabel(ride.payment)],
        ].filter(Boolean).map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('');
        S.rating = 0; renderRateStars();
        $('rateComment').value = '';
        showStage('stageDone');
        refreshMe(); loadRecent();
        break;
      }
      case 'cancelled':
        clearMarker('driver'); clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
        if (prevStatus && prevStatus !== 'cancelled') toast('أُلغيت الرحلة');
        S.ride = null;
        renderActiveRideBanner();
        refreshMe();
        showHome();
        break;
      default:
        break;
    }
  }
  function cancelRide() {
    if (!S.ride) return;
    if (!confirm('هل تريد إلغاء هذه الرحلة؟')) return;
    S.socket.emit('ride:cancel', { rideId: S.ride.id });
  }
  function resetToHome() {
    S.ride = null; S.chatUnread = 0; renderChatBadge();
    renderActiveRideBanner();
    clearMarker('driver'); clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
    showHome();
    loadRecent();
  }

  /* ---------- تقييم ---------- */
  function renderRateStars() {
    $('rateStars').innerHTML = [1, 2, 3, 4, 5].map((n) =>
      `<button type="button" data-star="${n}" class="${n <= S.rating ? 'on' : ''}" aria-label="${n} نجوم">${starIcon(n <= S.rating)}</button>`).join('');
    $('rateStars').querySelectorAll('[data-star]').forEach((el) => {
      el.addEventListener('click', () => { S.rating = Number(el.dataset.star); renderRateStars(); });
    });
  }

  /* ---------- دردشة ---------- */
  const QUICK_REPLIES = ['أنا بانتظارك عند نقطة الانطلاق', 'دقيقة وأصل', 'أين أنت الآن؟', 'شكراً لك'];
  function renderChatBadge() {
    const b = $('chatBadge');
    b.classList.toggle('hidden', !S.chatUnread);
    b.textContent = fmtNum(S.chatUnread);
  }
  function appendChat(msg) {
    const mine = msg.fromRole === 'passenger';
    const el = document.createElement('div');
    el.className = 'msg ' + (mine ? 'me' : 'them');
    el.innerHTML = `${esc(msg.text)}<span class="msg-time">${fmtTime(msg.at)}</span>`;
    $('chatMessages').appendChild(el);
    $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
  }
  function openChat() {
    if (!S.ride) return;
    S.chatCtx = 'ride';
    const d = S.ride.driver || {};
    $('chatName').textContent = d.name || S.ride.driverName || 'السائق';
    $('chatAvatar').textContent = (d.name || 'س').trim().charAt(0);
    $('chatSub').textContent = [d.car, d.plate].filter(Boolean).join(' • ') || 'مراسلة داخل الرحلة';
    $('chatMessages').innerHTML = '';
    if (Array.isArray(S.ride.messages)) S.ride.messages.forEach(appendChat);
    $('chatQuick').innerHTML = QUICK_REPLIES.map((q) => `<button class="chip" type="button"><span>${esc(q)}</span></button>`).join('');
    $('chatQuick').querySelectorAll('.chip').forEach((el) => {
      el.addEventListener('click', () => sendChat(el.textContent.trim()));
    });
    S.chatUnread = 0; renderChatBadge();
    $('chatPanel').classList.add('on');
    setTimeout(() => $('chatInput').focus(), 350);
  }
  function sendChat(text) {
    const t = (text || '').trim();
    if (!t || !S.socket) return;
    if (S.chatCtx === 'order') {
      if (!S.order) return;
      S.socket.emit('order:message', { orderId: S.order.id, text: t });
    } else {
      if (!S.ride) return;
      S.socket.emit('chat', { rideId: S.ride.id, text: t });
    }
    $('chatInput').value = '';
  }

  /* ---------- مشاركة وطوارئ ---------- */
  async function shareRide() {
    if (!S.ride) return;
    const r = S.ride; const d = r.driver || {};
    const loc = S.driverLoc || r.to;
    const text = `أنا في رحلة مع وصلني من ${r.from.name} إلى ${r.to.name}.`
      + (d.name ? ` السائق: ${d.name}${d.car ? ' — ' + d.car : ''}${d.plate ? ' — لوحة ' + d.plate : ''}.` : '')
      + ` الحالة: ${T.statusLabel(r.status)}. الموقع: https://www.google.com/maps?q=${loc.lat},${loc.lng}`;
    const res = await T.shareText('رحلتي — وصلني', text);
    if (res === 'copied') toast('نُسخت تفاصيل الرحلة، الصقها لمن تريد');
    if (res === 'failed') toast('تعذّرت المشاركة على هذا الجهاز');
  }
  async function sosShare() {
    try {
      const p = await T.geolocate();
      const text = `أحتاج مساعدة. موقعي الحالي: https://www.google.com/maps?q=${p.lat},${p.lng}`
        + (S.ride && S.ride.driver ? ` — أنا في رحلة وصلني، السائق ${S.ride.driver.name || ''} لوحة ${S.ride.driver.plate || ''}` : '');
      const res = await T.shareText('موقعي — طوارئ', text);
      if (res === 'copied') toast('نُسخ موقعك، أرسله فوراً لمن تثق به');
    } catch (e) { toast(e.message); }
  }
  async function sosCopy() {
    try {
      const p = await T.geolocate();
      await navigator.clipboard.writeText(`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`);
      toast('نُسخت إحداثيات موقعك');
    } catch (e) { toast(e.message || 'تعذّر النسخ'); }
  }

  /* ---------- قائمة ولوحات ---------- */
  function openDrawer() { $('drawer').classList.add('on'); $('drawerOverlay').classList.add('on'); }
  function closeDrawer() { $('drawer').classList.remove('on'); $('drawerOverlay').classList.remove('on'); }
  function closePanel() { $('panel').classList.remove('on'); }
  function openPanel(title, render) {
    closeDrawer();
    $('panelTitle').textContent = title;
    $('panelBody').innerHTML = T.skeleton(4);
    $('panel').classList.add('on');
    render($('panelBody'));
  }
  function rideHistoryRow(r) {
    return `<div class="list-row" style="cursor:default">
      <span class="row-ic">${icon('car')}</span>
      <span class="row-main"><span class="row-title">${esc(r.from?.name || '—')} ← ${esc(r.to?.name || '—')}</span>
      <br><span class="row-sub">${fmtDateTime(r.createdAt)} • ${T.CATEGORIES[r.category]?.name || r.category || ''}${r.driverName ? ' • ' + esc(r.driverName) : ''}</span></span>
      <span class="row-end"><b class="num">${fmt(r.total)}</b><br><span class="status-pill st-${esc(r.status)}"><i></i>${T.statusLabel(r.status)}</span></span>
    </div>`;
  }
  const PANELS = {
    account(body) {
      const u = S.user || {};
      body.innerHTML = `<div class="card">
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
          <div class="avatar">${esc((u.name || 'ر').charAt(0))}</div>
          <div><div class="bold" style="font-size:18px">${esc(u.name || 'راكب')}</div>
          <div class="muted num">${esc(u.phone || '')}</div></div>
        </div>
        ${u.createdAt ? `<div class="fare-line"><span>عضو منذ</span><b>${T.fmtDate(u.createdAt)}</b></div>` : ''}
        <div class="fare-line"><span>رصيد المحفظة</span><b>${fmt(u.wallet || 0)}</b></div>
        <div class="fare-line"><span>أماكن مفضلة محفوظة</span><b>${fmtNum(S.favorites.length)}</b></div>
      </div>
      <div class="card"><h3>سلامتك أولاً</h3>
        <p class="muted small" style="line-height:1.7">قبل الركوب تأكد من لوحة السيارة واسم السائق كما يظهران في التطبيق، وشارك تفاصيل رحلتك مع من تثق به من زر «مشاركة» أثناء الرحلة.</p>
      </div>
      <div data-support-slot></div>
      ${T.changePasswordHtml()}
      <button class="btn btn-danger" type="button" data-act="logout">${icon('logout')} تسجيل الخروج</button>`;
      T.mountSupportContact(body.querySelector('[data-support-slot]'));
      T.bindChangePassword(body, () => S.token);
      body.querySelector('[data-act="logout"]').addEventListener('click', () => { closePanel(); logout(); });
    },
    async orders(body) {
      try {
        const data = await api('/api/me/orders', { token: S.token });
        const orders = data.orders || [];
        body.innerHTML = orders.length
          ? `<div class="card">${orders.map((o) => `
            <button class="list-row" type="button" data-order="${esc(o.id)}">
              <span class="row-ic ${o.type === 'market' ? 'yellow' : ''}">${icon(o.type === 'market' ? 'store' : 'food')}</span>
              <span class="row-main"><span class="row-title">${esc(o.sourceName || T.orderTypeLabel(o.type))}</span>
              <br><span class="row-sub">${fmtDateTime(o.createdAt)} • ${fmtNum((o.items || []).reduce((s, i) => s + (i.qty || 1), 0))} صنف</span></span>
              <span class="row-end"><b class="num">${fmt(o.total)}</b><br>
              <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span></span>
            </button>`).join('')}</div>
            <p class="small muted">اضغط أي طلب لعرض تفاصيله وتتبعه إن كان جارياً.</p>`
          : `<div class="card">${T.emptyState('bag', 'لا طلبات توصيل بعد', 'طلباتك من المطاعم والسوبر ماركت ستظهر هنا بحالتها ومجموعها.')}</div>`;
        body.querySelectorAll('[data-order]').forEach((el) => {
          el.addEventListener('click', () => {
            const o = orders.find((x) => x.id === el.dataset.order);
            if (!o) return;
            closePanel();
            onOrderUpdate(o, true);
          });
        });
      } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل طلباتك', e.message)}</div>`; }
    },
    async history(body) {
      try {
        const data = await api('/api/me/history', { token: S.token });
        const rides = data.rides || [];
        body.innerHTML = rides.length
          ? `<div class="card">${rides.map(rideHistoryRow).join('')}</div>`
          : `<div class="card">${T.emptyState('history', 'لا رحلات بعد', 'عندما تكمل أول مشوار معنا ستجده هنا بتفاصيله وسعره.')}</div>`;
      } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل رحلاتك', e.message)}</div>`; }
    },
    async wallet(body) {
      try {
        const [me, tx] = await Promise.all([
          api('/api/me', { token: S.token }).catch((e) => ({ __error: e })),
          api('/api/me/transactions', { token: S.token }).catch((e) => ({ __error: e })),
        ]);
        if (me.__error && tx.__error) throw me.__error;
        const user = me.user || me.passenger || me;
        if (user && typeof user.wallet === 'number') applyUser({ ...S.user, ...user });
        const list = tx.transactions || [];
        const typeLabel = { topup: 'شحن محفظة', ride: 'أجرة رحلة', refund: 'استرداد', adjust: 'تعديل من الإدارة', bonus: 'مكافأة' };
        body.innerHTML = `
          <div class="wallet-hero">
            <div class="lbl">${icon('wallet')} رصيد محفظتك</div>
            <div class="amount">${fmt(S.user.wallet || 0)}</div>
            ${S.user.walletReserved ? `<p class="note">منه محجوز ${fmt(S.user.walletReserved)} لطلبات/مشاوير محفظة جارية — المتاح الآن ${fmt(S.user.walletAvailable ?? S.user.wallet ?? 0)}.</p>` : ''}
            <p class="note">المحفظة تبدأ من صفر. الشحن يتم عبر إدارة وصلني، وسيُتاح الدفع بالبطاقة هنا عند تفعيل بوابة الدفع — لا توجد وسيلة شحن ذاتي حالياً.</p>
          </div>
          <div class="card"><h3>سجل المعاملات</h3>
          ${list.length ? list.map((t) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic ${Number(t.amount) >= 0 ? '' : 'yellow'}">${icon(Number(t.amount) >= 0 ? 'plus' : 'car')}</span>
              <span class="row-main"><span class="row-title">${esc(t.reason || typeLabel[t.type] || 'معاملة')}</span>
              <br><span class="row-sub">${fmtDateTime(t.createdAt)}</span></span>
              <span class="tx-amount ${Number(t.amount) >= 0 ? 'plus' : 'minus'}">${Number(t.amount) >= 0 ? '+' : '−'}${fmt(Math.abs(t.amount))}</span>
            </div>`).join('')
            : tx.__error
              ? T.emptyState('alert', 'تعذّر تحميل سجل المعاملات', 'هذا لا يعني أنه فارغ — حاول مجدداً بعد قليل.')
              : T.emptyState('wallet', 'لا معاملات بعد', 'أي شحن أو خصم أجرة من محفظتك سيظهر هنا فور حدوثه.')}
          </div>`;
      } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل المحفظة', e.message)}</div>`; }
    },
    favorites(body) {
      const render = () => {
        body.innerHTML = `
          <div class="card"><h3>أماكنك المحفوظة</h3>
          ${S.favorites.length ? S.favorites.map((f, i) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic">${icon(f.label === 'البيت' ? 'home' : f.label === 'العمل' ? 'briefcase' : 'heart')}</span>
              <span class="row-main"><span class="row-title">${esc(f.label || f.name)}</span>
              <br><span class="row-sub">${esc(f.name)}</span></span>
              <button class="icon-btn danger" type="button" data-del="${i}" aria-label="حذف">${icon('trash')}</button>
            </div>`).join('')
            : T.emptyState('heart', 'لا أماكن مفضلة بعد', 'احفظ بيتك وعملك وأماكنك المتكررة لتطلب بلمسة واحدة.')}
          </div>
          <div class="card"><h3>إضافة مكان</h3>
            <div class="chips" style="margin-bottom:12px">
              <button class="chip" type="button" data-label="البيت">${icon('home')}<span>البيت</span></button>
              <button class="chip" type="button" data-label="العمل">${icon('briefcase')}<span>العمل</span></button>
              <button class="chip" type="button" data-label="">${icon('pin')}<span>مكان آخر</span></button>
            </div>
            <div class="field"><label>اسم مختصر (اختياري)</label>
              <input class="input" type="text" data-fav-label placeholder="مثال: البيت، العمل، بيت الأهل"></div>
            <div class="input-wrap"><span data-icon="search"></span>
              <input class="input" type="text" data-fav-search placeholder="ابحث عن المكان…" autocomplete="off"></div>
            <div data-fav-results></div>
          </div>`;
        T.hydrateIcons(body);
        body.querySelectorAll('[data-label]').forEach((el) => el.addEventListener('click', () => {
          body.querySelector('[data-fav-label]').value = el.dataset.label;
          body.querySelector('[data-fav-search]').focus();
        }));
        body.querySelectorAll('[data-del]').forEach((el) => el.addEventListener('click', async () => {
          const next = S.favorites.filter((_, i) => i !== Number(el.dataset.del));
          await saveFavorites(next); render();
        }));
        let timer = null;
        const search = body.querySelector('[data-fav-search]');
        const results = body.querySelector('[data-fav-results]');
        search.addEventListener('input', () => {
          clearTimeout(timer);
          const q = search.value.trim();
          if (q.length < 2) { results.innerHTML = ''; return; }
          results.innerHTML = '<div class="searching-note"><span class="spinner"></span>جارٍ البحث…</div>';
          timer = setTimeout(async () => {
            try {
              const places = await T.searchPlaces(q, S.from);
              results.innerHTML = places.length ? places.map((p) => placeRow(p)).join('')
                : T.emptyState('search', 'ما لقينا نتائج', 'جرّب اسماً آخر.');
              bindPlaceRows(results, async (p) => {
                const label = body.querySelector('[data-fav-label]').value.trim();
                await saveFavorites([...S.favorites, { label: label || undefined, name: p.name, lat: p.lat, lng: p.lng }]);
                toast('حُفظ المكان في مفضلتك');
                render();
              });
            } catch { results.innerHTML = T.emptyState('alert', 'تعذّر البحث الآن', 'حاول مجدداً بعد قليل.'); }
          }, 450);
        });
      };
      render();
    },
    async support(body) {
      const render = async () => {
        const settings = await T.loadPublicSettings();
        body.innerHTML = T.supportContactHtml(settings) + `
          <div class="card"><h3>راسل فريق الدعم</h3>
            <p class="muted small" style="margin-bottom:12px;line-height:1.7">اكتب مشكلتك أو استفسارك وسيرد عليك فريق وصلني. تظهر حالة رسائلك أسفل هذه الصفحة.</p>
            <div class="field"><textarea class="input" data-support-msg placeholder="اكتب رسالتك هنا…" maxlength="1000"></textarea></div>
            <button class="btn btn-primary" type="button" data-support-send>${icon('send')} إرسال الرسالة</button>
          </div>
          <div class="card"><h3>رسائلي السابقة</h3><div data-tickets>${T.skeleton(2)}</div></div>`;
        body.querySelector('[data-support-send]').addEventListener('click', async (ev) => {
          const msg = body.querySelector('[data-support-msg]').value.trim();
          if (!msg) { toast('اكتب رسالتك أولاً'); return; }
          ev.currentTarget.disabled = true;
          try {
            await api('/api/support', { method: 'POST', body: { message: msg }, token: S.token });
            toast('وصلت رسالتك إلى فريق الدعم');
            render();
          } catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
        });
        try {
          const data = await api('/api/me/tickets', { token: S.token });
          const tickets = data.tickets || [];
          body.querySelector('[data-tickets]').innerHTML = tickets.length ? tickets.map((t) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic">${icon('headset')}</span>
              <span class="row-main"><span class="row-title" style="white-space:normal">${esc(t.message)}</span>
              <br><span class="row-sub">${fmtDateTime(t.createdAt)}</span>
              ${t.reply ? `<span class="support-reply"><b>رد فريق الدعم:</b> ${esc(t.reply)}</span>` : ''}</span>
              <span class="status-pill st-${esc(t.status)}"><i></i>${T.statusLabel(t.status)}</span>
            </div>`).join('')
            : T.emptyState('headset', 'لا رسائل سابقة', 'رسائلك إلى الدعم وحالتها ستظهر هنا.');
        } catch {
          body.querySelector('[data-tickets]').innerHTML = T.emptyState('alert', 'تعذّر تحميل رسائلك', 'حاول مجدداً بعد قليل.');
        }
      };
      render();
    },
  };
  async function saveFavorites(next) {
    try {
      const data = await api('/api/me/favorites', { method: 'PUT', body: { favorites: next }, token: S.token });
      S.favorites = data.favorites || (data.user && data.user.favorites) || next;
    } catch (e) {
      toast(e.message);
      return;
    }
    if (S.user) { S.user.favorites = S.favorites; saveSession(); }
    renderFavorites();
  }

  /* ---------- الخدمات: تكسي / مطاعم / سوبر ماركت / بين المحافظات ---------- */
  let configRetryTimer = null;
  async function loadConfig(force = false) {
    if (S.configLoaded && !force) return true;
    try {
      const data = await api('/api/config');
      S.config = data.config || data;
      S.configLoaded = true;
      S.configError = false;
      S.superQiEnabled = Boolean(S.config.payments && S.config.payments.superqi && S.config.payments.superqi.enabled);
      S.otpRequired = Boolean(S.config.otp && S.config.otp.required);
      S.otpChannel = (S.config.otp && S.config.otp.channel) || 'sms';
      updateOtpUi();
      updatePayState();
      if (currentStage === 'stageCheckout') renderCheckout();
      renderWelcomeOffer();
      renderOffers();
      return true;
    } catch {
      S.configError = true;
      updateOtpUi();
      renderWelcomeOffer();
      renderOffers();
      if (currentStage === 'stageCheckout') renderCheckout();
      clearTimeout(configRetryTimer);
      configRetryTimer = setTimeout(() => loadConfig(true), 8000);
      return false;
    }
  }
  /* ---------- بحث شامل في الرئيسية: منتج/طبق/مطعم/متجر/قسم/وجهة ---------- */
  const SEARCH_BADGES = {
    product: 'منتج', dish: 'طبق', restaurant: 'مطعم',
    store: 'متجر', category: 'قسم', place: 'وجهة',
  };
  const SEARCH_ICONS = {
    product: 'box', dish: 'food', restaurant: 'food',
    store: 'store', category: 'list', place: 'pin',
  };
  let homeSearchSeq = 0;
  let homeSearchTimer = null;
  function closeHomeSearch(clearInput = false) {
    homeSearchSeq++;
    clearTimeout(homeSearchTimer);
    $('homeSearchResults').classList.add('hidden');
    $('homeSearchResults').innerHTML = '';
    if (clearInput) $('homeSearchInput').value = '';
    $('btnHomeSearchClear').classList.toggle('hidden', !$('homeSearchInput').value);
  }
  function homeSearchRow(r, idx) {
    const sub = r.type === 'place'
      ? (r.detail || 'وجهة مشوار')
      : r.type === 'category'
        ? (r.scope === 'items'
          ? `قسم في ${r.sourceName || ''} • ${fmtNum(r.count || 0)} أصناف`
          : `${fmtNum(r.count || 0)} ${r.sourceType === 'market' ? 'متاجر' : 'مطاعم'} في هذا القسم`)
        : [r.sourceName, r.category, r.address].filter(Boolean).join(' • ')
          || (r.isOpen === false ? 'مغلق الآن' : '');
    const price = (r.type === 'product' || r.type === 'dish')
      ? `<span class="hsr-price">${fmt(r.price)}${r.unit ? ` <span class="muted small">/ ${esc(r.unit)}</span>` : ''}</span>` : '';
    const addBtn = (r.type === 'product' || r.type === 'dish')
      ? (r.isOpen === false
        ? '<span class="hsr-closed">مغلق الآن</span>'
        : `<button class="hsr-add" type="button" data-hsr-add="${idx}">${icon('plus')}أضف</button>`) : '';
    return `<div class="hsr-row" role="option">
      <button class="hsr-main" type="button" data-hsr-open="${idx}">
        ${T.thumbHtml(r.imageUrl, SEARCH_ICONS[r.type] || 'search', 'thumb-sm')}
        <span class="hsr-text"><span class="hsr-name">${esc(r.name)}</span>
        ${sub ? `<span class="hsr-sub">${esc(sub)}</span>` : ''}</span>
        ${price}
        <span class="hsr-badge hsr-badge-${r.type}">${SEARCH_BADGES[r.type] || ''}</span>
      </button>${addBtn}
    </div>`;
  }
  async function runHomeSearch() {
    const q = $('homeSearchInput').value.trim();
    const box = $('homeSearchResults');
    $('btnHomeSearchClear').classList.toggle('hidden', !q);
    if (q.length < 2) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const seq = ++homeSearchSeq;
    box.classList.remove('hidden');
    box.innerHTML = '<div class="hsr-note"><span class="spinner"></span>جارٍ البحث في المنتجات والمطاعم والوجهات…</div>';
    const near = S.from || (S.map ? { lat: S.map.getCenter().lat, lng: S.map.getCenter().lng } : null);
    const [catalog, places] = await Promise.all([
      api('/api/search?q=' + encodeURIComponent(q) + '&limit=18', { token: S.token })
        .then((d) => d.results || []).catch(() => null),
      T.searchPlaces(q, near).then((list) => list.slice(0, 4)
        .map((p) => ({ type: 'place', name: p.name, detail: p.detail, lat: p.lat, lng: p.lng })))
        .catch(() => []),
    ]);
    if (seq !== homeSearchSeq) return; // نتيجة بحث أحدث سبقتنا
    if (catalog === null && !places.length) {
      box.innerHTML = `<div class="hsr-empty">${T.emptyState('alert', 'تعذّر البحث الآن', 'تحقق من اتصالك وحاول مرة أخرى.')}</div>`;
      return;
    }
    const results = [...(catalog || []), ...places];
    S.homeSearchResults = results;
    if (!results.length) {
      box.innerHTML = `<div class="hsr-empty">${T.emptyState('search',
        `لا نتائج عن «${q}»`,
        'جرّب اسم منتج أو طبق أو مطعم أو حي آخر — تظهر هنا فقط الأصناف والمطاعم المسجلة فعلياً.')}</div>`;
      return;
    }
    box.innerHTML = `<p class="hsr-head">${fmtNum(results.length)} نتيجة — اضغط أي نتيجة للذهاب إلى قسمها</p>`
      + (catalog === null
        ? '<p class="hsr-note">تعذّر البحث في المطاعم والمنتجات الآن؛ النتائج التالية أماكن فقط</p>' : '')
      + results.map((r, i) => homeSearchRow(r, i)).join('');
    box.querySelectorAll('[data-hsr-open]').forEach((el) =>
      el.addEventListener('click', () => openSearchResult(results[Number(el.dataset.hsrOpen)], false)));
    box.querySelectorAll('[data-hsr-add]').forEach((el) =>
      el.addEventListener('click', () => openSearchResult(results[Number(el.dataset.hsrAdd)], true)));
  }
  function openSearchResult(r, addToCart) {
    if (!r) return;
    closeHomeSearch(true);
    if (r.type === 'place') {
      selectService('taxi');
      setTo({ name: r.name, lat: r.lat, lng: r.lng });
      goOptions();
      return;
    }
    if (r.type === 'category' && r.scope === 'sources') {
      S.service = r.sourceType;
      document.querySelectorAll('[data-service]').forEach((el) =>
        el.classList.toggle('on', el.dataset.service === r.sourceType));
      openSources(r.sourceType, { category: r.category });
      return;
    }
    /* منتج/طبق/مطعم/متجر/قسم داخل مصدر: افتح صفحته بقسمه وأبرز الصنف */
    S.service = r.sourceType;
    document.querySelectorAll('[data-service]').forEach((el) =>
      el.classList.toggle('on', el.dataset.service === r.sourceType));
    openSource(r.sourceId, {
      type: r.sourceType,
      category: r.category || '',
      highlightItemId: (r.type === 'product' || r.type === 'dish') ? r.itemId : null,
      addItemId: addToCart ? r.itemId : null,
    });
  }
  function selectService(svc) {
    document.querySelectorAll('[data-service]').forEach((el) =>
      el.classList.toggle('on', el.dataset.service === svc));
    if (svc === 'restaurant' || svc === 'market') {
      S.service = svc;
      openSources(svc);
      return;
    }
    /* تكسي / بين المحافظات: تدفق مشوار بسيارة، والخريطة تظهر الآن فقط */
    S.service = 'taxi';
    if (!T.TAXI_CATEGORIES.includes(S.category)) S.category = 'economy';
    setFlag('intercity', svc === 'intercity');
    showStage('stageSearch');
    // الدبوس المركزي يظهر فوراً: حرّك الخريطة تحته لتحديد الانطلاق ثم المقصد
    setTimeout(() => { if (currentStage === 'stageSearch' && !S.picking) startPicking('from', 'stageSearch', true); }, 80);
  }

  const sourceNouns = {
    restaurant: { title: 'المطاعم', one: 'مطعم', empty: 'لا مطاعم مسجلة بعد', icon: 'food', items: 'القائمة' },
    market: { title: 'السوبر ماركت', one: 'متجر', empty: 'لا متاجر مسجلة بعد', icon: 'store', items: 'المنتجات' },
  };
  function openBadge(e) {
    return T.isOpenNow(e)
      ? '<span class="open-badge"><i></i>مفتوح الآن</span>'
      : '<span class="open-badge closed"><i></i>مغلق الآن</span>';
  }
  function sourceMetaHtml(e) {
    const bits = [];
    if (e.address) bits.push(`<span>${icon('pin')}${esc(e.address)}</span>`);
    if (T.hoursLabel(e)) bits.push(`<span>${icon('clock')}${esc(T.hoursLabel(e))}</span>`);
    if (e.minOrder) bits.push(`<span>${icon('basket')}الحد الأدنى ${fmt(e.minOrder)}</span>`);
    if (e.priceIncludesDelivery) bits.push(`<span>${icon('bike')}التوصيل مشمول في الأسعار</span>`);
    else if (e.deliveryFee != null) bits.push(`<span>${icon('bike')}التوصيل ${fmt(e.deliveryFee)}</span>`);
    if (e.instagram) bits.push(`<span>${icon('instagram')}@${esc(e.instagram)}</span>`);
    if (typeof e.lat === 'number' && S.from) {
      bits.push(`<span>${icon('nav')}يبعد ${fmtKm(T.haversineKm(S.from, e))}</span>`);
    }
    return bits.length ? `<div class="src-meta">${bits.join('')}</div>` : '';
  }

  let sourcesSeq = 0;
  async function openSources(type, opts = {}) {
    const seq = ++sourcesSeq;
    S.sourcesType = type;
    S.sources = [];
    S.sourcesLoaded = false;
    S.sourcesCat = opts.category || '';
    $('sourcesTitle').textContent = sourceNouns[type].title;
    $('sourcesSub').textContent = type === 'restaurant'
      ? 'اختر مطعماً واطلب — يصلك الطلب مع سائقنا'
      : 'اختر متجراً واطلب مقاضيك — توصيل لباب البيت';
    $('sourcesSearch').value = '';
    showStage('stageSources');
    renderSourcesCartBtn();
    $('sourcesCats').innerHTML = '';
    $('sourcesList').innerHTML = T.skeleton(4);
    try {
      const data = await api(type === 'restaurant' ? '/api/restaurants' : '/api/stores', { token: S.token });
      if (seq !== sourcesSeq || S.sourcesType !== type) return;
      S.sources = data.restaurants || data.stores || data.items || [];
      S.sourcesLoaded = true;
      renderSources();
    } catch (e) {
      if (seq !== sourcesSeq || S.sourcesType !== type) return;
      S.sources = [];
      S.sourcesLoaded = false;
      $('sourcesList').innerHTML = `${T.emptyState('alert', 'تعذّر تحميل القائمة', e.message)}
        <button class="btn btn-ghost" type="button" data-retry-sources>${icon('refresh')} حاول مجدداً</button>`;
      const b = $('sourcesList').querySelector('[data-retry-sources]');
      if (b) b.addEventListener('click', () => openSources(type));
    }
  }
  function renderSources() {
    if (!S.sourcesLoaded) return;
    const type = S.sourcesType;
    const nouns = sourceNouns[type];
    const q = $('sourcesSearch').value.trim();
    const cats = [...new Set(S.sources.map((e) => e.category).filter(Boolean))];
    $('sourcesCats').innerHTML = cats.length
      ? [`<button class="chip ${!S.sourcesCat ? 'on' : ''}" type="button" data-src-cat=""><span>الكل</span></button>`,
        ...cats.map((c) => `<button class="chip ${S.sourcesCat === c ? 'on' : ''}" type="button" data-src-cat="${esc(c)}"><span>${esc(c)}</span></button>`)].join('')
      : '';
    $('sourcesCats').querySelectorAll('[data-src-cat]').forEach((el) =>
      el.addEventListener('click', () => { S.sourcesCat = el.dataset.srcCat; renderSources(); }));
    const list = S.sources.filter((e) => {
      if (S.sourcesCat && e.category !== S.sourcesCat) return false;
      if (!q) return true;
      const itemNames = (e.menu || e.products || e.items || []).map((i) => i && i.name);
      return [e.name, e.description, e.category, e.address, ...itemNames]
        .some((v) => v && String(v).includes(q));
    });
    if (!S.sources.length) {
      $('sourcesList').innerHTML = T.emptyState(nouns.icon, nouns.empty,
        type === 'restaurant'
          ? 'عندما تسجّل الإدارة مطاعم حقيقية بقوائمها ستظهر هنا لتطلب منها.'
          : 'عندما تسجّل الإدارة متاجر حقيقية بمنتجاتها ستظهر هنا لتطلب منها.');
      return;
    }
    if (!list.length) {
      $('sourcesList').innerHTML = T.emptyState('search', 'لا نتائج مطابقة', 'جرّب اسماً آخر أو غيّر التصنيف.');
      return;
    }
    $('sourcesList').innerHTML = list.map((e) => `
      <button class="src-card ${T.isOpenNow(e) ? '' : 'closed'}" type="button" data-source="${esc(e.id)}">
        ${T.thumbHtml(e.imageUrl, nouns.icon)}
        <span class="src-main">
          <span class="src-name">${esc(e.name || nouns.one)} ${openBadge(e)}</span>
          ${e.description ? `<span class="src-sub">${esc(e.description)}</span>` : ''}
          ${e.category ? `<span class="src-sub">${esc(e.category)}</span>` : ''}
          ${sourceMetaHtml(e)}
        </span>
        <span class="chev">${icon('back')}</span>
      </button>`).join('');
    $('sourcesList').querySelectorAll('[data-source]').forEach((el) =>
      el.addEventListener('click', () => openSource(el.dataset.source)));
  }
  function renderSourcesCartBtn() {
    const n = cartCount();
    $('btnSourcesCart').classList.toggle('hidden', !n);
  }

  async function refreshCartSource() {
    if (!S.cart) return;
    const cartSource = S.cart.source;
    if (!cartSource || (S.source && S.source.id === cartSource.id)) return refreshOpenSource();
    try {
      const type = S.cart.type;
      const data = await api(
        (type === 'restaurant' ? '/api/restaurants/' : '/api/stores/') + encodeURIComponent(S.cart.sourceId),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || [];
      S.cart.source = { ...entity, items, type };
      S.cart.sourceName = entity.name || S.cart.sourceName;
      let becameUnavailable = false;
      for (const line of S.cart.items.values()) {
        const fresh = items.find((i) => i.id === line.item.id);
        line.unavailable = !fresh || !itemAvailable(fresh);
        if (fresh) line.item.price = fresh.price;
        if (line.unavailable) becameUnavailable = true;
      }
      if (becameUnavailable && currentStage === 'stageCheckout') {
        toast('صنف في سلتك أصبح غير متوفر — احذفه للمتابعة', 5200);
      }
      if (currentStage === 'stageCheckout') renderCheckout();
    } catch { /* التحديث الحي اختياري */ }
  }
  async function refreshOpenSource() {
    if (!S.source) return;
    try {
      const type = S.source.type;
      const data = await api(
        (type === 'restaurant' ? '/api/restaurants/' : '/api/stores/') + encodeURIComponent(S.source.id),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || [];
      S.source = { ...entity, items, type };
      if (S.cart && S.cart.sourceId === S.source.id) {
        S.cart.source = S.source;
        let becameUnavailable = false;
        for (const line of S.cart.items.values()) {
          const fresh = items.find((i) => i.id === line.item.id);
          line.unavailable = !fresh || !itemAvailable(fresh);
          if (fresh) line.item.price = fresh.price;
          if (line.unavailable) becameUnavailable = true;
        }
        if (becameUnavailable && currentStage === 'stageCheckout') {
          toast('صنف في سلتك أصبح غير متوفر — احذفه للمتابعة', 5200);
        }
      }
      if (currentStage === 'stageSource') renderSource();
      if (currentStage === 'stageCheckout') renderCheckout();
    } catch { /* التحديث الحي اختياري */ }
  }

  /* ---------- صفحة المصدر (قائمة / منتجات) ---------- */
  async function openSource(id, opts = {}) {
    const type = opts.type || S.sourcesType;
    S.sourcesType = type;
    const nouns = sourceNouns[type];
    showStage('stageSource');
    $('sourceName').textContent = 'جارٍ التحميل…';
    $('sourceSub').textContent = '';
    $('sourceHero').innerHTML = '';
    $('sourceInfo').innerHTML = '';
    $('sourceCats').innerHTML = '';
    $('sourceItems').innerHTML = T.skeleton(5);
    $('sourceSearch').value = '';
    S.sourceCat = opts.category || '';
    S.highlightItemId = opts.highlightItemId || null;
    renderCartBar();
    try {
      const data = await api(
        (type === 'restaurant' ? '/api/restaurants/' : '/api/stores/') + encodeURIComponent(id),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || data.menu || data.products || [];
      S.source = { ...entity, items, type };
      renderSource();
      if (opts.addItemId) {
        const item = items.find((i) => i.id === opts.addItemId);
        if (item && itemAvailable(item) && T.isOpenNow(entity)) {
          setCartQty(item, cartQty(item.id) + 1);
          toast(`أُضيف «${item.name}» إلى سلتك من ${entity.name || ''}`);
        } else if (item && !T.isOpenNow(entity)) {
          toast('هذا المكان مغلق الآن — لا يمكن الإضافة حتى يفتح', 5000);
        }
      }
      if (S.highlightItemId) highlightSourceItem(S.highlightItemId);
    } catch (e) {
      $('sourceName').textContent = nouns.one;
      $('sourceItems').innerHTML = `${T.emptyState('alert', 'تعذّر تحميل الصفحة', e.message)}
        <button class="btn btn-ghost" type="button" data-retry-source>${icon('refresh')} حاول مجدداً</button>`;
      const b = $('sourceItems').querySelector('[data-retry-source]');
      if (b) b.addEventListener('click', () => openSource(id, opts));
    }
  }
  /* إبراز صنف وصل إليه الزبون من البحث الشامل وتمريره إلى مجال الرؤية */
  function highlightSourceItem(itemId) {
    const el = $('sourceItems').querySelector(`[data-item-id="${CSS.escape(String(itemId))}"]`);
    if (!el) return;
    el.classList.remove('flash');
    void el.offsetWidth; // إعادة تشغيل الحركة
    el.classList.add('flash');
    setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }), 120);
  }
  function renderSource() {
    const e = S.source;
    if (!e) return;
    const nouns = sourceNouns[e.type];
    $('sourceName').textContent = e.name || nouns.one;
    $('sourceSub').innerHTML = '';
    $('sourceSub').textContent = [e.category, e.address].filter(Boolean).join(' • ');
    $('sourceHero').innerHTML = e.imageUrl
      ? `<div class="src-hero"><img src="${esc(e.imageUrl)}" alt="" onerror="this.parentNode.remove()"></div>` : '';
    const open = T.isOpenNow(e);
    $('sourceInfo').innerHTML = `
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:6px">
        ${openBadge(e)}
        ${e.category ? `<span class="badge badge-grey">${esc(e.category)}</span>` : ''}
        ${e.priceIncludesDelivery ? '<span class="incl-badge">التوصيل مشمول في الأسعار</span>' : ''}
        ${e.instagram ? `<a class="ig-btn" href="${esc(e.instagramUrl || ('https://www.instagram.com/' + e.instagram + '/'))}" target="_blank" rel="noopener">${icon('instagram')}@${esc(e.instagram)}</a>` : ''}
      </div>
      ${e.description ? `<p class="muted" style="line-height:1.7">${esc(e.description)}</p>` : ''}
      ${sourceMetaHtml(e)}
      ${open ? '' : `<div class="banner banner-warn" style="margin-top:12px">${icon('clock')}<div>
        <b>${esc(e.name || nouns.one)} مغلق الآن</b>
        يمكنك تصفح ${nouns.items}، لكن تأكيد الطلب يفتح عند بدء الدوام${T.hoursLabel(e) ? ` (${esc(T.hoursLabel(e))})` : ''}.</div></div>`}`;
    if (currentStage === 'stageSource') renderSourceItems();
    renderCartBar();
  }
  function itemAvailable(it) {
    return it.available !== false && !(typeof it.stock === 'number' && it.stock <= 0);
  }
  function renderSourceItems() {
    const e = S.source;
    if (!e) return;
    const nouns = sourceNouns[e.type];
    const q = $('sourceSearch').value.trim();
    const cats = [...new Set(e.items.map((i) => i.category).filter(Boolean))];
    $('sourceCats').innerHTML = cats.length > 1
      ? [`<button class="chip ${!S.sourceCat ? 'on' : ''}" type="button" data-item-cat=""><span>الكل</span></button>`,
        ...cats.map((c) => `<button class="chip ${S.sourceCat === c ? 'on' : ''}" type="button" data-item-cat="${esc(c)}"><span>${esc(c)}</span></button>`)].join('')
      : '';
    $('sourceCats').querySelectorAll('[data-item-cat]').forEach((el) =>
      el.addEventListener('click', () => { S.sourceCat = el.dataset.itemCat; renderSourceItems(); }));
    const items = e.items.filter((i) => {
      if (S.sourceCat && i.category !== S.sourceCat) return false;
      if (!q) return true;
      return [i.name, i.description, i.category].some((v) => v && String(v).includes(q));
    });
    if (!e.items.length) {
      $('sourceItems').innerHTML = T.emptyState(nouns.icon,
        e.type === 'restaurant' ? 'لا أصناف في القائمة بعد' : 'لا منتجات مسجلة بعد',
        'عندما تضيف الإدارة الأصناف الحقيقية بأسعارها ستظهر هنا.');
      return;
    }
    if (!items.length) {
      $('sourceItems').innerHTML = T.emptyState('search', 'لا نتائج مطابقة', 'جرّب اسماً آخر أو غيّر القسم.');
      return;
    }
    const groups = new Map();
    items.forEach((i) => {
      const g = i.category || nouns.items;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(i);
    });
    $('sourceItems').innerHTML = [...groups.entries()].map(([g, list]) => `
      <p class="menu-cat">${esc(g)}</p>
      ${list.map((i) => menuItemHtml(i)).join('')}`).join('');
  }
  function menuItemHtml(i) {
    const avail = itemAvailable(i);
    const qty = cartQty(i.id);
    const stockNote = typeof i.stock === 'number' && i.stock > 0 && i.stock <= 5
      ? ` • تبقّى ${fmtNum(i.stock)}` : '';
    return `<div class="menu-item ${avail ? '' : 'unavailable'}" data-item-id="${esc(i.id)}">
      ${T.thumbHtml(i.imageUrl, S.source.type === 'market' ? 'box' : 'food', 'thumb-sm')}
      <div class="mi-main">
        <div class="mi-name">${esc(i.name || 'صنف')}</div>
        ${i.description ? `<div class="mi-desc">${esc(i.description)}</div>` : ''}
        <div class="mi-price">${fmt(i.price)}${i.unit ? ` <span class="muted small">/ ${esc(i.unit)}</span>` : ''}${stockNote}${S.source.priceIncludesDelivery ? ' <span class="muted small">شامل التوصيل</span>' : ''}</div>
        ${avail ? '' : `<div class="mi-desc" style="color:var(--danger);font-weight:700">${typeof i.stock === 'number' && i.stock <= 0 ? 'نفدت الكمية' : 'غير متوفر حالياً'}</div>`}
      </div>
      ${!avail ? '' : qty > 0 ? `
        <span class="qty-stepper">
          <button type="button" data-dec="${esc(i.id)}" aria-label="إنقاص">${icon('minus')}</button>
          <span class="qty-val">${fmtNum(qty)}</span>
          <button type="button" data-inc="${esc(i.id)}" aria-label="زيادة">${icon('plus')}</button>
        </span>` : `
        <button class="qty-add" type="button" data-inc="${esc(i.id)}">${icon('plus')}أضف</button>`}
    </div>`;
  }

  /* ---------- السلة ---------- */
  function cartCount() {
    if (!S.cart) return 0;
    return [...S.cart.items.values()].reduce((s, l) => s + l.qty, 0);
  }
  function cartSubtotal() {
    if (!S.cart) return 0;
    return [...S.cart.items.values()].reduce((s, l) => s + l.item.price * l.qty, 0);
  }
  function cartQty(itemId) {
    if (!S.cart || !S.source || S.cart.sourceId !== S.source.id) return 0;
    const line = S.cart.items.get(itemId);
    return line ? line.qty : 0;
  }
  function setCartQty(item, qty, sourceOverride) {
    const src = sourceOverride || S.source;
    if (!src) return;
    if (S.cart && S.cart.sourceId !== src.id && cartCount() > 0) {
      if (!confirm(`سلتك الحالية من «${S.cart.sourceName}». بدء سلة جديدة من «${src.name}» سيفرّغها. متابعة؟`)) return;
      S.cart = null;
    }
    if (!S.cart) {
      S.cart = {
        type: src.type, sourceId: src.id, sourceName: src.name,
        source: src, items: new Map(),
      };
    }
    let q = Math.max(0, qty);
    if (typeof item.stock === 'number' && q > item.stock) {
      q = item.stock;
      toast(`المتوفر من «${item.name}» هو ${fmtNum(item.stock)} فقط`);
    }
    if (q === 0) S.cart.items.delete(item.id);
    else {
      const prev = S.cart.items.get(item.id);
      S.cart.items.set(item.id, {
        item: { id: item.id, name: item.name, price: item.price, unit: item.unit },
        qty: q, note: prev ? prev.note : '',
        unavailable: Boolean(prev && prev.unavailable) || !itemAvailable(item),
      });
    }
    if (!cartCount()) S.cart = null;
    if (currentStage === 'stageSource') renderSourceItems();
    renderCartBar();
    renderSourcesCartBtn();
    if (currentStage === 'stageCheckout') renderCheckout();
  }
  function renderCartBar() {
    const bar = $('btnCartBar');
    const n = cartCount();
    const show = n > 0 && S.cart && S.source && S.cart.sourceId === S.source.id;
    bar.classList.toggle('hidden', !show);
    if (!show) return;
    $('cartBarCount').textContent = `السلة: ${fmtNum(n)} ${n === 1 ? 'صنف' : 'أصناف'} من ${S.cart.sourceName || ''}`;
    const min = S.source.minOrder;
    $('cartBarHint').textContent = min && cartSubtotal() < min
      ? `الحد الأدنى للطلب ${fmt(min)} — أضف ${fmt(min - cartSubtotal())} بعد`
      : 'راجع طلبك وأكّده';
    $('cartBarTotal').textContent = fmt(cartSubtotal());
  }

  /* ---------- تأكيد طلب التوصيل ---------- */
  function deliveryFeeEstimate() {
    const src = S.cart && S.cart.source;
    if (!src) return { fee: null, estimated: true };
    if (src.priceIncludesDelivery) return { fee: 0, estimated: false, included: true };
    if (src.deliveryFee != null) return { fee: Number(src.deliveryFee) || 0, estimated: false };
    const d = S.config && S.config.pricing && S.config.pricing.delivery;
    if (!d) return { fee: null, estimated: true };
    const target = S.deliveryPlace || S.from;
    let dist = null;
    if (typeof src.lat === 'number' && target && typeof target.lat === 'number') {
      dist = T.haversineKm(src, target);
    }
    const roadKm = dist != null ? dist * 1.35 : 0;
    const fee = Math.round(Math.max(Number(d.minFee) || 0,
      (Number(d.baseFee) || 0) + (Number(d.perKm) || 0) * roadKm));
    return { fee, estimated: true, dist };
  }
  function openCheckout() {
    if (!S.cart || !cartCount()) { toast('سلتك فارغة — أضف أصنافاً أولاً'); return; }
    if (!S.deliveryPlace && S.from) {
      S.deliveryPlace = { name: S.from.name, lat: S.from.lat, lng: S.from.lng };
      if (!$('deliveryAddress').value.trim()) $('deliveryAddress').value = S.from.name;
    }
    showStage('stageCheckout');
    renderCheckout();
    refreshCartSource(); // تحقق حي من توفر وأسعار مصدر السلة نفسه قبل التأكيد
  }
  function renderCheckout() {
    const cart = S.cart;
    if (!cart || !cartCount()) {
      $('checkoutSub').textContent = '';
      $('cartLines').innerHTML = T.emptyState('basket', 'سلتك فارغة', 'ارجع إلى القائمة وأضف ما تريد طلبه.');
      $('orderTotals').innerHTML = '';
      $('orderConfirmTotal').textContent = '—';
      $('btnPlaceOrder').disabled = true;
      return;
    }
    const src = cart.source;
    $('checkoutSub').textContent = `من ${cart.sourceName || ''} • ${T.orderTypeLabel(cart.type)}`;
    $('cartLines').innerHTML = [...cart.items.values()].map((l) => `
      <div class="cart-line ${l.unavailable ? 'unavailable-line' : ''}">
        <div class="mi-main">
          <div class="mi-name">${esc(l.item.name)}</div>
          <div class="mi-desc">${fmt(l.item.price)}${l.item.unit ? ' / ' + esc(l.item.unit) : ''}</div>
          ${l.unavailable ? `<div class="unavail-note">هذا الصنف أصبح غير متوفر — احذفه للمتابعة
            <button class="mini-act danger" type="button" data-cremove="${esc(l.item.id)}">${icon('trash')}حذف من السلة</button></div>` : ''}
          <input class="input cart-note" type="text" maxlength="200" data-note="${esc(l.item.id)}"
            placeholder="ملاحظة على هذا الصنف (اختيارية)" value="${esc(l.note || '')}">
        </div>
        <div style="text-align:end">
          <span class="qty-stepper">
            <button type="button" data-cdec="${esc(l.item.id)}" aria-label="إنقاص">${icon('minus')}</button>
            <span class="qty-val">${fmtNum(l.qty)}</span>
            <button type="button" data-cinc="${esc(l.item.id)}" aria-label="زيادة" ${l.unavailable ? 'disabled' : ''}>${icon('plus')}</button>
          </span>
          <div class="mi-price">${fmt(l.item.price * l.qty)}</div>
        </div>
      </div>`).join('');
    $('cartLines').querySelectorAll('[data-note]').forEach((el) =>
      el.addEventListener('input', () => {
        const line = S.cart && S.cart.items.get(el.dataset.note);
        if (line) line.note = el.value;
      }));
    $('cartLines').querySelectorAll('[data-cremove]').forEach((el) =>
      el.addEventListener('click', () => {
        if (S.cart) S.cart.items.delete(el.dataset.cremove);
        if (!cartCount()) S.cart = null;
        renderCheckout(); renderCartBar(); renderSourcesCartBtn();
      }));
    $('cartLines').querySelectorAll('[data-cinc],[data-cdec]').forEach((el) =>
      el.addEventListener('click', () => {
        const id = el.dataset.cinc || el.dataset.cdec;
        const line = S.cart.items.get(id);
        if (!line) return;
        const full = (src.items || []).find((i) => i.id === id) || line.item;
        setCartQty(full, line.qty + (el.dataset.cinc ? 1 : -1), S.cart.source);
      }));
    $('deliveryCoordsNote').textContent = S.deliveryPlace && typeof S.deliveryPlace.lat === 'number'
      ? 'نقطة التوصيل محددة على الخريطة وستصل السائق مع العنوان.'
      : 'لم تحدد نقطة على الخريطة بعد — حدّد موقعك أو اختر نقطة ليسهل على السائق الوصول.';
    if (S.orderPayment === 'superqi' && !S.superQiEnabled) S.orderPayment = 'cash';
    $('orderPayCash').classList.toggle('on', S.orderPayment === 'cash');
    $('orderPayWallet').classList.toggle('on', S.orderPayment === 'wallet');
    $('orderPaySuperQi').classList.toggle('hidden', !S.superQiEnabled);
    $('orderPaySuperQi').classList.toggle('on', S.orderPayment === 'superqi');
    const balance = S.user
      ? (typeof S.user.walletAvailable === 'number' ? S.user.walletAvailable : (S.user.wallet || 0)) : 0;
    $('orderWalletNote').textContent = 'المتاح: ' + fmt(balance)
      + (S.user && S.user.walletReserved
        ? ` (محجوز ${fmt(S.user.walletReserved)} لطلبات/مشاوير جارية)` : '');
    const subtotal = cartSubtotal();
    const { fee, estimated, included } = deliveryFeeEstimate();
    const hasUnavailable = [...cart.items.values()].some((l) => l.unavailable);
    const total = fee != null ? subtotal + fee : null;
    const min = src.minOrder || 0;
    const belowMin = min && subtotal < min;
    const open = T.isOpenNow(src);
    $('orderTotals').innerHTML = [
      ['مجموع الأصناف', fmt(subtotal)],
      [included ? 'رسم التوصيل (مشمول في أسعار المتجر)' : 'رسم التوصيل' + (estimated && fee != null ? ' (تقديري)' : ''),
        included ? 'مشمول — 0 د.ع إضافية' : fee != null ? fmt(fee) : 'جارٍ حسابه…'],
      belowMin ? [`الحد الأدنى للطلب`, `<span class="disc">${fmt(min)} — ينقصك ${fmt(min - subtotal)}</span>`] : null,
      !open ? ['حالة المصدر', '<span class="disc">مغلق الآن</span>'] : null,
    ].filter(Boolean).map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('')
      + `<div class="fare-line total"><span>المجموع</span><b>${total != null ? fmt(total) : fmt(subtotal) + ' + التوصيل'}</b></div>`
      + (estimated && fee != null ? '<p class="small muted" style="margin-top:7px">رسم التوصيل تقديري هنا — المجموع النهائي يؤكده الخادم عند إنشاء الطلب ويظهر في التتبع.</p>' : '')
      + (fee == null ? '<p class="small muted" style="margin-top:7px">تعذّر حساب رسوم التوصيل الآن — لا تأكيد قبل معرفة الإجمالي.</p>' : '');
    $('orderConfirmTotal').textContent = total != null ? fmt(total) : '—';
    const insufficient = S.orderPayment === 'wallet' && total != null && balance < total;
    $('btnPlaceOrder').disabled = Boolean(belowMin) || !open || insufficient || hasUnavailable || fee == null;
    if (fee == null && !S.configLoaded) loadConfig();
    $('btnPlaceOrder').textContent = hasUnavailable ? 'احذف الصنف غير المتوفر أولاً'
      : !open ? 'المصدر مغلق الآن'
      : belowMin ? 'أكمل الحد الأدنى أولاً'
      : fee == null ? 'جارٍ حساب رسوم التوصيل…'
        : insufficient ? 'رصيد المحفظة المتاح لا يكفي' : 'تأكيد الطلب';
  }
  async function placeOrder() {
    if (!S.cart || !cartCount()) return;
    if (deliveryFeeEstimate().fee == null) {
      toast('لا يمكن تأكيد الطلب قبل حساب رسوم التوصيل — انتظر لحظة وحاول مجدداً', 5500);
      loadConfig(true);
      return;
    }
    const address = $('deliveryAddress').value.trim()
      || (S.deliveryPlace && S.deliveryPlace.name) || '';
    if (!address) { toast('اكتب عنوان التوصيل أو حدّد موقعك'); $('deliveryAddress').focus(); return; }
    const btn = $('btnPlaceOrder');
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> جارٍ إرسال الطلب…';
    try {
      const body = {
        type: S.cart.type,
        sourceId: S.cart.sourceId,
        items: [...S.cart.items.values()].map((l) => ({
          itemId: l.item.id, qty: l.qty, note: (l.note || '').trim() || undefined,
        })),
        deliveryAddress: address,
        payment: S.orderPayment,
        note: $('orderNote').value.trim() || undefined,
      };
      if (S.deliveryPlace && typeof S.deliveryPlace.lat === 'number') {
        body.deliveryLat = S.deliveryPlace.lat;
        body.deliveryLng = S.deliveryPlace.lng;
      }
      const data = await api('/api/orders', { method: 'POST', body, token: S.token });
      const order = data.order || data;
      S.cart = null;
      renderCartBar(); renderSourcesCartBtn();
      toast(data.payment ? 'حوّلناك لإتمام الدفع بسوبر كي…' : 'وصل طلبك — تابع حالته هنا لحظة بلحظة');
      onOrderUpdate(order, true);
      if (data.payment && data.payment.formUrl) {
        setTimeout(() => { window.location.href = data.payment.formUrl; }, 350);
        return;
      }
      if (S.orderPayment === 'wallet') refreshMe();
    } catch (e) {
      toast(e.message, 5200);
      btn.disabled = false;
      btn.innerHTML = old;
      await refreshCartSource(); // يعلّم الصنف الذي أصبح غير متوفر في سلة مصدرها نفسه
      renderCheckout();
    }
  }

  /* ---------- تتبع طلب التوصيل ---------- */
  const ORDER_STEPS = [
    ['received', 'تم استلام الطلب', 'check'],
    ['pending_merchant', 'بانتظار موافقة المطعم/المتجر', 'clock'],
    ['preparing', 'جاري تحضير الطلب', 'food'],
    ['ready', 'في انتظار الدلفري', 'bag'],
    ['assigned', 'الدلفري في طريقه إلى المطعم/المتجر', 'bike'],
    ['picked_up', 'استلم الدلفري الطلب', 'box'],
    ['on_the_way', 'الطلب في طريقه إليك', 'nav'],
    ['delivered', 'تم التوصيل', 'flag'],
  ];
  function orderStepIndex(status) {
    return {
      awaiting_payment: 0, new: 1, pending_merchant: 1, accepted: 2, preparing: 2,
      ready: 3, assigned: 4, at_source: 4, picked_up: 5, on_the_way: 6,
      at_customer: 6, delivered: 7, cancelled: -1,
    }[status] ?? 0;
  }
  function orderStageAt(o, step) {
    const tl = Array.isArray(o.timeline) ? o.timeline : [];
    const find = (...stats) => {
      const hit = [...tl].reverse().find((t) => stats.includes(t.status));
      return hit ? hit.at : null;
    };
    return {
      received: o.createdAt,
      pending_merchant: find('pending_merchant', 'awaiting_payment') || o.createdAt,
      preparing: o.preparingAt || o.merchantDecisionAt || find('accepted', 'preparing'),
      ready: o.readyAt || find('ready'),
      assigned: o.assignedAt || find('assigned', 'at_source'),
      picked_up: o.pickedUpAt || find('picked_up'),
      on_the_way: o.onTheWayAt || o.driverAtCustomerAt || find('on_the_way', 'at_customer'),
      delivered: o.deliveredAt || find('delivered'),
    }[step] || null;
  }
  function orderSourceWord(o) { return o.type === 'market' ? 'السوبر ماركت' : 'المطعم'; }
  function orderTitle(o) {
    const src = orderSourceWord(o);
    return {
      awaiting_payment: 'بانتظار إتمام الدفع بسوبر كي',
      pending_merchant: `بانتظار موافقة ${src}`,
      accepted: 'جاري تحضير الطلب', preparing: 'جاري تحضير الطلب',
      new: 'تم استلام طلبك', ready: 'في انتظار الدلفري',
      assigned: `الدلفري في طريقه إلى ${src}`,
      at_source: `وصل الدلفري إلى ${src}`,
      picked_up: 'استلم الدلفري طلبك',
      on_the_way: 'الطلب في طريقه إليك',
      at_customer: 'وصل الدلفري إليك',
      delivered: 'تم توصيل طلبك', cancelled: 'أُلغي الطلب',
    }[o.status] || 'طلبك';
  }
  function normalizeOrderMsg(payload) {
    if (!payload) return null;
    const m = payload.message || payload;
    if (!m || !m.text) return null;
    return {
      orderId: payload.orderId || m.orderId,
      text: m.text,
      fromRole: m.fromRole || m.senderRole || (m.from === 'passenger' ? 'passenger' : 'driver'),
      at: m.at || m.createdAt || Date.now(),
    };
  }
  function renderOrderChatBadge() {
    const b = $('orderChatBadge');
    b.classList.toggle('hidden', !S.orderChatUnread);
    b.textContent = fmtNum(S.orderChatUnread);
  }
  function onOrderUpdate(order, forceShow = false) {
    if (!order || !order.id) return;
    const prev = S.order && S.order.id === order.id ? S.order.status : null;
    const isActive = T.ORDER_ACTIVE.includes(order.status);
    if (isActive) S.activeOrder = order;
    else if (S.activeOrder && S.activeOrder.id === order.id) S.activeOrder = null;
    const viewingOther = S.order && S.order.id !== order.id;
    if (viewingOther && !forceShow) {
      // تحديث الطلب النشط لا يخطف شاشة طلب قديم يتصفحه الزبون، والبانر يبقى
      renderActiveOrderBanner();
      if (prev === null && isActive && currentStage === 'stageHome') renderActiveOrderBanner();
      return;
    }
    S.order = order;
    const loc = order.driverLastLocation
      || (order.driver && typeof order.driver.lat === 'number' ? order.driver : null);
    if (loc && typeof loc.lat === 'number') S.orderDriverLoc = { lat: loc.lat, lng: loc.lng };
    renderActiveOrderBanner();
    const showing = currentStage === 'stageOrder';
    const inFoodFlow = ['stageSources', 'stageSource', 'stageCheckout'].includes(currentStage);
    if (forceShow) S.orderDismissedId = null;
    if (forceShow || showing || (inFoodFlow && prev !== order.status && T.ORDER_ACTIVE.includes(order.status))
      || (prev === null && T.ORDER_ACTIVE.includes(order.status) && S.orderDismissedId !== order.id)) {
      renderOrderStage(forceShow || prev === null || prev !== order.status);
      showStage('stageOrder');
    }
    if (prev && prev !== order.status) {
      toast(order.status === 'cancelled'
        ? (order.cancelReason || 'أُلغي الطلب') : orderTitle(order),
      order.status === 'cancelled' ? 6000 : 3600);
      T.beep(order.status === 'delivered' ? 2 : 1);
      if (order.status === 'delivered') refreshMe();
    }
    if (S.chatCtx === 'order' && $('chatPanel').classList.contains('on')
      && Array.isArray(order.messages)) {
      $('chatMessages').innerHTML = '';
      order.messages.map((m) => normalizeOrderMsg({ ...m, orderId: order.id }))
        .filter(Boolean).forEach(appendChat);
    }
  }
  let orderRouteSeq = 0;
  let orderRouteThrottle = 0;
  let orderExpectedCache = { key: '', coords: null };
  function orderMapPoints(o) {
    const source = typeof o.sourceLat === 'number' ? { lat: o.sourceLat, lng: o.sourceLng } : null;
    const home = typeof o.deliveryLat === 'number' ? { lat: o.deliveryLat, lng: o.deliveryLng } : null;
    const driver = S.orderDriverLoc && T.ORDER_ACTIVE.includes(o.status) && o.driverId
      ? { lat: S.orderDriverLoc.lat, lng: S.orderDriverLoc.lng } : null;
    return { source, home, driver };
  }
  async function drawOrderRoute() {
    const o = S.order;
    if (!o || currentStage !== 'stageOrder') return;
    const { source, home, driver } = orderMapPoints(o);
    const seq = ++orderRouteSeq;
    // مسار متوقع خفيف من المصدر إلى البيت دائماً
    if (source && home) {
      const key = `${o.id}:${source.lat},${source.lng}->${home.lat},${home.lng}`;
      if (orderExpectedCache.key !== key) {
        const expected = await T.routeThrough([source, home]);
        if (seq !== orderRouteSeq || !S.order || S.order.id !== o.id) return;
        orderExpectedCache = { key, coords: expected ? expected.coords : null };
      }
      if (S.markers.orderExpected) S.map.removeLayer(S.markers.orderExpected);
      if (orderExpectedCache.coords) {
        S.markers.orderExpected = L.polyline(orderExpectedCache.coords, {
          color: '#7fb8a8', weight: 4, opacity: .65, dashArray: '2 8', lineJoin: 'round',
        }).addTo(S.map);
      }
    }
    // مسار حي يمر بموقع الدلفري الحالي: دلفري ← مصدر ← بيت، ثم دلفري ← بيت
    const livePts = driver
      ? (['picked_up', 'on_the_way', 'at_customer'].includes(o.status)
        ? [driver, home] : [driver, source, home]).filter(Boolean)
      : [source, home].filter(Boolean);
    if (livePts.length < 2) return;
    const live = await T.routeThrough(livePts);
    if (seq !== orderRouteSeq || !S.order || S.order.id !== o.id || !live) return;
    if (S.markers.orderRoute) S.map.removeLayer(S.markers.orderRoute);
    if (S.markers.orderRouteCase) S.map.removeLayer(S.markers.orderRouteCase);
    S.markers.orderRouteCase = L.polyline(live.coords, {
      color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round',
    }).addTo(S.map);
    S.markers.orderRoute = L.polyline(live.coords, {
      color: '#00795f', weight: 5, opacity: .95, lineJoin: 'round',
      dashArray: live.estimated ? '2 9' : null,
    }).addTo(S.map);
  }
  function drawOrderRouteThrottled() {
    const now = Date.now();
    if (now - orderRouteThrottle < 10000) return;
    orderRouteThrottle = now;
    drawOrderRoute();
  }
  function followOrderDriver() {
    // كاميرا هادئة: لا تتحرك إلا إذا خرج الدلفري من إطار الخريطة الحالي
    if (!S.orderDriverLoc || currentStage !== 'stageOrder' || !S.map) return;
    const pt = L.latLng(S.orderDriverLoc.lat, S.orderDriverLoc.lng);
    if (!S.map.getBounds().pad(-0.18).contains(pt)) {
      S.map.panTo(pt, { animate: true, duration: .8 });
    }
  }
  function renderOrderStage(fitMap = false) {
    const o = S.order;
    if (!o) return;
    const srcWord = orderSourceWord(o);
    $('orderStatusTitle').textContent = orderTitle(o);
    $('orderLiveChip').classList.toggle('hidden', !T.ORDER_ACTIVE.includes(o.status));
    const idx = orderStepIndex(o.status);
    $('orderSteps').innerHTML = (o.status === 'cancelled'
      ? `<div class="order-cancelled">${icon('alert')}<div><b>أُلغي هذا الطلب</b>
          <span>${esc(o.cancelReason || 'أُلغي الطلب')}${o.cancelledAt ? ` • ${fmtTime(o.cancelledAt)}` : ''}</span></div></div>`
      : '') + ORDER_STEPS.map(([s, label, ic], i) => {
        const at = orderStageAt(o, s);
        const state = o.status === 'delivered' || i < idx ? 'done' : i === idx ? 'now' : '';
        const text = s === 'pending_merchant' ? `بانتظار موافقة ${srcWord}`
          : s === 'assigned' ? `الدلفري في طريقه إلى ${srcWord}` : label;
        return `<div class="otl-step ${state}">
          <span class="otl-dot">${icon(state === 'done' ? 'check' : ic)}</span>
          <span class="otl-text"><b>${text}</b>
          ${at && state ? `<span class="otl-time num">${fmtTime(at)}</span>` : ''}</span>
        </div>`;
      }).join('');
    const d = o.driver || {};
    const hasDriver = Boolean(o.driverId || d.name || o.driverName);
    $('orderDriverSlot').innerHTML = hasDriver ? `
      <div class="driver-card">
        ${T.driverAvatarHtml({ name: d.name || o.driverName, photoUrl: d.photoUrl })}
        <div class="driver-info">
          <div class="driver-name"><span>${esc(d.name || o.driverName || 'الدلفري')}</span>${T.ratingText(d.rating)}</div>
          <div class="driver-car">${esc([d.vehicleType ? T.vehicleLabel(d) : 'دراجة نارية', d.car, d.color].filter(Boolean).join(' • '))}</div>
          ${T.plateHtml(d.plate, d.vehicleType)}
        </div>
        <div class="confirm-price"><div class="lbl">المجموع</div><div class="val">${fmt(o.total)}</div></div>
      </div>` : `
      <div class="banner banner-info">${icon('bike')}<div>
        <b>${o.status === 'ready' ? 'في انتظار الدلفري' : 'الدلفري لم يُسند بعد'}</b>
        ${o.status === 'cancelled' ? 'هذا الطلب ملغي.' : o.status === 'delivered' ? 'اكتمل هذا الطلب.'
          : 'سيظهر اسم الدلفري ودراجته وموقعه الحي هنا فور قبوله الطلب.'}
      </div></div>`;
    const items = o.items || [];
    $('orderSummary').innerHTML = `
      <div class="oi"><span><b>${esc(o.sourceName || T.orderTypeLabel(o.type))}</b>
        ${o.sourceAddress ? `<span class="note">${esc(o.sourceAddress)}</span>` : ''}</span>
        <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span></div>
      ${items.map((i) => `<div class="oi"><span>${fmtNum(i.qty || 1)} × ${esc(i.name)}
        ${i.note ? `<span class="note">${esc(i.note)}</span>` : ''}</span>
        <b>${fmt((i.price || 0) * (i.qty || 1))}</b></div>`).join('')}
      <div class="oi"><span>مجموع الأصناف</span><b>${fmt(o.subtotal)}</b></div>
      <div class="oi"><span>رسم التوصيل</span><b>${o.priceIncludesDelivery ? 'مشمول في الأسعار' : fmt(o.deliveryFee)}</b></div>
      <div class="oi"><span><b>المجموع</b> • ${o.payment === 'superqi' ? 'سوبر كي' : o.payment === 'wallet' ? 'المحفظة' : 'نقداً عند الاستلام'}</span><b>${fmt(o.total)}</b></div>
      <div class="oi"><span>التوصيل إلى: ${esc(o.deliveryAddress || '—')}
        ${o.note ? `<span class="note">ملاحظة: ${esc(o.note)}</span>` : ''}</span></div>`;
    const call = $('btnCallOrderDriver');
    if (d.phone && T.ORDER_ACTIVE.includes(o.status)) {
      call.href = 'tel:' + d.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto';
    } else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
    $('btnOrderChat').style.opacity = hasDriver ? '1' : '.45';
    $('btnPayOrderNow').classList.toggle('hidden',
      !(o.status === 'awaiting_payment' && o.paymentId));
    $('btnCancelOrder').classList.toggle('hidden', !['pending_merchant', 'accepted', 'new', 'awaiting_payment'].includes(o.status));
    /* علامات الخريطة: المصدر، بيت الزبون، الدلفري الحي */
    const { source, home, driver } = orderMapPoints(o);
    if (source) setMarker('source', [source.lat, source.lng], T.sourceMapIcon(o.type), o.sourceName || srcWord);
    else clearMarker('source');
    if (home) setMarker('delivery', [home.lat, home.lng], T.homeMapIcon(), 'بيتك');
    else clearMarker('delivery');
    if (driver) setVehicleMarker('orderDriver', driver, d.vehicleType, 'الدلفري',
      S.order.driverLastLocation && typeof S.order.driverLastLocation.heading === 'number'
        ? S.order.driverLastLocation.heading : undefined);
    else clearMarker('orderDriver');
    $('orderMapLegend').innerHTML = [
      source ? `<span>${icon(o.type === 'market' ? 'store' : 'food')}${esc(o.sourceName || srcWord)}</span>` : '',
      driver ? `<span>${icon('bike')}الدلفري مباشرة</span>` : '',
      home ? `<span>${icon('home')}بيتك</span>` : '',
    ].filter(Boolean).join('');
    if (fitMap && S.map) {
      const pts = [source, home, driver].filter(Boolean).map((pt) => [pt.lat, pt.lng]);
      if (pts.length > 1) fitVisible(pts);
      else if (pts.length === 1) S.map.flyTo(pts[0], 14);
    }
    updateOrderEta();
    orderRouteThrottle = 0;
    drawOrderRoute();
  }
  function updateOrderEta() {
    const o = S.order;
    if (!o || currentStage !== 'stageOrder') return;
    const srcWord = orderSourceWord(o);
    const etaCard = $('orderEtaCard');
    if (typeof o.etaMin === 'number' && T.ORDER_ACTIVE.includes(o.status)) {
      const etaAt = o.etaAt || (Date.now() + o.etaMin * 60000);
      const beforeReady = ['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing'].includes(o.status);
      etaCard.innerHTML = `
        <span class="eta-ic">${icon('clock')}</span>
        <span class="eta-main"><b>${o.status === 'at_customer' ? 'الدلفري عند بابك الآن'
          : beforeReady ? `زمن التوصيل المتوقع بعد الجاهزية نحو ${fmtNum(Math.max(1, Math.round(o.etaMin)))} دقيقة`
          : `الوصول المتوقع نحو ${fmtTime(etaAt)}`}</b>
        <span>${o.status === 'at_customer' ? 'استلم طلبك من الدلفري'
          : beforeReady ? `من ${o.sourceName || srcWord} إلى بيتك${typeof o.routeDistanceKm === 'number' ? ` • ${fmtKm(o.routeDistanceKm)}` : ''}${o.etaEstimated ? ' • تقديري' : ' • من مسار الطريق'}`
          : `بعد نحو ${fmtNum(Math.max(1, Math.round(o.etaMin)))} دقيقة${typeof o.routeDistanceKm === 'number' ? ` • المسافة المتبقية ${fmtKm(o.routeDistanceKm)}` : ''}${o.etaEstimated ? ' • تقديري' : ' • من مسار الطريق'}`}</span></span>`;
      etaCard.classList.remove('hidden');
    } else {
      etaCard.innerHTML = '';
      etaCard.classList.add('hidden');
    }
    $('orderStatusSub').textContent = {
      awaiting_payment: `${o.sourceName || ''} • أتمم الدفع ليصل طلبك إلى ${srcWord}`,
      pending_merchant: `${o.sourceName || ''} • وصل طلبك إلى ${srcWord} وبانتظار موافقته`,
      accepted: `${o.sourceName || ''} • وافق ${srcWord} وجاري تحضير طلبك`,
      new: `${o.sourceName || ''} • بانتظار موافقة ${srcWord}`,
      preparing: `${o.sourceName || ''} • جاري تحضير طلبك الآن`,
      ready: `${o.sourceName || ''} • اكتمل التحضير، في انتظار الدلفري`,
      assigned: `${o.sourceName || ''} • الدلفري في طريقه إلى ${srcWord} لاستلام طلبك`,
      at_source: `${o.sourceName || ''} • وصل الدلفري إلى ${srcWord} ويستلم طلبك`,
      picked_up: `${o.sourceName || ''} • استلم الدلفري طلبك وانطلق إليك`,
      on_the_way: `${o.sourceName || ''} • الطلب في طريقه إليك، تابع الدلفري على الخريطة`,
      at_customer: `${o.sourceName || ''} • الدلفري وصل، استلم طلبك`,
      delivered: `${o.sourceName || ''} • تم توصيل طلبك، بالعافية`,
      cancelled: `${o.sourceName || ''} • ${o.cancelReason || 'أُلغي هذا الطلب'}`,
    }[o.status] || `${o.sourceName || ''} • ${T.orderStatusLabel(o.status)}`;
  }
  async function shareOrderStatus() {
    const o = S.order;
    if (!o) return;
    const eta = typeof o.etaMin === 'number' && T.ORDER_ACTIVE.includes(o.status)
      ? ` — الوصول المتوقع نحو ${fmtTime(o.etaAt || Date.now() + o.etaMin * 60000)}` : '';
    const result = await T.shareText('حالة طلبي في وصلني',
      `طلبي من ${o.sourceName || orderSourceWord(o)} في وصلني: ${orderTitle(o)}${eta}.`);
    if (result === 'copied') toast('نُسخت حالة الطلب، الصقها أين تشاء');
    else if (result === 'failed') toast('تعذّرت مشاركة حالة الطلب');
  }
  async function cancelOrder() {
    if (!S.order) return;
    if (!confirm('إلغاء هذا الطلب؟ الإلغاء متاح قبل إسناد الدلفري إليه.')) return;
    $('btnCancelOrder').disabled = true;
    try {
      const data = await api(`/api/orders/${encodeURIComponent(S.order.id)}/cancel`,
        { method: 'POST', token: S.token });
      onOrderUpdate(data.order || { ...S.order, status: 'cancelled' }, true);
      toast('أُلغي الطلب');
      refreshMe();
    } catch (e) { toast(e.message); }
    finally { $('btnCancelOrder').disabled = false; }
  }
  function openOrderChat() {
    if (!S.order) return;
    const d = S.order.driver || {};
    if (!S.order.driverId && !d.name && !S.order.driverName) {
      toast('المراسلة تفتح بعد إسناد سائق لطلبك');
      return;
    }
    S.chatCtx = 'order';
    $('chatName').textContent = d.name || S.order.driverName || 'سائق التوصيل';
    $('chatAvatar').textContent = (d.name || S.order.driverName || 'س').trim().charAt(0);
    $('chatSub').textContent = `طلب من ${S.order.sourceName || ''}`;
    $('chatMessages').innerHTML = '';
    (S.order.messages || []).map((m) => normalizeOrderMsg({ ...m, orderId: S.order.id }))
      .filter(Boolean).forEach(appendChat);
    const replies = ['أنا بانتظارك عند العنوان', 'اتصل بي عند الوصول', 'أين وصلت؟', 'شكراً لك'];
    $('chatQuick').innerHTML = replies.map((q) => `<button class="chip" type="button"><span>${esc(q)}</span></button>`).join('');
    $('chatQuick').querySelectorAll('.chip').forEach((el) =>
      el.addEventListener('click', () => sendChat(el.textContent.trim())));
    S.orderChatUnread = 0; renderOrderChatBadge();
    $('chatPanel').classList.add('on');
    setTimeout(() => $('chatInput').focus(), 350);
  }
  function renderActiveOrderBanner() {
    const slot = $('activeOrderSlot');
    if (!slot) return;
    const o = S.activeOrder
      || (S.order && T.ORDER_ACTIVE.includes(S.order.status) ? S.order : null);
    if (!o) { slot.innerHTML = ''; return; }
    slot.innerHTML = `<button class="active-order-banner" type="button" data-active-order>
      ${icon(o.type === 'market' ? 'store' : 'food')}
      <span><b>طلبك من ${esc(o.sourceName || T.orderTypeLabel(o.type))} جارٍ الآن</b>
      <span>${T.orderStatusLabel(o.status)} • المجموع ${fmt(o.total)} — اضغط للتتبع</span></span>
      <span class="chev">${icon('back')}</span>
    </button>`;
    slot.querySelector('[data-active-order]')
      .addEventListener('click', () => onOrderUpdate(o, true));
  }
  async function loadActiveOrder() {
    try {
      const data = await api('/api/me/orders', { token: S.token });
      const orders = data.orders || [];
      const active = orders.find((o) => T.ORDER_ACTIVE.includes(o.status));
      S.activeOrder = active || null;
      if (active && (!S.order || S.order.id === active.id)) {
        // استعادة التتبع كاملاً عند إعادة فتح التطبيق
        onOrderUpdate(active, true);
      } else {
        renderActiveOrderBanner();
      }
    } catch { /* البانر اختياري */ }
  }

  /* ---------- أعلام الرحلة ---------- */
  function setFlag(name, value) {
    S.flags[name] = value;
    $('flagScheduled').classList.toggle('on', S.flags.scheduled);
    $('flagIntercity').classList.toggle('on', S.flags.intercity);
    ['Scheduled', 'Intercity'].forEach((n) => {
      const el = $('quick' + n);
      if (el) el.classList.toggle('on', S.flags[n.toLowerCase()]);
    });
    $('scheduleRow').classList.toggle('hidden', !S.flags.scheduled);
    if (S.flags.scheduled && !$('scheduleInput').value) {
      const d = new Date(Date.now() + 60 * 60000);
      d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
      $('scheduleInput').value = d.toISOString().slice(0, 16);
    }
    if ($('stageOptions').classList.contains('on')) loadQuotes();
    else renderQuotes();
  }

  /* ---------- الربط والبدء ---------- */
  function bind() {
    if (window.WassalniLang) window.WassalniLang.init();
    $('tabLogin').addEventListener('click', () => switchTab(true));
    $('tabRegister').addEventListener('click', () => switchTab(false));
    $('formLogin').addEventListener('submit', (e) => authSubmit('login', e));
    $('formRegister').addEventListener('submit', (e) => authSubmit('register', e));
    $('btnForgot').addEventListener('click', async () => {
      if (!S.configLoaded) {
        toast('جارٍ التحقق من طريقة استعادة كلمة السر…');
        const ok = await loadConfig(true);
        if (!ok) {
          toast('تعذّر التحقق الآن — تحقق من اتصالك وحاول مجدداً', 5500);
          return;
        }
      }
      if (!S.otpRequired) {
        toast('استعادة كلمة السر بالكود غير مفعّلة بعد — تواصل مع الدعم من داخل حسابك أو الإدارة', 6000);
        return;
      }
      openReset();
    });
    $('btnResetBack').addEventListener('click', () => switchTab(true));
    $('formReset').addEventListener('submit', resetSubmit);
    $('regPhone').addEventListener('input', () => {
      if (!regOtp.hasCodeFor($('regPhone').value.replace(/[\s-]/g, ''))) regOtp.reset();
      updateOtpUi();
    });
    $('resetPhone').addEventListener('input', () => {
      if (!resetOtp.hasCodeFor($('resetPhone').value.replace(/[\s-]/g, ''))) resetOtp.reset();
      updateOtpUi();
    });
    $('btnMenu').addEventListener('click', () => { if (S.user) openDrawer(); else toast('سجّل دخولك أولاً'); });
    $('drawerOverlay').addEventListener('click', closeDrawer);
    $('btnLogout').addEventListener('click', () => logout());
    document.querySelectorAll('[data-panel]').forEach((el) => {
      el.addEventListener('click', () => {
        const titles = { account: 'حسابي', history: 'رحلاتي', orders: 'طلباتي (توصيل)', wallet: 'محفظتي ومعاملاتي', favorites: 'أماكني المفضلة', support: 'الدعم' };
        openPanel(titles[el.dataset.panel], PANELS[el.dataset.panel]);
      });
    });
    $('btnPanelClose').addEventListener('click', closePanel);
    $('btnGps').addEventListener('click', async () => {
      try {
        const p = await locateMe(true);
        if (!S.from) setFrom({ name: await T.reverseName(p.lat, p.lng), lat: p.lat, lng: p.lng }, false);
      } catch (e) { toast(e.message); }
    });
    document.querySelectorAll('[data-art]').forEach((el) => {
      el.innerHTML = T.serviceArt(el.dataset.art);
    });
    $('homeSearchInput').addEventListener('input', () => {
      clearTimeout(homeSearchTimer);
      homeSearchTimer = setTimeout(runHomeSearch, 230);
    });
    $('homeSearchInput').addEventListener('focus', () => {
      if ($('homeSearchInput').value.trim().length >= 2) runHomeSearch();
    });
    $('btnHomeSearchClear').addEventListener('click', () => {
      closeHomeSearch(true);
      $('homeSearchInput').focus();
    });
    document.querySelectorAll('[data-service]').forEach((el) =>
      el.addEventListener('click', () => selectService(el.dataset.service)));
    $('btnMenuHome').addEventListener('click', () => { if (S.user) openDrawer(); else toast('سجّل دخولك أولاً'); });
    $('homeWalletChip').addEventListener('click', () => openPanel('محفظتي ومعاملاتي', PANELS.wallet));
    document.querySelectorAll('[data-nav]').forEach((el) =>
      el.addEventListener('click', () => {
        const nav = el.dataset.nav;
        if (nav === 'home') { showHome(); return; }
        const titles = { orders: 'طلباتي (توصيل)', wallet: 'محفظتي ومعاملاتي', account: 'حسابي' };
        openPanel(titles[nav], PANELS[nav]);
      }));
    ['Scheduled', 'Intercity'].forEach((n) => {
      const key = n.toLowerCase();
      $('flag' + n).addEventListener('click', () => setFlag(key, !S.flags[key]));
    });
    /* مطاعم / سوبر ماركت / سلة / طلب */
    $('btnSourcesBack').addEventListener('click', showHome);
    $('sourcesSearch').addEventListener('input', renderSources);
    $('btnSourcesCart').addEventListener('click', openCheckout);
    $('btnSourceBack').addEventListener('click', () => openSources(S.sourcesType));
    $('sourceSearch').addEventListener('input', renderSourceItems);
    $('sourceItems').addEventListener('click', (ev) => {
      const inc = ev.target.closest('[data-inc]');
      const dec = ev.target.closest('[data-dec]');
      const el = inc || dec;
      if (!el || !S.source) return;
      const item = S.source.items.find((i) => i.id === (inc ? inc.dataset.inc : dec.dataset.dec));
      if (item) setCartQty(item, cartQty(item.id) + (inc ? 1 : -1));
    });
    $('btnCartBar').addEventListener('click', openCheckout);
    $('btnCheckoutBack').addEventListener('click', () => {
      if (S.cart) openSource(S.cart.sourceId, { type: S.cart.type });
      else if (S.source) showStage('stageSource');
      else openSources(S.sourcesType);
    });
    $('btnAddrGps').addEventListener('click', async () => {
      try {
        const p = await T.geolocate();
        const name = await T.reverseName(p.lat, p.lng);
        S.deliveryPlace = { name, lat: p.lat, lng: p.lng };
        $('deliveryAddress').value = name;
        setMarker('me', [p.lat, p.lng], T.meIcon());
        renderCheckout();
        toast('حُدد موقعك الحالي عنواناً للتوصيل');
      } catch (e) { toast(e.message); }
    });
    $('btnAddrPick').addEventListener('click', () => startPicking('delivery', 'stageCheckout'));
    $('deliveryAddress').addEventListener('input', () => {
      if (S.deliveryPlace
        && $('deliveryAddress').value.trim() !== S.deliveryPlace.name) {
        S.deliveryPlace = null;
        renderCheckout();
      }
    });
    $('orderPayCash').addEventListener('click', () => { S.orderPayment = 'cash'; renderCheckout(); });
    $('orderPayWallet').addEventListener('click', () => { S.orderPayment = 'wallet'; renderCheckout(); });
    $('orderPaySuperQi').addEventListener('click', () => { S.orderPayment = 'superqi'; renderCheckout(); });
    $('btnPlaceOrder').addEventListener('click', placeOrder);
    $('btnOrderChat').addEventListener('click', openOrderChat);
    $('btnShareOrder').addEventListener('click', shareOrderStatus);
    $('btnCancelOrder').addEventListener('click', cancelOrder);
    $('btnPayOrderNow').addEventListener('click', async () => {
      if (!S.order || !S.order.paymentId) return;
      try {
        const data = await api('/api/payments/' + encodeURIComponent(S.order.paymentId),
          { token: S.token });
        if (data.payment && data.payment.formUrl) window.location.href = data.payment.formUrl;
        else if (data.order) onOrderUpdate(data.order, true);
        else toast('تعذّر فتح صفحة الدفع الآن — حاول مجدداً');
      } catch (e) { toast(e.message); }
    });
    $('btnOrderHome').addEventListener('click', () => {
      if (S.order) S.orderDismissedId = S.order.id;
      showHome();
    });
    $('btnSearchBack').addEventListener('click', () => showHome());
    $('btnOptBack').addEventListener('click', () => showStage('stageSearch'));
    $('inputFrom').addEventListener('input', () => onSearchInput('from'));
    $('inputTo').addEventListener('input', () => onSearchInput('to'));
    $('inputFrom').addEventListener('focus', () => { S.activeField = 'from'; });
    $('inputTo').addEventListener('focus', () => { S.activeField = 'to'; });
    $('btnFromGps').addEventListener('click', async () => {
      try {
        const p = await locateMe(true);
        setFrom({ name: await T.reverseName(p.lat, p.lng), lat: p.lat, lng: p.lng }, false);
        $('inputTo').focus();
      } catch (e) { toast(e.message); }
    });
    $('btnPickFrom').addEventListener('click', () => startPicking('from', 'stageSearch', true));
    $('btnPickTo').addEventListener('click', () => startPicking('to', 'stageSearch', true));
    $('btnPickCancel').addEventListener('click', stopPicking);
    $('btnPickConfirm').addEventListener('click', async () => {
      if (!S.map) return;
      const c = S.map.getCenter();
      let place = pickResolved;
      if (!place || Math.abs(place.lat - c.lat) > 0.00001
        || Math.abs(place.lng - c.lng) > 0.00001) {
        $('btnPickConfirm').disabled = true;
        $('pickAddr').textContent = 'جارٍ تحديد العنوان…';
        const name = await T.reverseName(c.lat, c.lng);
        place = { name, lat: c.lat, lng: c.lng };
      }
      const field = S.picking;
      const flow = S.pickFlow;
      stopPicking();
      if (field === 'from') {
        setFrom(place, false);
        if (flow && !S.to) { startPicking('to', 'stageSearch', true); return; }
        if (flow && S.to) { goOptions(); return; }
        $('inputTo').focus();
      }
      else if (field === 'delivery') {
        S.deliveryPlace = place;
        $('deliveryAddress').value = place.name;
        renderCheckout();
        toast('حُدد عنوان التوصيل على الخريطة');
      } else { setTo(place); goOptions(); }
    });
    $('btnSwap').addEventListener('click', () => {
      const a = S.from; const b = S.to;
      S.routeInfo = null;
      setFrom(b, false); setTo(a);
      toast('بُدّلت نقطتا الانطلاق والوجهة');
    });
    $('payCash').addEventListener('click', () => { S.payment = 'cash'; updatePayState(); });
    $('payWallet').addEventListener('click', () => { S.payment = 'wallet'; updatePayState(); });
    $('paySuperQi').addEventListener('click', () => { S.payment = 'superqi'; updatePayState(); });
    $('btnPayNow').addEventListener('click', async () => {
      if (!S.ride || !S.ride.paymentId) return;
      try {
        const data = await api('/api/payments/' + encodeURIComponent(S.ride.paymentId), { token: S.token });
        if (data.payment && data.payment.formUrl) window.location.href = data.payment.formUrl;
        else if (data.ride) onRideUpdate(data.ride);
      } catch (e) { toast(e.message); }
    });
    $('btnCoupon').addEventListener('click', applyCoupon);
    $('couponInput').addEventListener('input', () => {
      const code = $('couponInput').value.trim().toUpperCase();
      if (S.coupon && code !== S.coupon.code) {
        S.coupon = null;
        $('couponMsg').textContent = 'غيّرت الرمز — اضغط «تطبيق» لحساب السعر بالرمز الجديد';
        $('couponMsg').className = 'coupon-msg on';
        loadQuotes();
      }
      if (S.pendingCoupon && code !== S.pendingCoupon) S.pendingCoupon = null;
    });
    $('couponInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); } });
    $('btnConfirmRide').addEventListener('click', confirmRide);
    $('btnCancelSearch').addEventListener('click', cancelRide);
    $('btnCancelRide').addEventListener('click', cancelRide);
    $('btnCancelScheduled').addEventListener('click', cancelRide);
    $('btnSchedDone').addEventListener('click', () => showHome());
    $('btnRetryRide').addEventListener('click', () => {
      if (S.flags.scheduled) {
        const v = $('scheduleInput').value;
        if (!v || new Date(v).getTime() < Date.now() + 10 * 60000) {
          setFlag('scheduled', false);
          $('scheduleInput').value = '';
          toast('موعد الجدولة السابق مرّ — سنطلب المشوار الآن');
        }
      }
      confirmRide();
    });
    $('btnNoDriverBack').addEventListener('click', () => { S.ride = null; showStage('stageOptions'); loadQuotes(); });
    $('btnOnlineCallDriver').addEventListener('click', () => {
      if (!S.ride || !S.ride.driver) { toast('المكالمة متاحة بعد قبول سائق مشوارك'); return; }
      voiceCall.start({ kind: 'ride', id: S.ride.id,
        peerName: S.ride.driver.name || S.ride.driverName || 'السائق',
        fallbackPhone: S.ride.driver.phone || null });
    });
    $('btnOnlineCallOrderDriver').addEventListener('click', () => {
      if (!S.order || !S.order.driver) { toast('المكالمة متاحة بعد إسناد الدلفري لطلبك'); return; }
      voiceCall.start({ kind: 'order', id: S.order.id,
        peerName: S.order.driver.name || S.order.driverName || 'الدلفري',
        fallbackPhone: S.order.driver.phone || null });
    });
    $('btnChat').addEventListener('click', openChat);
    $('btnChatClose').addEventListener('click', () => $('chatPanel').classList.remove('on'));
    $('chatForm').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatInput').value); });
    $('btnShareRide').addEventListener('click', shareRide);
    $('btnSos').addEventListener('click', () => $('sosModal').classList.add('on'));
    $('btnSosClose').addEventListener('click', () => $('sosModal').classList.remove('on'));
    $('sosModal').addEventListener('click', (e) => { if (e.target === $('sosModal')) $('sosModal').classList.remove('on'); });
    $('sosShareLoc').addEventListener('click', sosShare);
    $('sosCopyLoc').addEventListener('click', sosCopy);
    $('btnSubmitRate').addEventListener('click', () => {
      if (!S.rating) { toast('اختر عدد النجوم أولاً'); return; }
      if (!S.socket || !S.socket.connected || !S.ride) {
        toast('الاتصال مقطوع الآن — تقييمك لم يُرسل، حاول عند عودة الاتصال', 5500);
        return;
      }
      const btn = $('btnSubmitRate');
      btn.disabled = true;
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true; btn.disabled = false;
        toast('تأخر رد الخادم — تقييمك لم يُؤكد بعد، حاول مجدداً', 5500);
      }, 8000);
      S.socket.emit('ride:rate',
        { rideId: S.ride.id, stars: S.rating, comment: $('rateComment').value.trim() },
        (ack) => {
          if (settled) return;
          settled = true; clearTimeout(timer); btn.disabled = false;
          if (!ack || ack.ok === false) {
            toast((ack && ack.error) || 'تعذّر حفظ تقييمك — حاول مجدداً', 5500);
            return;
          }
          toast('شكراً لتقييمك، يساعدنا نحسّن الخدمة');
          resetToHome();
        });
    });
    $('btnSkipRate').addEventListener('click', resetToHome);
    T.bindInstallGuide({
      appName: 'وصلني', icon: '/icons/icon-192.png',
      colorDesc: 'خضراء زمردية بدبوس ذهبي', buttonSelector: '#btnInstall',
    });
    window.addEventListener('resize', () => {
      document.documentElement.style.setProperty('--sheet-h', $('sheet').offsetHeight + 'px');
    });
  }
  function switchTab(login) {
    $('tabLogin').classList.toggle('on', login);
    $('tabRegister').classList.toggle('on', !login);
    $('formLogin').classList.toggle('hidden', !login);
    $('formRegister').classList.toggle('hidden', login);
    $('formReset').classList.add('hidden');
  }

  async function init() {
    bind();
    initMap();
    T.bindPushButton($('btnPush'), () => S.token);
    loadConfig(); // يعرف إلزام OTP قبل التسجيل/الاستعادة
    const saved = session.get('passenger');
    if (saved && saved.token) {
      S.token = saved.token;
      S.sessionExpiresAt = saved.sessionExpiresAt || null;
      if (saved.user) applyUser(saved.user);
      enterApp();
      T.hideBootSplash();
      refreshMe();
      const payId = new URLSearchParams(window.location.search).get('payment');
      if (payId) {
        history.replaceState(null, '', window.location.pathname);
        api('/api/payments/' + encodeURIComponent(payId), { token: S.token })
          .then((data) => {
            if (data.payment && data.payment.status === 'success') toast('تم الدفع بسوبر كي بنجاح');
            else if (data.payment && data.payment.status === 'pending') toast('الدفع قيد التأكيد من البوابة…');
            if (data.ride) onRideUpdate(data.ride);
            if (data.order) onOrderUpdate(data.order, true);
          }).catch(() => {});
      }
    } else {
      // لا جلسة محلية: جرّب كوكي الجلسة قبل إظهار نموذج الدخول
      try {
        const data = await T.verifyWithRetry('/api/me', null, 2);
        if (data.role === 'passenger' && data.token) {
          S.token = data.token;
          S.sessionExpiresAt = data.sessionExpiresAt || null;
          applyUser(data.user || {});
          saveSession();
          enterApp();
          T.hideBootSplash();
          return;
        }
        showStage('stageAuth');
      } catch {
        showStage('stageAuth'); // الكوكي إن وُجدت تبقى للفتحة التالية
      }
      T.hideBootSplash();
    }
  }
  init();
})();
