'use strict';
/* تكسي العراق — واجهة الراكب: خريطة حية، حجز بسعر ثابت، تتبع، دفع نقدي/محفظة، تقييم */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDateTime, fmtTime, icon, starIcon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, user: null, socket: null, map: null,
    from: null, to: null, routeInfo: null, category: 'economy', payment: 'cash',
    coupon: null, flags: { scheduled: false, intercity: false, airport: false },
    quotes: {}, ride: null, nearby: [], favorites: [], recent: [],
    picking: null, activeField: 'to', chatUnread: 0, rating: 0, driverLoc: null,
    markers: {}, nearbyLayer: null, searchTimer: null, installPrompt: null, doneRideId: null,
  };

  /* ---------- مراحل البطاقة ---------- */
  const STAGES = ['stageAuth', 'stageHome', 'stageSearch', 'stageOptions', 'stageSearching',
    'stageNoDriver', 'stageScheduled', 'stageTracking', 'stageDone'];
  function showStage(id) {
    STAGES.forEach((s) => $(s).classList.toggle('on', s === id));
    requestAnimationFrame(() => {
      const h = $('sheet').offsetHeight;
      document.documentElement.style.setProperty('--sheet-h', h + 'px');
      if (S.map) S.map.invalidateSize();
    });
  }

  /* ---------- خريطة وعلامات ---------- */
  function initMap() {
    S.map = T.initMap('map', [33.3152, 44.3661], 12);
    S.nearbyLayer = L.layerGroup().addTo(S.map);
    S.map.on('move', () => {
      if (S.picking) updatePickAddr();
    });
  }
  function setMarker(key, latlng, ic) {
    if (S.markers[key]) { S.markers[key].setLatLng(latlng); return S.markers[key]; }
    S.markers[key] = L.marker(latlng, { icon: ic }).addTo(S.map);
    return S.markers[key];
  }
  function clearMarker(key) {
    if (S.markers[key]) { S.map.removeLayer(S.markers[key]); delete S.markers[key]; }
  }
  function drawRoute() {
    if (S.markers.route) { S.map.removeLayer(S.markers.route); delete S.markers.route; }
    if (S.markers.routeCase) { S.map.removeLayer(S.markers.routeCase); delete S.markers.routeCase; }
    if (!S.routeInfo || !S.from || !S.to) return;
    const coords = S.routeInfo.coords;
    S.markers.routeCase = L.polyline(coords, { color: '#ffffff', weight: 9, opacity: .9, lineJoin: 'round' }).addTo(S.map);
    S.markers.route = L.polyline(coords, {
      color: '#00795f', weight: 5, opacity: .95, lineJoin: 'round',
      dashArray: S.routeInfo.estimated ? '2 9' : null,
    }).addTo(S.map);
    S.map.fitBounds(L.latLngBounds(coords).pad(0.22), { animate: true });
  }
  function renderNearby() {
    if (!S.nearbyLayer) return;
    S.nearbyLayer.clearLayers();
    const activeId = S.ride && S.ride.driver ? S.ride.driver.id : null;
    S.nearby.forEach((d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      if (activeId && d.id === activeId) return;
      L.marker([d.lat, d.lng], { icon: T.driverMapIcon(false), interactive: false }).addTo(S.nearbyLayer);
    });
    const n = S.nearby.length;
    $('nearbyPill').classList.toggle('hidden', !S.user);
    $('nearbyText').textContent = n > 0
      ? `${fmtNum(n)} ${n === 1 ? 'سائق متصل الآن' : 'سائقين متصلين الآن'}`
      : 'لا سائقين متصلين الآن';
    $('homeDriversText').textContent = n > 0
      ? `يوجد ${fmtNum(n)} ${n === 1 ? 'سائق متصل' : 'سائقين متصلين'} الآن — السيارات على الخريطة حقيقية ومباشرة.`
      : 'لا يوجد سائق متصل حالياً. يمكنك تجهيز رحلتك أو جدولتها، وسنبحث فور توفر سائق.';
  }

  async function locateMe(moveMap = true) {
    const btn = $('btnGps'); btn.classList.add('busy');
    try {
      const p = await T.geolocate();
      setMarker('me', [p.lat, p.lng], T.meIcon());
      if (moveMap) S.map.flyTo([p.lat, p.lng], Math.max(S.map.getZoom(), 14), { duration: .8 });
      return p;
    } finally { btn.classList.remove('busy'); }
  }

  /* ---------- جلسة ومصادقة ---------- */
  function saveSession() {
    session.set('passenger', { token: S.token, user: S.user });
  }
  function applyUser(user) {
    S.user = user;
    S.favorites = Array.isArray(user.favorites) ? user.favorites : S.favorites;
    const first = (user.name || '').trim().split(' ')[0];
    $('homeGreeting').textContent = first ? `أهلاً ${first}، وين رايح؟` : 'وين رايح اليوم؟';
    $('drawerName').textContent = user.name || 'راكب';
    $('drawerPhone').textContent = user.phone || '';
    $('drawerAvatar').textContent = (user.name || 'ر').trim().charAt(0);
    $('drawerWallet').textContent = fmt(user.wallet || 0);
    $('walletBalanceNote').textContent = 'الرصيد: ' + fmt(user.wallet || 0);
    renderFavorites();
  }
  async function refreshMe() {
    try {
      const data = await api('/api/me', { token: S.token });
      const user = data.user || data.passenger || data;
      if (user && user.id) { applyUser({ ...S.user, ...user }); saveSession(); }
    } catch (e) {
      if (e.status === 401) logout(false);
    }
  }
  function enterApp() {
    showStage('stageHome');
    connectSocket();
    renderNearby();
    loadRecent();
    locateMe(false).then(async (p) => {
      if (!S.from) {
        const name = await T.reverseName(p.lat, p.lng);
        setFrom({ name, lat: p.lat, lng: p.lng }, false);
      }
      S.map.flyTo([p.lat, p.lng], 13, { duration: .8 });
    }).catch(() => { /* يبقى مركز بغداد حتى يختار الراكب */ });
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
      errEl.textContent = 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً';
      errEl.classList.add('on'); return;
    }
    btn.disabled = true;
    const old = btn.innerHTML;
    btn.innerHTML = '<span class="spinner"></span> لحظة…';
    try {
      const body = isLogin
        ? { role: 'passenger', phone, password }
        : { role: 'passenger', name: $('regName').value.trim(), phone, password };
      const data = await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      S.token = data.token;
      applyUser(data.user || data.passenger || {});
      saveSession();
      toast(isLogin ? 'أهلاً بعودتك' : 'تم إنشاء حسابك، أهلاً بك في تكسي العراق');
      enterApp();
    } catch (e) {
      errEl.textContent = e.message;
      errEl.classList.add('on');
    } finally { btn.disabled = false; btn.innerHTML = old; }
  }
  async function logout(callServer = true) {
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('passenger');
    S.token = null; S.user = null; S.ride = null; S.nearby = [];
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    closeDrawer(); closePanel();
    $('nearbyPill').classList.add('hidden');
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
    S.socket.on('ride:update', ({ ride }) => { if (ride) onRideUpdate(ride); });
    S.socket.on('driver:location', (p) => {
      if (!S.ride || p.rideId !== S.ride.id) return;
      S.driverLoc = { lat: p.lat, lng: p.lng };
      if (typeof p.etaMin === 'number') S.etaMin = p.etaMin;
      setMarker('driver', [p.lat, p.lng], T.driverMapIcon(true));
      updateEta();
    });
    S.socket.on('chat', (msg) => {
      if (!S.ride || msg.rideId !== S.ride.id) return;
      appendChat(msg);
      if (!$('chatPanel').classList.contains('on') && msg.fromRole !== 'passenger') {
        S.chatUnread += 1; renderChatBadge();
      }
    });
  }

  /* ---------- نقاط الرحلة ---------- */
  function setFrom(place, move = true) {
    S.from = place;
    $('inputFrom').value = place ? place.name : '';
    if (place) setMarker('from', [place.lat, place.lng], T.originIcon()); else clearMarker('from');
    if (place && move) S.map.flyTo([place.lat, place.lng], Math.max(S.map.getZoom(), 14));
    maybeRoute();
  }
  function setTo(place) {
    S.to = place;
    $('inputTo').value = place ? place.name : '';
    if (place) setMarker('to', [place.lat, place.lng], T.destIcon()); else clearMarker('to');
    maybeRoute();
  }
  let routeSeq = 0;
  async function maybeRoute() {
    if (!S.from || !S.to) return;
    const seq = ++routeSeq;
    S.routeInfo = await T.route(S.from, S.to);
    if (seq !== routeSeq) return;
    drawRoute();
    if ($('stageOptions').classList.contains('on')) loadQuotes();
  }
  async function goOptions() {
    if (!S.from) { toast('حدّد نقطة الانطلاق أولاً'); showStage('stageSearch'); $('inputFrom').focus(); return; }
    if (!S.to) { toast('اختر وجهتك أولاً'); showStage('stageSearch'); $('inputTo').focus(); return; }
    showStage('stageOptions');
    if (!S.routeInfo) await maybeRoute();
    drawRoute();
    loadQuotes();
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
  function onSearchInput(field) {
    S.activeField = field;
    const q = $(field === 'from' ? 'inputFrom' : 'inputTo').value.trim();
    clearTimeout(S.searchTimer);
    const box = $('searchResults');
    if (q.length < 2) { box.innerHTML = ''; return; }
    box.innerHTML = '<div class="searching-note"><span class="spinner"></span>جارٍ البحث عن الأماكن…</div>';
    S.searchTimer = setTimeout(async () => {
      try {
        const near = S.from || { lat: S.map.getCenter().lat, lng: S.map.getCenter().lng };
        const results = await T.searchPlaces(q, near);
        if (!results.length) {
          box.innerHTML = T.emptyState('search', 'ما لقينا نتائج', 'جرّب اسم حي أو معلم معروف، أو اختر النقطة على الخريطة.');
          return;
        }
        box.innerHTML = results.map((r) => placeRow(r)).join('');
        bindPlaceRows(box, (place) => {
          box.innerHTML = '';
          if (field === 'from') { setFrom(place); $('inputTo').focus(); }
          else { setTo(place); goOptions(); }
        });
      } catch {
        box.innerHTML = T.emptyState('alert', 'تعذّر البحث الآن', 'تحقق من اتصالك أو اختر النقطة على الخريطة مباشرة.');
      }
    }, 450);
  }

  /* اختيار على الخريطة */
  let pickAddrTimer = null;
  function startPicking(field) {
    S.picking = field;
    $('centerPin').classList.remove('hidden');
    $('pickBar').classList.remove('hidden');
    $('sheet').classList.add('hidden');
    $('pickTitle').textContent = field === 'from' ? 'حدّد نقطة الانطلاق' : 'حدّد وجهتك';
    const target = field === 'from' ? S.from : S.to;
    if (target) S.map.flyTo([target.lat, target.lng], 15);
    updatePickAddr(true);
  }
  function stopPicking() {
    S.picking = null;
    $('centerPin').classList.add('hidden');
    $('pickBar').classList.add('hidden');
    $('sheet').classList.remove('hidden');
    showStage($('stageSearch').classList.contains('on') || S.to ? 'stageSearch' : 'stageSearch');
  }
  function updatePickAddr(now = false) {
    clearTimeout(pickAddrTimer);
    const run = async () => {
      const c = S.map.getCenter();
      $('pickAddr').textContent = await T.reverseName(c.lat, c.lng);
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
  async function loadQuotes() {
    if (!S.routeInfo) return;
    const r = S.routeInfo;
    $('optRouteSummary').innerHTML = `${icon('nav')}<span><b>${fmtKm(r.distanceKm)}</b> • نحو <b>${fmtNum(r.durationMin)} دقيقة</b>${r.estimated ? ' • مسافة تقريبية' : ''}<br><span class="muted">${esc(S.from.name)} ← ${esc(S.to.name)}</span></span>`;
    $('catList').innerHTML = Object.keys(T.CATEGORIES).map((c) => `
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
    try {
      const results = await Promise.all(Object.keys(T.CATEGORIES).map((c) =>
        api('/api/quote', {
          method: 'POST',
          body: {
            distanceKm: r.distanceKm, durationMin: r.durationMin, category: c,
            intercity, airport: S.flags.airport, coupon: S.coupon ? S.coupon.code : undefined,
          },
        }).then((q) => [c, q])));
      S.quotes = Object.fromEntries(results);
    } catch (e) {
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
    const lines = [
      ['أجرة الانطلاق', fmt(q.base)],
      q.distanceFare ? [`المسافة (${fmtKm(q.distanceKm ?? S.routeInfo.distanceKm)})`, fmt(q.distanceFare)] : null,
      q.timeFare ? [`الوقت (${fmtNum(q.durationMin ?? S.routeInfo.durationMin)} دقيقة)`, fmt(q.timeFare)] : null,
      q.surge && q.surge > 1 ? ['معامل وقت الذروة', '×' + Number(q.surge).toLocaleString('ar-IQ')] : null,
      q.minApplied ? ['طُبّق الحد الأدنى للأجرة', fmt(q.minFare)] : null,
      q.discount ? [`خصم الكوبون ${S.coupon ? '(' + esc(S.coupon.code) + ')' : ''}`, '<span class="disc">−' + fmt(q.discount) + '</span>'] : null,
    ].filter(Boolean);
    box.innerHTML = lines.map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('')
      + `<div class="fare-line total"><span>المجموع الثابت</span><b>${fmt(q.total)}</b></div>`
      + '<p class="small muted" style="margin-top:7px">هذا هو السعر النهائي قبل التأكيد — لا مفاجآت عند الوصول.</p>';
    updatePayState();
  }
  function updatePayState() {
    $('payCash').classList.toggle('on', S.payment === 'cash');
    $('payWallet').classList.toggle('on', S.payment === 'wallet');
    const balance = (S.user && S.user.wallet) || 0;
    $('walletBalanceNote').textContent = 'الرصيد: ' + fmt(balance);
    const q = S.quotes[S.category];
    const insufficient = S.payment === 'wallet' && q && balance < q.total;
    $('btnConfirmRide').disabled = !q || insufficient;
    if (insufficient) toast('رصيد المحفظة لا يكفي لهذه الرحلة — اختر الدفع نقداً');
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
  function rideSummaryHtml(ride) {
    return `${icon('nav')}<span><b>${esc(ride.from.name)}</b> ← <b>${esc(ride.to.name)}</b><br>
      <span class="muted">${T.CATEGORIES[ride.category]?.name || ride.category} • ${fmtKm(ride.distanceKm)} • ${ride.payment === 'wallet' ? 'محفظة' : 'نقداً'} • </span><b>${fmt(ride.total)}</b></span>`;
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
      airport: S.flags.airport, scheduledAt,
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
    });
  }

  const STEP_DEFS = [
    ['accepted', 'قُبلت', 'check'], ['arriving', 'في الطريق', 'car'],
    ['arrived', 'وصل', 'pin'], ['in_progress', 'الرحلة', 'nav'], ['completed', 'الوصول', 'flag'],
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
    const straight = T.haversineKm(S.driverLoc, target);
    const etaMin = typeof S.etaMin === 'number'
      ? Math.max(1, Math.round(S.etaMin))
      : Math.max(1, Math.round(straight * 1.35 / 30 * 60));
    const label = ride.status === 'in_progress' ? 'الوصول المتوقع إلى وجهتك' : 'وصول السائق المتوقع إليك';
    $('trackStatusSub').textContent = ride.status === 'arrived'
      ? 'السائق بانتظارك عند نقطة الانطلاق'
      : `${label}: نحو ${fmtNum(etaMin)} ${etaMin === 1 ? 'دقيقة' : 'دقائق'} • يبعد ${fmtKm(straight)}`;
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
    if (typeof ride.etaMin === 'number') S.etaMin = ride.etaMin;
    if (ride.driver && typeof ride.driver.lat === 'number') {
      S.driverLoc = { lat: ride.driver.lat, lng: ride.driver.lng };
      setMarker('driver', [ride.driver.lat, ride.driver.lng], T.driverMapIcon(true));
    }
    renderNearby();
    switch (ride.status) {
      case 'searching':
        $('searchingSummary').innerHTML = rideSummaryHtml(ride);
        $('searchingText').textContent = S.nearby.length
          ? 'نرسل طلبك إلى السائقين المتصلين قربك الآن'
          : 'لا سائق متصل حالياً — سنواصل المحاولة لحظات ثم نخبرك';
        showStage('stageSearching');
        break;
      case 'no_driver':
        showStage('stageNoDriver');
        break;
      case 'scheduled':
        $('schedDetails').innerHTML = `${icon('calendar')}<span><b>${esc(ride.from.name)}</b> ← <b>${esc(ride.to.name)}</b><br>
          <span class="muted">الانطلاق: ${fmtDateTime(ride.scheduledAt)} • </span><b>${fmt(ride.total)}</b></span>`;
        showStage('stageScheduled');
        break;
      case 'accepted': case 'arriving': case 'arrived': case 'in_progress': {
        const d = ride.driver || {};
        $('trackStatusTitle').textContent = {
          accepted: 'قبل سائق رحلتك', arriving: 'سائقك في الطريق إليك',
          arrived: 'سائقك وصل', in_progress: 'رحلتك جارية، طريق السلامة',
        }[ride.status];
        $('driverAvatar').textContent = (d.name || ride.driverName || 'س').trim().charAt(0);
        $('driverName').textContent = d.name || ride.driverName || 'السائق';
        $('driverRating').innerHTML = T.ratingText(d.rating);
        $('driverCar').textContent = d.car || T.CATEGORIES[ride.category]?.name || '';
        $('driverPlate').textContent = d.plate || '—';
        $('trackFare').textContent = fmt(ride.total);
        const call = $('btnCallDriver');
        if (d.phone) { call.href = 'tel:' + d.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
        else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
        $('trackRoute').innerHTML = rideSummaryHtml(ride);
        $('btnCancelRide').classList.toggle('hidden', ride.status === 'in_progress');
        renderSteps(ride.status);
        if (prevStatus !== ride.status) {
          if (ride.status === 'arrived') { toast('سائقك وصل إلى نقطة الانطلاق'); T.beep(2); }
          if (ride.status === 'accepted') toast('قبل سائق رحلتك، تابع موقعه على الخريطة');
        }
        showStage('stageTracking');
        updateEta();
        break;
      }
      case 'completed': {
        if (S.doneRideId === ride.id) break;
        S.doneRideId = ride.id;
        clearMarker('driver');
        $('doneFare').textContent = fmt(ride.total);
        $('doneDriverName').textContent = (ride.driver && ride.driver.name) || ride.driverName || 'السائق';
        $('donePayNote').textContent = ride.payment === 'wallet'
          ? 'خُصمت الأجرة من محفظتك. شكراً لركوبك معنا.'
          : 'ادفع الأجرة نقداً للسائق. شكراً لركوبك معنا.';
        const f = ride.fare || {};
        $('doneDetails').innerHTML = [
          ['من', esc(ride.from.name)], ['إلى', esc(ride.to.name)],
          ['الفئة', T.CATEGORIES[ride.category]?.name || ride.category],
          ['المسافة', fmtKm(ride.distanceKm)],
          f.discount ? ['خصم الكوبون', '<span class="disc">−' + fmt(f.discount) + '</span>'] : null,
          ['الدفع', ride.payment === 'wallet' ? 'محفظة' : 'نقداً'],
        ].filter(Boolean).map(([k, v]) => `<div class="fare-line"><span>${k}</span><b>${v}</b></div>`).join('');
        S.rating = 0; renderRateStars();
        $('rateComment').value = '';
        showStage('stageDone');
        refreshMe(); loadRecent();
        break;
      }
      case 'cancelled':
        clearMarker('driver');
        if (prevStatus && prevStatus !== 'cancelled') toast('أُلغيت الرحلة');
        S.ride = null;
        showStage('stageHome');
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
    S.ride = null; S.doneRideId = null; S.chatUnread = 0; renderChatBadge();
    clearMarker('driver');
    showStage('stageHome');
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
    const d = S.ride.driver || {};
    $('chatName').textContent = d.name || S.ride.driverName || 'السائق';
    $('chatAvatar').textContent = (d.name || 'س').trim().charAt(0);
    $('chatSub').textContent = [d.car, d.plate].filter(Boolean).join(' • ') || 'مراسلة داخل الرحلة';
    if (!$('chatMessages').children.length && Array.isArray(S.ride.messages)) {
      S.ride.messages.forEach(appendChat);
    }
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
    if (!t || !S.ride || !S.socket) return;
    S.socket.emit('chat', { rideId: S.ride.id, text: t });
    $('chatInput').value = '';
  }

  /* ---------- مشاركة وطوارئ ---------- */
  async function shareRide() {
    if (!S.ride) return;
    const r = S.ride; const d = r.driver || {};
    const loc = S.driverLoc || r.to;
    const text = `أنا في رحلة مع تكسي العراق من ${r.from.name} إلى ${r.to.name}.`
      + (d.name ? ` السائق: ${d.name}${d.car ? ' — ' + d.car : ''}${d.plate ? ' — لوحة ' + d.plate : ''}.` : '')
      + ` الحالة: ${T.statusLabel(r.status)}. الموقع: https://www.google.com/maps?q=${loc.lat},${loc.lng}`;
    const res = await T.shareText('رحلتي — تكسي العراق', text);
    if (res === 'copied') toast('نُسخت تفاصيل الرحلة، الصقها لمن تريد');
    if (res === 'failed') toast('تعذّرت المشاركة على هذا الجهاز');
  }
  async function sosShare() {
    try {
      const p = await T.geolocate();
      const text = `أحتاج مساعدة. موقعي الحالي: https://www.google.com/maps?q=${p.lat},${p.lng}`
        + (S.ride && S.ride.driver ? ` — أنا في رحلة تكسي العراق، السائق ${S.ride.driver.name || ''} لوحة ${S.ride.driver.plate || ''}` : '');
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
      <button class="btn btn-danger" type="button" data-act="logout">${icon('logout')} تسجيل الخروج</button>`;
      body.querySelector('[data-act="logout"]').addEventListener('click', () => { closePanel(); logout(); });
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
          api('/api/me', { token: S.token }).catch(() => ({})),
          api('/api/me/transactions', { token: S.token }).catch(() => ({ transactions: [] })),
        ]);
        const user = me.user || me.passenger || me;
        if (user && typeof user.wallet === 'number') applyUser({ ...S.user, ...user });
        const list = tx.transactions || [];
        const typeLabel = { topup: 'شحن محفظة', ride: 'أجرة رحلة', refund: 'استرداد', adjust: 'تعديل من الإدارة', bonus: 'مكافأة' };
        body.innerHTML = `
          <div class="wallet-hero">
            <div class="lbl">${icon('wallet')} رصيد محفظتك</div>
            <div class="amount">${fmt(S.user.wallet || 0)}</div>
            <p class="note">المحفظة تبدأ من صفر. الشحن يتم عبر إدارة تكسي العراق، وسيُتاح الدفع بالبطاقة هنا عند تفعيل بوابة الدفع — لا توجد وسيلة شحن ذاتي حالياً.</p>
          </div>
          <div class="card"><h3>سجل المعاملات</h3>
          ${list.length ? list.map((t) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic ${Number(t.amount) >= 0 ? '' : 'yellow'}">${icon(Number(t.amount) >= 0 ? 'plus' : 'car')}</span>
              <span class="row-main"><span class="row-title">${esc(t.reason || typeLabel[t.type] || 'معاملة')}</span>
              <br><span class="row-sub">${fmtDateTime(t.createdAt)}</span></span>
              <span class="tx-amount ${Number(t.amount) >= 0 ? 'plus' : 'minus'}">${Number(t.amount) >= 0 ? '+' : '−'}${fmt(Math.abs(t.amount))}</span>
            </div>`).join('')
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
        body.innerHTML = `
          <div class="card"><h3>راسل فريق الدعم</h3>
            <p class="muted small" style="margin-bottom:12px;line-height:1.7">اكتب مشكلتك أو استفسارك وسيرد عليك فريق تكسي العراق. تظهر حالة رسائلك أسفل هذه الصفحة.</p>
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
              <br><span class="row-sub">${fmtDateTime(t.createdAt)}</span></span>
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

  /* ---------- أعلام الرحلة ---------- */
  function setFlag(name, value) {
    S.flags[name] = value;
    $('flagScheduled').classList.toggle('on', S.flags.scheduled);
    $('flagIntercity').classList.toggle('on', S.flags.intercity);
    $('flagAirport').classList.toggle('on', S.flags.airport);
    $('quickScheduled').classList.toggle('on', S.flags.scheduled);
    $('quickIntercity').classList.toggle('on', S.flags.intercity);
    $('quickAirport').classList.toggle('on', S.flags.airport);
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
    $('tabLogin').addEventListener('click', () => switchTab(true));
    $('tabRegister').addEventListener('click', () => switchTab(false));
    $('formLogin').addEventListener('submit', (e) => authSubmit('login', e));
    $('formRegister').addEventListener('submit', (e) => authSubmit('register', e));
    $('btnMenu').addEventListener('click', () => { if (S.user) openDrawer(); else toast('سجّل دخولك أولاً'); });
    $('drawerOverlay').addEventListener('click', closeDrawer);
    $('btnLogout').addEventListener('click', () => logout());
    document.querySelectorAll('[data-panel]').forEach((el) => {
      el.addEventListener('click', () => {
        const titles = { account: 'حسابي', history: 'رحلاتي', wallet: 'محفظتي ومعاملاتي', favorites: 'أماكني المفضلة', support: 'الدعم' };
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
    $('btnWhereTo').addEventListener('click', () => { showStage('stageSearch'); setTimeout(() => $('inputTo').focus(), 300); });
    ['Scheduled', 'Intercity', 'Airport'].forEach((n) => {
      const key = n.toLowerCase();
      $('quick' + n).addEventListener('click', () => {
        setFlag(key, !S.flags[key]);
        showStage('stageSearch');
        setTimeout(() => $('inputTo').focus(), 300);
      });
      $('flag' + n).addEventListener('click', () => setFlag(key, !S.flags[key]));
    });
    $('btnSearchBack').addEventListener('click', () => showStage('stageHome'));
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
    $('btnPickFrom').addEventListener('click', () => startPicking('from'));
    $('btnPickTo').addEventListener('click', () => startPicking('to'));
    $('btnPickCancel').addEventListener('click', stopPicking);
    $('btnPickConfirm').addEventListener('click', async () => {
      const c = S.map.getCenter();
      const place = { name: $('pickAddr').textContent, lat: c.lat, lng: c.lng };
      const field = S.picking;
      stopPicking();
      if (field === 'from') { setFrom(place, false); $('inputTo').focus(); }
      else { setTo(place); goOptions(); }
    });
    $('btnSwap').addEventListener('click', () => {
      const a = S.from; const b = S.to;
      S.routeInfo = null;
      setFrom(b, false); setTo(a);
      toast('بُدّلت نقطتا الانطلاق والوجهة');
    });
    $('payCash').addEventListener('click', () => { S.payment = 'cash'; updatePayState(); });
    $('payWallet').addEventListener('click', () => { S.payment = 'wallet'; updatePayState(); });
    $('btnCoupon').addEventListener('click', applyCoupon);
    $('couponInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); } });
    $('btnConfirmRide').addEventListener('click', confirmRide);
    $('btnCancelSearch').addEventListener('click', cancelRide);
    $('btnCancelRide').addEventListener('click', cancelRide);
    $('btnCancelScheduled').addEventListener('click', cancelRide);
    $('btnSchedDone').addEventListener('click', () => showStage('stageHome'));
    $('btnRetryRide').addEventListener('click', confirmRide);
    $('btnNoDriverBack').addEventListener('click', () => { S.ride = null; showStage('stageOptions'); loadQuotes(); });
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
      if (S.socket && S.ride) {
        S.socket.emit('ride:rate', { rideId: S.ride.id, stars: S.rating, comment: $('rateComment').value.trim() });
      }
      toast('شكراً لتقييمك، يساعدنا نحسّن الخدمة');
      resetToHome();
    });
    $('btnSkipRate').addEventListener('click', resetToHome);
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault(); S.installPrompt = e;
      $('btnInstall').classList.remove('hidden');
    });
    $('btnInstall').addEventListener('click', async () => {
      if (!S.installPrompt) return;
      S.installPrompt.prompt();
      await S.installPrompt.userChoice.catch(() => {});
      S.installPrompt = null;
      $('btnInstall').classList.add('hidden');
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
  }

  async function init() {
    initMap();
    bind();
    const saved = session.get('passenger');
    if (saved && saved.token && saved.user) {
      S.token = saved.token;
      applyUser(saved.user);
      enterApp();
      refreshMe();
    } else {
      showStage('stageAuth');
    }
  }
  init();
})();
