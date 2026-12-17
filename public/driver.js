'use strict';
/* تكسي العراق — تطبيق السائق: اتصال بعد اعتماد المستندات، طلبات، ملاحة، أرباح حقيقية */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDateTime, fmtTime, icon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, driver: null, socket: null, map: null, online: false,
    loc: null, watchId: null, lastEmit: 0, ride: null, offer: null,
    offerTimer: null, chatUnread: 0, markers: {}, earnings: null,
  };
  const STAGES = ['stageAuthD', 'stageHomeD', 'stageRideD'];
  function showStage(id) {
    STAGES.forEach((s) => $(s).classList.toggle('on', s === id));
    requestAnimationFrame(() => {
      document.documentElement.style.setProperty('--sheet-h', $('sheetD').offsetHeight + 'px');
      if (S.map) S.map.invalidateSize();
    });
  }

  /* ---------- خريطة ومسار ملاحة ---------- */
  function initMap() {
    S.map = T.initMap('mapD', [33.3152, 44.3661], 12);
  }
  function setMarker(key, latlng, ic) {
    if (S.markers[key]) { S.markers[key].setLatLng(latlng); return; }
    S.markers[key] = L.marker(latlng, { icon: ic }).addTo(S.map);
  }
  function clearMarker(key) {
    if (S.markers[key]) { S.map.removeLayer(S.markers[key]); delete S.markers[key]; }
  }
  let navSeq = 0;
  async function drawNavRoute() {
    const ride = S.ride;
    if (!ride || !S.loc) return;
    const target = ride.status === 'in_progress' ? ride.to : ride.from;
    const seq = ++navSeq;
    const r = await T.route(S.loc, target);
    if (seq !== navSeq || !S.ride || S.ride.id !== ride.id) return;
    if (S.markers.nav) S.map.removeLayer(S.markers.nav);
    if (S.markers.navCase) S.map.removeLayer(S.markers.navCase);
    S.markers.navCase = L.polyline(r.coords, { color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round' }).addTo(S.map);
    S.markers.nav = L.polyline(r.coords, {
      color: '#00795f', weight: 5, opacity: .95, lineJoin: 'round',
      dashArray: r.estimated ? '2 9' : null,
    }).addTo(S.map);
    S.map.fitBounds(L.latLngBounds(r.coords).pad(0.2), { animate: true });
    const eta = typeof ride.etaMin === 'number' ? Math.max(1, Math.round(ride.etaMin)) : Math.max(1, r.durationMin);
    $('rideStageSub').textContent = ride.status === 'in_progress'
      ? `إلى الوجهة: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة`
      : ride.status === 'arrived'
        ? 'بانتظار الراكب عند نقطة الانطلاق'
        : `إلى الراكب: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة`;
  }
  function clearNav() {
    ['nav', 'navCase', 'pickup', 'dropoff'].forEach(clearMarker);
  }

  /* ---------- جلسة ومصادقة ---------- */
  function saveSession() { session.set('driver', { token: S.token, driver: S.driver }); }
  function docsOf() { return (S.driver && S.driver.documents) || {}; }
  function applyDriver(driver) {
    S.driver = driver;
    const first = (driver.name || '').trim().split(' ')[0];
    $('driverGreeting').textContent = first ? `أهلاً ${first}` : 'أهلاً بك';
    $('ratingBadge').innerHTML = T.ratingText(driver.rating);
    $('dDrawerName').textContent = driver.name || 'سائق';
    $('dDrawerAvatar').textContent = (driver.name || 'س').trim().charAt(0);
    $('dDrawerCar').textContent = [driver.car, driver.plate, T.CATEGORIES[driver.category]?.name].filter(Boolean).join(' • ');
    renderDocsBanner();
  }
  function renderDocsBanner() {
    const box = $('docsBanner');
    if (!S.driver) { box.innerHTML = ''; return; }
    const status = T.docStatus(S.driver);
    const docs = docsOf();
    const hasNumbers = Boolean(docs.licenseNumber || docs.registrationNumber);
    if (status === 'approved') { box.innerHTML = ''; return; }
    if (status === 'rejected') {
      box.innerHTML = `<div class="banner banner-danger">${icon('alert')}<div>
        <b>رُفضت مستنداتك</b>
        راجع أرقام إجازة السوق وسنوية السيارة ثم أعد إرسالها، ولن تستطيع الاتصال قبل اعتماد الإدارة.
        <br><button class="btn btn-danger btn-sm" type="button" data-docs-open>مراجعة المستندات وإعادة الإرسال</button></div></div>`;
    } else if (hasNumbers) {
      box.innerHTML = `<div class="banner banner-warn">${icon('clock')}<div>
        <b>مستنداتك قيد مراجعة الإدارة</b>
        أرسلت أرقام إجازة السوق والسنوية. بمجرد اعتمادها تستطيع الاتصال واستقبال الطلبات — جرّب زر الاتصال بعد قليل أو راجع حالة مستنداتك.
        <br><button class="btn btn-ghost btn-sm" type="button" data-docs-open>عرض حالة المستندات</button></div></div>`;
    } else {
      box.innerHTML = `<div class="banner banner-warn">${icon('doc')}<div>
        <b>أكمل مستنداتك لتبدأ العمل</b>
        أدخل رقم إجازة السوق ورقم سنوية السيارة، وستعتمدها الإدارة قبل أن تستطيع الاتصال واستقبال الطلبات.
        <br><button class="btn btn-yellow btn-sm" type="button" data-docs-open>إدخال أرقام المستندات</button></div></div>`;
    }
    const btn = box.querySelector('[data-docs-open]');
    if (btn) btn.addEventListener('click', () => openPanel('مستنداتي', PANELS.documents));
    $('driverSub').textContent = status === 'approved'
      ? 'فعّل الاتصال لتبدأ استقبال الطلبات'
      : 'الاتصال يفتح بعد اعتماد الإدارة لمستنداتك';
  }
  async function refreshMe() {
    try {
      const data = await api('/api/me', { token: S.token });
      const driver = data.driver || data.user || data;
      if (driver && driver.id) { applyDriver({ ...S.driver, ...driver }); saveSession(); }
    } catch (e) { if (e.status === 401) logout(false); }
  }
  function enterApp() {
    showStage('stageHomeD');
    $('statusPill').classList.remove('hidden');
    connectSocket();
    loadEarnings();
    locateOnce();
  }
  async function authSubmit(kind, ev) {
    ev.preventDefault();
    const isLogin = kind === 'login';
    const errEl = $(isLogin ? 'dLoginError' : 'dRegError');
    const btn = $(isLogin ? 'btnDLogin' : 'btnDRegister');
    errEl.classList.remove('on');
    const phone = $(isLogin ? 'dLoginPhone' : 'dRegPhone').value.replace(/[\s-]/g, '');
    const password = $(isLogin ? 'dLoginPassword' : 'dRegPassword').value;
    if (!/^07\d{9}$/.test(phone)) {
      errEl.textContent = 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً';
      errEl.classList.add('on'); return;
    }
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> لحظة…';
    try {
      const body = isLogin
        ? { role: 'driver', phone, password }
        : {
          role: 'driver', name: $('dRegName').value.trim(), phone, password,
          car: $('dRegCar').value.trim(), plate: $('dRegPlate').value.trim(),
          category: $('dRegCategory').value,
        };
      const data = await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      S.token = data.token;
      applyDriver(data.driver || data.user || {});
      saveSession();
      toast(isLogin ? 'أهلاً بعودتك' : 'تم إنشاء حسابك — أكمل مستنداتك لتبدأ العمل');
      enterApp();
      if (!isLogin && T.docStatus(S.driver) !== 'approved') {
        setTimeout(() => openPanel('مستنداتي', PANELS.documents), 600);
      }
    } catch (e) {
      errEl.textContent = e.message;
      errEl.classList.add('on');
    } finally { btn.disabled = false; btn.innerHTML = old; }
  }
  async function logout(callServer = true) {
    if (S.online) setOnline(false);
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('driver');
    S.token = null; S.driver = null; S.ride = null;
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    closeDrawer(); closePanel();
    $('statusPill').classList.add('hidden');
    showStage('stageAuthD');
  }

  /* ---------- الموقع والاتصال ---------- */
  async function locateOnce() {
    try {
      const p = await T.geolocate();
      S.loc = { lat: p.lat, lng: p.lng };
      setMarker('me', [p.lat, p.lng], T.driverMapIcon(true));
      S.map.flyTo([p.lat, p.lng], 13, { duration: .8 });
      return p;
    } catch { return null; }
  }
  function emitLocation(force = false) {
    if (!S.socket || !S.loc) return;
    const now = Date.now();
    if (!force && now - S.lastEmit < 4000) return;
    S.lastEmit = now;
    S.socket.emit('driver:location', { lat: S.loc.lat, lng: S.loc.lng });
  }
  function startWatch() {
    if (!navigator.geolocation || S.watchId !== null) return;
    S.watchId = navigator.geolocation.watchPosition((p) => {
      S.loc = { lat: p.coords.latitude, lng: p.coords.longitude };
      setMarker('me', [S.loc.lat, S.loc.lng], T.driverMapIcon(true));
      emitLocation();
      if (S.ride) drawNavRouteThrottled();
    }, () => {}, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  }
  function stopWatch() {
    if (S.watchId !== null) { navigator.geolocation.clearWatch(S.watchId); S.watchId = null; }
  }
  let navThrottle = 0;
  function drawNavRouteThrottled() {
    const now = Date.now();
    if (now - navThrottle < 12000) return;
    navThrottle = now;
    drawNavRoute();
  }
  function renderOnline() {
    const sw = $('onlineSwitch');
    sw.classList.toggle('on', S.online);
    sw.setAttribute('aria-checked', S.online ? 'true' : 'false');
    $('onlineStateText').textContent = S.online ? 'أنت متصل الآن' : 'أنت غير متصل';
    $('onlineStateSub').textContent = S.online
      ? 'تصلك طلبات الركاب القريبين — أبقِ هذه الصفحة مفتوحة'
      : 'اضغط للاتصال واستقبال الطلبات القريبة';
    $('statusPillText').textContent = S.online ? 'متصل — بانتظار طلب' : 'غير متصل';
    $('driverSub').textContent = S.online
      ? 'متصل وبانتظار طلب قريب منك'
      : (T.docStatus(S.driver || {}) === 'approved'
        ? 'فعّل الاتصال لتبدأ استقبال الطلبات'
        : 'الاتصال يفتح بعد اعتماد الإدارة لمستنداتك');
  }
  async function setOnline(on) {
    if (!S.socket || !S.socket.connected) { toast('الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً'); return; }
    if (!on) {
      S.socket.emit('driver:offline');
      S.online = false; stopWatch(); renderOnline();
      toast('أصبحت غير متصل');
      return;
    }
    if (!S.loc) {
      const p = await locateOnce();
      if (!p) { toast('فعّل إذن الموقع أولاً حتى يراك الركاب القريبون'); return; }
    }
    const sw = $('onlineSwitch');
    sw.disabled = true;
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; sw.disabled = false; toast('تأخر رد الخادم، حاول مرة أخرى'); }
    }, 10000);
    S.socket.emit('driver:online', { lat: S.loc.lat, lng: S.loc.lng }, (ack) => {
      if (settled) return;
      settled = true; clearTimeout(timer); sw.disabled = false;
      if (ack && ack.ok === false) {
        /* غالباً: المستندات غير معتمدة بعد — نعرض رسالة الخادم ونرشد للمستندات */
        toast(ack.error || 'تعذّر الاتصال الآن', 5200);
        refreshMe();
        if (T.docStatus(S.driver || {}) !== 'approved') {
          setTimeout(() => openPanel('مستنداتي', PANELS.documents), 700);
        }
        renderOnline();
        return;
      }
      S.online = true;
      startWatch();
      emitLocation(true);
      renderOnline();
      toast('أنت متصل الآن — بانتظار أول طلب');
    });
  }

  /* ---------- سوكيت وطلبات ---------- */
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      if (S.online) S.socket.emit('driver:online', S.loc || {}, () => {});
    });
    S.socket.on('ride:offer', ({ ride }) => { if (ride) showOffer(ride); });
    S.socket.on('ride:update', ({ ride }) => { if (ride) onRideUpdate(ride); });
    S.socket.on('chat', (msg) => {
      if (!S.ride || msg.rideId !== S.ride.id) return;
      appendChat(msg);
      if (!$('chatPanelD').classList.contains('on') && msg.fromRole !== 'driver') {
        S.chatUnread += 1; renderChatBadge();
        T.beep(1);
      }
    });
  }
  function showOffer(ride) {
    if (S.ride && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(S.ride.status)) return;
    S.offer = ride;
    $('offerFrom').textContent = ride.from.name;
    $('offerTo').textContent = ride.to.name;
    $('offerFare').textContent = fmt(ride.total);
    $('offerPayment').textContent = ride.payment === 'wallet'
      ? 'الأجرة الثابتة — تُخصم من محفظة الراكب'
      : 'الأجرة الثابتة — نقداً من الراكب';
    const bits = [
      T.CATEGORIES[ride.category]?.name,
      ride.pickupDistanceKm != null ? `الراكب يبعد ${fmtKm(ride.pickupDistanceKm)}` : null,
      typeof ride.etaMin === 'number' ? `الوصول إليه نحو ${fmtNum(Math.max(1, Math.round(ride.etaMin)))} دقيقة` : null,
      `المشوار ${fmtKm(ride.distanceKm)} • ${fmtNum(ride.durationMin)} دقيقة`,
      ride.airport ? 'رحلة مطار' : ride.intercity ? 'بين المحافظات' : null,
    ].filter(Boolean);
    $('offerMeta').textContent = bits.join(' • ');
    setMarker('pickup', [ride.from.lat, ride.from.lng], T.originIcon());
    setMarker('dropoff', [ride.to.lat, ride.to.lng], T.destIcon());
    $('offerModal').classList.add('on');
    T.beep(3);
    let left = 20;
    const ring = $('offerRing'); const fg = $('offerRingFg');
    const CIRC = 150.8;
    const tick = () => {
      $('offerSeconds').textContent = fmtNum(left);
      fg.style.strokeDashoffset = String(CIRC * (1 - left / 20));
      ring.classList.toggle('urgent', left <= 5);
      if (left <= 0) { hideOffer(); toast('انتهت مهلة قبول الطلب'); return; }
      left -= 1;
      S.offerTimer = setTimeout(tick, 1000);
    };
    clearTimeout(S.offerTimer);
    tick();
  }
  function hideOffer() {
    clearTimeout(S.offerTimer);
    $('offerModal').classList.remove('on');
    S.offer = null;
    if (!S.ride) { clearMarker('pickup'); clearMarker('dropoff'); }
  }
  function acceptOffer() {
    if (!S.offer) return;
    const rideId = S.offer.id;
    $('btnAcceptOffer').disabled = true;
    S.socket.emit('ride:accept', { rideId }, (ack) => {
      $('btnAcceptOffer').disabled = false;
      hideOffer();
      if (!ack || ack.ok === false) { toast((ack && ack.error) || 'الرحلة لم تعد متاحة'); return; }
      onRideUpdate(ack.ride);
    });
  }
  function rejectOffer() {
    if (S.offer) S.socket.emit('ride:reject', { rideId: S.offer.id });
    hideOffer();
  }

  const NEXT_ACTION = {
    accepted: ['arriving', 'أنا في الطريق إلى الراكب'],
    arriving: ['arrived', 'وصلت إلى نقطة الانطلاق'],
    arrived: ['in_progress', 'ركب الراكب — بدء الرحلة'],
    in_progress: ['completed', 'إنهاء الرحلة عند الوجهة'],
  };
  function onRideUpdate(ride) {
    const prev = S.ride && S.ride.id === ride.id ? S.ride.status : null;
    S.ride = ride;
    if (['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      hideOffer();
      $('rideStageTitle').textContent = {
        accepted: 'قبلت الرحلة', arriving: 'في الطريق إلى الراكب',
        arrived: 'وصلت — بانتظار الراكب', in_progress: 'الرحلة جارية',
      }[ride.status];
      $('ridePassenger').textContent = ride.passengerName || 'الراكب';
      $('ridePassengerAvatar').textContent = (ride.passengerName || 'ر').trim().charAt(0);
      $('rideFareD').textContent = fmt(ride.total);
      $('rideMetaD').textContent = [
        T.CATEGORIES[ride.category]?.name,
        ride.payment === 'wallet' ? 'الدفع: محفظة' : 'الدفع: نقداً',
        fmtKm(ride.distanceKm),
      ].filter(Boolean).join(' • ');
      $('rideFrom').textContent = ride.from.name;
      $('rideTo').textContent = ride.to.name;
      const target = ride.status === 'in_progress' ? ride.to : ride.from;
      $('btnNav').href = `https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}&travelmode=driving`;
      const call = $('btnCallPassenger');
      if (ride.phone) { call.href = 'tel:' + ride.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
      else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
      const next = NEXT_ACTION[ride.status];
      $('btnRideAction').textContent = next ? next[1] : '—';
      $('btnCancelRideD').classList.toggle('hidden', ride.status === 'in_progress');
      setMarker('pickup', [ride.from.lat, ride.from.lng], T.originIcon());
      setMarker('dropoff', [ride.to.lat, ride.to.lng], T.destIcon());
      showStage('stageRideD');
      navThrottle = 0;
      drawNavRoute();
      if (prev !== ride.status && ride.status === 'accepted') toast('توجه إلى نقطة انطلاق الراكب');
    } else if (ride.status === 'completed') {
      clearNav();
      S.ride = null;
      toast(`اكتملت الرحلة — أجرتها ${fmt(ride.total)}`);
      showStage('stageHomeD');
      loadEarnings();
      refreshMe();
    } else if (ride.status === 'cancelled') {
      clearNav();
      if (prev && prev !== 'cancelled') toast('أُلغيت الرحلة');
      S.ride = null;
      showStage('stageHomeD');
    } else if (ride.status === 'no_driver' || ride.status === 'searching') {
      hideOffer();
    }
  }

  /* ---------- أرباح ---------- */
  async function loadEarnings() {
    try {
      const data = await api('/api/driver/history', { token: S.token });
      S.earnings = data;
      const e = data.earnings || {};
      $('earnToday').textContent = fmt(e.today || 0);
      $('earnWeek').textContent = fmt(e.week || 0);
      $('dDrawerEarn').textContent = fmt(e.today || 0);
      const done = (data.rides || []).filter((r) => r.status === 'completed');
      $('ridesToday').textContent = fmtNum(done.length);
    } catch { /* الأرباح تُحدّث لاحقاً */ }
  }

  /* ---------- دردشة ---------- */
  const QUICK_REPLIES = ['أنا في الطريق إليك', 'وصلت، أنا بانتظارك', 'دقيقة وأصل', 'أين تقف بالضبط؟'];
  function renderChatBadge() {
    const b = $('chatBadgeD');
    b.classList.toggle('hidden', !S.chatUnread);
    b.textContent = fmtNum(S.chatUnread);
  }
  function appendChat(msg) {
    const mine = msg.fromRole === 'driver';
    const el = document.createElement('div');
    el.className = 'msg ' + (mine ? 'me' : 'them');
    el.innerHTML = `${esc(msg.text)}<span class="msg-time">${fmtTime(msg.at)}</span>`;
    $('chatMessagesD').appendChild(el);
    $('chatMessagesD').scrollTop = $('chatMessagesD').scrollHeight;
  }
  function openChat() {
    if (!S.ride) return;
    $('chatNameD').textContent = S.ride.passengerName || 'الراكب';
    $('chatAvatarD').textContent = (S.ride.passengerName || 'ر').trim().charAt(0);
    if (!$('chatMessagesD').children.length && Array.isArray(S.ride.messages)) {
      S.ride.messages.forEach(appendChat);
    }
    $('chatQuickD').innerHTML = QUICK_REPLIES.map((q) => `<button class="chip" type="button"><span>${esc(q)}</span></button>`).join('');
    $('chatQuickD').querySelectorAll('.chip').forEach((el) => {
      el.addEventListener('click', () => sendChat(el.textContent.trim()));
    });
    S.chatUnread = 0; renderChatBadge();
    $('chatPanelD').classList.add('on');
    setTimeout(() => $('chatInputD').focus(), 350);
  }
  function sendChat(text) {
    const t = (text || '').trim();
    if (!t || !S.ride || !S.socket) return;
    S.socket.emit('chat', { rideId: S.ride.id, text: t });
    $('chatInputD').value = '';
  }

  /* ---------- قائمة ولوحات ---------- */
  function openDrawer() { $('drawerD').classList.add('on'); $('drawerOverlayD').classList.add('on'); }
  function closeDrawer() { $('drawerD').classList.remove('on'); $('drawerOverlayD').classList.remove('on'); }
  function closePanel() { $('panelD').classList.remove('on'); }
  function openPanel(title, render) {
    closeDrawer();
    $('panelTitleD').textContent = title;
    $('panelBodyD').innerHTML = T.skeleton(4);
    $('panelD').classList.add('on');
    render($('panelBodyD'));
  }
  const PANELS = {
    async earnings(body) {
      try {
        const data = await api('/api/driver/history', { token: S.token });
        S.earnings = data;
        const e = data.earnings || {};
        const rides = data.rides || [];
        const done = rides.filter((r) => r.status === 'completed');
        const gross = done.reduce((s, r) => s + (r.total || 0), 0);
        const commission = done.reduce((s, r) => s + (r.commission || 0), 0);
        const daily = data.daily || [];
        const max = Math.max(1, ...daily.map((d) => d.amount || 0));
        body.innerHTML = `
          <div class="wallet-hero">
            <div class="lbl">${icon('wallet')} صافي أرباحك اليوم</div>
            <div class="amount">${fmt(e.today || 0)}</div>
            <p class="note">الصافي بعد عمولة المنصة. أسبوعك: ${fmt(e.week || 0)} • مجموعك الكلي: ${fmt(e.total || 0)}</p>
          </div>
          <div class="card"><h3>آخر سبعة أيام (صافي)</h3>
            ${daily.length ? `<div class="bars">${daily.map((d, i) => `
              <div class="bar-col"><span class="bar-val">${d.amount ? fmtNum(d.amount) : ''}</span>
              <div class="bar ${i === daily.length - 1 ? 'today' : ''}" style="height:${Math.max(3, (d.amount || 0) / max * 78)}%"></div>
              <span class="bar-lbl">${esc(d.day || '')}</span></div>`).join('')}</div>`
              : T.emptyState('chart', 'لا أرباح بعد', 'عند إكمال رحلاتك سيظهر ملخصك اليومي هنا.')}
          </div>
          <div class="card"><h3>ملخص رحلاتك المكتملة</h3>
            <div class="fare-line"><span>عدد الرحلات المكتملة</span><b>${fmtNum(done.length)}</b></div>
            <div class="fare-line"><span>إجمالي الأجور</span><b>${fmt(gross)}</b></div>
            <div class="fare-line"><span>عمولات المنصة</span><b>−${fmt(commission)}</b></div>
            <div class="fare-line total"><span>صافي أرباحك</span><b>${fmt(gross - commission)}</b></div>
          </div>
          <div class="card"><h3>سجل الرحلات</h3>
          ${rides.length ? rides.map((r) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic">${icon('car')}</span>
              <span class="row-main"><span class="row-title">${esc(r.from?.name || '—')} ← ${esc(r.to?.name || '—')}</span>
              <br><span class="row-sub">${fmtDateTime(r.createdAt)} • ${esc(r.passengerName || 'راكب')} • ${r.payment === 'wallet' ? 'محفظة' : 'نقداً'}</span></span>
              <span class="row-end"><b class="num">${fmt(r.total)}</b><br>
              <span class="status-pill st-${esc(r.status)}"><i></i>${T.statusLabel(r.status)}</span></span>
            </div>`).join('')
            : T.emptyState('history', 'لا رحلات بعد', 'اتصل بعد اعتماد مستنداتك لتبدأ استقبال الطلبات.')}
          </div>`;
        loadEarnings();
      } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل أرباحك', e.message)}</div>`; }
    },
    documents(body) {
      const render = () => {
        const docs = docsOf();
        const status = T.docStatus(S.driver || {});
        const statusHtml = {
          approved: `<div class="banner banner-info">${icon('check')}<div><b>مستنداتك معتمدة</b>تستطيع الاتصال واستقبال الطلبات متى شئت.</div></div>`,
          rejected: `<div class="banner banner-danger">${icon('alert')}<div><b>رُفضت مستنداتك</b>تأكد من صحة الأرقام وأعد إرسالها لتراجعها الإدارة من جديد.</div></div>`,
          pending: (docs.licenseNumber || docs.registrationNumber)
            ? `<div class="banner banner-warn">${icon('clock')}<div><b>قيد مراجعة الإدارة</b>وصلتنا أرقام مستنداتك. لن تستطيع الاتصال قبل الاعتماد — سنحدّث هذه الحالة فور مراجعتها.</div></div>`
            : `<div class="banner banner-warn">${icon('doc')}<div><b>بانتظار أرقام مستنداتك</b>أدخل الرقمين أسفل ثم انتظر اعتماد الإدارة لتبدأ العمل.</div></div>`,
        }[status];
        body.innerHTML = `${statusHtml}
          <div class="card"><h3>أرقام المستندات</h3>
            <div class="field"><label>رقم إجازة السوق</label>
              <div class="input-wrap"><span data-icon="doc"></span>
              <input class="input ltr" type="text" data-license placeholder="رقم الإجازة" value="${esc(docs.licenseNumber || '')}"></div></div>
            <div class="field"><label>رقم سنوية السيارة</label>
              <div class="input-wrap"><span data-icon="car"></span>
              <input class="input ltr" type="text" data-registration placeholder="رقم السنوية" value="${esc(docs.registrationNumber || '')}"></div></div>
            <div class="fare-line"><span>حالة الاعتماد</span>
              <span class="status-pill st-${status}"><i></i>${T.statusLabel(status)}</span></div>
            <button class="btn btn-primary" type="button" data-docs-send style="margin-top:14px">
              ${icon('send')} ${docs.licenseNumber ? 'تحديث الأرقام وإعادة الإرسال' : 'إرسال للإدارة للاعتماد'}</button>
            <p class="small muted" style="margin-top:11px;line-height:1.7">تستخدم الإدارة هذه الأرقام للتحقق من أهليتك للقيادة معنا فقط.</p>
          </div>`;
        T.hydrateIcons(body);
        body.querySelector('[data-docs-send]').addEventListener('click', async (ev) => {
          const licenseNumber = body.querySelector('[data-license]').value.trim();
          const registrationNumber = body.querySelector('[data-registration]').value.trim();
          if (!licenseNumber || !registrationNumber) { toast('أدخل رقمي الإجازة والسنوية معاً'); return; }
          ev.currentTarget.disabled = true;
          try {
            const data = await api('/api/driver/documents', {
              method: 'POST', body: { licenseNumber, registrationNumber }, token: S.token,
            });
            const driver = data.driver || data.user;
            if (driver) applyDriver({ ...S.driver, ...driver });
            else {
              S.driver.documents = { ...docsOf(), licenseNumber, registrationNumber, status: 'pending' };
              renderDocsBanner();
            }
            saveSession();
            toast('أُرسلت مستنداتك إلى الإدارة للمراجعة');
            render();
          } catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
        });
      };
      render();
      refreshMe().then(render);
    },
    account(body) {
      const d = S.driver || {};
      const status = T.docStatus(d);
      body.innerHTML = `<div class="card">
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
          <div class="avatar">${esc((d.name || 'س').charAt(0))}</div>
          <div><div class="bold" style="font-size:18px">${esc(d.name || 'سائق')}</div>
          <div class="muted num">${esc(d.phone || '')}</div></div>
          <span style="margin-inline-start:auto">${T.ratingText(d.rating)}</span>
        </div>
        <div class="fare-line"><span>السيارة</span><b>${esc(d.car || '—')}</b></div>
        <div class="fare-line"><span>رقم اللوحة</span><b class="num">${esc(d.plate || '—')}</b></div>
        <div class="fare-line"><span>الفئة</span><b>${T.CATEGORIES[d.category]?.name || d.category || '—'}</b></div>
        <div class="fare-line"><span>حالة المستندات</span><span class="status-pill st-${status}"><i></i>${T.statusLabel(status)}</span></div>
        <div class="fare-line"><span>حالة الاتصال</span><b>${S.online ? 'متصل' : 'غير متصل'}</b></div>
        ${d.createdAt ? `<div class="fare-line"><span>انضممت في</span><b>${T.fmtDate(d.createdAt)}</b></div>` : ''}
      </div>
      <button class="btn btn-danger" type="button" data-act="logout">${icon('logout')} تسجيل الخروج</button>`;
      body.querySelector('[data-act="logout"]').addEventListener('click', () => { closePanel(); logout(); });
    },
  };

  /* ---------- الربط والبدء ---------- */
  function switchTab(login) {
    $('tabLoginD').classList.toggle('on', login);
    $('tabRegisterD').classList.toggle('on', !login);
    $('formLoginD').classList.toggle('hidden', !login);
    $('formRegisterD').classList.toggle('hidden', login);
  }
  function bind() {
    $('tabLoginD').addEventListener('click', () => switchTab(true));
    $('tabRegisterD').addEventListener('click', () => switchTab(false));
    $('formLoginD').addEventListener('submit', (e) => authSubmit('login', e));
    $('formRegisterD').addEventListener('submit', (e) => authSubmit('register', e));
    $('btnMenuD').addEventListener('click', () => { if (S.driver) openDrawer(); else toast('سجّل دخولك أولاً'); });
    $('drawerOverlayD').addEventListener('click', closeDrawer);
    $('btnLogoutD').addEventListener('click', () => logout());
    document.querySelectorAll('[data-panel-d]').forEach((el) => {
      el.addEventListener('click', () => {
        const titles = { earnings: 'أرباحي ورحلاتي', documents: 'مستنداتي', account: 'حسابي' };
        openPanel(titles[el.dataset.panelD], PANELS[el.dataset.panelD]);
      });
    });
    $('btnPanelCloseD').addEventListener('click', closePanel);
    $('btnGpsD').addEventListener('click', async () => {
      const p = await locateOnce();
      if (!p) toast('تعذّر تحديد موقعك — فعّل إذن الموقع');
      else emitLocation(true);
    });
    $('onlineSwitch').addEventListener('click', () => setOnline(!S.online));
    $('btnAcceptOffer').addEventListener('click', acceptOffer);
    $('btnRejectOffer').addEventListener('click', rejectOffer);
    $('btnRideAction').addEventListener('click', () => {
      if (!S.ride) return;
      const next = NEXT_ACTION[S.ride.status];
      if (next) S.socket.emit('ride:status', { rideId: S.ride.id, status: next[0] });
    });
    $('btnCancelRideD').addEventListener('click', () => {
      if (!S.ride) return;
      if (!confirm('هل تريد إلغاء هذه الرحلة؟ سيُبلَّغ الراكب فوراً.')) return;
      S.socket.emit('ride:cancel', { rideId: S.ride.id });
    });
    $('btnChatD').addEventListener('click', openChat);
    $('btnChatCloseD').addEventListener('click', () => $('chatPanelD').classList.remove('on'));
    $('chatFormD').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatInputD').value); });
    window.addEventListener('resize', () => {
      document.documentElement.style.setProperty('--sheet-h', $('sheetD').offsetHeight + 'px');
    });
  }
  function init() {
    initMap();
    bind();
    const saved = session.get('driver');
    if (saved && saved.token && saved.driver) {
      S.token = saved.token;
      applyDriver(saved.driver);
      enterApp();
      refreshMe();
    } else {
      showStage('stageAuthD');
    }
    renderOnline();
  }
  init();
})();
