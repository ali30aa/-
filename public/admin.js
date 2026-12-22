'use strict';
/* وصلني — لوحة التحكم: مراقبة حية، حسابات، تسعير، عروض الإدارة، دعم */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDate, fmtDateTime, icon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, data: null, socket: null, map: null, mapLayer: null,
    nearby: [], walletUser: null, section: 'overview', pricingDirty: false,
    entityCtx: null, entityMap: null, entityMarker: null, banCtx: null,
    report: null, opsDirty: false,
    ratings: null, ratingsLoading: false, ratingsError: '', ratingsKindSig: '',
    appVersions: null, appVersionsLoading: false,
    ratingDrafts: {}, ticketDrafts: {},
    selectedRestaurant: null, selectedStore: null, menuCache: {}, productsCache: {},
    trackRideId: null, trackMap: null, trackLayer: null, trackDriverMarker: null, trackFitted: false,
  };
  const TITLES = {
    overview: 'نظرة عامة حية', rides: 'الرحلات', orders: 'طلبات التوصيل', drivers: 'السائقون',
    passengers: 'الركاب', restaurants: 'المطاعم والقوائم', stores: 'المتاجر والمنتجات', merchants: 'حسابات التجار',
    pricing: 'التسعير', payments: 'الدفع وسوبر كي', sms: 'رسائل التحقق OTP', coupons: 'العروض الترويجية', reports: 'التقارير والتسويات', operations: 'التشغيل والنسخ والمراقبة', actions: 'سجل الإجراءات الإدارية', ratings: 'تقييمات الزبائن', tickets: 'تذاكر الدعم', appversions: 'إصدارات التطبيقات',
  };
  const ACTIVE = ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'];
  const SUBTITLES = {
    overview: 'كل المنصة أمامك لحظة بلحظة — مشاوير وطلبات وسائقون وإيرادات.',
    rides: 'كل المشاوير بحالاتها الحية، مع تشخيص الإسناد عند البحث عن سائق.',
    orders: 'طلبات المطاعم والمتاجر من موافقة التاجر حتى التسليم، مع الإسناد اليدوي للدلفري.',
    drivers: 'السائقون والدلفري والتك تك: مستندات ولوحات ومناطق عمل وتصفير كلمة السر وحظر وإيقاف.',
    passengers: 'الركاب المسجلون ومحافظهم وتصفير كلمة السر لمن نسيها وحظرهم عند الحاجة.',
    merchants: 'حسابات التجار وتصفير كلمة السر ومهلة موافقتهم على الطلبات.',
    restaurants: 'المطاعم المعتمدة وقوائمها وأطباقها وخصوماتها.',
    stores: 'السوبر ماركت والحلويات والخضروات ومنتجاتها ومخزونها.',
    pricing: 'أجور الفئات والتك تك والتوصيل والعمولات وأسعار المناطق.',
    payments: 'بوابة سوبر كي وسجل مدفوعاتها واسترداداتها.',
    sms: 'كود التحقق برقم الهاتف عند التسجيل واستعادة كلمة السر.',
    coupons: 'العروض الترويجية وكوبون أول طلب ومكافأة السائقين الأوائل.',
    reports: 'أرباح المنصة ومستحقات السائقين والتجار وتسوياتهم وسحوبات ماستركارد.',
    operations: 'صحة النظام والنسخ الاحتياطي ومنع الاحتيال والإعدادات العامة والدعم.',
    actions: 'كل إجراء إداري حساس مسجل بوقته وسببه.',
    ratings: 'تقييمات الزبائن الحقيقية وردود الإدارة عليها.',
    tickets: 'محادثات دعم الركاب مع الإدارة حتى الإغلاق.',
    appversions: 'من حدّث تطبيق الأندرويد ومن بعده على إصدار قديم، خصوصاً السائقين والتجار.',
  };
  T.installBackGuard(() => {
    if (S.section && S.section !== 'overview') switchSection('overview');
  });
  const pill = (status) => `<span class="status-pill st-${esc(status)}"><i></i>${T.statusLabel(status)}</span>`;
  const orderPill = (status) => `<span class="status-pill st-${esc(status)}"><i></i>${T.orderStatusLabel(status)}</span>`;

  /* ---------- دخول ---------- */
  async function login(ev) {
    ev.preventDefault();
    const err = $('adminLoginError');
    err.classList.remove('on');
    const btn = $('btnAdminLogin');
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> لحظة…';
    try {
      const data = await api('/api/admin/login', {
        method: 'POST',
        body: { username: $('adminUser').value.trim(), password: $('adminPass').value },
      });
      S.token = data.token;
      session.set('admin', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
      enterApp();
    } catch (e) {
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; btn.innerHTML = old; }
  }
  function logout(callServer = true) {
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('admin');
    S.token = null; S.data = null; S.ratings = null; S.ratingsError = ''; S.appVersions = null;
    S.ratingDrafts = {}; S.ticketDrafts = {};
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    $('appView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
  }
  async function enterApp() {
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    try {
      if (!S.map && typeof L !== 'undefined') {
        S.map = T.initMap('adminMap', [33.3152, 44.3661], 11);
        S.mapLayer = L.layerGroup().addTo(S.map);
        L.control.zoom({ position: 'topright' }).addTo(S.map);
      }
    } catch { S.map = null; S.mapLayer = null; }
    if (S.map) setTimeout(() => { try { S.map.invalidateSize(); } catch { /* خريطة غير جاهزة */ } }, 120);
    else $('mapNote').textContent = 'تعذّر تحميل الخريطة الحية الآن — بقية أقسام اللوحة تعمل، وأعد تحميل الصفحة لاحقاً لاستعادتها.';
    try { connectSocket(); } catch { $('liveDot').className = 'live-dot is-offline'; $('liveNote').textContent = 'غير متصل'; }
    await loadOverview();
  }
  async function loadOverview() {
    try {
      const data = await T.verifyWithRetry('/api/admin/overview', S.token);
      if (data.token) { // استُعيدت من الكوكي
        S.token = data.token;
        session.set('admin', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
      }
      S.data = data.overview || data;
      renderAll();
      if (!S.ratings && !S.ratingsError) loadRatings();
    } catch (e) {
      if (e.status === 401 || e.status === 403) { toast('انتهت جلسة الإدارة، سجّل دخولك مجدداً'); logout(false); }
      else toast('تعذّر الاتصال الآن — جلستك محفوظة، أعد المحاولة بعد لحظات');
    } finally { T.hideBootSplash(); }
  }
  function connectSocket() {
    if (typeof io === 'undefined') throw new Error('socket.io unavailable');
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      $('liveDot').className = 'live-dot is-online'; $('liveNote').textContent = 'مباشر';
    });
    S.socket.on('disconnect', () => { $('liveDot').className = 'live-dot is-offline'; $('liveNote').textContent = 'غير متصل — إعادة محاولة'; });
    /* يصل عند تغيّر المواقع مخنوقاً كل ثانيتين من الخادم */
    S.socket.on('admin:update', (payload) => {
      if (payload && payload.overview) { S.data = payload.overview; renderAll(); }
      else loadOverview();
    });
    S.socket.on('notification:new', () => window.dispatchEvent(new Event('wassalni:notification')));
    S.socket.on('admin:alert', (payload) => {
      if (payload && payload.body) toast(`${payload.title || 'تنبيه تشغيل'}: ${payload.body}`, 7000);
      loadOverview();
    });
    T.onBanned(S.socket, logout);
    let orderReloadTimer = null;
    S.socket.on('order:update', () => {
      clearTimeout(orderReloadTimer);
      orderReloadTimer = setTimeout(loadOverview, 600);
    });
    S.socket.on('drivers:nearby', (payload) => {
      S.nearby = Array.isArray(payload) ? payload : (payload.drivers || []);
      renderMap();
    });
  }

  /* ---------- عرض شامل ---------- */
  function renderAll() {
    if (!S.data) return;
    renderKpis();
    renderChart();
    renderMap();
    renderNewCustomers();
    if (S.trackRideId) updateTrack();
    renderNavCounts();
    /* أثناء فتح نموذج لا نعيد رسم القوائم تحت يد المستخدم حتى لا تضيع
       ضغطة أو اختيار إسناد بسبب تحديث حي كل ثانيتين */
    const modalOpen = document.querySelector('.modal-wrap.on');
    if (modalOpen) return;
    const assignChoice = {};
    document.querySelectorAll('[data-assign-select]').forEach((el) => {
      if (el.value) assignChoice[el.dataset.assignSelect] = el.value;
    });
    renderRecent();
    renderRides();
    renderOrders();
    document.querySelectorAll('[data-assign-select]').forEach((el) => {
      if (assignChoice[el.dataset.assignSelect]) el.value = assignChoice[el.dataset.assignSelect];
    });
    renderDrivers();
    renderPassengers();
    renderRestaurants();
    renderStores();
    renderMerchants();
    renderActions();
    if (!S.pricingDirty) renderPricing();
    renderCoupons();
    renderOperations();
    if (S.section === 'reports') renderReports(); else renderSettlements();
    renderPayments();
    renderSms();
    renderRatings();
    renderTickets();
  }
  function renderNavCounts() {
    if (!S.data) return;
    const d = S.data;
    const active = (d.rides || []).filter((r) => ACTIVE.includes(r.status)).length;
    const pending = (d.drivers || []).filter((x) => T.docStatus(x) === 'pending').length;
    const open = (d.tickets || []).filter((t) => t.status === 'open').length;
    const set = (id, n) => { const el = $(id); el.textContent = fmtNum(n); el.classList.toggle('hidden', !n); };
    set('navActiveRides', active);
    set('navActiveOrders', (d.orders || []).filter((o) => T.ORDER_ACTIVE.includes(o.status)).length);
    set('navPendingDocs', pending);
    set('navOpenTickets', open);
    set('navUnrepliedRatings', (S.ratings || []).filter((r) => !r.adminReply).length);
    set('navPendingMerchant', (d.orders || []).filter((o) => o.status === 'pending_merchant').length);
    set('navIncidents', (d.incidents || []).filter((x) => x.status === 'open').length);
    const bottomCounts = { rides: active, orders: (d.orders || []).filter((o) => T.ORDER_ACTIVE.includes(o.status)).length, drivers: pending };
    document.querySelectorAll('[data-count]').forEach((el) => {
      const n = bottomCounts[el.dataset.count] || 0;
      el.textContent = fmtNum(n); el.classList.toggle('hidden', !n);
    });
    const k = d.kpis || {};
    $('adminHeroChips').innerHTML = [
      ['wheel', `${fmtNum(k.driversOnline ?? 0)} سائق متصل`],
      ['car', `${fmtNum(active)} مشوار نشط`],
      ['bag', `${fmtNum(bottomCounts.orders)} طلب توصيل نشط`],
      ['cash', `إيراد اليوم ${fmt((k.revenueToday || 0) + (k.deliveryRevenueToday || 0))}`],
    ].map(([ic, tx]) => `<span>${icon(ic)}${esc(tx)}</span>`).join('');
    renderAttention();
    const openIncidents = (d.incidents || []).filter((x) => x.status === 'open');
    const expiringDocs = (d.drivers || []).flatMap((x) => (x.documentWarnings || [])
      .filter((w) => w.expired || w.daysLeft <= 7));
    $('overviewOpsNote').innerHTML = openIncidents.length || expiringDocs.length
      ? `<div class="banner banner-danger" style="margin:0">${icon('alert')}<div>
          ${openIncidents.length ? `<b>${fmtNum(openIncidents.length)} حادثة تشغيل مفتوحة</b> ${esc(openIncidents[0].message)}<br>` : ''}
          ${expiringDocs.length ? `<b>${fmtNum(expiringDocs.length)} مستند سائق منتهٍ أو ينتهي خلال أسبوع</b> راجع قسم التشغيل والنسخ والمراقبة.` : ''}
          </div></div>`
      : `<div class="banner banner-info" style="margin:0">${icon('shield')}<div><b>التشغيل سليم</b>لا حوادث مفتوحة ولا مستندات سائقين منتهية أو قريبة الانتهاء.</div></div>`;
    $('overviewTicketsNote').innerHTML = open
      ? `<div class="banner banner-warn" style="margin:0">${icon('headset')}<div><b>${fmtNum(open)} ${open === 1 ? 'تذكرة دعم مفتوحة' : 'تذاكر دعم مفتوحة'}</b>راجعها من قسم تذاكر الدعم.</div></div>`
      : `<div class="banner banner-info" style="margin:0">${icon('check')}<div><b>لا تذاكر دعم مفتوحة</b>كل رسائل الركاب معالجة حالياً.</div></div>`;
  }
  function renderAttention() {
    if (!S.data) return;
    const d = S.data;
    const items = [];
    const pendingMerchant = (d.orders || []).filter((o) => o.status === 'pending_merchant').length;
    if (pendingMerchant) items.push(['clock', 'gold', `${fmtNum(pendingMerchant)} طلب بانتظار موافقة التاجر`, 'تدخّل من طلبات التوصيل إن تأخر الرد', 'orders']);
    const searching = (d.rides || []).filter((r) => r.status === 'searching').length;
    if (searching) items.push(['search', 'pink', `${fmtNum(searching)} مشوار يبحث عن سائق الآن`, 'راجع تشخيص الإسناد في الرحلات', 'rides']);
    const readyNoDriver = (d.orders || []).filter((o) => o.status === 'ready' && !o.driverId).length;
    if (readyNoDriver) items.push(['bag', 'pink', `${fmtNum(readyNoDriver)} طلب جاهز بلا دلفري`, 'أسنده يدوياً لسائق دراجة من الطلبات', 'orders']);
    const pendingDocs = (d.drivers || []).filter((x) => T.docStatus(x) === 'pending').length;
    if (pendingDocs) items.push(['doc', 'blue', `${fmtNum(pendingDocs)} سائق مستنداته قيد المراجعة`, 'اعتمدها أو ارفضها من قسم السائقين', 'drivers']);
    const pendingStores = [...(d.restaurants || []), ...(d.stores || [])].filter((x) => x.approvalStatus === 'pending').length;
    if (pendingStores) items.push(['store', 'violet', `${fmtNum(pendingStores)} محل بانتظار موافقة الإدارة`, 'لن يظهر للزبائن قبل اعتمادك', 'stores']);
    const unreplied = (S.ratings || []).filter((r) => !r.adminReply).length;
    if (unreplied) items.push(['star', 'gold', `${fmtNum(unreplied)} تقييم بلا رد`, 'ردّك يصل الزبون صاحب التقييم', 'ratings']);
    const payouts = (d.payoutRequests || []).filter((x) => x.status === 'pending').length;
    if (payouts) items.push(['card', 'teal', `${fmtNum(payouts)} طلب سحب ماستركارد بانتظار التأكيد`, 'حوّل ثم أكّد من التقارير والتسويات', 'reports']);
    $('attentionNote').textContent = items.length ? `${fmtNum(items.length)} بند يحتاج قرارك` : 'لا شيء عاجل';
    $('attentionList').innerHTML = items.length ? items.map(([ic, tone, title, sub, go]) => `
      <button type="button" class="admin-attn-row" data-goto="${go}">
        <span class="admin-attn-ic tone-${tone}">${icon(ic)}</span>
        <span class="admin-attn-main"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
        <span class="admin-attn-go">فتح ←</span>
      </button>`).join('')
      : `<div class="admin-attn-clear">${icon('check')}<div><b>كل شيء تحت السيطرة</b><span>لا طلبات عالقة ولا مستندات أو محلات بانتظار قرارك الآن.</span></div></div>`;
    document.querySelectorAll('#attentionList [data-goto]').forEach((el) =>
      el.addEventListener('click', () => switchSection(el.dataset.goto)));
  }
  /* v134 نموذج 1: رسوم صغيرة من بيانات آخر 7 أيام الحقيقية فقط؛
     إن لم يوجد نشاط تُرسم قاعدة فارغة صادقة بلا أرقام مخترعة. */
  function sparkLine(values, color, fill) {
    const v = values.map((x) => Number(x) || 0);
    const max = Math.max(1, ...v);
    const pts = v.map((x, i) => [4 + i * (92 / Math.max(1, v.length - 1)), 34 - (x / max) * 28]);
    const line = pts.map((p) => p.map((n) => n.toFixed(1)).join(',')).join(' ');
    const area = fill ? `<polygon points="4,38 ${line} 96,38" fill="${fill}"/>` : '';
    const last = pts[pts.length - 1] || [96, 34];
    return `<svg class="adm-spark" viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">${area}<polyline points="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${color}"/></svg>`;
  }
  function sparkBars(values) {
    const v = values.map((x) => Number(x) || 0);
    const max = Math.max(1, ...v);
    return `<span class="adm-bars" aria-hidden="true">${v.map((x, i) =>
      `<i class="${i === v.length - 1 ? 'today' : ''}" style="height:${Math.max(8, x / max * 100)}%"></i>`).join('')}</span>`;
  }
  function deltaPill(today, yesterday) {
    const t = Number(today) || 0; const y = Number(yesterday) || 0;
    if (!t && !y) return '<span class="adm-delta is-flat">لا نشاط بعد</span>';
    if (!y) return '<span class="adm-delta is-up">جديد اليوم</span>';
    const pct = Math.round((t - y) / y * 1000) / 10;
    if (!pct) return '<span class="adm-delta is-flat">مثل أمس</span>';
    return `<span class="adm-delta ${pct > 0 ? 'is-up' : 'is-down'}">${pct > 0 ? '▲' : '▼'} ${fmtNum(Math.abs(pct))}٪ عن أمس</span>`;
  }
  function renderKpis() {
    if (!S.data) return;
    const k = S.data.kpis || {};
    const daily = S.data.daily || [];
    const series = (fn) => daily.map(fn);
    const yday = daily.length > 1 ? daily[daily.length - 2] : {};
    const revenue = (k.revenueToday || 0) + (k.deliveryRevenueToday || 0);
    const cards = [
      { ic: 'cash', lbl: 'الإيرادات اليوم', val: fmtNum(revenue) + ' <small>د.ع</small>', tone: 'gold', go: 'reports',
        delta: deltaPill(revenue, (yday.revenue || 0) + (yday.deliveryRevenue || 0)),
        chart: sparkLine(series((d) => (d.revenue || 0) + (d.deliveryRevenue || 0)), '#d99a16', 'rgba(245,168,0,.18)'),
        sub: `مشاوير ${fmt(k.revenueToday || 0)} + توصيل ${fmt(k.deliveryRevenueToday || 0)}` },
      { ic: 'bag', lbl: 'الطلبات', val: fmtNum(k.ordersToday || 0), tone: 'blue', go: 'orders',
        delta: deltaPill(k.ordersToday || 0, yday.orders || 0),
        chart: sparkBars(series((d) => d.orders || 0)),
        sub: `${fmtNum(k.activeOrders ?? 0)} طلب نشط الآن` },
      { ic: 'car', lbl: 'الرحلات', val: fmtNum(k.ridesToday || 0), tone: 'gold', go: 'rides',
        delta: deltaPill(k.ridesToday || 0, yday.rides || 0),
        chart: sparkLine(series((d) => d.rides || 0), '#16307a', ''),
        sub: `${fmtNum(k.activeRides ?? 0)} مشوار نشط الآن` },
      { ic: 'users', lbl: 'المستخدمون', val: fmtNum(k.usersTotal ?? ((S.data.passengers || []).length + (S.data.drivers || []).length + (S.data.merchants || []).length)), tone: 'lilac', go: 'passengers',
        delta: deltaPill((daily[daily.length - 1] || {}).users || 0, yday.users || 0),
        chart: sparkLine(series((d) => d.users || 0), '#2451c9', 'rgba(36,81,201,.16)'),
        sub: `${fmtNum(k.passengers ?? (S.data.passengers || []).length)} راكب • ${fmtNum(k.driversTotal ?? (S.data.drivers || []).length)} سائق • ${fmtNum((S.data.merchants || []).length)} تاجر` },
    ];
    $('kpiGrid').innerHTML = cards.map((c) => `
      <button type="button" class="kpi adm-kpi tone-${c.tone}" data-goto="${c.go}">
        <span class="adm-kpi-top"><span class="kpi-ic">${icon(c.ic)}</span><span class="kpi-lbl">${c.lbl}</span></span>
        <span class="kpi-val">${c.val}</span>
        ${c.delta}
        ${c.chart}
        <span class="kpi-sub">${esc(c.sub)}</span>
      </button>`).join('');
    const extra = [
      ['wallet', 'عمولة المنصة اليوم', fmt(k.commissionToday || 0), 'teal', 'reports', `إجمالي الإيرادات ${fmt(k.revenueTotal || 0)}`],
      ['wheel', 'سائقون متصلون الآن', fmtNum(k.driversOnline ?? S.nearby.length), 'navy', 'drivers', `من أصل ${fmtNum(k.driversTotal ?? (S.data.drivers || []).length)} سائق مسجل`],
      ['store', 'محلات على المنصة', fmtNum((S.data.restaurants || []).length + (S.data.stores || []).length), 'teal', 'stores', `${fmtNum((S.data.restaurants || []).length)} مطعم • ${fmtNum((S.data.stores || []).length)} متجر`],
      ['users', 'زبائن جدد اليوم', fmtNum((S.data.newCustomersToday || {}).count ?? k.newCustomersToday ?? 0), 'lilac', 'passengers', 'مسجلون اليوم بتوقيت بغداد'],
      ['headset', 'تذاكر دعم مفتوحة', fmtNum(k.openTickets ?? (S.data.tickets || []).filter((t) => t.status === 'open').length), 'gold', 'tickets', 'اضغط للرد على الركاب'],
    ];
    $('kpiExtraGrid').innerHTML = extra.map(([ic, lbl, val, tone, go, sub]) => `
      <button type="button" class="kpi tone-${tone}" data-goto="${go}">
        <span class="kpi-ic">${icon(ic)}</span>
        <span class="kpi-val">${val}</span><span class="kpi-lbl">${lbl}</span>
        <span class="kpi-sub">${esc(sub)}</span>
      </button>`).join('');
    document.querySelectorAll('#kpiGrid [data-goto], #kpiExtraGrid [data-goto]').forEach((el) =>
      el.addEventListener('click', () => switchSection(el.dataset.goto)));
  }
  function renderChart() {
    if (!S.data) return;
    const daily = S.data.daily || [];
    if (!daily.length) {
      $('chartTotal').textContent = '';
      $('chartDaily').innerHTML = T.emptyState('chart', 'لا بيانات بعد', 'ستظهر إيرادات الأيام عند اكتمال أول رحلات.');
      return;
    }
    const max = Math.max(1, ...daily.map((d) => d.revenue || 0));
    $('chartTotal').textContent = `المجموع ${fmt(daily.reduce((sum, d) => sum + (d.revenue || 0), 0))}`;
    $('chartDaily').innerHTML = `<div class="bars" style="height:170px">${daily.map((d, i) => `
      <div class="bar-col"><span class="bar-val">${d.revenue ? fmtNum(d.revenue) : ''}</span>
      <div class="bar ${i === daily.length - 1 ? 'today' : ''}" style="height:${Math.max(3, (d.revenue || 0) / max * 82)}%"></div>
      <span class="bar-lbl">${esc(d.day || '')}<br>${fmtNum(d.rides || 0)} رحلة</span></div>`).join('')}</div>`;
  }
  function renderMap() {
    if (!S.map || !S.mapLayer || typeof L === 'undefined') return;
    S.mapLayer.clearLayers();
    const drivers = S.nearby.length ? S.nearby
      : (S.data?.drivers || []).filter((d) => d.status === 'online');
    const bounds = [];
    drivers.forEach((d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      L.marker([d.lat, d.lng], { icon: T.driverMapIcon(true, d) })
        .bindPopup(`<b>${esc(d.name || 'سائق')}</b><br>${esc(T.CATEGORIES[d.category]?.name || '')}${d.plate ? ' • ' + esc(d.plate) : ''}`)
        .addTo(S.mapLayer);
      bounds.push([d.lat, d.lng]);
    });
    const active = (S.data?.rides || []).filter((r) => ACTIVE.includes(r.status));
    active.forEach((r) => {
      if (r.from) {
        L.marker([r.from.lat, r.from.lng], { icon: T.originIcon() })
          .bindPopup(`<b>انطلاق:</b> ${esc(r.from.name)}<br>${esc(r.passengerName || '')} ← ${esc(r.to?.name || '')}`)
          .addTo(S.mapLayer);
        bounds.push([r.from.lat, r.from.lng]);
      }
      if (r.to) {
        L.marker([r.to.lat, r.to.lng], { icon: T.destIcon() })
          .bindPopup(`<b>وجهة:</b> ${esc(r.to.name)}`)
          .addTo(S.mapLayer);
      }
      if (r.to2) {
        L.marker([r.to2.lat, r.to2.lng], { icon: T.dest2Icon() })
          .bindPopup(`<b>مقصد ثانٍ:</b> ${esc(r.to2.name)}`)
          .addTo(S.mapLayer);
        bounds.push([r.to2.lat, r.to2.lng]);
      }
      if (r.from && r.to) {
        const pts = [[r.from.lat, r.from.lng], [r.to.lat, r.to.lng]];
        if (r.to2) pts.push([r.to2.lat, r.to2.lng]);
        if (r.roundTrip) pts.push([r.from.lat, r.from.lng]);
        T.gradientRouteLayer(pts, { estimated: true }).addTo(S.mapLayer);
      }
    });
    const activeOrders = (S.data?.orders || []).filter((o) => T.ORDER_ACTIVE.includes(o.status));
    activeOrders.forEach((o) => {
      if (typeof o.sourceLat === 'number' && typeof o.sourceLng === 'number') {
        L.marker([o.sourceLat, o.sourceLng], { icon: T.originIcon() })
          .bindPopup(`<b>طلب توصيل:</b> ${esc(o.sourceName || 'محل')}<br>${esc(T.orderStatusLabel(o.status))} • ${fmt(o.total)}`)
          .addTo(S.mapLayer);
        bounds.push([o.sourceLat, o.sourceLng]);
      }
      if (typeof o.deliveryLat === 'number' && typeof o.deliveryLng === 'number') {
        L.marker([o.deliveryLat, o.deliveryLng], { icon: T.destIcon() })
          .bindPopup(`<b>تسليم طلب:</b> ${esc(o.passengerName || 'زبون')}<br>${esc(o.deliveryAddress || '')}`)
          .addTo(S.mapLayer);
        bounds.push([o.deliveryLat, o.deliveryLng]);
      }
      if (typeof o.sourceLat === 'number' && typeof o.deliveryLat === 'number') {
        L.polyline([[o.sourceLat, o.sourceLng], [o.deliveryLat, o.deliveryLng]],
          { color: '#b54708', weight: 3, opacity: .5, dashArray: '2 8' }).addTo(S.mapLayer);
      }
    });
    const allDrivers = S.data?.drivers || [];
    const busyIds = new Set([
      ...active.map((r) => r.driverId || (r.driver && r.driver.id)),
      ...activeOrders.map((o) => o.driverId),
    ].filter(Boolean));
    const onlineCount = allDrivers.filter((d) => d.status === 'online').length;
    const inTrip = allDrivers.filter((d) => busyIds.has(d.id)).length;
    $('mapAvail').textContent = fmtNum(Math.max(0, onlineCount - inTrip));
    $('mapInTrip').textContent = fmtNum(inTrip);
    $('mapOffline').textContent = fmtNum(Math.max(0, allDrivers.length - onlineCount));
    $('mapSub').textContent = onlineCount
      ? `${fmtNum(onlineCount)} سائق متصل الآن`
      : 'لا سائقين متصلين الآن';
    const inProgress = activeOrders.length + active.length;
    $('mapActivePill').innerHTML = `<i></i>${inProgress
      ? `${fmtNum(inProgress)} طلب قيد التنفيذ` : 'لا طلبات قيد التنفيذ'}`;
    $('mapNote').textContent = drivers.length || active.length || activeOrders.length
      ? `${fmtNum(drivers.length)} سائق متصل الآن • ${fmtNum(active.length)} مشوار نشط • ${fmtNum(activeOrders.length)} طلب توصيل نشط — تتحدث الخريطة لحظياً مع الحركة.`
      : 'لا سائقين متصلين ولا مشاوير أو طلبات نشطة حالياً — ستظهر هنا فور بدء الحركة.';
    if (bounds.length > 1 && S.section === 'overview') {
      S.map.fitBounds(L.latLngBounds(bounds).pad(0.25), { animate: true });
    }
  }
  function dispatchNote(x) {
    const d = x && x.dispatch;
    if (!d) return '';
    const ex = Object.entries(d.excluded || {}).map(([k, v]) => `${k}: ${fmtNum(v)}`).join(' • ');
    return `<br><span class="cell-sub">${d.offeredTo ? 'العرض عند سائق الآن'
      : `مرشحون الآن: ${fmtNum(d.candidates)}`}${ex ? ` — مستبعدون (${esc(ex)})` : ''}</span>`;
  }
  function rideRow(r, full) {
    return `<tr>
      <td class="num">${fmtDateTime(r.createdAt)}</td>
      <td><span class="cell-main">${esc(r.passengerName || '—')}</span>${r.phone ? `<br><span class="cell-sub num">${esc(r.phone)}</span>` : ''}</td>
      <td>${esc(r.driverName || (r.driver && r.driver.name) || '—')}</td>
      <td><span class="cell-main">${esc(r.from?.name || '—')}</span><br><span class="cell-sub">← ${esc(r.to?.name || '—')}${r.to2 ? '<br>← مقصد ثانٍ: ' + esc(r.to2.name || '') : ''}${r.roundTrip ? '<br>مرجع — رجوع لنقطة الانطلاق' : ''}${r.status === 'in_progress' && (r.to2 || r.roundTrip) ? '<br><b>المرحلة الحالية: ' + ((Number(r.stopStage) || 0) === 0 ? 'إلى المقصد الأول' : (Number(r.stopStage) || 0) === 1 && r.to2 ? 'إلى المقصد الثاني' : 'مرجع لنقطة الانطلاق') + '</b>' : ''}</span></td>
      <td>${T.CATEGORIES[r.category]?.name || esc(r.category || '—')}${(() => { const o = r.options || {};
        const ol = [o.quiet ? 'سائق صامت' : null, o.ac ? 'تكييف' : null].filter(Boolean).join(' • ');
        const wl = r.stopPause && r.stopPause.totalFee > 0 ? `توقف ${fmt(r.stopPause.totalFee)}` : '';
        return (ol || wl) ? `<br><span class="cell-sub">${esc([ol, wl].filter(Boolean).join(' • '))}</span>` : ''; })()}</td>
      ${full ? `<td class="num">${fmtKm(r.distanceKm)}</td>` : ''}
      <td class="num"><b>${fmt(r.total)}</b></td>
      ${full ? `<td class="num">${r.commission ? fmt(r.commission) : '—'}</td>
      <td>${T.paymentLabel(r.payment)}</td>` : ''}
      <td>${pill(r.status)}${dispatchNote(r)}${ACTIVE.includes(r.status) ? `<br><button type="button" class="btn-track-ride" data-track-ride="${esc(r.id)}">تتبع مباشر</button>` : ''}</td>
    </tr>`;
  }

  /* v169 زبائن جدد اليوم: عدد وقائمة حقيقية بتوقيت بغداد */
  function renderNewCustomers() {
    const box = $('newCustomersList'); if (!box || !S.data) return;
    const nc = S.data.newCustomersToday || { count: 0, list: [] };
    const list = nc.list || [];
    $('newCustomersCount').textContent = `${fmtNum(nc.count ?? list.length)} زبون اليوم`;
    box.innerHTML = list.length ? list.map((u) => `
      <div class="new-cust-row"><span><b>${esc(u.name || 'زبون')}</b>${u.phone ? ` <span class="num muted">${esc(u.phone)}</span>` : ''}</span>
      <span class="muted num">${esc(new Date(u.createdAt).toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Baghdad' }))}</span></div>`).join('')
      : T.emptyState('users', 'لا زبائن جدد اليوم بعد', 'من يسجل اليوم بتوقيت بغداد يظهر هنا فوراً.');
  }
  /* v169 تتبع رحلة مباشر: خريطة حية تتحدث مع admin:update بلا إعادة تحميل */
  function trackStageLabel(r) {
    if (r.status !== 'in_progress') return T.statusLabel(r.status);
    const st = Number(r.stopStage) || 0;
    if (st === 0) return 'جارية — إلى المقصد الأول';
    if (st === 1 && r.to2) return 'جارية — إلى المقصد الثاني';
    return 'جارية — مرجع لنقطة الانطلاق';
  }
  function openTrack(rideId) {
    S.trackRideId = rideId; S.trackFitted = false;
    $('trackModal').classList.add('on');
    if (!S.trackMap && typeof L !== 'undefined') {
      try {
        S.trackMap = T.initMap('trackMap', [33.3152, 44.3661], 12);
        S.trackLayer = L.layerGroup().addTo(S.trackMap);
      } catch { S.trackMap = null; }
    }
    setTimeout(() => { try { S.trackMap && S.trackMap.invalidateSize(); } catch {} updateTrack(); }, 80);
    updateTrack();
  }
  function closeTrack() {
    S.trackRideId = null;
    $('trackModal').classList.remove('on');
  }
  function updateTrack() {
    if (!S.trackRideId || !S.data) return;
    const r = (S.data.rides || []).find((x) => x.id === S.trackRideId);
    const info = $('trackInfo');
    if (!r) { info.innerHTML = 'انتهت هذه الرحلة أو لم تعد ضمن القائمة الحية.'; return; }
    const drv = (S.data.drivers || []).find((d) => d.id === (r.driverId || (r.driver && r.driver.id)))
      || (S.nearby || []).find((d) => d.id === r.driverId) || null;
    const driverName = r.driverName || (r.driver && r.driver.name) || (drv && drv.name) || 'لا سائق بعد';
    $('trackSub').textContent = `${trackStageLabel(r)} • الأجرة ${fmt(r.total)}`;
    info.innerHTML = `
      <div><b>الزبون:</b> ${esc(r.passengerName || '—')}${r.phone ? ` <span class="num">${esc(r.phone)}</span>` : ''}</div>
      <div><b>السائق:</b> ${esc(driverName)}${drv && drv.plate ? ` • <span class="num">${esc(drv.plate)}</span>` : ''}</div>
      <div><b>الانطلاق:</b> ${esc(r.from?.name || '—')} ← <b>المقصد:</b> ${esc(r.to?.name || '—')}${r.to2 ? ` ← <b>المقصد الثاني:</b> ${esc(r.to2.name || '')}` : ''}${r.roundTrip ? ' ← مرجع' : ''}</div>
      <div><b>المرحلة:</b> ${esc(trackStageLabel(r))} • <b>الأجرة:</b> ${fmt(r.total)}${r.etaMin != null ? ` • الوصول المتوقع ${fmtNum(r.etaMin)} دقيقة` : ''}</div>
      ${drv && typeof drv.lat === 'number' ? '' : '<div class="muted">موقع السائق غير متاح الآن — يظهر فور وصوله.</div>'}`;
    if (!S.trackMap || !S.trackLayer || typeof L === 'undefined') return;
    S.trackLayer.clearLayers(); S.trackDriverMarker = null;
    const bounds = [];
    const pts = [];
    if (r.from) { L.marker([r.from.lat, r.from.lng], { icon: T.originIcon() }).bindPopup(`<b>انطلاق:</b> ${esc(r.from.name)}`).addTo(S.trackLayer); pts.push([r.from.lat, r.from.lng]); bounds.push(pts[pts.length-1]); }
    if (r.to) { L.marker([r.to.lat, r.to.lng], { icon: T.destIcon() }).bindPopup(`<b>مقصد:</b> ${esc(r.to.name)}`).addTo(S.trackLayer); pts.push([r.to.lat, r.to.lng]); bounds.push(pts[pts.length-1]); }
    if (r.to2) { L.marker([r.to2.lat, r.to2.lng], { icon: T.dest2Icon() }).bindPopup(`<b>مقصد ثانٍ:</b> ${esc(r.to2.name)}`).addTo(S.trackLayer); pts.push([r.to2.lat, r.to2.lng]); bounds.push(pts[pts.length-1]); }
    if (r.roundTrip && r.from) pts.push([r.from.lat, r.from.lng]);
    if (pts.length > 1) T.gradientRouteLayer(pts, { estimated: true }).addTo(S.trackLayer);
    if (drv && typeof drv.lat === 'number' && typeof drv.lng === 'number') {
      S.trackDriverMarker = L.marker([drv.lat, drv.lng], { icon: T.driverMapIcon(true, drv) })
        .bindPopup(`<b>${esc(driverName)}</b>`).addTo(S.trackLayer);
      bounds.push([drv.lat, drv.lng]);
      if (!S.trackFitted && bounds.length > 1) { S.trackMap.fitBounds(L.latLngBounds(bounds).pad(0.25)); S.trackFitted = true; }
      else if (S.trackFitted) S.trackMap.panTo([drv.lat, drv.lng], { animate: true });
    } else if (!S.trackFitted && bounds.length > 1) {
      S.trackMap.fitBounds(L.latLngBounds(bounds).pad(0.25)); S.trackFitted = true;
    }
  }
  function renderRecent() {
    if (!S.data) return;
    const rides = (S.data.rides || []).slice(0, 8);
    $('recentRides').innerHTML = rides.map((r) => rideRow(r, false)).join('');
    $('recentEmpty').innerHTML = rides.length ? ''
      : T.emptyState('list', 'لا رحلات بعد', 'أول طلبات الركاب ستظهر هنا فور وصولها.');
  }
  function renderRides() {
    if (!S.data) return;
    const q = $('ridesSearch').value.trim();
    const f = $('ridesFilter').value;
    const rides = (S.data.rides || []).filter((r) => {
      if (f && r.status !== f) return false;
      if (!q) return true;
      return [r.passengerName, r.driverName, r.from?.name, r.to?.name, r.phone]
        .some((v) => v && String(v).includes(q));
    });
    $('ridesTableBody').innerHTML = rides.map((r) => rideRow(r, true)).join('');
    $('ridesEmpty').innerHTML = rides.length ? ''
      : T.emptyState('search', 'لا رحلات مطابقة', 'غيّر كلمة البحث أو تصفية الحالة.');
  }
  function bannedBadge(u) {
    return u && u.banned
      ? `<span class="badge badge-banned">${icon('ban')}محظور</span>${u.banReason ? `<br><span class="cell-sub">${esc(u.banReason)}</span>` : ''}`
      : '';
  }

  /* ---------- تصفير كلمة السر من الإدارة (زبون/سائق/تاجر) ---------- */
  function openPasswordResetForm(targetType, targetId, name, phone) {
    const who = targetType === 'driver' ? 'السائق' : targetType === 'merchant' ? 'التاجر' : 'الزبون';
    openEntityForm({
      title: `تصفير كلمة سر ${who}`,
      sub: `عيّن كلمة سر جديدة لـ«${name || who}»${phone ? ` (${phone})` : ''} وأعطها له ليدخل بها. عند التنفيذ تُلغى كل جلساته القديمة فوراً ويُسجَّل خروجه من أجهزته.`,
      saveLabel: 'تصفير كلمة السر',
      fields: [
        { key: 'newPassword', label: 'كلمة السر الجديدة', type: 'password', required: true, placeholder: '٦ أحرف على الأقل' },
        { key: 'confirmPassword', label: 'تأكيد كلمة السر الجديدة', type: 'password', required: true, placeholder: 'أعد كتابتها كما هي' },
      ],
      values: { newPassword: '', confirmPassword: '' },
      onSave: async (v) => {
        if (v.newPassword.length < 6) throw new Error('كلمة السر الجديدة قصيرة، يجب أن تكون ٦ أحرف على الأقل');
        if (v.newPassword !== v.confirmPassword) throw new Error('تأكيد كلمة السر لا يطابق كلمة السر الجديدة');
        const ok = await T.confirmDialog(
          `تأكيد تصفير كلمة سر ${who} «${name || ''}»؟\nستُلغى كل جلساته القديمة فوراً، ولن يدخل إلا بكلمة السر الجديدة التي تعطيها له.`,
          { title: 'تصفير كلمة السر', confirmText: 'نعم، صفّرها', danger: true });
        if (!ok) throw new Error('لم يُنفَّذ التصفير — راجع كلمة السر ثم اضغط «تصفير كلمة السر» للتأكيد');
        await api('/api/admin/reset-password', {
          method: 'POST', token: S.token,
          body: { targetType, targetId, newPassword: v.newPassword },
        });
        toast(`صُفّرت كلمة سر ${who} وأُلغيت جلساته القديمة — أعطه كلمة السر الجديدة ليدخل بها`, 6000);
        loadOverview();
      },
    });
  }
  function bindPasswordResetButtons(root) {
    root.querySelectorAll('[data-password-reset]').forEach((el) => {
      el.addEventListener('click', () => openPasswordResetForm(
        el.dataset.passwordReset, el.dataset.id, el.dataset.name || '', el.dataset.phone || ''));
    });
  }
  function renderDrivers() {
    if (!S.data) return;
    const q = $('driversSearch').value.trim();
    const f = $('driversFilter').value;
    const vf = $('driversVehicleFilter').value;
    const cf = ($('driversClassFilter') || {}).value || '';
    const drivers = (S.data.drivers || []).filter((d) => {
      const docs = T.docStatus(d);
      if (cf && (T.driverClassOf ? T.driverClassOf(d) : d.driverClass) !== cf) return false;
      if (vf === 'intercity-car' ? (d.driverClass !== 'intercity') : vf && (d.vehicleType || 'car') !== vf) return false;
      if (f === 'online' && d.status !== 'online') return false;
      if (f === 'suspended' && !(d.suspended || d.status === 'suspended')) return false;
      if (f === 'banned' && !d.banned) return false;
      if (['pending', 'approved', 'rejected'].includes(f) && docs !== f) return false;
      if (!q) return true;
      return [d.name, d.phone, d.plate, d.car, d.city, d.workArea && d.workArea.governorate, d.workArea && d.workArea.district].some((v) => v && String(v).includes(q));
    });
    $('driversTableBody').innerHTML = drivers.map((d) => {
      const docs = d.documents || {};
      const docStatus = T.docStatus(d);
      const suspended = Boolean(d.suspended || d.status === 'suspended');
      const bike = d.vehicleType === 'motorbike';
      return `<tr class="${d.banned ? 'banned-row' : ''}">
        <td><span style="display:inline-flex;vertical-align:middle;margin-inline-end:8px">${T.driverAvatarHtml(d)}</span><span class="cell-main">${esc(d.name || '—')}</span> ${bannedBadge(d)}
          <br><span class="cell-sub num">${esc(d.phone || '')}</span>
          ${(d.workArea && (d.workArea.governorate || d.workArea.district)) ? `<br><span class="cell-sub">${icon('pin')}${esc([d.workArea.governorate, d.workArea.district].filter(Boolean).join(' — '))}</span>` : d.city ? `<br><span class="cell-sub">${esc(d.city)}</span>` : ''}</td>
        <td><span class="vehicle-badge">${icon(bike ? 'bike' : 'car')}${T.vehicleLabel(d)}</span>
          <br>${esc([d.car, d.color].filter(Boolean).join(' • ') || '—')}
          <br>${T.plateHtml(d.plate, d.vehicleType) || '<span class="cell-sub" style="color:var(--danger,#c0392b)">لوحة ناقصة</span>'}</td>
        <td><span class="vehicle-badge">${esc(T.driverClassLabel ? T.driverClassLabel(d) : (d.driverClassLabel || '—'))}</span>
          <br><span class="cell-sub">${T.CATEGORIES[d.category]?.name || esc(d.category || '—')}${d.driverClass === 'intercity' ? ' • خط ثابت كراج ← كراج' : ''}</span></td>
        <td>${T.ratingText(d.rating)}</td>
        <td>${pill(docStatus)}
          <br><span class="cell-sub num">إجازة: ${esc(docs.licenseNumber || d.licenseNumber || 'لم تُرسل')}${docs.licenseExpiry ? ` • تنتهي ${esc(docs.licenseExpiry)}` : ''}</span>
          <br><span class="cell-sub num">سنوية: ${esc(docs.registrationNumber || d.registrationNumber || 'لم تُرسل')}${docs.registrationExpiry ? ` • تنتهي ${esc(docs.registrationExpiry)}` : ''}</span>
          ${(d.documentWarnings || []).filter((w) => w.expired || w.daysLeft <= 7).map((w) => `<br><span class="cell-sub" style="color:var(--danger,#c0392b)">${w.expired ? `انتهت ${esc(w.label)}` : `${esc(w.label)} تنتهي بعد ${fmtNum(w.daysLeft)} يوم`}</span>`).join('')}</td>
        <td>${d.banned ? pill('banned') : suspended ? pill('suspended') : pill(d.status || 'offline')}
          <br><span class="cell-sub">${d.canReceive ? 'قابل لاستقبال الطلبات'
            : esc((d.receiveBlockers || []).join(' • ') || 'غير قابل لاستقبال الطلبات')}</span></td>
        <td><div class="row-actions">
          <button class="mini-act" type="button" data-driver-edit="${esc(d.id)}">${icon('edit')}تعديل</button>
          <button class="mini-act warn" type="button" data-password-reset="driver" data-id="${esc(d.id)}" data-name="${esc(d.name || '')}" data-phone="${esc(d.phone || '')}">${icon('lock')}تصفير كلمة السر</button>
          ${docStatus !== 'approved' ? `<button class="mini-act" type="button" data-driver-act="approve-docs" data-id="${esc(d.id)}">${icon('check')}اعتماد المستندات</button>` : ''}
          ${docStatus === 'pending' ? `<button class="mini-act danger" type="button" data-driver-act="reject-docs" data-id="${esc(d.id)}">${icon('x')}رفض المستندات</button>` : ''}
          ${suspended
            ? `<button class="mini-act" type="button" data-driver-act="activate" data-id="${esc(d.id)}">${icon('power')}تفعيل الحساب</button>`
            : `<button class="mini-act warn" type="button" data-driver-act="suspend" data-id="${esc(d.id)}">${icon('ban')}إيقاف الحساب</button>`}
          ${d.banned
            ? `<button class="mini-act" type="button" data-unban="driver" data-id="${esc(d.id)}" data-name="${esc(d.name || '')}">${icon('check')}رفع الحظر</button>`
            : `<button class="mini-act danger" type="button" data-ban="driver" data-id="${esc(d.id)}" data-name="${esc(d.name || '')}">${icon('ban')}حظر السائق</button>`}
        </div></td>
      </tr>`;
    }).join('');
    $('driversEmpty').innerHTML = drivers.length ? ''
      : T.emptyState('wheel', 'لا سائقون مطابقون', 'سجّل أول سائق من زر «+ إضافة سائق» أعلاه أو غيّر البحث والتصفية.');
    $('driversTableBody').querySelectorAll('[data-driver-act]').forEach((el) => {
      el.addEventListener('click', () => driverAction(el.dataset.id, el.dataset.driverAct));
    });
    $('driversTableBody').querySelectorAll('[data-driver-edit]').forEach((el) => {
      el.addEventListener('click', () => {
        const d = (S.data.drivers || []).find((x) => x.id === el.dataset.driverEdit);
        if (d) openDriverForm(d);
      });
    });
    bindPasswordResetButtons($('driversTableBody'));
    bindBanButtons($('driversTableBody'));
  }
  async function driverAction(driverId, action) {
    const labels = {
      'approve-docs': 'اعتماد مستندات هذا السائق؟ سيستطيع الاتصال واستقبال الطلبات.',
      'reject-docs': 'رفض مستندات هذا السائق؟ سيُطلب منه إعادة إرسال الأرقام.',
      suspend: 'إيقاف حساب هذا السائق؟ لن يستطيع الاتصال أو استقبال الطلبات.',
      activate: 'تفعيل حساب هذا السائق من جديد؟',
    };
    if (!await T.confirmDialog(labels[action] || 'تنفيذ هذا الإجراء؟')) return;
    try {
      await api('/api/admin/driver-status', { method: 'POST', body: { driverId, action }, token: S.token });
      toast('تم تنفيذ الإجراء');
      loadOverview();
    } catch (e) { toast(e.message); }
  }
  function renderPassengers() {
    if (!S.data) return;
    const q = $('passengersSearch').value.trim();
    const f = $('passengersFilter').value;
    const list = (S.data.passengers || []).filter((u) => {
      if (f === 'banned' && !u.banned) return false;
      return !q || [u.name, u.phone].some((v) => v && String(v).includes(q));
    });
    $('passengersTableBody').innerHTML = list.map((u) => `<tr class="${u.banned ? 'banned-row' : ''}">
      <td><span class="cell-main">${esc(u.name || '—')}</span> ${bannedBadge(u)}</td>
      <td class="num">${esc(u.phone || '—')}</td>
      <td class="num">${fmtNum(u.rides ?? 0)}</td>
      <td class="num"><b>${fmt(u.wallet || 0)}</b></td>
      <td>${u.banned ? pill('banned') : '<span class="badge">نشط</span>'}</td>
      <td>${u.createdAt ? fmtDate(u.createdAt) : '—'}</td>
      <td><div class="row-actions">
        <button class="mini-act yellow" type="button" data-wallet="${esc(u.id)}" data-name="${esc(u.name || '')}" data-balance="${u.wallet || 0}">${icon('wallet')}شحن / تعديل المحفظة</button>
        <button class="mini-act warn" type="button" data-password-reset="passenger" data-id="${esc(u.id)}" data-name="${esc(u.name || '')}" data-phone="${esc(u.phone || '')}">${icon('lock')}تصفير كلمة السر</button>
        ${u.banned
          ? `<button class="mini-act" type="button" data-unban="passenger" data-id="${esc(u.id)}" data-name="${esc(u.name || '')}">${icon('check')}رفع الحظر</button>`
          : `<button class="mini-act danger" type="button" data-ban="passenger" data-id="${esc(u.id)}" data-name="${esc(u.name || '')}">${icon('ban')}حظر الزبون</button>`}
      </div></td>
    </tr>`).join('');
    $('passengersEmpty').innerHTML = list.length ? ''
      : T.emptyState('users', 'لا ركاب مطابقون', 'حسابات الركاب المسجلة ستظهر هنا مع أرصدة محافظها الحقيقية.');
    $('passengersTableBody').querySelectorAll('[data-wallet]').forEach((el) => {
      el.addEventListener('click', () => {
        S.walletUser = { id: el.dataset.wallet, name: el.dataset.name, balance: Number(el.dataset.balance) };
        $('walletModalTitle').textContent = `محفظة ${S.walletUser.name}`;
        $('walletModalSub').textContent = `الرصيد الحالي ${fmt(S.walletUser.balance)} — أدخل مبلغاً موجباً للشحن أو سالباً للخصم مع ذكر السبب.`;
        $('walletAmount').value = '';
        $('walletReason').value = '';
        $('walletModal').classList.add('on');
        setTimeout(() => $('walletAmount').focus(), 300);
      });
    });
    bindPasswordResetButtons($('passengersTableBody'));
    bindBanButtons($('passengersTableBody'));
  }

  /* ---------- التسعير ---------- */
  const CAT_FIELDS = [
    ['base', 'أجرة الانطلاق'], ['perKm', 'تسعيرة الكيلومتر'],
    ['perMin', 'تسعيرة الدقيقة'], ['min', 'الحد الأدنى للأجرة'],
  ];
  const GENERAL_FIELDS = [
    ['surge', 'معامل وقت الذروة (١ = بلا زيادة)', '0.05'],
    ['commission', 'عمولة المنصة من السائق (٠٫١٥ = ١٥٪)', '0.01'],
    ['intercityBase', 'بين المحافظات: أجرة أساسية', '250'],
    ['intercityPerKm', 'بين المحافظات: تسعيرة الكيلومتر', '10'],
    ['intercityMin', 'بين المحافظات: الحد الأدنى', '250'],
    ['airportFare', 'أجرة المطار الأساسية (اقتصادية)', '250'],
    ['stopPerMin', 'رسم التوقف أثناء السفر بعد ٣ دقائق مجانية (لكل دقيقة)', '50'],
  ];
  function renderPricing() {
    if (!S.data) return;
    const p = S.data.pricing || {};
    const cats = p.categories || {};
    $('pricingCats').innerHTML = Object.keys(T.CATEGORIES).map((c) => `
      <h4 style="margin:${c === 'economy' ? '0' : '20px'} 0 11px;font-size:15.5px">${T.CATEGORIES[c].name}</h4>
      <div class="pricing-grid">${CAT_FIELDS.map(([key, label]) => `
        <div class="field" style="margin:0"><label>${label}</label>
        <input class="input num" type="number" min="0" step="50" data-price-cat="${c}" data-price-key="${key}"
          value="${cats[c]?.[key] ?? ''}"></div>`).join('')}</div>`).join('');
    const del = p.delivery || {};
    const DELIVERY_FIELDS = [
      ['baseFee', 'الرسم الأساسي للتوصيل', '250'],
      ['perKm', 'تسعيرة كيلومتر التوصيل', '10'],
      ['minFee', 'الحد الأدنى لرسم التوصيل', '250'],
      ['commission', 'عمولة المنصة من رسم التوصيل (٠٫٢ = ٢٠٪)', '0.01'],
    ];
    $('pricingDelivery').innerHTML = DELIVERY_FIELDS.map(([key, label, step]) => `
      <div class="field" style="margin:0"><label>${label}</label>
      <input class="input num" type="number" min="0" step="${step}" data-price-delivery="${key}" value="${del[key] ?? ''}"></div>`).join('');
    const radius = p.driverClassRadiusKm || {};
    /* v99: المحافظات خط ثابت من كراج إلى كراج — لا نطاق انتظار له */
    const RADIUS_FIELDS = [['local', 'تكسي داخلي (كم)'],
      ['tuktuk', 'تك تك (كم)'], ['delivery', 'دلفري (كم)']];
    const radiusEl = $('pricingClassRadius');
    if (radiusEl) radiusEl.innerHTML = RADIUS_FIELDS.map(([key, label]) => `
      <div class="field" style="margin:0"><label>${label}</label>
      <input class="input num" type="number" min="0.5" max="100" step="0.5" data-price-radius="${key}" value="${radius[key] ?? ''}"></div>`).join('')
      + '<p class="small muted" style="grid-column:1/-1;margin:2px 0 0">تكسي المحافظات خط ثابت من كراج إلى كراج يحدّده السائق بنفسه — لا نطاق انتظار طلبات قريبة له.</p>';
    $('pricingGeneral').innerHTML = GENERAL_FIELDS.map(([key, label, step]) => `
      <div class="field" style="margin:0"><label>${label}</label>
      <input class="input num" type="number" min="0" step="${step}" data-price-general="${key}" value="${p[key] ?? ''}"></div>`).join('');
    document.querySelectorAll('[data-price-cat],[data-price-general],[data-price-delivery],[data-price-radius]').forEach((el) => {
      el.addEventListener('input', () => { S.pricingDirty = true; });
    });
  }
  async function savePricing(ev) {
    ev.preventDefault();
    const pricing = { categories: {} };
    document.querySelectorAll('[data-price-cat]').forEach((el) => {
      const c = el.dataset.priceCat;
      pricing.categories[c] = pricing.categories[c] || {};
      pricing.categories[c][el.dataset.priceKey] = Number(el.value) || 0;
    });
    document.querySelectorAll('[data-price-general]').forEach((el) => {
      pricing[el.dataset.priceGeneral] = Number(el.value) || 0;
    });
    pricing.delivery = {};
    document.querySelectorAll('[data-price-delivery]').forEach((el) => {
      pricing.delivery[el.dataset.priceDelivery] = Number(el.value) || 0;
    });
    pricing.driverClassRadiusKm = {};
    if (S.data && S.data.pricing && S.data.pricing.driverClassRadiusKm) {
      pricing.driverClassRadiusKm.intercity = S.data.pricing.driverClassRadiusKm.intercity;
    }
    document.querySelectorAll('[data-price-radius]').forEach((el) => {
      pricing.driverClassRadiusKm[el.dataset.priceRadius] = Number(el.value) || 0;
    });
    const btn = $('btnSavePricing');
    btn.disabled = true;
    try {
      const data = await api('/api/admin/pricing', { method: 'POST', body: { pricing }, token: S.token });
      S.pricingDirty = false;
      if (data.pricing && S.data) S.data.pricing = data.pricing;
      $('pricingMsg').innerHTML = '<div class="form-ok">حُفظ التسعير الجديد وسيُطبق على الطلبات القادمة فوراً.</div>';
      toast('حُفظ التسعير');
      renderPricing();
    } catch (e) {
      $('pricingMsg').innerHTML = `<div class="form-error on">${esc(e.message)}</div>`;
    } finally { btn.disabled = false; }
  }

  /* ---------- العروض والتذاكر ---------- */
  function renderCoupons() {
    if (!S.data) return;
    const list = S.data.coupons || [];
    $('couponsList').innerHTML = list.map((c) => `
      <div class="coupon-card">
        <span class="coupon-code ltr">${esc(c.code)}</span>
        <span class="row-main"><b>خصم ${fmtNum(c.percent)}٪</b>
        ${c.desc ? `<br><span class="muted small">${esc(c.desc)}</span>` : ''}</span>
        ${c.active === false ? '<span class="badge badge-grey">غير مفعّل</span>' : '<span class="badge">مفعّل</span>'}
        <button class="icon-btn danger" type="button" data-coupon-del="${esc(c.code)}" aria-label="حذف العرض">${icon('trash')}</button>
      </div>`).join('');
    $('couponsEmpty').innerHTML = list.length ? ''
      : T.emptyState('ticket', 'لا عروض ترويجية', 'أنشئ أول عرض من النموذج أعلاه وسيقبله التطبيق فوراً عند إدخال الراكب لرمزه.');
    $('couponsList').querySelectorAll('[data-coupon-del]').forEach((el) => {
      el.addEventListener('click', async () => {
        const code = el.dataset.couponDel;
        if (!await T.confirmDialog(`حذف العرض ${code}؟ لن يقبله التطبيق بعد الآن.`)) return;
        try {
          await api(`/api/admin/coupons/${encodeURIComponent(code)}`, { method: 'DELETE', token: S.token });
          toast('حُذف العرض');
          loadOverview();
        } catch (e) {
          if (e.status === 404 || e.status === 405) {
            try {
              await api('/api/admin/coupons/delete', { method: 'POST', body: { code }, token: S.token });
              toast('حُذف العرض');
              loadOverview();
              return;
            } catch (e2) { toast(e2.message); return; }
          }
          toast(e.message);
        }
      });
    });
  }
  async function createCoupon() {
    const code = $('couponCode').value.trim().toUpperCase();
    const percent = Number($('couponPercent').value);
    const desc = $('couponDesc').value.trim();
    if (!code || !(percent > 0)) { toast('أدخل رمز العرض ونسبة الخصم'); return; }
    $('btnCreateCoupon').disabled = true;
    try {
      await api('/api/admin/coupons', { method: 'POST', body: { code, percent, desc }, token: S.token });
      $('couponCode').value = ''; $('couponPercent').value = ''; $('couponDesc').value = '';
      toast(`أُنشئ العرض ${code} بخصم ${fmtNum(percent)}٪`);
      loadOverview();
    } catch (e) { toast(e.message); }
    finally { $('btnCreateCoupon').disabled = false; }
  }
  /* ---------- تقييمات الزبائن ---------- */
  const RATING_KIND_LABELS = {
    driver: 'سائق', ride: 'مشوار', restaurant: 'مطعم', food: 'مطعم',
    market: 'سوبر ماركت', store: 'متجر', merchant: 'تاجر',
    order: 'طلب توصيل', delivery: 'توصيل',
  };
  const ratingKindLabel = (kind) => RATING_KIND_LABELS[kind] || kind || 'تقييم';
  async function loadRatings(manual = false) {
    if (!S.token || S.ratingsLoading) return;
    S.ratingsLoading = true;
    try {
      const data = await api('/api/admin/ratings', { token: S.token });
      S.ratings = Array.isArray(data.ratings) ? data.ratings : [];
      S.ratingsError = '';
    } catch (e) {
      if (e.status === 401 || e.status === 403) {
        toast('انتهت جلسة الإدارة، سجّل دخولك مجدداً');
        logout(false);
        return;
      }
      S.ratingsError = e.message || 'تعذّر تحميل التقييمات الآن';
      if (manual || S.section === 'ratings') toast(S.ratingsError);
    } finally {
      S.ratingsLoading = false;
      renderRatings();
      renderNavCounts();
    }
  }
  function starsHtml(stars) {
    const n = Math.max(0, Math.min(5, Math.round(Number(stars) || 0)));
    return `<span class="adm-stars" role="img" aria-label="${fmtNum(n)} من ٥ نجوم">${
      [1, 2, 3, 4, 5].map((i) => T.starIcon(i <= n, i <= n ? 'adm-star-on' : 'adm-star-off')).join('')
    }<b class="num">${fmtNum(n)}/5</b></span>`;
  }
  function renderRatings() {
    const listEl = $('ratingsList');
    if (!listEl) return;
    /* لا نعيد الرسم تحت يد الإدارة أثناء كتابة رد */
    if (document.activeElement && listEl.contains(document.activeElement)
      && document.activeElement.tagName === 'TEXTAREA') return;
    listEl.querySelectorAll('[data-rating-reply]').forEach((el) => {
      S.ratingDrafts[el.dataset.ratingReply] = el.value;
    });
    const all = S.ratings || [];
    /* خيارات النوع من الأنواع الموجودة فعلاً في البيانات */
    const kinds = [...new Set(all.map((r) => r.kind).filter(Boolean))];
    const sig = kinds.join('|');
    if (sig !== S.ratingsKindSig) {
      S.ratingsKindSig = sig;
      const sel = $('ratingsKindFilter');
      const cur = sel.value;
      sel.innerHTML = '<option value="">كل الأنواع</option>' + kinds.map((k) =>
        `<option value="${esc(k)}">${esc(ratingKindLabel(k))}</option>`).join('');
      sel.value = kinds.includes(cur) ? cur : '';
    }
    const unreplied = all.filter((r) => !r.adminReply).length;
    const low = all.filter((r) => (Number(r.stars) || 0) <= 2).length;
    const avg = all.length
      ? (all.reduce((s, r) => s + (Number(r.stars) || 0), 0) / all.length) : 0;
    $('ratingsSummary').innerHTML = S.ratings ? `<div class="adm-summary">
      <span class="badge">${icon('star')}الكل ${fmtNum(all.length)}</span>
      <span class="badge badge-new">المتوسط ${avg.toLocaleString('ar-IQ-u-nu-latn', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</span>
      <span class="badge ${unreplied ? 'badge-warn' : ''}">بلا رد ${fmtNum(unreplied)}</span>
      <span class="badge ${low ? 'badge-danger' : ''}">منخفضة (نجمتان فأقل) ${fmtNum(low)}</span>
    </div>` : '';
    $('ratingsError').innerHTML = S.ratingsError && !S.ratings
      ? `<div class="banner banner-danger">${icon('alert')}<div><b>تعذّر تحميل التقييمات</b>${esc(S.ratingsError)}
          <br><button class="btn btn-outline btn-sm" type="button" id="btnRetryRatings">إعادة المحاولة</button></div></div>`
      : '';
    const retry = $('btnRetryRatings');
    if (retry) retry.addEventListener('click', () => loadRatings(true));
    if (!S.ratings) {
      listEl.innerHTML = '';
      $('ratingsEmpty').innerHTML = S.ratingsError ? ''
        : T.emptyState('star', 'جارٍ تحميل التقييمات…', 'لحظة ونعرض تقييمات الزبائن الحقيقية.');
      return;
    }
    const kindF = $('ratingsKindFilter').value;
    const starsF = $('ratingsStarsFilter').value;
    const replyF = $('ratingsReplyFilter').value;
    const list = all.filter((r) => {
      if (kindF && r.kind !== kindF) return false;
      const n = Number(r.stars) || 0;
      if (starsF === 'low' && n > 3) return false;
      if (starsF && starsF !== 'low' && n !== Number(starsF)) return false;
      if (replyF === 'unreplied' && r.adminReply) return false;
      if (replyF === 'replied' && !r.adminReply) return false;
      return true;
    });
    listEl.innerHTML = list.map((r) => {
      const reasons = (Array.isArray(r.reasons) ? r.reasons : (r.reasons ? [r.reasons] : []))
        .map((x) => (typeof x === 'string' ? x : (x.label || x.text || x.reason || '')))
        .filter(Boolean);
      const draft = S.ratingDrafts[r.id] ?? r.adminReply ?? '';
      return `<div class="rating-card ${(Number(r.stars) || 0) <= 2 ? 'is-low' : ''}">
        <div class="rating-head">
          <span class="row-ic">${icon('star')}</span>
          <span class="row-main">
            <span class="row-title">${esc(r.passengerName || 'زبون')} ← ${esc(r.targetName || '—')}</span>
            <br><span class="row-sub">${fmtDateTime(r.createdAt)}</span>
          </span>
          <span class="badge">${esc(ratingKindLabel(r.kind))}</span>
          ${r.adminReply ? '<span class="badge">تم الرد</span>' : '<span class="badge badge-warn">بلا رد</span>'}
          ${starsHtml(r.stars)}
        </div>
        ${reasons.length ? `<div class="reason-chips">${reasons.map((x) =>
          `<span class="reason-chip">${esc(x)}</span>`).join('')}</div>` : ''}
        ${r.comment ? `<p class="rating-comment">${esc(r.comment)}</p>`
          : '<p class="rating-comment muted">بلا تعليق مكتوب.</p>'}
        ${r.adminReply ? `<div class="adm-admin-reply"><b>رد الإدارة الظاهر للزبون</b>
          ${esc(r.adminReply)}${r.adminReplyAt ? `<span class="row-sub">${fmtDateTime(r.adminReplyAt)}</span>` : ''}</div>` : ''}
        <div class="adm-reply-row">
          <textarea class="input" rows="2" maxlength="1000" data-rating-reply="${esc(r.id)}"
            placeholder="اكتب رد الإدارة — سيظهر للزبون صاحب التقييم…" aria-label="رد الإدارة على التقييم">${esc(draft)}</textarea>
          <button class="btn btn-primary btn-sm adm-reply-btn" type="button" data-rating-send="${esc(r.id)}">
            ${icon('check')}${r.adminReply ? 'تحديث الرد' : 'إرسال الرد للزبون'}</button>
        </div>
      </div>`;
    }).join('');
    $('ratingsEmpty').innerHTML = list.length ? ''
      : all.length
        ? T.emptyState('search', 'لا تقييمات مطابقة', 'غيّر تصفية النجوم أو النوع أو الرد.')
        : T.emptyState('star', 'لا تقييمات بعد', 'تقييمات الزبائن بعد المشاوير والطلبات ستظهر هنا فور وصولها.');
    listEl.querySelectorAll('[data-rating-send]').forEach((el) => {
      el.addEventListener('click', () => sendRatingReply(el));
    });
  }
  async function sendRatingReply(btn) {
    const id = btn.dataset.ratingSend;
    const box = $('ratingsList').querySelector(`[data-rating-reply="${CSS.escape(id)}"]`);
    const reply = (box ? box.value : '').trim();
    if (!reply) { toast('اكتب الرد أولاً — سيظهر للزبون كما هو'); if (box) box.focus(); return; }
    btn.disabled = true;
    try {
      await api(`/api/admin/ratings/${encodeURIComponent(id)}/reply`, {
        method: 'POST', body: { reply }, token: S.token,
      });
      delete S.ratingDrafts[id];
      if (box) box.blur();
      toast('أُرسل الرد وسيظهر للزبون صاحب التقييم');
      await loadRatings(true);
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  }

  /* ---------- تذاكر الدعم: خيط محادثة ---------- */
  function ticketMessages(t) {
    if (Array.isArray(t.messages) && t.messages.length) {
      return [...t.messages].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
    }
    const msgs = [];
    if (t.message) msgs.push({ from: 'passenger', text: t.message, at: t.createdAt });
    const reply = t.adminReply || t.reply;
    if (reply) msgs.push({ from: 'admin', text: reply, at: t.adminReplyAt || t.repliedAt });
    return msgs;
  }
  function renderTickets() {
    if (!S.data) return;
    const listEl = $('ticketsList');
    if (document.activeElement && listEl.contains(document.activeElement)
      && document.activeElement.tagName === 'TEXTAREA') return;
    listEl.querySelectorAll('[data-ticket-reply]').forEach((el) => {
      S.ticketDrafts[el.dataset.ticketReply] = el.value;
    });
    const f = $('ticketsFilter') ? $('ticketsFilter').value : '';
    const lastAt = (t) => {
      const msgs = ticketMessages(t);
      return Date.parse(msgs.length ? msgs[msgs.length - 1].at : t.createdAt) || 0;
    };
    const all = [...(S.data.tickets || [])].sort((a, b) =>
      ((a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1)) || (lastAt(b) - lastAt(a)));
    const list = all.filter((t) => !f || t.status === f);
    listEl.innerHTML = list.map((t) => {
      const msgs = ticketMessages(t);
      return `<div class="ticket-card">
        <div class="rating-head">
          <span class="row-ic">${icon('headset')}</span>
          <span class="row-main">
            <span class="row-title">${esc(t.name || 'راكب')}${t.phone ? ` <span class="muted num small">${esc(t.phone)}</span>` : ''}</span>
            ${(t.subject || t.category) ? `<br><span class="row-sub">${esc(t.subject || t.category)}</span>` : ''}
            <br><span class="row-sub">فُتحت ${fmtDateTime(t.createdAt)} • ${fmtNum(msgs.length)} ${msgs.length === 1 ? 'رسالة' : 'رسائل'}</span>
          </span>
          ${pill(t.status)}
          <button class="mini-act" type="button" data-ticket="${esc(t.id)}" data-status="${t.status === 'open' ? 'closed' : 'open'}">
            ${icon(t.status === 'open' ? 'check' : 'refresh')}${t.status === 'open' ? 'إغلاق التذكرة' : 'إعادة فتح'}</button>
        </div>
        <div class="ticket-thread">${msgs.length ? msgs.map((m) => `
          <div class="msg ${m.from === 'admin' ? 'me' : 'them'}">
            <span class="msg-from">${m.from === 'admin' ? 'إدارة وصلني' : esc(t.name || 'الزبون')}</span>
            ${esc(m.text || '')}
            ${m.at ? `<span class="msg-time">${fmtDateTime(m.at)}</span>` : ''}
          </div>`).join('')
          : '<p class="muted small">لا رسائل في هذه التذكرة بعد.</p>'}
        </div>
        <div class="adm-reply-row">
          <textarea class="input" rows="2" maxlength="1000" data-ticket-reply="${esc(t.id)}"
            placeholder="اكتب ردك للزبون داخل هذه المحادثة…" aria-label="رد الإدارة على التذكرة">${esc(S.ticketDrafts[t.id] || '')}</textarea>
          <button class="btn btn-primary btn-sm adm-reply-btn" type="button" data-ticket-send="${esc(t.id)}">
            ${icon('check')}إرسال الرد</button>
        </div>
      </div>`;
    }).join('');
    $('ticketsEmpty').innerHTML = list.length ? ''
      : all.length
        ? T.emptyState('search', 'لا تذاكر مطابقة', 'غيّر تصفية الحالة لعرض بقية التذاكر.')
        : T.emptyState('headset', 'لا تذاكر دعم', 'رسائل الركاب إلى الدعم ستظهر هنا فور وصولها.');
    listEl.querySelectorAll('[data-ticket]').forEach((el) => {
      el.addEventListener('click', async () => {
        try {
          await api('/api/admin/ticket', {
            method: 'POST', body: { ticketId: el.dataset.ticket, status: el.dataset.status }, token: S.token,
          });
          toast(el.dataset.status === 'closed' ? 'أُغلقت التذكرة' : 'أُعيد فتح التذكرة');
          loadOverview();
        } catch (e) { toast(e.message); }
      });
    });
    listEl.querySelectorAll('[data-ticket-send]').forEach((el) => {
      el.addEventListener('click', () => sendTicketReply(el));
    });
    listEl.querySelectorAll('[data-ticket-reply]').forEach((el) => {
      el.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
          const btn = listEl.querySelector(`[data-ticket-send="${CSS.escape(el.dataset.ticketReply)}"]`);
          if (btn) sendTicketReply(btn);
        }
      });
    });
  }
  async function sendTicketReply(btn) {
    const ticketId = btn.dataset.ticketSend;
    const box = $('ticketsList').querySelector(`[data-ticket-reply="${CSS.escape(ticketId)}"]`);
    const reply = (box ? box.value : '').trim();
    if (!reply) { toast('اكتب الرد أولاً'); if (box) box.focus(); return; }
    btn.disabled = true;
    try {
      await api('/api/admin/ticket', {
        method: 'POST', body: { ticketId, reply }, token: S.token,
      });
      delete S.ticketDrafts[ticketId];
      if (box) { box.value = ''; box.blur(); }
      toast('أُضيف ردك إلى محادثة الدعم وسيصل الزبون');
      await loadOverview();
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  }

  /* ---------- محفظة وتصدير ---------- */
  async function confirmWalletAdjust() {
    const amount = Number($('walletAmount').value);
    const reason = $('walletReason').value.trim();
    if (!S.walletUser) return;
    if (!amount) { toast('أدخل مبلغاً غير صفري'); return; }
    if (!reason) { toast('اذكر سبب التعديل ليظهر في سجل الراكب'); return; }
    $('btnWalletConfirm').disabled = true;
    try {
      await api('/api/admin/wallet-adjust', {
        method: 'POST', body: { userId: S.walletUser.id, amount, reason }, token: S.token,
      });
      $('walletModal').classList.remove('on');
      toast(amount > 0 ? `شُحنت محفظة ${S.walletUser.name} بـ ${fmt(amount)}` : `خُصم ${fmt(-amount)} من محفظة ${S.walletUser.name}`);
      loadOverview();
    } catch (e) { toast(e.message); }
    finally { $('btnWalletConfirm').disabled = false; }
  }
  async function exportCsv() {
    const btn = $('btnExportCsv');
    btn.disabled = true;
    try {
      const res = await fetch('/api/admin/export.csv', {
        headers: { Authorization: 'Bearer ' + S.token },
      });
      if (!res.ok) throw new Error('تعذّر تصدير الملف');
      const blob = await res.blob();
      const file = new File([blob], 'wassalni-rides.csv', { type: 'text/csv' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: 'رحلات وصلني' });
        toast('جاهز للمشاركة أو الحفظ في الملفات');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'wassalni-rides.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('نُزّل ملف الرحلات');
    } catch (e) { if (!e || e.name !== 'AbortError') toast(e.message); }
    finally { btn.disabled = false; }
  }

  /* ---------- نموذج عام مع منتقي موقع على الخريطة ---------- */
  function openEntityForm({ title, sub, fields, values = {}, mapPicker = false, saveLabel = 'حفظ', onSave }) {
    const areaPicker = mapPicker === 'area'; // منطقة عمل السائق: دبوس مركزي ومحافظة وقضاء تلقائياً
    S.entityCtx = { fields, onSave };
    $('entityModalTitle').textContent = title;
    $('entityModalSub').textContent = sub || '';
    $('entityFormError').classList.remove('on');
    $('btnEntitySave').textContent = saveLabel;
    $('entityFields').innerHTML = fields.map((f) => {
      const v = values[f.key];
      if (f.type === 'image') return T.imageFieldHtml(f.key, f.label + (f.required ? ' *' : ''), v || '');
      if (f.type === 'plate') return T.plateFieldsHtml('adminDriver', v || '');
      if (f.type === 'checks') {
        const chosen = new Set((v || []).map((x) => x.type + ':' + x.id));
        return `<div class="field span-2"><label>${esc(f.label)}</label>
          <div class="checks-list">${f.options.length ? f.options.map(([val, lbl]) => `
            <label class="check-row"><input type="checkbox" data-ef-check="${f.key}" value="${esc(val)}" ${chosen.has(val) ? 'checked' : ''}>${esc(lbl)}</label>`).join('')
            : '<p class="small muted">لا مطاعم أو متاجر مسجلة بعد — أضفها أولاً ثم اربطها بالتاجر.</p>'}</div></div>`;
      }
      if (f.type === 'checkbox') {
        return `<label class="check-row"><input type="checkbox" data-ef="${f.key}" ${v ? 'checked' : ''}>${esc(f.label)}</label>`;
      }
      if (f.type === 'select') {
        return `<div class="field ${f.span ? 'span-2' : ''}"><label>${esc(f.label)}</label>
          <select class="input" data-ef="${f.key}">
            ${f.options.map(([val, lbl]) => `<option value="${esc(val)}" ${String(v ?? '') === String(val) ? 'selected' : ''}>${esc(lbl)}</option>`).join('')}
          </select></div>`;
      }
      if (f.type === 'textarea') {
        return `<div class="field span-2"><label>${esc(f.label)}</label>
          <textarea class="input" data-ef="${f.key}" placeholder="${esc(f.placeholder || '')}">${esc(v ?? '')}</textarea></div>`;
      }
      return `<div class="field ${f.span ? 'span-2' : ''}"><label>${esc(f.label)}${f.required ? ' *' : ''}</label>
        <input class="input ${f.ltr ? 'ltr' : ''}" data-ef="${f.key}" type="${f.type || 'text'}"
          ${f.step ? `step="${f.step}"` : ''} ${f.min != null ? `min="${f.min}"` : ''}
          placeholder="${esc(f.placeholder || '')}" value="${esc(v ?? '')}" autocomplete="${f.type === 'password' ? 'new-password' : 'off'}"></div>`;
    }).join('');
    T.bindImageFields($('entityFields'), () => S.token);
    T.bindPlateFields($('entityFields'));
    $('entityMapWrap').classList.toggle('hidden', !mapPicker);
    $('entityMapWrap').classList.toggle('area-picker', areaPicker);
    const mapHint = $('entityMapWrap').querySelector('p');
    if (mapHint) mapHint.textContent = areaPicker
      ? 'حرّك الخريطة تحت الدبوس لتحديد منطقة عمل السائق — تُستخرج المحافظة والقضاء تلقائياً وتُحفظ معه، وتصله طلبات منطقته أولاً.'
      : 'انقر على الخريطة لتحديد الموقع، أو أدخل الإحداثيات يدوياً في الحقول أعلاه.';
    $('entityModal').classList.add('on');
    if (mapPicker && typeof L === 'undefined') {
      $('entityMapWrap').querySelector('p').textContent = 'تعذّر تحميل الخريطة — أدخل خط العرض وخط الطول يدوياً في الحقول أعلاه.';
    } else if (mapPicker) {
      setTimeout(() => {
        if (!S.entityMap) {
          S.entityMap = T.initMap('entityMap', [33.3152, 44.3661], 12);
          S.entityMap.on('click', (ev) => setEntityCoords(ev.latlng.lat, ev.latlng.lng));
        }
        S.entityMap.invalidateSize();
        if (areaPicker && !S.entityAreaBound) {
          S.entityAreaBound = true;
          let areaTimer = null;
          S.entityMap.on('moveend', () => {
            if (!$('entityMapWrap').classList.contains('area-picker')) return;
            clearTimeout(areaTimer);
            areaTimer = setTimeout(() => {
              const c = S.entityMap.getCenter();
              setEntityCoords(c.lat, c.lng, true);
            }, 350);
          });
        }
        const lat = Number(areaPicker ? values.workLat : values.lat);
        const lng = Number(areaPicker ? values.workLng : values.lng);
        if (lat && lng) {
          S.entityMap.setView([lat, lng], 14);
          setEntityMarker(lat, lng);
        } else {
          S.entityMap.setView([33.3152, 44.3661], 11);
          if (S.entityMarker) { S.entityMap.removeLayer(S.entityMarker); S.entityMarker = null; }
          if (areaPicker) setTimeout(() => setEntityCoords(33.3152, 44.3661, true), 400);
        }
      }, 120);
    }
    const first = $('entityFields').querySelector('input,select,textarea');
    if (first) setTimeout(() => first.focus(), 250);
  }
  function setEntityMarker(lat, lng) {
    if (S.entityMarker) S.entityMarker.setLatLng([lat, lng]);
    else S.entityMarker = L.marker([lat, lng], { icon: T.destIcon() }).addTo(S.entityMap);
  }
  let areaSeq = 0;
  async function setEntityCoords(lat, lng, area = false) {
    const latEl = $('entityFields').querySelector(`[data-ef="${area ? 'workLat' : 'lat'}"]`);
    const lngEl = $('entityFields').querySelector(`[data-ef="${area ? 'workLng' : 'lng'}"]`);
    if (latEl) latEl.value = lat.toFixed(6);
    if (lngEl) lngEl.value = lng.toFixed(6);
    if (!area) { setEntityMarker(lat, lng); return; }
    const seq = ++areaSeq;
    const govEl = $('entityFields').querySelector('[data-ef="governorate"]');
    const distEl = $('entityFields').querySelector('[data-ef="district"]');
    if (govEl) govEl.value = 'جارٍ تحديد المحافظة…';
    const a = T.reverseArea ? await T.reverseArea(lat, lng) : { governorate: '', district: '' };
    if (seq !== areaSeq) return;
    if (govEl) govEl.value = a.governorate || '';
    if (distEl) distEl.value = a.district || '';
    const cityEl = $('entityFields').querySelector('[data-ef="city"]');
    if (cityEl && a.governorate) cityEl.value = a.governorate;
  }
  function closeEntityForm() {
    $('entityModal').classList.remove('on');
    S.entityCtx = null;
  }
  async function submitEntityForm(ev) {
    ev.preventDefault();
    if (!S.entityCtx) return;
    const values = {};
    for (const f of S.entityCtx.fields) {
      if (f.type === 'checks') {
        values[f.key] = [...$('entityFields').querySelectorAll(`[data-ef-check="${f.key}"]:checked`)]
          .map((el) => { const [type, id] = el.value.split(':'); return { type, id }; });
        continue;
      }
      if (f.type === 'plate') {
        const parts = T.readPlateFields($('entityFields'));
        if (!T.validPlateParts(parts)) {
          const err = $('entityFormError');
          err.textContent = 'أدخل رقم لوحة عراقية صحيحاً: المحافظة ثم حرف لاتيني واحد ثم رقم من 1 إلى 5 أرقام';
          err.classList.add('on'); return;
        }
        Object.assign(values, parts);
        values[f.key] = `${parts.plateGovernorate} ${parts.plateLetter} ${parts.plateNumber}`;
        continue;
      }
      const el = $('entityFields').querySelector(`[data-ef="${f.key}"]`);
      if (!el) continue;
      if (f.type === 'checkbox') values[f.key] = el.checked;
      else if (f.type === 'number') values[f.key] = el.value === '' ? undefined : Number(el.value);
      else values[f.key] = f.type === 'password' ? el.value : el.value.trim(); // كلمة السر كما كُتبت حرفياً
      if (f.required && (values[f.key] === '' || values[f.key] === undefined)) {
        const err = $('entityFormError');
        err.textContent = `حقل «${f.label}» مطلوب`;
        err.classList.add('on');
        el.focus();
        return;
      }
    }
    const btn = $('btnEntitySave');
    btn.disabled = true;
    try {
      await S.entityCtx.onSave(values);
      closeEntityForm();
    } catch (e) {
      const err = $('entityFormError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  /* ---------- حظر / رفع حظر ---------- */
  function bindBanButtons(root) {
    root.querySelectorAll('[data-ban],[data-unban]').forEach((el) => {
      el.addEventListener('click', () => {
        const banned = el.hasAttribute('data-ban');
        S.banCtx = {
          targetType: banned ? el.dataset.ban : el.dataset.unban,
          targetId: el.dataset.id,
          name: el.dataset.name || '',
          banned,
        };
        const who = S.banCtx.targetType === 'driver' ? 'السائق' : S.banCtx.targetType === 'merchant' ? 'التاجر' : 'الزبون';
        $('banModalTitle').textContent = banned ? `حظر ${who}` : `رفع حظر ${who}`;
        $('banModalSub').textContent = banned
          ? `سيُحظر «${S.banCtx.name}» فوراً: يُسجَّل خروجه من التطبيق ولا يستطيع الدخول أو الطلب حتى ترفع الحظر.`
          : `سيستطيع «${S.banCtx.name}» الدخول واستخدام التطبيق من جديد فوراً.`;
        $('banReasonWrap').classList.toggle('hidden', !banned);
        $('banReason').value = '';
        $('btnBanConfirm').textContent = banned ? 'تنفيذ الحظر' : 'رفع الحظر';
        $('btnBanConfirm').className = banned ? 'btn btn-danger' : 'btn btn-primary';
        $('banModal').classList.add('on');
        if (banned) setTimeout(() => $('banReason').focus(), 250);
      });
    });
  }
  async function confirmBan() {
    if (!S.banCtx) return;
    const reason = $('banReason').value.trim();
    if (S.banCtx.banned && !reason) { toast('اذكر سبب الحظر — يصل صاحب الحساب ويُحفظ في السجل'); return; }
    $('btnBanConfirm').disabled = true;
    try {
      await api('/api/admin/ban', {
        method: 'POST', token: S.token,
        body: {
          targetType: S.banCtx.targetType, targetId: S.banCtx.targetId,
          banned: S.banCtx.banned, reason: reason || undefined,
        },
      });
      toast(S.banCtx.banned ? `حُظر «${S.banCtx.name}»` : `رُفع الحظر عن «${S.banCtx.name}»`);
      $('banModal').classList.remove('on');
      S.banCtx = null;
      loadOverview();
    } catch (e) { toast(e.message); }
    finally { $('btnBanConfirm').disabled = false; }
  }

  /* ---------- تسجيل / تعديل سائق من اللوحة ---------- */
  function openDriverForm(driver) {
    const edit = Boolean(driver);
    const docs = (driver && driver.documents) || {};
    openEntityForm({
      title: edit ? `تعديل السائق ${driver.name || ''}` : 'تسجيل سائق جديد',
      sub: edit
        ? 'عدّل بيانات السائق — اترك كلمة السر فارغة إن لم ترد تغييرها.'
        : 'أنشئ حساب السائق بنفسك وأعطه رقم هاتفه وكلمة السر للدخول إلى تطبيق السائق.',
      saveLabel: edit ? 'حفظ التعديلات' : 'تسجيل السائق',
      fields: [
        { key: 'name', label: 'الاسم الكامل', required: true, placeholder: 'مثال: مصطفى جاسم' },
        { key: 'phone', label: 'رقم الهاتف', type: 'tel', required: true, ltr: true, placeholder: '07xxxxxxxxx' },
        { key: 'password', label: edit ? 'كلمة سر جديدة (اختيارية)' : 'كلمة السر', type: 'password', required: !edit, placeholder: '٦ أحرف على الأقل' },
        {
          key: 'driverClass', label: 'صنف السائق', type: 'select', required: true,
          options: [['local', 'تكسي داخلي — رحلات قريبة'], ['intercity', 'تكسي محافظات — خط ثابت من كراج إلى كراج'], ['tuktuk', 'تك تك'], ['delivery', 'دلفري — توصيل']],
        },
        {
          key: 'vehicleType', label: 'نوع المركبة', type: 'select',
          options: [['car', 'سيارة — مشاوير تكسي فقط'], ['motorbike', 'دراجة نارية — دلفري فقط (توصيل طلبات)'], ['intercity-car', 'سيارة بين المحافظات — خط ثابت من كراج إلى كراج'], ['tuktuk', 'تك تك — مشاوير تك تك فقط']],
        },
        {
          key: 'category', label: 'الفئة', type: 'select',
          options: [['economy', 'اقتصادية'], ['super', 'سوبر'], ['plus', 'بلس VIP'], ['delivery', 'دلفري (دراجة)']],
        },
        { key: 'carType', label: 'نوع السيارة (للمحافظات)', type: 'select', options: (T.SALOON_CAR_TYPES || ['أخرى']).map((x) => [x, x]) },
        { key: 'car', label: 'المركبة (الموديل)', required: true, placeholder: 'مثال: هيونداي إلنترا / هوندا CG' },
        { key: 'color', label: 'اللون', placeholder: 'مثال: أبيض' },
        { key: 'photoUrl', label: 'الصورة الشخصية للسائق', type: 'image', required: true },
        { key: 'plate', label: 'رقم اللوحة العراقية', type: 'plate', required: true },
        { key: 'licenseNumber', label: 'رقم إجازة السوق', ltr: true },
        { key: 'licenseExpiry', label: 'تاريخ انتهاء إجازة السوق', type: 'date' },
        { key: 'registrationNumber', label: 'رقم سنوية المركبة', ltr: true },
        { key: 'registrationExpiry', label: 'تاريخ انتهاء سنوية المركبة', type: 'date' },
        { key: 'governorate', label: 'المحافظة (من الدبوس)', placeholder: 'تُستخرج تلقائياً من الخريطة' },
        { key: 'district', label: 'القضاء (من الدبوس)', placeholder: 'يُستخرج تلقائياً من الخريطة' },
        { key: 'workLat', label: 'خط عرض منطقة العمل', type: 'number', step: 'any', ltr: true },
        { key: 'workLng', label: 'خط طول منطقة العمل', type: 'number', step: 'any', ltr: true },
      ],
      mapPicker: 'area',
      values: edit ? {
        ...driver,
        governorate: (driver.workArea && driver.workArea.governorate) || driver.city || '',
        district: (driver.workArea && driver.workArea.district) || '',
        workLat: driver.workArea ? driver.workArea.lat : '',
        workLng: driver.workArea ? driver.workArea.lng : '',
        licenseNumber: docs.licenseNumber || driver.licenseNumber || '',
        licenseExpiry: docs.licenseExpiry || '',
        registrationNumber: docs.registrationNumber || driver.registrationNumber || '',
        registrationExpiry: docs.registrationExpiry || '',
        password: '',
      } : { vehicleType: 'car', category: 'economy', driverClass: 'local' },
      onSave: async (v) => {
        if (!/^07\d{9}$/.test(v.phone.replace(/[\s-]/g, ''))) {
          throw new Error('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
        }
        /* v98 الصنف يقود نوع المركبة والفئة */
        if (v.vehicleType === 'intercity-car') v.driverClass = 'intercity';
        v.vehicleType = ({ local: 'car', intercity: 'car', tuktuk: 'tuktuk', delivery: 'motorbike' })[v.driverClass] || v.vehicleType;
        if (v.driverClass === 'delivery') v.category = 'delivery';
        else if (v.driverClass === 'tuktuk') v.category = 'tuktuk';
        else if (!['economy', 'super', 'plus'].includes(v.category)) v.category = 'economy';
        if (edit && !v.password) delete v.password;
        if (edit) {
          await api(`/api/admin/drivers/${encodeURIComponent(driver.id)}`,
            { method: 'PUT', body: v, token: S.token });
          toast(`حُدّثت بيانات السائق ${v.name}`);
        } else {
          await api('/api/admin/drivers', { method: 'POST', body: v, token: S.token });
          toast(`سُجّل السائق ${v.name} — يستطيع الدخول الآن برقم هاتفه`);
        }
        loadOverview();
      },
    });
  }

  /* ---------- طلبات التوصيل ---------- */
  function renderOrders() {
    if (!S.data) return;
    const q = $('ordersSearch').value.trim();
    const f = $('ordersFilter').value;
    const tf = $('ordersTypeFilter').value;
    const orders = (S.data.orders || []).filter((o) => {
      if (tf && o.type !== tf) return false;
      if (f === 'active' && !T.ORDER_ACTIVE.includes(o.status)) return false;
      if (f && f !== 'active' && o.status !== f) return false;
      if (!q) return true;
      return [o.sourceName, o.passengerName, o.driverName, o.phone, o.deliveryAddress]
        .some((v) => v && String(v).includes(q));
    });
    const assignable = (S.data.drivers || []).filter((d) => !d.banned && (T.driverClassOf ? T.driverClassOf(d) : d.driverClass) === 'delivery' && d.vehicleType === 'motorbike'); // v98 الدلفري صنفاً ودراجة
    $('ordersTableBody').innerHTML = orders.map((o) => {
      const items = o.items || [];
      const canAssign = ['accepted', 'preparing', 'ready', 'assigned'].includes(o.status);
      return `<tr>
        <td class="num">${fmtDateTime(o.createdAt)}</td>
        <td><span class="badge ${o.type === 'market' ? 'badge-new' : ''}">${icon(o.type === 'market' ? 'store' : 'food')}${T.orderTypeLabel(o.type)}</span>
          <br><span class="cell-main">${esc(o.sourceName || '—')}</span>
          ${o.sourceAddress ? `<br><span class="cell-sub">${esc(o.sourceAddress)}</span>` : ''}</td>
        <td><span class="cell-main">${esc(o.passengerName || '—')}</span>
          ${o.phone ? `<br><span class="cell-sub num">${esc(o.phone)}</span>` : ''}
          <br><span class="cell-sub">${esc(o.deliveryAddress || '')}</span></td>
        <td>${items.map((i) => `${fmtNum(i.qty || 1)} × ${esc(i.name)}`).join('<br>') || '—'}
          ${o.note ? `<br><span class="cell-sub">ملاحظة: ${esc(o.note)}</span>` : ''}</td>
        <td class="num"><b>${fmt(o.total)}</b>
          <br><span class="cell-sub">أصناف ${fmt(o.subtotal)} + ${o.priceIncludesDelivery ? 'التوصيل مشمول في الأسعار' : `توصيل ${fmt(o.deliveryFee)}`}</span>
          <br><span class="cell-sub">${o.payment === 'wallet' ? 'محفظة' : o.payment === 'superqi' ? 'سوبر كي' : 'نقداً'}${o.commission ? ` • عمولة ${fmt(o.commission)}` : ''}</span></td>
        <td>${esc(o.driverName || (o.driver && o.driver.name) || 'لم يُسند بعد')}</td>
        <td>${orderPill(o.status)}${o.merchantStatus ? `<br><span class="cell-sub">موافقة التاجر: ${o.merchantStatus === 'pending' ? 'بانتظار الرد' : o.merchantStatus === 'accepted' ? 'وافق' : o.merchantStatus === 'rejected' ? 'رفض' : 'انتهت المهلة'}</span>` : ''}</td>
        <td><div class="row-actions">
          ${o.status === 'pending_merchant' ? `<button class="mini-act" type="button" data-order-status="accepted" data-id="${esc(o.id)}">${icon('check')}موافقة الإدارة نيابة عن التاجر</button>` : ''}
          ${['accepted', 'new'].includes(o.status) ? `<button class="mini-act" type="button" data-order-status="preparing" data-id="${esc(o.id)}">${icon('clock')}بدء التحضير</button>` : ''}
          ${o.status === 'preparing' ? `<button class="mini-act" type="button" data-order-status="ready" data-id="${esc(o.id)}">${icon('check')}الطلب جاهز</button>` : ''}
          ${['awaiting_payment','pending_merchant','accepted','new','preparing','ready','assigned','at_source'].includes(o.status) ? `<button class="mini-act danger" type="button" data-order-status="cancelled" data-id="${esc(o.id)}">${icon('x')}إلغاء الطلب</button>` : ''}
          ${canAssign ? `<span class="assign-row">
            <select class="input" data-assign-select="${esc(o.id)}" aria-label="اختر سائقاً للإسناد">
              <option value="">${assignable.length ? 'إسناد إلى سائق دلفري (دراجة)…' : 'لا يوجد سائق دراجة (دلفري) مسجل بعد'}</option>
              ${assignable.map((d) => `<option value="${esc(d.id)}" ${o.driverId === d.id ? 'selected' : ''}>${esc(d.name)} — ${T.vehicleLabel(d)}${d.status === 'online' ? ' • متصل' : ' • غير متصل'}</option>`).join('')}
            </select>
            <button class="mini-act yellow" type="button" data-assign="${esc(o.id)}">${icon('bike')}إسناد</button>
          </span>` : ''}
        </div></td>
      </tr>`;
    }).join('');
    $('ordersEmpty').innerHTML = orders.length ? ''
      : T.emptyState('bag', 'لا طلبات توصيل مطابقة',
        'طلبات الزبائن من المطاعم والسوبر ماركت ستظهر هنا حية فور وصولها لإدارتها وإسنادها للسائقين.');
    $('ordersTableBody').querySelectorAll('[data-order-status]').forEach((el) => {
      el.addEventListener('click', async () => {
        const status = el.dataset.orderStatus;
        const labels = {
          accepted: 'الموافقة على هذا الطلب نيابة عن المطعم/المتجر؟',
          preparing: 'بدء تحضير هذا الطلب؟', ready: 'تعليم الطلب كجاهز للاستلام؟',
          cancelled: 'إلغاء هذا الطلب؟ سيُبلَّغ الزبون والسائق فوراً.',
        };
        if (!await T.confirmDialog(labels[status] || 'تنفيذ؟')) return;
        el.disabled = true;
        try {
          await api(`/api/admin/orders/${encodeURIComponent(el.dataset.id)}/status`,
            { method: 'POST', body: { status }, token: S.token });
          toast('حُدّثت حالة الطلب');
          loadOverview();
        } catch (e) { toast(e.message); el.disabled = false; }
      });
    });
    $('ordersTableBody').querySelectorAll('[data-assign]').forEach((el) => {
      el.addEventListener('click', async () => {
        const select = $('ordersTableBody').querySelector(`[data-assign-select="${el.dataset.assign}"]`);
        const driverId = select && select.value;
        if (!driverId) { toast('اختر سائقاً من القائمة أولاً'); return; }
        el.disabled = true;
        try {
          await api(`/api/admin/orders/${encodeURIComponent(el.dataset.assign)}/assign`,
            { method: 'POST', body: { driverId }, token: S.token });
          toast('أُسند الطلب إلى السائق');
          loadOverview();
        } catch (e) { toast(e.message); el.disabled = false; }
      });
    });
  }

  /* ---------- مطاعم / متاجر وقوائمها ---------- */
  const sourceFields = (kind, entity) => [
    { key: 'name', label: kind === 'restaurant' ? 'اسم المطعم' : 'اسم المتجر', required: true },
    { key: 'category', label: 'التصنيف', placeholder: kind === 'restaurant' ? 'مثال: مشويات، بيتزا، أكلات عراقية' : 'مثال: مواد غذائية، خضار وفواكه' },
    { key: 'description', label: 'وصف', type: 'textarea', placeholder: 'وصف قصير يظهر للزبائن' },
    { key: 'address', label: 'العنوان', span: true, placeholder: 'الحي، الشارع، أقرب نقطة دالة' },
    { key: 'lat', label: 'خط العرض (lat)', type: 'number', step: 'any', ltr: true },
    { key: 'lng', label: 'خط الطول (lng)', type: 'number', step: 'any', ltr: true },
    { key: 'imageUrl', label: 'الصورة من الاستوديو', type: 'image', span: true },
    { key: 'openTime', label: 'وقت الفتح', type: 'time' },
    { key: 'closeTime', label: 'وقت الإغلاق', type: 'time' },
    { key: 'minOrder', label: 'الحد الأدنى للطلب (د.ع)', type: 'number', min: 0, step: 250 },
    { key: 'deliveryFee', label: 'رسم توصيل خاص (اختياري — فارغ = تسعيرة التوصيل العامة)', type: 'number', min: 0, step: 250 },
    { key: 'instagram', label: 'إنستغرام (@المعرّف أو رابط الصفحة)', placeholder: '@my.restaurant', ltr: true },
    ...(kind === 'restaurant' ? [] : [{ key: 'shopKind', label: 'قسم المحل عند الزبون', type: 'select',
      options: [['', 'سوبر ماركت'], ['حلويات', 'حلويات'], ['خضروات', 'خضروات'], ['صيدلية', 'صيدلية'],
        ...((entity && entity.shopKind && !['حلويات', 'خضروات', 'خضار', 'صيدلية'].includes(entity.shopKind))
          ? [[entity.shopKind, entity.shopKind]] : [])] }]),
    { key: 'priceIncludesDelivery', label: 'الأسعار تشمل التوصيل (لا رسم إضافي على الزبون)', type: 'checkbox' },
    { key: 'isOpen', label: 'مفتوح الآن لاستقبال الطلبات', type: 'checkbox' },
    { key: 'active', label: 'مفعّل ويظهر للزبائن', type: 'checkbox' },
  ];
  function sourceRowHtml(e, kind) {
    const open = T.isOpenNow(e);
    return `<div class="list-row" style="cursor:default;align-items:flex-start">
      ${T.thumbHtml(e.imageUrl, kind === 'restaurant' ? 'food' : 'store', 'thumb-sm')}
      <span class="row-main">
        <span class="row-title">${esc(e.name || '—')}</span>
        ${e.approvalStatus === 'pending' ? ' <span class="approval-badge">أنشأه تاجر — بانتظار موافقتك</span>'
          : e.approvalStatus === 'rejected' ? ' <span class="approval-badge rejected">مرفوض</span>' : ''}
        ${e.priceIncludesDelivery ? ' <span class="incl-badge">الأسعار تشمل التوصيل</span>' : ''}
        ${e.instagram ? ` <a class="ig-btn" href="${esc(e.instagramUrl || ('https://www.instagram.com/' + e.instagram + '/'))}" target="_blank" rel="noopener">${icon('instagram')}@${esc(e.instagram)}</a>` : ''}
        ${e.active === false ? ' <span class="badge badge-grey">غير مفعّل</span>' : ''}
        <span class="open-badge ${open ? '' : 'closed'}"><i></i>${open ? 'مفتوح الآن' : 'مغلق الآن'}</span>
        <br><span class="row-sub">${esc([e.category, e.address, T.hoursLabel(e)].filter(Boolean).join(' • '))}</span>
        <br><span class="row-sub">${e.minOrder ? `الحد الأدنى ${fmt(e.minOrder)}` : 'بلا حد أدنى'}${e.deliveryFee != null ? ` • رسم التوصيل ${fmt(e.deliveryFee)}` : ' • رسم التوصيل بالتسعيرة العامة'}</span>
      </span>
      <span class="row-actions">
        ${e.approvalStatus === 'pending' ? `<button class="mini-act yellow" type="button" data-src-approve="${esc(e.id)}">${icon('check')}اعتماد وإظهار للزبائن</button>
        <button class="mini-act danger" type="button" data-src-reject="${esc(e.id)}">${icon('x')}رفض</button>` : ''}
        <button class="mini-act" type="button" data-src-items="${esc(e.id)}">${icon('list')}${kind === 'restaurant' ? 'القائمة' : 'المنتجات'}</button>
        <button class="mini-act" type="button" data-src-edit="${esc(e.id)}">${icon('edit')}تعديل</button>
        <button class="mini-act danger" type="button" data-src-del="${esc(e.id)}">${icon('trash')}حذف</button>
      </span>
    </div>`;
  }
  function renderSourceAdmin(kind) {
    if (!S.data) return;
    const isRest = kind === 'restaurant';
    const list = (isRest ? S.data.restaurants : S.data.stores) || [];
    const listEl = $(isRest ? 'restaurantsList' : 'storesList');
    const emptyEl = $(isRest ? 'restaurantsEmpty' : 'storesEmpty');
    listEl.innerHTML = list.map((e) => sourceRowHtml(e, kind)).join('');
    emptyEl.innerHTML = list.length ? ''
      : T.emptyState(isRest ? 'food' : 'store',
        isRest ? 'لا مطاعم مسجلة بعد' : 'لا متاجر مسجلة بعد',
        isRest
          ? 'أضف أول مطعم حقيقي بقائمته وأسعاره، وسيظهر للزبائن فور تفعيله.'
          : 'أضف أول متجر حقيقي بمنتجاته وأسعاره ومخزونه، وسيظهر للزبائن فور تفعيله.');
    listEl.querySelectorAll('[data-src-approve],[data-src-reject]').forEach((el) => el.addEventListener('click', async () => {
      const approve = el.hasAttribute('data-src-approve');
      const srcId = approve ? el.dataset.srcApprove : el.dataset.srcReject;
      let reason = '';
      if (!approve) {
        reason = await T.promptDialog('سبب رفض المتجر (يصل التاجر ليعدّل بياناته):', '');
        if (reason === null) return;
      }
      el.disabled = true;
      try {
        await api(`/api/admin/${isRest ? 'restaurants' : 'stores'}/${encodeURIComponent(srcId)}`, {
          method: 'PUT', token: S.token,
          body: approve ? { approvalStatus: 'approved' }
            : { approvalStatus: 'rejected', approvalRejectReason: reason.trim() },
        });
        toast(approve ? 'اعتُمد المتجر وصار يظهر للزبائن' : 'رُفض المتجر وأُبلغ التاجر بالسبب');
        loadOverview();
      } catch (err) { toast(err.message); el.disabled = false; }
    }));
    listEl.querySelectorAll('[data-src-edit]').forEach((el) => el.addEventListener('click', () => {
      const e = list.find((x) => x.id === el.dataset.srcEdit);
      if (e) openSourceForm(kind, e);
    }));
    listEl.querySelectorAll('[data-src-del]').forEach((el) => el.addEventListener('click', async () => {
      const e = list.find((x) => x.id === el.dataset.srcDel);
      if (!await T.confirmDialog(`حذف «${e ? e.name : ''}» نهائياً مع ${isRest ? 'قائمته' : 'منتجاته'}؟`)) return;
      try {
        await api(`/api/admin/${isRest ? 'restaurants' : 'stores'}/${encodeURIComponent(el.dataset.srcDel)}`,
          { method: 'DELETE', token: S.token });
        toast('حُذف بنجاح');
        if (isRest && S.selectedRestaurant === el.dataset.srcDel) {
          S.selectedRestaurant = null; $('menuCard').classList.add('hidden');
        }
        if (!isRest && S.selectedStore === el.dataset.srcDel) {
          S.selectedStore = null; $('productsCard').classList.add('hidden');
        }
        loadOverview();
      } catch (err) { toast(err.message); }
    }));
    listEl.querySelectorAll('[data-src-items]').forEach((el) => el.addEventListener('click', () => {
      const e = list.find((x) => x.id === el.dataset.srcItems);
      if (e) openSourceItems(kind, e);
    }));
  }
  function renderRestaurants() { renderSourceAdmin('restaurant'); }
  function renderStores() { renderSourceAdmin('market'); }
  function openSourceForm(kind, entity) {
    const isRest = kind === 'restaurant';
    const edit = Boolean(entity);
    openEntityForm({
      title: edit ? `تعديل ${entity.name || ''}` : (isRest ? 'إضافة مطعم جديد' : 'إضافة متجر جديد'),
      sub: 'البيانات الحقيقية فقط — تظهر للزبائن كما تكتبها هنا.',
      fields: sourceFields(kind, entity),
      mapPicker: true,
      values: edit ? { ...entity, instagram: entity.instagram ? '@' + entity.instagram : '',
        priceIncludesDelivery: Boolean(entity.priceIncludesDelivery),
        isOpen: entity.isOpen !== false, active: entity.active !== false }
        : { isOpen: true, active: true, priceIncludesDelivery: false },
      onSave: async (v) => {
        const base = `/api/admin/${isRest ? 'restaurants' : 'stores'}`;
        if (edit) await api(`${base}/${encodeURIComponent(entity.id)}`, { method: 'PUT', body: v, token: S.token });
        else await api(base, { method: 'POST', body: v, token: S.token });
        toast(edit ? 'حُفظت التعديلات' : 'أُضيف بنجاح ويظهر للزبائن الآن');
        loadOverview();
      },
    });
  }
  async function fetchSourceItems(kind, entity) {
    const isRest = kind === 'restaurant';
    const embedded = isRest ? entity.menu : entity.products;
    if (Array.isArray(embedded)) return embedded;
    const data = await api(`/${isRest ? 'api/restaurants' : 'api/stores'}/${encodeURIComponent(entity.id)}`,
      { token: S.token });
    const full = data.restaurant || data.store || data;
    return full.menu || full.products || data.menu || data.products || [];
  }
  async function openSourceItems(kind, entity) {
    const isRest = kind === 'restaurant';
    if (isRest) S.selectedRestaurant = entity.id; else S.selectedStore = entity.id;
    const card = $(isRest ? 'menuCard' : 'productsCard');
    card.classList.remove('hidden');
    $(isRest ? 'menuTitle' : 'productsTitle').textContent =
      isRest ? `قائمة ${entity.name || 'المطعم'}` : `منتجات ${entity.name || 'المتجر'}`;
    const listEl = $(isRest ? 'menuList' : 'productsList');
    listEl.innerHTML = T.skeleton(3);
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const items = await fetchSourceItems(kind, entity);
      if (isRest) S.menuCache[entity.id] = items; else S.productsCache[entity.id] = items;
      renderSourceItems(kind, entity, items);
    } catch (e) {
      listEl.innerHTML = T.emptyState('alert', 'تعذّر تحميل الأصناف', e.message);
    }
  }
  function renderSourceItems(kind, entity, items) {
    const isRest = kind === 'restaurant';
    const listEl = $(isRest ? 'menuList' : 'productsList');
    const emptyEl = $(isRest ? 'menuEmpty' : 'productsEmpty');
    listEl.innerHTML = items.map((i) => `
      <div class="list-row merchant-item-row" style="cursor:default">
        ${T.thumbHtml(i.imageUrl, isRest ? 'food' : 'box', 'thumb-sm')}
        <span class="row-main merchant-item-main">
          <span class="row-title">${esc(i.name || 'صنف')}</span>
          ${[i.category, i.description, i.unit].filter(Boolean).length
            ? `<span class="row-sub">${esc([i.category, i.description, i.unit].filter(Boolean).join(' • '))}</span>` : ''}
          <span class="merchant-item-price">${T.itemPriceHtml(i)}</span>
          <span class="row-sub">${i.available === false ? 'غير متوفر' : 'متوفر'}${!isRest && typeof i.stock === 'number' ? ` • المخزون ${fmtNum(i.stock)}` : ''}</span>
        </span>
        <span class="row-actions merchant-item-actions">
          <button class="mini-act" type="button" data-item-edit="${esc(i.id)}">${icon('edit')}تعديل</button>
          <button class="mini-act danger" type="button" data-item-del="${esc(i.id)}">${icon('trash')}حذف</button>
        </span>
      </div>`).join('');
    emptyEl.innerHTML = items.length ? ''
      : T.emptyState(isRest ? 'food' : 'box',
        isRest ? 'القائمة فارغة' : 'لا منتجات بعد',
        'أضف الأصناف الحقيقية بأسعارها من زر الإضافة أعلاه.');
    listEl.querySelectorAll('[data-item-edit]').forEach((el) => el.addEventListener('click', () => {
      const item = items.find((x) => x.id === el.dataset.itemEdit);
      if (item) openItemForm(kind, entity, item);
    }));
    listEl.querySelectorAll('[data-item-del]').forEach((el) => el.addEventListener('click', async () => {
      const item = items.find((x) => x.id === el.dataset.itemDel);
      if (!await T.confirmDialog(`حذف «${item ? item.name : ''}»؟`)) return;
      try {
        const base = isRest
          ? `/api/admin/restaurants/${encodeURIComponent(entity.id)}/menu/${encodeURIComponent(el.dataset.itemDel)}`
          : `/api/admin/stores/${encodeURIComponent(entity.id)}/products/${encodeURIComponent(el.dataset.itemDel)}`;
        await api(base, { method: 'DELETE', token: S.token });
        toast('حُذف الصنف');
        await loadOverview();
        const fresh = ((isRest ? S.data.restaurants : S.data.stores) || []).find((x) => x.id === entity.id);
        openSourceItems(kind, fresh || entity);
      } catch (err) { toast(err.message); }
    }));
  }
  function openItemForm(kind, entity, item) {
    const isRest = kind === 'restaurant';
    const edit = Boolean(item);
    const sources = ((isRest ? S.data?.restaurants : S.data?.stores) || []);
    if (!entity && !sources.length) {
      toast(isRest ? 'أضف مطعماً أولاً ثم أضف أطباقه' : 'أضف متجراً أولاً ثم أضف منتجاته');
      openSourceForm(kind, null);
      return;
    }
    const sourceField = entity ? [] : [{
      key: 'sourceId', label: isRest ? 'المطعم' : 'المتجر', type: 'select', span: true,
      options: sources.map((x) => [x.id, x.name || '—']),
    }];
    const fields = [...sourceField, ...(isRest ? [
      { key: 'name', label: 'اسم الصنف', required: true },
      { key: 'category', label: 'القسم', placeholder: 'مثال: مشويات، مقبلات، حلويات' },
      { key: 'description', label: 'وصف', type: 'textarea' },
      { key: 'price', label: 'السعر قبل الخصم (د.ع)', type: 'number', required: true, min: 0, step: 250 },
      { key: 'discountType', label: 'خصم على الصنف (اختياري)', type: 'select',
        options: [['', 'بدون خصم'], ['percent', 'نسبة مئوية %'], ['amount', 'مبلغ ثابت (د.ع)']] },
      { key: 'discountValue', label: 'قيمة الخصم', type: 'number', min: 0, step: 'any', placeholder: 'مثال: 20 أو 2000' },
      { key: 'imageUrl', label: 'الصورة من الاستوديو', type: 'image', span: true },
      { key: 'available', label: 'متوفر للطلب الآن', type: 'checkbox' },
    ] : [
      { key: 'name', label: 'اسم المنتج', required: true },
      { key: 'category', label: 'القسم', placeholder: 'مثال: ألبان، خضار، منظفات' },
      { key: 'price', label: 'السعر قبل الخصم (د.ع)', type: 'number', required: true, min: 0, step: 250 },
      { key: 'discountType', label: 'خصم على الصنف (اختياري)', type: 'select',
        options: [['', 'بدون خصم'], ['percent', 'نسبة مئوية %'], ['amount', 'مبلغ ثابت (د.ع)']] },
      { key: 'discountValue', label: 'قيمة الخصم', type: 'number', min: 0, step: 'any', placeholder: 'مثال: 20 أو 2000' },
      { key: 'unit', label: 'الوحدة', placeholder: 'مثال: كغم، علبة، لتر' },
      { key: 'stock', label: 'المخزون المتوفر', type: 'number', min: 0, step: 1 },
      { key: 'imageUrl', label: 'الصورة من الاستوديو', type: 'image', span: true },
      { key: 'available', label: 'متوفر للطلب الآن', type: 'checkbox' },
    ])];
    openEntityForm({
      title: edit ? `تعديل ${item.name || ''}` : (isRest ? '+ إضافة طبق' : '+ إضافة منتج'),
      sub: entity ? `في ${entity.name || ''}` : (isRest ? 'اختر المطعم ثم أدخل بيانات الطبق' : 'اختر المتجر ثم أدخل بيانات المنتج'),
      saveLabel: edit ? 'حفظ التعديلات' : (isRest ? 'إضافة الطبق' : 'إضافة المنتج'),
      fields,
      values: edit ? { ...item, price: item.originalPrice != null ? item.originalPrice : item.price, available: item.available !== false }
        : { available: true, sourceId: sources[0] && sources[0].id },
      onSave: async (v) => {
        const target = entity || sources.find((x) => x.id === v.sourceId) || sources[0];
        delete v.sourceId;
        if (!v.discountType) { v.discountType = null; v.discountValue = 0; }
        const base = isRest
          ? `/api/admin/restaurants/${encodeURIComponent(target.id)}/menu`
          : `/api/admin/stores/${encodeURIComponent(target.id)}/products`;
        if (edit) await api(`${base}/${encodeURIComponent(item.id)}`, { method: 'PUT', body: v, token: S.token });
        else await api(base, { method: 'POST', body: v, token: S.token });
        toast(edit ? 'حُفظت التعديلات' : (isRest ? 'أُضيف الطبق' : 'أُضيف المنتج'));
        await loadOverview();
        const fresh = ((isRest ? S.data.restaurants : S.data.stores) || []).find((x) => x.id === target.id);
        openSourceItems(kind, fresh || target);
      },
    });
  }

  /* ---------- حسابات التجار ---------- */
  function renderMerchants() {
    if (!S.data) return;
    const settings = S.data.merchantSettings || {};
    const timeoutEl = $('approvalTimeoutMin');
    if (document.activeElement !== timeoutEl) timeoutEl.value = settings.approvalTimeoutMin || 10;
    const q = $('merchantsSearch').value.trim();
    const list = (S.data.merchants || []).filter((m) => !q
      || [m.name, m.phone, ...(m.sources || []).map((x) => x.name)]
        .some((v) => v && String(v).includes(q)));
    $('merchantsList').innerHTML = list.map((m) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('briefcase')}</span>
        <span class="row-main">
          <span class="row-title">${esc(m.name || '—')}</span> ${bannedBadge(m)}
          ${m.active === false ? ' <span class="badge badge-grey">موقوف</span>' : ' <span class="badge">مفعّل</span>'}
          <br><span class="row-sub num">${esc(m.phone || '')}</span>
          <br><span class="row-sub">مرتبط بـ: ${esc((m.sources || []).map((x) => x.name).join('، ') || 'لا مصدر بعد')}</span>
          <br><span class="row-sub">بانتظار موافقته ${fmtNum(m.sales?.ordersPending || 0)} • مبيعات اليوم ${fmt(m.sales?.salesToday || 0)} • مُسلّمة ${fmtNum(m.sales?.ordersDelivered || 0)}</span>
        </span>
        <span class="row-actions">
          <button class="mini-act" type="button" data-merchant-edit="${esc(m.id)}">${icon('edit')}تعديل والربط</button>
          <button class="mini-act warn" type="button" data-password-reset="merchant" data-id="${esc(m.id)}" data-name="${esc(m.name || '')}" data-phone="${esc(m.phone || '')}">${icon('lock')}تصفير كلمة السر</button>
          ${m.banned
            ? `<button class="mini-act" type="button" data-unban="merchant" data-id="${esc(m.id)}" data-name="${esc(m.name || '')}">${icon('check')}رفع الحظر</button>`
            : `<button class="mini-act danger" type="button" data-ban="merchant" data-id="${esc(m.id)}" data-name="${esc(m.name || '')}">${icon('ban')}حظر التاجر</button>`}
          <button class="mini-act danger" type="button" data-merchant-del="${esc(m.id)}">${icon('trash')}حذف الحساب</button>
        </span>
      </div>`).join('');
    $('merchantsEmpty').innerHTML = list.length ? ''
      : T.emptyState('briefcase', 'لا حسابات تجار بعد',
        'أنشئ حساباً لصاحب المطعم أو السوبر ماركت واربطه بمصدره، فيوافق على الطلبات من صفحة التاجر قبل تحضيرها.');
    $('merchantsList').querySelectorAll('[data-merchant-edit]').forEach((el) =>
      el.addEventListener('click', () => {
        const m = (S.data.merchants || []).find((x) => x.id === el.dataset.merchantEdit);
        if (m) openMerchantForm(m);
      }));
    $('merchantsList').querySelectorAll('[data-merchant-del]').forEach((el) =>
      el.addEventListener('click', async () => {
        if (!await T.confirmDialog('حذف حساب التاجر نهائياً؟ سيُسجَّل خروجه فوراً.')) return;
        try {
          await api(`/api/admin/merchants/${encodeURIComponent(el.dataset.merchantDel)}`,
            { method: 'DELETE', token: S.token });
          toast('حُذف حساب التاجر');
          loadOverview();
        } catch (e) { toast(e.message); }
      }));
    bindPasswordResetButtons($('merchantsList'));
    bindBanButtons($('merchantsList'));
  }
  function openMerchantForm(merchant) {
    const edit = Boolean(merchant);
    const options = [
      ...((S.data?.restaurants) || []).map((r) => ['restaurant:' + r.id, 'مطعم: ' + (r.name || '—')]),
      ...((S.data?.stores) || []).map((x) => ['market:' + x.id, (x.shopKind || 'سوبر ماركت') + ': ' + (x.name || '—')]),
    ];
    openEntityForm({
      title: edit ? `تعديل حساب ${merchant.name || ''}` : 'إضافة حساب تاجر',
      sub: 'أعطِ التاجر رقم هاتفه وكلمة السر للدخول إلى صفحة التاجر، واربطه بمطعمه أو متجره لتصله الطلبات للموافقة.',
      saveLabel: edit ? 'حفظ التعديلات' : 'إنشاء حساب التاجر',
      fields: [
        { key: 'name', label: 'اسم التاجر / المطعم / المتجر', required: true },
        { key: 'phone', label: 'رقم الهاتف', type: 'tel', required: true, ltr: true, placeholder: '07xxxxxxxxx' },
        { key: 'password', label: edit ? 'كلمة سر جديدة (اختيارية)' : 'كلمة السر الأولية', type: 'password', required: !edit, placeholder: '٦ أحرف على الأقل' },
        { key: 'sourceRefs', label: 'المطاعم / المتاجر المرتبطة بهذا الحساب', type: 'checks', options },
        { key: 'active', label: 'الحساب مفعّل', type: 'checkbox' },
      ],
      values: edit ? { ...merchant, password: '', active: merchant.active !== false } : { active: true, sourceRefs: [] },
      onSave: async (v) => {
        if (!/^07\d{9}$/.test(v.phone.replace(/[\s-]/g, ''))) {
          throw new Error('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
        }
        if (edit && !v.password) delete v.password;
        if (edit) {
          await api(`/api/admin/merchants/${encodeURIComponent(merchant.id)}`,
            { method: 'PUT', body: v, token: S.token });
          toast('حُدّث حساب التاجر وربطه');
        } else {
          await api('/api/admin/merchants', { method: 'POST', body: v, token: S.token });
          toast('أُنشئ حساب التاجر — يدخل الآن من صفحة التاجر');
        }
        loadOverview();
      },
    });
  }

  /* ---------- سجل الإجراءات الإدارية ---------- */
  function renderActions() {
    if (!S.data) return;
    const list = S.data.adminActions || [];
    const actionLabels = {
      ban: 'حظر حساب', unban: 'رفع حظر', banned: 'حظر حساب', unbanned: 'رفع حظر',
      driver_created: 'تسجيل سائق', driver_updated: 'تعديل سائق',
      restaurant_created: 'إضافة مطعم', store_created: 'إضافة متجر',
      order_assigned: 'إسناد طلب', order_status: 'تغيير حالة طلب',
      pricing_updated: 'تحديث التسعير', wallet_adjust: 'تعديل محفظة',
      password_reset: 'تصفير كلمة السر',
    };
    const targetLabels = { driver: 'سائق', passenger: 'زبون', merchant: 'تاجر', restaurant: 'مطعم', store: 'متجر', order: 'طلب' };
    $('actionsTableBody').innerHTML = list.map((a) => `<tr>
      <td class="num">${fmtDateTime(a.createdAt)}</td>
      <td><span class="cell-main">${esc(actionLabels[a.action] || a.action || 'إجراء')}</span></td>
      <td>${esc(targetLabels[a.targetType] || a.targetType || '')}${a.targetName ? ` — ${esc(a.targetName)}` : ''}</td>
      <td>${esc(a.reason || '—')}</td>
    </tr>`).join('');
    $('actionsEmpty').innerHTML = list.length ? ''
      : T.emptyState('list', 'لا إجراءات مسجلة بعد',
        'الحظر ورفعه وتسجيل السائقين وغيرها من إجراءات اللوحة ستُحفظ هنا بوقتها وسببها.');
  }

  /* ---------- الدفع وسوبر كي ---------- */
  let superQiDirty = false;
  function renderPayments() {
    if (!S.data) return;
    const cfg = (S.data.paymentSettings && S.data.paymentSettings.superqi) || {};
    $('superQiStatus').innerHTML = cfg.active
      ? `<div class="banner banner-info" style="margin:0">${icon('check')}<div><b>سوبر كي مفعّل للزبائن</b>البيئة: ${cfg.environment === 'production' ? 'الإنتاج' : 'Sandbox للاختبار'} — تظهر الطريقة في المشاوير والتوصيل.</div></div>`
      : cfg.configured
        ? `<div class="banner banner-warn" style="margin:0">${icon('clock')}<div><b>بيانات التاجر محفوظة لكن التفعيل موقوف</b>لن يظهر سوبر كي للزبون حتى تفعّله من النموذج.</div></div>`
        : `<div class="banner banner-warn" style="margin:0">${icon('alert')}<div><b>سوبر كي غير مهيأ بعد</b>أدخل بيانات محطة التاجر من كي كارد. الخيار مخفي عن الزبون حالياً.</div></div>`;
    if (!superQiDirty) {
      $('qiEnabled').value = String(Boolean(cfg.enabled));
      $('qiEnvironment').value = cfg.environment || 'sandbox';
      $('qiTerminalId').value = cfg.terminalId || '';
      $('qiUsername').value = cfg.username || '';
      $('qiBaseUrl').value = cfg.baseUrl || '';
      $('qiPublicBaseUrl').value = cfg.publicBaseUrl || '';
      $('qiMerchantName').value = cfg.merchantName || 'وصلني';
      $('qiSecretsNote').textContent =
        `كلمة السر: ${cfg.hasPassword ? 'محفوظة على الخادم' : 'غير مدخلة'} • المفتاح العام: ${cfg.hasGatewayPublicKey ? 'محفوظ على الخادم' : 'غير مدخل'}`
        + (cfg.envManaged ? ' • بعض القيم تأتي من متغيرات بيئة الخادم وتتقدّم على هذه الإعدادات.' : '');
    }
    const labels = { pending: 'بانتظار الدفع', success: 'ناجح', failed: 'فاشل', cancelled: 'ملغي', refunded: 'مُسترد', refund_pending: 'جارٍ الاسترداد' };
    const list = S.data.payments || [];
    $('paymentsTableBody').innerHTML = list.map((pay) => `<tr>
      <td class="num">${fmtDateTime(pay.createdAt)}</td>
      <td><span class="cell-main num">${esc(String(pay.reference || '').slice(0, 8))}…</span><br><span class="cell-sub num">${esc(pay.providerPaymentId || '—')}</span></td>
      <td>${pay.purpose === 'order' ? 'طلب توصيل' : 'مشوار'}</td>
      <td class="num"><b>${fmt(pay.amount)}</b></td>
      <td><span class="status-pill"><i></i>${labels[pay.status] || esc(pay.status)}</span></td>
      <td>${pay.refundStatus ? esc(pay.refundStatus) : '—'}</td>
      <td><div style="display:flex;gap:6px;flex-wrap:wrap">
        ${pay.status === 'pending' ? `<button class="btn btn-ghost btn-sm" type="button" data-pay-status="${esc(pay.id)}">استعلام</button>` : ''}
        ${['pending', 'success'].includes(pay.status) ? `<button class="btn btn-danger btn-sm" type="button" data-pay-refund="${esc(pay.id)}">${pay.status === 'success' ? 'استرداد' : 'إلغاء'}</button>` : ''}
      </div></td>
    </tr>`).join('');
    $('paymentsEmpty').innerHTML = list.length ? ''
      : T.emptyState('card', 'لا مدفوعات سوبر كي بعد', 'ستظهر هنا كل عملية دفع حقيقية بعد تفعيل البوابة.');
    $('paymentsTableBody').querySelectorAll('[data-pay-status]').forEach((el) =>
      el.addEventListener('click', () => paymentAction(el.dataset.payStatus, 'status')));
    $('paymentsTableBody').querySelectorAll('[data-pay-refund]').forEach((el) =>
      el.addEventListener('click', async () => {
        if (await T.confirmDialog('تنفيذ إلغاء/استرداد هذه العملية عند بوابة الدفع؟')) paymentAction(el.dataset.payRefund, 'refund');
      }));
  }
  async function paymentAction(id, action) {
    try {
      await api(`/api/admin/payments/${encodeURIComponent(id)}/${action}`, {
        method: 'POST', body: {}, token: S.token,
      });
      toast(action === 'refund' ? 'أُرسل طلب الإلغاء/الاسترداد إلى البوابة' : 'حُدّثت حالة الدفع من البوابة');
      loadOverview();
    } catch (e) { toast(e.message, 5200); }
  }
  async function saveSuperQi(ev) {
    ev.preventDefault();
    const btn = $('btnSaveSuperQi'); btn.disabled = true;
    try {
      const body = {
        enabled: $('qiEnabled').value === 'true',
        environment: $('qiEnvironment').value,
        terminalId: $('qiTerminalId').value.trim(),
        username: $('qiUsername').value.trim(),
        baseUrl: $('qiBaseUrl').value.trim(),
        publicBaseUrl: $('qiPublicBaseUrl').value.trim(),
        merchantName: $('qiMerchantName').value.trim(),
      };
      if ($('qiPassword').value) body.password = $('qiPassword').value;
      if ($('qiPublicKey').value.trim()) body.gatewayPublicKey = $('qiPublicKey').value.trim();
      const data = await api('/api/admin/payment-settings', { method: 'POST', body, token: S.token });
      $('qiPassword').value = ''; $('qiPublicKey').value = '';
      superQiDirty = false;
      if (S.data) S.data.paymentSettings = { superqi: data.superqi };
      renderPayments();
      toast(data.superqi.active ? 'سوبر كي صار مفعّلاً للزبائن' : 'حُفظت إعدادات سوبر كي');
      loadOverview();
    } catch (e) { toast(e.message, 5600); }
    finally { btn.disabled = false; }
  }

  /* ---------- رسائل التحقق OTP ---------- */
  let smsDirty = false;
  function renderSms() {
    if (!S.data) return;
    const cfg = S.data.smsSettings || {};
    $('smsStatus').innerHTML = cfg.required
      ? `<div class="banner banner-info" style="margin:0">${icon('check')}<div><b>كود التحقق ملزم الآن للزبون والسائق</b>القناة: ${cfg.channel === 'whatsapp' ? 'واتساب' + (cfg.fallbackSms ? ' مع بديل SMS' : '') : 'رسالة SMS'} — ولا يُنشأ حساب ذاتي دون كود صحيح، وتعمل استعادة كلمة السر بالكود.</div></div>`
      : cfg.configured
        ? `<div class="banner banner-warn" style="margin:0">${icon('clock')}<div><b>المزود مضبوط لكن الإلزام موقوف</b>التسجيل يعمل دون كود حالياً. فعّل الإلزام من النموذج بعد نجاح إرسال تجريبي.</div></div>`
        : `<div class="banner banner-warn" style="margin:0">${icon('alert')}<div><b>OTP غير مضبوط بعد</b>أدخل مفتاح API واسم المرسل المسجل عند Bulk SMS Iraq. التسجيل يعمل دون كود حتى تضبطه وتفعّله.</div></div>`;
    if (!smsDirty) {
      $('smsEnabled').value = String(Boolean(cfg.enabled));
      $('smsChannel').value = cfg.channel || 'sms';
      $('smsFallback').value = String(Boolean(cfg.fallbackSms));
      $('smsSenderId').value = cfg.senderId || '';
      $('smsBaseUrl').value = cfg.baseUrl || 'https://api.bulksmsiraq.com/api';
      $('smsSecretsNote').textContent =
        `مفتاح API: ${cfg.hasApiKey ? 'محفوظ على الخادم ولا يظهر هنا' : 'غير مدخل'}`
        + (cfg.envManaged ? ' • بعض القيم تأتي من متغيرات بيئة الخادم (SMS_*) وتتقدّم على هذه الإعدادات.' : '');
    }
    $('smsFallback').disabled = $('smsChannel').value !== 'whatsapp';
  }
  async function saveSms(ev) {
    ev.preventDefault();
    const btn = $('btnSaveSms'); btn.disabled = true;
    try {
      const body = {
        enabled: $('smsEnabled').value === 'true',
        channel: $('smsChannel').value,
        fallbackSms: $('smsFallback').value === 'true',
        senderId: $('smsSenderId').value.trim(),
        baseUrl: $('smsBaseUrl').value.trim(),
      };
      if ($('smsApiKey').value) body.apiKey = $('smsApiKey').value;
      const data = await api('/api/admin/sms-settings', { method: 'POST', body, token: S.token });
      $('smsApiKey').value = '';
      smsDirty = false;
      if (S.data) S.data.smsSettings = data.sms;
      renderSms();
      toast(data.sms.required
        ? 'كود التحقق صار ملزماً للزبون والسائق'
        : 'حُفظت إعدادات OTP — الإلزام يبدأ بعد ضبط المفتاح والمرسل والتفعيل', 5200);
      loadOverview();
    } catch (e) { toast(e.message, 5600); }
    finally { btn.disabled = false; }
  }
  function smsResultHtml(html, ok) {
    $('smsTestResult').innerHTML = `<div class="banner ${ok ? 'banner-info' : 'banner-warn'}" style="margin:0">${icon(ok ? 'check' : 'alert')}<div>${html}</div></div>`;
  }
  async function testSms() {
    const phone = $('smsTestPhone').value.replace(/[\s-]/g, '');
    if (!/^07\d{9}$/.test(phone)) { toast('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07'); return; }
    const btn = $('btnSmsTest'); btn.disabled = true;
    try {
      const data = await api('/api/admin/sms-settings/test', {
        method: 'POST', body: { phone }, token: S.token,
      });
      smsResultHtml(`<b>أُرسل كود تجريبي حقيقي عبر ${data.channel === 'whatsapp' ? 'واتساب' : 'SMS'} إلى ${esc(phone)}</b>`
        + (data.balance !== null && data.balance !== undefined
          ? `رصيد المزود الحالي: ${esc(String(data.balance))}` : 'تعذّرت قراءة الرصيد من المزود.'), true);
    } catch (e) {
      smsResultHtml(`<b>فشل الإرسال التجريبي</b>${esc(e.message)}`, false);
    } finally { btn.disabled = false; }
  }
  async function loadSmsBalance() {
    const btn = $('btnSmsBalance'); btn.disabled = true;
    try {
      const data = await api('/api/admin/sms-settings?balance=1', { token: S.token });
      if (data.balance !== null && data.balance !== undefined) {
        smsResultHtml(`<b>رصيد المزود الحالي: ${esc(String(data.balance))}</b>`, true);
      } else {
        smsResultHtml(`<b>تعذّرت قراءة الرصيد</b>${esc(data.balanceError || 'المزود لم يعيد رصيداً')}`, false);
      }
    } catch (e) { smsResultHtml(`<b>تعذّرت قراءة الرصيد</b>${esc(e.message)}`, false); }
    finally { btn.disabled = false; }
  }

  /* ---------- تنقل وربط ---------- */

  /* ---------- التقارير والتسويات ---------- */
  async function loadReport() {
    try {
      const period = $('reportPeriod').value || 'day';
      const data = await api(`/api/admin/reports?period=${encodeURIComponent(period)}`, { token: S.token });
      S.report = data.report;
      renderReports();
    } catch (e) { toast(e.message); }
  }
  function renderReports() {
    const r = S.report;
    if (!r) {
      $('reportTotals').innerHTML = '<p class="muted small">جارٍ تحميل التقرير…</p>';
      return;
    }
    const t = r.totals || {};
    const cards = [
      ['مشاوير مكتملة', fmtNum(t.rides || 0)], ['إيراد المشاوير', fmt(t.rideRevenue || 0)],
      ['عمولة المشاوير', fmt(t.rideCommission || 0)], ['طلبات مسلّمة', fmtNum(t.orders || 0)],
      ['مبيعات التجار', fmt(t.orderSales || 0)], ['عمولة التوصيل', fmt(t.orderCommission || 0)],
      ['إيراد المنصة (عمولات)', fmt(t.platformRevenue || 0)],
      ['خصومات أول طلب/كوبونات', fmt(t.discounts || 0)],
      ['مستحقات سائقين غير مصروفة', fmt(t.driverOutstanding || 0)],
      ['مستحقات تجار غير مسددة', fmt(t.merchantOutstanding || 0)],
      ['تسويات مدفوعة بالفترة', fmt(t.settlementsInPeriod || 0)],
    ];
    $('reportTotals').innerHTML = `<div class="kpi-grid">${cards.map(([lbl, val]) => `
      <div class="kpi"><div class="kpi-val">${val}</div><div class="kpi-lbl">${esc(lbl)}</div></div>`).join('')}</div>`;
    $('reportDaily').innerHTML = `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>اليوم</th><th>مشاوير</th><th>إيراد مشاوير</th><th>عمولة مشاوير</th><th>طلبات</th><th>مبيعات</th><th>عمولة توصيل</th></tr></thead>
      <tbody>${(r.daily || []).map((d) => `<tr><td class="num">${esc(d.date)}</td>
        <td class="num">${fmtNum(d.rides)}</td><td class="num">${fmt(d.rideRevenue)}</td>
        <td class="num">${fmt(d.rideCommission)}</td><td class="num">${fmtNum(d.orders)}</td>
        <td class="num">${fmt(d.orderSales)}</td><td class="num">${fmt(d.orderCommission)}</td></tr>`).join('')}
      </tbody></table></div>`;
    const drivers = r.drivers || [];
    $('reportDrivers').innerHTML = drivers.length ? `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>السائق</th><th>مشاوير/طلبات</th><th>صافي أرباح الفترة</th><th>نقدي بيده</th><th>أُودع محفظته</th><th>رصيد المحفظة</th><th>المستحق للصرف</th><th>تسويات مدفوعة</th><th>إجراء</th></tr></thead>
      <tbody>${drivers.map((d) => `<tr>
        <td><span class="cell-main">${esc(d.name)}</span><br><span class="cell-sub num">${esc(d.phone || '')}</span></td>
        <td class="num">${fmtNum(d.rides)} / ${fmtNum(d.orders)}</td>
        <td class="num"><b>${fmt(d.netEarnings)}</b></td>
        <td class="num">${fmt(d.cashNet)}</td><td class="num">${fmt(d.creditedToWallet)}</td>
        <td class="num">${fmt(d.walletBalance)}</td><td class="num"><b>${fmt(d.outstanding)}</b></td>
        <td class="num">${fmt(d.settlementsPaidTotal)}</td>
        <td>${d.outstanding > 0
          ? `<button class="mini-act yellow" type="button" data-settle-driver="${esc(d.driverId)}" data-name="${esc(d.name)}" data-outstanding="${d.outstanding}">${icon('cash')}تسوية مدفوعة</button>`
          : '<span class="cell-sub">لا مستحق</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    $('reportDriversEmpty').innerHTML = drivers.length ? ''
      : T.emptyState('wheel', 'لا سائقون بعد', 'كشوف مستحقات السائقين ستظهر هنا من أرباحهم الحقيقية.');
    const merchants = r.merchants || [];
    $('reportMerchants').innerHTML = merchants.length ? `<div class="table-wrap"><table class="tbl">
      <thead><tr><th>التاجر</th><th>طلبات الفترة</th><th>مبيعات الفترة</th><th>إجمالي المستحق تاريخياً</th><th>تسويات مدفوعة</th><th>المتبقي</th><th>إجراء</th></tr></thead>
      <tbody>${merchants.map((m) => `<tr>
        <td><span class="cell-main">${esc(m.name)}</span><br><span class="cell-sub num">${esc(m.phone || '')}</span>
          ${(m.sources || []).length ? `<br><span class="cell-sub">${esc(m.sources.join(' • '))}</span>` : ''}</td>
        <td class="num">${fmtNum(m.orders)}</td><td class="num"><b>${fmt(m.sales)}</b></td>
        <td class="num">${fmt(m.receivableTotal)}</td><td class="num">${fmt(m.settlementsPaidTotal)}</td>
        <td class="num"><b>${fmt(m.outstanding)}</b></td>
        <td>${m.outstanding > 0
          ? `<button class="mini-act yellow" type="button" data-settle-merchant="${esc(m.merchantId)}" data-name="${esc(m.name)}" data-outstanding="${m.outstanding}">${icon('cash')}تسوية مدفوعة</button>`
          : '<span class="cell-sub">لا مستحق</span>'}</td></tr>`).join('')}
      </tbody></table></div>` : '';
    $('reportMerchantsEmpty').innerHTML = merchants.length ? ''
      : T.emptyState('briefcase', 'لا تجار بعد', 'كشوف مستحقات التجار ستظهر هنا من مبيعاتهم الحقيقية.');
    document.querySelectorAll('[data-settle-driver],[data-settle-merchant]').forEach((el) => {
      el.addEventListener('click', () => settlePrompt(el));
    });
    renderSettlements();
    renderPayoutRequests();
  }

  function renderPayoutRequests() {
    if (!S.data || !$('payoutRequestsList')) return;
    const list = S.data.payoutRequests || [];
    const statusText = { pending: 'بانتظار التنفيذ', paid: 'نُفّذ ونزل بحسابه', rejected: 'مرفوض' };
    $('payoutRequestsList').innerHTML = list.map((x) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('card')}</span>
        <span class="row-main"><span class="row-title">${esc(x.driverName || '')} — <span class="num">${fmt(x.amount)}</span></span>
        <br><span class="row-sub num">${esc(x.driverPhone || '')} • ماستركارد ${esc(x.masked || ('•••• ' + x.last4))} • ${esc(x.holderName || '')}</span>
        <br><span class="row-sub">${fmtDateTime(x.createdAt)}${x.adminNote ? ' • ' + esc(x.adminNote) : ''}</span></span>
        <span class="row-end">${x.status === 'pending'
          ? `<button class="mini-act yellow" type="button" data-payout-confirm="${esc(x.id)}" data-name="${esc(x.driverName || '')}" data-amount="${x.amount}">${icon('check')}تأكيد التنفيذ</button>
             <button class="mini-act" type="button" data-payout-reject="${esc(x.id)}" data-name="${esc(x.driverName || '')}">رفض</button>`
          : `<span class="wd-status wd-${esc(x.status)}">${esc(statusText[x.status] || x.status)}</span>`}</span>
      </div>`).join('');
    $('payoutRequestsEmpty').innerHTML = list.length ? ''
      : T.emptyState('card', 'لا طلبات سحب بعد', 'طلبات سحب السائقين إلى بطاقات ماستركارد ستظهر هنا لتنفيذها وتأكيدها.');
    $('payoutRequestsList').querySelectorAll('[data-payout-confirm]').forEach((el) => {
      el.addEventListener('click', async () => {
        if (!await T.confirmDialog(`تأكيد تنفيذ تحويل ${fmt(Number(el.dataset.amount))} إلى بطاقة «${el.dataset.name}»؟\nسيُخصم المبلغ من محفظته ويُسجَّل تسوية ويصله إشعار.`)) return;
        const note = await T.promptDialog('ملاحظة التحويل (اختيارية، مثال: رقم عملية البنك):', '') || '';
        try {
          await api(`/api/admin/payout-requests/${el.dataset.payoutConfirm}/decision`, {
            method: 'POST', token: S.token, body: { decision: 'confirm', note },
          });
          toast('أُكّد تنفيذ السحب وخُصم من محفظة السائق');
          await loadOverview(); loadReport();
        } catch (e) { toast(e.message); }
      });
    });
    $('payoutRequestsList').querySelectorAll('[data-payout-reject]').forEach((el) => {
      el.addEventListener('click', async () => {
        const note = await T.promptDialog(`سبب رفض طلب سحب «${el.dataset.name}» (يظهر للسائق):`, '');
        if (note === null) return;
        try {
          await api(`/api/admin/payout-requests/${el.dataset.payoutReject}/decision`, {
            method: 'POST', token: S.token, body: { decision: 'reject', note },
          });
          toast('رُفض طلب السحب وحُرّر حجزه');
          await loadOverview(); loadReport();
        } catch (e) { toast(e.message); }
      });
    });
  }
  function renderSettlements() {
    if (!S.data) return;
    const list = S.data.settlements || [];
    $('settlementsList').innerHTML = list.map((x) => `
      <div class="list-row" style="cursor:default">
        <span class="row-ic">${icon('cash')}</span>
        <span class="row-main"><span class="row-title">${esc(x.targetName || '')} — ${x.targetType === 'driver' ? 'سائق' : 'تاجر'}</span>
        <br><span class="row-sub">${fmtDateTime(x.paidAt)}${x.note ? ' • ' + esc(x.note) : ''}</span></span>
        <span class="row-end"><b>${fmt(x.amount)}</b></span>
      </div>`).join('');
    $('settlementsEmpty').innerHTML = list.length ? ''
      : T.emptyState('cash', 'لا تسويات مدفوعة بعد', 'سجّل أول تسوية من جداول المستحقات أعلاه عند الدفع الفعلي.');
  }
  async function settlePrompt(el) {
    const targetType = el.dataset.settleDriver ? 'driver' : 'merchant';
    const targetId = el.dataset.settleDriver || el.dataset.settleMerchant;
    const outstanding = Number(el.dataset.outstanding) || 0;
    const amountRaw = await T.promptDialog(`تسوية مدفوعة لـ«${el.dataset.name}» — المستحق ${fmt(outstanding)}\nأدخل المبلغ المدفوع فعلاً (د.ع):`, String(outstanding));
    if (amountRaw === null) return;
    const amount = Math.round(Number(amountRaw));
    if (!(amount > 0)) { toast('أدخل مبلغاً موجباً'); return; }
    const note = await T.promptDialog('ملاحظة التسوية (اختيارية، مثال: تحويل زين كاش / نقداً من المكتب):', '') || '';
    if (!await T.confirmDialog(`تأكيد تسجيل تسوية مدفوعة بمبلغ ${fmt(amount)} لـ«${el.dataset.name}»؟${targetType === 'driver' ? '\nسيُخصم المبلغ من محفظة السائق ويظهر في معاملاته.' : ''}`)) return;
    try {
      await api('/api/admin/settlements', {
        method: 'POST', token: S.token,
        body: { targetType, targetId, amount, note, paidAt: Date.now() },
      });
      toast('سُجّلت التسوية المدفوعة');
      await loadOverview();
      loadReport();
    } catch (e) { toast(e.message); }
  }
  async function downloadAuthed(path, filename) {
    const res = await fetch(path, { headers: { Authorization: 'Bearer ' + S.token } });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || 'تعذّر التنزيل');
    }
    const blob = await res.blob();
    const file = new File([blob], filename, { type: blob.type || 'application/octet-stream' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  /* ---------- التشغيل: صحة ونسخ واحتيال وإعدادات ---------- */
  function renderOperations() {
    if (!S.data) return;
    const d = S.data;
    const h = d.health || {};
    const ops = d.opsSettings || {};
    $('healthStatus').innerHTML = `
      <div class="banner ${h.dbOk === false ? 'banner-danger' : 'banner-info'}" style="margin:0">
        ${icon(h.dbOk === false ? 'alert' : 'check')}<div>
        <b>${h.dbOk === false ? 'قاعدة البيانات متعذرة أو فشل آخر حفظ' : 'قاعدة البيانات تعمل'}</b>
        الحفظ: ${h.storage === 'postgres' ? 'PostgreSQL دائمة' : 'ملف JSON محلي (تطوير)'} •
        آخر فحص: ${h.lastCheckAt ? fmtDateTime(h.lastCheckAt) : 'لم يُفحص بعد'} •
        مشاوير باحثة الآن: ${fmtNum(h.searching || 0)} • طلبات جاهزة بلا دلفري: ${fmtNum(h.readyWaiting || 0)} •
        حوادث مفتوحة: ${fmtNum(h.openIncidents || 0)} •
        إشعارات دفع للأدمن: ${h.adminPushEnabled ? 'مفعّلة على جهاز' : 'غير مفعّلة بعد'}
        ${h.lastError ? `<br><span class="num">${esc(h.lastError)}</span>` : ''}
        </div></div>`;
    const incidents = d.incidents || [];
    $('incidentsList').innerHTML = incidents.map((x) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon(x.status === 'open' ? 'alert' : 'check')}</span>
        <span class="row-main"><span class="row-title">${esc(x.message)}</span>
        <br><span class="row-sub">${fmtDateTime(x.createdAt)} • ${x.status === 'open' ? 'مفتوحة' : 'انتهت ' + fmtDateTime(x.resolvedAt)}${x.count > 1 ? ` • تكررت ${fmtNum(x.count)} مرات` : ''}</span></span>
        <span class="row-end">${x.status === 'open'
          ? `<button class="mini-act" type="button" data-incident-resolve="${esc(x.id)}">${icon('check')}إغلاق يدوي</button>`
          : '<span class="badge">منتهية</span>'}</span>
      </div>`).join('');
    $('incidentsEmpty').innerHTML = incidents.length ? ''
      : T.emptyState('shield', 'لا حوادث تشغيل', 'أعطال قاعدة البيانات وتراكم الطلبات بلا سائقين ستظهر هنا فور رصدها.');
    $('incidentsList').querySelectorAll('[data-incident-resolve]').forEach((el) => {
      el.addEventListener('click', async () => {
        try {
          await api(`/api/admin/incidents/${encodeURIComponent(el.dataset.incidentResolve)}/resolve`,
            { method: 'POST', token: S.token, body: {} });
          toast('أُغلقت الحادثة');
          loadOverview();
        } catch (e) { toast(e.message); }
      });
    });

    const backups = d.backups || [];
    const kindLabel = { auto: 'تلقائية', manual: 'فورية', 'pre-restore': 'قبل استعادة' };
    $('backupsList').innerHTML = backups.map((b) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('doc')}</span>
        <span class="row-main"><span class="row-title">نسخة ${kindLabel[b.kind] || esc(b.kind)} — ${fmtDateTime(b.createdAt)}</span>
        <br><span class="row-sub">${esc(b.note || '')} • الحجم ${fmtNum(Math.round((b.sizeBytes || 0) / 1024))} ك.ب •
          زبائن ${fmtNum(b.counts?.users || 0)} • سائقون ${fmtNum(b.counts?.drivers || 0)} •
          مشاوير ${fmtNum(b.counts?.rides || 0)} • طلبات ${fmtNum(b.counts?.orders || 0)}</span></span>
        <span class="row-end" style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end">
          <button class="mini-act" type="button" data-backup-download="${esc(b.id)}">${icon('download')}تنزيل</button>
          <button class="mini-act warn" type="button" data-backup-restore="${esc(b.id)}" data-when="${esc(fmtDateTime(b.createdAt))}">${icon('refresh')}استعادة</button>
          <button class="mini-act danger" type="button" data-backup-delete="${esc(b.id)}">${icon('trash')}حذف</button>
        </span>
      </div>`).join('');
    $('backupsEmpty').innerHTML = backups.length ? ''
      : T.emptyState('doc', 'لا نسخ احتياطية بعد', 'اضغط «نسخ احتياطي فوري الآن» أو فعّل النسخ الدوري التلقائي.');
    $('backupsList').querySelectorAll('[data-backup-download]').forEach((el) => {
      el.addEventListener('click', async () => {
        try {
          await downloadAuthed(`/api/admin/backups/${encodeURIComponent(el.dataset.backupDownload)}/download`,
            'wassalni-backup.json');
          toast('نُزّلت النسخة الاحتياطية — احفظها بمكان آمن');
        } catch (e) { if (!e || e.name !== 'AbortError') toast(e.message); }
      });
    });
    $('backupsList').querySelectorAll('[data-backup-delete]').forEach((el) => {
      el.addEventListener('click', async () => {
        if (!await T.confirmDialog('حذف هذه النسخة الاحتياطية نهائياً؟')) return;
        try {
          await api(`/api/admin/backups/${encodeURIComponent(el.dataset.backupDelete)}`,
            { method: 'DELETE', token: S.token });
          toast('حُذفت النسخة');
          loadOverview();
        } catch (e) { toast(e.message); }
      });
    });
    $('backupsList').querySelectorAll('[data-backup-restore]').forEach((el) => {
      el.addEventListener('click', async () => {
        if (!await T.confirmDialog(`استعادة نسخة ${el.dataset.when}؟\nستُستبدل كل البيانات الحالية ببيانات تلك النسخة، وستُحفظ نسخة «قبل الاستعادة» تلقائياً.`)) return;
        const typed = await T.promptDialog('تأكيد صريح: اكتب RESTORE ثم اضغط موافق لتنفيذ الاستعادة:');
        if (typed !== 'RESTORE') { toast('أُلغيت الاستعادة — لم يُكتب التأكيد الصحيح'); return; }
        try {
          await api(`/api/admin/backups/${encodeURIComponent(el.dataset.backupRestore)}/restore`,
            { method: 'POST', token: S.token, body: { confirm: 'RESTORE' } });
          toast('استُعيدت النسخة الاحتياطية بنجاح');
          loadOverview();
        } catch (e) { toast(e.message); }
      });
    });

    const suspendedIds = new Set([
      ...(d.drivers || []).filter((x) => x.fraudSuspendedUntil).map((x) => x.id),
      ...(d.passengers || []).filter((x) => x.fraudSuspendedUntil).map((x) => x.id),
    ]);
    const fraud = d.fraudEvents || [];
    const fraudLabel = {
      repeated_cancellation: 'إلغاءات متكررة', far_completion: 'إكمال بعيد عن الوجهة',
      suspension_cleared: 'رفع إيقاف',
    };
    $('fraudList').innerHTML = fraud.map((x) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('alert')}</span>
        <span class="row-main"><span class="row-title">${esc(fraudLabel[x.type] || x.type)} — ${esc(x.accountName || '')} (${x.role === 'driver' ? 'سائق' : 'زبون'})</span>
        <br><span style="white-space:normal">${esc(x.details || '')}</span>
        <br><span class="row-sub">${fmtDateTime(x.createdAt)} • ${x.action === 'suspended' ? 'أُوقف مؤقتاً' : x.action === 'warning' ? 'تنبيه' : x.action === 'cleared' ? 'رُفع الإيقاف' : 'سُجّل للمراجعة'}</span></span>
        <span class="row-end">${suspendedIds.has(x.accountId)
          ? `<button class="mini-act" type="button" data-fraud-clear="${esc(x.accountId)}" data-role="${esc(x.role)}">${icon('check')}رفع الإيقاف</button>`
          : ''}</span>
      </div>`).join('');
    $('fraudEmpty').innerHTML = fraud.length ? ''
      : T.emptyState('shield', 'لا أحداث احتيال', 'الإلغاءات المتكررة والإكمال البعيد عن الوجهة سيُسجَّلان هنا.');
    $('fraudList').querySelectorAll('[data-fraud-clear]').forEach((el) => {
      el.addEventListener('click', async () => {
        if (!await T.confirmDialog('رفع الإيقاف المؤقت عن هذا الحساب الآن؟')) return;
        try {
          await api('/api/admin/fraud/clear-suspension', {
            method: 'POST', token: S.token,
            body: { role: el.dataset.role, accountId: el.dataset.fraudClear },
          });
          toast('رُفع الإيقاف المؤقت');
          loadOverview();
        } catch (e) { toast(e.message); }
      });
    });

    const alerts = d.docAlerts || [];
    $('docAlertsList').innerHTML = alerts.map((a) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('doc')}</span>
        <span class="row-main"><span class="row-title">${esc(a.driverName || 'سائق')} — ${esc(a.label || '')}</span>
        <br><span style="white-space:normal">${esc(a.message || '')}</span>
        <br><span class="row-sub">${fmtDateTime(a.createdAt)}</span></span>
      </div>`).join('');
    $('docAlertsEmpty').innerHTML = alerts.length ? ''
      : T.emptyState('doc', 'لا تنبيهات مستندات', 'ستظهر هنا تنبيهات قرب انتهاء إجازات وسنويات السائقين.');

    if (!S.opsDirty) {
      const setVal = (idv, v) => { const el = $(idv); if (el && document.activeElement !== el) el.value = v ?? ''; };
      setVal('healthIntervalMin', ops.health?.intervalMin);
      setVal('healthSearchingThreshold', ops.health?.searchingThreshold);
      setVal('healthReadyThreshold', ops.health?.readyThreshold);
      setVal('backupEnabled', String(Boolean(ops.backup?.enabled)));
      setVal('backupIntervalHours', ops.backup?.intervalHours);
      setVal('backupKeep', ops.backup?.keep);
      setVal('fraudPassengerMax', ops.fraud?.passengerCancelMax);
      setVal('fraudPassengerSuspendHours', ops.fraud?.passengerSuspendHours ?? 1);
      setVal('fraudDriverMax', ops.fraud?.driverCancelMax);
      setVal('fraudWindowHours', ops.fraud?.windowHours);
      setVal('fraudSuspendHours', ops.fraud?.suspendHours);
      setVal('fraudFarKm', ops.fraud?.farCompleteKm);
      setVal('supportWhatsapp', d.settings?.supportWhatsapp);
      setVal('supportEmail', d.settings?.supportEmail);
      setVal('privacyEmail', d.settings?.privacyEmail);
      const fo = ops.marketing?.firstOrder || {};
      setVal('foEnabled', String(Boolean(fo.enabled)));
      setVal('foType', fo.type || 'percent');
      setVal('foPercent', fo.percent);
      setVal('foAmount', fo.amount);
      setVal('foMaxDiscount', fo.maxDiscount);
      setVal('foValidFrom', fo.validFrom ? new Date(fo.validFrom).toISOString().slice(0, 10) : '');
      setVal('foValidUntil', fo.validUntil ? new Date(fo.validUntil).toISOString().slice(0, 10) : '');
      const bonus = ops.marketing?.driverBonus || {};
      setVal('bonusEnabled', String(Boolean(bonus.enabled)));
      setVal('bonusRides', bonus.ridesRequired);
      setVal('bonusAmount', bonus.amount);
      setVal('bonusMaxDrivers', bonus.maxDrivers);
      const loyalty = ops.loyalty || {};
      setVal('referralEnabled', String(Boolean(loyalty.referralEnabled)));
      setVal('referralReward', loyalty.referralRewardIqd);
    }
    renderLoyaltySummary();
    const rewards = d.marketingRewards || [];
    $('rewardsList').innerHTML = rewards.map((x) => `
      <div class="list-row" style="cursor:default">
        <span class="row-ic">${icon('star')}</span>
        <span class="row-main"><span class="row-title">${esc(x.driverName || 'سائق')}</span>
        <br><span class="row-sub">${fmtDateTime(x.createdAt)} • بعد ${fmtNum(x.jobsAtAward || x.ridesRequired || 0)} مشاوير/طلبات</span></span>
        <span class="row-end"><b>${fmt(x.amount)}</b></span>
      </div>`).join('');
    $('rewardsEmpty').innerHTML = rewards.length ? ''
      : T.emptyState('star', 'لا مكافآت مدفوعة بعد', 'مكافآت السائقين الأوائل ستُسجَّل هنا عند استحقاقها.');
  }
  function renderLoyaltySummary() {
    const el = $('loyaltySummary');
    if (!el) return;
    const reward = Number($('referralReward').value) || 0;
    el.textContent = $('referralEnabled').value === 'true'
      ? `دعوة صديق مفعّلة بمكافأة ${fmt(reward)} لكل طرف بعد أول طلب مكتمل للمدعو.`
      : 'دعوة صديق موقوفة حالياً.';
  }
  async function saveOpsSettings(body, successMsg) {
    try {
      await api('/api/admin/ops-settings', { method: 'POST', token: S.token, body });
      S.opsDirty = false;
      toast(successMsg);
      loadOverview();
    } catch (e) { toast(e.message); }
  }

  /* ---------- v113: إصدارات التطبيقات — من حدّث ومن بعده قديم ---------- */
  const APP_VERSION_LABELS = { customer: 'الزبون', driver: 'السائق', merchant: 'التاجر', admin: 'الإدارة' };
  async function loadAppVersions() {
    if (S.appVersionsLoading || !S.token) return;
    S.appVersionsLoading = true;
    try {
      S.appVersions = await api('/api/admin/app-versions', { token: S.token });
    } catch (e) {
      toast(e.message || 'تعذّر تحميل إصدارات التطبيقات');
    } finally {
      S.appVersionsLoading = false;
      renderAppVersions();
    }
  }
  function renderAppVersions() {
    const summaryEl = $('appVersionsSummary');
    const bodyEl = $('appVersionsTableBody');
    if (!summaryEl || !bodyEl) return;
    const data = S.appVersions;
    if (!data) {
      summaryEl.innerHTML = '<p class="small muted">جارٍ تحميل إصدارات التطبيقات…</p>';
      bodyEl.innerHTML = '';
      $('appVersionsEmpty').innerHTML = '';
      return;
    }
    summaryEl.innerHTML = `<div class="kpi-grid">${Object.keys(APP_VERSION_LABELS).map((app) => {
      const s = (data.summary && data.summary[app]) || { total: 0, updated: 0, old: 0, unknown: 0, updatedPct: 0, oldPct: 0, unknownPct: 0, latestName: '' };
      return `<div class="kpi">
        <span class="kpi-ic">${icon('download')}</span>
        <span class="kpi-val">${fmtNum(s.updated)}/${fmtNum(s.total)}</span>
        <span class="kpi-lbl">${APP_VERSION_LABELS[app]} — الأحدث ${esc(s.latestName || '')}</span>
        <span class="kpi-sub">محدّث ${fmtNum(s.updatedPct)}٪ • قديم ${fmtNum(s.old)} (${fmtNum(s.oldPct)}٪) • غير معروف ${fmtNum(s.unknown)} (${fmtNum(s.unknownPct)}٪)</span>
      </div>`;
    }).join('')}</div>`;
    const q = ($('appVersionsSearch').value || '').trim();
    const appFilter = $('appVersionsAppFilter').value;
    const statusFilter = $('appVersionsStatusFilter').value;
    const rows = (data.rows || []).filter((r) =>
      (!appFilter || r.app === appFilter)
      && (!statusFilter || r.status === statusFilter)
      && (!q || String(r.name || '').includes(q) || String(r.phone || '').includes(q)));
    const statusHtml = (r) => r.status === 'updated'
      ? '<span class="status-pill st-completed"><i></i>محدّث</span>'
      : r.status === 'old'
        ? '<span class="status-pill st-cancelled"><i></i>إصدار قديم</span>'
        : `<span class="status-pill st-searching"><i></i>${r.platform === 'web' ? 'متصفح/آيفون' : 'غير معروف'}</span>`;
    bodyEl.innerHTML = rows.map((r) => `<tr>
      <td>${esc(r.name)}</td>
      <td class="num">${esc(r.phone || '—')}</td>
      <td>${APP_VERSION_LABELS[r.app] || esc(r.app)}</td>
      <td>${r.versionCode
        ? `${r.versionName ? esc(r.versionName) + ' ' : ''}<span class="num">(${fmtNum(r.versionCode)})</span>${r.status === 'old' ? ` <span class="small muted">الأحدث ${esc(r.latestName)}</span>` : ''}`
        : '—'}</td>
      <td>${statusHtml(r)}</td>
      <td>${r.lastSeenAt ? fmtDateTime(r.lastSeenAt) : 'لم يظهر بعد'}</td>
    </tr>`).join('');
    $('appVersionsEmpty').innerHTML = rows.length ? ''
      : T.emptyState('download', 'لا نتائج مطابقة',
        'غيّر البحث أو التصفية، وتذكّر أن القائمة تمتلئ تدريجياً كلما فتح المستخدمون تطبيقاتهم.');
  }

  const BOTTOM_MAIN = ['overview', 'orders', 'rides'];
  function switchSection(name) {
    S.section = name;
    document.querySelectorAll('[data-section]').forEach((el) => {
      el.classList.toggle('on', el.dataset.section === name);
      if (el.dataset.section === name) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    $('btnAdminMore').classList.toggle('on', !BOTTOM_MAIN.includes(name));
    $('btnAdminMapNav').classList.remove('on');
    $('adminMoreSheet').classList.add('hidden');
    Object.keys(TITLES).forEach((key) => {
      $('sec' + key.charAt(0).toUpperCase() + key.slice(1)).classList.toggle('on', key === name);
    });
    $('adminTitle').textContent = TITLES[name];
    $('adminSubtitle').textContent = SUBTITLES[name] || '';
    if (window.innerWidth <= 960) window.scrollTo({ top: 0, behavior: 'smooth' });
    if (name === 'overview' && S.map) setTimeout(() => { S.map.invalidateSize(); renderMap(); }, 80);
    if (name === 'reports') loadReport();
    if (name === 'ratings') loadRatings(true);
    if (name === 'appversions') loadAppVersions();
  }

  /* ---------- إضافة اللوحة إلى الشاشة الرئيسية (آيفون أولاً) ---------- */
  let deferredInstall = null;
  const isStandalone = () => window.navigator.standalone === true
    || window.matchMedia('(display-mode: standalone)').matches;
  const isIos = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  function refreshInstallButtons() {
    const hide = isStandalone();
    document.querySelectorAll('.install-admin-btn').forEach((el) => el.classList.toggle('hidden', hide));
  }
  async function openInstallGuide() {
    if (deferredInstall) {
      deferredInstall.prompt();
      try { await deferredInstall.userChoice; } catch { /* أغلق المستخدم */ }
      deferredInstall = null;
      refreshInstallButtons();
      return;
    }
    const ios = isIos();
    $('installStepsIos').classList.toggle('hidden', !ios);
    const note = $('installNoteOther');
    if (ios) {
      const inApp = /FBAN|FBAV|Instagram|Line\/|Twitter|WhatsApp/.test(navigator.userAgent);
      note.textContent = inApp
        ? 'تنبيه: أنت داخل متصفح تطبيق آخر. انسخ رابط اللوحة وافتحه في Safari أولاً، ثم اتبع الخطوات.'
        : 'ملاحظة: تسجيل الدخول داخل الأيقونة الجديدة منفصل عن Safari، سجّل دخولك فيها مرة واحدة وستبقى جلستك محفوظة.';
      note.classList.remove('hidden');
    } else {
      note.textContent = 'على أندرويد: افتح قائمة المتصفح (النقاط الثلاث) واختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية»، وستظهر أيقونة «وصلني إدارة» الكحلية.';
      note.classList.remove('hidden');
    }
    $('installModal').classList.add('on');
  }
  function bindInstall() {
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
    window.addEventListener('appinstalled', refreshInstallButtons);
    ['btnInstallAdmin', 'btnInstallAdminLogin'].forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('click', openInstallGuide);
    });
    $('btnInstallClose').addEventListener('click', () => $('installModal').classList.remove('on'));
    $('installModal').addEventListener('click', (e) => {
      if (e.target === $('installModal')) $('installModal').classList.remove('on');
    });
    refreshInstallButtons();
  }

  function bind() {
    $('formAdminLogin').addEventListener('submit', login);
    $('btnAdminLogout').addEventListener('click', logout);
    document.querySelectorAll('[data-section]').forEach((el) => {
      el.addEventListener('click', () => switchSection(el.dataset.section));
    });
    document.querySelectorAll('[data-goto]').forEach((el) => {
      el.addEventListener('click', () => switchSection(el.dataset.goto));
    });
    const QUICK = { driver: ['drivers', 'btnNewDriver'], restaurant: ['restaurants', 'btnNewRestaurant'],
      store: ['stores', 'btnNewStore'], merchant: ['merchants', 'btnNewMerchant'] };
    document.querySelectorAll('[data-quick]').forEach((el) => {
      el.addEventListener('click', () => {
        const [sec, btn] = QUICK[el.dataset.quick];
        switchSection(sec);
        setTimeout(() => $(btn).click(), 60);
      });
    });
    $('btnAdminMore').addEventListener('click', () => $('adminMoreSheet').classList.remove('hidden'));
    $('btnQuickAll').addEventListener('click', () => $('adminMoreSheet').classList.remove('hidden'));
    $('btnAdminMapNav').addEventListener('click', () => {
      switchSection('overview');
      $('btnAdminMapNav').classList.add('on');
      document.querySelector('#adminBottomNav [data-section="overview"]').classList.remove('on');
      setTimeout(() => {
        $('admMapCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (S.map) { S.map.invalidateSize(); renderMap(); }
      }, 90);
    });
    $('btnMapLocate').addEventListener('click', () => {
      if (S.map) { renderMap(); toast('وُسّطت الخريطة على الحركة الحالية'); }
    });
    const todayEl = $('admTodayDate');
    if (todayEl) {
      const en = window.WassalniLang && window.WassalniLang.get() === 'en';
      if (en) {
        todayEl.textContent = new Date().toLocaleDateString('en-GB',
          { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Baghdad' });
      } else {
        const parts = new Intl.DateTimeFormat('ar-IQ-u-nu-latn',
          { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'Asia/Baghdad' })
          .formatToParts(new Date());
        const get = (t) => (parts.find((p) => p.type === t) || {}).value || '';
        const months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
          'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
        todayEl.textContent = window.innerWidth < 360
          ? `${get('day')} ${months[Number(get('month')) - 1] || ''}`
          : `${get('weekday')}، ${get('day')} ${months[Number(get('month')) - 1] || ''}`;
      }
    }
    $('btnAdminLang').addEventListener('click', () => {
      const en = window.WassalniLang && window.WassalniLang.get() === 'en';
      try { localStorage.setItem('wassalni-lang', en ? 'ar' : 'en'); } catch { /* بلا تخزين */ }
      location.reload();
    });
    if (window.WassalniLang && window.WassalniLang.get() === 'en') window.WassalniLang.apply('en');
    $('btnAdminMoreClose').addEventListener('click', () => $('adminMoreSheet').classList.add('hidden'));
    $('adminMoreSheet').addEventListener('click', (e) => {
      if (e.target === $('adminMoreSheet')) $('adminMoreSheet').classList.add('hidden');
    });
    document.querySelectorAll('[data-admin-action]').forEach((el) => {
      el.addEventListener('click', () => {
        $('adminMoreSheet').classList.add('hidden');
        if (el.dataset.adminAction === 'logout') logout();
        else openInstallGuide();
      });
    });
    $('btnRefresh').addEventListener('click', () => {
      loadOverview(); loadRatings(true);
      if (S.section === 'appversions') loadAppVersions();
    });
    $('btnRefreshAppVersions').addEventListener('click', loadAppVersions);
    $('appVersionsSearch').addEventListener('input', renderAppVersions);
    $('appVersionsAppFilter').addEventListener('change', renderAppVersions);
    $('appVersionsStatusFilter').addEventListener('change', renderAppVersions);
    T.bindNotificationBell($('btnBellA'), { getToken: () => S.token, app: 'admin', badge: $('bellCountA') });
    $('btnRefreshRatings').addEventListener('click', () => loadRatings(true));
    ['ratingsKindFilter', 'ratingsStarsFilter', 'ratingsReplyFilter']
      .forEach((idv) => $(idv).addEventListener('change', renderRatings));
    $('ticketsFilter').addEventListener('change', renderTickets);
    $('btnExportCsv').addEventListener('click', exportCsv);
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-track-ride]');
      if (b) openTrack(b.dataset.trackRide);
    });
    $('btnTrackClose').addEventListener('click', closeTrack);
    $('trackModal').addEventListener('click', (ev) => { if (ev.target === $('trackModal')) closeTrack(); });
    $('ridesSearch').addEventListener('input', renderRides);
    $('ridesFilter').addEventListener('change', renderRides);
    $('driversSearch').addEventListener('input', renderDrivers);
    $('driversFilter').addEventListener('change', renderDrivers);
    $('passengersSearch').addEventListener('input', renderPassengers);
    $('passengersFilter').addEventListener('change', renderPassengers);
    $('driversVehicleFilter').addEventListener('change', renderDrivers);
    if ($('driversClassFilter')) $('driversClassFilter').addEventListener('change', renderDrivers);
    $('ordersSearch').addEventListener('input', renderOrders);
    $('ordersFilter').addEventListener('change', renderOrders);
    $('ordersTypeFilter').addEventListener('change', renderOrders);
    $('btnNewDriver').addEventListener('click', () => openDriverForm(null));
    $('btnNewMerchant').addEventListener('click', () => openMerchantForm(null));
    $('merchantsSearch').addEventListener('input', renderMerchants);
    $('btnSaveMerchantSettings').addEventListener('click', async () => {
      const btn = $('btnSaveMerchantSettings');
      btn.disabled = true;
      try {
        await api('/api/admin/merchant-settings', {
          method: 'POST', body: { approvalTimeoutMin: Number($('approvalTimeoutMin').value) }, token: S.token,
        });
        toast('حُفظت مهلة موافقة التاجر');
        loadOverview();
      } catch (e) { toast(e.message); }
      finally { btn.disabled = false; }
    });
    $('btnNewRestaurant').addEventListener('click', () => openSourceForm('restaurant', null));
    $('btnNewStore').addEventListener('click', () => openSourceForm('market', null));
    const dataReady = () => {
      if (S.data) return true;
      toast('جارٍ تحميل بيانات اللوحة… لحظة ثم أعد الضغط');
      return false;
    };
    $('btnNewMenuItem').addEventListener('click', () => {
      if (!dataReady()) return;
      const e = (S.data.restaurants || []).find((x) => x.id === S.selectedRestaurant);
      if (e) openItemForm('restaurant', e, null);
    });
    $('btnNewProduct').addEventListener('click', () => {
      if (!dataReady()) return;
      const e = (S.data.stores || []).find((x) => x.id === S.selectedStore);
      if (e) openItemForm('market', e, null);
    });
    $('btnQuickMenuItem').addEventListener('click', () => {
      if (!dataReady()) return;
      const e = (S.data.restaurants || []).find((x) => x.id === S.selectedRestaurant);
      openItemForm('restaurant', e || null, null);
    });
    $('btnQuickProduct').addEventListener('click', () => {
      if (!dataReady()) return;
      const e = (S.data.stores || []).find((x) => x.id === S.selectedStore);
      openItemForm('market', e || null, null);
    });
    $('btnFocusCoupon').addEventListener('click', () => {
      $('couponFormCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
      setTimeout(() => $('couponCode').focus(), 350);
    });
    $('entityForm').addEventListener('submit', submitEntityForm);
    $('btnEntityCancel').addEventListener('click', closeEntityForm);
    $('entityModal').addEventListener('click', (e) => {
      if (e.target === $('entityModal')) closeEntityForm();
    });
    $('btnBanCancel').addEventListener('click', () => $('banModal').classList.remove('on'));
    $('banModal').addEventListener('click', (e) => {
      if (e.target === $('banModal')) $('banModal').classList.remove('on');
    });
    $('btnBanConfirm').addEventListener('click', confirmBan);
    $('pricingForm').addEventListener('submit', savePricing);
    $('superQiForm').addEventListener('submit', saveSuperQi);
    $('superQiForm').addEventListener('input', () => { superQiDirty = true; });
    $('smsForm').addEventListener('submit', saveSms);
    $('smsForm').addEventListener('input', () => { smsDirty = true; });
    $('smsChannel').addEventListener('change', () => {
      $('smsFallback').disabled = $('smsChannel').value !== 'whatsapp';
    });
    $('btnSmsTest').addEventListener('click', testSms);
    $('btnSmsBalance').addEventListener('click', loadSmsBalance);
    $('btnCreateCoupon').addEventListener('click', createCoupon);
    $('btnWalletCancel').addEventListener('click', () => $('walletModal').classList.remove('on'));
    $('walletModal').addEventListener('click', (e) => {
      if (e.target === $('walletModal')) $('walletModal').classList.remove('on');
    });
    $('btnWalletConfirm').addEventListener('click', confirmWalletAdjust);
    /* التقارير والتشغيل */
    $('reportPeriod').addEventListener('change', loadReport);
    const csvBtn = (idv, type, filename) => $(idv).addEventListener('click', async () => {
      try {
        await downloadAuthed(`/api/admin/reports.csv?period=${encodeURIComponent($('reportPeriod').value)}&type=${type}`, filename);
        toast('نُزّل ملف التقرير');
      } catch (e) { if (!e || e.name !== 'AbortError') toast(e.message); }
    });
    csvBtn('btnReportCsvDaily', 'daily', 'wassalni-daily-report.csv');
    csvBtn('btnReportCsvDrivers', 'drivers', 'wassalni-drivers-report.csv');
    csvBtn('btnReportCsvMerchants', 'merchants', 'wassalni-merchants-report.csv');
    document.querySelectorAll('#secOperations form, #firstOrderForm, #driverBonusForm')
      .forEach((form) => form.addEventListener('input', () => { S.opsDirty = true; }));
    $('healthSettingsForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveOpsSettings({ health: {
        intervalMin: Number($('healthIntervalMin').value),
        searchingThreshold: Number($('healthSearchingThreshold').value),
        readyThreshold: Number($('healthReadyThreshold').value),
      } }, 'حُفظت إعدادات المراقبة');
    });
    $('btnHealthCheck').addEventListener('click', async () => {
      try {
        await api('/api/admin/health/check', { method: 'POST', token: S.token, body: {} });
        toast('اكتمل فحص الصحة');
        loadOverview();
      } catch (e) { toast(e.message); }
    });
    $('btnAdminPush').addEventListener('click', async () => {
      try {
        await T.enablePush(() => S.token);
        toast('فُعّلت إشعارات الأعطال على هذا الجهاز');
        loadOverview();
      } catch (e) { toast(e.message); }
    });
    $('backupSettingsForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveOpsSettings({ backup: {
        enabled: $('backupEnabled').value === 'true',
        intervalHours: Number($('backupIntervalHours').value),
        keep: Number($('backupKeep').value),
      } }, 'حُفظت إعدادات النسخ الاحتياطي');
    });
    $('btnBackupNow').addEventListener('click', async () => {
      $('btnBackupNow').disabled = true;
      try {
        await api('/api/admin/backups', { method: 'POST', token: S.token, body: { note: 'نسخ فوري من لوحة التحكم' } });
        toast('أُنشئت نسخة احتياطية فورية');
        loadOverview();
      } catch (e) { toast(e.message); }
      finally { $('btnBackupNow').disabled = false; }
    });
    $('fraudSettingsForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveOpsSettings({ fraud: {
        passengerCancelMax: Number($('fraudPassengerMax').value),
        passengerSuspendHours: Number($('fraudPassengerSuspendHours').value),
        driverCancelMax: Number($('fraudDriverMax').value),
        windowHours: Number($('fraudWindowHours').value),
        suspendHours: Number($('fraudSuspendHours').value),
        farCompleteKm: Number($('fraudFarKm').value),
      } }, 'حُفظت إعدادات منع الاحتيال');
    });
    $('generalSettingsForm').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await api('/api/admin/settings', {
          method: 'POST', token: S.token,
          body: {
            supportWhatsapp: $('supportWhatsapp').value.trim(),
            supportEmail: $('supportEmail').value.trim(),
            privacyEmail: $('privacyEmail').value.trim(),
          },
        });
        S.opsDirty = false;
        toast('حُفظت الإعدادات العامة وستظهر في الواجهات');
        loadOverview();
      } catch (e) { toast(e.message); }
    });
    $('firstOrderForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveOpsSettings({ marketing: { firstOrder: {
        enabled: $('foEnabled').value === 'true',
        type: $('foType').value,
        percent: Number($('foPercent').value) || 0,
        amount: Number($('foAmount').value) || 0,
        maxDiscount: Number($('foMaxDiscount').value) || 0,
        validFrom: $('foValidFrom').value || null,
        validUntil: $('foValidUntil').value ? $('foValidUntil').value + 'T23:59:59' : null,
      } } }, 'حُفظ كوبون أول طلب');
    });
    $('driverBonusForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      saveOpsSettings({ marketing: { driverBonus: {
        enabled: $('bonusEnabled').value === 'true',
        ridesRequired: Number($('bonusRides').value),
        amount: Number($('bonusAmount').value) || 0,
        maxDrivers: Number($('bonusMaxDrivers').value) || 0,
      } } }, 'حُفظت مكافأة السائقين الأوائل');
    });
    $('loyaltyForm').addEventListener('input', renderLoyaltySummary);
    $('loyaltyForm').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const loyalty = {
        referralEnabled: $('referralEnabled').value === 'true',
        referralRewardIqd: Math.max(0, Math.round(Number($('referralReward').value) || 0)),
      };
      if (loyalty.referralEnabled && !(loyalty.referralRewardIqd > 0)) {
        toast('لتفعيل دعوة صديق أدخل مبلغ مكافأة موجباً');
        return;
      }
      saveOpsSettings({ loyalty }, 'حُفظت إعدادات دعوة صديق');
    });
  }
  function init() {
    bind();
    bindInstall();
    setTimeout(() => T.hideBootSplash(), 9000); /* لا تعلق شاشة البداية أبداً */
    const saved = session.get('admin');
    if (saved && saved.token) {
      S.token = saved.token;
      enterApp();
    } else {
      T.hideBootSplash(); /* v51: الدخول فوراً، والكوكي خلفياً */
      T.verifyWithRetry('/api/admin/overview', null, 2)
        .then((data) => {
          if (data && data.token) {
            S.token = data.token;
            session.set('admin', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
            enterApp();
          } else T.hideBootSplash();
        })
        .catch(() => T.hideBootSplash());
    }
  }
  init();
})();
