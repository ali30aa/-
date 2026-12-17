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
    selectedRestaurant: null, selectedStore: null, menuCache: {}, productsCache: {},
  };
  const TITLES = {
    overview: 'نظرة عامة حية', rides: 'الرحلات', orders: 'طلبات التوصيل', drivers: 'السائقون',
    passengers: 'الركاب', restaurants: 'المطاعم والقوائم', stores: 'السوبر ماركت والمنتجات', merchants: 'حسابات التجار',
    pricing: 'التسعير', payments: 'الدفع وسوبر كي', sms: 'رسائل التحقق OTP', coupons: 'العروض الترويجية', actions: 'سجل الإجراءات الإدارية', tickets: 'تذاكر الدعم',
  };
  const ACTIVE = ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'];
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
    S.token = null; S.data = null;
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
      }
    } catch { S.map = null; S.mapLayer = null; }
    if (S.map) setTimeout(() => { try { S.map.invalidateSize(); } catch { /* خريطة غير جاهزة */ } }, 120);
    else $('mapNote').textContent = 'تعذّر تحميل الخريطة الحية الآن — بقية أقسام اللوحة تعمل، وأعد تحميل الصفحة لاحقاً لاستعادتها.';
    try { connectSocket(); } catch { $('liveDot').className = 'live-dot is-offline'; $('liveNote').textContent = 'الاتصال الحي غير متاح — استخدم زر التحديث'; }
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
      $('liveDot').className = 'live-dot is-online'; $('liveNote').textContent = 'متصل — التحديثات لحظية';
    });
    S.socket.on('disconnect', () => { $('liveDot').className = 'live-dot is-offline'; $('liveNote').textContent = 'انقطع الاتصال الحي — جارٍ إعادة المحاولة'; });
    /* يصل عند تغيّر المواقع مخنوقاً كل ثانيتين من الخادم */
    S.socket.on('admin:update', (payload) => {
      if (payload && payload.overview) { S.data = payload.overview; renderAll(); }
      else loadOverview();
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
    renderPayments();
    renderSms();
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
    set('navPendingMerchant', (d.orders || []).filter((o) => o.status === 'pending_merchant').length);
    $('overviewTicketsNote').innerHTML = open
      ? `<div class="banner banner-warn" style="margin:0">${icon('headset')}<div><b>${fmtNum(open)} ${open === 1 ? 'تذكرة دعم مفتوحة' : 'تذاكر دعم مفتوحة'}</b>راجعها من قسم تذاكر الدعم.</div></div>`
      : `<div class="banner banner-info" style="margin:0">${icon('check')}<div><b>لا تذاكر دعم مفتوحة</b>كل رسائل الركاب معالجة حالياً.</div></div>`;
  }
  function renderKpis() {
    if (!S.data) return;
    const k = S.data.kpis || {};
    const cards = [
      ['car', 'رحلات مكتملة اليوم', fmtNum(k.ridesToday || 0), ''],
      ['cash', 'إيرادات اليوم', fmt(k.revenueToday || 0), 'yellow'],
      ['wallet', 'عمولة المنصة اليوم', fmt(k.commissionToday || 0), ''],
      ['wheel', 'سائقون متصلون الآن', fmtNum(k.driversOnline ?? S.nearby.length), ''],
      ['users', 'ركاب مسجلون', fmtNum(k.passengers ?? (S.data.passengers || []).length), 'yellow'],
      ['nav', 'رحلات نشطة الآن', fmtNum(k.activeRides ?? (S.data.rides || []).filter((r) => ACTIVE.includes(r.status)).length), ''],
      ['bag', 'طلبات توصيل اليوم', fmtNum(k.ordersToday || 0), 'yellow'],
      ['food', 'إيرادات التوصيل اليوم', fmt(k.deliveryRevenueToday || 0), ''],
      ['clock', 'طلبات توصيل نشطة', fmtNum(k.activeOrders ?? (S.data.orders || []).filter((o) => T.ORDER_ACTIVE.includes(o.status)).length), ''],
      ['ban', 'سائقون محظورون', fmtNum(k.bannedDrivers ?? (S.data.drivers || []).filter((x) => x.banned).length), 'yellow'],
      ['ban', 'زبائن محظورون', fmtNum(k.bannedPassengers ?? (S.data.passengers || []).filter((x) => x.banned).length), ''],
    ];
    $('kpiGrid').innerHTML = cards.map(([ic, lbl, val, cls]) => `
      <div class="kpi ${cls}"><div class="kpi-ic">${icon(ic)}</div>
      <div class="kpi-val">${val}</div><div class="kpi-lbl">${lbl}</div></div>`).join('');
  }
  function renderChart() {
    if (!S.data) return;
    const daily = S.data.daily || [];
    if (!daily.length) {
      $('chartDaily').innerHTML = T.emptyState('chart', 'لا بيانات بعد', 'ستظهر إيرادات الأيام عند اكتمال أول رحلات.');
      return;
    }
    const max = Math.max(1, ...daily.map((d) => d.revenue || 0));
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
      L.marker([d.lat, d.lng], { icon: T.driverMapIcon(true, d.vehicleType) })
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
      if (r.from && r.to) {
        L.polyline([[r.from.lat, r.from.lng], [r.to.lat, r.to.lng]],
          { color: '#00795f', weight: 3, opacity: .55, dashArray: '2 8' }).addTo(S.mapLayer);
      }
    });
    $('mapNote').textContent = drivers.length || active.length
      ? `${fmtNum(drivers.length)} سائق متصل الآن • ${fmtNum(active.length)} رحلة نشطة — تتحدث الخريطة لحظياً مع حركة السيارات.`
      : 'لا سائقين متصلين ولا رحلات نشطة حالياً — ستظهر السيارات هنا فور اتصالها.';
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
      <td><span class="cell-main">${esc(r.from?.name || '—')}</span><br><span class="cell-sub">← ${esc(r.to?.name || '—')}</span></td>
      <td>${T.CATEGORIES[r.category]?.name || esc(r.category || '—')}</td>
      ${full ? `<td class="num">${fmtKm(r.distanceKm)}</td>` : ''}
      <td class="num"><b>${fmt(r.total)}</b></td>
      ${full ? `<td class="num">${r.commission ? fmt(r.commission) : '—'}</td>
      <td>${T.paymentLabel(r.payment)}</td>` : ''}
      <td>${pill(r.status)}${dispatchNote(r)}</td>
    </tr>`;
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
  function renderDrivers() {
    if (!S.data) return;
    const q = $('driversSearch').value.trim();
    const f = $('driversFilter').value;
    const vf = $('driversVehicleFilter').value;
    const drivers = (S.data.drivers || []).filter((d) => {
      const docs = T.docStatus(d);
      if (vf && (d.vehicleType || 'car') !== vf) return false;
      if (f === 'online' && d.status !== 'online') return false;
      if (f === 'suspended' && !(d.suspended || d.status === 'suspended')) return false;
      if (f === 'banned' && !d.banned) return false;
      if (['pending', 'approved', 'rejected'].includes(f) && docs !== f) return false;
      if (!q) return true;
      return [d.name, d.phone, d.plate, d.car, d.city].some((v) => v && String(v).includes(q));
    });
    $('driversTableBody').innerHTML = drivers.map((d) => {
      const docs = d.documents || {};
      const docStatus = T.docStatus(d);
      const suspended = Boolean(d.suspended || d.status === 'suspended');
      const bike = d.vehicleType === 'motorbike';
      return `<tr class="${d.banned ? 'banned-row' : ''}">
        <td><span class="cell-main">${esc(d.name || '—')}</span> ${bannedBadge(d)}
          <br><span class="cell-sub num">${esc(d.phone || '')}</span>
          ${d.city ? `<br><span class="cell-sub">${esc(d.city)}</span>` : ''}</td>
        <td><span class="vehicle-badge">${icon(bike ? 'bike' : 'car')}${T.vehicleLabel(d)}</span>
          <br>${esc([d.car, d.color].filter(Boolean).join(' • ') || '—')}
          <br><span class="cell-sub num">${esc(d.plate || '')}</span></td>
        <td>${T.CATEGORIES[d.category]?.name || esc(d.category || '—')}</td>
        <td>${T.ratingText(d.rating)}</td>
        <td>${pill(docStatus)}
          <br><span class="cell-sub num">إجازة: ${esc(docs.licenseNumber || d.licenseNumber || 'لم تُرسل')}</span>
          <br><span class="cell-sub num">سنوية: ${esc(docs.registrationNumber || d.registrationNumber || 'لم تُرسل')}</span></td>
        <td>${d.banned ? pill('banned') : suspended ? pill('suspended') : pill(d.status || 'offline')}
          <br><span class="cell-sub">${d.canReceive ? 'قابل لاستقبال الطلبات'
            : esc((d.receiveBlockers || []).join(' • ') || 'غير قابل لاستقبال الطلبات')}</span></td>
        <td><div class="row-actions">
          <button class="mini-act" type="button" data-driver-edit="${esc(d.id)}">${icon('edit')}تعديل</button>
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
    bindBanButtons($('driversTableBody'));
  }
  async function driverAction(driverId, action) {
    const labels = {
      'approve-docs': 'اعتماد مستندات هذا السائق؟ سيستطيع الاتصال واستقبال الطلبات.',
      'reject-docs': 'رفض مستندات هذا السائق؟ سيُطلب منه إعادة إرسال الأرقام.',
      suspend: 'إيقاف حساب هذا السائق؟ لن يستطيع الاتصال أو استقبال الطلبات.',
      activate: 'تفعيل حساب هذا السائق من جديد؟',
    };
    if (!confirm(labels[action] || 'تنفيذ هذا الإجراء؟')) return;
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
    $('pricingGeneral').innerHTML = GENERAL_FIELDS.map(([key, label, step]) => `
      <div class="field" style="margin:0"><label>${label}</label>
      <input class="input num" type="number" min="0" step="${step}" data-price-general="${key}" value="${p[key] ?? ''}"></div>`).join('');
    document.querySelectorAll('[data-price-cat],[data-price-general],[data-price-delivery]').forEach((el) => {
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
        if (!confirm(`حذف العرض ${code}؟ لن يقبله التطبيق بعد الآن.`)) return;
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
  function renderTickets() {
    if (!S.data) return;
    const list = S.data.tickets || [];
    $('ticketsList').innerHTML = list.map((t) => `
      <div class="list-row" style="cursor:default;align-items:flex-start">
        <span class="row-ic">${icon('headset')}</span>
        <span class="row-main">
          <span class="row-title">${esc(t.name || 'راكب')}${t.phone ? ` <span class="muted num small">${esc(t.phone)}</span>` : ''}</span>
          <br><span style="white-space:normal">${esc(t.message)}</span>
          <br><span class="row-sub">${fmtDateTime(t.createdAt)}</span>
        </span>
        <span class="row-end">${pill(t.status)}<br>
          <button class="mini-act" type="button" data-ticket="${esc(t.id)}" data-status="${t.status === 'open' ? 'closed' : 'open'}" style="margin-top:8px">
            ${icon(t.status === 'open' ? 'check' : 'refresh')}${t.status === 'open' ? 'إغلاق التذكرة' : 'إعادة فتح'}</button>
        </span>
      </div>`).join('');
    $('ticketsEmpty').innerHTML = list.length ? ''
      : T.emptyState('headset', 'لا تذاكر دعم', 'رسائل الركاب إلى الدعم ستظهر هنا فور وصولها.');
    $('ticketsList').querySelectorAll('[data-ticket]').forEach((el) => {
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
    S.entityCtx = { fields, onSave };
    $('entityModalTitle').textContent = title;
    $('entityModalSub').textContent = sub || '';
    $('entityFormError').classList.remove('on');
    $('btnEntitySave').textContent = saveLabel;
    $('entityFields').innerHTML = fields.map((f) => {
      const v = values[f.key];
      if (f.type === 'image') return T.imageFieldHtml(f.key, f.label, v || '');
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
          placeholder="${esc(f.placeholder || '')}" value="${esc(v ?? '')}" autocomplete="off"></div>`;
    }).join('');
    T.bindImageFields($('entityFields'), () => S.token);
    $('entityMapWrap').classList.toggle('hidden', !mapPicker);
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
        const lat = Number(values.lat); const lng = Number(values.lng);
        if (lat && lng) {
          S.entityMap.setView([lat, lng], 14);
          setEntityMarker(lat, lng);
        } else {
          S.entityMap.setView([33.3152, 44.3661], 11);
          if (S.entityMarker) { S.entityMap.removeLayer(S.entityMarker); S.entityMarker = null; }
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
  function setEntityCoords(lat, lng) {
    const latEl = $('entityFields').querySelector('[data-ef="lat"]');
    const lngEl = $('entityFields').querySelector('[data-ef="lng"]');
    if (latEl) latEl.value = lat.toFixed(6);
    if (lngEl) lngEl.value = lng.toFixed(6);
    setEntityMarker(lat, lng);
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
      const el = $('entityFields').querySelector(`[data-ef="${f.key}"]`);
      if (!el) continue;
      if (f.type === 'checkbox') values[f.key] = el.checked;
      else if (f.type === 'number') values[f.key] = el.value === '' ? undefined : Number(el.value);
      else values[f.key] = el.value.trim();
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
          key: 'vehicleType', label: 'نوع المركبة', type: 'select',
          options: [['car', 'سيارة — مشاوير تكسي فقط'], ['motorbike', 'دراجة نارية — دلفري فقط (توصيل طلبات)']],
        },
        {
          key: 'category', label: 'الفئة', type: 'select',
          options: [['economy', 'اقتصادية'], ['super', 'سوبر'], ['plus', 'بلس VIP'], ['delivery', 'دلفري (دراجة)']],
        },
        { key: 'car', label: 'المركبة (الموديل)', required: true, placeholder: 'مثال: هيونداي إلنترا / هوندا CG' },
        { key: 'color', label: 'اللون', placeholder: 'مثال: أبيض' },
        { key: 'plate', label: 'رقم اللوحة', required: true, placeholder: 'مثال: بغداد 48213' },
        { key: 'licenseNumber', label: 'رقم إجازة السوق', ltr: true },
        { key: 'registrationNumber', label: 'رقم سنوية المركبة', ltr: true },
        { key: 'city', label: 'المدينة', placeholder: 'مثال: بغداد' },
      ],
      values: edit ? {
        ...driver,
        licenseNumber: docs.licenseNumber || driver.licenseNumber || '',
        registrationNumber: docs.registrationNumber || driver.registrationNumber || '',
        password: '',
      } : { vehicleType: 'car', category: 'economy' },
      onSave: async (v) => {
        if (!/^07\d{9}$/.test(v.phone.replace(/[\s-]/g, ''))) {
          throw new Error('أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
        }
        if (v.vehicleType === 'motorbike') v.category = 'delivery';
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
    const assignable = (S.data.drivers || []).filter((d) => !d.banned && d.vehicleType === 'motorbike'); // الدلفري للدراجات فقط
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
        if (!confirm(labels[status] || 'تنفيذ؟')) return;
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
  const sourceFields = (kind) => [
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
    { key: 'shopKind', label: 'نوع النشاط (إن كان غير مطعم/سوبر ماركت)', placeholder: 'مثال: صيدلية' },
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
        reason = prompt('سبب رفض المتجر (يصل التاجر ليعدّل بياناته):', '');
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
      if (!confirm(`حذف «${e ? e.name : ''}» نهائياً مع ${isRest ? 'قائمته' : 'منتجاته'}؟`)) return;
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
      fields: sourceFields(kind),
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
      <div class="list-row" style="cursor:default">
        ${T.thumbHtml(i.imageUrl, isRest ? 'food' : 'box', 'thumb-sm')}
        <span class="row-main">
          <span class="row-title">${esc(i.name || 'صنف')}</span>
          ${i.available === false ? ' <span class="badge badge-danger">غير متوفر</span>' : ''}
          ${!isRest && typeof i.stock === 'number' ? ` <span class="badge ${i.stock <= 0 ? 'badge-danger' : i.stock <= 5 ? 'badge-warn' : ''}">المخزون ${fmtNum(i.stock)}</span>` : ''}
          <br><span class="row-sub">${esc([i.category, i.description, i.unit].filter(Boolean).join(' • '))}</span>
        </span>
        <span class="row-end"><b class="num">${fmt(i.price)}</b></span>
        <span class="row-actions">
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
      if (!confirm(`حذف «${item ? item.name : ''}»؟`)) return;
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
      { key: 'price', label: 'السعر (د.ع)', type: 'number', required: true, min: 0, step: 250 },
      { key: 'imageUrl', label: 'الصورة من الاستوديو', type: 'image', span: true },
      { key: 'available', label: 'متوفر للطلب الآن', type: 'checkbox' },
    ] : [
      { key: 'name', label: 'اسم المنتج', required: true },
      { key: 'category', label: 'القسم', placeholder: 'مثال: ألبان، خضار، منظفات' },
      { key: 'price', label: 'السعر (د.ع)', type: 'number', required: true, min: 0, step: 250 },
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
      values: edit ? { ...item, available: item.available !== false }
        : { available: true, sourceId: sources[0] && sources[0].id },
      onSave: async (v) => {
        const target = entity || sources.find((x) => x.id === v.sourceId) || sources[0];
        delete v.sourceId;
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
        if (!confirm('حذف حساب التاجر نهائياً؟ سيُسجَّل خروجه فوراً.')) return;
        try {
          await api(`/api/admin/merchants/${encodeURIComponent(el.dataset.merchantDel)}`,
            { method: 'DELETE', token: S.token });
          toast('حُذف حساب التاجر');
          loadOverview();
        } catch (e) { toast(e.message); }
      }));
    bindBanButtons($('merchantsList'));
  }
  function openMerchantForm(merchant) {
    const edit = Boolean(merchant);
    const options = [
      ...((S.data?.restaurants) || []).map((r) => ['restaurant:' + r.id, 'مطعم: ' + (r.name || '—')]),
      ...((S.data?.stores) || []).map((x) => ['market:' + x.id, 'سوبر ماركت: ' + (x.name || '—')]),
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
      el.addEventListener('click', () => {
        if (confirm('تنفيذ إلغاء/استرداد هذه العملية عند بوابة الدفع؟')) paymentAction(el.dataset.payRefund, 'refund');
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
  function switchSection(name) {
    S.section = name;
    document.querySelectorAll('#adminNav [data-section]').forEach((el) => {
      el.classList.toggle('on', el.dataset.section === name);
      if (el.dataset.section === name) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
    });
    Object.keys(TITLES).forEach((key) => {
      $('sec' + key.charAt(0).toUpperCase() + key.slice(1)).classList.toggle('on', key === name);
    });
    $('adminTitle').textContent = TITLES[name];
    if (window.innerWidth <= 960) {
      document.querySelector('.admin-main').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    if (name === 'overview' && S.map) setTimeout(() => { S.map.invalidateSize(); renderMap(); }, 80);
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
    document.querySelectorAll('#adminNav [data-section]').forEach((el) => {
      el.addEventListener('click', () => switchSection(el.dataset.section));
    });
    $('btnRefresh').addEventListener('click', loadOverview);
    $('btnExportCsv').addEventListener('click', exportCsv);
    $('ridesSearch').addEventListener('input', renderRides);
    $('ridesFilter').addEventListener('change', renderRides);
    $('driversSearch').addEventListener('input', renderDrivers);
    $('driversFilter').addEventListener('change', renderDrivers);
    $('passengersSearch').addEventListener('input', renderPassengers);
    $('passengersFilter').addEventListener('change', renderPassengers);
    $('driversVehicleFilter').addEventListener('change', renderDrivers);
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
