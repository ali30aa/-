'use strict';
/* وصلني — تطبيق السائق: اتصال بعد اعتماد المستندات، طلبات، ملاحة، أرباح حقيقية */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDateTime, fmtTime, icon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, driver: null, socket: null, map: null, online: false,
    loc: null, locAt: 0, locError: null, locTimer: null, watchId: null, lastEmit: 0, ride: null, offer: null, offerKind: 'ride',
    offerTimer: null, chatUnread: 0, markers: {}, smooth: {}, heading: null, earnings: null,
    order: null, orders: [], orderChatUnread: 0, chatCtx: 'ride',
    otpRequired: false, otpChannel: 'sms', followMe: true, speedKmh: 0, navHeading: null, headingAnchor: null, workTodayMs: 0, onlineSince: null, workTimer: null, radar: null, radarTimer: null,
    accuracyCircle: null, socketConnected: false, onlineIntent: false,
  };
  const STAGES = ['stageAuthD', 'stageHomeD', 'stageRideD', 'stageOrderD'];
  const voiceCall = T.createVoiceCall({ getSocket: () => S.socket, getToken: () => S.token });
  T.installBackGuard(() => {
    const on = document.querySelector('.stage.on');
    if (on && (on.id === 'stageRideD' || on.id === 'stageOrderD')) showStage('stageHomeD');
  });
  const offerRing = T.createAlertRingtone({
    onBlocked: () => { const n = $('offerAudioNote'); if (n) n.classList.remove('hidden'); },
  });
  /* بطاقة الرحلة/التوصيل عند السائق: مدمجة صغيرة، تُخفى بالسحب للأسفل
     حتى مقبض وشريط مصغّر فيه الراكب والأجرة وزر المرحلة، وتُظهَر
     بالسحب للأعلى أو ضغط المقبض، حتى تبقى الخريطة ظاهرة (v42) */
  const SHEET_PEEK_D = 76;
  let driverStage = '';
  const jobStageActive = () => driverStage === 'stageRideD' || driverStage === 'stageOrderD';
  /* v150: عنوان حقيقي أو تسمية واحدة مختصرة — لا «نقطة على الخريطة» مكررة */
  const placeLabel = (name, fallback) => {
    const n = String(name || '').trim();
    return (!n || n === 'نقطة على الخريطة') ? fallback : n;
  };
  const jobActive = () => Boolean((S.ride && ['accepted','arriving','arrived','in_progress'].includes(S.ride.status))
    || (S.order && T.ORDER_ACTIVE.includes(S.order.status)));
  function jobStatusText() {
    if (S.order && T.ORDER_ACTIVE.includes(S.order.status)) return 'طلب توصيل جارٍ';
    if (!S.ride) return 'متصل — بانتظار الطلبات';
    return { accepted:'قبلت الرحلة — توجه للراكب', arriving:'في الطريق إلى الراكب',
      arrived:'وصلت — بانتظار الراكب', in_progress:'الرحلة جارية' }[S.ride.status] || 'الرحلة جارية';
  }
  function sheetVisibleHeightD() {
    const sheet = $('sheetD');
    if (!sheet) return 0;
    if (jobStageActive() && sheet.classList.contains('sheet-collapsed')) return SHEET_PEEK_D;
    return Math.ceil(sheet.getBoundingClientRect().height);
  }
  function updateSheetHeight() {
    const sheet = $('sheetD');
    if (sheet) document.documentElement.style.setProperty('--sheet-h', sheetVisibleHeightD() + 'px');
  }
  function setSheetCollapsedD(collapsed) {
    const sheet = $('sheetD');
    if (!sheet) return;
    const on = Boolean(collapsed) && jobStageActive();
    sheet.classList.toggle('sheet-collapsed', on);
    sheet.style.transform = '';
    const handle = $('sheetDragHandleD');
    if (handle) handle.setAttribute('aria-expanded', on ? 'false' : 'true');
    const peek = $('sheetPeekD');
    if (peek) peek.setAttribute('aria-hidden', on ? 'false' : 'true');
    requestAnimationFrame(() => {
      updateSheetHeight();
      if (S.map) S.map.invalidateSize();
    });
  }
  function syncPeekD(name, sub, actionLabel) {
    $('sheetPeekNameD').textContent = name || '—';
    $('sheetPeekSubD').textContent = sub || '';
    $('btnPeekActionD').textContent = actionLabel || '—';
  }
  function initSheetDragD() {
    const sheet = $('sheetD');
    const handle = $('sheetDragHandleD');
    const peek = $('sheetPeekD');
    if (!sheet || !handle || handle.dataset.dragReady) return;
    handle.dataset.dragReady = '1';
    let drag = null;
    let suppressClick = false;
    const maxShift = () => Math.max(0, sheet.offsetHeight - SHEET_PEEK_D);
    const baseShift = () => (sheet.classList.contains('sheet-collapsed') ? maxShift() : 0);
    function onDown(ev) {
      if (!jobStageActive()) return;
      if (ev.target.closest && ev.target.closest('#btnPeekActionD')) return;
      drag = { id: ev.pointerId, startY: ev.clientY, base: baseShift(),
        lastY: ev.clientY, lastAt: performance.now(), velocity: 0, moved: false };
      sheet.classList.add('sheet-dragging');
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
      const shift = Math.min(maxShift(), Math.max(0, drag.base + dy));
      sheet.style.transform = `translateY(${shift}px)`;
      document.documentElement.style.setProperty('--sheet-h',
        Math.max(SHEET_PEEK_D, sheet.offsetHeight - shift) + 'px');
      if (ev.cancelable) ev.preventDefault();
    }
    function onUp(ev) {
      if (!drag || ev.pointerId !== drag.id) return;
      const dy = ev.clientY - drag.startY;
      const wasCollapsed = sheet.classList.contains('sheet-collapsed');
      sheet.classList.remove('sheet-dragging');
      sheet.style.transform = '';
      if (drag.moved) {
        suppressClick = true;
        if (dy > 48 || drag.velocity > 0.45) setSheetCollapsedD(true);
        else if (dy < -48 || drag.velocity < -0.45) setSheetCollapsedD(false);
        else setSheetCollapsedD(wasCollapsed);
      }
      drag = null;
    }
    [handle, peek].forEach((target) => {
      if (!target) return;
      target.addEventListener('pointerdown', onDown);
      target.addEventListener('pointermove', onMove, { passive: false });
      target.addEventListener('pointerup', onUp);
      target.addEventListener('pointercancel', onUp);
    });
    handle.addEventListener('click', () => {
      if (!jobStageActive()) return;
      if (suppressClick) { suppressClick = false; return; }
      setSheetCollapsedD(!sheet.classList.contains('sheet-collapsed'));
    });
    $('btnPeekActionD').addEventListener('click', () => {
      if (driverStage === 'stageRideD') $('btnRideAction').click();
      else if (driverStage === 'stageOrderD') $('btnOrderAction').click();
    });
  }
  function showStage(id) {
    const prevStage = driverStage;
    driverStage = id;
    document.body.dataset.driverStage = id;
    if (id !== prevStage) setSheetCollapsedD(false); // تبدأ البطاقة ظاهرة في كل مهمة
    STAGES.forEach((s) => $(s).classList.toggle('on', s === id));
    $('sheetD').classList.toggle('driver-home-sheet', id === 'stageHomeD');
    document.body.classList.toggle('driver-home-open', id === 'stageHomeD');
    /* v101: واجهة سائق المحافظات الأولى هي المبدأ/المقصد والسيارة،
       لا خريطة ولا إيقاف اتصال ولا بطاقات الواجهة العادية */
    document.body.classList.toggle('driver-intercity-primary',
      document.body.dataset.driverClass === 'intercity' && id === 'stageHomeD');
    window.dispatchEvent(new CustomEvent('wassalni:driver-stage', { detail: { stage: id } }));
    requestAnimationFrame(() => {
      updateSheetHeight();
      if (S.map) S.map.invalidateSize();
      syncRadar();
      if (typeof renderOnline === 'function' && S.driver) renderOnline();
    });
  }

  /* ---------- خريطة ومسار ملاحة ---------- */
  let mapRetryTried = false;
  function initMap() {
    /* v61: فشل الخريطة لا يوقف التطبيق أبداً — الواجهة تظهر وتُعاد المحاولة */
    try {
      S.map = T.initMap('mapD', [33.3152, 44.3661], 12);
    } catch (_) { S.map = null; }
    if (S.map) {
      S.map.on('dragstart', () => { if (jobActive()) setNavFollow(false); else S.followMe = false; });
      S.map.on('zoomstart', () => { /* التكبير اليدوي لا يلغي ظهور العلامة */ });
      return;
    }
    if (!mapRetryTried) {
      mapRetryTried = true;
      const js = document.createElement('script');
      js.src = '/vendor/leaflet.js';
      js.onload = () => { initMap(); if (S.map) { S.map.invalidateSize(); if (S.loc) centerOnMe(15, false); } };
      document.head.appendChild(js);
    }
  }
  /* تمركز يضع السائق في الجزء المرئي من الخريطة فوق اللوحة السفلية، لا خلفها */
  function centerOnMe(zoom = 15, animate = true) {
    if (!S.map || !S.loc || typeof L === 'undefined') return;
    updateSheetHeight();
    const targetZoom = Math.max(14, Math.min(16, zoom || S.map.getZoom() || 15));
    const sheetH = $('stageHomeD').classList.contains('on') ? $('sheetD').offsetHeight : 0;
    const topGuard = 86;
    const visibleBottom = Math.max(topGuard + 120, window.innerHeight - sheetH - 18);
    const desiredY = topGuard + (visibleBottom - topGuard) * 0.46;
    const offsetY = Math.max(0, window.innerHeight / 2 - desiredY);
    const point = S.map.project([S.loc.lat, S.loc.lng], targetZoom).add([0, offsetY]);
    const center = S.map.unproject(point, targetZoom);
    if (animate) S.map.flyTo(center, targetZoom, { duration: .75 });
    else S.map.setView(center, targetZoom, { animate: false });
  }
  function clearRadar() {
    if (S.radarTimer) { clearInterval(S.radarTimer); S.radarTimer = null; }
    if (S.radar && S.map) S.radar.forEach((layer) => S.map.removeLayer(layer));
    S.radar = null;
  }
  /* رادار هادئ حول موقع السائق الحقيقي عند الاتصال وانتظار الطلبات فقط */
  function syncRadar() {
    const waiting = S.online && S.socketConnected && S.loc && S.map
      && $('stageHomeD').classList.contains('on') && !S.ride && !S.order;
    if (!waiting || typeof L === 'undefined') { clearRadar(); return; }
    if (!S.radar) {
      S.radar = [0, 1].map(() => L.circle([S.loc.lat, S.loc.lng], {
        radius: 220, color: '#00a87e', weight: 1.5, opacity: .35,
        fillColor: '#00a87e', fillOpacity: .05, interactive: false,
      }).addTo(S.map));
      if (S.smooth.me) S.smooth.me.marker.bringToFront();
      if (!T.prefersReducedMotion()) {
        let phase = 0;
        S.radarTimer = setInterval(() => {
          if (!S.radar || !S.loc) return;
          phase = (phase + 0.018) % 1;
          S.radar.forEach((layer, i) => {
            const k = (phase + i * 0.5) % 1;
            layer.setLatLng([S.loc.lat, S.loc.lng]);
            layer.setRadius(150 + k * 520);
            layer.setStyle({ opacity: .38 * (1 - k), fillOpacity: .055 * (1 - k) });
          });
        }, 90);
      }
    } else {
      S.radar.forEach((layer) => layer.setLatLng([S.loc.lat, S.loc.lng]));
    }
  }
  function setAccuracyCircle(accuracy) {
    /* v150: لا دائرة نطاق/دقة ضخمة أثناء رحلة أو طلب نشط */
    if (jobActive()) {
      if (S.accuracyCircle && S.map) { S.map.removeLayer(S.accuracyCircle); S.accuracyCircle = null; }
      clearRadar(); return;
    }
    if (!S.map || !S.loc || typeof L === 'undefined' || !(accuracy > 0)) return;
    const radius = Math.min(60, Math.max(15, accuracy));
    if (!S.accuracyCircle) {
      S.accuracyCircle = L.circle([S.loc.lat, S.loc.lng], {
        radius, color: '#00795f', weight: 1, opacity: .28,
        fillColor: '#00a87e', fillOpacity: .08, interactive: false,
      }).addTo(S.map);
    } else {
      S.accuracyCircle.setLatLng([S.loc.lat, S.loc.lng]);
      S.accuracyCircle.setRadius(radius);
    }
    if (S.smooth.me) S.smooth.me.marker.bringToFront();
  }
  function setMarker(key, latlng, ic, label) {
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
  }
  function clearMarker(key) {
    if (S.markers[key]) { S.map.removeLayer(S.markers[key]); delete S.markers[key]; }
    if (S.smooth[key]) { S.smooth[key].remove(); delete S.smooth[key]; }
  }
  /* مركبتي على الخريطة: علامة نظيفة تتحرك بسلاسة مع GPS وسهمها يدور مع الاتجاه */
  function setMyVehicle(latlng, heading) {
    const cls = S.driver && T.driverClassOf ? T.driverClassOf(S.driver) : 'local';
    if (cls === 'intercity') { clearMarker('me'); return; } // محافظات: بلا خريطة ولا أيقونة مركبة
    const vt = T.classVehicleType ? T.classVehicleType(S.driver) : S.driver && S.driver.vehicleType;
    if (!S.smooth.me) {
      S.smooth.me = T.createSmoothMarker(S.map, latlng, T.vehicleMapIcon(true, vt),
        { heading: heading ?? undefined });
      S.smooth.me.vehicleType = vt;
    } else {
      if (S.smooth.me.vehicleType !== vt) {
        S.smooth.me.setIcon(T.vehicleMapIcon(true, vt));
        S.smooth.me.vehicleType = vt;
      }
      S.smooth.me.moveTo({ lat: latlng[0], lng: latlng[1] }, heading);
    }
    if (window.WassalniNavMap) window.WassalniNavMap.setVehicle(latlng, heading, vt);
  }
  let navSeq = 0;
  /* v147: مراحل مقصدين/مرجع — الهدف الحالي فقط خطاً ودبوساً وصوتاً */
  function rideStops(ride) {
    if (!ride) return [];
    const stops = [{ ...ride.to, label: ride.to2 ? 'المقصد الأول' : 'الوجهة', voice: 'المقصد', key: 'dropoff' }];
    if (ride.to2) stops.push({ ...ride.to2, label: 'المقصد الثاني', voice: 'المقصد الثاني', key: 'dropoff2' });
    if (ride.roundTrip) stops.push({ ...ride.from, label: 'مرجع لنقطة الانطلاق', voice: 'نقطة الانطلاق', key: 'pickup' });
    return stops;
  }
  function currentStop(ride) {
    const stops = rideStops(ride);
    return stops[Math.min(Number(ride && ride.stopStage) || 0, stops.length - 1)] || null;
  }
  function nextRideAction(ride) {
    if (!ride) return null;
    if (ride.status !== 'in_progress') return NEXT_ACTION[ride.status] || null;
    const stops = rideStops(ride);
    const stage = Number(ride.stopStage) || 0;
    if (stage < stops.length - 1) {
      return [stage === 0 ? 'at_first_stop' : 'at_second_stop',
        stage === 0 ? 'وصلت للمقصد الأول' : 'وصلت للمقصد الثاني'];
    }
    return ['completed', stops.length > 1 ? 'إنهاء الرحلة عند ' + stops[stops.length - 1].label : 'إنهاء الرحلة عند الوجهة'];
  }
  function navTarget() {
    if (S.order && T.ORDER_ACTIVE.includes(S.order.status)) {
      return ['picked_up', 'on_the_way', 'at_customer'].includes(S.order.status)
        ? { lat: S.order.deliveryLat, lng: S.order.deliveryLng, label: 'الزبون', kind: 'customer' }
        : { lat: S.order.sourceLat, lng: S.order.sourceLng, label: S.order.sourceName || 'المصدر', kind: 'source' };
    }
    if (S.ride) {
      if (S.ride.status === 'in_progress') { const t = currentStop(S.ride); return { ...t, label: t.label }; }
      return { ...S.ride.from, label: 'الراكب' };
    }
    return null;
  }
  async function drawNavRoute() {
    const target = navTarget();
    if (!target || typeof target.lat !== 'number' || !S.loc) return;
    const ride = S.ride; const order = S.order;
    const seq = ++navSeq;
    const r = await T.route(S.loc, target);
    if (seq !== navSeq) return;
    if (order && (!S.order || S.order.id !== order.id)) return;
    if (!order && ride && (!S.ride || S.ride.id !== ride.id)) return;
    if (S.markers.nav) S.map.removeLayer(S.markers.nav);
    if (S.markers.navCase) S.map.removeLayer(S.markers.navCase);
    S.markers.nav = T.gradientRouteLayer(r.coords, { estimated: r.estimated }).addTo(S.map);
    /* v155: نفس المسار الحقيقي والهدف الحالي على MapLibre */
    if (window.WassalniNavMap) {
      window.WassalniNavMap.setRoute(r.coords, r.estimated);
      const mlKind = order ? (target.kind === 'customer' ? 'to' : 'from')
        : ride.status === 'in_progress' ? (currentStop(ride).key === 'dropoff2' ? 'to2'
          : currentStop(ride).key === 'pickup' ? 'from' : 'to') : 'from';
      window.WassalniNavMap.setTarget(target, mlKind);
    }
    /* v150: دبوس الهدف الحالي ظاهر دائماً فوق الخط، والإطار يراعي
       الشريط العلوي والبطاقة السفلية فلا يختفي الدبوس خلفهما */
    const tKey = order ? (target.kind === 'customer' ? 'delivery' : 'source')
      : ride.status === 'in_progress' ? currentStop(ride).key : 'pickup';
    if (!S.markers[tKey]) {
      const ic = tKey === 'dropoff2' ? T.dest2Icon()
        : (tKey === 'pickup' || tKey === 'source') ? T.customerMapIcon() : T.destIcon();
      setMarker(tKey, [target.lat, target.lng], ic);
    } else S.markers[tKey].setLatLng([target.lat, target.lng]);
    if (S.markers[tKey].bringToFront) S.markers[tKey].bringToFront();
    clearRadar();
    /* v152 وضع ملاحة: لا fitBounds يعيد تأطير الخريطة كل تحديث؛
       الكاميرا تلحق السيارة مدوّرة باتجاه حركتها */
    if (S.followMe) navCamera(true);
    else {
      const bounds = L.latLngBounds([...r.coords, [S.loc.lat, S.loc.lng], [target.lat, target.lng]]);
      S.map.fitBounds(bounds, { animate: true, paddingTopLeft: [28, 118],
        paddingBottomRight: [28, sheetVisibleHeightD() + 28] });
    }
    /* v150: مصدر واحد للمسافة/الوقت هو مسار الطريق الحالي، بحد
       واقعي للسرعة فلا يظهر 2.7كم في دقيقة واحدة */
    const eta = Math.max(1, r.durationMin, Math.ceil(r.distanceKm / 45 * 60));
    if (order) {
      $('orderStageSubD').textContent = target.kind === 'customer'
        ? `إلى الزبون: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة`
        : `إلى ${target.label}: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة لاستلام الطلب`;
    } else if (ride) {
      $('rideStageSub').textContent = ride.status === 'in_progress'
        ? `إلى ${currentStop(ride).label}: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة`
        : ride.status === 'arrived'
          ? 'بانتظار الراكب عند نقطة الانطلاق'
          : `إلى الراكب: ${fmtKm(r.distanceKm)} • نحو ${fmtNum(eta)} دقيقة`;
    }
  }

  /* v145: إرشاد صوتي بمقاطع مضمّنة بصوت بنية الفصحى (العينة 6) — تكسي/تك تك/دلفري */
  const NV = window.WassalniNavVoice;
  let navGuide = null, navLegKey = '', navLegAdvance = 0, navFetchSeq = 0, navRetryAt = 0;
  function navSay(clips) {
    if (!NV) return;
    if (document.querySelector('.call-overlay:not(.hidden), .call-mini:not(.hidden)')) return; // لا يقطع المكالمة
    NV.speak(clips); // مقاطع مضمّنة بصوت العينة 6، بلا نطق جهاز
  }
  function navLegs() {
    if (S.order && T.ORDER_ACTIVE.includes(S.order.status)) {
      const src = { lat: S.order.sourceLat, lng: S.order.sourceLng, label: 'المتجر' };
      const cust = { lat: S.order.deliveryLat, lng: S.order.deliveryLng, label: 'الزبون' };
      return ['picked_up', 'on_the_way', 'at_customer'].includes(S.order.status) ? [cust] : [src]; // دلفري بلا مقصد ثانٍ
    }
    if (S.ride && S.ride.serviceType !== 'intercity') {
      if (S.ride.status !== 'in_progress') return [{ ...S.ride.from, label: 'الزبون' }];
      const t = currentStop(S.ride); // مرحلة واحدة فقط: لا إرشاد للثاني قبل تأكيد الأول
      return [{ ...t, label: t.voice }];
    }
    return [];
  }
  async function navStartLeg(opening) {
    const legs = navLegs();
    if (!NV || !legs.length || !S.loc) { if (navGuide) navGuide.stop(); navLegKey = ''; return; }
    const leg = legs[Math.min(navLegAdvance, legs.length - 1)];
    const jobId = (S.ride && S.ride.id) || (S.order && S.order.id) || '';
    const key = jobId + ':' + leg.label + ':' + leg.lat + ',' + leg.lng;
    if (key === navLegKey && navGuide && navGuide.leg) return;
    navLegKey = key;
    const seq = ++navFetchSeq;
    let steps = [], coords = [];
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${S.loc.lng},${S.loc.lat};${leg.lng},${leg.lat}?overview=full&geometries=geojson&steps=true`;
      const data = await (await fetch(url)).json();
      const r = data.routes && data.routes[0];
      if (r) {
        coords = r.geometry.coordinates.map(([lng, lat]) => [lat, lng]);
        steps = (r.legs || []).flatMap((l) => l.steps || []);
      }
    } catch (_) { /* بلا خطوات: إعلانات القرب والوصول فقط، بلا اختراع منعطفات */ }
    if (seq !== navFetchSeq) return;
    if (!navGuide) navGuide = NV.createGuide({ say: navSay });
    navGuide.startLeg(key, leg.label, steps, coords, leg, opening || null);
    if (!steps.length) navRetryAt = Date.now() + 20000; // OSRM تعثر: إعادة محاولة لا صمت دائم
    if (S.loc) navGuide.update(S.loc); // إعلان فوري إن كان منعطف قريباً عند بدء المرحلة
    fetchNavHazards(coords, seq);
  }
  /* مطبات حقيقية من OpenStreetMap على المسار فقط (traffic_calming) —
     لا اختراع أبداً: إن لم توجد بيانات أو تعذر المصدر فلا تنبيه */
  async function fetchNavHazards(coords, seq) {
    if (!coords || coords.length < 2 || !navGuide) return;
    const lats = coords.map((c) => c[0]), lngs = coords.map((c) => c[1]);
    const bbox = [Math.min(...lats), Math.min(...lngs), Math.max(...lats), Math.max(...lngs)];
    if (bbox[2] - bbox[0] > 0.35 || bbox[3] - bbox[1] > 0.35) return; // مسار طويل: لا إغراق للمصدر
    try {
      const q = `[out:json][timeout:12];node["traffic_calming"~"^(bump|hump|table|choker|chicane)$"](${bbox.join(',')});out body 200;`;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 14000) : null;
      let res = await fetch('https://maps.mail.ru/osm/tools/overpass/api/interpreter', {
        method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (!res.ok) res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST', body: 'data=' + encodeURIComponent(q),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        signal: ctrl ? ctrl.signal : undefined,
      });
      if (timer) clearTimeout(timer);
      if (!res.ok || seq !== navFetchSeq || !navGuide || !navGuide.leg) return;
      const data = await res.json();
      const hazards = (data.elements || []).map((e) => ({ id: e.id, lat: e.lat, lng: e.lon }));
      if (hazards.length) navGuide.setHazards(hazards);
    } catch (_) { /* بلا بيانات مطبات: صمت صادق */ }
  }
  function navOnLocation() {
    if (!NV || (!S.ride && !S.order)) return;
    if (!navGuide || !navGuide.leg) { navStartLeg(null); return; }
    if (!navGuide.leg.steps.length && Date.now() > navRetryAt) { navLegKey = ''; navStartLeg(null); return; }
    const ev = navGuide.update(S.loc);
    if (ev === 'reroute') { navLegKey = ''; navStartLeg(null); }
    /* الوصول GPS لا يقدّم المرحلة وحده: زر «وصلت للمقصد الأول» يؤكدها */
  }
  function navReset() { navLegKey = ''; navLegAdvance = 0; if (navGuide) navGuide.stop(); if (NV) NV.cancel(); setNavMode(false); }
  /* v152 وضع ملاحة داخل وصلني (طريقة علي 2): خريطة تلحق السيارة
     وتدور باتجاه حركتها heading-up، السيارة أسفل الوسط، تقريب حسب
     السرعة، وشريط منعطف قادم أعلى الشاشة. التدوير بغلاف خريطة
     مكبّر خاص بنا (إضافة leaflet-rotate رخصتها GPL فلا تُضمّن)،
     والدبابيس تبقى قائمة بتدوير معاكس. السحب يوقف التتبع وزر
     «تتبّعني» يعيده. */
  const NAV_ARROWS = { right: '➡', left: '⬅', 'sharp-right': '↪', 'sharp-left': '↩',
    'slight-right': '↗', 'slight-left': '↖', uturn: '↩', 'fork-right': '↗', 'fork-left': '↖',
    'end-right': '➡', 'end-left': '⬅', roundabout: '⟳', merge: '↗', straight: '⬆', arrived: '📍' };
  /* v155 MapLibre لشاشة الملاحة فقط: إن جهزت ظهرت فوق Leaflet
     بدوران وميلان أصليين، وإن تعذر WebGL/التحميل بقيت ملاحة
     Leaflet الحالية احتياطاً بلا شاشة فارغة. */
  let navMapFailed = false;
  /* v157: شريحة تشخيص صغيرة — النسخة والمحرك الفعلي وسبب الرجوع إن حدث */
  function renderNavDiag(st) {
    const el = $('navDiagD'); if (!el) return;
    if (!jobActive()) { el.classList.add('hidden'); return; }
    el.classList.remove('hidden');
    const s = st || (window.WassalniNavMap ? window.WassalniNavMap.status() : null);
    el.textContent = !s ? 'خريطة وصلني v158'
      : s.engine === 'maplibre' ? 'خريطة وصلني v158 • MapLibre'
      : s.engine === 'loading' ? 'خريطة وصلني v158 • جارٍ تجهيز MapLibre…'
      : s.engine === 'leaflet-fallback' ? 'خريطة وصلني v158 • احتياطية: ' + (s.lastError || 'غير معروف')
      : 'خريطة وصلني v158';
  }
  if (window.WassalniNavMap && window.WassalniNavMap.setStatusHandler) {
    window.WassalniNavMap.setStatusHandler(renderNavDiag);
  }
  if (window.WassalniNavMap && window.WassalniNavMap.preload) {
    setTimeout(() => window.WassalniNavMap.preload(), 1200);
  }
  function navMapWanted() {
    const cls = S.driver && T.driverClassOf ? T.driverClassOf(S.driver) : 'local';
    return Boolean(window.WassalniNavMap && !navMapFailed && cls !== 'intercity');
  }
  function setNavMode(on) {
    const mapEl = $('mapD'); const banner = $('navBannerD');
    if (!mapEl) return;
    if (banner) banner.classList.toggle('hidden', !on);
    renderNavDiag();
    if (!on) {
      if (window.WassalniNavMap) window.WassalniNavMap.hide();
      mapEl.classList.remove('nav-heading');
      document.body.classList.remove('nav-heading-up');
      mapEl.style.removeProperty('--nav-rot'); document.body.style.removeProperty('--nav-counter');
      if (S.map) setTimeout(() => S.map.invalidateSize(), 60);
      return;
    }
    if (navMapWanted()) {
      window.WassalniNavMap.setDragHandler(() => setNavFollow(false));
      window.WassalniNavMap.ensure(() => {
        if (!jobActive()) return;
        mapEl.classList.remove('nav-heading');
        document.body.classList.remove('nav-heading-up');
        window.WassalniNavMap.show();
        navCamera(true);
      }, (reason) => { console.warn('[wassalni] MapLibre fallback:', reason || 'unknown');
        navMapFailed = true; setNavMode(true);
        setTimeout(() => { navMapFailed = false; if (jobActive()) setNavMode(true); }, 20000); });
      if (window.WassalniNavMap.active()) return; // MapLibre ظاهرة: لا تدوير Leaflet تحتها
    }
    const was = mapEl.classList.contains('nav-heading');
    mapEl.classList.toggle('nav-heading', true);
    document.body.classList.toggle('nav-heading-up', true);
    if (!was && S.map) setTimeout(() => { S.map.invalidateSize(); navCamera(true); }, 60);
  }
  function setNavFollow(on) {
    S.followMe = Boolean(on);
    const b = $('btnNavFollowD'); if (b) b.classList.toggle('hidden', Boolean(on));
    if (on) { setNavMode(jobActive()); navCamera(true); }
    else if (jobActive()) { setNavMode(true); const b2 = $('btnNavFollowD'); if (b2) b2.classList.remove('hidden'); }
    else setNavMode(false);
  }
  function navZoomForSpeed() {
    const v = S.speedKmh || 0;
    return v < 15 ? 17 : v < 35 ? 16.5 : v < 60 ? 16 : v < 90 ? 15 : 14.5;
  }
  function navCamera(force) {
    if (!S.loc || !jobActive() || !S.followMe) return;
    if (window.WassalniNavMap && window.WassalniNavMap.active()) {
      const h = typeof S.heading === 'number' && Number.isFinite(S.heading) ? S.heading
        : (typeof S.navHeading === 'number' ? S.navHeading : 0);
      S.navHeading = NV && NV.continuousHeading
        ? NV.continuousHeading(S.navHeading, h, force ? 1 : 0.65) : h;
      window.WassalniNavMap.camera({ loc: S.loc, heading: S.navHeading,
        zoom: navZoomForSpeed(), speedKmh: S.speedKmh,
        sheetH: sheetVisibleHeightD(), force });
      updateNavBanner();
      return;
    }
    if (!S.map) return;
    setNavMode(true);
    const h = typeof S.heading === 'number' && Number.isFinite(S.heading) ? S.heading
      : (typeof S.navHeading === 'number' ? S.navHeading : 0);
    /* v153: زاوية مستمرة لا تُطبّع — 359←1 تصبح 359←361 فتدور
       الخريطة درجتين فقط. التطبيع القديم كان يلفّها 358 درجة عكساً. */
    S.navHeading = NV && NV.continuousHeading
      ? NV.continuousHeading(S.navHeading, h, force ? 1 : 0.65) : h;
    const mapEl = $('mapD');
    mapEl.style.setProperty('--nav-rot', (NV ? NV.mapRotationDeg(S.navHeading) : -S.navHeading) + 'deg');
    document.body.style.setProperty('--nav-counter', (NV ? NV.counterRotationDeg(S.navHeading) : S.navHeading) + 'deg');
    const zoom = navZoomForSpeed();
    if (!S.map.options.zoomSnap || S.map.options.zoomSnap > 0.25) S.map.options.zoomSnap = 0.25;
    /* السيارة أسفل الوسط: مركز الكاميرا أمامها باتجاه حركتها */
    const rad = S.navHeading * Math.PI / 180;
    const offsetPx = Math.round(window.innerHeight * 0.20);
    const pt = S.map.project([S.loc.lat, S.loc.lng], zoom)
      .add([Math.sin(rad) * offsetPx, -Math.cos(rad) * offsetPx]);
    const center = S.map.unproject(pt, zoom);
    /* بلا تحريك Leaflet مركّب فوق انتقال CSS — كان يخلق تأخراً واهتزازاً */
    S.map.setView(center, zoom, { animate: false });
    updateNavBanner();
  }
  function updateNavBanner() {
    const banner = $('navBannerD'); if (!banner || banner.classList.contains('hidden')) return;
    const next = navGuide && navGuide.nextManeuver ? navGuide.nextManeuver(S.loc) : null;
    if (!next) return;
    $('navBannerArrow').textContent = NAV_ARROWS[next.clip] || '⬆';
    $('navBannerDist').textContent = next.distanceM >= 1000
      ? (Math.round(next.distanceM / 100) / 10) + ' كم' : next.distanceM + ' م';
    $('navBannerPhrase').textContent = next.phrase;
  }
  function renderNavVoiceBtn() {
    const b = $('btnNavVoiceD'); if (!b || !NV) return;
    b.classList.toggle('is-off', !NV.enabled);
    b.setAttribute('aria-pressed', NV.enabled ? 'true' : 'false');
    b.title = NV.enabled ? 'صوت الإرشاد يعمل' : 'صوت الإرشاد صامت';
  }
  function clearNav() {
    ['nav', 'navCase', 'pickup', 'dropoff', 'dropoff2', 'source', 'delivery'].forEach(clearMarker);
    if (window.WassalniNavMap) window.WassalniNavMap.clear();
  }

  /* ---------- جلسة ومصادقة ---------- */
  function saveSession() { session.set('driver', { token: S.token, driver: S.driver, sessionExpiresAt: S.sessionExpiresAt, onlineIntent: S.onlineIntent }); }
  function docsOf() { return (S.driver && S.driver.documents) || {}; }
  function applyDriver(driver) {
    S.driver = driver;
    /* v153 نموذج 5 حرفياً: صورة واسم و«سائق • سيارة» حقيقية */
    $('driverGreeting').textContent = driver.name || 'أهلاً بك';
    const homeAvatar = $('driverHomeAvatar');
    if (homeAvatar) homeAvatar.outerHTML = T.driverAvatarHtml(driver)
      .replace('class="avatar', 'id="driverHomeAvatar" class="avatar driver-home-avatar');
    const homeCar = $('driverHomeCar');
    const dClassHome = T.driverClassOf ? T.driverClassOf(driver) : 'local';
    if (homeCar) homeCar.textContent = [(dClassHome === 'local' || dClassHome === 'intercity') ? 'سائق'
      : (T.driverClassLabel ? T.driverClassLabel(driver) : 'سائق'), driver.car].filter(Boolean).join(' • ') || 'سائق وصلني';
    if (typeof driver.workTodayMs === 'number') S.workTodayMs = driver.workTodayMs;
    if ('onlineSince' in driver) S.onlineSince = driver.onlineSince || null;
    renderWorkToday();
    $('ratingBadge').innerHTML = T.ratingText(driver.rating);
    $('dDrawerName').textContent = driver.name || 'سائق';
    $('dDrawerAvatar').outerHTML = T.driverAvatarHtml(driver).replace('class="avatar', 'id="dDrawerAvatar" class="avatar');
    $('dDrawerCar').innerHTML = `${esc([T.vehicleLabel(driver), driver.car, driver.color].filter(Boolean).join(' • '))} ${T.plateHtml(driver.plate, driver.vehicleType)}`;
    const bike = driver.vehicleType === 'motorbike';
    /* v98/v99/v103 واجهة السائق بصنفه وأدوات صنفه فقط، بلا عبارة نطاق */
    const dClass = T.driverClassOf ? T.driverClassOf(driver) : 'local';
    document.body.dataset.driverClass = dClass;
    document.body.classList.toggle('driver-intercity-primary',
      dClass === 'intercity' && driverStage === 'stageHomeD');
    window.dispatchEvent(new CustomEvent('wassalni:driver-account', { detail: { driverClass: dClass } }));
    $('jobsTodayLabel').textContent = dClass === 'delivery' ? 'طلبات' : 'رحلات';
    const brandSub = $('driverBrandSub');
    if (brandSub) brandSub.textContent = dClass === 'tuktuk' ? 'تك تك جاهز للعمل' : dClass === 'delivery' ? 'دلفري جاهز للعمل' : '';
    const vehicleArt = dClass === 'tuktuk' ? window.WASSALNI_TUKTUK_ART
      : dClass === 'delivery' ? window.WASSALNI_DELIVERY_ART : '';
    $('vehicleCard').innerHTML = `<div class="vehicle-strip">
      <span class="vc-ic">${vehicleArt ? `<img class="vehicle-art" src="${vehicleArt}" alt="">` : icon(bike ? 'bike' : 'car')}</span>
      <span class="vehicle-strip-main"><b>${esc([driver.car, driver.color].filter(Boolean).join(' • ') || 'مركبتك')}</b>
      <span>${T.plateHtml(driver.plate, driver.vehicleType)}</span></span>
      <span class="vehicle-badge">${esc(T.driverClassLabel ? T.driverClassLabel(driver) : '')}${dClass === 'intercity' ? ' • خط ثابت كراج ← كراج' : ''}</span>
    </div>`;
    renderDocsBanner();
    renderReadiness();
  }
  function renderDocsBanner() {
    const box = $('docsBanner');
    if (!S.driver) { box.innerHTML = ''; return; }
    const status = T.docStatus(S.driver);
    const docs = docsOf();
    const hasNumbers = Boolean(docs.licenseNumber || docs.registrationNumber);
    const warnings = (S.driver.documentWarnings || []).filter((w) => w.expired || w.daysLeft <= 7);
    if (warnings.length) {
      const expired = warnings.some((w) => w.expired);
      box.innerHTML = `<div class="banner ${expired ? 'banner-danger' : 'banner-warn'}">${icon('alert')}<div>
        <b>${expired ? 'انتهت مستنداتك وتوقف استلام الطلبات' : 'مستنداتك قاربت الانتهاء'}</b>
        ${warnings.map((w) => w.expired
          ? `انتهت ${esc(w.label)} بتاريخ ${esc(w.expiry)} — جدّدها وحدّث تاريخ الانتهاء لدى الإدارة لاستئناف استلام الطلبات.`
          : `${esc(w.label)} تنتهي بتاريخ ${esc(w.expiry)} (بعد ${w.daysLeft} ${w.daysLeft === 1 ? 'يوم' : 'أيام'}) — جدّدها قبل الانتهاء.`).join('<br>')}
        <br><button class="btn ${expired ? 'btn-danger' : 'btn-ghost'} btn-sm" type="button" data-docs-open>عرض مستنداتي</button></div></div>`;
      const wbtn = box.querySelector('[data-docs-open]');
      if (wbtn) wbtn.addEventListener('click', () => openPanel('مستنداتي', PANELS.documents));
      requestAnimationFrame(updateSheetHeight);
      return;
    }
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
    requestAnimationFrame(updateSheetHeight);
  }
  /* حالة الموقع الحقيقية عند السائق الآن: لا نعتمد على لقطة locationStale
     القديمة من الخادم وحدها؛ إن كان عندنا إصلاح حديث يصل للخادم فلا تحذير */
  function locationProblem() {
    if (!S.online) return null;
    if (S.locError === 1) return { title: 'إذن الموقع مرفوض', text: 'فعّل إذن الموقع لتطبيق وصلني من إعدادات الهاتف حتى تصلك الطلبات القريبة منك.' };
    const fixAge = S.locAt ? Date.now() - S.locAt : null;
    if (S.loc && fixAge !== null && fixAge < 10 * 60000 && !S.locError) return null;
    if (!S.loc) return { title: 'موقعك غير معروف بعد', text: 'اضغط زر الموقع على الخريطة واسمح بالإذن حتى تصلك الطلبات القريبة منك فعلاً.' };
    const mins = Math.max(1, Math.round((fixAge || 0) / 60000));
    return { title: 'آخر موقع وصلنا قبل ' + mins + ' دقيقة', text: 'افتح التطبيق واضغط زر الموقع على الخريطة حتى يتجدد موقعك وتصلك الطلبات القريبة.' };
  }
  /* لماذا قد لا تصلك الطلبات؟ سبب واضح بدل الصمت */
  function renderReadiness() {
    const box = $('readinessBanner');
    if (!box || !S.driver) return;
    const blockers = (S.driver.receiveBlockers || []).filter((b) => !b.startsWith('غير متصل'));
    const busy = blockers.some((b) => b.includes('مشغول'));
    const profile = blockers.filter((b) => b.includes('الصورة الشخصية') || b.includes('رقم اللوحة'));
    if (profile.length) {
      box.innerHTML = `<div class="banner banner-danger">${icon('alert')}<div>
        <b>أكمل صورتك ورقم لوحتك لاستلام الطلبات</b> ${esc(profile.join(' • '))}
        <br><button class="btn btn-danger btn-sm" type="button" data-profile-open>إضافة الصورة وتصحيح اللوحة</button></div></div>`;
      const pb = box.querySelector('[data-profile-open]');
      if (pb) pb.addEventListener('click', () => openPanel('مستنداتي', PANELS.documents));
    } else if ((T.driverClassOf ? T.driverClassOf(S.driver) : S.driver.driverClass) === 'intercity') {
      box.innerHTML = ''; // v101 خط ثابت: لا اتصال/موقع قريب في وجه سائق المحافظات
    } else if (S.online && blockers.length && !busy) {
      box.innerHTML = `<div class="banner banner-danger">${icon('alert')}<div>
        <b>لن تصلك طلبات الآن</b> ${esc(blockers.join(' • '))}</div></div>`;
    } else if (S.online && locationProblem()) {
      box.innerHTML = `<div class="banner banner-warn">${icon('alert')}<div>
        <b>${esc(locationProblem().title)}</b> ${esc(locationProblem().text)}</div></div>`;
    } else box.innerHTML = '';
    requestAnimationFrame(updateSheetHeight);
  }
  async function refreshMe() {
    try {
      const data = await T.verifyWithRetry('/api/me', S.token);
      if (data.token) S.token = data.token; // استُعيدت من الكوكي
      const driver = data.driver || data.user || data;
      if (data.sessionExpiresAt) S.sessionExpiresAt = data.sessionExpiresAt;
      if (driver && driver.id) {
        applyDriver({ ...S.driver, ...driver });
        if (driver.status === 'online' && !S.online) { S.online = true; S.onlineIntent = true; }
        saveSession(); renderOnline();
        if (S.online && S.socket && S.socket.connected) emitOnline();
      }
    } catch (e) { if (e.status === 401 || e.status === 403) logout(false); }
  }
  function enterApp() {
    if (S.onlineIntent || (S.driver && S.driver.status === 'online')) S.online = true;
    showStage('stageHomeD');
    $('statusPill').classList.remove('hidden');
    renderOnline();
    connectSocket();
    loadEarnings();
    loadDriverOrders(true);
    S.followMe = true;
    /* لا طلب إذن موقع عند كل فتح: إن كان ممنوحاً نتابع، وإلا يطلبه
       زر «ابدأ العمل» أو زر GPS مرة واحدة بوضوح */
    startLocHeartbeat();
    T.geolocationPermissionState().then((st) => {
      if (st === 'granted') { startWatch(); locateOnce(15); }
      else if (S.onlineIntent && st !== 'denied') {
        /* آيفون/PWA: حالة الإذن قد تكون prompt/unknown رغم سماح سابق،
           والسائق اختار «ابدأ العمل» أصلاً — نستأنف التتبع فيظهر طلب
           النظام مرة واحدة إن لزم بدل بقاء الموقع قديماً بصمت */
        startWatch();
      } else if (S.onlineIntent) { S.locError = 1; renderReadiness(); }
    });
  }
  /* تحقق OTP: يظهر فقط عندما يعلن الخادم إلزامه (مفعّل + مزود مضبوط) */
  function showFormError(id, msg) {
    const el = $(id);
    el.textContent = msg;
    el.classList.add('on');
  }
  const regOtp = T.createOtpController({
    role: 'driver', purpose: 'register',
    getPhone: () => $('dRegPhone').value.replace(/[\s-]/g, ''),
    box: $('dRegOtpBox'), codeInput: $('dRegOtpCode'), note: $('dRegOtpNote'),
    resendBtn: $('btnDRegOtpResend'),
    onError: (e) => showFormError('dRegError', e.message),
  });
  const resetOtp = T.createOtpController({
    role: 'driver', purpose: 'reset',
    getPhone: () => $('dResetPhone').value.replace(/[\s-]/g, ''),
    box: $('dResetOtpBox'), codeInput: $('dResetOtpCode'), note: $('dResetOtpNote'),
    resendBtn: $('btnDResetOtpResend'),
    onError: (e) => showFormError('dResetError', e.message),
  });
  function updateOtpUi() {
    $('btnForgotD').classList.toggle('hidden', !S.otpRequired);
    const hint = $('dRegOtpHint');
    hint.classList.toggle('hidden', !S.otpRequired);
    if (S.otpRequired) {
      hint.textContent = `لحماية حسابك سنرسل كود تحقق من ٦ أرقام عبر ${T.otpChannelLabel(S.otpChannel)} إلى رقم هاتفك قبل إنشاء الحساب.`;
    }
    const phone = $('dRegPhone').value.replace(/[\s-]/g, '');
    $('btnDRegister').textContent = !S.otpRequired ? 'إنشاء حساب السائق'
      : regOtp.hasCodeFor(phone) ? 'تأكيد الكود وإنشاء الحساب' : 'إرسال كود التحقق';
    const resetPhone = $('dResetPhone').value.replace(/[\s-]/g, '');
    $('btnDReset').textContent = resetOtp.hasCodeFor(resetPhone)
      ? 'تأكيد الكود وتغيير كلمة السر' : 'إرسال كود التحقق';
  }
  async function loadOtpConfig() {
    try {
      const data = await api('/api/config');
      const cfg = data.config || data;
      S.otpRequired = Boolean(cfg.otp && cfg.otp.required);
      S.otpChannel = (cfg.otp && cfg.otp.channel) || 'sms';
      updateOtpUi();
    } catch { /* عند فشل الإعدادات يبقى التسجيل الحالي، والخادم يفرض OTP إن فُعّل */ }
  }
  function selectedRegCarType() {
    const sel = $('dRegCarType');
    if (!sel) return '';
    return sel.value === 'أخرى' ? $('dRegCarTypeOther').value.trim() : sel.value;
  }
  function syncRegCarType() {
    const inter = $('dRegDriverClass').value === 'intercity';
    $('dRegCarTypeField').classList.toggle('hidden', !inter);
    $('dRegCarTypeOther').classList.toggle('hidden', !inter || $('dRegCarType').value !== 'أخرى');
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
      showFormError(errEl.id, 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً');
      return;
    }
    if (!isLogin && !$('dRegName').value.trim()) { showFormError('dRegError', 'أدخل اسمك'); return; }
    if (!isLogin && !$('dRegDriverClass').value) { showFormError('dRegError', 'اختر صنفك: تكسي داخلي، تكسي محافظات، تك تك، أو دلفري'); $('dRegDriverClass').focus(); return; }
    if (!isLogin && password.length < 6) { showFormError('dRegError', 'كلمة السر قصيرة، يجب أن تكون 6 أحرف على الأقل'); return; }
    const regPlate = !isLogin ? T.readPlateFields($('formRegisterD')) : null;
    const regPhoto = !isLogin ? T.readDriverPhoto($('formRegisterD')) : {};
    if (!isLogin && !regPhoto.photoDataUrl) { showFormError('dRegError', 'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو'); return; }
    if (!isLogin && !T.validPlateParts(regPlate)) { showFormError('dRegError', 'أدخل رقم لوحة عراقية صحيحاً: المحافظة ثم حرف لاتيني واحد ثم رقم من 1 إلى 5 أرقام، مثال: 11 A 12345'); return; }
    if (!isLogin && S.otpRequired && regOtp.hasCodeFor(phone)
      && !/^\d{6}$/.test(regOtp.payload().otpCode)) {
      showFormError('dRegError', 'أدخل كود التحقق من ٦ أرقام الذي وصلك');
      $('dRegOtpCode').focus(); return;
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
        ? { role: 'driver', phone, password }
        : {
          role: 'driver', name: $('dRegName').value.trim(), phone, password,
          driverClass: $('dRegDriverClass').value,
          vehicleType: ({ local: 'car', intercity: 'intercity-car', tuktuk: 'tuktuk', delivery: 'motorbike' })[$('dRegDriverClass').value] || 'car', // v144 الصنف المختار يحكم، لا نوع المركبة
          car: $('dRegCar').value.trim() || ($('dRegDriverClass').value === 'intercity' ? selectedRegCarType() : ''),
          carType: $('dRegDriverClass').value === 'intercity' ? selectedRegCarType() : '',
          color: $('dRegColor').value.trim(),
          city: $('dRegCity').value.trim(), ...regPlate, ...regPhoto,
          category: $('dRegVehicleType').value === 'motorbike' ? 'delivery' : $('dRegVehicleType').value === 'tuktuk' ? 'tuktuk' : $('dRegCategory').value,
          ...(regOtp.hasCodeFor(phone) ? regOtp.payload() : {}),
        };
      const data = await api(isLogin ? '/api/auth/login' : '/api/auth/register', { method: 'POST', body });
      S.token = data.token;
      S.sessionExpiresAt = data.sessionExpiresAt || null;
      regOtp.reset();
      applyDriver(data.driver || data.user || {});
      saveSession();
      toast(isLogin ? 'أهلاً بعودتك' : 'تم إنشاء حسابك — أكمل مستنداتك لتبدأ العمل');
      enterApp();
      if (!isLogin && T.docStatus(S.driver) !== 'approved') {
        setTimeout(() => openPanel('مستنداتي', PANELS.documents), 600);
      }
    } catch (e) {
      if (!isLogin && e.data && e.data.otpRequired && !regOtp.hasCodeFor(phone)) {
        S.otpRequired = true;
        try {
          await regOtp.send();
          showFormError('dRegError', 'أرسلنا كود تحقق إلى رقم هاتفك، أدخله ثم أكّد إنشاء الحساب');
        } catch (e2) { showFormError('dRegError', e2.message); }
      } else {
        showFormError(errEl.id, e.message);
      }
    } finally { btn.disabled = false; btn.innerHTML = old; updateOtpUi(); }
  }
  function openReset() {
    $('formLoginD').classList.add('hidden');
    $('formRegisterD').classList.add('hidden');
    $('formResetD').classList.remove('hidden');
    $('tabLoginD').classList.add('on');
    $('tabRegisterD').classList.remove('on');
    if (!$('dResetPhone').value) $('dResetPhone').value = $('dLoginPhone').value;
    updateOtpUi();
  }
  async function resetSubmit(ev) {
    ev.preventDefault();
    const errEl = $('dResetError');
    errEl.classList.remove('on');
    const phone = $('dResetPhone').value.replace(/[\s-]/g, '');
    const newPassword = $('dResetPassword').value;
    if (!/^07\d{9}$/.test(phone)) { showFormError('dResetError', 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً'); return; }
    if (newPassword.length < 6) { showFormError('dResetError', 'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل'); return; }
    if (resetOtp.hasCodeFor(phone) && !/^\d{6}$/.test(resetOtp.payload().otpCode)) {
      showFormError('dResetError', 'أدخل كود التحقق من ٦ أرقام الذي وصلك');
      $('dResetOtpCode').focus(); return;
    }
    const btn = $('btnDReset');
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
        body: { role: 'driver', phone, newPassword, code: resetOtp.payload().otpCode, verificationId: resetOtp.verificationId },
      });
      resetOtp.reset();
      $('dResetPassword').value = '';
      $('dLoginPhone').value = phone;
      $('dLoginPassword').value = '';
      switchTab(true);
      toast('غُيّرت كلمة السر بنجاح، سجّل الدخول بها الآن');
    } catch (e) {
      showFormError('dResetError', e.message);
    } finally { btn.disabled = false; btn.innerHTML = old; updateOtpUi(); }
  }
  async function logout(callServer = true) {
    if (S.online) setOnline(false);
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('driver');
    S.token = null; S.driver = null; S.ride = null; S.order = null; S.orders = [];
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    closeDrawer(); closePanel();
    stopWatch(); clearRadar(); navReset(); clearNav();
    $('statusPill').classList.add('hidden');
    showStage('stageAuthD');
  }

  /* ---------- الموقع والاتصال ---------- */
  async function locateOnce(zoom = 15) {
    const btn = $('btnGpsD');
    btn.classList.add('busy');
    try {
      const p = await T.geolocate();
      S.loc = { lat: p.lat, lng: p.lng }; S.locAt = Date.now(); S.locError = null;
      setMyVehicle([p.lat, p.lng], S.heading);
      setAccuracyCircle(p.accuracy);
      S.followMe = true;
      centerOnMe(zoom, true);
      syncRadar();
      emitLocation(true); // يصل للخادم فوراً لا يبقى محلياً فقط
      renderReadiness();
      return p;
    } catch (e) {
      if (e && /مرفوض/.test(e.message || '')) S.locError = 1;
      renderReadiness();
      return null;
    } finally { btn.classList.remove('busy'); }
  }
  function emitLocation(force = false) {
    if (!S.socket || !S.loc || (!S.online && !S.ride && !S.order)) return;
    const now = Date.now();
    if (!force && now - S.lastEmit < 4000) return;
    S.lastEmit = now;
    const payload = { lat: S.loc.lat, lng: S.loc.lng, heading: S.heading };
    if (S.ride) payload.rideId = S.ride.id;
    if (S.order) payload.orderId = S.order.id;
    S.socket.emit('driver:location', payload, (ack) => {
      if (ack && ack.ok && S.driver) {
        S.driver.locationStale = false;
        if (ack.locationAt) S.driver.locationAt = ack.locationAt;
        renderReadiness();
      }
    });
  }
  function startWatch() {
    if (!navigator.geolocation || S.watchId !== null) return;
    S.watchId = navigator.geolocation.watchPosition((p) => {
      const firstFix = !S.loc;
      const prevLoc = S.loc; const prevAt = S.locAt;
      S.loc = { lat: p.coords.latitude, lng: p.coords.longitude }; S.locAt = Date.now(); S.locError = null;
      if (typeof p.coords.speed === 'number' && Number.isFinite(p.coords.speed) && p.coords.speed >= 0) {
        S.speedKmh = p.coords.speed * 3.6;
      } else if (prevLoc && prevAt && NV) {
        const dt = (S.locAt - prevAt) / 1000;
        if (dt > 0) S.speedKmh = NV.distM(prevLoc, S.loc) / dt * 3.6;
      }
      /* v153: heading GPS قد يكون فارغاً/قديماً خصوصاً بسرعة منخفضة،
         فكانت الخريطة تثبت أو تدور عكس الحركة. الاتجاه الحقيقي
         يُحسب أيضاً من إزاحة ≥10م، ويُفضّل عند غياب/تناقض GPS. */
      if (!S.headingAnchor) S.headingAnchor = S.loc;
      const moveHeading = NV && NV.headingFromMovement
        ? NV.headingFromMovement(S.headingAnchor, S.loc, 10) : null;
      if (moveHeading !== null) S.headingAnchor = S.loc;
      const gpsHeading = (typeof p.coords.heading === 'number' && Number.isFinite(p.coords.heading)
        && p.coords.heading >= 0) ? p.coords.heading : null;
      if (moveHeading !== null && (gpsHeading === null || S.speedKmh <= 12
        || Math.abs(NV.shortestAngleDelta(gpsHeading, moveHeading)) > 60)) {
        S.heading = moveHeading;
      } else if (gpsHeading !== null && (S.speedKmh > 3 || S.heading == null)) {
        S.heading = gpsHeading;
      }
      setMyVehicle([S.loc.lat, S.loc.lng], S.heading);
      setAccuracyCircle(p.coords.accuracy);
      syncRadar();
      if (firstFix && $('stageHomeD').classList.contains('on')) centerOnMe(15, true);
      else if (S.followMe && $('stageHomeD').classList.contains('on') && S.map) {
        const pt = S.map.latLngToContainerPoint([S.loc.lat, S.loc.lng]);
        const sheetTop = window.innerHeight - $('sheetD').offsetHeight;
        if (pt.y < 96 || pt.y > sheetTop - 70 || pt.x < 54 || pt.x > window.innerWidth - 54) {
          centerOnMe(S.map.getZoom(), true);
        }
      }
      emitLocation();
      if (S.ride || S.order) { drawNavRouteThrottled(); navOnLocation(); navCamera(false); updateNavBanner(); }
    }, (e) => { S.locError = (e && e.code) || 2; renderReadiness(); }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 });
  }
  function stopWatch() {
    if (S.watchId !== null) { navigator.geolocation.clearWatch(S.watchId); S.watchId = null; }
  }
  /* نبضة موقع: آيفون لا ينادي watchPosition والسائق واقف، فكان موقع
     الخادم يشيخ بعد 10 دقائق وتظهر «موقعك قديم» رغم الإذن والاتصال.
     كل 30 ثانية نعيد إرسال آخر إصلاح ما دام التتبع حياً بلا خطأ،
     وإن غاب الإصلاح نطلب واحداً جديداً (إلا إن رُفض الإذن). */
  function startLocHeartbeat() {
    if (S.locTimer) return;
    S.locTimer = setInterval(() => {
      if (!S.online && !S.ride && !S.order) return;
      if (document.hidden) return;
      if (S.loc && S.watchId !== null && !S.locError) emitLocation(true);
      else if (!S.loc && S.locError !== 1) locateOnce(15);
      renderReadiness();
    }, 30000);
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
    const bike = S.driver && S.driver.vehicleType === 'motorbike';
    const approved = T.docStatus(S.driver || {}) === 'approved';
    sw.classList.toggle('on', S.online);
    sw.setAttribute('aria-checked', S.online ? 'true' : 'false');
    /* v151 نموذج 5: بطاقة حالة بمفتاح — متصل الآن/غير متصل */
    $('onlineStateText').textContent = S.online ? 'متصل الآن' : 'غير متصل';
    sw.setAttribute('aria-label', S.online ? 'إيقاف الاتصال' : 'ابدأ العمل');
    $('onlineStateSub').textContent = jobActive() ? jobStatusText()
      : S.online
      ? (S.socketConnected ? 'يستقبل الطلبات القريبة' : 'جارٍ إعادة الاتصال…')
      : (!approved ? 'الاتصال يفتح بعد اعتماد الإدارة لمستنداتك'
        : bike ? 'اضغط للاتصال واستقبال طلبات التوصيل' : 'اضغط للاتصال واستقبال الطلبات القريبة');
    const pill = $('statusPill');
    pill.classList.toggle('is-online', S.online && S.socketConnected);
    pill.classList.toggle('is-connecting', S.online && !S.socketConnected);
    pill.classList.toggle('is-offline', !S.online);
    /* v150: أثناء رحلة/طلب نشط الحالة هي الرحلة لا انتظار الطلبات */
    $('statusPillText').textContent = jobActive() ? jobStatusText()
      : !S.online ? 'غير متصل'
      : S.socketConnected ? 'متصل — بانتظار الطلبات' : 'جارٍ إعادة الاتصال…';
    $('driverSub').textContent = jobActive() ? jobStatusText()
      : S.online
      ? (S.socketConnected ? 'بانتظار طلب قريب منك' : 'انقطع الاتصال مؤقتاً — جارٍ إعادة المحاولة')
      : approved ? 'جاهز للعمل' : 'الاتصال يفتح بعد اعتماد الإدارة لمستنداتك';
    renderWorkToday();
    requestAnimationFrame(updateSheetHeight);
    syncRadar();
    renderReadiness();
  }
  async function setOnline(on) {
    if (!on) {
      if (S.socket && S.socket.connected) S.socket.emit('driver:offline', {}, (ack) => {
        if (ack && ack.driver) applyDriver({ ...S.driver, ...ack.driver });
        loadEarnings();
      });
      S.online = false; S.onlineIntent = false; S.onlineSince = null; saveSession(); renderOnline();
      toast('أصبحت غير متصل');
      return;
    }
    if (!S.socket || !S.socket.connected) { toast('الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً'); return; }
    if (!S.loc) {
      const p = await locateOnce(15);
      if (!p) { toast('نحتاج إذن الموقع مرة واحدة حتى يراك الركاب القريبون — اسمح به من نافذة النظام أو إعدادات الهاتف', 6000); return; }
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
        S.online = false; S.onlineIntent = false; saveSession();
        toast(ack.error || 'تعذّر الاتصال الآن', 5200);
        refreshMe();
        if (T.docStatus(S.driver || {}) !== 'approved') {
          setTimeout(() => openPanel('مستنداتي', PANELS.documents), 700);
        }
        renderOnline();
        return;
      }
      S.online = true; S.onlineIntent = true; saveSession();
      if (ack.driver) applyDriver({ ...S.driver, ...ack.driver });
      S.followMe = true;
      startWatch();
      centerOnMe(15, true);
      emitLocation(true);
      renderOnline();
      toast('أنت متصل الآن — بانتظار أول طلب');
    });
  }

  /* إعادة إعلان الاتصال بعد كل اتصال سوكيت/إعادة فتح، إن كان السائق قد ضغط «ابدأ العمل» */
  function emitOnline() {
    if (!S.socket || !S.socket.connected || !S.online) return;
    S.socket.emit('driver:online', S.loc || {}, (ack) => {
      if (ack && ack.ok === false) {
        S.online = false; S.onlineIntent = false; saveSession(); renderOnline();
        toast(ack.error || 'تعذّر الاتصال الآن', 5200);
      } else if (ack && ack.driver) {
        applyDriver({ ...S.driver, ...ack.driver }); saveSession(); renderOnline();
      }
    });
  }
  /* ---------- سوكيت وطلبات ---------- */
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socketConnected = true;
      S.socket.emit('register', { token: S.token, ...(S.loc || {}) }, (ack) => {
        if (ack && ack.ok && S.online) emitOnline();
      });
      renderOnline();
    });
    S.socket.on('disconnect', () => { S.socketConnected = false; renderOnline(); });
    T.onBanned(S.socket, logout);
    S.socket.on('call:signal', (p) => voiceCall.handleSignal(p));
    S.socket.on('notification:new', () => window.dispatchEvent(new Event('wassalni:notification')));
    S.socket.on('driver:doc-alert', (p) => {
      if (p && p.driver) applyDriver({ ...S.driver, ...p.driver });
      if (p && p.message) toast(p.message, 8000);
      renderDocsBanner(); renderReadiness();
    });
    S.socket.on('account:fraud-warning', (p) => { if (p && p.message) toast(p.message, 8000); });
    S.socket.on('account:fraud-suspended', (p) => {
      S.online = false; S.onlineIntent = false;
      if (p && p.error) toast(p.error, 9000);
      renderOnline(); refreshMe();
    });
    S.socket.on('driver:account', (p) => {
      if (p && p.driver) { applyDriver({ ...S.driver, ...p.driver }); renderDocsBanner(); renderReadiness(); }
    });
    S.socket.on('ride:offer', ({ ride }) => { if (ride) { showOffer(ride); window.dispatchEvent(new CustomEvent('wassalni:driver-ride-offer', { detail: { ride } })); } });
    S.socket.on('ride:update', ({ ride }) => { if (ride) onRideUpdate(ride); });
    S.socket.on('intercity:trip', () => window.dispatchEvent(new Event('wassalni:intercity-trip')));
    S.socket.on('order:offer', (payload) => {
      const order = payload && (payload.order || payload);
      if (order && order.id) showOrderOffer(order);
    });
    S.socket.on('order:update', (payload) => {
      const order = payload && (payload.order || payload);
      if (order && order.id) onOrderUpdate(order);
    });
    S.socket.on('order:message', (payload) => {
      const m = payload && (payload.message || payload);
      if (!m || !m.text || !S.order) return;
      const orderId = payload.orderId || m.orderId;
      if (orderId !== S.order.id) return;
      const msg = {
        text: m.text,
        fromRole: m.fromRole || m.senderRole || (m.from === 'driver' ? 'driver' : 'passenger'),
        at: m.at || m.createdAt || Date.now(),
      };
      S.order.messages = Array.isArray(S.order.messages) ? S.order.messages : [];
      if (!S.order.messages.some((x) => x.at === msg.at && x.text === msg.text)) S.order.messages.push(msg);
      if (S.chatCtx === 'order' && $('chatPanelD').classList.contains('on')) appendChat(msg);
      else if (msg.fromRole !== 'driver') {
        S.orderChatUnread += 1; renderOrderChatBadgeD(); T.beep(1);
      }
    });
    S.socket.on('chat', (msg) => {
      if (!S.ride || msg.rideId !== S.ride.id) return;
      if (S.chatCtx === 'ride') appendChat(msg);
      if (!$('chatPanelD').classList.contains('on') && msg.fromRole !== 'driver') {
        S.chatUnread += 1; renderChatBadge();
        T.beep(1);
      }
    });
  }
  function busyNow() {
    const intercitySeat = S.ride && S.ride.serviceType === 'intercity'
      && S.ride.serviceDetails && S.ride.serviceDetails.intercityTripId
      && S.ride.status === 'accepted';
    return (!intercitySeat && S.ride && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(S.ride.status))
      || (S.order && T.ORDER_ACTIVE.includes(S.order.status));
  }
  function startOfferCountdown(offer) {
    $('offerModal').classList.add('on');
    const muteBtn = $('btnRingMute');
    if (muteBtn) muteBtn.querySelector('span:last-child').textContent = 'كتم النغمة مؤقتاً';
    const note = $('offerAudioNote');
    if (note) note.classList.toggle('hidden', !offerRing.blocked);
    offerRing.start();
    // المهلة من الخادم: 20 ثانية والتطبيق مفتوح، و45 إن وصل العرض
    // بإشعار والتطبيق مغلق — والعد من وقت انتهاء العرض الحقيقي حتى
    // يرى السائق الوقت المتبقي الصحيح عند فتحه من الإشعار.
    const totalMs = (offer && offer.offerTimeoutMs) || 20000;
    const expiresAt = (offer && offer.offerExpiresAt) || (Date.now() + totalMs);
    const ring = $('offerRing'); const fg = $('offerRingFg');
    const CIRC = 150.8;
    const tick = () => {
      const remainMs = expiresAt - Date.now();
      const left = Math.max(0, Math.ceil(remainMs / 1000));
      $('offerSeconds').textContent = fmtNum(left);
      fg.style.strokeDashoffset = String(CIRC * (1 - Math.max(0, Math.min(1, remainMs / totalMs))));
      ring.classList.toggle('urgent', left <= 5);
      if (remainMs <= 0) { hideOffer(); toast('انتهت مهلة قبول الطلب'); return; }
      S.offerTimer = setTimeout(tick, 250);
    };
    clearTimeout(S.offerTimer);
    tick();
  }
  function orderItemsHtml(order) {
    const items = order.items || [];
    if (!items.length) return '';
    return items.map((i) => `<div class="oi"><span>${fmtNum(i.qty || 1)} × ${esc(i.name)}
      ${i.note ? `<span class="note">${esc(i.note)}</span>` : ''}</span>
      <b>${fmt((i.price || 0) * (i.qty || 1))}</b></div>`).join('');
  }
  function showOffer(ride) {
    if (busyNow()) return;
    S.offer = ride;
    S.offerKind = 'ride';
    document.querySelector('.offer-card').classList.remove('order-offer');
    $('offerKind').classList.add('hidden');
    $('offerItems').classList.add('hidden');
    $('offerTitle').textContent = ride.serviceType === 'intercity'
      ? 'حجز كرسي بين المحافظات — كرسي ' + ((ride.serviceDetails && ride.serviceDetails.seats) || []).join('، ')
      : 'طلب مشوار تكسي جديد';
    $('offerFromLabel').textContent = 'نقطة انطلاق الراكب';
    $('offerToLabel').textContent = 'الوجهة';
    $('btnAcceptOffer').textContent = ride.serviceType === 'intercity' ? 'اقبل الرحلة' : 'قبول الرحلة';
    $('btnRejectOffer').textContent = 'رفض';
    $('offerFrom').textContent = ride.from.name;
    $('offerTo').textContent = ride.to.name
      + (ride.to2 ? ' ← مقصد ثانٍ: ' + ride.to2.name : '')
      + (ride.roundTrip ? ' ← مرجع لنقطة الانطلاق' : '');
    $('offerFare').textContent = fmt(ride.total);
    $('offerPayment').textContent = ride.payment === 'wallet'
      ? 'الأجرة الثابتة — تُخصم من محفظة الراكب'
      : 'الأجرة الثابتة — نقداً من الراكب';
    const bits = [
      T.CATEGORIES[ride.category]?.name,
      ride.pickupDistanceKm != null ? `الراكب يبعد ${fmtKm(ride.pickupDistanceKm)}` : null,
      typeof ride.etaMin === 'number' ? `الوصول إليه نحو ${fmtNum(Math.max(1, Math.round(ride.etaMin)))} دقيقة` : null,
      `المشوار ${fmtKm(ride.distanceKm)} • ${fmtNum(ride.durationMin)} دقيقة`,
      ride.roundTrip ? 'مرجع (روحه ورجعه)' : null,
      ride.to2 ? 'مقصدان' : null,
      ride.airport ? 'رحلة مطار' : ride.intercity ? 'بين المحافظات' : null,
      ride.serviceType === 'intercity' && ride.serviceDetails && ride.serviceDetails.contactName
        ? 'الحجز باسم ' + ride.serviceDetails.contactName
          + (ride.serviceDetails.contactPhone ? ' • ' + ride.serviceDetails.contactPhone : '')
        : null,
    ].filter(Boolean);
    $('offerMeta').textContent = bits.join(' • ');
    $('offerTopSub').textContent = ride.serviceType === 'intercity' ? 'طلب حجز كرسي بين المحافظات' : 'طلب مشوار جديد قريب منك';
    $('offerDist').textContent = fmtKm(ride.distanceKm);
    $('offerDur').textContent = fmtNum(ride.durationMin) + ' دقيقة';
    setMarker('pickup', [ride.from.lat, ride.from.lng], T.customerMapIcon());
    setMarker('dropoff', [ride.to.lat, ride.to.lng], T.destIcon());
    clearMarker('dropoff2'); // v147: دبوس الثاني يظهر بعد تأكيد الأول فقط
    startOfferCountdown(ride);
  }
  function showOrderOffer(order) {
    if (busyNow()) return;
    S.offer = order;
    S.offerKind = 'order';
    document.querySelector('.offer-card').classList.add('order-offer');
    const kind = $('offerKind');
    kind.classList.remove('hidden');
    kind.innerHTML = `${icon(order.type === 'market' ? 'store' : 'food')} طلب توصيل ${T.orderTypeLabel(order.type)}`;
    $('offerTitle').textContent = 'طلب توصيل جديد';
    $('offerFromLabel').textContent = 'الاستلام من';
    $('offerToLabel').textContent = 'التسليم إلى الزبون';
    $('btnAcceptOffer').textContent = 'قبول التوصيل';
    $('btnRejectOffer').textContent = 'رفض';
    $('offerFrom').textContent = [order.sourceName, order.sourceAddress].filter(Boolean).join(' — ');
    $('offerTo').textContent = 'عنوان الزبون الدقيق يظهر بعد قبولك الطلب';
    const earning = order.driverEarning != null ? order.driverEarning : order.deliveryFee;
    $('offerFare').textContent = fmt(earning);
    $('offerPayment').textContent = `ربحك من التوصيل • رسم التوصيل ${fmt(order.deliveryFeeBase != null ? order.deliveryFeeBase : order.deliveryFee)}${order.priceIncludesDelivery ? ' (مشمول في سعر التاجر)' : ''}`
      + (order.payment === 'wallet' ? ' • مدفوع من محفظة الزبون' : ` • تستلم نقداً ${fmt(order.total)} من الزبون`);
    const distBits = [];
    const pickupKm = typeof order.pickupDistanceKm === 'number' ? order.pickupDistanceKm
      : (S.loc && typeof order.sourceLat === 'number'
        ? T.haversineKm(S.loc, { lat: order.sourceLat, lng: order.sourceLng }) : null);
    if (pickupKm != null) distBits.push(`المصدر يبعد عنك ${fmtKm(pickupKm)}`);
    if (typeof order.deliveryDistanceKm === 'number') {
      distBits.push(`مسافة التوصيل نحو ${fmtKm(order.deliveryDistanceKm)}`);
    }
    if (typeof order.etaMin === 'number') distBits.push(`زمن الطريق نحو ${fmtNum(order.etaMin)} دقيقة`);
    distBits.push(`${fmtNum((order.items || []).reduce((sum, i) => sum + (i.qty || 1), 0))} أصناف`);
    $('offerMeta').textContent = distBits.join(' • ');
    $('offerTopSub').textContent = 'طلب توصيل جديد قريب منك';
    $('offerDist').textContent = typeof order.deliveryDistanceKm === 'number' ? fmtKm(order.deliveryDistanceKm) : '—';
    $('offerDur').textContent = typeof order.etaMin === 'number' ? fmtNum(order.etaMin) + ' دقيقة' : '—';
    const box = $('offerItems');
    box.innerHTML = orderItemsHtml(order);
    box.classList.toggle('hidden', !box.innerHTML);
    if (typeof order.sourceLat === 'number') {
      setMarker('source', [order.sourceLat, order.sourceLng], T.originIcon(), order.sourceName || 'المصدر'); clearMarker('dropoff2'); // دلفري بلا مقصد ثانٍ
    }
    clearMarker('delivery'); // موقع الزبون لا يظهر قبل القبول
    startOfferCountdown(order);
  }
  function hideOffer() {
    offerRing.stop();
    clearTimeout(S.offerTimer);
    $('offerModal').classList.remove('on');
    S.offer = null;
    if (!S.ride) { clearMarker('pickup'); clearMarker('dropoff'); clearMarker('dropoff2'); }
    if (!S.order) { clearMarker('source'); clearMarker('delivery'); }
  }
  function acceptOffer() {
    if (!S.offer) return;
    /* v146: فتح قفل صوت iOS داخل ضغطة القبول نفسها حتى تُسمع
       مقاطع الإرشاد التي تأتي بعد رد الخادم */
    if (NV && NV.unlock) NV.unlock();
    const id = S.offer.id;
    const kind = S.offerKind;
    const offerSnapshot = S.offer;
    $('btnAcceptOffer').disabled = true;
    if (kind === 'order') {
      S.socket.emit('order:accept', { orderId: id }, (ack) => {
        $('btnAcceptOffer').disabled = false;
        if (!ack || ack.ok === false) { toast((ack && ack.error) || 'طلب التوصيل لم يعد متاحاً'); return; }
        hideOffer();
        onOrderUpdate(ack.order || { ...offerSnapshot, status: 'assigned' });
      });
      return;
    }
    S.socket.emit('ride:accept', { rideId: id }, (ack) => {
      $('btnAcceptOffer').disabled = false;
      if (!ack || ack.ok === false) { toast((ack && ack.error) || 'الرحلة لم تعد متاحة'); return; }
      hideOffer();
      onRideUpdate(ack.ride);
    });
  }
  function rejectOffer() {
    if (!S.offer) { hideOffer(); return; }
    const id = S.offer.id; const kind = S.offerKind;
    $('btnRejectOffer').disabled = true;
    const done = (ack) => {
      $('btnRejectOffer').disabled = false;
      if (ack && ack.ok === false) { toast(ack.error || 'تعذّر رفض الطلب'); return; }
      hideOffer();
      if (ack && ack.ride) onRideUpdate(ack.ride);
    };
    if (kind === 'order') S.socket.emit('order:reject', { orderId: id }, done);
    else S.socket.emit('ride:reject', { rideId: id }, done);
  }

  const NEXT_ACTION = {
    accepted: ['arriving', 'أنا في الطريق إلى الراكب'],
    arriving: ['arrived', 'وصلت إلى نقطة الانطلاق'],
    arrived: ['in_progress', 'ركب الراكب — بدء الرحلة'],
    in_progress: ['completed', 'إنهاء الرحلة عند الوجهة'],
  };
  function onRideUpdate(ride) {
    window.dispatchEvent(new CustomEvent('wassalni:driver-ride-update', { detail: { ride } }));
    /* v101: قبول حجز كرسي محافظات يؤكّد الحجز ويبقى السائق على شاشة
       المبدأ/المقصد ليقبل بقية الكراسي، لا ينقله لخريطة رحلة عادية */
    if (ride.serviceType === 'intercity' && ride.serviceDetails
      && ride.serviceDetails.intercityTripId
      && ['searching', 'accepted', 'cancelled', 'no_driver'].includes(ride.status)) {
      if (ride.status === 'accepted') toast('تم قبول الحجز — الكرسي مؤكد وأحمر عند الزبون');
      if (S.ride && S.ride.id === ride.id && ride.status !== 'accepted') S.ride = null;
      if (driverStage !== 'stageHomeD' && !S.order) showStage('stageHomeD');
      return;
    }
    const prev = S.ride && S.ride.id === ride.id ? S.ride.status : null;
    const prevStop = S.ride && S.ride.id === ride.id ? (Number(S.ride.stopStage) || 0) : 0;
    S.ride = ride;
    if (['accepted', 'arriving', 'arrived', 'in_progress'].includes(ride.status)) {
      hideOffer();
      $('rideStageTitle').textContent = {
        accepted: 'قبلت الرحلة', arriving: 'في الطريق إلى الراكب',
        arrived: 'وصلت — بانتظار الراكب',
        in_progress: rideStops(ride).length > 1 ? 'الرحلة جارية — إلى ' + currentStop(ride).label : 'الرحلة جارية',
      }[ride.status];
      $('ridePassenger').textContent = ride.passengerName || 'الراكب';
      $('ridePassengerAvatar').textContent = (ride.passengerName || 'ر').trim().charAt(0);
      $('rideFareD').textContent = fmt(ride.total);
      /* v150: المسافة/الوقت مرة واحدة بسطر المسار من drawNavRoute */
      $('rideMetaD').textContent = [
        T.CATEGORIES[ride.category]?.name,
        ride.payment === 'wallet' ? 'الدفع: محفظة' : 'الدفع: نقداً',
      ].filter(Boolean).join(' • ');
      $('rideFrom').textContent = placeLabel(ride.from.name, 'نقطة الانطلاق');
      $('rideTo').textContent = ride.status === 'in_progress'
        ? placeLabel(currentStop(ride).name, currentStop(ride).label)
        : placeLabel(ride.to.name, 'الوجهة')
          + (ride.to2 ? ' ← ' + placeLabel(ride.to2.name, 'المقصد الثاني') : '')
          + (ride.roundTrip ? ' ← مرجع' : '');
      const target = ride.status === 'in_progress' ? currentStop(ride) : ride.from;
      $('btnNav').href = `https://www.google.com/maps/dir/?api=1&destination=${target.lat},${target.lng}&travelmode=driving`;
      const call = $('btnCallPassenger');
      if (ride.phone) { call.href = 'tel:' + ride.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
      else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
      const next = nextRideAction(ride);
      $('btnRideAction').textContent = next ? next[1] : '—';
      syncPeekD(ride.passengerName || 'الراكب', `الأجرة ${fmt(ride.total)}`, next ? next[1] : '—');
      $('btnCancelRideD').classList.toggle('hidden', ride.status === 'in_progress');
      if (ride.status === 'in_progress') {
        /* v147: دبوس المرحلة الحالية فقط — الثاني بعد تأكيد الأول */
        const cur = currentStop(ride);
        clearMarker('pickup'); clearMarker('dropoff'); clearMarker('dropoff2');
        setMarker(cur.key, [cur.lat, cur.lng],
          cur.key === 'dropoff2' ? T.dest2Icon() : cur.key === 'pickup' ? T.customerMapIcon() : T.destIcon());
      } else {
        setMarker('pickup', [ride.from.lat, ride.from.lng], T.customerMapIcon());
        setMarker('dropoff', [ride.to.lat, ride.to.lng], T.destIcon());
        clearMarker('dropoff2');
      }
      showStage('stageRideD'); setNavMode(true);
      navThrottle = 0;
      drawNavRoute();
      if (prev !== ride.status || prevStop !== (Number(ride.stopStage) || 0)) {
        navLegAdvance = 0; navLegKey = '';
        const opening = ride.status === 'accepted' ? ['accepted-customer']
          : ride.status === 'in_progress' && prevStop !== (Number(ride.stopStage) || 0)
            ? [currentStop(ride).key === 'dropoff2' ? 'second-stop' : 'trip-start']
          : ride.status === 'in_progress' ? ['trip-start']
          : ride.status === 'arrived' ? ['arrived-customer'] : null;
        navStartLeg(opening);
      } else navStartLeg(null);
      if (prev !== ride.status && ride.status === 'accepted') toast('توجه إلى نقطة انطلاق الراكب');
    } else if (ride.status === 'completed') {
      navSay(['trip-end']);
      navReset();
      clearNav();
      S.ride = null;
      toast(`اكتملت الرحلة — أجرتها ${fmt(ride.total)}`);
      showStage('stageHomeD');
      loadEarnings();
      refreshMe();
    } else if (ride.status === 'cancelled') {
      navReset();
      clearNav();
      if (prev && prev !== 'cancelled') toast('أُلغيت الرحلة');
      S.ride = null;
      showStage('stageHomeD');
    } else if (ride.status === 'no_driver' || ride.status === 'searching') {
      hideOffer();
    }
  }

  /* ---------- طلب توصيل نشط ---------- */
  const ORDER_NEXT = {
    assigned: ['at_source', 'وصلت إلى المصدر'],
    at_source: ['picked_up', 'استلمت الطلب'],
    picked_up: ['on_the_way', 'أنا في الطريق إلى الزبون'],
    on_the_way: ['at_customer', 'وصلت إلى الزبون'],
    at_customer: ['delivered', 'تم التسليم للزبون'],
  };
  function renderOrderChatBadgeD() {
    const b = $('orderChatBadgeD');
    b.classList.toggle('hidden', !S.orderChatUnread);
    b.textContent = fmtNum(S.orderChatUnread);
  }
  function onOrderUpdate(order) {
    if (!order || !order.id) return;
    const prev = S.order && S.order.id === order.id ? S.order.status : null;
    if (!T.ORDER_ACTIVE.includes(order.status)) {
      if (S.order && S.order.id === order.id) {
        if (order.status === 'delivered') navSay('تم التسليم بنجاح.');
        navReset();
        clearNav();
        S.order = null;
        if (order.status === 'delivered') {
          toast(`تم تسليم الطلب — ربحك ${fmt(order.driverEarning != null ? order.driverEarning : order.deliveryFee)}`);
        } else if (prev && prev !== 'cancelled') toast('أُلغي طلب التوصيل');
        showStage('stageHomeD');
        loadEarnings();
        loadDriverOrders(false);
      }
      return;
    }
    S.order = order;
    hideOffer();
    const srcWord = order.type === 'market' ? 'السوبر ماركت' : 'المطعم';
    const toCustomer = ['picked_up', 'on_the_way', 'at_customer'].includes(order.status);
    $('orderStageTitleD').textContent = {
      assigned: `توجه إلى ${srcWord} لاستلام الطلب`,
      at_source: `وصلت إلى ${srcWord} — استلم الطلب`,
      picked_up: 'استلمت الطلب — انطلق إلى الزبون',
      on_the_way: 'في الطريق إلى الزبون',
      at_customer: 'وصلت إلى الزبون — سلّم الطلب',
    }[order.status] || 'طلب توصيل نشط';
    $('orderStageSubD').textContent = toCustomer
      ? `الزبون: ${order.passengerName || ''}${order.note ? ` • ملاحظة: ${order.note}` : ''}`
      : `استلم الطلب من ${order.sourceName || srcWord} ثم توجه إلى الزبون`;
    const stepIdx = { assigned: 0, at_source: 1, picked_up: 2, on_the_way: 3, at_customer: 3 }[order.status] ?? 0;
    $('orderStepsD').innerHTML = [
      [`إلى ${srcWord}`, 'bike'], ['الوصول للمصدر', 'pin'], ['استلمت الطلب', 'box'],
      ['إلى الزبون', 'nav'], ['تم التسليم', 'flag'],
    ].map(([label, ic], i) => `
      <div class="step ${i < stepIdx ? 'done' : i === stepIdx ? 'now' : ''}">
        <span class="step-dot">${icon(i < stepIdx ? 'check' : ic)}</span>${label}
      </div>`).join('');
    $('orderCustomer').textContent = order.passengerName || 'الزبون';
    $('orderCustomerAvatar').textContent = (order.passengerName || 'ز').trim().charAt(0);
    $('orderMetaD').textContent = [
      T.orderTypeLabel(order.type),
      order.payment === 'wallet' ? 'مدفوع محفظة' : `نقداً — استلم ${fmt(order.total)}`,
      `رسم التوصيل ${fmt(order.deliveryFeeBase != null ? order.deliveryFeeBase : order.deliveryFee)}${order.priceIncludesDelivery ? ' (مشمول في سعر التاجر)' : ''}`,
    ].join(' • ');
    $('orderEarningD').textContent = fmt(order.driverEarning != null ? order.driverEarning : order.deliveryFee);
    $('orderSourceD').textContent = placeLabel([order.sourceName, order.sourceAddress].filter(Boolean).join(' — '), srcWord);
    $('orderDeliveryD').textContent = placeLabel(order.deliveryAddress, 'موقع الزبون');
    $('orderItemsD').innerHTML = orderItemsHtml(order)
      + (order.note ? `<div class="oi"><span>ملاحظة الزبون: ${esc(order.note)}</span></div>` : '');
    const target = navTarget();
    const links = target ? T.mapLinks(target.lat, target.lng) : null;
    $('orderMapsTitle').textContent = toCustomer
      ? 'افتح موقع الزبون في خرائط' : `افتح موقع ${srcWord} في خرائط`;
    [['btnNavWaze', links && links.waze], ['btnNavGoogle', links && links.google],
      ['btnNavApple', links && links.apple]].forEach(([btnId, href]) => {
      const btn = $(btnId);
      if (href) {
        btn.href = href; btn.style.opacity = '1'; btn.style.pointerEvents = 'auto';
      } else {
        btn.removeAttribute('href'); btn.style.opacity = '.45'; btn.style.pointerEvents = 'none';
      }
    });
    const call = $('btnCallCustomer');
    if (order.phone) { call.href = 'tel:' + order.phone; call.style.opacity = '1'; call.style.pointerEvents = 'auto'; }
    else { call.removeAttribute('href'); call.style.opacity = '.45'; call.style.pointerEvents = 'none'; }
    const next = ORDER_NEXT[order.status];
    $('btnOrderAction').textContent = next ? next[1] : '—';
    $('btnOrderAction').disabled = !next;
    syncPeekD(order.passengerName || 'الزبون',
      `ربحك ${fmt(order.driverEarning != null ? order.driverEarning : order.deliveryFee)}`,
      next ? next[1] : '—');
    if (typeof order.sourceLat === 'number') {
      setMarker('source', [order.sourceLat, order.sourceLng], T.originIcon(), order.sourceName || srcWord); clearMarker('dropoff2'); // دلفري بلا مقصد ثانٍ
    }
    if (typeof order.deliveryLat === 'number') {
      setMarker('delivery', [order.deliveryLat, order.deliveryLng], T.destIcon(),
        order.passengerName || 'الزبون');
    } else clearMarker('delivery');
    showStage('stageOrderD'); setNavMode(true);
    navThrottle = 0;
    drawNavRoute();
    if (prev !== order.status) {
      navLegAdvance = 0; navLegKey = '';
      const opening = order.status === 'assigned' ? ['accepted-store']
        : order.status === 'at_source' ? ['arrived-store']
        : order.status === 'picked_up' ? ['picked-up']
        : order.status === 'at_customer' ? ['arrived-customer'] : null;
      navStartLeg(opening);
    } else navStartLeg(null);
    emitLocation(true);
  }
  async function loadDriverOrders(restoreActive) {
    try {
      const data = await api('/api/driver/orders', { token: S.token });
      S.orders = data.orders || [];
      if (restoreActive && !S.order && !S.ride) {
        const active = S.orders.find((o) => T.ORDER_ACTIVE.includes(o.status));
        if (active) onOrderUpdate(active);
      }
    } catch { /* سجل الطلبات يُحدّث لاحقاً */ }
  }

  /* ---------- أرباح ---------- */
  /* v153 ساعات عمل حقيقية من جلسة الاتصال على الخادم */
  function renderWorkToday() {
    const el = $('workTodayD'); if (!el) return;
    let ms = Math.max(0, Number(S.workTodayMs) || 0);
    if (S.online && S.onlineSince) ms += Math.max(0, Math.min(Date.now() - S.onlineSince, 12 * 3600 * 1000));
    const hours = ms / 3600000;
    el.textContent = hours < 0.05 ? '0' : (Math.round(hours * 10) / 10).toLocaleString('ar-IQ-u-nu-latn');
  }
  async function loadEarnings() {
    try {
      const data = await api('/api/driver/history', { token: S.token });
      S.earnings = data;
      const e = data.earnings || {};
      $('earnToday').textContent = fmt(e.today || 0);
      $('dDrawerEarn').textContent = fmt(e.today || 0);
      const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
      const ridesToday = (data.rides || []).filter((r) => r.status === 'completed' && r.createdAt >= startToday.getTime()).length;
      const ordersToday = (S.orders || []).filter((o) => o.status === 'delivered'
        && (o.deliveredAt || o.updatedAt || o.createdAt) >= startToday.getTime()).length;
      $('jobsToday').textContent = fmtNum(typeof e.jobsToday === 'number' ? e.jobsToday : ridesToday + ordersToday);
      if (typeof e.workTodayMs === 'number') S.workTodayMs = e.workTodayMs;
      if ('onlineSince' in e) S.onlineSince = e.onlineSince || null;
      renderWorkToday();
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
    S.chatCtx = 'ride';
    $('chatNameD').textContent = S.ride.passengerName || 'الراكب';
    $('chatAvatarD').textContent = (S.ride.passengerName || 'ر').trim().charAt(0);
    $('chatSubD').textContent = 'مراسلة داخل الرحلة';
    $('chatMessagesD').innerHTML = '';
    if (Array.isArray(S.ride.messages)) S.ride.messages.forEach(appendChat);
    $('chatQuickD').innerHTML = QUICK_REPLIES.map((q) => `<button class="chip" type="button"><span>${esc(q)}</span></button>`).join('');
    $('chatQuickD').querySelectorAll('.chip').forEach((el) => {
      el.addEventListener('click', () => sendChat(el.textContent.trim()));
    });
    S.chatUnread = 0; renderChatBadge();
    $('chatPanelD').classList.add('on');
    setTimeout(() => $('chatInputD').focus(), 350);
  }
  function openOrderChat() {
    if (!S.order) return;
    S.chatCtx = 'order';
    $('chatNameD').textContent = S.order.passengerName || 'الزبون';
    $('chatAvatarD').textContent = (S.order.passengerName || 'ز').trim().charAt(0);
    $('chatSubD').textContent = `طلب توصيل من ${S.order.sourceName || ''}`;
    $('chatMessagesD').innerHTML = '';
    (S.order.messages || []).forEach((m) => appendChat({
      text: m.text,
      fromRole: m.fromRole || m.senderRole || (m.from === 'driver' ? 'driver' : 'passenger'),
      at: m.at || m.createdAt,
    }));
    const replies = ['استلمت طلبك وأنا في الطريق', 'وصلت، أنا عند العنوان', 'دقيقة وأصل', 'أين أقف بالضبط؟'];
    $('chatQuickD').innerHTML = replies.map((q) => `<button class="chip" type="button"><span>${esc(q)}</span></button>`).join('');
    $('chatQuickD').querySelectorAll('.chip').forEach((el) => {
      el.addEventListener('click', () => sendChat(el.textContent.trim()));
    });
    S.orderChatUnread = 0; renderOrderChatBadgeD();
    $('chatPanelD').classList.add('on');
    setTimeout(() => $('chatInputD').focus(), 350);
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
        const [data, ordersData] = await Promise.all([
          api('/api/driver/history', { token: S.token }),
          api('/api/driver/orders', { token: S.token }).catch(() => ({ orders: [] })),
        ]);
        S.orders = ordersData.orders || S.orders;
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
          ${(() => {
            const delivered = (S.orders || []).filter((o) => o.status === 'delivered');
            const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
            const earnOf = (o) => (o.driverEarning != null ? o.driverEarning : o.deliveryFee) || 0;
            const deliveryToday = delivered
              .filter((o) => new Date(o.createdAt).getTime() >= startToday.getTime())
              .reduce((sum, o) => sum + earnOf(o), 0);
            const deliveryTotal = delivered.reduce((sum, o) => sum + earnOf(o), 0);
            return `<div class="card"><h3>أرباح التوصيل</h3>
              <div class="fare-line"><span>طلبات توصيل منجزة</span><b>${fmtNum(delivered.length)}</b></div>
              <div class="fare-line"><span>أرباح توصيل اليوم</span><b>${fmt(deliveryToday)}</b></div>
              <div class="fare-line total"><span>مجموع أرباح التوصيل</span><b>${fmt(deliveryTotal)}</b></div>
              <p class="small muted" style="margin-top:8px;line-height:1.7">صافي أرباحك أعلاه من الخادم، وأرباح التوصيل هنا من سجل طلباتك المسلّمة.</p>
            </div>`;
          })()}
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
    async orders(body) {
      try {
        const data = await api('/api/driver/orders', { token: S.token });
        S.orders = data.orders || [];
        const list = S.orders;
        const delivered = list.filter((o) => o.status === 'delivered');
        const earnOf = (o) => (o.driverEarning != null ? o.driverEarning : o.deliveryFee) || 0;
        body.innerHTML = `
          <div class="wallet-hero">
            <div class="lbl">${icon('bag')} أرباحك من التوصيل</div>
            <div class="amount">${fmt(delivered.reduce((s, o) => s + earnOf(o), 0))}</div>
            <p class="note">${fmtNum(delivered.length)} طلب توصيل مسلّم من أصل ${fmtNum(list.length)} طلب أُسند إليك.</p>
          </div>
          <div class="card"><h3>سجل طلبات التوصيل</h3>
          ${list.length ? list.map((o) => `
            <div class="list-row" style="cursor:default">
              <span class="row-ic ${o.type === 'market' ? 'yellow' : ''}">${icon(o.type === 'market' ? 'store' : 'food')}</span>
              <span class="row-main"><span class="row-title">${esc(o.sourceName || T.orderTypeLabel(o.type))} ← ${esc(o.passengerName || 'زبون')}</span>
              <br><span class="row-sub">${fmtDateTime(o.createdAt)} • ${fmtNum((o.items || []).reduce((s, i) => s + (i.qty || 1), 0))} أصناف • ${o.payment === 'wallet' ? 'محفظة' : 'نقداً'}</span></span>
              <span class="row-end"><b class="num">+${fmt(earnOf(o))}</b><br>
              <span class="status-pill st-${esc(o.status)}"><i></i>${T.statusLabel(o.status)}</span></span>
            </div>`).join('')
            : T.emptyState('bag', 'لا طلبات توصيل بعد', 'عند اتصالك ستصلك طلبات المطاعم والسوبر ماركت القريبة، وستظهر هنا بعد إسنادها إليك.')}
          </div>`;
      } catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل طلباتك', e.message)}</div>`; }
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
          <div class="card"><h3>الصورة الشخصية ورقم اللوحة العراقية</h3>
            <p class="small muted" style="line-height:1.7;margin-bottom:10px">كلاهما إلزامي لاستلام الطلبات، وتظهر صورتك ولوحتك للزبون.</p>
            ${T.driverPhotoFieldHtml(S.driver.photoUrl || '')}
            ${T.plateFieldsHtml('driverProfile', S.driver.plate || '')}
            <button class="btn btn-primary" type="button" data-profile-send style="margin-top:12px">${icon('check')} حفظ الصورة واللوحة</button>
          </div>
          <div class="card"><h3>أرقام المستندات</h3>
            <div class="field"><label>رقم إجازة السوق</label>
              <div class="input-wrap"><span data-icon="doc"></span>
              <input class="input ltr" type="text" data-license placeholder="رقم الإجازة" value="${esc(docs.licenseNumber || '')}"></div></div>
            <div class="field"><label>تاريخ انتهاء إجازة السوق</label>
              <input class="input" type="date" data-license-expiry value="${esc(docs.licenseExpiry || '')}"></div>
            <div class="field"><label>رقم سنوية السيارة</label>
              <div class="input-wrap"><span data-icon="car"></span>
              <input class="input ltr" type="text" data-registration placeholder="رقم السنوية" value="${esc(docs.registrationNumber || '')}"></div></div>
            <div class="field"><label>تاريخ انتهاء سنوية السيارة</label>
              <input class="input" type="date" data-registration-expiry value="${esc(docs.registrationExpiry || '')}"></div>
            ${(S.driver.documentWarnings || []).map((w) => `<p class="small" style="margin:8px 0;line-height:1.7;color:${w.expired || w.daysLeft <= 7 ? 'var(--danger,#c0392b)' : 'inherit'}">${w.expired ? `انتهت ${esc(w.label)} بتاريخ ${esc(w.expiry)} — لن تصلك طلبات حتى تجدّدها وتحدّث التاريخ.` : `${esc(w.label)} تنتهي بتاريخ ${esc(w.expiry)} (بعد ${w.daysLeft} يوم).`}</p>`).join('')}
            <div class="fare-line"><span>حالة الاعتماد</span>
              <span class="status-pill st-${status}"><i></i>${T.statusLabel(status)}</span></div>
            <button class="btn btn-primary" type="button" data-docs-send style="margin-top:14px">
              ${icon('send')} ${docs.licenseNumber ? 'تحديث الأرقام وإعادة الإرسال' : 'إرسال للإدارة للاعتماد'}</button>
            <p class="small muted" style="margin-top:11px;line-height:1.7">تستخدم الإدارة هذه الأرقام للتحقق من أهليتك للقيادة معنا فقط.</p>
          </div>`;
        T.hydrateIcons(body);
        T.bindDriverPhotoField(body); T.bindPlateFields(body);
        body.querySelector('[data-profile-send]').addEventListener('click', async (ev) => {
          const plate = T.readPlateFields(body); const photo = T.readDriverPhoto(body);
          if (!T.validPlateParts(plate)) { toast('أدخل رقم لوحة عراقية صحيحاً: المحافظة ثم حرف ثم رقم'); return; }
          if (!photo.photoDataUrl && !photo.photoUrl) { toast('الصورة الشخصية إلزامية — اختر صورة من الاستوديو'); return; }
          ev.currentTarget.disabled = true;
          try {
            const data = await api('/api/driver/profile-media', { method: 'POST', body: { ...plate, ...photo }, token: S.token });
            applyDriver({ ...S.driver, ...data.driver }); saveSession();
            toast('حُفظت صورتك ورقم لوحتك'); render();
          } catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
        });
        body.querySelector('[data-docs-send]').addEventListener('click', async (ev) => {
          const licenseNumber = body.querySelector('[data-license]').value.trim();
          const registrationNumber = body.querySelector('[data-registration]').value.trim();
          const licenseExpiry = body.querySelector('[data-license-expiry]').value || null;
          const registrationExpiry = body.querySelector('[data-registration-expiry]').value || null;
          if (!licenseNumber || !registrationNumber) { toast('أدخل رقمي الإجازة والسنوية معاً'); return; }
          ev.currentTarget.disabled = true;
          try {
            const data = await api('/api/driver/documents', {
              method: 'POST', body: { licenseNumber, registrationNumber, licenseExpiry, registrationExpiry }, token: S.token,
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

    async payout(body) {
      const statusText = { pending: 'بانتظار تنفيذ الإدارة', paid: 'نزل في حسابك', rejected: 'لم يُنفَّذ' };
      const render = async () => {
        let data;
        try { data = await api('/api/driver/payout-card', { token: S.token }); }
        catch (e) { body.innerHTML = `<div class="card">${T.emptyState('alert', 'تعذّر تحميل بيانات السحب', e.message)}</div>`; return; }
        const card = data.card;
        body.innerHTML = `
          <div class="wallet-hero">
            <div class="lbl">${icon('wallet')} رصيد محفظتك</div>
            <div class="amount">${fmt(data.wallet || 0)}</div>
            <p class="note">المتاح للسحب الآن: <b>${fmt(data.available || 0)}</b>${data.pendingTotal ? ` • محجوز لطلبات معلّقة: ${fmt(data.pendingTotal)}` : ''}</p>
          </div>
          <div class="card"><h3>بطاقة ماستركارد لاستلام مستحقاتك</h3>
            ${card ? `<div class="mc-card-visual">
                <div class="mc-brand"><span>Mastercard</span><span class="mc-circles"><i></i><i></i></span></div>
                <div class="mc-num num">${esc(card.masked)}</div>
                <div class="mc-holder">${esc(card.holderName)}</div>
              </div>
              <p class="small muted" style="line-height:1.7">بطاقتك محفوظة مقنّعة — يظهر آخر ٤ أرقام فقط، ورقمها الكامل لا يُحفظ ولا يظهر لأحد.</p>
              <div style="display:flex;gap:9px;margin-top:10px">
                <button class="btn btn-ghost" type="button" data-mc-edit style="flex:1">${icon('card')} تغيير البطاقة</button>
                <button class="btn btn-danger" type="button" data-mc-delete style="flex:1">حذف البطاقة</button>
              </div>`
            : `<p class="small muted" style="line-height:1.7;margin-bottom:10px">الماستركارد العراقية تحمل رقمين: أدخل رقم الحساب (10 أو 12 أو 13 رقماً) أو رقم البطاقة (16 رقماً). يُحفظ آخر ٤ أرقام فقط ولا يُحفظ الرقم الكامل.</p>`}
            <form data-mc-form class="${card ? 'hidden' : ''}" autocomplete="off" style="margin-top:12px">
              <div class="field"><label>اسم صاحب البطاقة</label>
                <input class="input" type="text" data-mc-holder placeholder="كما هو مكتوب على البطاقة" autocomplete="cc-name"></div>
              <div class="field"><label>رقم الحساب أو رقم بطاقة ماستركارد</label>
                <input class="input ltr num" type="text" data-mc-number inputmode="numeric" autocomplete="cc-number"
                  placeholder="رقم الحساب أو 5xxx xxxx xxxx xxxx" maxlength="23" dir="ltr"></div>
              <button class="btn btn-primary" type="submit">${icon('check')} حفظ البطاقة</button>
            </form>
          </div>
          <div class="card"><h3>طلب سحب إلى بطاقتك</h3>
            <div class="field"><label>مبلغ السحب (د.ع)</label>
              <input class="input num" type="number" data-wd-amount inputmode="numeric" min="1"
                placeholder="المتاح: ${fmtNum(data.available || 0)}"></div>
            <button class="btn btn-yellow" type="button" data-wd-send ${card ? '' : 'disabled'}>${icon('send')} إرسال طلب السحب للإدارة</button>
            <p class="small muted" style="line-height:1.7;margin-top:9px">يصل طلبك للإدارة لتنفيذ التحويل إلى بطاقتك وتأكيده، ويُحجز مبلغه من رصيدك حتى الحسم. التحويل الفعلي يتم من الإدارة/البنك حتى ربط بوابة صرف آلية.</p>
          </div>
          <div class="card"><h3>سجل طلبات السحب</h3>
            ${(data.withdrawals || []).length ? data.withdrawals.map((x) => `
              <div class="list-row" style="cursor:default">
                <span class="row-ic">${icon('card')}</span>
                <span class="row-main"><span class="row-title num">${fmt(x.amount)} — ماستركارد •••• ${esc(x.last4)}</span>
                <br><span class="row-sub">${fmtDateTime(x.createdAt)}${x.adminNote ? ' • ' + esc(x.adminNote) : ''}</span></span>
                <span class="row-end wd-status wd-${esc(x.status)}">${esc(statusText[x.status] || x.status)}</span>
              </div>`).join('')
              : T.emptyState('card', 'لا طلبات سحب بعد', 'عند طلب سحب مستحقاتك إلى بطاقتك سيظهر سجله وحالته هنا.')}
          </div>`;
        T.hydrateIcons(body);
        const form = body.querySelector('[data-mc-form]');
        const numInput = body.querySelector('[data-mc-number]');
        if (numInput) numInput.addEventListener('input', () => {
          const digits = numInput.value.replace(/[٠-٩]/g, (x) => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/\D/g, '').slice(0, 16);
          numInput.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ');
        });
        if (form) form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          const holderName = body.querySelector('[data-mc-holder]').value.trim();
          const cardNumber = numInput.value.replace(/[٠-٩]/g, (x) => '٠١٢٣٤٥٦٧٨٩'.indexOf(x)).replace(/\D/g, '');
          if (holderName.length < 3) { toast('أدخل اسم صاحب البطاقة'); return; }
          if (!/^(\d{10}|\d{12,13}|\d{16})$/.test(cardNumber)) { toast('أدخل رقم الحساب (10 أو 12 أو 13 رقماً) أو رقم البطاقة (16 رقماً)'); return; }
          const btn = form.querySelector('button[type="submit"]'); btn.disabled = true;
          try {
            await api('/api/driver/payout-card', { method: 'POST', token: S.token, body: { holderName, cardNumber } });
            toast('حُفظت بطاقتك مقنّعة بآخر ٤ أرقام');
            render();
          } catch (e) { toast(e.message); btn.disabled = false; }
        });
        const editBtn = body.querySelector('[data-mc-edit]');
        if (editBtn) editBtn.addEventListener('click', () => form.classList.toggle('hidden'));
        const delBtn = body.querySelector('[data-mc-delete]');
        if (delBtn) delBtn.addEventListener('click', async () => {
          if (!await T.confirmDialog('حذف بطاقة ماستركارد المحفوظة؟ لن تستطيع طلب سحب حتى تضيف بطاقة.')) return;
          try { await api('/api/driver/payout-card', { method: 'DELETE', token: S.token }); toast('حُذفت البطاقة'); render(); }
          catch (e) { toast(e.message); }
        });
        body.querySelector('[data-wd-send]').addEventListener('click', async (ev) => {
          const amount = Math.round(Number(body.querySelector('[data-wd-amount]').value));
          if (!(amount > 0)) { toast('أدخل مبلغ سحب موجباً'); return; }
          if (!await T.confirmDialog(`طلب سحب ${fmt(amount)} إلى ماستركارد •••• ${card ? card.last4 : ''}؟`)) return;
          ev.currentTarget.disabled = true;
          try {
            await api('/api/driver/withdrawals', { method: 'POST', token: S.token, body: { amount } });
            toast('وصل طلب السحب للإدارة لتنفيذه وتأكيده');
            render();
          } catch (e) { toast(e.message); ev.currentTarget.disabled = false; }
        });
      };
      render();
    },
    account(body) {
      const d = S.driver || {};
      const status = T.docStatus(d);
      body.innerHTML = `<div class="card">
        <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px">
          ${T.driverAvatarHtml(d)}
          <div><div class="bold" style="font-size:18px">${esc(d.name || 'سائق')}</div>
          <div class="muted num">${esc(d.phone || '')}</div></div>
          <span style="margin-inline-start:auto">${T.ratingText(d.rating)}</span>
        </div>
        <div class="fare-line"><span>نوع المركبة</span><span class="vehicle-badge">${icon(d.vehicleType === 'motorbike' ? 'bike' : 'car')}${T.vehicleLabel(d)}</span></div>
        <div class="fare-line"><span>المركبة</span><b>${esc([d.car, d.color].filter(Boolean).join(' • ') || '—')}</b></div>
        ${T.driverClassOf && T.driverClassOf(d) === 'intercity' ? `<div class="field" style="margin:12px 0">
          <label for="accountCarType">نوع السيارة</label>
          <select id="accountCarType" class="input">${(T.SALOON_CAR_TYPES || ['أخرى']).map((x) => `<option value="${esc(x)}"${(d.carType || d.car) === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
          <input id="accountCarTypeOther" class="input hidden" type="text" placeholder="اكتب نوع سيارتك" style="margin-top:8px">
          <button class="btn btn-primary btn-sm" type="button" data-car-type-save style="margin-top:8px">حفظ نوع السيارة</button>
        </div>` : ''}
        <div class="fare-line"><span>رقم اللوحة</span>${T.plateHtml(d.plate, d.vehicleType) || '<b>—</b>'}</div>
        ${d.city ? `<div class="fare-line"><span>المدينة</span><b>${esc(d.city)}</b></div>` : ''}
        <div class="fare-line"><span>الفئة</span><b>${T.CATEGORIES[d.category]?.name || d.category || '—'}</b></div>
        <div class="fare-line"><span>حالة المستندات</span><span class="status-pill st-${status}"><i></i>${T.statusLabel(status)}</span></div>
        <div class="fare-line"><span>حالة الاتصال</span><b>${S.online ? 'متصل' : 'غير متصل'}</b></div>
        ${d.createdAt ? `<div class="fare-line"><span>انضممت في</span><b>${T.fmtDate(d.createdAt)}</b></div>` : ''}
      </div>
      <div data-support-slot></div>
      ${T.changePasswordHtml()}
      <button class="btn btn-danger" type="button" data-act="logout">${icon('logout')} تسجيل الخروج</button>`;
      const carTypeSel = body.querySelector('#accountCarType');
      if (carTypeSel) {
        const other = body.querySelector('#accountCarTypeOther');
        const syncOther = () => other.classList.toggle('hidden', carTypeSel.value !== 'أخرى');
        carTypeSel.addEventListener('change', syncOther); syncOther();
        body.querySelector('[data-car-type-save]').addEventListener('click', async () => {
          const carType = carTypeSel.value === 'أخرى' ? other.value.trim() : carTypeSel.value;
          if (!carType) { toast('اكتب نوع سيارتك'); return; }
          try {
            const data = await api('/api/driver/car-type', { method: 'POST', token: S.token, body: { carType } });
            applyDriver(data.driver); saveSession(); toast('حُفظ نوع السيارة');
          } catch (e) { toast(e.message); }
        });
      }
      T.mountSupportContact(body.querySelector('[data-support-slot]'));
      T.bindChangePassword(body, () => S.token);
      body.querySelector('[data-act="logout"]').addEventListener('click', () => { closePanel(); logout(); });
    },
  };

  /* ---------- الربط والبدء ---------- */
  function switchTab(login) {
    $('tabLoginD').classList.toggle('on', login);
    $('tabRegisterD').classList.toggle('on', !login);
    $('formLoginD').classList.toggle('hidden', !login);
    $('formRegisterD').classList.toggle('hidden', login);
    $('formResetD').classList.add('hidden');
  }
  function bind() {
    $('tabLoginD').addEventListener('click', () => switchTab(true));
    $('tabRegisterD').addEventListener('click', () => switchTab(false));
    $('formLoginD').addEventListener('submit', (e) => authSubmit('login', e));
    $('dRegPhotoSlot').innerHTML = T.driverPhotoFieldHtml('');
    $('dRegPlateSlot').innerHTML = T.plateFieldsHtml('register', '');
    T.bindDriverPhotoField($('formRegisterD')); T.bindPlateFields($('formRegisterD'));
    $('dRegCarType').innerHTML = (T.SALOON_CAR_TYPES || ['أخرى'])
      .map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('');
    $('dRegDriverClass').addEventListener('change', syncRegCarType);
    $('dRegCarType').addEventListener('change', syncRegCarType);
    syncRegCarType();
    $('formRegisterD').addEventListener('submit', (e) => authSubmit('register', e));
    $('btnForgotD').addEventListener('click', openReset);
    $('btnDResetBack').addEventListener('click', () => switchTab(true));
    $('formResetD').addEventListener('submit', resetSubmit);
    $('dRegPhone').addEventListener('input', () => {
      if (!regOtp.hasCodeFor($('dRegPhone').value.replace(/[\s-]/g, ''))) regOtp.reset();
      updateOtpUi();
    });
    $('dResetPhone').addEventListener('input', () => {
      if (!resetOtp.hasCodeFor($('dResetPhone').value.replace(/[\s-]/g, ''))) resetOtp.reset();
      updateOtpUi();
    });
    $('btnMenuD').addEventListener('click', () => { if (S.driver) openDrawer(); else toast('سجّل دخولك أولاً'); });
    if ($('btnDriverProfileD')) $('btnDriverProfileD').addEventListener('click', () => { if (S.driver) openDrawer(); else toast('سجّل دخولك أولاً'); });
    if (!S.workTimer) S.workTimer = setInterval(renderWorkToday, 60000);
    $('drawerOverlayD').addEventListener('click', closeDrawer);
    $('btnLogoutD').addEventListener('click', () => logout());
    document.querySelectorAll('[data-panel-d]').forEach((el) => {
      el.addEventListener('click', () => {
        const titles = { earnings: 'أرباحي ورحلاتي', orders: 'سجل طلبات التوصيل', documents: 'مستنداتي', payout: 'بطاقة ماستركارد والسحب', account: 'حسابي' };
        openPanel(titles[el.dataset.panelD], PANELS[el.dataset.panelD]);
      });
    });
    $('btnPanelCloseD').addEventListener('click', closePanel);
    /* v147: ربط أزرار الصوت مباشرة عند بدء التطبيق — كانت مسجلة
       داخل ضغطة زر الموقع فلا تعمل أبداً قبل ضغطه (سبب فشل علي) */
    if ($('btnNavVoiceD')) $('btnNavVoiceD').addEventListener('click', () => {
      if (!NV) { toast('الصوت غير جاهز بعد'); return; }
      const on = NV.setEnabled(!NV.enabled);
      renderNavVoiceBtn();
      toast(on ? 'صوت الإرشاد يعمل' : 'صوت الإرشاد صامت');
      if (on && NV.test) NV.test();
    });
    if ($('btnNavVoiceTestD')) $('btnNavVoiceTestD').addEventListener('click', async () => {
      if (!NV || !NV.test) { toast('الصوت غير جاهز بعد'); return; }
      const ok = await NV.test();
      toast(ok ? 'هذا صوت الإرشاد' : 'تعذّر تشغيل الصوت — تأكد أن الهاتف ليس صامتاً');
    });
    if (NV) {
      let navVoiceErrShown = false;
      NV.onError = () => {
        if (navVoiceErrShown) return;
        navVoiceErrShown = true;
        toast('تعذّر تشغيل صوت الإرشاد — جرّب زر تجربة الصوت');
      };
    }
    renderNavVoiceBtn();
    if ($('btnNavFollowD')) $('btnNavFollowD').addEventListener('click', () => setNavFollow(true));
    $('btnGpsD').addEventListener('click', async () => {
      if (jobActive()) { setNavFollow(true); return; }
      S.followMe = true;
      const p = await locateOnce(15);
      if (!p) toast('تعذّر تحديد موقعك — فعّل إذن الموقع');
      else emitLocation(true);
    });
    $('todayStripD').addEventListener('click', () => openPanel('أرباحي ورحلاتي', PANELS.earnings));
    $('onlineSwitch').addEventListener('click', () => setOnline(!S.online));
    /* v151 شريط سفلي نموذج 5: كل زر وظيفة حقيقية موجودة */
    document.querySelectorAll('[data-driver-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        const k = el.dataset.driverNav;
        if (k === 'home') { showStage('stageHomeD'); centerOnMe(15, true); }
        else if (k === 'orders') openPanel('سجل طلبات التوصيل', PANELS.orders);
        else if (k === 'earnings') openPanel('أرباحي ورحلاتي', PANELS.earnings);
        else if (S.driver) openDrawer();
      });
    });
    $('btnRingMute').addEventListener('click', () => {
      const muted = offerRing.toggleMute();
      $('btnRingMute').querySelector('span:last-child').textContent =
        muted ? 'تشغيل النغمة' : 'كتم النغمة مؤقتاً';
    });
    $('btnOnlineCallPassenger').addEventListener('click', () => {
      if (!S.ride) { toast('المكالمة متاحة أثناء المشوار النشط فقط'); return; }
      voiceCall.start({ kind: 'ride', id: S.ride.id,
        peerName: S.ride.passengerName || 'الراكب',
        fallbackPhone: S.ride.phone || S.ride.passengerPhone || null });
    });
    $('btnOnlineCallCustomer').addEventListener('click', () => {
      if (!S.order) { toast('المكالمة متاحة أثناء طلب التوصيل النشط فقط'); return; }
      voiceCall.start({ kind: 'order', id: S.order.id,
        peerName: S.order.passengerName || 'الزبون',
        fallbackPhone: S.order.phone || null });
    });
    $('btnAcceptOffer').addEventListener('click', acceptOffer);
    $('btnRejectOffer').addEventListener('click', rejectOffer);
    $('btnRideAction').addEventListener('click', () => {
      if (!S.ride) return;
      const next = nextRideAction(S.ride);
      if (next) S.socket.emit('ride:status', { rideId: S.ride.id, status: next[0] }, (ack) => {
        if (ack && ack.ok === false) toast(ack.error || 'تعذّر تحديث مرحلة الرحلة');
        else if (ack && ack.ride) onRideUpdate(ack.ride);
      });
    });
    $('btnCancelRideD').addEventListener('click', async () => {
      if (!S.ride) return;
      if (!await T.confirmDialog('هل تريد إلغاء هذه الرحلة؟ سيُبلَّغ الراكب فوراً.')) return;
      S.socket.emit('ride:cancel', { rideId: S.ride.id });
    });
    $('btnChatD').addEventListener('click', openChat);
    $('btnChatOrderD').addEventListener('click', openOrderChat);
    $('btnOrderAction').addEventListener('click', () => {
      if (!S.order) return;
      const next = ORDER_NEXT[S.order.status];
      if (!next) return;
      $('btnOrderAction').disabled = true;
      S.socket.emit('order:status', { orderId: S.order.id, status: next[0] }, (ack) => {
        $('btnOrderAction').disabled = false;
        if (ack && ack.ok === false) { toast(ack.error || 'تعذّر تحديث حالة الطلب'); return; }
        if (ack && ack.order) onOrderUpdate(ack.order);
      });
    });
    $('dRegVehicleType').addEventListener('change', (ev) => {
      const bike = ev.target.value === 'motorbike';
      $('dRegCategory').value = bike ? 'delivery' : 'economy';
      $('dRegCategory').disabled = bike;
      /* v137 سيارة بين المحافظات مربوطة بصنف تكسي محافظات */
      const cls = { car: 'local', 'intercity-car': 'intercity', tuktuk: 'tuktuk', motorbike: 'delivery' }[ev.target.value];
      if (cls) { $('dRegDriverClass').value = cls; syncRegCarType(); }
    });
    $('dRegDriverClass').addEventListener('change', (ev) => {
      $('dRegVehicleType').value = ({ local: 'car', intercity: 'intercity-car', tuktuk: 'tuktuk', delivery: 'motorbike' })[ev.target.value] || 'car';
    });
    $('btnChatCloseD').addEventListener('click', () => $('chatPanelD').classList.remove('on'));
    $('chatFormD').addEventListener('submit', (e) => { e.preventDefault(); sendChat($('chatInputD').value); });
    window.addEventListener('resize', updateSheetHeight);
    const resumeLocation = () => {
      if (document.hidden || !S.token) return;
      if (S.online || S.onlineIntent) {
        if (S.watchId === null && S.locError !== 1) startWatch();
        if (S.loc) emitLocation(true); else if (S.locError !== 1) locateOnce(15);
      }
      renderReadiness();
    };
    document.addEventListener('visibilitychange', resumeLocation);
    window.addEventListener('pageshow', resumeLocation);
    window.addEventListener('focus', resumeLocation);
    /* v147: لا سحب للبطاقة — كلها ظاهرة دائماً بطلب علي */
    if (window.ResizeObserver) new ResizeObserver(updateSheetHeight).observe($('sheetD'));
  }
  async function init() {
    initMap();
    bind();
    T.bindPushButton($('btnPushD'), () => S.token);
    T.bindNotificationBell($('btnBellD'), { getToken: () => S.token, app: 'driver', badge: $('bellCountD') });
    T.bindInstallGuide({
      appName: 'وصلني سائق', icon: '/icons/driver-192.png?v=135',
      colorDesc: 'برتقالية داكنة بعجلة قيادة ذهبية', buttonSelector: '.install-driver-btn',
    });
    loadOtpConfig();
    const saved = session.get('driver');
    if (saved && saved.token) {
      S.token = saved.token;
      S.onlineIntent = Boolean(saved.onlineIntent);
      S.sessionExpiresAt = saved.sessionExpiresAt || null;
      if (saved.driver) applyDriver(saved.driver);
      enterApp();
      T.hideBootSplash();
      refreshMe();
    } else {
      /* v51: شاشة الدخول فوراً، وكوكي الجلسة خلفياً دون حجب الإقلاع */
      showStage('stageAuthD');
      T.hideBootSplash();
      T.verifyWithRetry('/api/me', null, 2).then((data) => {
        if (data.role === 'driver' && data.token && !S.token) {
          S.token = data.token;
          S.sessionExpiresAt = data.sessionExpiresAt || null;
          applyDriver(data.driver || {});
          saveSession();
          enterApp();
        }
      }).catch(() => {});
    }
    renderOnline();
  }
  init();
})();
