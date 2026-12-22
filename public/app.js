'use strict';
/* وصلني — واجهة الراكب: خريطة حية، حجز بسعر ثابت، تتبع، دفع نقدي/محفظة، تقييم */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDateTime, fmtTime, icon, starIcon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, user: null, socket: null, map: null,
    from: null, to: null, to2: null, roundTrip: false, rideOptions: { quiet: false, ac: false }, myLocation: null, routeInfo: null, category: 'economy', payment: 'cash',
    coupon: null, flags: { scheduled: false, intercity: false, shared: false }, fulfillment: 'delivery', health: { halal: false, vegetarian: false, maxCalories: null, allergenFree: [] },
    quotes: {}, ride: null, nearby: [], favorites: [], recent: [],
    picking: null, pickReturn: 'stageOptions', pickFlow: false, activeField: 'to', chatUnread: 0, rating: 0, driverLoc: null,
    markers: {}, smooth: {}, nearbySmooth: new Map(), nearbyLayer: null, searchTimer: null, installPrompt: null, doneRideId: null,
    /* الخدمات والتوصيل */
    service: 'taxi', config: null,
    sources: [], sourcesType: 'restaurant', sourcesCat: '', source: null, sourceCat: '',
    cart: null, deliveryPlace: null, deliveryQuote: null, deliveryQuoteKey: '', deliveryQuoteErrorKey: '', orderPayment: 'cash',
    order: null, activeOrder: null, orderDriverLoc: null, orderChatUnread: 0, orderDismissedId: null, chatCtx: 'ride', sessionExpiresAt: null, superQiEnabled: false,
    otpRequired: false, otpChannel: 'sms', configLoaded: false, configError: false,
    sourcesLoaded: false, pendingCoupon: null,
    plus: null, plusError: null, favTarget: 'to',
    rateReasons: new Set(), orderRate: { stars: 0, reasons: new Set() },
    cartChanges: [], shareInfo: null, rideBrowsing: false, /* v176: رجع للرئيسية أثناء رحلته ويتصفح */ surgeAck: '', supportPoll: null, a11y: null,
  };

  const voiceCall = T.createVoiceCall({ getSocket: () => S.socket, getToken: () => S.token });
  /* زر رجوع الجهاز: نوافذ أولاً (في common)، ثم الشاشة السابقة، ثم الرئيسية — بلا خروج */
  T.installBackGuard(() => {
    /* رجوع التكسي/التك تك: طلب/فئات ← خريطة المقصد ← خريطة المبدأ ← الرئيسية.
       واجهة «خطّط مشوارك» لا تظهر عند الرجوع أبداً (v46) */
    if (S.picking) { pickBack(); return; }
    /* v176: رجوع الجهاز من شاشة الرحلة = الرئيسية والتصفح، والرحلة مستمرة */
    if (['stageTracking', 'stageSearching', 'stageScheduled'].includes(currentStage)
      && S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)) { leaveRideToHome(); return; }
    if (currentStage === 'stageOptions') { startPicking('to', 'stageOptions', true); return; }
    const prev = {
      stageCheckout: 'stageSource',
      stageSource: 'stageSources', stageNoDriver: 'stageOptions',
    }[currentStage];
    if (prev) { showStage(prev); return; }
    if (currentStage && currentStage !== 'home' && currentStage !== 'stageAuth') showHome();
  });
  /* رجوع داخل اختيار الدبوس: المقصد يعود للمبدأ، والمبدأ يعود للرئيسية */
  function pickBack() {
    if (S.picking === 'to') { startPicking('from', 'stageOptions', true); return; }
    if (S.picking === 'from') { showHome(); return; }
    stopPicking(); // عنوان توصيل: رجوع لشاشة إتمام الطلب كما كان
  }

  /* ---------- مراحل البطاقة ---------- */
  const STAGES = ['stageAuth', 'stageSearch', 'stageOptions', 'stageSearching',
    'stageNoDriver', 'stageScheduled', 'stageTracking', 'stageDone',
    'stageSources', 'stageSource', 'stageCheckout', 'stageOrder', 'stageIntercity'];
  let currentStage = null;
  /* الخريطة تظهر فقط في تدفق المشوار وتتبع الطلب — الرئيسية والمطاعم/المتاجر صفحات كاملة بلا خريطة */
  const MAP_STAGES = ['stageSearch', 'stageOptions', 'stageSearching', 'stageNoDriver',
    'stageScheduled', 'stageTracking', 'stageDone', 'stageOrder'];
  const TRACK_STAGES = ['stageOrder']; // v149: تتبع الرحلة بطاقة ثابتة صغيرة بلا سحب
  const TRACK_DETENTS = ['mini', 'medium', 'expanded'];
  let sheetDetent = 'medium';
  function showStage(id) {
    const entering = currentStage !== id;
    if (entering) {
      $('sheet').scrollTop = 0; currentStage = id;
      /* بطاقة الخيارات تبدأ ظاهرة، وبطاقة التتبع تبدأ متوسطة فخمة
         لا تغطي الخريطة، والسحب يصغّرها أو يوسّعها بثلاثة مستويات */
      setSheetCollapsed(false, true);
      if (TRACK_STAGES.includes(id)) setTrackDetent('medium', true);
      else clearTrackDetent();
    }
    document.documentElement.classList.remove('boot-home');
    $('homeScreen').classList.add('hidden');
    $('sheet').classList.remove('hidden');
    document.body.classList.toggle('map-hidden', !MAP_STAGES.includes(id));
    document.body.dataset.stage = id;
    if (MAP_STAGES.includes(id) && !S.map) ensureMapForPicking();
    STAGES.forEach((s) => $(s).classList.toggle('on', s === id));
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty('--sheet-h', sheetVisibleHeight() + 'px');
      if (S.map) S.map.invalidateSize();
    });
  }
  /* بطاقة تتبع فخمة بثلاثة مستويات: مصغّرة للخريطة، متوسطة للحالة
     والمراحل والسائق، وموسّعة للتفاصيل — بلا تمرير أفقي وبلا قص نص */
  const SHEET_PEEK_PX = 72;
  function trackDetentHeights() {
    const vh = Math.max(480, window.innerHeight || 720);
    return {
      mini: Math.round(Math.min(196, Math.max(168, vh * 0.24))),
      medium: Math.round(Math.min(478, Math.max(386, vh * 0.56))),
      expanded: Math.round(Math.min(680, Math.max(470, vh * 0.78))),
    };
  }
  function syncSheetHeightVar() {
    document.documentElement.style.setProperty('--sheet-h', sheetVisibleHeight() + 'px');
    if (S.map) S.map.invalidateSize();
  }
  function setTrackDetent(name, instant) {
    const el = $('sheet');
    if (!el || !TRACK_DETENTS.includes(name)) return;
    sheetDetent = name;
    el.dataset.detent = name;
    el.classList.remove('sheet-collapsed');
    el.style.transform = '';
    el.style.height = trackDetentHeights()[name] + 'px';
    const handle = $('sheetDragHandle');
    if (handle) {
      handle.setAttribute('aria-expanded', name === 'mini' ? 'false' : 'true');
      handle.setAttribute('aria-label', name === 'expanded'
        ? 'اسحب البطاقة للأسفل لتصغيرها'
        : 'اسحب البطاقة للأعلى للتفاصيل، وللأسفل لتصغيرها');
    }
    const label = $('sheetDragLabel');
    if (label) label.textContent = name === 'expanded' ? 'اسحب للتصغير'
      : name === 'mini' ? 'اسحب للأعلى' : 'اسحب للتفاصيل';
    if (instant) syncSheetHeightVar();
    else requestAnimationFrame(syncSheetHeightVar);
  }
  function clearTrackDetent() {
    const el = $('sheet');
    if (!el) return;
    delete el.dataset.detent;
    el.style.height = '';
    const label = $('sheetDragLabel');
    if (label) label.textContent = 'اسحب للتفاصيل';
  }
  function sheetVisibleHeight() {
    const el = $('sheet');
    if (!el || el.classList.contains('hidden')) return 0;
    if (currentStage === 'stageOptions' && el.classList.contains('sheet-collapsed')) {
      return SHEET_PEEK_PX;
    }
    return el.offsetHeight;
  }
  function setSheetCollapsed(collapsed, instant) {
    const el = $('sheet');
    if (!el) return;
    const on = Boolean(collapsed) && currentStage === 'stageOptions';
    el.classList.toggle('sheet-collapsed', on);
    el.style.transform = '';
    const handle = $('sheetDragHandle');
    if (handle && !TRACK_STAGES.includes(currentStage)) {
      handle.setAttribute('aria-expanded', on ? 'false' : 'true');
    }
    const peek = $('sheetPeek');
    if (peek) peek.setAttribute('aria-hidden', on ? 'false' : 'true');
    requestAnimationFrame(syncSheetHeightVar);
    void instant;
  }
  function initSheetDrag() {
    const el = $('sheet');
    const handle = $('sheetDragHandle');
    const peek = $('sheetPeek');
    const optionsPeek = $('optionsPeek');
    if (!el || !handle || handle.dataset.dragReady) return;
    handle.dataset.dragReady = '1';
    let drag = null;
    let suppressClick = false;
    const maxShift = () => Math.max(0, el.offsetHeight - SHEET_PEEK_PX);
    const baseShift = () => (el.classList.contains('sheet-collapsed') ? maxShift() : 0);
    function onDown(ev) {
      const isTrack = TRACK_STAGES.includes(currentStage);
      if (!isTrack) return; // v149: لا سحب في اختر الفئة/تتبع الرحلة
      if (ev.target.closest && ev.target.closest(
        '#btnPeekCall, #btnPeekOrder, button:not(#sheetDragHandle), a, input, select, textarea, summary')) return;
      drag = {
        id: ev.pointerId, startY: ev.clientY, base: baseShift(), track: isTrack,
        startHeight: el.offsetHeight, startDetent: sheetDetent,
        lastY: ev.clientY, lastAt: performance.now(), velocity: 0, moved: false,
      };
      el.classList.add('sheet-dragging');
      try { ev.currentTarget.setPointerCapture(ev.pointerId); } catch (_) { /* متصفح قديم */ }
    }
    function onMove(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      const dy = ev.clientY - drag.startY;
      if (Math.abs(dy) > 4) drag.moved = true;
      const now = performance.now();
      if (now > drag.lastAt) {
        drag.velocity = (ev.clientY - drag.lastY) / (now - drag.lastAt);
        drag.lastY = ev.clientY; drag.lastAt = now;
      }
      if (drag.track) {
        const heights = trackDetentHeights();
        const height = Math.min(heights.expanded,
          Math.max(heights.mini, drag.startHeight - dy));
        el.style.height = height + 'px';
        document.documentElement.style.setProperty('--sheet-h', height + 'px');
      } else {
        const shift = Math.min(maxShift(), Math.max(0, drag.base + dy));
        el.style.transform = `translateY(${shift}px)`;
        document.documentElement.style.setProperty('--sheet-h',
          Math.max(SHEET_PEEK_PX, el.offsetHeight - shift) + 'px');
      }
      if (ev.cancelable) ev.preventDefault();
    }
    function onUp(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      const dy = ev.clientY - drag.startY;
      const wasCollapsed = el.classList.contains('sheet-collapsed');
      const finished = drag;
      el.classList.remove('sheet-dragging');
      drag = null;
      if (!finished.moved) return;
      suppressClick = true;
      if (finished.track) {
        const heights = trackDetentHeights();
        const current = el.offsetHeight;
        let target = TRACK_DETENTS.reduce((best, name) =>
          Math.abs(heights[name] - current) < Math.abs(heights[best] - current)
            ? name : best, 'medium');
        const startIdx = TRACK_DETENTS.indexOf(finished.startDetent);
        if (finished.velocity < -0.45) {
          target = TRACK_DETENTS[Math.min(TRACK_DETENTS.length - 1, startIdx + 1)];
        } else if (finished.velocity > 0.45) {
          target = TRACK_DETENTS[Math.max(0, startIdx - 1)];
        }
        setTrackDetent(target);
        return;
      }
      el.style.transform = '';
      if (dy > 48 || finished.velocity > 0.45) setSheetCollapsed(true);
      else if (dy < -48 || finished.velocity < -0.45) setSheetCollapsed(false);
      else setSheetCollapsed(wasCollapsed);
    }
    const trackHeads = document.querySelectorAll(
      '#stageOrder .order-track-head, #stageTracking > h2, #stageTracking > .sub');
    [handle, peek, optionsPeek, ...trackHeads].forEach((target) => {
      if (!target) return;
      target.addEventListener('pointerdown', onDown);
      target.addEventListener('pointermove', onMove, { passive: false });
      target.addEventListener('pointerup', onUp);
      target.addEventListener('pointercancel', onUp);
    });
    handle.addEventListener('click', () => {
      if (suppressClick) { suppressClick = false; return; }
      if (TRACK_STAGES.includes(currentStage)) {
        setTrackDetent(sheetDetent === 'mini' ? 'medium'
          : sheetDetent === 'medium' ? 'expanded' : 'medium');
        return;
      }
      return; // v149: المقبض مخفي في الشاشات المبسطة
    });
    window.addEventListener('resize', () => {
      if (TRACK_STAGES.includes(currentStage)) setTrackDetent(sheetDetent, true);
    }, { passive: true });
  }
  /* الشاشة الرئيسية أول ما يراه الزبون بعد الدخول — تحية وخدمات، بلا خريطة */
  function showHome() {
    /* v84: لا دخول للرئيسية بلا حساب — أُلغي وضع الضيف نهائياً */
    if (!S.token) { showStage('stageAuth'); return; }
    if (S.picking) { S.picking = null; document.body.classList.remove('picking'); $('centerPin').classList.add('hidden'); $('pickBar').classList.add('hidden'); }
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
    renderHomePlus();
    renderPushGuide();
    refreshWelcomeState();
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
      .addEventListener('click', () => openRideScreen(S.ride));
  }
  /* v176: زر رجوع احترافي بشاشة الرحلة — يرجع للرئيسية ويتصفح بحرية
     والرحلة مستمرة، ومن يدخل تكسي/تك تك أو يضغط لافتتها ترجع شاشتها */
  function leaveRideToHome() {
    if (S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)) S.rideBrowsing = true;
    showHome();
    if (S.rideBrowsing) toast('رحلتك مستمرة — ادخل تكسي أو اضغط لافتة الرحلة للرجوع إليها', 4200);
  }
  function openRideScreen(ride) {
    S.rideBrowsing = false;
    if (ride) onRideUpdate(ride);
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

  function requireAccount(actionLabel) {
    if (S.user && S.token) return true;
    toast(`سجّل دخولك أو أنشئ حسابك لإتمام ${actionLabel}`);
    showStage('stageAuth');
    return false;
  }
  function homeDaypart() {
    const h = new Date().getHours();
    return h < 12 ? 'صباح الخير' : h < 18 ? 'نهارك سعيد' : 'مساء الخير';
  }
  function renderHomeIdentity(name) {
    const first = (name || '').trim().split(' ')[0];
    if ($('homeSub')) $('homeSub').textContent = homeDaypart();
    $('homeGreeting').textContent = first || 'أهلاً بك في وصلني';
    if ($('homeAvatar')) $('homeAvatar').textContent = first ? first[0] : 'و';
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
    } else if (S.markers[key].unbindTooltip) S.markers[key].unbindTooltip();
    return S.markers[key];
  }
  function clearMarker(key) {
    if (S.markers[key] && S.map) { S.map.removeLayer(S.markers[key]); delete S.markers[key]; }
    else if (S.markers[key]) delete S.markers[key];
    if (S.smooth[key]) { S.smooth[key].remove(); delete S.smooth[key]; }
  }
  /* ارتفاع البطاقة السفلية فعلياً — حتى لا تختبئ العلامات والمسار خلفها */
  function sheetHeight() {
    return sheetVisibleHeight();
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
    vehicleType = T.classVehicleType ? T.classVehicleType(vehicleType) : vehicleType; // بصنف التسجيل
    if (!S.map || typeof L === 'undefined') return null;
    if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') { clearMarker(key); return null; }
    if (!S.smooth[key]) {
      S.smooth[key] = T.createSmoothMarker(S.map, [loc.lat, loc.lng],
        T.vehicleMapIcon(true, vehicleType), { heading: heading ?? undefined,
          onMove: (cur) => { if (key === 'driver') renderRideRouteTrim(cur); else if (key === 'orderDriver') renderOrderRouteTrim(cur); } });
      S.smooth[key].vehicleType = vehicleType;
      if (label) S.smooth[key].bindTooltip(label, {
        permanent: true, direction: 'top', offset: [0, -30], className: 'map-label',
      });
    } else {
      if (S.smooth[key].vehicleType !== vehicleType) {
        S.smooth[key].setIcon(T.vehicleMapIcon(true, vehicleType));
        S.smooth[key].vehicleType = vehicleType;
      }
      if (!label && S.smooth[key].marker && S.smooth[key].marker.unbindTooltip) {
        S.smooth[key].marker.unbindTooltip();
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
  /* v147: مرحلة المقصد الحالية فقط خطاً ودبوساً عند الزبون */
  function rideCurrentStop(ride) {
    const stops = [{ ...ride.to, label: ride.to2 ? 'المقصد الأول' : 'الوجهة', key: 'to' }];
    if (ride.to2) stops.push({ ...ride.to2, label: 'المقصد الثاني', key: 'to2' });
    if (ride.roundTrip) stops.push({ ...ride.from, label: 'مرجع لنقطة الانطلاق', key: 'from' });
    return stops[Math.min(Number(ride.stopStage) || 0, stops.length - 1)];
  }
  async function drawRideLiveRoute(force = false) {
    const ride = S.ride;
    if (!ride || !S.driverLoc || !['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      clearMarker('rideLiveRoute'); clearMarker('rideLiveCase'); return;
    }
    const now = Date.now();
    if (!force && now - rideRouteThrottle < 9000) return;
    rideRouteThrottle = now;
    const target = ride.status === 'in_progress' ? rideCurrentStop(ride) : ride.from;
    const seq = ++rideRouteSeq;
    const r = await T.route(S.driverLoc, target);
    if (seq !== rideRouteSeq || !S.ride || S.ride.id !== ride.id || !r) return;
    S.rideRouteCoords = r.coords; S.rideRouteEstimated = r.estimated;
    renderRideRouteTrim(S.smooth.driver ? S.smooth.driver.getLatLng() : S.driverLoc);
    if (S.smooth.driver) S.smooth.driver.marker.bringToFront();
  }
  let rideTrimAt = 0;
  function renderRideRouteTrim(loc) {
    if (!S.map || !S.rideRouteCoords || !loc) return;
    const now = Date.now(); if (now - rideTrimAt < 250) return; rideTrimAt = now;
    clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
    S.markers.rideLiveRoute = T.gradientRouteLayer(T.remainingRouteCoords(S.rideRouteCoords, loc), { estimated: S.rideRouteEstimated }).addTo(S.map);
    if (S.smooth.driver) S.smooth.driver.marker.bringToFront();
  }
  function drawRoute() {
    if (!S.map || typeof L === 'undefined') return;
    if (S.markers.route) { S.map.removeLayer(S.markers.route); delete S.markers.route; }
    if (S.markers.routeCase) { S.map.removeLayer(S.markers.routeCase); delete S.markers.routeCase; }
    /* v138: أثناء اختيار أي نقطة يبقى خط المسار المؤكد ظاهراً ثابتاً
       مع باقي الدبابيس، ولا يختفي حتى يحدّد الزبون النقطة الجديدة */
    if (!S.routeInfo || !S.from || !S.to) return;
    const coords = S.routeInfo.coords;
    S.markers.route = T.gradientRouteLayer(coords, { estimated: S.routeInfo.estimated }).addTo(S.map);
    if (!S.picking) fitVisible(coords);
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
          T.vehicleMapIcon(false, d),
          { heading: typeof d.heading === 'number' ? d.heading : undefined, zIndexOffset: 300 });
        S.nearbySmooth.set(d.id, sm);
      } else {
        sm.moveTo({ lat: d.lat, lng: d.lng }, typeof d.heading === 'number' ? d.heading : undefined);
      }
    });
    S.nearbySmooth.forEach((sm, id) => {
      if (!seen.has(id)) { sm.remove(); S.nearbySmooth.delete(id); }
    });
    /* السيارات القريبة الحقيقية تظهر على الخريطة فقط، بلا أي عبارة
       عن عدد السائقين المتصلين في تطبيق الزبون (قرار المستخدم v43) */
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
    document.body.classList.add('customer-authed'); // v124: القائمة الجانبية بعد الدخول فقط
    S.favorites = Array.isArray(user.favorites) ? user.favorites : S.favorites;
    renderHomeIdentity(user.name);
    $('drawerName').textContent = user.name
      || (window.WassalniLang && window.WassalniLang.get() === 'en' ? 'Passenger' : 'راكب');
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
    try { localStorage.removeItem('wassalni-guest-destination'); } catch {}
    restoreCart();
    showHome();
    connectSocket();
    renderNearby();
    loadRecent(true); /* v175: رحلة جارية تُفتح بشاشتها مباشرة عند الرجوع */
    loadConfig();
    loadActiveOrder();
    loadCustomerPlus();
    renderPushGuide();
    renderHomeCart();
    /* لا طلب إذن عند الفتح ولا تحديد انطلاق تلقائياً: موقعي للعرض فقط
       إن كان الإذن ممنوحاً، والمبدأ لا يثبت إلا بتأكيد الزبون بالدبوس */
    T.geolocateIfGranted().then(async (p) => {
      if (!p) return;
      S.myLocation = { name: await T.reverseName(p.lat, p.lng), lat: p.lat, lng: p.lng };
      setMarker('me', [p.lat, p.lng], T.meIcon());
      renderHomeLocation();
    }).catch(() => {});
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
    document.body.classList.remove('customer-authed'); // v124: إخفاء القائمة قبل الدخول
    S.token = null; S.user = null; S.sessionExpiresAt = null;
    S.ride = null; S.order = null; S.activeOrder = null; S.cart = null;
    S.source = null; S.sources = []; S.sourcesLoaded = false;
    S.from = null; S.to = null; S.to2 = null; S.roundTrip = false; S.routeInfo = null; S.quotes = {};
    S.coupon = null; S.pendingCoupon = null; S.recent = []; S.favorites = [];
    S.deliveryPlace = null; S.nearby = []; S.driverLoc = null; S.orderDriverLoc = null;
    S.chatUnread = 0; S.orderChatUnread = 0; S.orderDismissedId = null;
    S.plus = null; S.plusError = null; S.shareInfo = null; S.cartChanges = [];
    try { localStorage.removeItem('wassalni-cart-v1'); } catch {}
    clearInterval(S.supportPoll);
    S.flags = { scheduled: false, intercity: false, shared: false }; S.fulfillment = 'delivery';
    ['activeRideSlot', 'activeOrderSlot', 'homeCartSlot', 'offersList',
      'searchRecentList', 'searchFavList',
      'searchResults', 'chatMessages'].forEach((id) => {
      const el = $(id); if (el) el.innerHTML = '';
    });
    ['loginPassword', 'regPassword', 'resetPassword', 'inputFrom', 'inputTo',
      'deliveryAddress', 'orderNote',
      'sourcesSearch', 'sourceSearch'].forEach((id) => {
      const el = $(id); if (el) el.value = '';
    });
    ['searchRecentSection', 'searchFavSection',
      'offersSection'].forEach((id) => { const el = $(id); if (el) el.classList.add('hidden'); });
    Object.keys(S.markers).slice().forEach(clearMarker);
    S.nearbySmooth.forEach((sm) => sm.remove()); S.nearbySmooth.clear();
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    closeDrawer(); closePanel();
    $('chatPanel').classList.remove('on');
    renderChatBadge(); renderOrderChatBadge(); renderFavorites();
    showStage('stageAuth');
  }
  /* ---------- سوكيت ---------- */
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    if (typeof io === 'undefined') return; // مكتبة السوكت لم تُحمَّل بعد
    S.socket = io();
    S.socket.on('connect', () => { if (S.token) S.socket.emit('register', { token: S.token }); });
    S.socket.on('drivers:nearby', (payload) => {
      S.nearby = Array.isArray(payload) ? payload : (payload.drivers || []);
      renderNearby();
    });
    T.onBanned(S.socket, logout);
    S.socket.on('auth:error', (p) => {
      if (!S.token) return; // بلا جلسة لا سوكيت ولا تطبيق — صفحة الدخول فقط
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
    S.socket.on('intercity:trip', () => window.dispatchEvent(new Event('wassalni:intercity-trip')));
    S.socket.on('notification:new', () => window.dispatchEvent(new Event('wassalni:notification')));
    S.socket.on('source:updated', (payload) => {
      // التاجر فعّل/أطفأ صنفاً أو عدّل متجره: ينعكس فوراً دون تحديث يدوي
      if (!payload) return;
      if (S.source && S.source.id === payload.sourceId
        && ['stageSource', 'stageCheckout'].includes(currentStage)) {
        refreshOpenSource();
      } else if (currentStage === 'stageSources'
        && (S.sourcesType === payload.type
          || (payload.type === 'market' && ['market', 'sweets', 'vegetables', 'pharmacy'].includes(S.sourcesType)))) {
        refreshSourcesList();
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
        const vt = S.order.driver; // أيقونة بصنف التسجيل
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
      setVehicleMarker('driver', S.driverLoc, S.ride.driver, null,
        typeof p.heading === 'number' ? p.heading : undefined);
      updateEta();
      drawRideLiveRoute();
      followVehicle(S.driverLoc);
    });
    S.socket.on('call:signal', (p) => voiceCall.handleSignal(p));
    S.socket.on('account:fraud-warning', (p) => { if (p && p.message) toast(p.message, 8000); refreshMe(); });
    S.socket.on('account:fraud-suspended', (p) => { if (p && p.error) toast(p.error, 9000); refreshMe(); });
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
  /* v138: أثناء اختيار أي نقطة (مبدأ/مقصد/مقصد ثانٍ) بالتحريك أو
     البحث تبقى باقي الدبابيس المؤكدة وخط المسار ظاهرة ثابتة في
     أماكنها (تكسي وتك تك)؛ النقطة الجاري تحديدها وحدها يمثلها
     دبوس الشخصية وسط الشاشة حتى التأكيد. */
  function showConfirmedPins() {
    if (!S.map) return;
    if (S.picking !== 'from' && S.from) setMarker('from', [S.from.lat, S.from.lng], T.originIcon());
    if (S.picking !== 'to' && S.to) setMarker('to', [S.to.lat, S.to.lng], T.destIcon());
    if (S.picking !== 'to2' && S.to2) setMarker('to2', [S.to2.lat, S.to2.lng], T.dest2Icon());
    if (S.routeInfo && S.from && S.to && !S.markers.route) drawRoute();
  }
  function showConfirmedOriginPin() { showConfirmedPins(); }
  /* v146: طلب جديد = خريطة نظيفة. علي صوّر خط ودبابيس الطلب
     السابق باقية عند بدء طلب جديد؛ تُمسح كلها ولا يبقى أثرها.
     لا تُستدعى أثناء اختيار نقطة من الطلب الحالي (v138 يبقى). */
  function clearTripMap() {
    routeSeq++;
    S.from = null; S.to = null; S.to2 = null; S.roundTrip = false;
    S.routeInfo = null; S.quotes = {};
    ['route', 'routeCase', 'from', 'to', 'to2',
      'rideLiveRoute', 'rideLiveCase', 'driver'].forEach(clearMarker);
    if ($('inputFrom')) $('inputFrom').value = '';
    if ($('inputTo')) $('inputTo').value = '';
  }
  function invalidateRoute() {
    routeSeq++;
    S.routeInfo = null;
    S.quotes = {};
    clearMarker('route'); clearMarker('routeCase');
    if (currentStage === 'stageOptions') renderQuotes();
  }
  function renderHomeLocation() {
    const txt = $('homeLocationText'); if (!txt) return;
    const shown = S.myLocation || S.from;
    if (shown && shown.name) {
      $('homeLocationLabel').textContent = 'موقعك الحالي';
      txt.textContent = shortAddress(shown.name, shown.name);
      $('homeLocationChange').textContent = 'تغيير الموقع';
    } else {
      $('homeLocationLabel').textContent = 'وصلني يخدمك في';
      txt.textContent = 'ذي قار، العراق';
      $('homeLocationChange').textContent = 'حدّد موقعي الحالي';
    }
  }
  function setFrom(place, move = true) {
    const changed = JSON.stringify(S.from) !== JSON.stringify(place);
    S.from = place;
    renderHomeLocation();
    $('inputFrom').value = place ? place.name : '';
    if (place) setMarker('from', [place.lat, place.lng], T.originIcon()); else clearMarker('from');
    /* تأكيد المبدأ يعيد علامة المقصد المحفوظة إن وُجدت (أُزيلت أثناء
       الاختيار) — ثم startPicking للمقصد يزيل المقصد والمسار ويبقي
       دبوس هذا المبدأ ثابتاً بموضعه الجديد أثناء التحديد (v115) */
    if (S.to && S.picking !== 'to') setMarker('to', [S.to.lat, S.to.lng], T.destIcon());
    if (S.to2 && S.picking !== 'to2') setMarker('to2', [S.to2.lat, S.to2.lng], T.dest2Icon());
    if (place && move && S.map) S.map.flyTo([place.lat, place.lng], Math.max(S.map.getZoom(), 14));
    if (changed) invalidateRoute();
    maybeRoute();
  }
  function setTo(place) {
    const changed = JSON.stringify(S.to) !== JSON.stringify(place);
    S.to = place;
    $('inputTo').value = place ? place.name : '';
    if (place) setMarker('to', [place.lat, place.lng], T.destIcon()); else clearMarker('to');
    /* تأكيد المقصد يبقي علامة المبدأ الثابتة كما هي أثناء الاختيار
       (v115)، فيظهر المسار الجديد وحده بعلامتيه الجديدتين */
    if (S.from && S.picking !== 'from') setMarker('from', [S.from.lat, S.from.lng], T.originIcon());
    if (S.to2 && S.picking !== 'to2') setMarker('to2', [S.to2.lat, S.to2.lng], T.dest2Icon());
    if (changed) invalidateRoute();
    maybeRoute();
  }
  function setTo2(place) {
    S.to2 = place;
    if (place) setMarker('to2', [place.lat, place.lng], T.dest2Icon());
    else clearMarker('to2');
    if (S.from) setMarker('from', [S.from.lat, S.from.lng], T.originIcon());
    if (S.to) setMarker('to', [S.to.lat, S.to.lng], T.destIcon());
    invalidateRoute(); maybeRoute(); renderTripExtra();
  }
  function renderTripExtra() {
    const row = $('tripExtraRow'); if (!row) return;
    row.classList.remove('hidden');
    /* v164: مرجع ومقصد ثانٍ لكل الفئات والتك تك */
    $('btnRoundTrip').classList.remove('hidden');
    /* v165: التك تك ما بيه تبريد — لا خيار تكييف له */
    if (S.service === 'tuktuk') S.rideOptions.ac = false;
    $('optAc').classList.toggle('hidden', S.service === 'tuktuk');
    const rt = $('btnRoundTrip');
    rt.classList.toggle('on', Boolean(S.roundTrip));
    rt.setAttribute('aria-pressed', String(Boolean(S.roundTrip)));
    $('secondDestLabel').textContent = S.to2
      ? 'مقصد ثانٍ ✓' : '+ مقصد ثانٍ';
    $('btnSecondDest').classList.toggle('on', Boolean(S.to2));
    $('btnRemoveSecondDest').classList.toggle('hidden', !S.to2);
    [['optQuiet','quiet'],['optAc','ac']].forEach(([id,k]) => {
      const el = $(id); if (!el) return;
      el.classList.toggle('on', Boolean(S.rideOptions[k]));
      el.setAttribute('aria-pressed', String(Boolean(S.rideOptions[k])));
    });
  }
  function rideOptionsLabel(o) {
    o = o || {};
    return [o.quiet ? 'سائق صامت' : null, o.ac ? 'تكييف' : null].filter(Boolean).join(' • ');
  }
  function stopLabel(ride) {
    const st = ride && ride.stopPause; if (!st) return '';
    if (st.state === 'active' && st.startedAt) {
      const sec = Math.max(0, Math.floor((Date.now() - st.startedAt) / 1000));
      const billable = Math.max(0, Math.ceil(sec / 60 - (st.freeMin ?? 3)));
      return `توقف جارٍ ${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')} — أول ٣ دقائق مجاناً ثم ${fmt(st.perMin || 100)}/دقيقة (حتى الآن ${fmt(billable * (st.perMin || 100))})`;
    }
    return st.totalFee > 0 ? `رسم توقف ${fmt(st.totalFee)} (${fmtNum(st.totalBillableMin || 0)} دقيقة بعد ٣ مجانية)` : '';
  }
  const stopRing = T.createStopRingtone();
  function renderStopRide(ride) {
    const btn = $('btnStopRide'); if (!btn) return;
    const show = ride && ride.status === 'in_progress' && ['taxi','tuktuk'].includes(ride.serviceType || 'taxi');
    const st = ride && ride.stopPause;
    const incoming = show && st && st.state === 'requested' && st.requestedBy === 'driver';
    const mine = show && st && st.state === 'requested' && st.requestedBy === 'passenger';
    btn.classList.toggle('hidden', !show || incoming);
    btn.textContent = st && st.state === 'active' ? 'إنهاء التوقف واستئناف الرحلة' : mine ? 'بانتظار قبول السائق — إلغاء طلب التوقف' : 'طلب توقف';
    if ($('btnStopAccept')) $('btnStopAccept').classList.toggle('hidden', !incoming);
    if ($('btnStopReject')) $('btnStopReject').classList.toggle('hidden', !incoming);
    if (incoming) stopRing.start(); else stopRing.stop();
    if ($('trackStop')) $('trackStop').textContent = incoming ? 'السائق يطلب التوقف — اقبل أو ارفض، والعدّاد لا يبدأ إلا بقبولك' : mine ? 'طلبت التوقف — بانتظار قبول السائق، والعدّاد لم يبدأ' : stopLabel(ride);
  }
  function emitStop(action) {
    if (!S.ride || !S.socket) return;
    S.socket.emit('ride:stop', { rideId: S.ride.id, action }, (ack) => {
      if (!ack || ack.ok === false) toast((ack && ack.error) || 'تعذّر التوقف');
      else if (ack.ride) onRideUpdate(ack.ride);
    });
  }
  let routeSeq = 0;
  async function maybeRoute() {
    if (!S.from || !S.to) { S.routeInfo = null; drawRoute(); return; }
    const from = { ...S.from }; const to = { ...S.to };
    const to2 = S.to2 ? { ...S.to2 } : null; const roundTrip = Boolean(S.roundTrip);
    const seq = ++routeSeq;
    const points = [from, to];
    if (to2) points.push(to2);
    if (roundTrip) points.push(from);
    const legInfos = [];
    for (let i = 0; i + 1 < points.length; i++) legInfos.push(await T.route(points[i], points[i + 1]));
    if (seq !== routeSeq
      || JSON.stringify(S.from) !== JSON.stringify(from)
      || JSON.stringify(S.to) !== JSON.stringify(to)
      || JSON.stringify(S.to2) !== JSON.stringify(to2)
      || Boolean(S.roundTrip) !== roundTrip) return;
    const info = {
      distanceKm: Math.round(legInfos.reduce((a, x) => a + x.distanceKm, 0) * 10) / 10,
      durationMin: Math.round(legInfos.reduce((a, x) => a + x.durationMin, 0)),
      coords: legInfos.flatMap((x) => x.coords),
      estimated: legInfos.some((x) => x.estimated),
      legs: legInfos.map((x) => ({ distanceKm: x.distanceKm, durationMin: x.durationMin })),
    };
    S.routeInfo = info;
    drawRoute();
    if ($('stageOptions').classList.contains('on')) loadQuotes();
  }
  async function goOptions() {
    if (!S.from) { toast('حدّد نقطة الانطلاق أولاً'); startPicking('from', 'stageOptions', true); return; }
    if (!S.to) { toast('اختر وجهتك أولاً'); startPicking('to', 'stageOptions', true); return; }
    /* بعد التأكيد تعود علامتا النقطتين الحاليتين فقط ويرسم drawRoute
       المسار الجديد وحده (يزيل أي خط قبله أولاً) (v80) */
    setMarker('from', [S.from.lat, S.from.lng], T.originIcon());
    setMarker('to', [S.to.lat, S.to.lng], T.destIcon());
    if (S.to2) setMarker('to2', [S.to2.lat, S.to2.lng], T.dest2Icon());
    renderTripExtra();
    showStage('stageOptions');
    if (!S.routeInfo) await maybeRoute();
    drawRoute();
    if (S.pendingCoupon) {
      S.pendingCoupon = null; loadQuotes();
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
  let leafletRetryTried = false;
  function ensureMapForPicking() {
    if (S.map) return true;
    initMap(); // إعادة محاولة: قد يكون Leaflet تأخر/فشل عند فتح الصفحة
    if (S.map) return true;
    if (!leafletRetryTried && typeof L === 'undefined') {
      leafletRetryTried = true;
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = '/vendor/leaflet.css';
      document.head.appendChild(css);
      const js = document.createElement('script');
      js.src = '/vendor/leaflet.js';
      js.onload = () => { initMap(); if (S.map && S.picking) { S.map.invalidateSize(); showConfirmedOriginPin(); updatePickAddr(true); } };
      js.onerror = () => { if (S.picking) $('pickAddr').textContent = 'تعذّر تحميل الخريطة — تحقق من اتصالك، أو اختر بالبحث'; };
      document.head.appendChild(js);
    }
    return Boolean(S.map);
  }
  function startPicking(field, returnStage = 'stageOptions', flow = false) {
    S.picking = field;
    S.pickReturn = returnStage;
    S.pickFlow = flow;
    /* v138: لا مسح لأي دبوس مؤكد ولا لخط المسار عند بدء الاختيار؛
       النقطة الجاري تحديدها وحدها تُزال علامتها الثابتة لأن دبوس
       الشخصية وسط الشاشة يمثلها حتى التأكيد */
    if (field === 'from' || field === 'to' || field === 'to2') clearMarker(field);
    document.body.classList.remove('map-hidden');
    document.body.classList.add('picking');
    document.documentElement.classList.remove('boot-home');
    $('homeScreen').classList.add('hidden');
    /* الدبوس يظهر فوراً فوق كل شيء حتى لو الخريطة لم تجهز بعد،
       وبدبوس النقطة نفسه: مبدأ برتقالي/مقصد فيروزي/ثانٍ كحلي */
    $('centerPin').innerHTML = '<span class="center-pin-label">حرّك الخريطة تحت الدبوس</span>'
      + T.glossyPinHtml(field === 'from' ? 'from' : field === 'to2' ? 'to2' : 'to');
    $('centerPin').classList.remove('hidden');
    $('pickBar').classList.remove('hidden');
    $('sheet').classList.add('hidden');
    const mapReady = ensureMapForPicking();
    /* باقي الدبابيس المؤكدة والخط ثابتة طوال التحديد (v138) */
    showConfirmedPins();
    if (S.map) setTimeout(() => S.map.invalidateSize(), 60);
    $('pickTitle').textContent = field === 'from' ? 'حدّد نقطة الانطلاق بالدبوس'
      : field === 'delivery' ? 'حدّد عنوان التوصيل بالدبوس'
      : field === 'to2' ? 'حدّد المقصد الثاني بالدبوس' : 'حدّد المقصد بالدبوس';
    $('btnPickConfirm').textContent = field === 'from' ? 'تأكيد نقطة الانطلاق'
      : field === 'delivery' ? 'تأكيد عنوان التوصيل'
      : field === 'to2' ? 'تأكيد المقصد الثاني' : 'تأكيد المقصد';
    $('btnPickCancel').textContent = field === 'delivery' ? 'إلغاء' : 'رجوع';
    const pickSearch = $('pickSearchInput');
    if (pickSearch) {
      pickSearch.value = '';
      pickSearch.placeholder = field === 'from' ? 'ابحث عن نقطة الانطلاق…'
        : field === 'delivery' ? 'ابحث عن عنوان التوصيل…' : 'ابحث عن المقصد…';
    }
    $('pickSearchResults').innerHTML = '';
    $('pickSearchResults').classList.add('hidden');
    $('btnPickSearchClear').classList.add('hidden');
    const target = field === 'from' ? (S.from || S.myLocation) : field === 'delivery' ? S.deliveryPlace : field === 'to2' ? (S.to2 || S.to) : S.to;
    if (target && typeof target.lat === 'number' && S.map) S.map.flyTo([target.lat, target.lng], 15);
    pickResolved = null;
    $('btnPickConfirm').disabled = !mapReady;
    $('pickAddr').textContent = mapReady ? 'جارٍ تحديد العنوان…' : 'جارٍ تحميل الخريطة… الدبوس جاهز، لحظة';
    renderPickFavRow();
    if (mapReady) updatePickAddr(true);
  }
  /* بحث حي داخل شريط الدبوس: يكتب الزبون فيتعرف البحث على الكلمات
     وتظهر نتائج فورية؛ اختيار نتيجة ينقل الدبوس إليها ويبقى التأكيد بيده */
  let pickSearchTimer = null;
  let pickSearchSeq = 0;
  function onPickSearchInput() {
    const input = $('pickSearchInput');
    const box = $('pickSearchResults');
    const q = input.value.trim();
    $('btnPickSearchClear').classList.toggle('hidden', !q);
    clearTimeout(pickSearchTimer);
    const seq = ++pickSearchSeq;
    if (q.length < 2) { box.innerHTML = ''; box.classList.add('hidden'); return; }
    box.classList.remove('hidden');
    box.innerHTML = '<div class="searching-note"><span class="spinner"></span>جارٍ البحث عن الأماكن…</div>';
    pickSearchTimer = setTimeout(async () => {
      const stillCurrent = () => seq === pickSearchSeq && S.picking
        && $('pickSearchInput').value.trim() === q;
      try {
        const near = S.map
          ? { lat: S.map.getCenter().lat, lng: S.map.getCenter().lng }
          : (S.from || { lat: 33.3152, lng: 44.3661 });
        const results = await T.searchPlaces(q, near);
        if (!stillCurrent()) return;
        if (!results.length) {
          box.innerHTML = '<div class="pick-search-empty">ما لقينا نتائج — حرّك الدبوس على الخريطة</div>';
          return;
        }
        box.innerHTML = results.map((r) => placeRow(r)).join('');
        bindPlaceRows(box, (place) => {
          if (!stillCurrent()) return;
          box.innerHTML = ''; box.classList.add('hidden');
          input.value = place.name;
          $('btnPickSearchClear').classList.remove('hidden');
          pickResolved = { name: place.name, lat: place.lat, lng: place.lng };
          $('pickAddr').textContent = place.name;
          $('pickAddr').classList.add('pick-addr-live');
          $('btnPickConfirm').disabled = false;
          if (S.map) S.map.flyTo([place.lat, place.lng], 15);
        });
      } catch {
        if (!stillCurrent()) return;
        box.innerHTML = '<div class="pick-search-empty">تعذّر البحث الآن — حرّك الدبوس على الخريطة</div>';
      }
    }, 350);
  }
  function stopPicking() {
    S.picking = null;
    document.body.classList.remove('picking');
    $('centerPin').classList.add('hidden');
    $('pickBar').classList.add('hidden');
    $('sheet').classList.remove('hidden');
    showStage(S.pickReturn && S.pickReturn !== 'stageSearch' ? S.pickReturn : 'stageOptions');
  }
  function updatePickAddr(now = false) {
    if (!S.map) return;
    clearTimeout(pickAddrTimer);
    const seq = ++pickSeq;
    const c0 = S.map.getCenter();
    pickResolved = { name: 'نقطة على الخريطة', lat: c0.lat, lng: c0.lng };
    $('btnPickConfirm').disabled = false; // التأكيد متاح فوراً، والاسم يصل حياً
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
    const favs = (S.favorites || []).map(normalizeFav);
    S.favorites = favs;
    $('searchFavSection').classList.toggle('hidden', !favs.length);
    $('searchFavList').innerHTML = favs.map((f) => placeRow(
      { name: `${favTitle(f)} — ${f.name}`, lat: f.lat, lng: f.lng }, FAV_KINDS[favKind(f)].icon)).join('');
    bindPlaceRows($('searchFavList'), (place) => {
      const f = favs.find((x) => x.lat === place.lat && x.lng === place.lng);
      setTo(f ? { name: f.name, lat: f.lat, lng: f.lng } : place);
      goOptions();
    });
    renderSearchQuickFav();
    renderCheckoutFavChips();
  }
  const ACTIVE_RIDE_STATUSES = ['scheduled', 'searching', 'awaiting_payment',
    'accepted', 'arriving', 'arrived', 'in_progress'];
  async function loadRecent(restoreOpen = false) {
    try {
      const data = await api('/api/me/history', { token: S.token });
      const rides = data.rides || [];
      const active = rides.find((r) => ACTIVE_RIDE_STATUSES.includes(r.status));
      /* v175: عند فتح التطبيق/الرجوع إليه تظهر الرحلة الجارية بشاشتها
         مباشرة، لا تختفي ولا تبقى لافتة فقط */
      if (active && restoreOpen) { S.rideBrowsing = false; onRideUpdate(active); }
      else if (active && !S.ride) { S.ride = active; renderActiveRideBanner(); }
      const seen = new Set(); S.recent = [];
      rides.forEach((r) => {
        if (r.to && r.to.name && !seen.has(r.to.name)) { seen.add(r.to.name); S.recent.push(r.to); }
      });
      S.recent = S.recent.slice(0, 4);
      /* وجهات سابقة داخل بحث التكسي فقط — لا قسم لها في الرئيسية */
      $('searchRecentSection').classList.toggle('hidden', !S.recent.length);
      $('searchRecentList').innerHTML = S.recent.map((p) => placeRow(p, 'history')).join('');
      bindPlaceRows($('searchRecentList'), (p) => { setTo(p); goOptions(); });
    } catch { /* السابق اختياري */ }
  }

  /* ---------- التسعير والفئات ---------- */
  function quoteCategories() {
    return S.service === 'tuktuk' ? ['tuktuk'] : T.TAXI_CATEGORIES;
  }
  let quoteSeq = 0;
  async function loadQuotes() {
    if (!S.routeInfo || !S.from || !S.to) { S.quotes = {}; renderQuotes(); return; }
    const seq = ++quoteSeq;
    const r = S.routeInfo;
    const from = { ...S.from }; const to = { ...S.to };
    const couponCode = S.coupon ? S.coupon.code : null;
    const isTuktuk = S.service === 'tuktuk';
    if (isTuktuk) S.category = 'tuktuk';
    else if (!T.TAXI_CATEGORIES.includes(S.category)) S.category = 'economy';
    $('optTitle').textContent = isTuktuk ? 'تك تك'
      : S.service === 'intercity' ? 'بين المحافظات — اختر فئة الرحلة' : 'اختر فئة الرحلة';
    const autoIntercity = !isTuktuk && r.distanceKm > 60;
    if (autoIntercity && !S.flags.intercity) {
      S.flags.intercity = true;
      if ($('flagIntercity')) $('flagIntercity').classList.add('on');
      const qEl = $('quickIntercity');
      if (qEl) qEl.classList.add('on');
    }
    $('optSub').textContent = S.service === 'intercity'
      ? 'تسعيرة بين المحافظات — سعر ثابت تعرفه قبل التأكيد'
      : autoIntercity
        ? 'مسافة طويلة — سعر ثابت تعرفه قبل التأكيد'
        : 'السعر ثابت — تدفع ما تراه هنا';
    renderTripExtra();
    $('optRouteSummary').innerHTML = `<span class="route-one" title="${esc(S.from.name || '')} ← ${esc(S.to.name || '')}">${esc(shortAddress(S.from.name, 'الانطلاق'))} ← ${esc(shortAddress(S.to.name, 'الوجهة'))}${S.to2 ? ' ← ' + esc(shortAddress(S.to2.name, 'مقصد ثانٍ')) : ''}${S.roundTrip ? ' ← مرجع' : ''} • <b>${fmtKm(r.distanceKm)}</b> • <b>${fmtNum(r.durationMin)} دقيقة</b>${r.estimated ? ' تقريبي' : ''}</span><button class="mini-btn" type="button" data-edit-pin="from" aria-label="تعديل الانطلاق">${icon('pin')} الانطلاق</button><button class="mini-btn" type="button" data-edit-pin="to" aria-label="تعديل المقصد">${icon('pin')} المقصد</button>`;
    $('optRouteSummary').querySelectorAll('[data-edit-pin]').forEach((el) => el.addEventListener('click', () => startPicking(el.dataset.editPin, 'stageOptions', true)));
    $('catList').innerHTML = quoteCategories().map((c) => `
      <button class="cat-card ${S.category === c ? 'on' : ''}" type="button" data-cat="${c}">
        <span class="check-badge">${icon('check')}</span>
        <span class="cat-info"><span class="cat-name">${T.CATEGORIES[c].name}</span></span>
        <span class="cat-price"><span class="amount">…</span></span>
      </button>`).join('');
    $('catList').querySelectorAll('[data-cat]').forEach((el) => {
      el.addEventListener('click', () => { S.category = el.dataset.cat; renderQuotes(); });
    });
    const intercity = !isTuktuk && (S.flags.intercity || r.distanceKm > 60);
    S.quotes = {};
    renderQuotes();
    try {
      const results = await Promise.all(quoteCategories().map((c) =>
        api('/api/quote', {
          method: 'POST',
          body: {
            from, to,
            to2: S.to2 ? { ...S.to2 } : undefined,
            roundTrip: Boolean(S.roundTrip),
            legs: r.legs,
            distanceKm: r.distanceKm, durationMin: r.durationMin, category: c,
            intercity, serviceType: isTuktuk ? 'tuktuk' : 'taxi',
            coupon: couponCode || undefined,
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
  function renderSurgeBanner(q) {
    const box = $('surgeBanner');
    if (!box) return;
    if (!q) { box.innerHTML = ''; return; }
    const surge = Number(q.surge || 1);
    const surgeAmount = q.surgeAmount ?? (q.breakdown && q.breakdown.surgeAmount) ?? 0;
    const dur = q.durationMin ?? (S.routeInfo && S.routeInfo.durationMin);
    const dist = q.distanceKm ?? (S.routeInfo && S.routeInfo.distanceKm);
    if (surge > 1 || surgeAmount > 0) {
      box.innerHTML = `<div class="banner banner-warn surge-banner">${icon('alert')}<div>
        <b>ذروة الآن (×${surge.toLocaleString('ar-IQ-u-nu-latn')}) — تشمل الأجرة زيادة ${fmt(surgeAmount)}</b>
      </div></div>`;
    } else {
      box.innerHTML = '';
    }
  }
  function renderQuotes() {
    document.querySelectorAll('#catList .cat-card').forEach((el) => {
      const c = el.dataset.cat;
      el.classList.toggle('on', S.category === c);
      const q = S.quotes[c];
      el.querySelector('.amount').textContent = q ? fmt(q.total) : '—';
    });
    const q = S.quotes[S.category];
    $('confirmPriceBox').classList.toggle('hidden', !q);
    $('confirmPrice').textContent = q ? fmt(q.total) : '';
    const peekName = $('optionsPeekName'); const peekSub = $('optionsPeekSub');
    if (peekName) peekName.textContent = (T.CATEGORIES[S.category] || {}).name || 'مشوارك';
    if (peekSub) peekSub.textContent = q ? fmt(q.total) : 'جارٍ حساب السعر…';
    renderSurgeBanner(q);
    $('btnConfirmRide').textContent = 'اطلب الآن';
    updatePayState();
  }
  function updatePayState() {
    if (S.payment === 'superqi' && !S.superQiEnabled) S.payment = 'cash';
    $('payCash').classList.toggle('on', S.payment === 'cash');
    $('payWallet').classList.toggle('on', S.payment === 'wallet');
    $('paySuperQi').classList.toggle('on', S.payment === 'superqi');
    $('paySuperQi').classList.toggle('pay-soon', !S.superQiEnabled);
    $('paySuperQi').setAttribute('aria-disabled', String(!S.superQiEnabled));
    if ($('payOnlineSub')) $('payOnlineSub').textContent = S.superQiEnabled
      ? 'سوبر كي وبطاقة عبر بوابة QiCard' : 'قيد التفعيل قريباً';
    const balance = S.user
      ? (typeof S.user.walletAvailable === 'number' ? S.user.walletAvailable : (S.user.wallet || 0)) : 0;
    $('walletBalanceNote').textContent = 'المتاح: ' + fmt(balance)
      + (S.user && S.user.walletReserved
        ? ` (محجوز ${fmt(S.user.walletReserved)} لطلبات/مشاوير جارية)` : '');
    const q = S.quotes[S.category];
    const payable = q ? q.total : 0;
    const insufficient = S.payment === 'wallet' && q && balance < payable;
    $('btnConfirmRide').disabled = !q || insufficient;
    if (insufficient) toast('رصيد المحفظة المتاح لا يكفي لهذه الرحلة — اختر الدفع نقداً');
  }
  async function applyCoupon() {
    if (!$('couponInput') || !$('btnCoupon')) return; /* v163: خيارات إضافية محذوفة */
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
      ${ride.to2 ? `<span class="route-line"><i class="rf-dot to"></i><b>مقصد ثانٍ: ${esc(shortAddress(ride.to2.name, 'المقصد الثاني'))}</b></span>` : ''}
      ${ride.roundTrip ? '<span class="route-line"><b>مرجع — رجوع لنقطة الانطلاق</b></span>' : ''}
      ${rideOptionsLabel(ride.options) ? `<span class="route-line"><b>${rideOptionsLabel(ride.options)}</b></span>` : ''}
      <span class="route-meta muted">${esc(meta)}${includeFare ? ` • <b class="route-fare">${fmt(ride.total)}</b>` : ''}</span>
    </span>`;
  }
  /* v114: إن انقطع السوكت (خلفية آيفون/نوم خادم/تبديل شبكة) لا نرفض
     الطلب فوراً برسالة ميتة: نعيد الاتصال وننتظر حتى ٧ ثوانٍ، فإن عاد
     مضى الطلب طبيعياً، وإن بقي منقطعاً ظهر سبب صادق محدد. */
  function ensureSocketConnected(timeoutMs = 7000) {
    if (S.socket && S.socket.connected) return Promise.resolve(true);
    connectSocket();
    if (!S.socket) return Promise.resolve(false);
    if (!S.socket.connected) S.socket.connect();
    return new Promise((resolve) => {
      let done = false;
      const finish = (ok) => {
        if (done) return; done = true;
        clearTimeout(timer);
        if (S.socket && S.socket.off) S.socket.off('connect', onConnect);
        resolve(ok);
      };
      const onConnect = () => finish(true);
      const timer = setTimeout(() => finish(Boolean(S.socket && S.socket.connected)), timeoutMs);
      S.socket.once('connect', onConnect);
    });
  }
  async function confirmRide() {
    if (!requireAccount('طلب المشوار')) return;
    /* v175: عنده رحلة جارية؟ افتحها بدل رسالة «لديك رحلة جارية» */
    if (S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)) { openRideScreen(S.ride); return; }
    if (!(await ensureSocketConnected())) {
      toast('تعذّر الاتصال بالخادم الآن — تحقق من الإنترنت وحاول مجدداً', 5200);
      return;
    }
    const scheduledAt = null; /* v163: لا جدولة من واجهة الطلب */
    const passengerFor = getPassengerFor('ride');
    if (passengerFor === undefined) return;
    const quoteNow = S.quotes[S.category];
    if (quoteNow && (Number(quoteNow.surge || 1) > 1 || (quoteNow.surgeAmount ?? 0) > 0)) {
      const sig = [S.from && S.from.name, S.to && S.to.name, S.category, quoteNow.total].join('|');
      if (S.surgeAck !== sig) {
        const okSurge = await T.confirmDialog(`تنبيه ذروة: أجرتك تشمل زيادة ذروة قدرها ${fmt(quoteNow.surgeAmount ?? (quoteNow.breakdown && quoteNow.breakdown.surgeAmount) ?? 0)} (×${Number(quoteNow.surge || 1).toLocaleString('ar-IQ-u-nu-latn')}). المجموع الثابت ${fmt(quoteNow.total)}. هل تطلب الآن؟`);
        if (!okSurge) return;
        S.surgeAck = sig;
      }
    }
    const btn = $('btnConfirmRide');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> جارٍ إرسال الطلب…';
    const payload = {
      from: S.from, to: S.to,
      to2: S.to2 ? S.to2 : undefined,
      roundTrip: Boolean(S.roundTrip),
      legs: S.routeInfo.legs,
      category: S.category, payment: S.payment,
      coupon: S.coupon ? S.coupon.code : undefined,
      distanceKm: S.routeInfo.distanceKm, durationMin: S.routeInfo.durationMin,
      intercity: S.service !== 'tuktuk' && (S.flags.intercity || S.routeInfo.distanceKm > 60),
      serviceType: S.service === 'tuktuk' ? 'tuktuk' : 'taxi',
      scheduledAt,
      passengerFor, shared: S.service !== 'tuktuk' && Boolean(S.flags.shared), options: { ...S.rideOptions, ac: S.service === 'tuktuk' ? false : Boolean(S.rideOptions.ac) }, /* v165 لا تكييف للتك تك */
    };
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; btn.disabled = false; renderQuotes(); toast('تأخر رد الخادم، حاول مرة أخرى'); }
    }, 12000);
    S.socket.emit('ride:request', payload, (ack) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      btn.disabled = false; renderQuotes();
      if (!ack || ack.ok === false) {
        if (ack && /رحلة جارية/.test(ack.error || '')) { loadRecent(true); return; }
        toast((ack && ack.error) || 'تعذّر إنشاء الرحلة'); return;
      }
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
    const bar = $('trackProgressBar');
    if (bar) bar.style.width = `${Math.max(4, (Math.max(0, idx) / (STEP_DEFS.length - 1)) * 100)}%`;
    $('trackSteps').innerHTML = STEP_DEFS.map(([s, label, ic], i) => `
      <div class="step ${i < idx ? 'done' : i === idx ? 'now' : ''}">
        <span class="step-dot">${icon(i < idx ? 'check' : ic)}</span>${label}
      </div>`).join('');
  }
  let etaTimer = null;
  async function updateEta() {
    const ride = S.ride;
    if (!ride || !S.driverLoc) return;
    const target = ride.status === 'in_progress' ? rideCurrentStop(ride) : ride.from;
    const straight = typeof ride.routeDistanceKm === 'number'
      ? ride.routeDistanceKm : T.haversineKm(S.driverLoc, target) * 1.35;
    const etaMin = typeof S.etaMin === 'number'
      ? Math.max(1, Math.round(S.etaMin))
      : Math.max(1, Math.round(straight * 1.35 / 30 * 60));
    const label = ride.status === 'in_progress' ? 'الوصول المتوقع' : 'وصول السائق';
    $('trackStatusSub').textContent = ride.status === 'arrived'
      ? 'السائق بانتظارك عند نقطة الانطلاق'
      : `${label}: نحو ${fmtNum(etaMin)} ${etaMin === 1 ? 'دقيقة' : 'دقائق'} • ${fmtKm(straight)}`;
    clearTimeout(etaTimer);
    if (typeof S.etaMin === 'number') return;
    etaTimer = setTimeout(async () => {
      if (!S.ride || S.ride.id !== ride.id || !S.driverLoc) return;
      const r = await T.route(S.driverLoc, target);
      if (!S.ride || S.ride.id !== ride.id) return;
      $('trackStatusSub').textContent = ride.status === 'arrived'
        ? 'السائق بانتظارك عند نقطة الانطلاق'
        : `${label}: نحو ${fmtNum(Math.max(1, r.durationMin))} دقائق • ${fmtKm(r.distanceKm)}`;
    }, 600);
  }
  function onRideUpdate(ride) {
    const prevStatus = S.ride && S.ride.id === ride.id ? S.ride.status : null;
    /* v176: يتصفح الرئيسية أثناء رحلته — التحديثات الحية لا تسحبه
       لشاشة الرحلة؛ تتحدث اللافتة والبيانات فقط حتى يرجع بنفسه.
       الانتهاء/الإلغاء/لا سائق تظهر كالمعتاد. */
    if (S.rideBrowsing && ACTIVE_RIDE_STATUSES.includes(ride.status)) {
      S.ride = ride;
      if (typeof ride.etaMin === 'number') S.etaMin = ride.etaMin;
      if (ride.driver && typeof ride.driver.lat === 'number') {
        S.driverLoc = { lat: ride.driver.lat, lng: ride.driver.lng };
      }
      renderActiveRideBanner();
      if (prevStatus !== ride.status && ride.status === 'arrived') { toast('سائقك وصل إلى نقطة الانطلاق'); T.beep(2); }
      else if (prevStatus !== ride.status && ride.status === 'accepted') toast('قبل سائق رحلتك — ادخل تكسي لمتابعته');
      return;
    }
    if (!ACTIVE_RIDE_STATUSES.includes(ride.status)) S.rideBrowsing = false;
    S.ride = ride;
    renderActiveRideBanner();
    if (typeof ride.etaMin === 'number') S.etaMin = ride.etaMin;
    if (ride.driver && typeof ride.driver.lat === 'number'
      && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      S.driverLoc = { lat: ride.driver.lat, lng: ride.driver.lng };
      setVehicleMarker('driver', S.driverLoc, ride.driver, null,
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
      case 'pending_confirmation':
      case 'searching':
        clearMarker('driver'); clearMarker('rideLiveRoute'); clearMarker('rideLiveCase');
        S.driverLoc = null;
        $('searchingSummary').innerHTML = rideSummaryHtml(ride);
        $('searchingText').textContent = ride.status === 'pending_confirmation'
          ? 'طلب نقل الأثاث بانتظار تأكيد الإدارة والسعر النهائي قبل البحث عن سيارة حمل'
          : ride.sharedRequested && !ride.coPassenger
            ? 'نبحث عن سائق وشريك متوافق — إن لم يوجد شريك يبقى مشوارك فردياً بالسعر العادي'
            : ride.coPassenger ? 'وُجد شريك لرحلتك الجماعية وطُبق خصم المشاركة — نبحث عن سائق'
            : ride.serviceType === 'intercity'
              ? 'أرسلنا حجز كرسيك إلى سائق السيارة — بانتظار قبوله، وكرسيك محجوز لك الآن'
              : 'نرسل طلبك إلى أقرب سائق متاح قربك الآن';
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
          arrived: 'سائقك وصل',
          in_progress: (ride.to2 || ride.roundTrip) ? 'رحلتك جارية — إلى ' + rideCurrentStop(ride).label : 'رحلتك جارية، طريق السلامة',
        }[ride.status];
        $('driverAvatar').outerHTML = T.driverAvatarHtml({ name: d.name || ride.driverName, photoUrl: d.photoUrl }).replace('class="avatar', 'id="driverAvatar" class="avatar');
        $('driverName').textContent = d.name || ride.driverName || 'السائق';
        $('driverRating').innerHTML = T.ratingText(d.rating);
        $('driverCar').textContent = [
          d.vehicleType ? T.vehicleLabel(d) : null,
          d.car || T.CATEGORIES[ride.category]?.name,
          d.color,
        ].filter(Boolean).join(' • ');
        $('driverPlate').outerHTML = `<span id="driverPlate">${T.plateHtml(d.plate, d.vehicleType) || ''}</span>`;
        /* v150: بطاقة السائق تظهر ببيانات حقيقية فقط، والأجرة بلا شرطة */
        $('trackDriverCard').classList.remove('hidden');
        const hasFare = typeof ride.total === 'number' && ride.total > 0;
        $('trackFareBox').classList.toggle('hidden', !hasFare);
        $('trackFare').textContent = hasFare ? fmt(ride.total) : '';
        const call = $('btnCallDriver');
        if (d.phone) { call.href = 'tel:' + d.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
        else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
        $('trackPassengerNote').innerHTML = passengerNoteHtml(ride.passengerFor, 'ride')
          + (rideOptionsLabel(ride.options) ? `<div class="small muted">${rideOptionsLabel(ride.options)}</div>` : '');
        renderStopRide(ride);
        clearInterval(S.stopTimer);
        if (ride.status === 'in_progress') S.stopTimer = setInterval(() => renderStopRide(S.ride), 1000);
        $('sheetPeekName').textContent = d.name || ride.driverName || 'السائق';
        $('sheetPeekSub').textContent = [d.plate,
          fmt(ride.total)].filter(Boolean).join(' • ');
        renderTrackCancelCount();
        if (S.shareInfo && S.shareInfo.rideId !== ride.id) S.shareInfo = null;
        renderShareBox();
        $('btnCancelRide').classList.toggle('hidden', ride.status === 'in_progress');
        renderSteps(ride.status);
        if (prevStatus !== ride.status) {
          if (ride.status === 'arrived') { toast('سائقك وصل إلى نقطة الانطلاق'); T.beep(2); }
          if (ride.status === 'accepted') toast('قبل سائق رحلتك، تابع موقعه على الخريطة');
        }
        if (ride.status === 'in_progress') {
          const cur = rideCurrentStop(ride);
          clearMarker('from'); clearMarker('to'); clearMarker('to2');
          setMarker(cur.key, [cur.lat, cur.lng],
            cur.key === 'to2' ? T.dest2Icon() : cur.key === 'from' ? T.originIcon() : T.destIcon());
        } else {
          /* v174: قبل بدء الرحلة خط السائق للمبدأ فقط، بلا دبوس/خط مقصد */
          if (ride.from) setMarker('from', [ride.from.lat, ride.from.lng], T.originIcon());
          clearMarker('to'); clearMarker('to2');
        }
        clearMarker('route'); clearMarker('routeCase'); // لا خط مقصد ثابت فوق الخط الحي
        showStage('stageTracking');
        updateEta();
        drawRideLiveRoute(true);
        if (S.driverLoc && ride.from && prevStatus !== ride.status) {
          const tgt = ride.status === 'in_progress' ? rideCurrentStop(ride) : ride.from;
          const pts = [[S.driverLoc.lat, S.driverLoc.lng], [tgt.lat, tgt.lng]];
          fitVisible(pts);
        }
        break;
      }
      case 'completed': {
        if (S.doneRideId === ride.id) break;
        S.doneRideId = ride.id;
        clearTripMap(); // v146: لا خط ولا دبابيس تبقى بعد انتهاء الرحلة
        $('doneFare').textContent = fmt(ride.total);
        $('doneDriverName').textContent = (ride.driver && ride.driver.name) || ride.driverName || 'السائق';
        $('donePayNote').textContent = ride.payment === 'wallet'
          ? 'خُصمت الأجرة من محفظتك. شكراً لركوبك معنا.'
          : ride.payment === 'superqi'
            ? 'دُفعت الأجرة بسوبر كي. شكراً لركوبك معنا.'
            : 'ادفع الأجرة نقداً للسائق. شكراً لركوبك معنا.';
        const f = ride.fare || {};
        $('doneDetails').innerHTML = [
          `<div class="done-line" title="${esc(ride.from.name || '')} ← ${esc(ride.to.name || '')}">${esc(shortAddress(ride.from.name, 'نقطة الانطلاق'))} ← ${esc(shortAddress(ride.to.name, 'الوجهة'))}${ride.to2 ? ' ← ' + esc(shortAddress(ride.to2.name, 'مقصد ثانٍ')) : ''}${ride.roundTrip ? ' ← مرجع' : ''}</div>`,
          `<div class="done-line muted">${esc(T.CATEGORIES[ride.category]?.name || ride.category)} • ${fmtKm(ride.distanceKm)} • ${esc(T.paymentLabel(ride.payment))}${f.discount ? ' • خصم <span class="disc">−' + fmt(f.discount) + '</span>' : ''}${ride.passengerFor && ride.passengerFor.name ? ' • الراكب: ' + esc(ride.passengerFor.name) : ''}${rideOptionsLabel(ride.options) ? ' • ' + rideOptionsLabel(ride.options) : ''}${stopLabel(ride) ? ' • ' + stopLabel(ride) : ''}</div>`,
        ].join('');
        S.rating = 0; S.rateReasons = new Set(); renderRateStars(); renderRateReasons();
        $('rateReplySlot').innerHTML = '';
        loadCustomerPlus(true);
        $('rateComment').value = '';
        showStage('stageDone');
        refreshMe(); loadRecent();
        break;
      }
      case 'cancelled':
        clearTripMap(); // v146: لا أثر للطلب الملغي على الخريطة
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
  /* عدّاد الإلغاءات المحسوبة: بعد قبول السائق فقط (v41) */
  function renderTrackCancelCount() {
    const el = $('trackCancelCount');
    if (!el) return;
    const u = S.user || {};
    const max = Number(u.postAcceptCancelMax) || 0;
    if (!max || !S.ride || !['accepted', 'arriving', 'arrived'].includes(S.ride.status)) {
      el.textContent = ''; el.classList.remove('warn'); return;
    }
    const count = Number(u.postAcceptCancelCount) || 0;
    const hours = Number(u.passengerCancelSuspendHours) || 1;
    el.textContent = `إلغاءاتك بعد قبول السائق: ${fmtNum(count)} من ${fmtNum(max)}`
      + ` — عند بلوغ ${fmtNum(max)} يُحظر حسابك ${fmtNum(hours)} ساعة`;
    el.classList.toggle('warn', count >= max - 1);
  }
  async function cancelRide() {
    if (!S.ride) return;
    const afterAcceptance = ['accepted', 'arriving', 'arrived'].includes(S.ride.status);
    let message = 'هل تريد إلغاء هذه الرحلة؟';
    if (afterAcceptance) {
      const u = S.user || {};
      const max = Number(u.postAcceptCancelMax) || 10;
      const next = (Number(u.postAcceptCancelCount) || 0) + 1;
      const hours = Number(u.passengerCancelSuspendHours) || 1;
      message = next >= max
        ? `تنبيه: هذا إلغاؤك رقم ${fmtNum(next)} من ${fmtNum(max)} بعد قبول السائق، وسيُحظر حسابك ${fmtNum(hours)} ساعة. هل تريد إلغاء هذه الرحلة؟`
        : `السائق قبل رحلتك، فسيُحسب هذا الإلغاء (${fmtNum(next)} من ${fmtNum(max)}). عند بلوغ ${fmtNum(max)} يُحظر حسابك ${fmtNum(hours)} ساعة. هل تريد إلغاء هذه الرحلة؟`;
    } else {
      message = 'هل تريد إلغاء هذه الرحلة؟ إلغاؤك قبل قبول سائق لا يُحسب عليك ولا يسبب حظراً.';
    }
    if (!await T.confirmDialog(message)) return;
    S.socket.emit('ride:cancel', { rideId: S.ride.id }, (res) => {
      const c = res && res.cancellation;
      if (c && c.counted && c.action !== 'suspended' && c.action !== 'warning') {
        toast(`سُجّل الإلغاء بعد قبول السائق: ${fmtNum(c.count)} من ${fmtNum(c.max)}`, 6000);
      }
      refreshMe();
    });
  }
  function resetToHome() {
    S.ride = null; S.chatUnread = 0; renderChatBadge();
    S.shareInfo = null; renderShareBox();
    $('btnSkipRate').textContent = 'تخطي';
    $('btnSubmitRate').classList.remove('hidden');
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
      el.addEventListener('click', () => { S.rating = Number(el.dataset.star); renderRateStars(); renderRateReasons(); });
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
    const btn = $('btnShareRide');
    btn.disabled = true;
    try {
      const data = await api(`/api/rides/${encodeURIComponent(S.ride.id)}/share`,
        { method: 'POST', token: S.token });
      if (!data.url) throw new Error('تعذّر إنشاء رابط التتبع الحي الآن');
      S.shareInfo = { rideId: S.ride.id, url: data.url, expiresAt: data.expiresAt || null };
      renderShareBox();
      $('shareLiveBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const res = await T.shareText('تتبع مشواري — وصلني',
        `تابع مشواري لحظة بلحظة من هذا الرابط: ${data.url}`);
      if (res === 'copied') toast('نُسخ رابط التتبع الحي، الصقه لمن تريد');
      else if (res === 'shared') toast('شُورك رابط التتبع الحي');
    } catch (e) {
      toast(e.message + ' — يمكنك مشاركة تفاصيل المشوار نصياً بدلاً من ذلك', 6000);
      shareRideText();
    } finally { btn.disabled = false; }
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
  function openDrawer() { if (!S.user) return; $('drawer').classList.add('on'); $('drawerOverlay').classList.add('on'); }
  function closeDrawer() { $('drawer').classList.remove('on'); $('drawerOverlay').classList.remove('on'); }
  function closePanel() { $('panel').classList.remove('on'); }
  function openPanel(title, render, compact = false) {
    closeDrawer();
    $('panel').classList.toggle('panel-compact', compact);
    $('panelTitle').textContent = title;
    $('panelBody').innerHTML = T.skeleton(4);
    $('panel').classList.add('on');
    render($('panelBody'));
  }
  function rideHistoryRow(r) {
    return `<div class="list-row order-history-main" style="cursor:default">
      <span class="row-ic">${icon('car')}</span>
      <span class="row-main"><span class="row-title">${esc(r.from?.name || '—')} ← ${esc(r.to?.name || '—')}</span>
      <span class="row-sub">${fmtDateTime(r.createdAt)} • ${T.CATEGORIES[r.category]?.name || r.category || ''}${r.driverName ? ' • ' + esc(r.driverName) : ''}</span></span>
      <span class="row-end"><b class="num">${fmt(r.total)}</b><span class="status-pill st-${esc(r.status)}"><i></i>${T.statusLabel(r.status)}</span></span>
    </div>`;
  }

  /* v127: محفظة الزبون الاحترافية — رصيد واضح وشحن «قريباً» معطّل بصدق */
  function walletPanelHtml(list, txError) {
    const typeLabel = { topup: 'شحن محفظة', ride: 'أجرة رحلة', order: 'طلب توصيل', refund: 'استرداد', adjust: 'تعديل من الإدارة', bonus: 'مكافأة' };
    const typeIcon = { topup: 'plus', ride: 'car', order: 'bag', refund: 'refresh', adjust: 'sliders', bonus: 'star' };
    const reserved = S.user.walletReserved || 0;
    const available = S.user.walletAvailable ?? S.user.wallet ?? 0;
    return `
      <section class="wallet-pro">
        <div class="wallet-hero">
          <div class="wallet-hero-top"><span class="lbl">${icon('wallet')} رصيد محفظتك</span><span class="wallet-hero-badge">${icon('shield')} وصلني</span></div>
          <div class="amount">${fmt(S.user.wallet || 0)}</div>
          <div class="wallet-balance-meta">
            <span>${icon('check')} المتاح <b>${fmt(available)}</b></span>
            ${reserved ? `<span>${icon('clock')} محجوز <b>${fmt(reserved)}</b></span>` : ''}
          </div>
        </div>
        <div class="card wallet-topup-card">
          <span class="wallet-topup-ic">${icon('plus')}</span>
          <span class="wallet-topup-main"><b>شحن المحفظة</b><small>الشحن الحالي عبر إدارة وصلني.</small></span>
          <button class="wallet-topup-btn" type="button" disabled aria-disabled="true" data-wallet-topup-soon>${icon('plus')} شحن المحفظة <span class="wallet-soon">قريباً</span></button>
        </div>
        <div class="card wallet-card"><h3>سجل المعاملات</h3>
        ${list.length ? list.map((t) => `
          <div class="list-row tx-row" style="cursor:default">
            <span class="row-ic tx-ic tone-${esc(t.type || 'adjust')}">${icon(typeIcon[t.type] || (Number(t.amount) >= 0 ? 'plus' : 'wallet'))}</span>
            <span class="row-main"><span class="row-title">${esc(t.reason || typeLabel[t.type] || 'معاملة')}</span>
            <span class="row-sub">${fmtDateTime(t.createdAt)}</span></span>
            <span class="tx-amount ${Number(t.amount) >= 0 ? 'plus' : 'minus'}">${Number(t.amount) >= 0 ? '+' : '−'}${fmt(Math.abs(t.amount))}</span>
          </div>`).join('')
          : txError
            ? T.emptyState('alert', 'تعذّر تحميل سجل المعاملات', 'هذا لا يعني أنه فارغ — حاول مجدداً بعد قليل.')
            : T.emptyState('wallet', 'لا معاملات بعد', 'أي شحن أو خصم أجرة من محفظتك سيظهر هنا فور حدوثه.')}
        </div>
      </section>`;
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
        <p class="muted small" style="line-height:1.7">قبل الركوب تأكد من لوحة السيارة واسم السائق كما يظهران في التطبيق، وشارك تفاصيل رحلتك مع من تثق به من زر «أمان ومشاركة» أثناء الرحلة.</p>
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
      } catch (e) { body.innerHTML = `<section class="orders-pro"><div class="card orders-empty-card">${T.emptyState('alert', 'تعذّر تحميل طلباتك', e.message)}</div></section>`; }
    },
    async history(body) {
      try {
        const data = await api('/api/me/history', { token: S.token });
        const rides = data.rides || [];
        body.innerHTML = rides.length
          ? `<div class="card">${rides.map(rideHistoryRow).join('')}</div>`
          : `<div class="card">${T.emptyState('history', 'لا رحلات بعد', 'عندما تكمل أول مشوار معنا ستجده هنا بتفاصيله وسعره.')}</div>`;
      } catch (e) { body.innerHTML = `<section class="orders-pro rides-pro"><div class="card orders-empty-card">${T.emptyState('alert', 'تعذّر تحميل رحلاتك', e.message)}</div></section>`; }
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
        body.innerHTML = walletPanelHtml(list, tx.__error);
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
    const clean = (next || []).map(normalizeFav)
      .filter((f) => f.name && typeof f.lat === 'number' && typeof f.lng === 'number')
      .slice(0, 20);
    if ((next || []).length > 20) toast('الحد الأقصى 20 مكاناً محفوظاً', 5200);
    try {
      const data = await api('/api/me/favorites', { method: 'PUT', body: { favorites: clean }, token: S.token });
      S.favorites = (data.favorites || (data.user && data.user.favorites) || clean).map(normalizeFav);
      if (S.plus) S.plus.favorites = S.favorites;
    } catch (e) {
      toast(e.message, 5200);
      return false;
    }
    if (S.user) { S.user.favorites = S.favorites; saveSession(); }
    renderFavorites();
    return true;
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
  window.addEventListener('wassalni:tuktuk', () => selectService('tuktuk'));
  let lastSelectService = { svc: '', at: 0 };
  function selectService(svc) {
    const now = Date.now();
    if (lastSelectService.svc === svc && now - lastSelectService.at < 700) return;
    lastSelectService = { svc, at: now };
    document.querySelectorAll('[data-service]').forEach((el) =>
      el.classList.toggle('on', el.dataset.service === svc));
    if (['restaurant', 'market', 'sweets', 'vegetables', 'pharmacy'].includes(svc)) {
      S.service = svc;
      openSources(svc);
      return;
    }
    if (svc === 'intercity') { S.service = 'intercity'; openIntercity(); return; }
    /* تكسي / تك تك: الخريطة والدبوس مباشرة مثل التكسي تماماً */
    S.service = svc === 'tuktuk' ? 'tuktuk' : 'taxi';
    /* v176: عنده رحلة جارية ودخل تكسي/تك تك؟ ترجع شاشة رحلته موجودة */
    if (S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)) { openRideScreen(S.ride); return; }
    S.category = svc === 'tuktuk' ? 'tuktuk'
      : T.TAXI_CATEGORIES.includes(S.category) ? S.category : 'economy';
    setFlag('intercity', false);
    setFlag('shared', false);
    clearTripMap(); // v146: طلب جديد يبدأ بخريطة نظيفة بلا خط سابق
    // الدبوس المركزي يظهر فوراً: حرّك الخريطة تحته لتحديد الانطلاق ثم المقصد
    startPicking('from', 'stageOptions', true); // فوراً بلا تأخير: الدبوس أول ما يراه الزبون
  }


  /* ---------- بين المحافظات v93: مبدأ/مقصد وسيارات حقيقية بكراسي 1-4 ----------
     مستطيل أعلى الشاشة بحقلَي مبدأ ومقصد ودبوس GPS بجانب المبدأ، وبحث مقصد
     حقيقي (بغداد وغيرها). السيارات رحلات سائقين حقيقيين أعلنوها بأنفسهم:
     مجسم سيارة صالون مرسوم متحرك وكراسي مرقمة 1-4، الأحمر محجوز (يعلّمه
     السائق أو زبون قبلك) والأخضر فارغ. لا سيارات وهمية أبداً. */
  const IC = { from: null, to: null, trips: [], selected: {}, timers: {}, payment: 'cash', carSeq: 0, contact: null,
    destFilter: '', alerts: [] };
  /* v104 نموذج 3 للزبون: رقائق «وين رايح؟» تصفّي الخطوط الحقيقية حسب المقصد */
  const IC_DESTS = ['', 'كربلاء', 'النجف', 'بغداد', 'البصرة'];
  /* مجسم سيارة بين المحافظات v95: صورة السيارة الكحلية مكشوفة السقف
     بكراسي بيضاء التي اختارها صاحب المنصة بنفسه، مضمّنة base64 في
     ic-car-art.js، وفوق كراسيها البيضاء طبقة تفاعلية شفافة بمحاذاة
     دقيقة: أخضر فارغ، أحمر محجوز واختيارك أحمر نابض، وكرسي السائق بمقوده
     ظاهر في الصورة. عند غياب سيارات معلنة تظهر الصورة بكراسٍ خضراء
     معطّلة بلا حجز وبلا أي سائق أو سيارة وهمية. */
  /* v96: اسم ورقم التثبيت — يُملآن من حساب الزبون ويبقيان قابلين للتعديل */
  function icContact() {
    if (!IC.contact) {
      IC.contact = { name: (S.user && S.user.name) || '', phone: (S.user && S.user.phone) || '' };
    }
    return IC.contact;
  }
  function icNormPhone(v) {
    let d = String(v || '').replace(/[٠-٩]/g, (c) => '٠١٢٣٤٥٦٧٨٩'.indexOf(c))
      .replace(/[۰-۹]/g, (c) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(c)).replace(/[^0-9+]/g, '');
    if (d.startsWith('+964')) d = '0' + d.slice(4);
    else if (d.startsWith('00964')) d = '0' + d.slice(5);
    else if (d.startsWith('964') && d.length === 13) d = '0' + d.slice(3);
    return d;
  }
  function icCarSvg(trip) {
    const seatBtn = (n, x, y) => {
      if (!trip) {
        return `<button type="button" class="ic-seat ic-seat-free ic-seat-idle" style="left:${x}%;top:${y}%"
          disabled aria-label="كرسي ${n}"><span class="ic-seat-num">${n}</span></button>`;
      }
      const st = trip.seats.find((x2) => x2.seat === n) || { state: 'free' };
      const price = (trip.seatPrices && trip.seatPrices[n]) || st.price || trip.seatPrice;
      const sel = (IC.selected[trip.id] || []).includes(n);
      const cls = st.state === 'booked' ? 'ic-seat-booked' : sel ? 'ic-seat-sel' : 'ic-seat-free';
      return `<button type="button" class="ic-seat ${cls}" style="left:${x}%;top:${y}%"
        data-ic-seat="${n}" data-ic-trip="${esc(trip.id)}" ${st.state === 'booked' ? 'disabled' : ''}
        aria-pressed="${sel ? 'true' : 'false'}"
        aria-label="كرسي ${n} كروته ${esc(fmt(price))} ${st.state === 'booked' ? 'محجوز' : sel ? 'اخترته — أحمر، اضغط للإلغاء' : 'فارغ'}"><span class="ic-seat-num">${n}</span></button>`;
    };
    return `<div class="ic-car${trip ? '' : ' ic-car-hero'}" aria-label="سيارة صالون مكشوفة السقف بكراسي بيضاء${trip && trip.driver ? ' ' + esc(trip.driver.car || '') : ''}">
      <div class="ic-car-inner">
      <img class="ic-car-img" src="${window.WASSALNI_IC_CAR || ''}" alt="" draggable="false">
      <span class="ic-seat ic-driver-seat" style="left:33.5%;top:50.7%" title="كرسي السائق" aria-label="كرسي السائق"></span>
      ${seatBtn(1, 66.4, 50.7)}${seatBtn(2, 33.7, 70.7)}${seatBtn(3, 50, 70.9)}${seatBtn(4, 65.9, 70.7)}
      </div>
    </div>`;
  }
  function icTripHtml(trip) {
    const d = trip.driver || {};
    const sel = IC.selected[trip.id] || [];
    const seatPriceOf = (n) => (trip.seatPrices && trip.seatPrices[n]) || trip.seatPrice;
    const total = sel.reduce((sum, n) => sum + seatPriceOf(n), 0);
    const contact = icContact();
    const confirmHtml = sel.length ? `
      <div class="ic-confirm" data-ic-confirm="${esc(trip.id)}">
        <div class="ic-confirm-head"><b>تثبيت الحجز</b>
          <span class="ic-confirm-seats">كرسي ${sel.join('، ')}</span></div>
        <p class="ic-confirm-route">${esc(trip.from.name)} ← ${esc(trip.to.name)}
          • ${esc(d.name || 'سائق وصلني')} • نوع السيارة: ${esc(trip.carType || d.carType || d.car || 'صالون')}${d.car && d.car !== (trip.carType || d.carType) ? ' • ' + esc(d.car) : ''}
          • ${sel.map((n) => 'كرسي ' + n + ' كروته ' + esc(fmt(seatPriceOf(n)))).join('، ')}</p>
        <div class="ic-confirm-grid">
          <label class="ic-confirm-field">اسمك
            <input class="input" type="text" data-ic-name autocomplete="name"
              placeholder="الاسم الكامل" value="${esc(contact.name)}"></label>
          <label class="ic-confirm-field">رقم هاتفك
            <input class="input ltr" type="tel" inputmode="tel" data-ic-phone autocomplete="tel"
              placeholder="07xxxxxxxxx" value="${esc(contact.phone)}"></label>
        </div>
        <p class="ic-confirm-error hidden" data-ic-error role="alert"></p>
        <button type="button" class="btn btn-primary ic-confirm-btn" data-ic-book="${esc(trip.id)}">
          تثبيت الحجز — ${fmt(total)}</button>
        <p class="ic-confirm-note">يصل اسمك ورقمك والكرسي المختار إلى سائق هذه الرحلة وحده،
          ويبقى كرسيك أحمر عند الجميع حتى يرد السائق.</p>
      </div>` : '';
    return `<article class="ic-trip" data-ic-card="${esc(trip.id)}">
      <div class="ic-route"><b>${esc(trip.from.name)}</b><span class="ic-route-arrow">←</span><b>${esc(trip.to.name)}</b>
        <span class="muted small">${esc(fmtKm(trip.distanceKm))}</span></div>
      <div class="ic-trip-main">
        <div class="ic-trip-info">
          <div class="ic-trip-head">
            ${d.photoUrl ? `<img class="ic-driver-photo" src="${esc(d.photoUrl)}" alt="">`
              : `<span class="ic-driver-photo ic-driver-initial">${esc(String(d.name || 'س').trim().charAt(0))}</span>`}
            <div class="grow"><b>${esc(d.name || 'سائق وصلني')}</b>
              <div class="small muted">${d.rating != null ? '★ تقييمه ' + esc(d.rating) : 'سائق جديد'}${d.online ? ' • متصل الآن' : ''}</div></div>
          </div>
          <div class="ic-car-type">نوع السيارة: ${esc(trip.carType || d.carType || d.car || 'صالون')}${d.car && d.car !== (trip.carType || d.carType) ? ' • ' + esc(d.car) : ''}${d.color ? ' • ' + esc(d.color) : ''}</div>
          <div class="ic-plate-row">${T.plateHtml ? T.plateHtml(d.plate, 'car') : esc(d.plate || '')}</div>
          <p class="ic-free-note"><b>${trip.freeSeats ? 'باقي لها ' + trip.freeSeats + ' كرسي فارغ حتى تطلع' : 'اكتملت الكراسي — جاهزة تطلع'}</b>
            <span>تابع الكراسي واحجز واتجه إلى السيارة في ${esc(trip.from.name)}</span></p>
          <p class="ic-legend"><span class="ic-key ic-key-free"></span>فارغ
            <span class="ic-key ic-key-booked"></span>محجوز
            <span class="ic-key ic-key-sel"></span>اختيارك</p>
        </div>
        <div class="ic-trip-car">${icCarSvg(trip)}</div>
      </div>
      <div class="ic-seat-prices">${[1, 2, 3, 4].map((n) => {
        const st = trip.seats.find((x) => x.seat === n) || {};
        const isSel = sel.includes(n);
        return `<span class="ic-seat-price${st.state === 'booked' ? ' booked' : ''}${isSel ? ' sel' : ''}">كرسي ${n}<b>${esc(fmt(seatPriceOf(n)))}</b></span>`;
      }).join('')}</div>
      <div class="ic-trip-foot">
        ${sel.length
          ? `<span class="small muted">كرسيك صار <b>أحمر</b> — أكمل اسمك ورقمك بالأسفل ثم اضغط «تثبيت الحجز»</span>`
          : `<button type="button" class="btn btn-primary ic-book" disabled>اختر كرسياً أخضر</button>`}
      </div>
      ${confirmHtml}
    </article>`;
  }
  function renderIcTrips() {
    const box = $('icTrips'); if (!box) return;
    if (!IC.from && !IC.to && !IC.destFilter) {
      box.innerHTML = `${icCarSvg(null)}
        <p class="ic-empty-strip"><b>حدّد المبدأ والمقصد</b> — اكتب المقصد مثلاً «بغداد» واختره من البحث، أو اضغط رقاقة «وين رايح؟»، فتظهر السيارات الحقيقية المتاحة على هذا الخط بكراسيها.</p>`;
      return;
    }
    if (!IC.trips.length) {
      const line = (IC.from ? 'من ' + esc(IC.from.name) + ' ' : '')
        + 'إلى ' + esc(IC.to ? IC.to.name : IC.destFilter);
      box.innerHTML = `${icCarSvg(null)}
        <p class="ic-empty-strip"><b>لا سيارات على هذا الخط الآن</b> — ما من سائق أعلن رحلة ${line} بعد. فعّل «نبّهني إذا صار كرسي فارغ» بالأعلى ويصلك إشعار أول ما تظهر سيارة أو يفضى كرسي؛ لا نعرض سيارات وهمية.</p>`;
      return;
    }
    box.innerHTML = IC.trips.map(icTripHtml).join('');
    box.querySelectorAll('[data-ic-seat]').forEach((btn) => btn.addEventListener('click', () => {
      const tripId = btn.dataset.icTrip; const seat = Number(btn.dataset.icSeat);
      const cur = IC.selected[tripId] || [];
      IC.selected[tripId] = cur.includes(seat) ? cur.filter((x) => x !== seat) : [...cur, seat].sort();
      renderIcTrips();
    }));
    box.querySelectorAll('[data-ic-name]').forEach((input) => input.addEventListener('input', () => {
      icContact().name = input.value;
    }));
    box.querySelectorAll('[data-ic-phone]').forEach((input) => input.addEventListener('input', () => {
      icContact().phone = input.value;
    }));
    box.querySelectorAll('[data-ic-book]').forEach((btn) => btn.addEventListener('click', () => icBook(btn.dataset.icBook, btn)));
  }
  async function loadIcTrips() {
    if (!IC.from && !IC.to && !IC.destFilter) { renderIcTrips(); return; }
    const q = new URLSearchParams();
    if (IC.from) { q.set('fromLat', IC.from.lat); q.set('fromLng', IC.from.lng); q.set('fromName', IC.from.name || ''); }
    if (IC.to) { q.set('toLat', IC.to.lat); q.set('toLng', IC.to.lng); q.set('toName', IC.to.name || ''); }
    else if (IC.destFilter) q.set('toName', IC.destFilter);
    try {
      const data = await api('/api/intercity/trips?' + q, { token: S.token });
      IC.trips = data.trips || [];
      for (const trip of IC.trips) {
        IC.selected[trip.id] = (IC.selected[trip.id] || [])
          .filter((n) => { const st = trip.seats.find((x) => x.seat === n); return st && st.state === 'free'; });
      }
    } catch (e) { toast(e.message || 'تعذّر تحميل السيارات'); IC.trips = []; }
    renderIcTrips();
  }
  async function icBook(tripId, btn) {
    const seats = IC.selected[tripId] || [];
    if (!seats.length) return;
    const card = btn.closest('[data-ic-card]');
    const nameInput = card && card.querySelector('[data-ic-name]');
    const phoneInput = card && card.querySelector('[data-ic-phone]');
    const errBox = card && card.querySelector('[data-ic-error]');
    const name = String((nameInput && nameInput.value) || icContact().name || '').trim();
    const phone = icNormPhone((phoneInput && phoneInput.value) || icContact().phone || '');
    const fail = (msg, input) => {
      if (errBox) { errBox.textContent = msg; errBox.classList.remove('hidden'); }
      toast(msg);
      if (input) input.focus();
    };
    if (name.length < 2) { fail('أدخل اسمك لتثبيت الحجز', nameInput); return; }
    if (!/^07\d{9}$/.test(phone)) {
      fail('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً', phoneInput); return;
    }
    IC.contact = { name, phone };
    if (errBox) errBox.classList.add('hidden');
    btn.disabled = true;
    try {
      const data = await api('/api/intercity/trips/' + encodeURIComponent(tripId) + '/book',
        { method: 'POST', token: S.token, body: { seats, payment: IC.payment, name, phone } });
      IC.selected[tripId] = [];
      toast('ثُبّت حجزك وأُرسل اسمك ورقمك وكرسيك إلى السائق');
      if (data.ride) onRideUpdate(data.ride);
    } catch (e) {
      toast(e.message || 'تعذّر الحجز');
      btn.disabled = false;
      loadIcTrips();
    }
  }
  function icBindSearch(inputId, resultsId, key) {
    const input = $(inputId); const box = $(resultsId);
    if (!input || input.dataset.icBound) return;
    input.dataset.icBound = '1';
    input.addEventListener('input', () => {
      IC[key] = null;
      clearTimeout(IC.timers[key]);
      const q = input.value.trim();
      if (q.length < 2) { box.classList.add('hidden'); box.innerHTML = ''; renderIcTrips(); return; }
      IC.timers[key] = setTimeout(async () => {
        try {
          const places = await T.searchPlaces(q, key === 'to' ? IC.from : null);
          box.innerHTML = places.length ? places.map((p, i) =>
            `<button type="button" class="ic-result" data-ic-i="${i}">${icon('pin')}
              <span><b>${esc(p.name)}</b>${p.detail ? `<br><span class="muted small">${esc(p.detail)}</span>` : ''}</span></button>`).join('')
            : '<p class="ic-no-result">لا نتائج — جرّب اسم المحافظة أو المدينة</p>';
          box.classList.remove('hidden');
          box.querySelectorAll('[data-ic-i]').forEach((btn) => btn.addEventListener('click', () => {
            const p = places[Number(btn.dataset.icI)];
            IC[key] = { name: p.name, lat: p.lat, lng: p.lng };
            if (key === 'to') { IC.destFilter = IC_DESTS.find((x) => x && p.name.includes(x)) || ''; renderIcDestChips(); syncIcSeatAlertToggle(); }
            input.value = p.name;
            box.classList.add('hidden'); box.innerHTML = '';
            loadIcTrips();
          }));
        } catch { box.innerHTML = '<p class="ic-no-result">تعذّر البحث الآن، حاول مجدداً</p>'; box.classList.remove('hidden'); }
      }, 350);
    });
  }
  /* v104: رقائق «وين رايح؟» — تصفية حقيقية حسب المقصد */
  function renderIcDestChips() {
    const box = $('icDestChips'); if (!box) return;
    box.innerHTML = IC_DESTS.map((d) =>
      `<button type="button" class="ic-dest-chip${IC.destFilter === d ? ' on' : ''}" data-ic-dest="${esc(d)}"
        aria-pressed="${IC.destFilter === d ? 'true' : 'false'}">${d || 'الكل'}</button>`).join('');
    box.querySelectorAll('[data-ic-dest]').forEach((btn) => btn.addEventListener('click', () => {
      IC.destFilter = btn.dataset.icDest || '';
      IC.to = null;
      const toInput = $('icTo'); if (toInput) toInput.value = IC.destFilter;
      renderIcDestChips(); syncIcSeatAlertToggle();
      if (IC.from || IC.destFilter) loadIcTrips(); else renderIcTrips();
    }));
  }
  /* v104: مفتاح «نبّهني إذا صار كرسي فارغ» — اشتراك حقيقي على الخط */
  function icAlertDestName() { return (IC.to && IC.to.name) || IC.destFilter || ''; }
  function icCurrentAlert() {
    const dest = icAlertDestName();
    if (!dest) return null;
    return (IC.alerts || []).find((a) => a.active !== false
      && (a.toName.includes(dest) || dest.includes(a.toName.replace(/^كراج\s*/, '')))) || null;
  }
  function syncIcSeatAlertToggle() {
    const btn = $('icSeatAlertToggle'); if (!btn) return;
    const on = Boolean(icCurrentAlert());
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-checked', on ? 'true' : 'false');
    const sub = $('icSeatAlertSub');
    if (sub) sub.textContent = on
      ? 'مفعّل على خطك إلى ' + icAlertDestName() + ' — يصلك إشعار أول ما يفضى كرسي'
      : 'على خطك المختار، يصلك إشعار أول ما يفضى كرسي';
  }
  async function loadIcSeatAlerts() {
    try {
      const data = await api('/api/intercity/seat-alerts', { token: S.token });
      IC.alerts = data.alerts || [];
    } catch { IC.alerts = IC.alerts || []; }
    syncIcSeatAlertToggle();
  }
  function bindIcSeatAlertToggle() {
    const btn = $('icSeatAlertToggle');
    if (!btn || btn.dataset.icBound) return;
    btn.dataset.icBound = '1';
    btn.addEventListener('click', async () => {
      const current = icCurrentAlert();
      btn.disabled = true;
      try {
        if (current) {
          await api('/api/intercity/seat-alerts/' + encodeURIComponent(current.id),
            { method: 'DELETE', token: S.token });
          IC.alerts = IC.alerts.filter((a) => a.id !== current.id);
          toast('أُلغي تنبيه الكرسي الفارغ على هذا الخط');
        } else {
          const dest = icAlertDestName();
          if (!dest) { toast('اختر المقصد أولاً — من البحث أو رقائق «وين رايح؟»'); btn.disabled = false; return; }
          const data = await api('/api/intercity/seat-alerts', { method: 'POST', token: S.token, body: {
            from: IC.from || null, to: IC.to || null,
            fromName: IC.from ? IC.from.name : '', toName: dest,
          } });
          if (data.alert) IC.alerts = [...IC.alerts.filter((a) => a.id !== data.alert.id), data.alert];
          toast('تمام — ننبّهك إذا صار كرسي فارغ على خطك إلى ' + dest);
        }
      } catch (e) { toast(e.message || 'تعذّر تغيير التنبيه، حاول مجدداً'); }
      btn.disabled = false;
      syncIcSeatAlertToggle();
    });
  }
  function openIntercity() {
    showStage('stageIntercity');
    icBindSearch('icFrom', 'icFromResults', 'from');
    icBindSearch('icTo', 'icToResults', 'to');
    const back = $('btnIntercityBack');
    if (back && !back.dataset.icBound) { back.dataset.icBound = '1'; back.addEventListener('click', showHome); }
    const gps = $('btnIcGps');
    if (gps && !gps.dataset.icBound) {
      gps.dataset.icBound = '1';
      gps.addEventListener('click', async () => {
        gps.disabled = true;
        try {
          const loc = await T.geolocate();
          const name = await T.reverseName(loc.lat, loc.lng);
          IC.from = { name, lat: loc.lat, lng: loc.lng };
          $('icFrom').value = name;
          toast('حُدّد موقعك الحالي مبدأً للرحلة');
          loadIcTrips();
        } catch { toast('تعذّر تحديد موقعك — فعّل إذن الموقع أو اكتب المبدأ'); }
        gps.disabled = false;
      });
    }
    renderIcDestChips();
    bindIcSeatAlertToggle();
    loadIcSeatAlerts();
    renderIcTrips();
    if (IC.from || IC.to || IC.destFilter) loadIcTrips();
  }
  window.addEventListener('wassalni:intercity-trip', () => {
    if (currentStage === 'stageIntercity' && (IC.from || IC.to || IC.destFilter)) loadIcTrips();
  });

  const sourceNouns = {
    restaurant: { title: 'المطاعم', one: 'مطعم', empty: 'لا مطاعم مسجلة بعد', icon: 'food', items: 'القائمة',
      sub: '', listPath: '/api/restaurants', searchPlaceholder: 'ابحث عن طبق عند مطاعم وصلني…' },
    market: { title: 'السوبر ماركت', one: 'متجر', empty: 'لا متاجر مسجلة بعد', icon: 'store', items: 'المنتجات',
      sub: '', listPath: '/api/stores?kind=market', searchPlaceholder: 'ابحث عن منتج عند تجار السوبر ماركت…' },
    sweets: { title: 'الحلويات', one: 'محل حلويات', empty: 'لا محلات حلويات مسجلة بعد', icon: 'cake', items: 'المنتجات',
      sub: '', listPath: '/api/stores?kind=sweets', searchPlaceholder: 'ابحث عن منتج عند تجار الحلويات…' },
    vegetables: { title: 'الخضروات', one: 'محل خضروات', empty: 'لا محلات خضروات مسجلة بعد', icon: 'leaf', items: 'المنتجات',
      sub: '', listPath: '/api/stores?kind=vegetables', searchPlaceholder: 'ابحث عن منتج عند تجار الخضروات…' },
    pharmacy: { title: 'الصيدلية', one: 'صيدلية', empty: 'لا صيدليات مسجلة بعد', icon: 'pharmacy', items: 'المنتجات',
      sub: '', listPath: '/api/stores?kind=pharmacy', searchPlaceholder: 'ابحث عن منتج عند صيدليات وصلني…' },
  };
  const sourceApiPath = (type, id) => (type === 'restaurant' ? '/api/restaurants/' : '/api/stores/')
    + encodeURIComponent(id);
  /* v71: تصنيفات فرعية صغيرة بأيقونات حقيقية لكل قسم محلات — الضغط عليها
     يصفّي المحلات التي لديها فعلاً أصناف/تصنيف مرتبط بها، بلا وهمي. */
  const SECTION_SUBS = {
    sweets: [
      { label: 'دونات', icon: 'donut', keys: ['دونات', 'دونتس', 'donut'] },
      { label: 'بقلاوة', icon: 'baklava', keys: ['بقلاوة', 'بقلاوه', 'baklava'] },
      { label: 'كيك', icon: 'cake', keys: ['كيك', 'كعك', 'تورتة', 'cake'] },
      { label: 'كرانشي', icon: 'choco', keys: ['كرانشي', 'شوكولاتة', 'شوكولاته', 'crunchy', 'chocolate'] },
      { label: 'كنافة', icon: 'kunafa', keys: ['كنافة', 'كنافه', 'kunafa'] },
      { label: 'آيس كريم', icon: 'icecream', keys: ['آيس كريم', 'ايس كريم', 'بوظة', 'ice cream'] },
      { label: 'كوكيز', icon: 'cookie', keys: ['كوكيز', 'بسكويت', 'cookie'] },
      { label: 'معجنات', icon: 'croissant', keys: ['معجنات', 'كرواسون', 'فطائر', 'croissant'] },
    ],
    restaurant: [
      { label: 'غربي', icon: 'burger', keys: ['غربي', 'برجر', 'بيتزا', 'باستا', 'ساندويش', 'western'] },
      { label: 'شرقي', icon: 'pot', keys: ['شرقي', 'عراقي', 'رز', 'دولمة', 'تشريب', 'eastern'] },
      { label: 'مشاوي', icon: 'grill', keys: ['مشاوي', 'مشويات', 'كباب', 'تكة', 'grill'] },
      { label: 'بيتزا', icon: 'pizza', keys: ['بيتزا', 'pizza'] },
      { label: 'برجر', icon: 'burger', keys: ['برجر', 'burger'] },
      { label: 'بحري', icon: 'fish', keys: ['بحري', 'سمك', 'روبيان', 'seafood', 'fish'] },
      { label: 'دجاج', icon: 'chicken', keys: ['دجاج', 'كنتاكي', 'chicken'] },
      { label: 'فطور', icon: 'breakfast', keys: ['فطور', 'ريوك', 'breakfast'] },
    ],
    market: [
      { label: 'مواد غذائية', icon: 'basket', keys: ['مواد غذائية', 'غذائية', 'رز', 'سكر', 'طحين', 'معلبات'] },
      { label: 'كرزات', icon: 'nuts', keys: ['كرزات', 'مكسرات', 'فستق', 'لوز', 'nuts'] },
      { label: 'أجباس', icon: 'chips', keys: ['أجباس', 'اجباس', 'جبس', 'شيبس', 'chips'] },
      { label: 'ألبان', icon: 'dairy', keys: ['ألبان', 'البان', 'حليب', 'جبن', 'لبن', 'dairy'] },
      { label: 'عصائر', icon: 'juice', keys: ['عصائر', 'عصير', 'مشروبات', 'juice'] },
      { label: 'لحوم', icon: 'meat', keys: ['لحوم', 'لحم', 'دجاج', 'meat'] },
      { label: 'منظفات', icon: 'cleaning', keys: ['منظفات', 'تنظيف', 'غسيل'] },
      { label: 'عناية', icon: 'care', keys: ['عناية', 'شامبو', 'صابون', 'تجميل'] },
    ],
    vegetables: [
      { label: 'خضار طازجة', icon: 'tomato', keys: ['خضار', 'طماطم', 'خيار', 'باذنجان', 'فلفل'] },
      { label: 'فواكه', icon: 'apple', keys: ['فواكه', 'فاكهة', 'تفاح', 'موز', 'برتقال', 'عنب'] },
      { label: 'ورقيات', icon: 'herbs', keys: ['ورقيات', 'خس', 'بقدونس', 'نعناع', 'ريحان', 'سبانخ'] },
      { label: 'جذريات', icon: 'carrot', keys: ['جذريات', 'جزر', 'بطاطا', 'بصل', 'ثوم'] },
      { label: 'أعشاب', icon: 'leaf', keys: ['أعشاب', 'اعشاب', 'زعتر', 'أكليل'] },
    ],
    pharmacy: [
      { label: 'أدوية', icon: 'pill', keys: ['أدوية', 'ادوية', 'دواء', 'مسكن', 'مضاد', 'شراب', 'حبوب', 'كبسول'] },
      { label: 'فيتامينات', icon: 'vitamin', keys: ['فيتامين', 'مكمل', 'vitamin'] },
      { label: 'عناية بالبشرة', icon: 'skin', keys: ['بشرة', 'عناية', 'كريم', 'مرطب', 'غسول', 'واقي شمس'] },
      { label: 'أطفال', icon: 'baby', keys: ['أطفال', 'اطفال', 'رضع', 'حليب أطفال', 'حفاض'] },
      { label: 'أجهزة طبية', icon: 'device', keys: ['أجهزة', 'اجهزة', 'جهاز', 'قياس', 'ضغط', 'سكر', 'حرارة'] },
      { label: 'إسعافات', icon: 'aid', keys: ['إسعافات', 'اسعافات', 'ضماد', 'شاش', 'معقم', 'لاصق'] },
    ],
  };
  const normAr = (v) => String(v ?? '').toLowerCase()
    .replace(/[إأآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim();
  function sourceMatchesSub(e, sub) {
    const items = e.menu || e.products || e.items || [];
    const hay = [e.name, e.category, e.description,
      ...items.flatMap((i) => [i && i.name, i && i.category])].map(normAr);
    return sub.keys.some((k) => hay.some((h) => h && h.includes(normAr(k))));
  }
  function sourceRatingHtml(e) {
    if (e.rating != null && e.ratingsCount) {
      return `<span class="src-rating">${icon('star')}<b>${esc(String(e.rating))}</b><span>(${fmtNum(e.ratingsCount)})</span></span>`;
    }
    return '<span class="src-rating new">جديد</span>';
  }
  const customerPoint = () => S.myLocation || S.from || null;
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
    if (typeof e.lat === 'number' && typeof e.lng === 'number' && customerPoint()) {
      bits.push(`<span>${icon('nav')}يبعد ${fmtKm(T.haversineKm(customerPoint(), e))}</span>`);
    }
    return bits.length ? `<div class="src-meta">${bits.join('')}</div>` : '';
  }

  let sourcesSeq = 0;
  let sectionSearchSeq = 0;
  let sectionSearchTimer = null;
  async function openSources(type, opts = {}) {
    const seq = ++sourcesSeq;
    S.sourcesType = type;
    S.sources = [];
    S.sourcesLoaded = false;
    S.sourcesCat = opts.category || '';
    $('sourcesTitle').textContent = sourceNouns[type].title;
    $('sourcesSub').textContent = '';
    sectionSearchSeq++;
    clearTimeout(sectionSearchTimer);
    $('sourcesSearch').value = '';
    $('sourcesSearch').placeholder = sourceNouns[type].searchPlaceholder;
    $('btnSourcesSearchClear').classList.add('hidden');
    showStage('stageSources');
    renderSourcesCartBtn();
    $('sourcesCats').innerHTML = '';
    $('sourcesList').innerHTML = T.skeleton(4);
    try {
      const data = await api(sourceNouns[type].listPath, { token: S.token });
      if (seq !== sourcesSeq || S.sourcesType !== type) return;
      S.sources = data.restaurants || data.stores || data.items || [];
      S.sourcesLoaded = true;
      renderSources();
      if (!customerPoint()) {
        T.geolocateIfGranted().then((pos) => {
          if (!pos || seq !== sourcesSeq || currentStage !== 'stageSources') return;
          S.myLocation = { name: 'موقعك الحالي', lat: pos.lat, lng: pos.lng };
          renderSources();
        }).catch(() => {});
      }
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
  async function refreshSourcesList() {
    const type = S.sourcesType;
    try {
      const data = await api(sourceNouns[type].listPath, { token: S.token });
      if (currentStage !== 'stageSources' || S.sourcesType !== type) return;
      S.sources = data.restaurants || data.stores || [];
      S.sourcesLoaded = true;
      renderSources();
    } catch { /* التحديث الحي اختياري */ }
  }
  /* v73: بحث القسم صغير ومدمج، ونتائجه منتجات/أطباق تجار وصلني
   * المعتمدين الظاهرين للزبون في هذا القسم فقط — لا محلات خارجية. */
  function sectionSearchRow(r) {
    const avail = r.available !== false;
    const availText = avail ? 'متوفر'
      : (typeof r.stock === 'number' && r.stock <= 0 ? 'نفدت الكمية' : 'غير متوفر');
    const sub = [r.sourceName, r.category].filter(Boolean).join(' • ');
    return `<button class="section-item-result ${avail ? '' : 'unavailable'}" type="button"
        data-section-item="${esc(r.itemId)}" data-section-source="${esc(r.sourceId)}"
        data-section-category="${esc(r.category || '')}">
      ${T.thumbHtml(r.imageUrl, sourceNouns[S.sourcesType].icon, 'thumb-sm')}
      <span class="section-item-main">
        <span class="section-item-name">${typeof r.stock === 'number' ? fmtNum(r.stock) + ' ' : ''}${esc(r.name || 'صنف')}</span>
        ${sub ? `<span class="section-item-sub">${esc(sub)}</span>` : ''}
        <span class="section-item-price">${T.itemPriceHtml(r)}${typeof r.stock === 'number' && r.stock > 0 ? ` <span class="muted small">• الكمية: ${fmtNum(r.stock)}</span>` : ''}${r.unit ? ` <span class="muted small">/ ${esc(r.unit)}</span>` : ''}${r.priceIncludesDelivery ? ' <span class="muted small">شامل التوصيل</span>' : ''}</span>
      </span>
      <span class="section-item-state">
        <span class="avail-badge ${avail ? 'on' : 'off'}">${availText}</span>
        <span class="section-item-open">${r.isOpen === false ? 'مغلق الآن' : 'مفتوح الآن'}</span>
      </span>
    </button>`;
  }
  async function runSectionSearch(type, rawQ, seq) {
    try {
      const data = await api('/api/search?q=' + encodeURIComponent(rawQ)
        + '&section=' + encodeURIComponent(type) + '&itemsOnly=1&limit=30', { token: S.token });
      if (seq !== sectionSearchSeq || S.sourcesType !== type || currentStage !== 'stageSources'
        || $('sourcesSearch').value.trim() !== rawQ) return;
      const results = (data.results || []).filter((r) => r.sourceType === type
        && (r.type === 'product' || r.type === 'dish'));
      if (!results.length) {
        $('sourcesList').innerHTML = T.emptyState('search', 'لا منتجات مطابقة عند تجار هذا القسم',
          'جرّب اسم منتج آخر — تظهر هنا فقط منتجات التجار المسجلين في وصلني.');
        return;
      }
      $('sourcesList').innerHTML = results.map(sectionSearchRow).join('');
      $('sourcesList').querySelectorAll('[data-section-item]').forEach((el) =>
        el.addEventListener('click', () => openSource(el.dataset.sectionSource, {
          type, category: el.dataset.sectionCategory || '',
          highlightItemId: el.dataset.sectionItem,
        })));
    } catch (e) {
      if (seq !== sectionSearchSeq || S.sourcesType !== type) return;
      $('sourcesList').innerHTML = `${T.emptyState('alert', 'تعذّر البحث الآن', e.message)}
        <button class="btn btn-ghost section-search-retry" type="button" data-retry-section-search>${icon('refresh')} حاول مجدداً</button>`;
      const b = $('sourcesList').querySelector('[data-retry-section-search]');
      if (b) b.addEventListener('click', () => renderSources());
    }
  }
  function renderSources() {
    if (!S.sourcesLoaded) return;
    const type = S.sourcesType;
    const nouns = sourceNouns[type];
    const rawQ = $('sourcesSearch').value.trim();
    const q = normAr(rawQ);
    $('btnSourcesSearchClear').classList.toggle('hidden', !rawQ);
    const subs = SECTION_SUBS[type] || [];
    const activeSub = q ? null : (subs.find((x) => x.label === S.sourcesCat) || null);
    $('sourcesCats').innerHTML = [
      `<button class="subcat ${q || !S.sourcesCat ? 'on' : ''}" type="button" data-src-cat="">${icon(nouns.icon)}<span>الكل</span></button>`,
      ...subs.map((x) => `<button class="subcat ${!q && S.sourcesCat === x.label ? 'on' : ''}" type="button" data-src-cat="${esc(x.label)}">${icon(x.icon)}<span>${esc(x.label)}</span></button>`),
    ].join('');
    $('sourcesCats').querySelectorAll('[data-src-cat]').forEach((el) =>
      el.addEventListener('click', () => {
        sectionSearchSeq++;
        clearTimeout(sectionSearchTimer);
        $('sourcesSearch').value = '';
        S.sourcesCat = el.dataset.srcCat;
        renderSources();
      }));
    if (q) {
      const seq = ++sectionSearchSeq;
      clearTimeout(sectionSearchTimer);
      if (rawQ.length < 2) {
        $('sourcesList').innerHTML = T.emptyState('search', 'اكتب حرفين على الأقل',
          'سنبحث في منتجات تجار هذا القسم المسجلين في وصلني فقط.');
        return;
      }
      $('sourcesList').innerHTML = '<div class="searching-note section-search-note"><span class="spinner"></span>جارٍ البحث عند تجار هذا القسم…</div>';
      sectionSearchTimer = setTimeout(() => runSectionSearch(type, rawQ, seq), 220);
      return;
    }
    sectionSearchSeq++;
    clearTimeout(sectionSearchTimer);
    const me = customerPoint();
    const list = S.sources.filter((e) => {
      if (activeSub && !sourceMatchesSub(e, activeSub)) return false;
      if (!activeSub && S.sourcesCat && e.category !== S.sourcesCat) return false;
      return true;
    });
    if (me) {
      const dist = (e) => (typeof e.lat === 'number' && typeof e.lng === 'number'
        ? T.haversineKm(me, e) : Number.POSITIVE_INFINITY);
      list.sort((a, b) => dist(a) - dist(b));
    }
    if (!S.sources.length) {
      $('sourcesList').innerHTML = T.emptyState(nouns.icon, nouns.empty, '');
      return;
    }
    if (!list.length) {
      $('sourcesList').innerHTML = T.emptyState('search', 'لا نتائج مطابقة', 'جرّب تصنيفاً آخر.');
      return;
    }
    $('sourcesList').innerHTML = list.map((e) => `
      <button class="src-card src-card-small ${T.isOpenNow(e) ? '' : 'closed'}" type="button" data-source="${esc(e.id)}">
        ${T.thumbHtml(e.imageUrl, nouns.icon)}
        <span class="src-main">
          <span class="src-name">${esc(e.name || nouns.one)} ${sourceRatingHtml(e)}</span>
          <span class="src-sub">${openBadge(e)}${e.category ? ` <span>${esc(e.category)}</span>` : ''}</span>
          ${sourceMetaHtml(e)}
        </span>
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
        sourceApiPath(type, S.cart.sourceId),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || [];
      S.cart.source = { ...entity, items, type };
      S.cart.sourceName = entity.name || S.cart.sourceName;
      checkCartAgainstItems(items);
      persistCart();
      if ([...S.cart.items.values()].some((l) => l.unavailable) && currentStage === 'stageCheckout') {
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
        sourceApiPath(type, S.source.id),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || [];
      S.source = { ...entity, items, type };
      if (S.cart && S.cart.sourceId === S.source.id) {
        S.cart.source = S.source;
        checkCartAgainstItems(items);
        persistCart();
        if ([...S.cart.items.values()].some((l) => l.unavailable) && currentStage === 'stageCheckout') {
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
        sourceApiPath(type, id),
        { token: S.token });
      const entity = data.restaurant || data.store || data;
      const items = entity.menu || entity.products || data.menu || data.products || [];
      S.source = { ...entity, items, type };
      if (S.cart && S.cart.sourceId === S.source.id) {
        S.cart.source = S.source;
        checkCartAgainstItems(items);
        persistCart();
      }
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
  function renderHealthFilters() {
    const box = $('healthFilters'); if (!box) return;
    const allergens = [['peanut', 'بلا فول سوداني'], ['gluten', 'بلا غلوتين'], ['milk', 'بلا حليب'], ['egg', 'بلا بيض']];
    box.innerHTML = [
      `<button class="chip ${S.health.halal ? 'on' : ''}" type="button" data-health="halal"><span>حلال مؤكد من التاجر</span></button>`,
      `<button class="chip ${S.health.vegetarian ? 'on' : ''}" type="button" data-health="vegetarian"><span>نباتي</span></button>`,
      `<button class="chip ${S.health.maxCalories ? 'on' : ''}" type="button" data-health="calories"><span>حتى ٥٠٠ سعرة</span></button>`,
      ...allergens.map(([key, label]) => `<button class="chip ${S.health.allergenFree.includes(key) ? 'on' : ''}" type="button" data-allergen="${key}"><span>${label}</span></button>`),
    ].join('');
    box.querySelectorAll('[data-health]').forEach((el) => el.addEventListener('click', () => {
      const key = el.dataset.health;
      if (key === 'calories') S.health.maxCalories = S.health.maxCalories ? null : 500;
      else S.health[key] = !S.health[key];
      renderSourceItems();
    }));
    box.querySelectorAll('[data-allergen]').forEach((el) => el.addEventListener('click', () => {
      const key = el.dataset.allergen;
      S.health.allergenFree = S.health.allergenFree.includes(key)
        ? S.health.allergenFree.filter((x) => x !== key) : [...S.health.allergenFree, key];
      renderSourceItems();
    }));
  }
  function renderSourceItems() {
    const e = S.source;
    if (!e) return;
    renderHealthFilters();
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
      if (S.health.halal && i.halal !== true) return false;
      if (S.health.vegetarian && i.vegetarian !== true) return false;
      if (S.health.maxCalories && !(typeof i.calories === 'number' && i.calories <= S.health.maxCalories)) return false;
      if (S.health.allergenFree.some((a) => (i.allergens || []).includes(a))) return false;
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
    const stockNote = typeof i.stock === 'number' && i.stock > 0
      ? ` • الكمية: ${fmtNum(i.stock)}` : '';
    return `<div class="menu-item ${avail ? '' : 'unavailable'}" data-item-id="${esc(i.id)}">
      ${T.thumbHtml(i.imageUrl, S.source.type === 'market' ? 'box' : 'food', 'thumb-sm')}
      <div class="mi-main">
        <div class="mi-name">${typeof i.stock === 'number' ? fmtNum(i.stock) + ' ' : ''}${esc(i.name || 'صنف')}</div>
        ${i.description ? `<div class="mi-desc">${esc(i.description)}</div>` : ''}
        ${(i.halal === true || i.vegetarian === true || typeof i.calories === 'number' || (i.allergens || []).length)
          ? `<div class="mi-desc">${[i.halal === true ? 'حلال' : '', i.vegetarian === true ? 'نباتي' : '',
            typeof i.calories === 'number' ? `${fmtNum(i.calories)} سعرة` : '',
            (i.allergens || []).length ? `يحتوي: ${i.allergens.join('، ')}` : ''].filter(Boolean).join(' • ')}</div>` : ''}
        <div class="mi-price">${T.itemPriceHtml(i)}${i.unit ? ` <span class="muted small">/ ${esc(i.unit)}</span>` : ''}${stockNote}${S.source.priceIncludesDelivery ? ' <span class="muted small">شامل التوصيل</span>' : ''}</div>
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
  async function setCartQty(item, qty, sourceOverride) {
    const src = sourceOverride || S.source;
    if (!src) return;
    if (S.cart && S.cart.sourceId !== src.id && cartCount() > 0) {
      if (!await T.confirmDialog(`سلتك الحالية من «${S.cart.sourceName}». بدء سلة جديدة من «${src.name}» سيفرّغها. متابعة؟`)) return;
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
        item: { id: item.id, name: item.name, price: item.price, unit: item.unit,
          originalPrice: item.originalPrice, finalPrice: item.finalPrice,
          discountType: item.discountType, discountValue: item.discountValue,
          discountAmount: item.discountAmount, discountPercent: item.discountPercent },
        qty: q, note: prev ? prev.note : '',
        unavailable: Boolean(prev && prev.unavailable) || !itemAvailable(item),
      });
    }
    if (!cartCount()) S.cart = null;
    persistCart();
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
  /* سعر التوصيل الدقيق من الخادم قبل التأكيد (v83): قضاء المحل وقضاء
     الزبون — داخل نفس القضاء بسعر وإلى قضاء آخر بسعر مختلف يضبطه
     الأدمن لكل منطقة، وسعر المحل الخاص يبقى المطبق إن وُجد. */
  function deliveryQuoteKey() {
    const src = S.cart && S.cart.source;
    if (!src) return '';
    const t = S.deliveryPlace || S.from;
    const addr = ($('deliveryAddress') && $('deliveryAddress').value.trim()) || (t && t.name) || '';
    return [S.cart.type, src.id, S.fulfillment,
      t && typeof t.lat === 'number' ? t.lat.toFixed(4) + ',' + t.lng.toFixed(4) : '',
      addr].join('|');
  }
  let deliveryQuoteInflight = '';
  async function fetchDeliveryQuote(key) {
    if (!key || deliveryQuoteInflight === key) return;
    deliveryQuoteInflight = key;
    const src = S.cart && S.cart.source;
    const t = S.deliveryPlace || S.from;
    try {
      const data = await api('/api/delivery-fee/quote', { method: 'POST', body: {
        type: S.cart.type, sourceId: src.id, fulfillment: S.fulfillment,
        deliveryLat: t && typeof t.lat === 'number' ? t.lat : undefined,
        deliveryLng: t && typeof t.lng === 'number' ? t.lng : undefined,
        deliveryAddress: ($('deliveryAddress') && $('deliveryAddress').value.trim())
          || (t && t.name) || undefined,
      } });
      if (deliveryQuoteKey() === key) {
        S.deliveryQuote = data; S.deliveryQuoteKey = key; S.deliveryQuoteErrorKey = '';
        if (currentStage === 'stageCheckout') renderCheckout();
      }
    } catch {
      if (deliveryQuoteKey() === key) {
        S.deliveryQuoteErrorKey = key; // تعذّر الاقتباس: تقدير بالمسافة كما كان
        if (currentStage === 'stageCheckout') renderCheckout();
      }
    } finally {
      if (deliveryQuoteInflight === key) deliveryQuoteInflight = '';
    }
  }
  function deliveryFeeEstimate() {
    const src = S.cart && S.cart.source;
    if (!src) return { fee: null, estimated: true };
    if (S.fulfillment === 'pickup') return { fee: 0, estimated: false, pickup: true };
    if (src.priceIncludesDelivery) return { fee: 0, estimated: false, included: true };
    if (src.deliveryFee != null) return { fee: Number(src.deliveryFee) || 0, estimated: false, basis: 'shop' };
    const key = deliveryQuoteKey();
    if (S.deliveryQuote && S.deliveryQuoteKey === key) {
      return { fee: Number(S.deliveryQuote.fee) || 0, estimated: false,
        basis: S.deliveryQuote.basis, zoneName: S.deliveryQuote.zoneName,
        sameDistrict: S.deliveryQuote.sameDistrict };
    }
    if (S.deliveryQuoteErrorKey !== key) {
      fetchDeliveryQuote(key);
      return { fee: null, estimated: true };
    }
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
    ensurePassengerSlot('order');
    renderCartChangeNote();
    renderCheckoutFavChips();
    $('checkoutSub').textContent = `من ${cart.sourceName || ''} • ${T.orderTypeLabel(cart.type)}`;
    $('cartLines').innerHTML = [...cart.items.values()].map((l) => `
      <div class="cart-line ${l.unavailable ? 'unavailable-line' : ''}">
        <div class="mi-main">
          <div class="mi-name">${esc(l.item.name)}</div>
          <div class="mi-desc">${T.itemPriceHtml(l.item)}${l.item.unit ? ' / ' + esc(l.item.unit) : ''}</div>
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
        if (line) { line.note = el.value; persistCart(); }
      }));
    $('cartLines').querySelectorAll('[data-cremove]').forEach((el) =>
      el.addEventListener('click', () => {
        if (S.cart) S.cart.items.delete(el.dataset.cremove);
        if (!cartCount()) S.cart = null;
        persistCart();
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
    $('orderPaySuperQi').classList.toggle('on', S.orderPayment === 'superqi');
    $('orderPaySuperQi').classList.toggle('pay-soon', !S.superQiEnabled);
    $('orderPaySuperQi').setAttribute('aria-disabled', String(!S.superQiEnabled));
    if ($('orderPayOnlineSub')) $('orderPayOnlineSub').textContent = S.superQiEnabled
      ? 'سوبر كي وبطاقة عبر بوابة QiCard' : 'قيد التفعيل قريباً';
    if ($('orderPayFamily')) $('orderPayFamily').classList.toggle('on', S.orderPayment === 'family');
    if ($('fulfillmentDelivery')) $('fulfillmentDelivery').classList.toggle('on', S.fulfillment === 'delivery');
    if ($('fulfillmentPickup')) $('fulfillmentPickup').classList.toggle('on', S.fulfillment === 'pickup');
    const balance = S.user
      ? (typeof S.user.walletAvailable === 'number' ? S.user.walletAvailable : (S.user.wallet || 0)) : 0;
    $('orderWalletNote').textContent = 'المتاح: ' + fmt(balance)
      + (S.user && S.user.walletReserved
        ? ` (محجوز ${fmt(S.user.walletReserved)} لطلبات/مشاوير جارية)` : '');
    const subtotal = cartSubtotal();
    const cartBeforeDiscount = [...cart.items.values()]
      .reduce((sum, l) => sum + T.itemPricing(l.item).originalPrice * l.qty, 0);
    const cartItemDiscounts = Math.max(0, cartBeforeDiscount - subtotal);
    const { fee, estimated, included, pickup, basis, zoneName } = deliveryFeeEstimate();
    const hasUnavailable = [...cart.items.values()].some((l) => l.unavailable);
    const total = fee != null ? subtotal + fee : null;
    const min = src.minOrder || 0;
    const belowMin = min && subtotal < min;
    const open = T.isOpenNow(src);
    $('orderTotals').innerHTML = [
      cartItemDiscounts ? ['الأصناف قبل الخصم', fmt(cartBeforeDiscount)] : null,
      cartItemDiscounts ? ['خصومات الأصناف', '<span class="disc">−' + fmt(cartItemDiscounts) + '</span>'] : null,
      ['مجموع الأصناف', fmt(subtotal)],
      [pickup ? 'الاستلام الذاتي' : included ? 'رسم التوصيل (مشمول في أسعار المتجر)'
        : basis === 'zone-inside' ? `رسم التوصيل (داخل ${zoneName || 'القضاء'})`
        : basis === 'zone-outside' ? `رسم التوصيل (من ${zoneName || 'قضاء المحل'} إلى قضاء آخر)`
        : 'رسم التوصيل' + (estimated && fee != null ? ' (تقديري)' : ''),
        pickup ? 'بلا أجرة توصيل — رمز استلام عند الجاهزية' : included ? 'مشمول — 0 د.ع إضافية' : fee != null ? fmt(fee) : 'جارٍ حسابه…'],
      belowMin ? [`الحد الأدنى للطلب`, `<span class="disc">${fmt(min)} — ينقصك ${fmt(min - subtotal)}</span>`] : null,
      !open ? ['حالة المصدر', '<span class="disc">مغلق الآن</span>'] : null,
    ].filter(Boolean).map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('')
      + `<div class="fare-line total"><span>المجموع</span><b>${total != null ? fmt(total) : fmt(subtotal) + ' + التوصيل'}</b></div>`
      + (basis === 'zone-inside' || basis === 'zone-outside'
        ? '<p class="small muted" style="margin-top:7px">سعر توصيل قضاء المحل كما ضبطته الإدارة — داخل القضاء بسعر وإلى قضاء آخر بسعر مختلف، وهو المبلغ نفسه الذي يُحسب في طلبك.</p>' : '')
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
    if (!requireAccount('تأكيد الطلب')) return;
    if (deliveryFeeEstimate().fee == null) {
      toast('لا يمكن تأكيد الطلب قبل حساب رسوم التوصيل — انتظر لحظة وحاول مجدداً', 5500);
      loadConfig(true);
      return;
    }
    const passengerFor = getPassengerFor('order');
    if (passengerFor === undefined) return;
    const address = $('deliveryAddress').value.trim()
      || (S.deliveryPlace && S.deliveryPlace.name)
      || (S.fulfillment === 'pickup' ? 'استلام من المطعم/المتجر' : '');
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
        deliveryAddress: address, fulfillment: S.fulfillment,
        payment: S.orderPayment,
        note: $('orderNote').value.trim() || undefined,
        passengerFor,
      };
      if (S.deliveryPlace && typeof S.deliveryPlace.lat === 'number') {
        body.deliveryLat = S.deliveryPlace.lat;
        body.deliveryLng = S.deliveryPlace.lng;
      }
      const data = await api('/api/orders', { method: 'POST', body, token: S.token });
      const order = data.order || data;
      S.cart = null;
      S.cartChanges = [];
      persistCart();
      loadCustomerPlus(true);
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
    ['received', 'تم الاستلام', 'check'],
    ['pending_merchant', 'موافقة المتجر', 'clock'],
    ['preparing', 'التحضير', 'food'],
    ['ready', 'انتظار الدلفري', 'bag'],
    ['assigned', 'إلى المتجر', 'bike'],
    ['picked_up', 'استلم الطلب', 'box'],
    ['on_the_way', 'في طريقه إليك', 'nav'],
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
  function orderSourceWord(o) {
    // التسمية حسب قسم الطلب نفسه: حلويات/خضروات/صيدلية = المتجر، لا السوبر ماركت
    const section = o.section || o.type;
    if (section === 'sweets' || section === 'vegetables' || section === 'pharmacy') return 'المتجر';
    if (section === 'market' || o.type === 'market') return 'السوبر ماركت';
    return 'المطعم';
  }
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
    if (S.markers.orderExpected) { S.map.removeLayer(S.markers.orderExpected); delete S.markers.orderExpected; }
    // مسار حي مرحلي فقط يمر بموقع الدلفري الحالي: دلفري ← مصدر ← بيت، ثم دلفري ← بيت
    const livePts = driver
      ? (['picked_up', 'on_the_way', 'at_customer'].includes(o.status)
        ? [driver, home] : [driver, source]).filter(Boolean)
      : [].filter(Boolean);
    if (livePts.length < 2) return;
    const live = await T.routeThrough(livePts);
    if (seq !== orderRouteSeq || !S.order || S.order.id !== o.id || !live) return;
    S.orderRouteCoords = live.coords; S.orderRouteEstimated = live.estimated;
    renderOrderRouteTrim(S.smooth.orderDriver ? S.smooth.orderDriver.getLatLng() : driver, true);
  }
  let orderTrimAt = 0;
  function renderOrderRouteTrim(loc, force = false) {
    if (!S.map || !S.orderRouteCoords || !loc) return;
    const now = Date.now(); if (!force && now - orderTrimAt < 250) return; orderTrimAt = now;
    if (S.markers.orderRoute) S.map.removeLayer(S.markers.orderRoute);
    if (S.markers.orderRouteCase) S.map.removeLayer(S.markers.orderRouteCase);
    const coords = T.remainingRouteCoords(S.orderRouteCoords, loc);
    S.markers.orderRouteCase = L.polyline(coords, { color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round' }).addTo(S.map);
    S.markers.orderRoute = L.polyline(coords, { color: '#00795f', weight: 5, opacity: .95, lineJoin: 'round', dashArray: S.orderRouteEstimated ? '2 9' : null }).addTo(S.map);
    if (S.smooth.orderDriver) S.smooth.orderDriver.marker.bringToFront();
  }
  function drawOrderRouteThrottled() {
    const now = Date.now();
    if (now - orderRouteThrottle < 10000) return;
    orderRouteThrottle = now;
    drawOrderRoute();
  }
  function followOrderDriver() {
    // نفس كاميرا التكسي: تتبع الدراجة المتحركة داخل الجزء المرئي فوق البطاقة
    if (!S.orderDriverLoc || currentStage !== 'stageOrder' || !S.map) return;
    followVehicle(S.orderDriverLoc);
  }
  function renderOrderStage(fitMap = false) {
    const o = S.order;
    if (!o) return;
    const srcWord = orderSourceWord(o);
    $('orderStatusTitle').textContent = orderTitle(o);
    $('orderLiveChip').classList.toggle('hidden', !T.ORDER_ACTIVE.includes(o.status));
    const idx = orderStepIndex(o.status);
    const progressBar = $('orderProgressBar');
    if (progressBar) {
      progressBar.style.width = o.status === 'cancelled' ? '100%'
        : `${Math.max(4, (Math.max(0, idx) / (ORDER_STEPS.length - 1)) * 100)}%`;
      progressBar.parentElement.classList.toggle('is-cancelled', o.status === 'cancelled');
    }
    $('orderSteps').innerHTML = (o.status === 'cancelled'
      ? `<div class="order-cancelled">${icon('alert')}<div><b>أُلغي هذا الطلب</b>
          <span>${esc(o.cancelReason || 'أُلغي الطلب')}${o.cancelledAt ? ` • ${fmtTime(o.cancelledAt)}` : ''}</span></div></div>`
      : '') + ORDER_STEPS.map(([s, label, ic], i) => {
        const at = orderStageAt(o, s);
        const state = o.status === 'delivered' || i < idx ? 'done' : i === idx ? 'now' : '';
        const text = s === 'pending_merchant' ? `موافقة ${srcWord}`
          : s === 'assigned' ? `إلى ${srcWord}` : label;
        return `<div class="otl-step ${state}">
          <span class="otl-dot">${icon(state === 'done' ? 'check' : ic)}</span>
          <span class="otl-text"><b>${text}</b>
          ${at && state ? `<span class="otl-time num">${fmtTime(at)}</span>` : ''}</span>
        </div>`;
      }).join('');
    const d = o.driver || {};
    const hasDriver = Boolean(o.driverId || d.name || o.driverName);
    $('orderDriverSlot').innerHTML = hasDriver ? `
      <div class="driver-card driver-card-v32">
        <div class="dc-fare"><div class="lbl">المجموع</div><div class="val">${fmt(o.total)}</div></div>
        <div class="driver-info">
          <div class="driver-name"><span>${esc(d.name || o.driverName || 'الدلفري')}</span>${T.ratingText(d.rating)}</div>
          <div class="driver-car">${esc([d.vehicleType ? T.vehicleLabel(d) : 'دراجة نارية', d.car, d.color].filter(Boolean).join(' • '))}</div>
        </div>
        <div class="dc-photo-plate">
          ${T.driverAvatarHtml({ name: d.name || o.driverName, photoUrl: d.photoUrl })}
          ${T.plateHtml(d.plate, d.vehicleType)}
        </div>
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
        ${T.itemPricing(i).hasDiscount ? `<span class="note">${T.itemPriceHtml(i)}</span>` : ''}
        ${i.note ? `<span class="note">${esc(i.note)}</span>` : ''}</span>
        <b>${fmt((i.price || 0) * (i.qty || 1))}</b></div>`).join('')}
      ${o.itemsDiscount ? `<div class="oi"><span>الأصناف قبل الخصم</span><b>${fmt(o.subtotalBeforeDiscount)}</b></div>
      <div class="oi"><span>خصومات الأصناف</span><b>−${fmt(o.itemsDiscount)}</b></div>` : ''}
      <div class="oi"><span>مجموع الأصناف</span><b>${fmt(o.subtotal)}</b></div>
      ${o.discount ? `<div class="oi"><span>خصم أول طلب/كوبون</span><b>−${fmt(o.discount)}</b></div>` : ''}
      <div class="oi"><span>${o.fulfillment === 'pickup' ? 'الاستلام الذاتي' : 'رسم التوصيل'}</span><b>${o.fulfillment === 'pickup' ? 'بلا أجرة توصيل' : o.priceIncludesDelivery ? 'مشمول في الأسعار' : fmt(o.deliveryFee)}</b></div>
      ${o.fulfillment === 'pickup' && o.pickupCode ? `<div class="oi"><span><b>رمز الاستلام</b> — اعرضه عند المطعم/المتجر</span><b class="num" style="font-size:22px">${esc(o.pickupCode)}</b></div>` : ''}
      <div class="oi"><span><b>المجموع</b> • ${o.payment === 'superqi' ? 'سوبر كي' : o.payment === 'wallet' ? 'المحفظة' : o.payment === 'family' ? 'المحفظة العائلية' : 'نقداً عند الاستلام'}</span><b>${fmt(o.total)}</b></div>
      ${o.passengerFor && o.passengerFor.name ? `<div class="oi"><span>المستلم: ${esc(o.passengerFor.name)}${o.passengerFor.phone ? ' • ' + esc(o.passengerFor.phone) : ''}</span></div>` : ''}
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
    if (source) setMarker('source', [source.lat, source.lng], T.originIcon(), o.sourceName || srcWord);
    else clearMarker('source');
    if (home) setMarker('delivery', [home.lat, home.lng], T.destIcon(), 'بيتك');
    else clearMarker('delivery');
    if (driver) setVehicleMarker('orderDriver', driver, d, 'الدلفري',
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
    renderOrderRateSlot();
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
  async function cancelOrder() {
    if (!S.order) return;
    if (!await T.confirmDialog('إلغاء هذا الطلب؟ الإلغاء متاح قبل إسناد الدلفري إليه.')) return;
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
    if ($('flagIntercity')) $('flagIntercity').classList.toggle('on', S.flags.intercity);
    if ($('flagShared')) $('flagShared').classList.toggle('on', S.flags.shared);
    ['Scheduled', 'Intercity', 'Shared'].forEach((n) => {
      const el = $('quick' + n);
      if (el) el.classList.toggle('on', S.flags[n.toLowerCase()]);
    });
    S.flags.scheduled = false; /* v163: مجدولة محذوفة من واجهة الطلب */
    if ($('stageOptions').classList.contains('on')) loadQuotes();
    else renderQuotes();
  }


  /* ================= ميزات الزبون الإضافية (customer-plus) ================= */
  const DAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const FAV_KINDS = {
    home: { label: 'البيت', icon: 'home' },
    work: { label: 'العمل', icon: 'briefcase' },
    other: { label: 'مكان آخر', icon: 'heart' },
  };
  function favKind(f) {
    if (f && FAV_KINDS[f.kind]) return f.kind;
    if (f && f.label === 'البيت') return 'home';
    if (f && f.label === 'العمل') return 'work';
    return 'other';
  }
  function normalizeFav(f) {
    const kind = favKind(f);
    return {
      kind,
      label: (f && f.label) || (kind !== 'other' ? FAV_KINDS[kind].label : ''),
      name: (f && f.name) || '',
      lat: f && f.lat, lng: f && f.lng,
    };
  }
  function favTitle(f) { return f.label || FAV_KINDS[favKind(f)].label; }

  async function loadCustomerPlus(force = false) {
    if (!S.token) return null;
    if (S.plus && !force) return S.plus;
    try {
      const data = await api('/api/me/customer-plus', { token: S.token });
      S.plus = data;
      S.plusError = null;
      if (Array.isArray(data.favorites)) {
        S.favorites = data.favorites.map(normalizeFav);
        if (S.user) { S.user.favorites = S.favorites; saveSession(); }
      }
      renderFavorites();
      renderHomePlus();
      renderCheckoutFavChips();
      if ($('sosModal').classList.contains('on')) renderSosEmergency();
      return data;
    } catch (e) {
      S.plusError = e.message;
      renderHomePlus();
      return null;
    }
  }
  function plusErrorHtml(retryAttr) {
    return `<div class="card">${T.emptyState('alert', 'تعذّر تحميل بيانات حسابك الإضافية',
      S.plusError || 'حاول مجدداً بعد قليل.')}
      <button class="btn btn-ghost" type="button" ${retryAttr}>${icon('refresh')} حاول مجدداً</button></div>`;
  }

  /* ---------- الرئيسية: متكرر / إشعارات ---------- */
  function renderHomePlus() {
    const slot = $('homePlusSlot');
    if (!slot) return;
    if (!S.plus) { slot.innerHTML = ''; return; }
    const rec = (S.plus.recurring || []).filter((r) => r.active !== false);
    const cards = [];
    if (rec.length) {
      const r = rec[0];
      cards.push(`<button class="plus-home-card" type="button" data-plus-panel="recurring">
        ${icon('refresh')}<span><b>مشوار متكرر نشط: ${(r.days || []).map((d) => DAY_NAMES[d]).join('، ')} ${esc(r.time || '')}</b>
        <span>${esc(shortAddress(r.from && r.from.name, 'نقطة الانطلاق'))} ← ${esc(shortAddress(r.to && r.to.name, 'الوجهة'))} — اضغط للإدارة</span></span>
        <span class="chev">${icon('back')}</span></button>`);
    }
    slot.innerHTML = cards.join('');
    slot.querySelectorAll('[data-plus-panel]').forEach((el) =>
      el.addEventListener('click', () => openPanel('مشاويري المتكررة', PANELS[el.dataset.plusPanel])));
  }
  let pushGuideGeneration = 0;
  async function renderPushGuide() {
    const slot = $('pushGuideSlot');
    if (!slot || !S.user || !S.token) {
      if (slot) slot.innerHTML = '';
      return;
    }
    const generation = ++pushGuideGeneration;
    /* لا نظهر شريطاً كاذباً أثناء الفحص: إذن النظام قد يكون ممنوحاً
       والاشتراك يُسجَّل تلقائياً الآن عند الخادم. */
    slot.innerHTML = '';
    const result = await T.pushState(() => S.token, { autoRegister: true });
    if (generation !== pushGuideGeneration || !S.user) return;
    const state = result.state;
    if (state === 'on') {
      slot.innerHTML = '';
      try { localStorage.removeItem('wassalni-push-guide-dismissed'); } catch {}
      return;
    }
    /* شريط صغير قابل للإغلاق: من أغلقه لا يعود له كل فتح. عدّاد الجرس
       صار لغير المقروء في مركز الإشعارات، لا لحالة تفعيل الدفع. */
    try {
      if (localStorage.getItem('wassalni-push-guide-dismissed') === '1') {
        slot.innerHTML = '';
        return;
      }
    } catch {}
    const text = state === 'denied'
      ? 'إشعارات الطلبات محظورة من إعدادات الهاتف'
      : state === 'unregistered' && result.permission === 'granted'
        ? 'إشعارات الطلبات مسموحة لكن تسجيل الجهاز غير مكتمل'
        : state === 'ios-install'
          ? 'أضف التطبيق للشاشة الرئيسية لتفعيل إشعارات الطلبات'
          : 'إشعارات الطلبات غير مفعّلة';
    const action = state === 'unregistered' && result.permission === 'granted' ? 'إكمال' : 'تفعيل';
    slot.innerHTML = `<div class="push-guide" role="status">
      ${icon('volume')}
      <span class="push-guide-text">${text}</span>
      ${state !== 'unsupported' && state !== 'ios-install'
        ? `<button class="btn btn-yellow btn-sm" type="button" data-push-guide-btn>${action}</button>` : ''}
      <button class="push-guide-close" type="button" data-push-guide-close aria-label="إغلاق">${icon('x')}</button>
    </div>`;
    const btn = slot.querySelector('[data-push-guide-btn]');
    if (btn) btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await T.enablePush(() => S.token);
        T.toast('فُعّلت الإشعارات — ستصلك نغمة عند الطلبات حتى والتطبيق مغلق');
      } catch (e) { T.toast(e.message, 6500); }
      renderPushGuide();
    });
    slot.querySelector('[data-push-guide-close]').addEventListener('click', () => {
      try { localStorage.setItem('wassalni-push-guide-dismissed', '1'); } catch {}
      slot.innerHTML = '';
    });
  }
  /* ---------- مفضلة: بيت/عمل/أخرى عند الانطلاق والمقصد والدبوس ---------- */
  function renderSearchQuickFav() {
    const box = $('searchQuickFav');
    if (!box) return;
    const favs = S.favorites || [];
    if (!favs.length) {
      box.innerHTML = `<button class="plus-inline-link" type="button" data-manage-fav>
        ${icon('heart')} احفظ بيتك وعملك لتختارهما بلمسة واحدة</button>`;
    } else {
      box.innerHTML = `<div class="fav-target-row">
          <span class="small muted">أماكني المحفوظة:</span>
          <span class="seg-mini" role="group" aria-label="تطبيق المكان المحفوظ على">
            <button type="button" data-fav-target="from" class="${S.favTarget === 'from' ? 'on' : ''}">للانطلاق</button>
            <button type="button" data-fav-target="to" class="${S.favTarget === 'to' ? 'on' : ''}">للمقصد</button>
          </span>
          <button class="plus-inline-link" type="button" data-manage-fav>إدارة</button>
        </div>
        <div class="chips">${favs.map((f, i) => `
          <button class="chip" type="button" data-quick-fav="${i}">${icon(FAV_KINDS[favKind(f)].icon)}<span>${esc(favTitle(f))}</span></button>`).join('')}
        </div>`;
    }
    box.querySelectorAll('[data-fav-target]').forEach((el) =>
      el.addEventListener('click', () => { S.favTarget = el.dataset.favTarget; renderSearchQuickFav(); }));
    box.querySelectorAll('[data-quick-fav]').forEach((el) =>
      el.addEventListener('click', () => {
        const f = favs[Number(el.dataset.quickFav)];
        const place = { name: f.name, lat: f.lat, lng: f.lng };
        if (S.favTarget === 'from') { setFrom(place); $('inputTo').focus(); }
        else { setTo(place); goOptions(); }
      }));
    const manage = box.querySelector('[data-manage-fav]');
    if (manage) manage.addEventListener('click', () => openPanel('أماكني المفضلة', PANELS.favorites));
  }
  function renderPickFavRow() {
    const row = $('pickFavRow');
    if (!row) return;
    const favs = S.favorites || [];
    row.innerHTML = favs.length
      ? `<span class="small muted">أو اختر مكاناً محفوظاً:</span>` + favs.map((f, i) =>
        `<button class="mini-btn" type="button" data-pick-fav="${i}">${icon(FAV_KINDS[favKind(f)].icon)}${esc(favTitle(f))}</button>`).join('')
      : '';
    row.querySelectorAll('[data-pick-fav]').forEach((el) =>
      el.addEventListener('click', () => {
        const f = favs[Number(el.dataset.pickFav)];
        const place = { name: f.name, lat: f.lat, lng: f.lng };
        const field = S.picking; const flow = S.pickFlow;
        stopPicking();
        if (field === 'from') {
          setFrom(place, false);
          /* المقصد لا يُحدد وحده: حتى إن وُجد سابقاً يمر الزبون بشاشة
             المقصد ليؤكده أو يعدّله بنفسه قبل خيارات الرحلة */
          if (flow) { startPicking('to', 'stageOptions', true); return; }
          $('inputTo').focus();
        } else if (field === 'delivery') {
          S.deliveryPlace = place;
          $('deliveryAddress').value = place.name;
          renderCheckout();
        } else { setTo(place); goOptions(); }
      }));
  }
  async function savePinAsFavorite(kind) {
    if (!S.map || !S.picking) return;
    const c = S.map.getCenter();
    let place = pickResolved;
    if (!place || Math.abs(place.lat - c.lat) > 0.00001 || Math.abs(place.lng - c.lng) > 0.00001) {
      place = { name: await T.reverseName(c.lat, c.lng), lat: c.lat, lng: c.lng };
    }
    const existing = (S.favorites || []).filter((f) => !(kind !== 'other' && favKind(f) === kind));
    const next = [...existing, { kind, label: FAV_KINDS[kind].label, name: place.name, lat: place.lat, lng: place.lng }];
    if (await saveFavorites(next)) toast(`حُفظت هذه النقطة: ${FAV_KINDS[kind].label}`);
    renderPickFavRow();
  }
  function renderCheckoutFavChips() {
    const box = $('checkoutFavChips');
    if (!box) return;
    const favs = S.favorites || [];
    box.innerHTML = favs.map((f, i) =>
      `<button class="chip" type="button" data-checkout-fav="${i}">${icon(FAV_KINDS[favKind(f)].icon)}<span>التوصيل إلى ${esc(favTitle(f))}</span></button>`).join('');
    box.querySelectorAll('[data-checkout-fav]').forEach((el) =>
      el.addEventListener('click', () => {
        const f = favs[Number(el.dataset.checkoutFav)];
        S.deliveryPlace = { name: f.name, lat: f.lat, lng: f.lng };
        $('deliveryAddress').value = f.name;
        renderCheckout();
        toast(`حُدد عنوان التوصيل: ${favTitle(f)}`);
      }));
  }

  /* ---------- طلب لشخص آخر ---------- */
  function ensurePassengerSlot(kind) {
    const slot = $(kind === 'ride' ? 'ridePassengerSlot' : 'orderPassengerSlot');
    if (!slot || slot.dataset.built) return;
    slot.dataset.built = '1';
    slot.innerHTML = `<div class="plus-box">
      <button class="plus-toggle" type="button" data-pf-toggle aria-expanded="false">
        ${icon('users')}<span><b>${kind === 'ride' ? 'طلب المشوار لشخص آخر' : 'طلب التوصيل لشخص آخر'}</b>
        <span>${kind === 'ride' ? 'سيظهر اسم الراكب ورقمه للسائق بدلاً منك' : 'سيظهر اسم المستلم ورقمه للدلفري بدلاً منك'}</span></span>
        <span class="switch" aria-hidden="true"><i></i></span>
      </button>
      <div class="plus-fields hidden" data-pf-fields>
        <div class="field"><label>${kind === 'ride' ? 'اسم الراكب' : 'اسم المستلم'}</label>
          <input class="input" type="text" data-pf-name placeholder="مثال: أحمد محمد" autocomplete="off"></div>
        <div class="field" style="margin:0"><label>${kind === 'ride' ? 'رقم هاتف الراكب' : 'رقم هاتف المستلم'}</label>
          <input class="input ltr" type="tel" inputmode="tel" data-pf-phone placeholder="07xxxxxxxxx" autocomplete="off"></div>
      </div>
    </div>`;
    const toggle = slot.querySelector('[data-pf-toggle]');
    toggle.addEventListener('click', () => {
      const on = slot.dataset.on !== '1';
      slot.dataset.on = on ? '1' : '';
      toggle.setAttribute('aria-expanded', String(on));
      slot.querySelector('.switch').classList.toggle('on', on);
      slot.querySelector('[data-pf-fields]').classList.toggle('hidden', !on);
      if (on) slot.querySelector('[data-pf-name]').focus();
    });
  }
  /* null = لنفسي، undefined = خطأ إدخال (رسالة ظهرت)، غير ذلك {name,phone} */
  function getPassengerFor(kind) {
    ensurePassengerSlot(kind);
    const slot = $(kind === 'ride' ? 'ridePassengerSlot' : 'orderPassengerSlot');
    if (!slot || slot.dataset.on !== '1') return null;
    const name = slot.querySelector('[data-pf-name]').value.trim();
    const phone = slot.querySelector('[data-pf-phone]').value.replace(/[\s-]/g, '');
    if (name.length < 2) { toast('أدخل اسم الشخص الذي تطلب له'); slot.querySelector('[data-pf-name]').focus(); return undefined; }
    if (!/^07\d{9}$/.test(phone)) {
      toast('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
      slot.querySelector('[data-pf-phone]').focus();
      return undefined;
    }
    return { name, phone };
  }
  function passengerNoteHtml(pf, kind) {
    if (!pf || !pf.name) return '';
    return `<div class="banner banner-info" style="margin-bottom:12px">${icon('users')}<div>
      <b>${kind === 'order' ? 'هذا الطلب لشخص آخر' : 'هذا المشوار لشخص آخر'}: ${esc(pf.name)}</b>
      ${pf.phone ? `<span class="num">${esc(pf.phone)}</span>` : ''}</div></div>`;
  }

  /* ---------- مشوار متكرر من شاشة الخيارات ---------- */
  function ensureRecurringSlot() {
    const slot = $('rideRecurringSlot');
    if (!slot || slot.dataset.built) return;
    slot.dataset.built = '1';
    slot.innerHTML = `<div class="plus-box">
      <button class="plus-toggle" type="button" data-rec-toggle aria-expanded="false">
        ${icon('refresh')}<span><b>تكرار هذا المشوار أسبوعياً</b>
        <span>نفس الانطلاق والمقصد في أيام ووقت تختارهما — تديره لاحقاً من حسابك</span></span>
        <span class="switch" aria-hidden="true"><i></i></span>
      </button>
      <div class="plus-fields hidden" data-rec-fields>
        <p class="section-label" style="margin-top:0">${icon('calendar')} أيام التكرار</p>
        <div class="chips" data-rec-days>${DAY_NAMES.map((d, i) =>
          `<button class="chip" type="button" data-rec-day="${i}"><span>${d}</span></button>`).join('')}</div>
        <div class="field" style="margin-top:12px"><label>وقت الانطلاق</label>
          <input class="input ltr" type="time" data-rec-time></div>
        <button class="btn btn-ghost" type="button" data-rec-save>${icon('check')} حفظ كمشوار متكرر</button>
        <p class="small muted" style="margin-top:8px;line-height:1.7">الحفظ لا يطلب مشواراً الآن؛ يُنشأ الطلب تلقائياً في كل يوم ووقت اخترتهما ما دام المتكرر مفعّلاً.</p>
      </div>
    </div>`;
    const toggle = slot.querySelector('[data-rec-toggle]');
    toggle.addEventListener('click', () => {
      const on = slot.dataset.on !== '1';
      slot.dataset.on = on ? '1' : '';
      toggle.setAttribute('aria-expanded', String(on));
      slot.querySelector('.switch').classList.toggle('on', on);
      slot.querySelector('[data-rec-fields]').classList.toggle('hidden', !on);
    });
    slot.querySelectorAll('[data-rec-day]').forEach((el) =>
      el.addEventListener('click', () => el.classList.toggle('on')));
    slot.querySelector('[data-rec-save]').addEventListener('click', saveRecurringFromOptions);
  }
  async function saveRecurringFromOptions() {
    const slot = $('rideRecurringSlot');
    if (!S.from || !S.to) { toast('حدّد نقطة الانطلاق والمقصد أولاً'); return; }
    const days = [...slot.querySelectorAll('[data-rec-day].on')].map((el) => Number(el.dataset.recDay));
    const time = slot.querySelector('[data-rec-time]').value;
    if (!days.length) { toast('اختر يوماً واحداً على الأقل للتكرار'); return; }
    if (!/^\d{2}:\d{2}$/.test(time)) { toast('اختر وقت انطلاق المشوار المتكرر'); return; }
    const pf = getPassengerFor('ride');
    if (pf === undefined) return;
    const btn = slot.querySelector('[data-rec-save]');
    btn.disabled = true;
    try {
      await api('/api/me/recurring', {
        method: 'POST', token: S.token,
        body: {
          from: S.from, to: S.to, category: S.category, payment: S.payment,
          days, time, passengerFor: pf, active: true,
        },
      });
      toast('حُفظ مشوارك المتكرر — تديره من «مشاويري المتكررة» في حسابك', 5200);
      loadCustomerPlus(true);
    } catch (e) { toast(e.message, 5200); }
    finally { btn.disabled = false; }
  }

  /* ---------- مشاركة رابط حي ---------- */
  function renderShareBox() {
    const box = $('shareLiveBox');
    if (!box) return;
    const info = S.shareInfo;
    if (!info || !S.ride || info.rideId !== S.ride.id) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="share-live-box">
      <b>${icon('share')} رابط تتبع حي لمشوارك</b>
      <span class="small muted">من يفتح الرابط يرى حالة المشوار وموقع السائق والوصول المتوقع فقط — بلا حساب وبلا رقم هاتفك.${info.expiresAt ? ` ينتهي الرابط ${fmtDateTime(info.expiresAt)}.` : ''}</span>
      <div class="share-live-row">
        <input class="input ltr" type="text" readonly value="${esc(info.url)}" data-share-url aria-label="رابط التتبع الحي">
        <button class="btn btn-ghost btn-sm" type="button" data-share-copy>${icon('copy')} نسخ</button>
      </div>
      <div class="share-live-row">
        <button class="btn btn-primary btn-sm" type="button" data-share-send>${icon('send')} مشاركة الرابط</button>
        <button class="btn btn-outline btn-sm" type="button" data-share-stop>إيقاف المشاركة</button>
      </div>
    </div>`;
    box.querySelector('[data-share-copy]').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(info.url); toast('نُسخ رابط التتبع الحي'); }
      catch { box.querySelector('[data-share-url]').select(); toast('انسخ الرابط يدوياً من الخانة'); }
    });
    box.querySelector('[data-share-send]').addEventListener('click', async () => {
      const res = await T.shareText('تتبع مشواري — وصلني',
        `تابع مشواري لحظة بلحظة من هذا الرابط: ${info.url}`);
      if (res === 'copied') toast('نُسخ رابط التتبع الحي، الصقه لمن تريد');
      if (res === 'failed') toast('تعذّرت المشاركة على هذا الجهاز — انسخ الرابط يدوياً');
    });
    box.querySelector('[data-share-stop]').addEventListener('click', async () => {
      try {
        await api(`/api/rides/${encodeURIComponent(info.rideId)}/share`,
          { method: 'DELETE', token: S.token });
        S.shareInfo = null;
        renderShareBox();
        toast('أُوقفت مشاركة رابط التتبع — لم يعد الرابط يعمل');
      } catch (e) { toast(e.message); }
    });
  }
  async function shareRideText() {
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

  /* ---------- طوارئ: جهة اتصال محفوظة ---------- */
  function emergencyContact() {
    return (S.plus && S.plus.emergencyContact) || null;
  }
  function renderSosEmergency() {
    const box = $('sosEmergency');
    if (!box) return;
    const contact = emergencyContact();
    if (contact && contact.phone) {
      box.innerHTML = `<div class="sos-contact">
        <b>${icon('shield')} جهة طوارئك المحفوظة: ${esc(contact.name || '')}</b>
        <span class="num">${esc(contact.phone)}</span>
        <button class="btn btn-danger" type="button" data-sos-alert>تنبيه جهة الطوارئ بموقعي الآن</button>
        <div data-sos-result></div>
      </div>`;
      box.querySelector('[data-sos-alert]').addEventListener('click', sosAlertContact);
      return;
    }
    box.innerHTML = `<div class="sos-contact">
      <b>${icon('shield')} احفظ جهة طوارئ تثق بها</b>
      <span class="small muted">عند الضغط على زر التنبيه نجهّز لك رسالة واتساب وSMS فيها موقعك الحالي لترسلها لها فوراً.</span>
      <div class="field"><label>اسم جهة الطوارئ</label>
        <input class="input" type="text" data-sos-name placeholder="مثال: أخي محمد" autocomplete="off"></div>
      <div class="field"><label>رقم هاتفها</label>
        <input class="input ltr" type="tel" inputmode="tel" data-sos-phone placeholder="07xxxxxxxxx" autocomplete="off"></div>
      <button class="btn btn-primary" type="button" data-sos-save>حفظ جهة الطوارئ</button>
    </div>`;
    box.querySelector('[data-sos-save]').addEventListener('click', async () => {
      const name = box.querySelector('[data-sos-name]').value.trim();
      const phone = box.querySelector('[data-sos-phone]').value.replace(/[\s-]/g, '');
      if (name.length < 2) { toast('أدخل اسم جهة الطوارئ'); return; }
      if (!/^07\d{9}$/.test(phone)) { toast('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً'); return; }
      try {
        await api('/api/me/emergency-contact',
          { method: 'PUT', token: S.token, body: { name, phone } });
        toast('حُفظت جهة طوارئك');
        await loadCustomerPlus(true);
        renderSosEmergency();
      } catch (e) { toast(e.message); }
    });
  }
  async function sosAlertContact() {
    const box = $('sosEmergency');
    const result = box.querySelector('[data-sos-result]');
    if (!S.ride) { toast('تنبيه جهة الطوارئ متاح أثناء مشوار جارٍ'); return; }
    result.innerHTML = '<div class="searching-note"><span class="spinner"></span>جارٍ تحديد موقعك وتجهيز الرسالة…</div>';
    try {
      let loc = S.driverLoc || (S.ride.from && { lat: S.ride.from.lat, lng: S.ride.from.lng });
      try { loc = await T.geolocate(); } catch { /* نستخدم موقع المشوار المعروف */ }
      if (!loc) throw new Error('تعذّر تحديد موقعك الآن');
      const data = await api(`/api/rides/${encodeURIComponent(S.ride.id)}/sos`, {
        method: 'POST', token: S.token, body: { lat: loc.lat, lng: loc.lng },
      });
      result.innerHTML = `<p class="small" style="line-height:1.7;margin:10px 0">رسالتك جاهزة بموقعك الحالي${data.contact && data.contact.name ? ` إلى ${esc(data.contact.name)}` : ''} — اختر طريقة الإرسال:</p>
        <div class="share-live-row">
          ${data.whatsappUrl ? `<a class="btn btn-whatsapp btn-sm" href="${esc(data.whatsappUrl)}" target="_blank" rel="noopener">${icon('chat')} إرسال واتساب</a>` : ''}
          ${data.smsUrl ? `<a class="btn btn-primary btn-sm" href="${esc(data.smsUrl)}">${icon('send')} إرسال SMS</a>` : ''}
        </div>`;
    } catch (e) {
      result.innerHTML = '';
      toast(e.message, 5500);
    }
  }

  /* ---------- تقييم مفصل بأسباب ---------- */
  const RIDE_REASONS = {
    pos: ['قيادة آمنة', 'سيارة نظيفة', 'وصل في الموعد', 'تعامل راقٍ', 'عرف الطريق جيداً'],
    neg: ['تأخر عن الموعد', 'قيادة متهورة', 'سيارة غير نظيفة', 'تعامل غير لائق', 'طريق أطول من اللازم'],
  };
  const ORDER_REASONS = {
    pos: ['جودة ممتازة', 'تغليف جيد', 'توصيل سريع', 'تعامل راقٍ من الدلفري', 'الطلب كامل'],
    neg: ['جودة ضعيفة', 'تغليف سيئ', 'تأخر التوصيل', 'نقص في الأصناف', 'وصل بارداً/تالفاً'],
  };
  function reasonChipsHtml(kind, stars, selected) {
    if (!stars) return '<p class="small muted">اختر عدد النجوم لتظهر أسباب التقييم</p>';
    const list = (kind === 'ride' ? RIDE_REASONS : ORDER_REASONS)[stars >= 4 ? 'pos' : 'neg'];
    return list.map((r) =>
      `<button class="chip ${selected.has(r) ? 'on' : ''}" type="button" data-reason="${esc(r)}"><span>${esc(r)}</span></button>`).join('');
  }
  function renderRateReasons() {
    const box = $('rateReasons');
    if (!box) return;
    box.innerHTML = reasonChipsHtml('ride', S.rating, S.rateReasons);
    box.querySelectorAll('[data-reason]').forEach((el) =>
      el.addEventListener('click', () => {
        const r = el.dataset.reason;
        if (S.rateReasons.has(r)) S.rateReasons.delete(r); else S.rateReasons.add(r);
        renderRateReasons();
      }));
  }
  function existingRating(kind, entityId) {
    const list = (S.plus && S.plus.ratings) || [];
    return list.find((r) => r.kind === kind && String(r.entityId) === String(entityId)) || null;
  }
  function ratingSummaryHtml(r) {
    if (!r) return '';
    const reply = r.adminReply || r.reply || '';
    return `<div class="rating-done">
      <div>${[1, 2, 3, 4, 5].map((n) => starIcon(n <= r.stars, 'ic-star')).join('')}
      <b>قيّمت ${fmtNum(r.stars)} من 5</b></div>
      ${(r.reasons || []).length ? `<div class="chips" style="margin-top:8px">${r.reasons.map((x) =>
        `<span class="chip on"><span>${esc(x)}</span></span>`).join('')}</div>` : ''}
      ${r.comment ? `<p class="small muted" style="margin-top:8px">«${esc(r.comment)}»</p>` : ''}
      ${reply ? `<span class="support-reply"><b>رد الإدارة:</b> ${esc(reply)}</span>`
        : '<p class="small muted" style="margin-top:8px">وصل تقييمك إلى الإدارة — إن ردّت عليه سيظهر ردها هنا.</p>'}
    </div>`;
  }
  async function submitRating(kind, entityId, stars, reasons, comment) {
    const data = await api('/api/me/ratings', {
      method: 'POST', token: S.token,
      body: { kind, entityId, stars, reasons: [...reasons], comment: comment || undefined },
    });
    await loadCustomerPlus(true);
    return data.rating || data;
  }
  function renderOrderRateSlot() {
    const slot = $('orderRateSlot');
    const o = S.order;
    if (!slot || !o) return;
    if (o.status !== 'delivered') { slot.innerHTML = ''; slot.dataset.for = ''; return; }
    if (slot.dataset.for === String(o.id) && slot.innerHTML) return;
    slot.dataset.for = String(o.id);
    const done = existingRating('order', o.id);
    if (done) {
      slot.innerHTML = `<div class="card" style="margin-top:14px"><h3>تقييمك لهذا الطلب</h3>${ratingSummaryHtml(done)}</div>`;
      return;
    }
    S.orderRate = { stars: 0, reasons: new Set() };
    slot.innerHTML = `<div class="card" style="margin-top:14px">
      <h3>كيف كان طلبك من ${esc(o.sourceName || 'المطعم/المتجر')}؟</h3>
      <div class="rate-stars" data-order-stars role="radiogroup" aria-label="تقييم الطلب"></div>
      <div class="reason-chips" data-order-reasons></div>
      <div class="field" style="margin-top:10px">
        <input class="input" type="text" data-order-rate-comment placeholder="تعليق اختياري عن الطلب" maxlength="300"></div>
      <button class="btn btn-primary" type="button" data-order-rate-send>إرسال التقييم</button>
      <div data-order-rate-reply></div>
    </div>`;
    const paint = () => {
      slot.querySelector('[data-order-stars]').innerHTML = [1, 2, 3, 4, 5].map((n) =>
        `<button type="button" data-ostar="${n}" class="${n <= S.orderRate.stars ? 'on' : ''}" aria-label="${n} نجوم">${starIcon(n <= S.orderRate.stars)}</button>`).join('');
      slot.querySelectorAll('[data-ostar]').forEach((el) =>
        el.addEventListener('click', () => { S.orderRate.stars = Number(el.dataset.ostar); paint(); }));
      const rb = slot.querySelector('[data-order-reasons]');
      rb.innerHTML = reasonChipsHtml('order', S.orderRate.stars, S.orderRate.reasons);
      rb.querySelectorAll('[data-reason]').forEach((el) =>
        el.addEventListener('click', () => {
          const r = el.dataset.reason;
          if (S.orderRate.reasons.has(r)) S.orderRate.reasons.delete(r); else S.orderRate.reasons.add(r);
          paint();
        }));
    };
    paint();
    slot.querySelector('[data-order-rate-send]').addEventListener('click', async (ev) => {
      if (!S.orderRate.stars) { toast('اختر عدد النجوم أولاً'); return; }
      ev.currentTarget.disabled = true;
      try {
        const rating = await submitRating('order', o.id, S.orderRate.stars,
          S.orderRate.reasons, slot.querySelector('[data-order-rate-comment]').value.trim());
        toast('شكراً لتقييمك، يساعدنا نحسّن الخدمة');
        slot.dataset.for = '';
        if (rating && (rating.adminReply || rating.reply)) {
          slot.querySelector('[data-order-rate-reply]').innerHTML = ratingSummaryHtml(rating);
        } else renderOrderRateSlot();
      } catch (e) { toast(e.message, 5200); ev.currentTarget.disabled = false; }
    });
  }
  /* ---------- إعادة طلب بضغطة ---------- */
  async function reorderCheck(orderId) {
    openPlusModal('إعادة الطلب', '<div class="searching-note"><span class="spinner"></span>جارٍ فحص توفر الأصناف وأسعارها الحالية…</div>');
    try {
      const data = await api(`/api/me/orders/${encodeURIComponent(orderId)}/reorder-check`,
        { method: 'POST', token: S.token });
      const items = data.items || [];
      const unavailable = data.unavailable || items.filter((i) => i.available === false);
      const changes = data.priceChanges || items.filter((i) => i.priceChanged);
      const available = items.filter((i) => i.available !== false);
      const total = available.reduce((sum, i) => sum + (i.price || 0) * (i.qty || 1), 0);
      $('plusModalBody').innerHTML = `
        <p class="small muted" style="line-height:1.7;margin-bottom:10px">طلبك السابق من <b>${esc(data.sourceName || '')}</b> بأسعار اليوم:</p>
        ${items.map((i) => `<div class="fare-line">
          <span>${fmtNum(i.qty || 1)} × ${esc(i.name)}
            ${i.available === false ? '<span class="disc"> — غير متوفر الآن</span>' : ''}
            ${i.priceChanged ? `<span class="disc"> — تغيّر السعر من ${fmt(i.oldPrice)} إلى ${fmt(i.price)}</span>` : ''}
          </span><b>${i.available === false ? '—' : fmt((i.price || 0) * (i.qty || 1))}</b></div>`).join('')}
        <div class="fare-line total"><span>مجموع المتوفر</span><b>${fmt(total)}</b></div>
        ${unavailable.length ? `<p class="small" style="color:var(--danger);font-weight:700;margin-top:8px">${fmtNum(unavailable.length)} صنف غير متوفر لن يُضاف إلى السلة.</p>` : ''}
        ${changes.length ? `<p class="small" style="color:var(--warn);font-weight:700;margin-top:8px">تغيّر سعر ${fmtNum(changes.length)} صنف منذ طلبك السابق — الأسعار أعلاه هي الحالية.</p>` : ''}
        <button class="btn btn-yellow" type="button" data-reorder-add ${available.length ? '' : 'disabled'} style="margin-top:14px">
          ${icon('basket')} إضافة المتوفر إلى السلة ومراجعة الطلب</button>`;
      const addBtn = $('plusModalBody').querySelector('[data-reorder-add]');
      if (addBtn) addBtn.addEventListener('click', async () => {
        addBtn.disabled = true;
        try {
          const type = ['market', 'sweets', 'vegetables', 'pharmacy'].includes(data.section || data.type) ? (data.section || data.type) : (data.type === 'market' ? 'market' : 'restaurant');
          const srcData = await api(sourceApiPath(type, data.sourceId), { token: S.token });
          const entity = srcData.restaurant || srcData.store || srcData;
          const menu = entity.menu || entity.products || [];
          const src = { ...entity, items: menu, type };
          if (S.cart && S.cart.sourceId !== src.id && cartCount() > 0
            && !await T.confirmDialog(`سلتك الحالية من «${S.cart.sourceName}». إعادة الطلب ستفرّغها. متابعة؟`)) {
            addBtn.disabled = false; return;
          }
          S.cart = null;
          let added = 0;
          available.forEach((i) => {
            const fresh = menu.find((m) => m.id === i.itemId);
            if (fresh && itemAvailable(fresh)) { setCartQty(fresh, i.qty || 1, src); added += 1; }
          });
          if (!added) { toast('الأصناف لم تعد متوفرة الآن — جرّب لاحقاً', 5200); addBtn.disabled = false; return; }
          closePlusModal();
          closePanel();
          S.source = src;
          openCheckout();
          toast('أُضيف طلبك السابق إلى السلة بأسعار اليوم — راجعه وأكّده');
        } catch (e) { toast(e.message, 5200); addBtn.disabled = false; }
      });
    } catch (e) {
      $('plusModalBody').innerHTML = T.emptyState('alert', 'تعذّر فحص إعادة الطلب', e.message);
    }
  }

  /* ---------- فواتير وتصدير سجل ---------- */
  function openPlusModal(title, html) {
    $('plusModalTitle').textContent = title;
    $('plusModalBody').innerHTML = html;
    $('plusModal').classList.add('on');
  }
  function closePlusModal() { $('plusModal').classList.remove('on'); }
  function invoiceKindLabel(kind) { return kind === 'ride' ? 'فاتورة مشوار' : 'فاتورة طلب توصيل'; }
  function invoiceLines(inv) {
    const lines = [];
    const items = inv.items || inv.lines || [];
    items.forEach((i) => {
      const d = T.itemPricing(i);
      lines.push([
        `${fmtNum(i.qty || 1)} × ${i.name || i.label || 'صنف'}`
          + (d.hasDiscount ? ` (خصم ${fmtNum(d.discountPercent)}%: ${fmt(d.originalPrice)} ← ${fmt(d.finalPrice)})` : ''),
        fmt(i.amount ?? ((i.price || 0) * (i.qty || 1))),
      ]);
    });
    if (inv.from || inv.to) {
      lines.push(['من', (inv.from && inv.from.name) || '—']);
      lines.push(['إلى', (inv.to && inv.to.name) || '—']);
    }
    if (inv.sourceName) lines.push(['المصدر', inv.sourceName]);
    if (inv.itemsDiscount) {
      lines.push(['الأصناف قبل الخصم', fmt(inv.subtotalBeforeDiscount)]);
      lines.push(['خصومات الأصناف', '−' + fmt(inv.itemsDiscount)]);
    }
    if (inv.subtotal != null) lines.push(['مجموع الأصناف', fmt(inv.subtotal)]);
    if (inv.deliveryFee != null) lines.push(['رسم التوصيل', fmt(inv.deliveryFee)]);
    if (inv.discount) lines.push(['خصم أول طلب/كوبون', '−' + fmt(inv.discount)]);
    if (inv.secondDestination) lines.push(['مقصد ثانٍ', inv.secondDestination.name || '—']);
    if (inv.roundTrip) lines.push(['مرجع — رجوع لنقطة الانطلاق',
      inv.routeFare && inv.routeFare.oneWayFare
        ? `${fmt(inv.routeFare.oneWayFare)} × 2` : 'يشمل الرجوع لنقطة الانطلاق']);
    { const ol = rideOptionsLabel(inv.options); if (ol) lines.push(['خيارات الرحلة', ol]); }
    if (inv.stopPause && inv.stopPause.totalFee > 0) lines.push([`رسم توقف (${fmtNum(inv.stopPause.totalBillableMin || 0)} دقيقة بعد ٣ مجانية)`, fmt(inv.stopPause.totalFee)]);
    if (inv.payment) lines.push(['طريقة الدفع', T.paymentLabel(inv.payment)]);
    lines.push(['المجموع', fmt(inv.total)]);
    return lines;
  }
  function invoiceText(inv) {
    return [`وصلني — ${invoiceKindLabel(inv.kind)}`,
      `رقم الفاتورة: ${inv.number || inv.id || '—'}`,
      `التاريخ: ${fmtDateTime(inv.createdAt || inv.issuedAt || inv.at)}`,
      ...invoiceLines(inv).map(([k, v]) => `${k}: ${String(v).replace(/<[^>]+>/g, '')}`),
    ].join('\n');
  }
  async function viewInvoice(kind, id) {
    openPlusModal(invoiceKindLabel(kind),
      '<div class="searching-note"><span class="spinner"></span>جارٍ تحميل الفاتورة…</div>');
    try {
      const data = await api(`/api/me/invoices/${encodeURIComponent(kind)}/${encodeURIComponent(id)}`,
        { token: S.token });
      const inv = { kind, ...(data.invoice || data) };
      $('plusModalBody').innerHTML = `
        <div class="fare-line"><span>رقم الفاتورة</span><b class="num">${esc(inv.number || inv.id || id)}</b></div>
        <div class="fare-line"><span>التاريخ</span><b>${fmtDateTime(inv.createdAt || inv.issuedAt || inv.at)}</b></div>
        ${invoiceLines(inv).map(([k, v]) =>
          `<div class="fare-line ${k === 'المجموع' ? 'total' : ''}"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
        <div class="share-live-row" style="margin-top:14px">
          <button class="btn btn-ghost btn-sm" type="button" data-inv-download>${icon('download')} تنزيل الفاتورة</button>
          <button class="btn btn-primary btn-sm" type="button" data-inv-share>${icon('share')} مشاركة الفاتورة</button>
        </div>`;
      $('plusModalBody').querySelector('[data-inv-download]').addEventListener('click', () => {
        const blob = new Blob(['\ufeff' + invoiceText(inv)], { type: 'text/plain;charset=utf-8' });
        downloadBlob(blob, `wassalni-invoice-${inv.number || inv.id || id}.txt`);
        toast('نُزّلت الفاتورة على جهازك');
      });
      $('plusModalBody').querySelector('[data-inv-share]').addEventListener('click', async () => {
        const res = await T.shareText(invoiceKindLabel(kind) + ' — وصلني', invoiceText(inv));
        if (res === 'copied') toast('نُسخت الفاتورة، الصقها لمن تريد');
        if (res === 'failed') toast('تعذّرت مشاركة الفاتورة على هذا الجهاز');
      });
    } catch (e) {
      $('plusModalBody').innerHTML = T.emptyState('alert', 'تعذّر تحميل الفاتورة', e.message);
    }
  }
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  async function exportHistoryCsv(btn) {
    if (btn) btn.disabled = true;
    try {
      const res = await fetch('/api/me/history.csv', {
        headers: S.token ? { Authorization: 'Bearer ' + S.token } : {},
        credentials: 'same-origin',
      });
      if (!res.ok) throw new Error('تعذّر تصدير سجلّك الآن — حاول مجدداً بعد قليل');
      downloadBlob(await res.blob(), 'wassalni-history.csv');
      toast('نُزّل سجل مشاويرك وطلباتك ملف CSV');
    } catch (e) { toast(e.message, 5200); }
    finally { if (btn) btn.disabled = false; }
  }
  function invoicesCardHtml(invoices) {
    if (!invoices || !invoices.length) {
      return `<div class="card wallet-card invoices-card"><h3>فواتيري</h3>
        ${T.emptyState('doc', 'لا فواتير بعد', 'فواتير مشاويرك وطلباتك المكتملة ستظهر هنا لعرضها وتنزيلها ومشاركتها.')}</div>`;
    }
    return `<div class="card wallet-card invoices-card"><h3>فواتيري</h3>${invoices.map((inv) => `
      <button class="list-row invoice-row" type="button" data-invoice-row="${esc(inv.kind)}:${esc(inv.id || inv.entityId)}">
        <span class="row-ic">${icon(inv.kind === 'ride' ? 'car' : 'bag')}</span>
        <span class="row-main"><span class="row-title">${invoiceKindLabel(inv.kind)}${inv.sourceName ? ' — ' + esc(inv.sourceName) : ''}</span>
        <br><span class="row-sub">${fmtDateTime(inv.createdAt || inv.issuedAt || inv.at)}${inv.number ? ' • رقم <bdi class="invoice-number">' + esc(inv.number) + '</bdi>' : ''}</span></span>
        <span class="row-end"><b class="num">${fmt(inv.total)}</b></span>
      </button>`).join('')}</div>`;
  }
  function bindInvoiceRows(root) {
    root.querySelectorAll('[data-invoice-row]').forEach((el) =>
      el.addEventListener('click', () => {
        const [kind, id] = el.dataset.invoiceRow.split(':');
        viewInvoice(kind, id);
      }));
  }

  /* ---------- سلة محفوظة واستعادتها وفحص تغيّرها ---------- */
  const CART_KEY = 'wassalni-cart-v1';
  function persistCart() {
    try {
      if (!S.cart || !cartCount()) { localStorage.removeItem(CART_KEY); return; }
      localStorage.setItem(CART_KEY, JSON.stringify({
        type: S.cart.type, sourceId: S.cart.sourceId, sourceName: S.cart.sourceName,
        items: [...S.cart.items.values()].map((l) => ({ item: l.item, qty: l.qty, note: l.note || '' })),
        deliveryAddress: $('deliveryAddress') ? $('deliveryAddress').value : '',
        deliveryPlace: S.deliveryPlace, savedAt: Date.now(),
      }));
    } catch { /* التخزين المحلي اختياري */ }
  }
  function restoreCart() {
    try {
      const raw = localStorage.getItem(CART_KEY);
      if (!raw || S.cart) return;
      const saved = JSON.parse(raw);
      if (!saved || !saved.sourceId || !Array.isArray(saved.items) || !saved.items.length) return;
      S.cart = {
        type: saved.type, sourceId: saved.sourceId, sourceName: saved.sourceName,
        source: { id: saved.sourceId, type: saved.type, name: saved.sourceName, items: [] },
        items: new Map(saved.items.map((l) => [l.item.id,
          { item: l.item, qty: l.qty, note: l.note || '', unavailable: false }])),
      };
      if (saved.deliveryPlace) S.deliveryPlace = saved.deliveryPlace;
      if (saved.deliveryAddress && $('deliveryAddress')) $('deliveryAddress').value = saved.deliveryAddress;
    } catch { /* سلة تالفة تُتجاهل */ }
  }
  /* يقارن السلة بالقائمة الحالية: يعيد تغيّرات السعر ويعلّم غير المتوفر */
  function checkCartAgainstItems(items) {
    const changes = [];
    if (!S.cart) return changes;
    for (const line of S.cart.items.values()) {
      const fresh = items.find((i) => i.id === line.item.id);
      line.unavailable = !fresh || !itemAvailable(fresh);
      if (fresh && fresh.price !== line.item.price) {
        changes.push({ name: line.item.name, oldPrice: line.item.price, newPrice: fresh.price });
        line.item.price = fresh.price;
      }
      if (fresh) {
        line.item.originalPrice = fresh.originalPrice; line.item.finalPrice = fresh.finalPrice;
        line.item.discountType = fresh.discountType; line.item.discountValue = fresh.discountValue;
        line.item.discountAmount = fresh.discountAmount; line.item.discountPercent = fresh.discountPercent;
      }
    }
    if (changes.length) {
      S.cartChanges = changes;
      toast('تغيّر سعر بعض أصناف سلتك منذ حفظها — راجع التنبيه في السلة', 6000);
    }
    return changes;
  }
  function renderCartChangeNote() {
    const box = $('cartChangeNote');
    if (!box) return;
    const changes = S.cartChanges || [];
    if (!changes.length) { box.innerHTML = ''; return; }
    box.innerHTML = `<div class="banner banner-warn" style="margin-bottom:12px">${icon('alert')}<div>
      <b>تغيّرت أسعار في سلتك المحفوظة</b>
      ${changes.map((c) => `<span>${esc(c.name)}: من ${fmt(c.oldPrice)} إلى ${fmt(c.newPrice)}</span>`).join('<br>')}
      <span>المجموع أدناه محسوب بالأسعار الحالية.</span>
      <button class="mini-act" type="button" data-cart-change-dismiss>فهمت</button></div></div>`;
    box.querySelector('[data-cart-change-dismiss]').addEventListener('click', () => {
      S.cartChanges = []; renderCartChangeNote();
    });
  }

  /* ---------- بحث صوتي ---------- */
  function attachVoice(btnId, inputId) {
    const btn = $(btnId); const input = $(inputId);
    if (!btn || !input) return;
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      btn.classList.add('voice-unsupported');
      btn.addEventListener('click', () => {
        toast('البحث الصوتي غير مدعوم على هذا الجهاز — اكتب بحثك هنا', 5200);
        input.focus();
      });
      return;
    }
    let rec = null;
    function startRec(lang, retried) {
      rec = new SR();
      rec.lang = lang;
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      btn.classList.add('listening');
      rec.onstart = () => toast('أستمع إليك الآن… تحدّث باسم المكان أو الصنف');
      rec.onresult = (ev) => {
        const text = [...ev.results].map((r) => r[0].transcript).join('').trim();
        if (text) {
          input.value = text;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          input.focus();
        }
      };
      rec.onerror = (ev) => {
        if (ev.error === 'language-not-supported' && !retried) {
          btn.classList.remove('listening'); rec = null;
          startRec('ar-SA', true);
          return;
        }
        toast(ev.error === 'not-allowed' || ev.error === 'service-not-allowed'
          ? 'لم يُسمح باستخدام الميكروفون — فعّله من إعدادات الهاتف أو اكتب بحثك'
          : ev.error === 'no-speech'
            ? 'لم أسمع شيئاً — حاول مجدداً وتكلم بوضوح'
            : 'تعذّر البحث الصوتي الآن — اكتب بحثك بدلاً من ذلك', 5200);
        input.focus();
      };
      rec.onend = () => { btn.classList.remove('listening'); rec = null; };
      try { rec.start(); } catch { btn.classList.remove('listening'); rec = null; }
    }
    btn.addEventListener('click', async () => {
      if (rec) { try { rec.stop(); } catch { /* صامت */ } return; }
      /* إذن ميكروفون صريح أولاً حتى لا يفشل التعرف صامتاً على آيفون */
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((tr) => tr.stop());
        } catch {
          toast('لم يُسمح باستخدام الميكروفون — فعّله من إعدادات الهاتف أو اكتب بحثك', 5200);
          input.focus();
          return;
        }
      }
      const en = window.WassalniLang && window.WassalniLang.get() === 'en';
      startRec(en ? 'en-US' : 'ar-IQ', false);
    });
  }

  /* ---------- إعدادات الوصول: ليلي / خط أكبر / حركة / تباين ---------- */
  const A11Y_KEY = 'wassalni-a11y';
  function loadA11y() {
    try { return { theme: 'light', font: 'normal', reduceMotion: false, contrast: false,
      ...JSON.parse(localStorage.getItem(A11Y_KEY) || '{}') }; }
    catch { return { theme: 'light', font: 'normal', reduceMotion: false, contrast: false }; }
  }
  function applyA11y() {
    const a = S.a11y || loadA11y();
    S.a11y = a;
    const dark = a.theme === 'dark'
      || (a.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.dataset.font = a.font || 'normal';
    if (a.reduceMotion) document.documentElement.dataset.motion = 'reduce';
    else delete document.documentElement.dataset.motion;
    if (a.contrast) document.documentElement.dataset.contrast = 'high';
    else delete document.documentElement.dataset.contrast;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#0a1512' : '#043f34');
  }
  function saveA11y(patch) {
    S.a11y = { ...(S.a11y || loadA11y()), ...patch };
    try { localStorage.setItem(A11Y_KEY, JSON.stringify(S.a11y)); } catch { /* تجاهل */ }
    applyA11y();
  }


  /* ================= لوحات الحساب الموسعة ================= */
  PANELS.account = function accountPanel(body) {
    const u = S.user || {};
    const contact = emergencyContact();
    const ratings = (S.plus && S.plus.ratings) || [];
    body.innerHTML = `<div class="card">
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
          <div class="avatar">${esc((u.name || 'ر').charAt(0))}</div>
          <div><div class="bold" style="font-size:18px">${esc(u.name || 'راكب')}</div>
          <div class="muted num">${esc(u.phone || '')}</div></div>
        </div>
        ${u.createdAt ? `<div class="fare-line"><span>عضو منذ</span><b>${T.fmtDate(u.createdAt)}</b></div>` : ''}
        <div class="fare-line"><span>رصيد المحفظة</span><b>${fmt(u.wallet || 0)}</b></div>
        <div class="fare-line"><span>أماكن مفضلة محفوظة</span><b>${fmtNum(S.favorites.length)}</b></div>
        <div class="fare-line"><span>جهة الطوارئ</span><b>${contact ? esc(contact.name) + ' • ' + esc(contact.phone) : 'غير محفوظة بعد'}</b></div>
      </div>
      <div class="card"><h3>خدمات حسابك</h3>
        ${[['referral', 'users', 'دعوة صديق'], ['recurring', 'refresh', 'مشاويري المتكررة'],
           ['invoices', 'doc', 'فواتيري وسجلّي'], ['favorites', 'heart', 'أماكني المفضلة'],
           ['settings', 'sliders', 'الإعدادات والوصول والطوارئ'], ['support', 'headset', 'الدعم والأسئلة الشائعة']]
          .map(([p, ic, label]) => `<button class="legal-link" type="button" data-go-panel="${p}" style="width:100%">
            ${icon(ic)}<span>${label}</span><span class="chev">${icon('back')}</span></button>`).join('')}
      </div>
      ${ratings.length ? `<div class="card"><h3>تقييماتي وردود الإدارة</h3>
        ${ratings.slice(0, 10).map((r) => `<div style="padding:10px 0;border-top:1px solid var(--line)">
          <b>${r.kind === 'ride' ? 'مشوار' : 'طلب توصيل'}</b>
          <span class="muted small"> • ${fmtDateTime(r.createdAt)}</span>
          ${ratingSummaryHtml(r)}</div>`).join('')}</div>` : ''}
      <div class="card"><h3>سلامتك أولاً</h3>
        <p class="muted small" style="line-height:1.7">قبل الركوب تأكد من لوحة السيارة واسم السائق كما يظهران في التطبيق، وشارك رابط التتبع الحي مع من تثق به من زر «مشاركة» أثناء الرحلة، واحفظ جهة طوارئ من الإعدادات.</p>
      </div>
      <div data-support-slot></div>
      ${T.changePasswordHtml()}
      <button class="btn btn-danger" type="button" data-act="logout">${icon('logout')} تسجيل الخروج</button>`;
    T.mountSupportContact(body.querySelector('[data-support-slot]'));
    T.bindChangePassword(body, () => S.token);
    body.querySelectorAll('[data-go-panel]').forEach((el) =>
      el.addEventListener('click', () => {
        const titles = { referral: 'دعوة صديق', recurring: 'مشاويري المتكررة',
          invoices: 'فواتيري وسجلّي', favorites: 'أماكني المفضلة',
          settings: 'الإعدادات والوصول والطوارئ', support: 'الدعم' };
        openPanel(titles[el.dataset.goPanel], PANELS[el.dataset.goPanel]);
      }));
    body.querySelector('[data-act="logout"]').addEventListener('click', () => { closePanel(); logout(); });
    if (!S.plus) loadCustomerPlus().then(() => {
      if (S.plus && $('panel').classList.contains('on') && $('panelTitle').textContent === 'حسابي') PANELS.account(body);
    });
  };

  PANELS.orders = async function ordersPanel(body) {
    try {
      const [data] = await Promise.all([
        api('/api/me/orders', { token: S.token }),
        loadCustomerPlus(),
      ]);
      const orders = data.orders || [];
      body.innerHTML = `<section class="orders-pro">` + (orders.length
        ? `<div class="card orders-list-card">${orders.map((o) => `
          <div class="order-history-item">
            <button class="list-row order-history-main" type="button" data-order="${esc(o.id)}">
              <span class="row-ic ${o.type === 'market' ? 'yellow' : ''}">${icon(o.type === 'market' ? 'store' : 'food')}</span>
              <span class="row-main"><span class="row-title">${esc(o.sourceName || T.orderTypeLabel(o.type))}</span>
              <span class="row-sub">${fmtDateTime(o.createdAt)} • ${fmtNum((o.items || []).reduce((s, i) => s + (i.qty || 1), 0))} صنف</span></span>
              <span class="row-end"><b class="num">${fmt(o.total)}</b>
              <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span></span>
            </button>
            <div class="order-history-actions">
              ${o.status === 'delivered'
                ? `<button class="btn btn-ghost btn-sm order-action-btn" type="button" data-reorder-row="${esc(o.id)}">${icon('refresh')} إعادة هذا الطلب</button>` : ''}
              <button class="btn btn-outline btn-sm order-action-btn" type="button" data-invoice-row="order:${esc(o.id)}">${icon('doc')} الفاتورة</button>
            </div>
          </div>`).join('')}</div>
          <p class="orders-hint">اضغط أي طلب لعرض تفاصيله وتتبعه إن كان جارياً.</p>`
        : `<div class="card orders-empty-card">${T.emptyState('bag', 'لا طلبات توصيل بعد', 'طلباتك من المطاعم والسوبر ماركت ستظهر هنا بحالتها ومجموعها.')}</div>`)
        + invoicesCardHtml((S.plus && S.plus.invoices) || [])
        + `<button class="btn btn-ghost orders-export-btn" type="button" data-export-csv>${icon('download')} تصدير سجلّي كاملاً (CSV)</button></section>`;
      body.querySelectorAll('[data-order]').forEach((el) =>
        el.addEventListener('click', () => {
          const o = orders.find((x) => x.id === el.dataset.order);
          if (!o) return;
          closePanel();
          onOrderUpdate(o, true);
        }));
      body.querySelectorAll('[data-reorder-row]').forEach((el) =>
        el.addEventListener('click', () => reorderCheck(el.dataset.reorderRow)));
      bindInvoiceRows(body);
      body.querySelector('[data-export-csv]').addEventListener('click', (ev) => exportHistoryCsv(ev.currentTarget));
    } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل طلباتك', e.message)}</div>`; }
  };

  PANELS.history = async function historyPanel(body) {
    try {
      const [data] = await Promise.all([
        api('/api/me/history', { token: S.token }),
        loadCustomerPlus(),
      ]);
      const rides = data.rides || [];
      body.innerHTML = `<section class="orders-pro rides-pro">` + (rides.length
        ? `<div class="card orders-list-card">${rides.map((r) => `
          <div class="order-history-item">${rideHistoryRow(r)}
            <div class="order-history-actions">
              <button class="btn btn-outline btn-sm order-action-btn" type="button" data-invoice-row="ride:${esc(r.id)}">${icon('doc')} فاتورة المشوار</button>
              ${r.to && typeof r.to.lat === 'number'
                ? `<button class="btn btn-ghost btn-sm order-action-btn" type="button" data-again-ride="${esc(r.id)}">${icon('refresh')} إعادة المشوار</button>` : ''}
            </div>
          </div>`).join('')}</div>`
        : `<div class="card orders-empty-card">${T.emptyState('history', 'لا رحلات بعد', 'عندما تكمل أول مشوار معنا ستجده هنا بتفاصيله وسعره.')}</div>`)
        + `<button class="btn btn-ghost orders-export-btn" type="button" data-export-csv>${icon('download')} تصدير سجلّي كاملاً (CSV)</button></section>`;
      bindInvoiceRows(body);
      body.querySelectorAll('[data-again-ride]').forEach((el) =>
        el.addEventListener('click', () => {
          const r = rides.find((x) => x.id === el.dataset.againRide);
          if (!r) return;
          closePanel();
          if (r.from && typeof r.from.lat === 'number') setFrom(r.from, false);
          setTo(r.to);
          goOptions();
        }));
      body.querySelector('[data-export-csv]').addEventListener('click', (ev) => exportHistoryCsv(ev.currentTarget));
    } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل رحلاتك', e.message)}</div>`; }
  };

  PANELS.wallet = async function walletPanel(body) {
    try {
      const [me, tx] = await Promise.all([
        api('/api/me', { token: S.token }).catch((e) => ({ __error: e })),
        api('/api/me/transactions', { token: S.token }).catch((e) => ({ __error: e })),
        loadCustomerPlus(),
      ]);
      if (me.__error && tx.__error) throw me.__error;
      const user = me.user || me.passenger || me;
      if (user && typeof user.wallet === 'number') applyUser({ ...S.user, ...user });
      const list = tx.transactions || [];
      body.innerHTML = walletPanelHtml(list, tx.__error)
        + invoicesCardHtml((S.plus && S.plus.invoices) || [])
        + `<button class="btn btn-ghost" type="button" data-export-csv>${icon('download')} تصدير سجلّي كاملاً (CSV)</button>`;
      bindInvoiceRows(body);
      body.querySelector('[data-export-csv]').addEventListener('click', (ev) => exportHistoryCsv(ev.currentTarget));
    } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل المحفظة', e.message)}</div>`; }
  };

  PANELS.favorites = function favoritesPanel(body) {
    let kind = 'home';
    const render = () => {
      const favs = S.favorites || [];
      body.innerHTML = `
        <div class="card"><h3>أماكنك المحفوظة (${fmtNum(favs.length)} من 20)</h3>
        <p class="muted small" style="line-height:1.7;margin-bottom:10px">تظهر عند اختيار الانطلاق والمقصد وعلى الدبوس، وتختارها بلمسة واحدة. البيت والعمل مكان واحد لكل منهما.</p>
        ${favs.length ? favs.map((f, i) => `
          <div class="fav-manage-row">
            <span class="row-ic">${icon(FAV_KINDS[favKind(f)].icon)}</span>
            <span class="row-main">
              <span class="row-title">${esc(favTitle(f))}</span>
              <br><span class="row-sub">${esc(f.name)}</span>
              <span class="fav-manage-actions">
                <button class="mini-btn" type="button" data-fav-from="${i}">اجعلها الانطلاق</button>
                <button class="mini-btn" type="button" data-fav-to="${i}">اجعلها المقصد</button>
                <button class="mini-btn" type="button" data-fav-rename="${i}">${icon('edit')} إعادة تسمية</button>
              </span>
            </span>
            <button class="icon-btn danger" type="button" data-del="${i}" aria-label="حذف">${icon('trash')}</button>
          </div>`).join('')
          : T.emptyState('heart', 'لا أماكن مفضلة بعد', 'احفظ بيتك وعملك وأماكنك المتكررة لتطلب بلمسة واحدة.')}
        </div>
        <div class="card"><h3>إضافة مكان</h3>
          <div class="chips" style="margin-bottom:12px">
            ${Object.entries(FAV_KINDS).map(([k, v]) =>
              `<button class="chip ${kind === k ? 'on' : ''}" type="button" data-fav-kind="${k}">${icon(v.icon)}<span>${v.label}</span></button>`).join('')}
          </div>
          <div class="field"><label>اسم مختصر (اختياري)</label>
            <input class="input" type="text" data-fav-label placeholder="مثال: البيت، العمل، بيت الأهل"></div>
          <div class="input-wrap"><span data-icon="search"></span>
            <input class="input" type="text" data-fav-search placeholder="ابحث عن المكان…" autocomplete="off"></div>
          <div data-fav-results></div>
          <button class="btn btn-ghost" type="button" data-fav-gps style="margin-top:12px">${icon('target')} حفظ موقعي الحالي بهذا النوع</button>
          ${(S.from || S.to) ? `<div class="share-live-row" style="margin-top:10px">
            ${S.from ? `<button class="btn btn-outline btn-sm" type="button" data-fav-save-from>حفظ نقطة الانطلاق الحالية</button>` : ''}
            ${S.to ? `<button class="btn btn-outline btn-sm" type="button" data-fav-save-to>حفظ المقصد الحالي</button>` : ''}
          </div>` : ''}
        </div>`;
      T.hydrateIcons(body);
      const addFav = async (place) => {
        if ((S.favorites || []).length >= 20 && kind === 'other') {
          toast('وصلت إلى الحد الأقصى: 20 مكاناً محفوظاً — احذف مكاناً أولاً', 5200); return;
        }
        const label = body.querySelector('[data-fav-label]').value.trim()
          || FAV_KINDS[kind].label;
        const kept = (S.favorites || []).filter((f) => !(kind !== 'other' && favKind(f) === kind));
        if (await saveFavorites([...kept,
          { kind, label, name: place.name, lat: place.lat, lng: place.lng }])) {
          toast(`حُفظ المكان: ${label}`);
          render();
        }
      };
      body.querySelectorAll('[data-fav-kind]').forEach((el) =>
        el.addEventListener('click', () => { kind = el.dataset.favKind; render(); }));
      body.querySelectorAll('[data-del]').forEach((el) =>
        el.addEventListener('click', async () => {
          if (await saveFavorites(S.favorites.filter((_, i) => i !== Number(el.dataset.del)))) render();
        }));
      body.querySelectorAll('[data-fav-from]').forEach((el) =>
        el.addEventListener('click', () => {
          const f = S.favorites[Number(el.dataset.favFrom)];
          closePanel(); setFrom({ name: f.name, lat: f.lat, lng: f.lng });
          startPicking('to', 'stageOptions', true);
        }));
      body.querySelectorAll('[data-fav-to]').forEach((el) =>
        el.addEventListener('click', () => {
          const f = S.favorites[Number(el.dataset.favTo)];
          closePanel(); setTo({ name: f.name, lat: f.lat, lng: f.lng }); goOptions();
        }));
      body.querySelectorAll('[data-fav-rename]').forEach((el) =>
        el.addEventListener('click', async () => {
          const i = Number(el.dataset.favRename);
          const next = await T.promptDialog('الاسم المختصر الجديد لهذا المكان:', favTitle(S.favorites[i]));
          if (next == null || !next.trim()) return;
          const favs2 = S.favorites.map((f, j) => (j === i ? { ...f, label: next.trim() } : f));
          if (await saveFavorites(favs2)) render();
        }));
      body.querySelector('[data-fav-gps]').addEventListener('click', async () => {
        try {
          const p = await T.geolocate();
          addFav({ name: await T.reverseName(p.lat, p.lng), lat: p.lat, lng: p.lng });
        } catch (e) { toast(e.message); }
      });
      const saveFrom = body.querySelector('[data-fav-save-from]');
      if (saveFrom) saveFrom.addEventListener('click', () => addFav(S.from));
      const saveTo = body.querySelector('[data-fav-save-to]');
      if (saveTo) saveTo.addEventListener('click', () => addFav(S.to));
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
            bindPlaceRows(results, (p) => addFav(p));
          } catch { results.innerHTML = T.emptyState('alert', 'تعذّر البحث الآن', 'حاول مجدداً بعد قليل.'); }
        }, 450);
      });
    };
    render();
    if (!S.plus) loadCustomerPlus().then(render);
  };

  PANELS.referral = async function referralPanel(body) {
    if (!S.plus) await loadCustomerPlus();
    if (!S.plus) {
      body.innerHTML = plusErrorHtml('data-plus-retry');
      body.querySelector('[data-plus-retry]').addEventListener('click', () => PANELS.referral(body));
      return;
    }
    const ref = S.plus.referral || {};
    body.innerHTML = `
      <div class="card"><h3>${icon('users')} ادعُ صديقاً</h3>
        ${ref.code ? `
          <p class="muted small" style="line-height:1.8">شارك رمزك مع صديقك؛ عندما يكمل أول مشوار أو طلب بمكافأة الدعوة تحصل على ${fmt(ref.rewardIqd || 0)} حسب شروط الإدارة.</p>
          <div class="referral-code-row">
            <span class="referral-code num">${esc(ref.code)}</span>
            <button class="btn btn-ghost btn-sm" type="button" data-ref-copy>${icon('copy')} نسخ الرمز</button>
            <button class="btn btn-primary btn-sm" type="button" data-ref-share>${icon('share')} مشاركة الدعوة</button>
          </div>
          <div class="fare-line"><span>أصدقاء دعوتهم</span><b>${fmtNum(ref.invited || 0)}</b></div>
          <div class="fare-line"><span>أكملوا أول طلب</span><b>${fmtNum(ref.completed || 0)}</b></div>`
        : '<p class="muted small" style="line-height:1.8">رمز الدعوة غير متاح لحسابك حالياً.</p>'}
        <div class="field" style="margin-top:14px"><label>عندك رمز دعوة من صديق؟</label>
          <div class="coupon-row" style="margin:0">
            <input class="input ltr" type="text" data-ref-input placeholder="رمز الدعوة" autocomplete="off">
            <button class="btn btn-ghost btn-sm" type="button" data-ref-apply style="min-height:54px">تطبيق الرمز</button>
          </div></div>
        <p class="coupon-msg" data-ref-msg role="status"></p>
      </div>
      `;
    const copy = body.querySelector('[data-ref-copy]');
    if (copy) copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(ref.code); toast('نُسخ رمز دعوتك'); }
      catch { toast('انسخ الرمز يدوياً: ' + ref.code, 6000); }
    });
    const share = body.querySelector('[data-ref-share]');
    if (share) share.addEventListener('click', async () => {
      const res = await T.shareText('دعوة وصلني',
        `جرّب وصلني للمشاوير والتوصيل في العراق، واستخدم رمز دعوتي ${ref.code} عند إنشاء حسابك.`);
      if (res === 'copied') toast('نُسخت دعوتك، الصقها لمن تريد');
      if (res === 'failed') toast('تعذّرت المشاركة على هذا الجهاز');
    });
    body.querySelector('[data-ref-apply]').addEventListener('click', async (ev) => {
      const code = body.querySelector('[data-ref-input]').value.trim();
      const msg = body.querySelector('[data-ref-msg]');
      if (!code) { toast('أدخل رمز الدعوة أولاً'); return; }
      ev.currentTarget.disabled = true;
      try {
        await api('/api/me/referral/apply', { method: 'POST', token: S.token, body: { code } });
        msg.textContent = 'طُبّق رمز الدعوة على حسابك بنجاح';
        msg.className = 'coupon-msg on ok';
        toast('طُبّق رمز الدعوة على حسابك');
        loadCustomerPlus(true);
      } catch (e) {
        msg.textContent = e.message;
        msg.className = 'coupon-msg on err';
      } finally { ev.currentTarget.disabled = false; }
    });
  };

  PANELS.recurring = async function recurringPanel(body) {
    if (!S.plus) await loadCustomerPlus();
    if (!S.plus) {
      body.innerHTML = plusErrorHtml('data-plus-retry');
      body.querySelector('[data-plus-retry]').addEventListener('click', () => PANELS.recurring(body));
      return;
    }
    const places = [];
    const seenPlace = new Set();
    const addPlace = (label, place) => {
      if (!place || typeof place.lat !== 'number') return;
      const key = place.lat + ',' + place.lng + ',' + place.name;
      if (seenPlace.has(key)) return;
      seenPlace.add(key);
      places.push({ label, place: { name: place.name, lat: place.lat, lng: place.lng } });
    };
    (S.favorites || []).forEach((f) => addPlace(favTitle(f) + ' — ' + f.name, f));
    addPlace('نقطة الانطلاق الحالية — ' + (S.from && S.from.name), S.from);
    addPlace('المقصد الحالي — ' + (S.to && S.to.name), S.to);
    (S.recent || []).forEach((p) => addPlace(p.name, p));
    let editId = null;
    const render = () => {
      const list = (S.plus && S.plus.recurring) || [];
      body.innerHTML = `
        <div class="card"><h3>مشاويري المتكررة</h3>
        ${list.length ? list.map((r) => `
          <div class="rec-row ${r.active === false ? 'off' : ''}">
            <div class="rec-main">
              <b>${(r.days || []).map((d) => DAY_NAMES[d]).join('، ')} • <span class="num">${esc(r.time || '')}</span></b>
              <span>${esc(shortAddress(r.from && r.from.name, 'نقطة الانطلاق'))} ← ${esc(shortAddress(r.to && r.to.name, 'الوجهة'))}</span>
              <span class="muted small">${T.CATEGORIES[r.category]?.name || esc(r.category || '')} • ${T.paymentLabel(r.payment)}${r.passengerFor && r.passengerFor.name ? ' • لشخص آخر: ' + esc(r.passengerFor.name) : ''} • ${r.active === false ? 'متوقف مؤقتاً' : 'مفعّل'}</span>
            </div>
            <div class="share-live-row">
              <button class="btn btn-ghost btn-sm" type="button" data-rec-toggle-row="${esc(r.id)}">${r.active === false ? 'تفعيل' : 'إيقاف مؤقت'}</button>
              <button class="btn btn-outline btn-sm" type="button" data-rec-edit="${esc(r.id)}">${icon('edit')} تعديل</button>
              <button class="btn btn-outline btn-sm danger-text" type="button" data-rec-del="${esc(r.id)}">${icon('trash')} حذف</button>
            </div>
          </div>`).join('')
          : T.emptyState('refresh', 'لا مشاوير متكررة بعد', 'أنشئ مشواراً يتكرر أسبوعياً — كالذهاب إلى العمل صباحاً — وسيُطلب تلقائياً في أيامه ووقته.')}
        </div>
        <div class="card"><h3>${editId ? 'تعديل المشوار المتكرر' : 'مشوار متكرر جديد'}</h3>
        ${places.length >= 2 ? `
          <div class="field"><label>من</label>
            <select class="input" data-rec-from>${places.map((p, i) =>
              `<option value="${i}">${esc(p.label)}</option>`).join('')}</select></div>
          <div class="field"><label>إلى</label>
            <select class="input" data-rec-to>${places.map((p, i) =>
              `<option value="${i}" ${i === 1 ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}</select></div>
          <p class="section-label">${icon('calendar')} أيام التكرار</p>
          <div class="chips" data-rec-days>${DAY_NAMES.map((d, i) =>
            `<button class="chip" type="button" data-rec-day="${i}"><span>${d}</span></button>`).join('')}</div>
          <div class="field" style="margin-top:12px"><label>وقت الانطلاق</label>
            <input class="input ltr" type="time" data-rec-time></div>
          <div class="field"><label>فئة الرحلة</label>
            <select class="input" data-rec-cat>${T.TAXI_CATEGORIES.map((c) =>
              `<option value="${c}">${T.CATEGORIES[c].name}</option>`).join('')}</select></div>
          <div class="field"><label>طريقة الدفع</label>
            <select class="input" data-rec-pay>
              <option value="cash">نقداً</option><option value="wallet">المحفظة</option>
            </select></div>
          <div class="field"><label>لشخص آخر؟ الاسم (اختياري)</label>
            <input class="input" type="text" data-rec-pf-name placeholder="اتركه فارغاً إن كان المشوار لك"></div>
          <div class="field"><label>رقم هاتف الشخص الآخر (عند الحاجة)</label>
            <input class="input ltr" type="tel" inputmode="tel" data-rec-pf-phone placeholder="07xxxxxxxxx"></div>
          <button class="btn btn-primary" type="button" data-rec-save>${editId ? 'حفظ التعديلات' : 'إنشاء المشوار المتكرر'}</button>
          ${editId ? '<button class="btn btn-outline" type="button" data-rec-cancel-edit style="margin-top:10px">إلغاء التعديل</button>' : ''}
        ` : `<p class="muted small" style="line-height:1.8">لإنشاء مشوار متكرر احفظ مكانين على الأقل (بيتك وعملك مثلاً) من «أماكني المفضلة»، أو خطّط مشواراً من الرئيسية ثم فعّل «تكرار هذا المشوار أسبوعياً» في شاشة الخيارات.</p>
          <button class="btn btn-ghost" type="button" data-go-fav>${icon('heart')} إدارة أماكني المفضلة</button>`}
        </div>`;
      const goFav = body.querySelector('[data-go-fav]');
      if (goFav) goFav.addEventListener('click', () => openPanel('أماكني المفضلة', PANELS.favorites));
      body.querySelectorAll('[data-rec-day]').forEach((el) =>
        el.addEventListener('click', () => el.classList.toggle('on')));
      body.querySelectorAll('[data-rec-toggle-row]').forEach((el) =>
        el.addEventListener('click', async () => {
          const r = list.find((x) => String(x.id) === el.dataset.recToggleRow);
          if (!r) return;
          try {
            await api(`/api/me/recurring/${encodeURIComponent(r.id)}`, {
              method: 'PUT', token: S.token, body: { ...r, active: r.active === false },
            });
            toast(r.active === false ? 'فُعّل المشوار المتكرر' : 'أُوقف المشوار المتكرر مؤقتاً');
            await loadCustomerPlus(true); render();
          } catch (e) { toast(e.message); }
        }));
      body.querySelectorAll('[data-rec-del]').forEach((el) =>
        el.addEventListener('click', async () => {
          if (!await T.confirmDialog('حذف هذا المشوار المتكرر نهائياً؟')) return;
          try {
            await api(`/api/me/recurring/${encodeURIComponent(el.dataset.recDel)}`,
              { method: 'DELETE', token: S.token });
            toast('حُذف المشوار المتكرر');
            if (editId === el.dataset.recDel) editId = null;
            await loadCustomerPlus(true); render();
          } catch (e) { toast(e.message); }
        }));
      body.querySelectorAll('[data-rec-edit]').forEach((el) =>
        el.addEventListener('click', () => {
          const r = list.find((x) => String(x.id) === el.dataset.recEdit);
          if (!r) return;
          editId = String(r.id);
          addPlace(r.from && r.from.name, r.from);
          addPlace(r.to && r.to.name, r.to);
          render();
          const fromIdx = places.findIndex((p) => r.from && p.place.lat === r.from.lat && p.place.lng === r.from.lng);
          const toIdx = places.findIndex((p) => r.to && p.place.lat === r.to.lat && p.place.lng === r.to.lng);
          if (fromIdx >= 0) body.querySelector('[data-rec-from]').value = String(fromIdx);
          if (toIdx >= 0) body.querySelector('[data-rec-to]').value = String(toIdx);
          body.querySelectorAll('[data-rec-day]').forEach((d) =>
            d.classList.toggle('on', (r.days || []).includes(Number(d.dataset.recDay))));
          body.querySelector('[data-rec-time]').value = r.time || '';
          body.querySelector('[data-rec-cat]').value = r.category || 'economy';
          body.querySelector('[data-rec-pay]').value = r.payment === 'wallet' ? 'wallet' : 'cash';
          if (r.passengerFor) {
            body.querySelector('[data-rec-pf-name]').value = r.passengerFor.name || '';
            body.querySelector('[data-rec-pf-phone]').value = r.passengerFor.phone || '';
          }
          body.scrollTop = body.scrollHeight;
        }));
      const cancelEdit = body.querySelector('[data-rec-cancel-edit]');
      if (cancelEdit) cancelEdit.addEventListener('click', () => { editId = null; render(); });
      const save = body.querySelector('[data-rec-save]');
      if (save) save.addEventListener('click', async () => {
        const from = places[Number(body.querySelector('[data-rec-from]').value)].place;
        const to = places[Number(body.querySelector('[data-rec-to]').value)].place;
        if (from.lat === to.lat && from.lng === to.lng) { toast('اختر نقطة انطلاق ومقصداً مختلفين'); return; }
        const days = [...body.querySelectorAll('[data-rec-day].on')].map((el) => Number(el.dataset.recDay));
        const time = body.querySelector('[data-rec-time]').value;
        if (!days.length) { toast('اختر يوماً واحداً على الأقل للتكرار'); return; }
        if (!/^\d{2}:\d{2}$/.test(time)) { toast('اختر وقت انطلاق المشوار المتكرر'); return; }
        const pfName = body.querySelector('[data-rec-pf-name]').value.trim();
        const pfPhone = body.querySelector('[data-rec-pf-phone]').value.replace(/[\s-]/g, '');
        let passengerFor = null;
        if (pfName || pfPhone) {
          if (pfName.length < 2 || !/^07\d{9}$/.test(pfPhone)) {
            toast('لطلب المشوار لشخص آخر أدخل اسمه ورقم هاتف عراقي صحيح يبدأ بـ 07');
            return;
          }
          passengerFor = { name: pfName, phone: pfPhone };
        }
        save.disabled = true;
        try {
          const payload = {
            from, to, days, time, passengerFor, active: true,
            category: body.querySelector('[data-rec-cat]').value,
            payment: body.querySelector('[data-rec-pay]').value,
          };
          if (editId) {
            await api(`/api/me/recurring/${encodeURIComponent(editId)}`,
              { method: 'PUT', token: S.token, body: payload });
            toast('حُفظت تعديلات المشوار المتكرر');
          } else {
            await api('/api/me/recurring', { method: 'POST', token: S.token, body: payload });
            toast('أُنشئ مشوارك المتكرر — سيُطلب تلقائياً في أيامه ووقته', 5200);
          }
          editId = null;
          await loadCustomerPlus(true);
          render();
        } catch (e) { toast(e.message, 5200); save.disabled = false; }
      });
    };
    render();
  };

  PANELS.invoices = async function invoicesPanel(body) {
    body.innerHTML = T.skeleton(3);
    let invoices = (S.plus && S.plus.invoices) || null;
    try {
      const data = await api('/api/me/invoices', { token: S.token });
      invoices = data.invoices || data.items || invoices || [];
    } catch (e) {
      if (!invoices) {
        body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل فواتيرك', e.message)}</div>`;
        return;
      }
    }
    body.innerHTML = invoicesCardHtml(invoices)
      + `<div class="card"><h3>تصدير سجلّي</h3>
        <p class="muted small" style="line-height:1.8;margin-bottom:12px">نزّل سجل مشاويرك وطلباتك كاملاً ملف CSV تفتحه في Excel أو تشاركه مع محاسبك.</p>
        <button class="btn btn-ghost" type="button" data-export-csv>${icon('download')} تصدير السجل (CSV)</button></div>`;
    bindInvoiceRows(body);
    body.querySelector('[data-export-csv]').addEventListener('click', (ev) => exportHistoryCsv(ev.currentTarget));
  };

  PANELS.settings = function settingsPanel(body) {
    const a = S.a11y || loadA11y();
    const contact = emergencyContact();
    const seg = (attr, options, current) => `<div class="seg-row">${options.map(([v, label]) =>
      `<button class="chip ${current === v ? 'on' : ''}" type="button" data-${attr}="${v}"><span>${label}</span></button>`).join('')}</div>`;
    body.innerHTML = `
      <div class="card"><h3>${icon('sliders')} المظهر والوصول</h3>
        <p class="section-label">الوضع الليلي</p>
        ${seg('a11y-theme', [['light', 'فاتح'], ['dark', 'ليلي'], ['auto', 'حسب الجهاز']], a.theme)}
        <p class="section-label" style="margin-top:14px">حجم الخط</p>
        ${seg('a11y-font', [['normal', 'عادي'], ['large', 'كبير'], ['xlarge', 'أكبر']], a.font)}
        <div class="plus-box" style="margin-top:14px">
          <button class="plus-toggle" type="button" data-a11y-motion aria-expanded="${Boolean(a.reduceMotion)}">
            ${icon('gauge')}<span><b>تقليل الحركة</b><span>يوقف الحركات والانتقالات في الواجهة</span></span>
            <span class="switch ${a.reduceMotion ? 'on' : ''}"><i></i></span></button>
          <button class="plus-toggle" type="button" data-a11y-contrast aria-expanded="${Boolean(a.contrast)}">
            ${icon('info')}<span><b>تباين أعلى</b><span>نصوص وحدود أوضح للقراءة</span></span>
            <span class="switch ${a.contrast ? 'on' : ''}"><i></i></span></button>
        </div>
        <p class="small muted" style="line-height:1.7">تُحفظ هذه الإعدادات على هذا الجهاز وتُطبق فوراً في كل فتحات التطبيق.</p>
      </div>
      <div class="card"><h3>${icon('volume')} إشعارات الطلبات</h3>
        <p class="muted small" style="line-height:1.8;margin-bottom:12px">الإشعارات تنبّهك بقبول السائق ووصول الدلفري حتى والتطبيق مغلق. على آيفون يجب إضافة التطبيق إلى الشاشة الرئيسية أولاً من زر المشاركة في Safari، ثم فتحه من أيقونته والتفعيل من هنا.</p>
        <button class="btn btn-primary" type="button" data-settings-push>تفعيل / فحص الإشعارات</button>
      </div>
      <div class="card"><h3>${icon('shield')} جهة الطوارئ</h3>
        <p class="muted small" style="line-height:1.8;margin-bottom:12px">${contact
          ? `المحفوظة حالياً: <b>${esc(contact.name)}</b> • <span class="num">${esc(contact.phone)}</span>. من زر «طوارئ» أثناء المشوار تجهّز لها رسالة واتساب وSMS بموقعك.`
          : 'احفظ شخصاً تثق به؛ من زر «طوارئ» أثناء المشوار تجهّز له رسالة واتساب وSMS بموقعك الحالي لترسلها فوراً.'}</p>
        <div class="field"><label>اسم جهة الطوارئ</label>
          <input class="input" type="text" data-em-name value="${esc(contact ? contact.name : '')}" placeholder="مثال: أخي محمد"></div>
        <div class="field"><label>رقم هاتفها</label>
          <input class="input ltr" type="tel" inputmode="tel" data-em-phone value="${esc(contact ? contact.phone : '')}" placeholder="07xxxxxxxxx"></div>
        <button class="btn btn-primary" type="button" data-em-save>حفظ جهة الطوارئ</button>
      </div>
      <div class="card"><h3>${icon('globe')} اللغة / Language</h3>
        <button class="btn btn-ghost" type="button" data-settings-lang>تغيير اللغة</button>
      </div>`;
    body.querySelectorAll('[data-a11y-theme]').forEach((el) =>
      el.addEventListener('click', () => { saveA11y({ theme: el.dataset.a11yTheme }); PANELS.settings(body); }));
    body.querySelectorAll('[data-a11y-font]').forEach((el) =>
      el.addEventListener('click', () => { saveA11y({ font: el.dataset.a11yFont }); PANELS.settings(body); }));
    body.querySelector('[data-a11y-motion]').addEventListener('click', () => {
      saveA11y({ reduceMotion: !(S.a11y && S.a11y.reduceMotion) }); PANELS.settings(body);
    });
    body.querySelector('[data-a11y-contrast]').addEventListener('click', () => {
      saveA11y({ contrast: !(S.a11y && S.a11y.contrast) }); PANELS.settings(body);
    });
    body.querySelector('[data-settings-push]').addEventListener('click', async () => {
      try {
        const result = await T.pushState(() => S.token, { autoRegister: true });
        if (result.state === 'on') T.toast('الإشعارات مفعّلة ومسجلة على هذا الجهاز');
        else {
          await T.enablePush(() => S.token);
          T.toast('فُعّلت الإشعارات — ستصلك نغمة عند الطلبات حتى والتطبيق مغلق');
        }
      } catch (e) { T.toast(e.message, 6500); }
      renderPushGuide();
    });
    body.querySelector('[data-em-save]').addEventListener('click', async (ev) => {
      const name = body.querySelector('[data-em-name]').value.trim();
      const phone = body.querySelector('[data-em-phone]').value.replace(/[\s-]/g, '');
      if (name.length < 2) { toast('أدخل اسم جهة الطوارئ'); return; }
      if (!/^07\d{9}$/.test(phone)) { toast('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً'); return; }
      ev.currentTarget.disabled = true;
      try {
        await api('/api/me/emergency-contact', { method: 'PUT', token: S.token, body: { name, phone } });
        toast('حُفظت جهة طوارئك');
        await loadCustomerPlus(true);
        PANELS.settings(body);
      } catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
    });
    body.querySelector('[data-settings-lang]').addEventListener('click', () => {
      if (window.WassalniLang) window.WassalniLang.showGate();
    });
    if (!S.plus) loadCustomerPlus().then(() => {
      if (S.plus && $('panel').classList.contains('on')
        && $('panelTitle').textContent === 'الإعدادات والوصول والطوارئ') PANELS.settings(body);
    });
  };

  const SUPPORT_FAQ = [
    ['كيف يُحسب سعر المشوار؟', 'السعر ثابت ويظهر كاملاً قبل التأكيد حسب المسافة والوقت والفئة، وإن وُجدت زيادة ذروة تظهر لك صراحة قبل الطلب. تدفع ما رأيته عند التأكيد.'],
    ['كيف ألغي مشواراً أو طلباً؟', 'من شاشة التتبع اضغط «إلغاء الرحلة» أو «إلغاء الطلب». إلغاء طلب التوصيل متاح قبل إسناد الدلفري، وقد تُطبق سياسة الإلغاء والاسترداد المنشورة في التطبيق.'],
    ['كيف أشارك مشواري مع أهلي؟', 'أثناء المشوار اضغط «مشاركة» ليُنشأ رابط تتبع حي يفتحه من تثق به بلا حساب، يرى فيه حالة المشوار وموقع السائق فقط، ويمكنك إيقاف الرابط في أي وقت.'],
    ['كيف تعمل دعوة صديق؟', 'شارك رمز دعوتك من «دعوة صديق» في حسابك؛ عندما يكمل صديقك أول مشوار أو طلب تُضاف المكافأة المضبوطة من الإدارة إلى محفظتيكما.'],
    ['لماذا لا تصلني إشعارات والتطبيق مغلق؟', 'فعّل الإشعارات من القائمة أو الإعدادات ووافق على الإذن. على آيفون أضف التطبيق إلى الشاشة الرئيسية أولاً ثم افتحه من أيقونته وفعّلها.'],
    ['كيف أطلب لشخص آخر أو أكرر مشواري؟', 'في شاشة خيارات المشوار أو سلة الطلب فعّل «طلب لشخص آخر» وأدخل اسمه ورقمه. وللتكرار الأسبوعي فعّل «تكرار هذا المشوار» واختر الأيام والوقت، وتديره من «مشاويري المتكررة».'],
    ['أين أجد فاتورتي؟', 'من «فواتيري وسجلّي» في حسابك، أو زر الفاتورة بجانب أي مشوار أو طلب سابق، ويمكنك تنزيلها ومشاركتها وتصدير سجلّك كاملاً CSV.'],
  ];
  PANELS.support = function supportPanel(body) {
    clearInterval(S.supportPoll);
    body.innerHTML = `<div data-support-slot></div>
      <div class="card"><h3>${icon('chat')} محادثة فورية مع الدعم</h3>
        <p class="muted small" style="line-height:1.8;margin-bottom:10px">اكتب رسالتك وسيرد عليك فريق وصلني هنا. أو راسلنا واتساب على <b class="num">07800546064</b> إن كان الأمر عاجلاً.</p>
        <div class="support-thread" data-support-thread>${T.skeleton(2)}</div>
        <form data-support-form class="chat-input-row" style="position:static;padding:10px 0 0">
          <input class="input" type="text" data-support-input placeholder="اكتب رسالتك لفريق الدعم…" maxlength="1000" autocomplete="off">
          <button class="chat-send" type="submit" aria-label="إرسال">${icon('send')}</button>
        </form>
      </div>
      <div class="card"><h3>${icon('info')} أسئلة شائعة</h3>
        ${SUPPORT_FAQ.map(([q, a]) => `<details class="faq-item"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
      </div>`;
    T.mountSupportContact(body.querySelector('[data-support-slot]'));
    const threadBox = body.querySelector('[data-support-thread]');
    const paintThread = (messages, status) => {
      if (!threadBox.isConnected) return;
      threadBox.innerHTML = messages && messages.length
        ? messages.map((m) => `<div class="msg ${m.from === 'passenger' ? 'me' : 'them'}">
            ${esc(m.text)}<span class="msg-time">${fmtTime(m.at)}</span></div>`).join('')
          + (status ? `<p class="small muted" style="text-align:center;margin-top:8px">حالة المحادثة: ${esc(T.statusLabel(status))}</p>` : '')
        : T.emptyState('headset', 'لا رسائل بعد', 'ابدأ المحادثة برسالتك الأولى وسيرد عليك فريق الدعم هنا.');
      threadBox.scrollTop = threadBox.scrollHeight;
    };
    const loadThread = async () => {
      try {
        const data = await api('/api/me/support-thread', { token: S.token });
        paintThread(data.messages || [], data.status);
      } catch (e) {
        if (threadBox.isConnected && !threadBox.querySelector('.msg')) {
          threadBox.innerHTML = T.emptyState('alert', 'تعذّر تحميل محادثة الدعم',
            e.message + ' — يمكنك مراسلتنا واتساب على 07800546064.');
        }
      }
    };
    loadThread();
    S.supportPoll = setInterval(() => {
      if (!$('panel').classList.contains('on') || !threadBox.isConnected) {
        clearInterval(S.supportPoll); return;
      }
      loadThread();
    }, 15000);
    body.querySelector('[data-support-form]').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = body.querySelector('[data-support-input]');
      const message = input.value.trim();
      if (!message) { toast('اكتب رسالتك أولاً'); return; }
      const btn = ev.currentTarget.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        await api('/api/support/messages', { method: 'POST', token: S.token, body: { message } });
        input.value = '';
        toast('وصلت رسالتك إلى فريق الدعم');
        await loadThread();
      } catch (e) { toast(e.message, 5200); }
      finally { btn.disabled = false; }
    });
  };

  /* ---------- الربط والبدء ---------- */
  function bind() {
    applyA11y();
    restoreCart();
    ensurePassengerSlot('ride');
    ensurePassengerSlot('order');
    ensureRecurringSlot();
    renderRateReasons();
    attachVoice('btnFromVoice', 'inputFrom');
    attachVoice('btnToVoice', 'inputTo');
    attachVoice('btnSourcesVoice', 'sourcesSearch');
    attachVoice('btnSourceVoice', 'sourceSearch');
    document.querySelectorAll('[data-pick-save]').forEach((el) =>
      el.addEventListener('click', () => savePinAsFavorite(el.dataset.pickSave)));
    $('btnPlusModalClose').addEventListener('click', closePlusModal);
    $('plusModal').addEventListener('click', (e) => { if (e.target === $('plusModal')) closePlusModal(); });
    window.matchMedia('(prefers-color-scheme: dark)')
      .addEventListener('change', () => { if (S.a11y && S.a11y.theme === 'auto') applyA11y(); });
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
        const titles = { account: 'حسابي', history: 'رحلاتي', orders: 'طلباتي (توصيل)', wallet: 'محفظتي ومعاملاتي', favorites: 'أماكني المفضلة', referral: 'دعوة صديق', recurring: 'مشاويري المتكررة', invoices: 'فواتيري وسجلّي', settings: 'الإعدادات والوصول والطوارئ', support: 'الدعم' };
        openPanel(titles[el.dataset.panel], PANELS[el.dataset.panel],
          ['orders', 'history'].includes(el.dataset.panel));
      });
    });
    $('btnPanelClose').addEventListener('click', () => { clearInterval(S.supportPoll); closePanel(); });
    $('btnGps').addEventListener('click', async () => {
      try {
        const p = await locateMe(true);
        S.myLocation = { name: await T.reverseName(p.lat, p.lng), lat: p.lat, lng: p.lng };
        renderHomeLocation(); // عرض موقعي فقط، لا تثبيت مبدأ دون تأكيد
      } catch (e) { toast(e.message); }
    });
    /* بطاقات الخدمات: أيقونات نموذج 4 الطينية الناعمة التي اعتمدها علي
       v129، كاملة فوق الزر بلا قص ولا تغطية. تُبنى الأصول المقصوصة من
       صورة النموذج بـ tools/build-clay-art.py. الإعلانات تبقى بصورها. */
    /* v129-clay-art:start */
    const CLAY_ART = {"taxi": "data:image/webp;base64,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", "restaurant": "data:image/webp;base64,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", "market": "data:image/webp;base64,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", "sweets": "data:image/webp;base64,UklGRuAUAABXRUJQVlA4INQUAADQfQCdASrlABgBPmEsk0ckIqGtpRGLmbAMCUESKfb30iYbYxyW3bv9dyraH4Xf6j9hD9UPOy9gvmf/dL9XfeK9SH9m9FXqcfQv82T1kf3V9LGqP4hH8y23Ly3+crEPFX+j6N/B/xoz93aMXdhtTxmTa7btyyBmNSq92WMTkppBjw/E/9jBTfpiwY0hWtqPYyNE1K7t0QQ/so7SXjLu5mwJaQKFT22DIycdYfOUrTM27w97f9f78Kq5rXUTiak8mvoe1MSUN5BGityxO8qA03v41JtQCDqzrMtitW50kDlUA1IgW6D70Onk+vtb2P4eShCHBpTrdMZkKxVbf0fOy0Flv05pcPxKzXE69i+dem6jbfqnXB9gG6nPAdLQ8KdsfgKN50Hlyj9Mfx6Zxm/fkVWcknpNrlwU1YXZBe2h05XqwcToeAPT03pojARRmWdV72ZO4U+WsHLD6dxP2YtiNCZZccTd/GtY0X6UmSGYjOMAGeKU8SL8Mp2o6m0eIPFARBjHMHZ4JwoUZ0CI768YeqhjSkoKm8Dl7rUYMLpFcTFeoAun5SFVWl7+NvLbmkg5+IKIHaEcQGYyo4CLBr1kLATYtHJtyprdU2UERZsJQDrWB5StZz1KVP+hGVTyTiJjgoXhXWTNFO6+Sh2Ws2wHdg6g3TiJGUQXeMARjQ03YhuO8PKyRL5y3CH4pgHBrdh8hS9jaA6ULwyPk8kBloWZtjHQiOzYvtyqosVBbh8xmevrTSoqf4LjVPkecOcX5zS04ZvNPii2FP6FhE6X8arvu8ScvuQ4mCYskzvZTA0LViAekcJo3C7oECpP+ZnQsFSaTNuOm0zHLafZWyKF3ZUceII1h/rkPmac/79giE1cpiU6F+/1HfL5DO9YR2BWkuPhIAFWfzN8SV+3ZZ/1WjcWidTL4LefKWtcYQQvQpmtaKi328Yrkc3QWPCTD9EDJbZkVHLCaACEZ1wMC751RwFFo/zanuX87x+t7X+S00uuwp2I+p4OzP+FkReE/sD2nloLEplY4nkFDzRWMetwAmH3DGH/SJNDUeCBNeagC7bj+CksP3L9dm8wdX/AJBwLHNSQHy8PKp7X19KL//UrkIzwDasemA7QwiiNfptuG80JlO+kv3gTRQzzD+D4+fqNhknuwqIPvvnEkJq4GaDCSA22qEcv37d+I5n7pOy56Ao6PVTvExQp5q1AnJ7Pje4jFiaoyoL1yLYrfRu+sZZocqTMoXN/Kpkdvr1ro2kD22ieKnvi7p7b806shVL2WyOdOGt9lm8D54Of/nACdSNIIlS6uvHNkBB70F+jXxE2cb+MaX9BKpxuNCwdWLpqZeZiHBuf2NQXsim2yiYAAP7+wi9WgYlHdZkiA8F1w/K6/wNo7rZbmnqsk5XAfO9O1irS8+LEmI1mnKIOha64qIuc/TJroL1o/ylDiW/dFD2GDq5wTKCw24DfJo6zFuK/efUtRpFBgmQkh4Tl+CLu3a7ds5QO+M/rrtIOBpgZhhmwuvmt1e8rfLM/SC816XqtnoONM4fQOYFdYn3B8D92Mg6IUL62AHd10K7RmWspgSvk0OXlOANVT3YuylLmOVItJ6OzW6zym+x4tNjFNP7KpgFbWasEDxqxwE0BbeytP0Up7+O8241+lyGFJ71zYvPppmPQvtnLRVtLYOUiZjmh8I1zl+7d3ScTnyLrc+QCYSnQPaEls7JhQ/xpZawSI05RYcI+Jf9+7qW6nh8e4aARuldoYy590+y5cLG+Ms8fRV/5EP05Fwl2CXWZLwAz6GN6ig6sI2GrsIwW9A6bwGRL5L6Q4Wm+gmpq1r6abyHbTJg9VZLVjJ1o4b71IhxMlUOY8hm7Vd/dPaGmQP3dSmWCD+gJPIMBidCJu/4XNIIW8zE9bQJMcMWaMKeE4dt/QOjB2OR6a7Yc3elyZxeNymHW3ImtbCi4c61E3umts/+cOZdq3tIBDTZwLuf7ZVm9W9nXtP2VL2XSgnBKrPsuF8b0lSCEUCabpIP1gwiAziYg1hmisviZI8P6ADV09jtLwLB4ghMa91tkJsKR3A+ZQ9bd/mGK/joV2WW+ga5jJMzN9tbaeMYobMJm8G1BUJcrbgQ/2GL7j6I27ym3ZVqqyh7DVHqnwjRwWfH8W8woaM12XqBH/KhAS2C+MXZg8VWGMrAAjh8gpmyzTv5FBMfOQavVOFWH0vVn3qGuOEnnK4uq6ayuAp9ylPDMDxClbSg8CVlo+CuvE57SIAZeFATXA/iAjJLFNjJxZn1Hy/muMiFePdgQ6ECO9OlUnPSikzEawABJQWB6P7mIBoSI8tHcbIjO6JBZkRdyby8D0316kEwwtxEM+Mzs8pLjhOPt7UnfW8cKgWI0n3JKEk0xU5ko2KZxs/yFkw1LZ938sq5vH/9lYfTrSNzfK0kSXlTM6bA7phm4k5srRQjJ+VHeg4FAOchPmX/uiWjxMTcobA4zqfGu5E/tGU1OL1W9bDK4DtHjWw0SwPOslqBaFMIMrOdUUi7uHzhj4w7AIesK5klnBxTeB82EQVBVmBQPEcclUeuV1vsHoMvhHQzCFHNveuKVGGd5nmM/eRR9xyXmcdu+dnxfc22zUiXuWezrkyF1BFamuGZuyhkcOLkVktw/6wUoGIX4llkwlkFFdcPBlVT5rXfnUfy/UpzpJ28j492So0rJLwmXW3EpkAEE/QSlogTVBuhTZktbnaCwe0dVIbk8ro3Mise2kErm+huq6egjAITSpnzuBFo8RTP8UAgI0SulXkHJrYMdSfIwTqusDLk7udcxC7PCQit3IVFIFAesjEOcT78tzQkSkUPc3obCGGJ9JcHJn7ZGF9xXAThYBZGGlwbXECGJIk7PoahvPZ1zRt9g7PYmkQ1w9ps6RsPpYALMLvW8lMbuieLf0JW4vMzx8FqM6OmiL2lzyomSV4FojCJVqno+oH4eW+MtexIujnFyugJ5+xEfhhfEHHDbhD7wPQOhyvWQlNePVdRreH+++6tjoA81AJ81OyuRut47lKzpi0QI60LxxZVOL2/FFsNoct5ozvP+OfPzZQGG+LR15WF9xJDaELk92Im1738AH4TBn//5hL74cLxoN7TLBh3e9bTA8ZewB1+QNfmeSZRXygku1CrUv4vado5War/dxMvbqt/0WyrcDk4U4bwoXHYeUVSEK8GxrcjvhUYvLNW8g5I95dpCljGLAo+DS4uvdIAiYekYAD5knH6Oc9JvB8W8vLHWYzGfP+433WBca2Sjytba399u8TPvOoU8RPMPaivbo2+o9vsaKWQSw+gXZTpJusU7hnY7HX5oafH51VFaVTpA0UGr5BNqY08J2BncSHvWAozQxBfEZwbHWXSUUmqT7AAoCgTEvemoGxnnjqNM1d+Z7iwzpxArhIENE8VRE9ophxgyUsRvOBiafCBUUIHYkrB5E7i76DCBxnVIJZi6bB4+zqJZCk8IuhyUQLfONPU3ce6W6NYO7XuPe6XCxoysCTe3zGHip4ISrw/OjHMTNiG+OvemUr9P7fbqyb8QXQ7IXOkNhiGsVHI7+80H5EwCxM3fTTIpWhMWzgRWm1ICVDu6SVBA0gNoOtS/MEd3607++9o6l0pyykWrL7jRtPXmQMGOPyciBz4FhkxRP/4OaTI0UMTjccy5QCf1set+Vo+t/5RBl9/bT815sBBbHh/CEF/blQ/JxbjovbdOXlo0ywNumO8B1PAU/9yAQ9k3GFSSemMfj8oH8ujS8wOkYyWYEjZoOLmacEq7JiaxbS7prVP8y3MQKtwMnuFh6tg9+TRNtPKvW5DUrlncHLayytQpbVS39IG5+Wu7aQY1VJxMl9mtAE50HE4rsCdfnGRQJGZ/ltY4g2PPe5OAxbP4sVz4WXseNoPlwvHxCKM0xhiCRyKAIfmQzcfhykmqsZZdtwL1A+bvT0IkFkURz8cpOqxtgWfrlEw9XJd9KwjwNcjxMuv3vGEa7lnlRUCQqI62snDbJ9qshTUHkbbFqliQezJww/vkrHk0qovaEEv79i2/H80QHW0HBFgamkw9MoM1G78YDEUJgg2DgXXYyU/M5A4sNL0iyyhXvR6pVHgLV3vfjZNWIdF/BF2kT40STL4i4wyRqbgfHdq43rMG3AZ31II34S4FlkfdD9sI1qutXzBO2Jist8G5g9HzTEYrjQtniD3ANwiRWNVb5/LNsQnUcAEASqbWQoe3cV5IPt03v9TeE5S+6QODpedtVBbJtmhuC/Y4U2jBYCSwzYzqHBXuVGgBy8lpWSBNbXBF4PAb0D/kcgd77HCXmKuZBmDAJ3OG1PMrGppnndVIzloa1HSeeQHAjkRfTLJSLOCGnLCWGBvbOMUNJVW2LiJf8qta8GPP5VFT+z++45qEK9epiLUXvMh6ymxSRjXWS2badYlHql9bFLGs6BxmOLc4n529GGxXVXGxil8Jqyj0aSdN5C8MeRpBbbvkNLvgNrgMRnLJY4kzGx2rigv3aDzfmGWkBoddmbvGmId3rObUzfqJ6le7u92Fk0CbjVeZPz4RY4uuoQELNcq2D5x95EAr38K6H1YHHlL8aj9/vqK6lgHoungdkAOjh0pxdOW3BZO91T7pl9BaChpXWu3Rd0q1dO6AxonOyWtXskYggQGOzn6e39O6eYQP3/DdMKYhZqk+xIhAuMOJbabWpAhhqn6i+6tGj4I5tzU+DPQj1PKD0wbN0Ahw6e8fKv9wN+wEmGSzIiO+01GqEZhuELbYNptKJsJC0PijJgptMdF+Rv/74IQSuWMhcH70ajxtMzz20x3Kfpz64I9Ap+qsNFs7MHKaNG2fD6RQIm+sRDQHQqraKSVZNpW/7LE8umQ4hroaVI5H30CkABW5qATb4ytjZnXzytxIhvSFSVbuw/3u61u/c4keijreKFhw3l20GyB5RIQsjbHhkt67aE4JnFHeRItvNCmqJxXwdJrAMFXrGv6+lmaeV5A0eWTALWxPJujEH39FXM8DCcN9C0lcY58rkRUkzdN7bsjHXf7p947IIkK6/U5IxODHjg+6R+EbL5e4C0Jx4s8hdzrDj8zmwJxlI3kfo/VcQicSgetbXc/Bkn9rVHRM90Ls/3ufxCiaxfzBVWmioyvRtti//5ENtPueS8nle1sfgIek3Iqw4twYOPlY9QkFpswuA5oTUlAiNVksC3yDTAgmi0Qb4hMn44QVkym/RzG1r2+3APmYUdcqQ4yz5zoT37ItiscI4U+0esNPWKZWQ7O1HMWycX+iq2BgtJVvtjvsEA+WOcXLVic8PBADsG4sMOf0R1Vm5jhP7q5MFFozHd+aOHG9xyMd6OhmBD3zqGEvOalV7Cck2CdT8ctB4LT0fceBIi/r/4zVWSXexhoDwmQyKKzii3pQJkbtj6u1PJIIfk3ga6rclmDyJAi9bnMfn/Tmdb2JfpDWkZ+2Y0pDAWurnpG63fW1l/rBJ/BlcZZZR8jeksmHSoGw2bINLVV4UjMe28HQxeLI7wBGDDzwr9tx4RNArds92uZ1sclQ2I6nznh/WqKnSZ7XpXaOwZO4yF//fXORSRHEwS9gv7p55ag3/yGDmCZuqWkEiUx9u8SsV4uCUCVSD+SUsJ72jVz+RvSJJTs6Xq/C7chwiv9Fgy2jIU2Lab+HPUJkjSl/JX8OyZ6pUgNaTgYnEYbyOkh6FtC5Tl4uIkwMzTR+f6ZDLtLUlGa9J4KlU4xrWjgmWIrt3NkCIkMc8so2Styugi02HMHLnQaeFTR1RxW7M/TirA/zNDOVF0sN4GQVri7PHA0IXe4zvBcbfeDYgY/dY223ZLtGCj8R3d7iZUBFsUJQPhaIttU2rZyuzScEWPbH9gEGw7FB3sK2Osy1w4gEn1u1c4eQHSiNsL6Tu1LuNe3nImGYzW6TJlT0G4Wqe26322cqPgEmByxEC2Uq9p8O+2P2++lFNO9+hsKZYjdKE5E8/lJ/Qlym9HCYLspjtLUIdVOvzxlBoaQOUlfzowW3BBk2q9QIwii13K2xKnJxB/kv3dEO7Gk4igCa7Broc6FzeKJEvZePOQju1xvHBrDpHDfAYY9wu6ilmRaI2rOmkQdJSvdjHI+O4c2blBHL27dAT5BFp6pdzToMg9Owezw5vKfOQD1wHAuAAFzB2HbvYDtOitbweOj4P7B0gfpgF9QfKMhKWUOOVbsZ6Fidx3y7DaYgGmxXnjHTVj6GCwbrgyyxSTFI9UlWLlABANHksbcfdgo5mvOT8udeOKSGlBwl94DkCOmNEGq9ryA1lKsO5Uv1o352G9ThQRLDh15MlP1Zl/CbiKCg29oZxe7x6Gznmaxia2qC0Kg5t6nfqYEKjS3OobYhnr3hqbZQRgt6feS3zHFCs0DhpyEOZZbOaiiENZeu9pbh5JX1wujU/H9aq8VAfpml2cnAOmJjqYwmT8GCXNMGJk9gK1woOcdBVqdFIu1kmTdbxF/IjsiQvGp995IwlJuMzMzqy1tiB9G5+1VnzNLNnUxrl4JXte8QW9uQykr77mI7u3IwTuP4I7xZT8m8BIg26niwbT/1iTVqVwFwaybQiJK2fmbwBp/RX2n9pndEzsYytuTwcO6bnpM13gkJKhqp/Ct/nf5L5CWhOyWQDNfCZ6L29aNodQrVYEI+rHCvvWGH1AukBorctWslyzHA5AdWkkuGu8mDgoVY/dwTzJbMcRvIvj4UjS75RUrqFizpagBahmnptdN9sAJKqzVSF+THVOjBlIBcFu4n85SMTc6KPQUgsFy18L8fLQjyGJJjVlTrRGli3N8QIxUJGhBi/EMtjAUlwh2YRh7CUREeMhNroPe1Zi0UK9fLMNF1KDF5SOGBl+KtvvrItG/A+vt0bGLUxOkU+6zB7ETdPFewsGFRZfRNxDc/VCqRB8M2Cas0V0M/E2Mrg5CVvetb8gUYsYw+N/M2MR4aVpuTU8sPnRACY7UCN0dKqAtjThoujqOxSO/DydOh0UsYcsCdNb2EymehTRr35HOcwAhNrS2cgbEhjVrdLtUz3CTTeIcRY9MAqUFfnjRrRg4p7SMAa28+fCLf2aI6+XTrq3YLjnEpe0cgEGl8EQRqalDP5BvPG3tHQOG8L230+W2LqO6a6+2m4VFu5D9IkcNGLIH0Eg+IynTUQAbsgAAA", "vegetables": "data:image/webp;base64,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", "pharmacy": "data:image/webp;base64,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", "tuktuk": "data:image/webp;base64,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", "intercity": "data:image/webp;base64,UklGRnIeAABXRUJQVlA4IGYeAABQkgCdASraABgBPmEskkYkIqGqqdK7kVAMCWJuSSW9ibGKZYTxIou+0/xX7fe1JaP77/c/2J/d/eV4VdlecB0L/4Pu3+XP/D9UX6b/YP4CP1g/4n+F68nmU/bn9sfeM9M39y9Rf+pf4v/7djd6H/m3/+f2hP3O/cj2r8IgbogU3nFiFmwwAvyrfubYf9P1IPd2PI+mmUQ1TzM/n//D9g8wWHGYhP5a+i4AYoDpsdfT5ybkPRBo3s63BHeUVslRA80HHhAX9Wwgmu2Dflm+VLnMcsFkI8FhIqUSuvhOKM3IeBvjbFtl0UaX3cEpITSEYmfcdBKjvgRJ/BrBYIcemzh+HX56o6v7Iu8yabedWs/3gPF1Fgwlg5KuRG/cEKZesHhOjx9s5QKZfYcdVXjTcwALGVm1cLmP5v4Ke2zPrkiDybdEUWc3pUc0F6Ff8SU1o9PUw1oarR0qKrFq1NFPWXdBklzjhj01n9gx8alDYi6nA6I8kUjBQBcqjVGo+LsxUGmyVA3qVPvY91gVrmnS5VmQUekScASWJeAB2vetUzjk0xU33P2EIBuSSZyj0zQzsjM3C/z2TvaSreQPOxzeWxRBihkKwP8XDL4g94rTXx8a1BTbFpdbfwOsWfLY1rZ0L5o3kHXMj/R9UL7hWDOAVUlbO12G9ekkB7A5RvDwipUTIcuBADQc2DWbtpJedOgssbWgEOuVP6rFkMDz6ojW/KwKlwCGcqJ1yynOIjp8zMzDzpCxF146RAwQsehLZpCptVLZR8DtlT/0kATFQ8NjfI7pb9FLxi9w25rbP7+3lc556JbN8PHJrN9srJhYYay7OMLcbANNRE+sP1XcXyWOPZLV8S7HK6Gq2waRwwtTQ1UotbTew02+GIi4lmLDb8rF7mwcBX33nKYRvbJ6CJTu+pZqgzB10pmSpdh4XLG5SMJ65RjBbEOWMvKa1TPf2S10++vAab4IKM6/ZmCRU8j+YZOrLYFlvjFIfO7M/ndlmBBAuV+1peBwrKq5sVRBorb5Aop0T3SGQ5/gfPS67jZ3XFjRB5+72rGL8GNpDB5Rhn6l5lTSYW1D5/noePPmFIK0PJ+nfhF2/q/V7DqEOoy77+8yunPJE92pHx5yrGfFstiCNS3+XsHGS7Ec3JlL0x2Uz0kUR1oaYwz3xPhga3pYpjclg/YY00karanxi+jKBHA5810lJFsHCAto4djZsCTNhLF6q+/kfbr6tUiT+QhBZzlbqN7sD4HVFG7xGkOgn8IMd77T1k+PNi8hquz5yQb7lOw83f5ykP8l/1eqnc4QsBbZo0rLIQUo9bX0g/qS7u8ABM6HJUHxnYtEi1H07ni48/rQlILIB9gqfLXKJ4VGai6f+E3i23/0d3pWRmz2zDibYbS2DOMTbXZSALu2xI5+z4oBnSkXZu1WK1AGjh0TQh87St6UBdXL6+9OzP4ZifdrF0j2xR8/b3T3c/1pnolvsvW59k8MTVj4fMsfGGRGglkxCR6mYHeL1kQjCl5EuYRgkqBCBsdBP6RiITc87V0nRMIF62e6RqIkCMUVxGwET0ha2DUlXe6sfp2B3IAA/v7CTSebSPW+ScUD9SD1Z4BkDDQiyoelZg4X3izzooiORUgdyB0t9KS85jgTnUTImSZKWgXwbHYH2d0bvgrLqXCqD9qkRX9QDv05DU7/SQUUpvDIE282f8duDaEOIBEuUB6TsXbLGXQ83+5rM/+SuEEFFNJFDFe8tIXXYMu24FlU5r1qqKTEZeyt/Q/LtQQcXHr9xG8RZiqO6eCSkbCXJny6c4cUtd/73kC3jWYMhJOathzF3H5FsraqJRdrppRWOiKK7ibJID0cpsTIDq7bIMAQ/geHAGBEpcpmEMhX/pyCmcHUqGcrShwwH5o31j3gNRw+Zfpi37b1ng1fYisnWXLNupLdbir5gkzFCk9De3CNmzuE8xTKJsoPKLyMLj/Q4xnZ1+uTZQVTegzGfOuXCeYWHq0ERnnDTE+/T4ADoLCoFCR0G60lJJF9Lmn27KY61SyVxdghpyHEC1mUg1yeDWXtgAvYrm71ywFKPYRA+gIya33qMO31x5unADYlGesD+PyT1cLlqK0slKXU84TSd7VxaGwK5CAzEQbSmAwSw4y/e/6ZRtngKDepBZ0NyEBEzmFbXfLarbqbDTGQ3O8QBJwHbom4aEj3De9fG0pyqsi/5xHhDXWrSKoYfQJ+EnykP64KiRRQrnLzfZWWFv2Z99TwFhmazDpyD8Uxn8NdVOqOrVM4n98tBmY25xwqJm2iPR+NPIhgGlPgNVL5SysVcWNvPxLRw9810/cLHYn1IOPNUBWgDlgqgK3PPN/C1SCGi/OC7ziwVO9yRhQcRUtaVThbz7hkyKjSKNwbwXuq63rh5cd1EtfYumOv14pRAWGOofol8IxFSR+XcxA35iEZZGf60zzRaqKqUl4VUvXzfIj0PlDsaCck/L9aeJp02NzzwtnLfJMypiYaNJkuzQqJI5z/oCX5s5sMYihyJKtu9fDndqDbIgJ/Fu4rS+peHgK0Qc3oBROZblg/3aKcMMWqMHpVLVZ4R42fg95VL/SZAEAg1Fw3h9SuA3ICeKZZQSou+yvBFo9ybmCDcgmKKmXeEYOieUWlaGWTRiG4TIskhc6AOrtIBzhWG9lQmKXCQp6S7jmf+KldrCMhriZ4v+JDJc/Nnv4dIxesuUaFPRjgaRZj2WItpzop/0NXQUcTgqUEouJV+LC7+SUbJ0uNbjACwRiamge3UNQleblEv7dQG77OwHYYp7rA9N5WFF3F/s3fB4HA6JA3+LvsZnYCqWzxQYFpeeNxGA625Z0JktcEAp1+tvR0MvttfZclo+I9f3OB763qbI6DAisfRL4XwN6jtc3naitu1NavOzl8mEo2GYjuS9819H5iN92ppKavfL0MPqNgHgQjnDvhH2ifc2G4qmRfsTLOSZQcFfoy0qd1zxbDmyUxWg7yUkOT/MxDec7hQ2RzZlex5Mf6Ey0XNgcHhvbg9Cm0hsX+KAkBX9gw5eTQXqi2x6ead8HspOj5GzzROiFcGCU+JvM9eYhxJ4bHWn8Jyk83gMjwSVaojHgnmUagMFhPPz/MtHKzhcMAHPUqBDuoGJtjgGHArZoeViVNpUdopnXuapIQefDf7HkuUw89CElPF7lyP7NWePSXVUdqxMXmuCGlLZGTTNdR/7M4p8p9k/f8EXIs4S1z/Z9NpOiojHzTHE6pniUSuNuQ1UeIRZGTE3B93jYSweGklTurDpM0BQX/sP2a7T+XmaL7Jx9g752btBynp0y0Aji25OcCp+WEHzKncrEnmODyNwSIbuGFXN1Bxjhtb6cTM3VW2gInbtdyrjuNrp0pVNlbQAn6hpPqlXIug9LxVzozklOpKPMh4p2d96t6uqG/bt3/UluTkO/A2pVWFG1tti94tkWQKSnz2Srd3HtsBg3Cm9A8c5IZ6Z6JoIuRD8livwMvjRJ76n833ix+GcZTfKenQW8ZsjqN+80M+9FtO5q43Z1fIHWmf9YOGAPqSsmS4oOEBuel+dVnJY4EsK3+T7ek/1Dfe+SmpgrHxWH94LDHX9EXMcHJ0cuUhjQ+wZ4FKGl5aF4igAnPppX0O39S7yvENIr6AZU3Ozd1lnKe6MrD+Ec4mqF6CzdU/ic8h43+BLn2dAQip95X9eCecVrGAm7Evbr4RgnCCTGG8qewD6CSyfA//WqKh/bVEf5W1O79eI18zV0WADkPvHqf9UQyHVhbaU12JfjtccZey0iC280l2vGcbiFRpqxuFNsTk6NuJ9Ee9iitRFgBmaIVAXjEkle9CD5atbCJfaOUPqkE6WXqJipx1zYccdrbrmQEsdiv30lzDgJs0HcFg9j8WBMoqrm5K7ska8mE8/rTg3o9Y7MFvJEkySc9OHutiZv4KHUFj4fyIvYUk4YWZUrWwrFphA9qsVzF/eLmiXZSQPWeOXZIGpCdC6GKbquSpJzcOUomkFREPPY/mdUBAtNjDuN4buwvd1SXlkOxpXwNYo5H15RSZwzKSrJZXKy/m6fmUHsh17cGdTWc8OyPhiMNtPZU0+KTnQCWu2LBbKrHhJ6nxt7stOaA2HQoMtynWU5haNvKGJChJeZlHOA/l7O9npM90007CeTvhJJ3jI0kGaXSXHweTVMMeBLWu9qKWDBst2m3IKaT59PjjUOYcFbgnyaEUVhVHv8uvQM0QFINodHEqDEpxIOHvQz59zwHYo3IzjAni+jziPCpK7DS2+4sTIDcB01/19Y3RceRk86WE+iObqRFXAI8ZLI8N16ebutD8I2c+i6kgRHuJOazzwC8JWeu+yDco7Uo9kAE/NfopKDfVLGNMoeTHaSpNvtuxomknUtUxjTRBvN0e0tS+fwYv35ferYFRekm4+NZletHF/+vD4+D+ToxAoUy+cgFI6xfsbwn0lSr2RvyfuNHRE3/Nzzna2P+Q61zRXxALOn/WWOIH1IJb+ey93o1YxmgcxfUcisdyIkU+uAYGAcpRJ/hy4Fhe7LQ0gavGN4NliBEAf0xR4s6ezPwMahb7vPZ5BgHsrUPBnHhSEckZlfvXxtzKdPjHj0bJSF/QkxRUGxrB+F9eSMTZBT1OfHSMC9CbM3T2JthiWbRO8IwSbgElhlEClisadDHdeyME+T/tXb3P04Ps7wgr/FymoS34uutsJFTSQIyRrzFBGzNOohzlV06QRZX2WeyLso/ZdKzXsXy/sBSvpimjnt0tOTSHtEfAbhNKYAi6VSX2Ybjp9AypjoZmlGnqyRGKuBb8hleV+M/AQypnVbnOweiAK8f0EiDwWlRYhUsqnCfugbQimIZsiDMbDDgR0hDVGQGpssuug7NbFbRLRXrVFoWTkiNzF4XVEkKKrv82xEFCba9sY+n0cknjbxdpSiehxphuWn22FvH7DtralDOOod2wYvVS+OEJ4wkTVaZxDYm0s+quZUHT0x+Zhsf9vyAZsixNfnk/3/qJp1tOMq7nBvMhCmXRX2Z5AhmRjnwUxxB5rUt2geKNfqX+6MU72HNPID7lidOhENUc/eplP8yzXV9gtTLg3AldvxKjOqPv3x3D6UDffZo6Mreoy/XjbDau9i/9b4cX8FL0pLTP2/368dXywuextkGEX6GNoz+r/qOe7ECyhGUtNhoY+Yql83+l9IzpZKgSov3N0wCC/KNNmOxM1p/jdi8sLtDHP5pq4F5XB/c8Fuz8HI4eM030rjtk8FDCAqiMqQT6AUXwHcIf1cRwb2FsX2W2WiJBVlgglb81px2nEa4ODS5FV0/kl/fUf9SuX7ZCxBF/1Muvdmh6jJLicOXAvfaAzZhy9dM88Vx2yzb8LRiRI/pZvwi+lSKk8DdIf//ZwB+Q2tjycL4VlN/D815x9/O0qFBovMXZVoeWqfPkERxvbkWhpL5/8h7BO/z2yoUcY5KLqsO1LQb/ei5OuwCQg+RboMJJaDzb0DqVkZ4hLq3vR4E8ZkixFvo3AEGjUqXaTgHOyA8Zyn07kZ8P/QwYRH8jophvAz9LLCmq3f/OO4UD7E8aKsdLLI0u4WL+FK4dUyvaHSQBVvy1raoxvVVNz7cZgJDul6N/4AF66Ad/LxGgo1SxmZRDdNGG0Zo9b4X4fUC1Df8YZA0xSAhr93Nwztew9PMORP6ZVaL1Uy9V1+CvG9GFvie8CBDmt0yuv0v1rQQjZpIcO/TQ21lD6BkiX0xarmX0j41jb42Yp/+TWEimZIVmWD44zWgnItqA+r/WziUxPlvXQJMeAAX6gtR5+oKOT5N2hHFtA6iJP6IwtkXGFdLmn7kk7r2c6U7HV2IDkJm0bt3KrpFw1NLRTPIq6w9WuyC3GcDEP7kVZur4MKAQyzwzRL42KX9A1+y4cfqEzGSAnu5MEaq8VUdlf+sPPoE+t6EUCb5WQMncmFkRR16A9LgYv/lPGadfAbEv8XxLRiC7NrlT/E604wcbPQpFsbiW4VpgXonU49uw+TsIiah1pJ85qu9bMBEN7BE2Y0z+IlUqSp5I8EY6df7LNm59d1kYIIQNlrvRFrskhvon/YTk2NZncm53UoytX7KuZMsTKrnOdRSdzGUxmA5JfhKVgdAvS4GXtQbW5OMF33I6dllV+6ozXt9+JQDW+10s54H/6NNTwS5ZPO8QfOgXiajYAWoH0DZYdkRr0bN4wmbyEJ7JOGptw07O2y8+NeQ+BwY65/tBovndWmwnY3dpdY15o0IsWImHO0ssXoFPjK0mKy7j+rnRmLQqEmi4XKgC1fejQGSBzFJFHwVS1fQjIrcEf69UQuLIADqadse/DPIyqfR93pZpLpMZH/Md8Ce53fm/09aVCUSC7gjJlS0qzfHW1BGtFf1h6xJ8V14QKGrRKIV6ZiQiuOv+Br12OzxkhJ3lerRm/Uc7S35B+/jlmgpRmV5V62nWQIvqG5PHJgvvkjaffoNeMhO47bw9qHlDUF5pwcYK9skRylaU21Sa+FLgHhxOaYSKi5yiuoHlUu3eZ9UyF7U+7I5hJ4x+6zMhui8Y7T0jomJvQ5KLfUyPxS3ip8yWR1ObvpmQEwt+mH2CGH4fFLXQA1+F/1pHjspjLMCY5SpaBWRlE4GwmU2BtVWACZBwtq/NMVWhEpVmY8y/KpOP7FR97Xqx64xXtLU9Y9GECLfKrJkb+gAkwSHyuxxXA3LOaSOPZzIYmsemR345lCe78/R8RfN71t9pvgOWVhc2FQZ1YacnUmGgwklkION+HHZXKYaoWDFlGWBAhau6vv8sui8OhPyy1A6UbKlrwu/kT6lJ8STTLwNz++++AHbgy87iKY++813Xl1wpPgqdmTuAPMdJnZdSo7xncXuyS7Q+opinuqBXxW6hYYqbPXgg6bPAnTr0rsHcXu6Q+HN2RfU94w0u3YEAHjfnDAcnvCYwytGlw23Qzk2lN967dbrXr1GUY1QyyKBZzSO10en6JGnY/V20FIP9p0ximLy0j9p3cVp2JHSDsOD20g5jDLbfEIr51EaOJvjNoKPAxfA9exk9BZXU5lxBmPbEW7/VbrDhsdo/4eQ+RwwoXEqgDEOMVhtB+MivQXbvhwklpZLhDCt1f50PI+p2ymzCqnpfdsLUmA0QWtBqH5fERKh/FiGdQuWZdH7S36XOPOXCrCa8hijlZ5ylhluPaLJZWOsuliQ6PRggNTmaT+vs+/l7nLNl4AgFlBFEWtjY2cVn2brdY4YPkKQk2jblQBPZWpKPJ+HI9kZheaJ1otUFOF/qwCx+yAHyC6QDNno9Sp2QHy54AiE5dlyZ1HwXlfKiFJRvOHQgeZjRc//XEW/2NK1HVnS4/lcsgcC8GWf/ptMm7o39OVMuI8NPYOX1VCE7gfqwPuHN6pluC5a6g1f9RnjlTFjzrqiQhcmRKW2JlG8wClMQ/6fIoiCrHQxKanigu2PmU37Xs1L3aARwpi6tH5+6GJzHv2QJVTXIeq/8GCMSe3pKFABm/znrbkfl6yUPN3pLHOd2J0iw23Ps650ckuO0fSOJgwBqHvDPsimZ0F8L2Xb7EW96eERl+L8+DjzetxndO0lgCwFLl+6lNQmAx060Vewi8qQfnSHv28C+vlVc+m2tfVRFWVS62ozYcf3va1fXJ7WuLdPw1v7wJqE/EFuHWx9iOmmuM1uxnQzbRhOiwhP/eJWV81XIpuLcSmy0w4JIXz3dpdcJ/mLvlihKVtkbOk/ApT4B40vdj2BXcwCSF8Q7HlgGX0p3tTFj8IMe4s3gBal+DiMkrUPY/IWMOuTrgfazk4t5E3xRmhJN1syPq+RUfNFCDMAgmHuUaQYLF6BOxG8GX46cVLJqh1AayG8cAFq7jzuUcw3yzfGvW+M3oN7GrI9yGz8a63Y0Dg/SXU6Q0IBI0bUc/ltz1YDLviL0rIbIxneJSl3RuXe54TZyAXTGNt0+7nqNwt7zhpBi6j7uWVCZxNP3Yf3nFkcKzIQ5UTNSshp06AHHF/6GO/WGrmiCiWQ6vHBeUztA6EkeWXM9AyYs8yGBp808/CCPCOHQY7uFixChGVYXc9ynXCHILbBH+TJnDMpZ94oHfvsSEqPNWv2JFGsEsO/6Uej+QUz4pHAjFT8K2tDF+H3MFcporNjKS5b6daU1Z7gkYyN79hPyh4V8fs10qFue2kvbr733/nXVSFDvJ4Jh5d1FPqKEEFCgcs3lSQHnMr11D2GU7dKHWTH7DFAgRAkk441OSxtvEnl5wdCdJXaWPlvhDKXczKhD3H9nm6j+TXG+2I+7wAgD5XFwzz3frv8vyWVKHUDtONjEZcxohJdoFoVaO1B672f0GAZ0vl7bAky+H8E+iHu0Xc7saCfh1jeZ8xaFUDIF01arcbNdCG62pxtCFZvK4OgOyi93iszHGolJGquTkLLE2f2+WcaVmpqPLofQBd0feTEPEQQEMoIV0VGCG6nWM0TvdrMS4Ed/7yf1s8MEwmANEreZQt6RF5wje03vazxLNYnTdAc4crgLxuFRwLgMNNUnIZbtzyrKwZ5dXJc5oe9UHpWYizS3GhhpGpG/tMC/V8/83XqRln4qBRurRr/pJnQfzHEX/AoDX0O/ClNVBqTRmfSNYFKX62aAGPOT4grUvzdWVc3gW3wzaNvglu2hHlz7E0YriXEQSr+oh8WNQ3QXTppV9vDWTjLihpQGThxT48u36uptA+v4uPCAd1DmBllDY9jmHmkLwf/frxslDl8WVslFb3zhPIB7RsqrIexr7yht5NLtbrjLMVRX0X3kGFsSqH4ifxTR7uWU1uXNzgDQgBzv4tMdsd+7GhI3uAGB9HoV3RLPBBeYoDUQu9MWye64hXh/QYXJA0LgjCo62GLVTAaPwot/PE8fIIdscBqR9vqFef3S99pobA+2uAmvLVmBrgLOHwxNWR7BiWlJuThWoSB5vg9Hb7BhBnUQbcz1d53R2qEYiA94U/lc0tbePTtAs7233Zuqw6s2WclEjD020mTWfC39ZsZXv6ap1CeRBA0Zjr4tmyLBqvhBpJU3xUt6y6bj19gMgvWmbKFm7GsBgZFBjtQirMhAVA96RyQMUBelVER+WIwKpP4KyuRKcSiPehb/M0uvTSj47MFp62PAKEiyHvnMzaqCaetfqbMwiKX3a5bbOcE+DOSr+f2LY7dC48bbYi9nDLgHoDqDkDcOIKFctyqJLNCf5Iv8wnfLKybdPGg+5IwfE/pb9but0tlX2xHuAN6LpRCWxg4Jc1dEg5hUlZSCsTg3CPev1Tpb0lQW8BUQ3DPV6bstDbu7N1oZ1UMNbKBB2lrmzhGgg9+YiXRZNL6kcw5bfIaz9iJH4cTomUT/PpYN87rgZKkDS/5V+eXZkWwPvXS3zvU3dVD7gC3LW/nZ7v11O/+ZoQy3nmZ0dqAxjypch0/NnM1RL9+P+8kjwFm0Ia0NzByVgUIvX+7IpB6qi9GpY5TC/7yU6q4aP8T0lleVdSoxbcubZ2lR37WDhqpLjJzhVvQqsMfLULi0Jzsv75vPs+sAhWShDqwj4Zm1uIzZtzxmkcv3fz9ORH0XZwbi4YsN7keBLPnDItLDWnZDACf4ceRE/Y4s705EANToYhW/jhAL74A108Qmon54a185O6xjEUoqGRmFh3EgBFt6oGaD2n5dnAZEulfu6dSFLBnE+SWSDC0a8KZW3dtmVJ8UgXbnG3m8jsnZ9tKPvZnRbWnRLwNZfsUJmh7AKDK+LLbMAh7wqacCLmhYfKbmvEdBnEScPeaIJ0QcjsmnHwtyCPRWY4JJek79Ka6PbVv38nO8M+Hm5fOC3+hV2pci+XKZTzYw6Opu366dpKqctp/PlPs0fdHGvRGqKZxzcFy5YR7M5IneD4BldL0480OtHj6Y8DkekzrZZPI4fmEjAl+hyaJ7pTvLN/0cIxA9Jd04gymWRRrWCKFeIFJsS4AmMBcwZi1jiX71nA2ZRSS8i5nBiqDy0tRx8Znk2wGe0w0o9mRot/JnkGJv3dSBFZV79iAsg9Dxr9Isa4V8/jvBs5O7e7QAx/HyFYgQ+KCUADApJC9BnctQtjC25F7JhlqJ6nibnL4dS/U4FbLQQ9XEtT7SaxcjMFGHaca2wHZBuycTXELWrfR+Q3GJxnvoFJPUQfdp7iMG4NFNh8nAE4NfBrnEYY9pi78j27qfm0RJo2Kir2gPPi7CQeqgk8BZW3n9q05LzD99n3frAKaiTzFLkVqW+BUGNZlKhhu1xjGasZgUljAk2Xlgz2Bqh4WQn71/Jsb0xmgxsCG1Hw6BLeMP7wEuXGUt+kb4NIJPOPPNlHgk0FDHacG7dB6BBM6+oZxeEDsv6/iRJF1d7VU5pkXBrFhEUHvKJCN6/qmwUTtT0Pt7jdvAKihqJ3vyk4zLRuK7LSwaok+7ELTf6VUW79Mcxt7l8lz+qsEO1UHwFBf/T4FNF0Y0AA="};
    /* v129-clay-art:end */
    document.querySelectorAll('[data-art],[data-ad-art]').forEach((el) => {
      if (el.dataset.art) {
        const clay = CLAY_ART[el.dataset.art];
        el.innerHTML = clay
          ? `<img class="svc-clay" src="${clay}" alt="" loading="eager" decoding="async">`
          : T.serviceArt(el.dataset.art);
        return;
      }
      const photo = window.WASSALNI_SERVICE_ART && window.WASSALNI_SERVICE_ART[el.dataset.adArt];
      el.innerHTML = photo
        ? `<img class="svc-photo" src="${photo}" alt="" loading="eager" decoding="async">`
        : T.serviceArt(el.dataset.adArt);
    });
    /* رقائق الأقسام العلوية بنفس أيقونات نموذج 4 الطينية مصغّرة v129 */
    document.querySelectorAll('[data-home-chip]').forEach((chip) => {
      const clay = CLAY_ART[chip.dataset.homeChip];
      const slot = chip.querySelector('[data-icon]');
      if (clay && slot) slot.innerHTML = `<img class="chip-clay" src="${clay}" alt="" decoding="async">`;
    });
    /* إعلانا الرئيسية: تنقل بالسحب ونقاط وحركة تلقائية هادئة تقف عند اللمس */
    (() => {
      const track = $('homeAdsTrack'); const dots = $('homeAdsDots');
      if (!track || !dots) return;
      const slides = track.children.length; let idx = 0; let timer = null; let paused = false;
      const go = (i) => { idx = (i + slides) % slides;
        track.scrollTo({ left: idx * (track.clientWidth + 12) * (document.dir === 'rtl' ? -1 : 1), behavior: 'smooth' }); };
      const sync = () => { const w = track.clientWidth + 12;
        idx = Math.max(0, Math.min(slides - 1, Math.round(Math.abs(track.scrollLeft) / w)));
        dots.querySelectorAll('[data-ad-dot]').forEach((d, i) => d.classList.toggle('on', i === idx)); };
      const play = () => { clearInterval(timer);
        timer = setInterval(() => { if (!paused && !document.hidden) go(idx + 1); }, 4500); };
      track.addEventListener('scroll', () => requestAnimationFrame(sync), { passive: true });
      ['touchstart', 'pointerdown', 'mouseenter'].forEach((ev) =>
        track.addEventListener(ev, () => { paused = true; }, { passive: true }));
      ['touchend', 'pointerup', 'mouseleave'].forEach((ev) =>
        track.addEventListener(ev, () => { paused = false; play(); }, { passive: true }));
      dots.querySelectorAll('[data-ad-dot]').forEach((d) =>
        d.addEventListener('click', () => { go(Number(d.dataset.adDot)); play(); }));
      sync(); play();
    })();
    document.querySelectorAll('[data-service]').forEach((el) =>
      el.addEventListener('click', () => selectService(el.dataset.service)));
    /* احتياط بطاقات التوسعات إن لم يُحمَّل expansions.js
       (كاش قديم/شبكة): الضغط لا يموت صامتاً — نعيد تحميل الصفحة مرة لجلب الجديد */
    document.querySelectorAll('[data-wx-service]').forEach((el) =>
      el.addEventListener('click', () => {
        /* v56: التك تك مربوط مباشرة هنا مثل التكسي، لا يعتمد على expansions.js
           حتى لا يموت الضغط إن تأخر ملف التوسعات أو جاء من كاش قديم */
        if (el.dataset.wxService === 'tuktuk') { selectService('tuktuk'); return; }
        if (window.WassalniExpansions) return; // expansions.js ربط ضغطه بنفسه
        toast('جارٍ تحميل هذه الخدمة — لحظة…', 3000);
        setTimeout(() => window.location.reload(), 600);
      }));
    $('btnMenuHome').addEventListener('click', () => { if (S.user) openDrawer(); else toast('سجّل دخولك أولاً'); });
    if ($('btnHomeAccount')) $('btnHomeAccount').addEventListener('click', () => {
      if (S.user) openDrawer(); else requireAccount('فتح حسابك');
    });
    /* الجرس يفتح مركز الإشعارات الحقيقي (طلبات وحالتها وعروض وتحديثات)
       بعدّاد غير المقروء — لا علاقة له بدعم المتصفح لإشعارات الدفع،
       وتفعيل الدفع يبقى من زر القائمة/الإعدادات. */
    async function openNotificationTarget(n) {
      const tag = String(n.tag || '');
      if (n.kind === 'update') {
        const bridge = window.WassalniNative;
        if (bridge && bridge.startUpdateDownload && n.url) {
          try {
            if (bridge.startUpdateDownload(new URL(n.url, window.location.origin).href)) return;
          } catch { /* نكمل للفحص الأصلي */ }
        }
        if (bridge && bridge.checkForUpdate) { bridge.checkForUpdate(); return; }
        if (n.url) { window.location.href = n.url; return; }
      }
      if (tag.startsWith('order-')) {
        const orderId = tag.slice('order-'.length);
        try {
          const data = await api('/api/me/orders', { token: S.token });
          const order = (data.orders || []).find((o) => o.id === orderId);
          if (order) { onOrderUpdate(order, true); return; }
        } catch { /* نكمل لقائمة الطلبات */ }
        openPanel('طلباتي', PANELS.orders, true); return;
      }
      if (tag.startsWith('ride-') || tag.startsWith('shared-') || tag.startsWith('moving-') || tag.startsWith('recurring-')) {
        if (S.ride && tag === 'ride-' + S.ride.id) { openRideScreen(S.ride); return; }
        openPanel('رحلاتي', PANELS.history, true); return;
      }
      if (n.kind === 'offer') {
        showHome();
        const offers = $('offersSection');
        if (offers && !offers.classList.contains('hidden')) {
          offers.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } else toast(n.title + (n.body ? ' — ' + n.body : ''), 6000);
        return;
      }
      if (n.kind === 'support') { openPanel('الدعم', PANELS.support); return; }
      if (n.kind === 'wallet') { openPanel('محفظتي', PANELS.wallet); return; }
      showHome();
    }
    T.bindNotificationBell($('btnHomeBell'), {
      getToken: () => S.token, app: 'customer', badge: $('homeBellDot'),
      onGuest: () => requireAccount('عرض إشعاراتك'),
      onOpen: openNotificationTarget,
    });
    if ($('btnHomeLocation')) $('btnHomeLocation').addEventListener('click', async () => {
      const btn = $('btnHomeLocation');
      btn.classList.add('busy');
      try {
        const pos = await T.geolocate();
        const name = await T.reverseName(pos.lat, pos.lng);
        S.myLocation = { name, lat: pos.lat, lng: pos.lng };
        renderHomeLocation();
        toast('هذا موقعك الحالي — عند طلب مشوار أكّد نقطة الانطلاق بالدبوس');
      } catch (e) { toast(e.message || 'تعذّر تحديد موقعك — فعّل إذن الموقع وحاول مجدداً'); }
      finally { btn.classList.remove('busy'); }
    });
    document.querySelectorAll('[data-home-chip]').forEach((el) =>
      el.addEventListener('click', () => {
        const chip = el.dataset.homeChip;
        if (chip === 'more') {
          $('homeServicesHead').scrollIntoView({ behavior: 'smooth', block: 'start' });
          return;
        }
        if (chip === 'tuktuk') { selectService('tuktuk'); return; }
        selectService(chip);
      }));
    document.querySelectorAll('[data-home-ad]').forEach((el) =>
      el.addEventListener('click', () => selectService(el.dataset.homeAd)));
    if ($('btnHomeAllServices')) $('btnHomeAllServices').addEventListener('click', () => {
      $('homeServiceGrid').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    renderHomeIdentity(S.user && S.user.name);
    renderHomeLocation();
    document.querySelectorAll('[data-nav]').forEach((el) =>
      el.addEventListener('click', () => {
        const nav = el.dataset.nav;
        if (nav === 'home') { showHome(); return; }
        if (nav === 'book') { selectService('taxi'); return; }
        if (!S.user) { requireAccount('فتح حسابك'); return; }
        const titles = { orders: 'طلباتي (توصيل)', wallet: 'محفظتي ومعاملاتي', account: 'حسابي' };
        openPanel(titles[nav], PANELS[nav], nav === 'orders');
      }));
    ['Scheduled'].forEach((n) => {
      const key = n.toLowerCase();
      if ($('flag' + n)) $('flag' + n).addEventListener('click', () => setFlag(key, !S.flags[key]));
    });
    /* مطاعم / سوبر ماركت / سلة / طلب */
    $('btnSourcesBack').addEventListener('click', showHome);
    $('sourcesSearch').addEventListener('input', () => {
      if ($('sourcesSearch').value.trim()) S.sourcesCat = '';
      renderSources();
    });
    $('btnSourcesSearchClear').addEventListener('click', () => {
      $('sourcesSearch').value = '';
      renderSources();
      $('sourcesSearch').focus();
    });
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
    let addrQuoteTimer = null;
    $('deliveryAddress').addEventListener('input', () => {
      if (S.deliveryPlace
        && $('deliveryAddress').value.trim() !== S.deliveryPlace.name) {
        S.deliveryPlace = null;
        renderCheckout();
        return;
      }
      /* عنوان مكتوب يدوياً قد يغيّر قضاء الزبون وسعر التوصيل (v83) */
      clearTimeout(addrQuoteTimer);
      addrQuoteTimer = setTimeout(() => {
        if (currentStage === 'stageCheckout') renderCheckout();
      }, 600);
    });
    $('orderPayCash').addEventListener('click', () => { S.orderPayment = 'cash'; renderCheckout(); });
    $('orderPayWallet').addEventListener('click', () => { S.orderPayment = 'wallet'; renderCheckout(); });
    $('orderPaySuperQi').addEventListener('click', () => {
      if (!S.superQiEnabled) { toast('الدفع الأونلاين قيد التفعيل قريباً — اختر النقد أو المحفظة الآن'); return; }
      S.orderPayment = 'superqi'; renderCheckout();
    });
    if ($('orderPayFamily')) $('orderPayFamily').addEventListener('click', () => { S.orderPayment = 'family'; renderCheckout(); });
    if ($('fulfillmentDelivery')) $('fulfillmentDelivery').addEventListener('click', () => { S.fulfillment = 'delivery'; renderCheckout(); });
    if ($('fulfillmentPickup')) $('fulfillmentPickup').addEventListener('click', () => { S.fulfillment = 'pickup'; renderCheckout(); });
    $('btnPlaceOrder').addEventListener('click', placeOrder);
    $('btnOrderChat').addEventListener('click', openOrderChat);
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
    $('btnOrderBack').addEventListener('click', () => {
      if (S.order) S.orderDismissedId = S.order.id;
      showHome();
    });
    $('btnSearchBack').addEventListener('click', () => showHome());
    $('btnOptBack').addEventListener('click', () => startPicking('to', 'stageOptions', true));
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
    $('btnPickFrom').addEventListener('click', () => startPicking('from', 'stageOptions', true));
    $('btnPickTo').addEventListener('click', () => startPicking('to', 'stageOptions', true));
    $('btnRoundTrip').addEventListener('click', () => {
      S.roundTrip = !S.roundTrip; renderTripExtra(); invalidateRoute(); maybeRoute();
      if (S.routeInfo) loadQuotes();
    });
    [['optQuiet','quiet'],['optAc','ac']].forEach(([id,k]) => {
      const el = $(id); if (el) el.addEventListener('click', () => { S.rideOptions[k] = !S.rideOptions[k]; renderTripExtra(); });
    });
    $('btnSecondDest').addEventListener('click', () => startPicking('to2', 'stageOptions', true));
    $('btnRemoveSecondDest').addEventListener('click', () => { setTo2(null); loadQuotes(); });
    $('btnPickCancel').addEventListener('click', pickBack);
    $('pickSearchInput').addEventListener('input', onPickSearchInput);
    $('btnPickSearchClear').addEventListener('click', () => {
      $('pickSearchInput').value = '';
      onPickSearchInput();
      $('pickSearchInput').focus();
    });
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
        if (flow) { startPicking('to', 'stageOptions', true); return; }
        $('inputTo').focus();
      }
      else if (field === 'to2') { setTo2(place); goOptions(); }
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
    $('paySuperQi').addEventListener('click', () => {
      if (!S.superQiEnabled) { toast('الدفع الأونلاين قيد التفعيل قريباً — اختر النقد أو المحفظة الآن'); return; }
      S.payment = 'superqi'; updatePayState();
    });
    $('btnPayNow').addEventListener('click', async () => {
      if (!S.ride || !S.ride.paymentId) return;
      try {
        const data = await api('/api/payments/' + encodeURIComponent(S.ride.paymentId), { token: S.token });
        if (data.payment && data.payment.formUrl) window.location.href = data.payment.formUrl;
        else if (data.ride) onRideUpdate(data.ride);
      } catch (e) { toast(e.message); }
    });
    $('btnConfirmRide').addEventListener('click', confirmRide);
    $('btnCancelSearch').addEventListener('click', cancelRide);
    document.querySelectorAll('[data-ride-back]').forEach((el) =>
      el.addEventListener('click', leaveRideToHome)); /* v176 */
    /* v107/v108: الضغط على أيقونة السيارة أو بجانبها في المساحة البيضاء
       أثناء البحث عن سائق (تكسي/تك تك — الشاشة نفسها) يصدر هورن سيارة
       هادئاً يبدأ مع بدء الضغط، ويستمر ما دام الإصبع ضاغطاً (ضغطة
       مطولة)، ويتوقف عند رفع الإصبع — وبحد أدنى قصير للضغطة الخفيفة.
       الأزرار والملخص مستثناة حتى لا يتأثر إلغاء الطلب أو أي زر آخر. */
    const searchingStage = $('stageSearching');
    if (searchingStage) {
      let hornPointerId = null;
      let hornDownAt = 0;
      let hornStopTimer = null;
      const hornRelease = (e) => {
        if (hornPointerId === null) return;
        if (e && e.pointerId !== undefined && e.pointerId !== hornPointerId) return;
        hornPointerId = null;
        const heldMs = Date.now() - hornDownAt;
        clearTimeout(hornStopTimer);
        if (heldMs >= 380) T.hornStop();
        else hornStopTimer = setTimeout(() => T.hornStop(), 380 - heldMs);
      };
      searchingStage.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button, a, input, select, textarea, .ride-mini')) return;
        if (hornPointerId !== null) return; /* إصبع واحد يقود الهورن */
        hornPointerId = e.pointerId;
        hornDownAt = Date.now();
        clearTimeout(hornStopTimer);
        T.hornStart();
        const core = searchingStage.querySelector('.radar-core');
        if (core) { core.classList.remove('horn-tap'); void core.offsetWidth; core.classList.add('horn-tap'); }
      });
      searchingStage.addEventListener('pointerup', hornRelease);
      searchingStage.addEventListener('pointercancel', hornRelease);
      searchingStage.addEventListener('pointerleave', hornRelease);
      searchingStage.addEventListener('contextmenu', (e) => e.preventDefault());
      window.addEventListener('pointerup', hornRelease);
      window.addEventListener('pointercancel', hornRelease);
      window.addEventListener('blur', () => hornRelease());
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) hornRelease();
      });
    }
    $('btnCancelRide').addEventListener('click', cancelRide);
    if ($('btnStopRide')) $('btnStopRide').addEventListener('click', () => {
      const st = S.ride && S.ride.stopPause;
      emitStop(st && st.state === 'active' ? 'end' : st && st.state === 'requested' ? 'reject' : 'request');
    });
    if ($('btnStopAccept')) $('btnStopAccept').addEventListener('click', () => emitStop('accept'));
    if ($('btnStopReject')) $('btnStopReject').addEventListener('click', () => emitStop('reject'));
    $('btnCancelScheduled').addEventListener('click', cancelRide);
    $('btnSchedDone').addEventListener('click', leaveRideToHome); /* v176 */
    $('btnRetryRide').addEventListener('click', () => confirmRide());
    $('btnNoDriverBack').addEventListener('click', () => { S.ride = null; showStage('stageOptions'); loadQuotes(); });
    initSheetDrag();
    $('btnPeekCall').addEventListener('click', () => $('btnOnlineCallDriver').click());
    if ($('btnPeekOrder')) $('btnPeekOrder').addEventListener('click', confirmRide);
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
    $('btnSafetyShare').addEventListener('click', () => {
      $('sosModal').classList.add('on');
      renderShareBox();
      renderSosEmergency();
      if (!S.plus) loadCustomerPlus().then(renderSosEmergency);
    });
    $('btnSosClose').addEventListener('click', () => $('sosModal').classList.remove('on'));
    $('sosModal').addEventListener('click', (e) => { if (e.target === $('sosModal')) $('sosModal').classList.remove('on'); });
    $('sosShareLoc').addEventListener('click', sosShare);
    $('sosCopyLoc').addEventListener('click', sosCopy);
    $('btnSubmitRate').addEventListener('click', async () => {
      if (!S.rating) { toast('اختر عدد النجوم أولاً'); return; }
      if (!S.ride) { toast('لا مشوار مكتمل لتقييمه الآن'); return; }
      const btn = $('btnSubmitRate');
      btn.disabled = true;
      try {
        const rating = await submitRating('ride', S.ride.id, S.rating,
          S.rateReasons, $('rateComment').value.trim());
        toast('شكراً لتقييمك، يساعدنا نحسّن الخدمة');
        if (rating && (rating.adminReply || rating.reply)) {
          $('rateReplySlot').innerHTML = ratingSummaryHtml(rating);
          $('btnSkipRate').textContent = 'تمام';
          btn.classList.add('hidden');
        } else resetToHome();
      } catch (e) {
        toast(e.message || 'تعذّر حفظ تقييمك — حاول مجدداً', 5500);
      } finally { btn.disabled = false; }
    });
    $('btnSkipRate').addEventListener('click', resetToHome);
    T.bindInstallGuide({
      appName: 'وصلني', icon: '/icons/icon-192.png?v=135',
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
    /* v51: الخريطة كسولة — لا تُهيَّأ ولا تُحمَّل بلاطاتها قبل أول تدفق مشوار،
       فتظهر الرئيسية فوراً دون انتظار Leaflet أو الشبكة */
    T.bindPushButton($('btnPush'), () => S.token);
    window.addEventListener('focus', () => { if (S.user) renderPushGuide(); });
    let rideStageBeforeHide = null;
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        /* v175: كان بشاشة رحلته وطلع من البرنامج — عند الرجوع ترجع شاشتها */
        rideStageBeforeHide = S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)
          && ['stageSearching', 'stageScheduled', 'stageTracking'].includes(currentStage)
          ? currentStage : null;
        return;
      }
      if (document.visibilityState === 'visible' && S.user) {
        renderPushGuide();
        if (rideStageBeforeHide) { rideStageBeforeHide = null; loadRecent(true); }
      }
    });
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && S.user) loadRecent(true);
    });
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
      /* v84: أُلغي وضع الضيف — بلا جلسة محفوظة تظهر صفحة إنشاء
         الحساب/تسجيل الدخول مباشرة ولا تُفتح الرئيسية أبداً.
         كوكي جلسة صالحة وحدها تدخله حسابه تلقائياً من الخلفية. */
      showStage('stageAuth');
      T.hideBootSplash();
      T.verifyWithRetry('/api/me', null, 2).then((data) => {
        if (data.role === 'passenger' && data.token && !S.token) {
          S.token = data.token;
          S.sessionExpiresAt = data.sessionExpiresAt || null;
          applyUser(data.user || {});
          saveSession();
          enterApp();
        }
      }).catch(() => { /* يبقى في صفحة الدخول حتى يسجّل */ });
    }
  }
  init();
})();
