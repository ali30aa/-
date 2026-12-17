'use strict';
/* تكسي العراق — تطبيق السائق */
(() => {
  const { CATEGORIES, fmt, fmtNum, $, esc, toast, api, initMap, pinIcon, route, stars } = window.Taxi;
  const BAGHDAD = { lat: 33.3152, lng: 44.3661 };
  const STAGES = [
    { status: 'arriving', label: '🚕 في الطريق للراكب' },
    { status: 'arrived', label: '📍 وصلت إلى الراكب' },
    { status: 'in_progress', label: '▶️ بدء الرحلة' },
    { status: 'completed', label: '🏁 إنهاء الرحلة' },
  ];
  const STATUS_AR = {
    pending: 'بانتظار سائق', accepted: 'مقبولة', arriving: 'في الطريق للراكب', arrived: 'وصل السائق',
    in_progress: 'جارية', completed: 'مكتملة', cancelled: 'ملغاة', rejected: 'مرفوضة',
  };
  const DOC_AR = { license: 'رخصة القيادة', registration: 'استمارة السيارة', insurance: 'التأمين' };
  const DOC_STATUS = {
    approved: ['معتمد ✅', 'green'], pending: ['قيد المراجعة ⏳', ''], rejected: ['مرفوض ❌', 'red'],
  };

  let driver = null;
  let socket = null;
  let online = false;
  let category = 'economy';
  let pos = { ...BAGHDAD };
  let hasRealPos = false;
  let offer = null;
  let offerTimer = null;
  let ride = null;
  let stageIdx = 0; // المرحلة التالية المطلوب إرسالها
  let audioCtx = null;

  /* ---------- الخريطة ومناطق الطلب ---------- */
  const map = initMap('map', [pos.lat, pos.lng], 12);
  const meMarker = L.marker([pos.lat, pos.lng], { icon: pinIcon('🚕', 'car') }).addTo(map).bindPopup('موقعك');
  let routeLine = null, pickupMarker = null, destMarker = null;

  // مناطق طلب (حرارة بسيطة حول بغداد)
  const hotspots = [
    { name: 'المنصور', lat: 33.325, lng: 44.335, r: 2200, c: '#d92d20', label: 'طلب عالٍ 🔥' },
    { name: 'الكرادة', lat: 33.298, lng: 44.425, r: 2000, c: '#ffb300', label: 'طلب متوسط' },
    { name: 'زيونة', lat: 33.328, lng: 44.445, r: 1700, c: '#ffb300', label: 'طلب متوسط' },
    { name: 'الكاظمية', lat: 33.380, lng: 44.340, r: 1800, c: '#d92d20', label: 'طلب عالٍ 🔥' },
    { name: 'الدورة', lat: 33.235, lng: 44.400, r: 1600, c: '#0dbb8a', label: 'طلب هادئ' },
    { name: 'الأعظمية', lat: 33.365, lng: 44.395, r: 1500, c: '#ffb300', label: 'طلب متوسط' },
  ];
  hotspots.forEach((h) => {
    L.circle([h.lat, h.lng], { radius: h.r, color: h.c, weight: 1, fillColor: h.c, fillOpacity: 0.16 })
      .addTo(map).bindPopup(`<b>${esc(h.name)}</b><br>${esc(h.label)}`);
    L.marker([h.lat, h.lng], { icon: pinIcon('📍', 'me'), interactive: false }).addTo(map);
  });

  function setPos(lat, lng, real) {
    pos = { lat, lng };
    if (real) hasRealPos = true;
    meMarker.setLatLng([lat, lng]);
    $('locHint').textContent = hasRealPos
      ? '📍 موقعك الحقيقي يُبث الآن للركاب القريبين'
      : '📍 الموقع التقريبي (بغداد) — فعّل إذن الموقع لبث أدق';
  }
  if (navigator.geolocation) {
    navigator.geolocation.watchPosition(
      (p) => { setPos(p.coords.latitude, p.coords.longitude, true); },
      () => { /* يبقى على بغداد مع محاكاة انجراف */ },
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 15000 },
    );
  }
  $('locateBtn').addEventListener('click', () => map.flyTo([pos.lat, pos.lng], 14));

  /* بث الموقع كل 5 ثوانٍ (حقيقي أو انجراف محاكاة بسيط) */
  setInterval(() => {
    if (!hasRealPos && online && !ride) {
      setPos(pos.lat + (Math.random() - 0.5) * 0.0012, pos.lng + (Math.random() - 0.5) * 0.0012, false);
    }
    if (online && socket && socket.connected) socket.emit('driver:location', { lat: pos.lat, lng: pos.lng });
  }, 5000);

  /* ---------- أدوات ---------- */
  const placeName = (p) => (typeof p === 'string' ? p : (p && (p.name || p.address)) || 'نقطة على الخريطة');
  const placeLatLng = (p) => (p && typeof p === 'object' && Number.isFinite(+p.lat) && Number.isFinite(+p.lng))
    ? { lat: +p.lat, lng: +p.lng } : null;
  const catName = (c) => (CATEGORIES[c] ? `${CATEGORIES[c].icon} ${CATEGORIES[c].name}` : c || '—');
  const fmtDate = (d) => {
    const t = new Date(d);
    return Number.isNaN(t.getTime()) ? '' : t.toLocaleString('ar-IQ', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };

  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      [0, 0.25, 0.5].forEach((delay) => {
        const o = audioCtx.createOscillator(); const g = audioCtx.createGain();
        o.type = 'sine'; o.frequency.value = 880;
        g.gain.setValueAtTime(0.18, audioCtx.currentTime + delay);
        g.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + delay + 0.22);
        o.connect(g).connect(audioCtx.destination);
        o.start(audioCtx.currentTime + delay); o.stop(audioCtx.currentTime + delay + 0.25);
      });
    } catch { /* الصوت اختياري */ }
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
  }

  async function drawRoute(from, to) {
    if (!from || !to) return;
    try {
      const r = await route(from, to);
      if (routeLine) map.removeLayer(routeLine);
      routeLine = L.polyline(r.coords, { color: '#0a7a5c', weight: 5, opacity: 0.85 }).addTo(map);
      map.fitBounds(routeLine.getBounds(), { padding: [40, 40] });
    } catch { /* الخريطة تبقى كما هي */ }
  }
  function markRidePoints(r) {
    const from = placeLatLng(r.from); const to = placeLatLng(r.to);
    if (pickupMarker) map.removeLayer(pickupMarker);
    if (destMarker) map.removeLayer(destMarker);
    if (from) pickupMarker = L.marker([from.lat, from.lng], { icon: pinIcon('🧍', 'me') }).addTo(map).bindPopup(`الانطلاق: ${esc(placeName(r.from))}`);
    if (to) destMarker = L.marker([to.lat, to.lng], { icon: pinIcon('🏁', 'dest') }).addTo(map).bindPopup(`الوجهة: ${esc(placeName(r.to))}`);
    return { from, to };
  }
  function clearRideMap() {
    [routeLine, pickupMarker, destMarker].forEach((l) => { if (l) map.removeLayer(l); });
    routeLine = pickupMarker = destMarker = null;
  }

  /* ---------- فئات السيارة في الدخول ---------- */
  const catChips = $('catChips');
  Object.entries(CATEGORIES).forEach(([key, c]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (key === category ? ' on' : '');
    b.textContent = `${c.icon} ${c.name}`; b.dataset.cat = key;
    b.addEventListener('click', () => {
      category = key;
      catChips.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x.dataset.cat === key));
    });
    catChips.appendChild(b);
  });

  /* ---------- الدخول ---------- */
  function savedForm() {
    try { return JSON.parse(localStorage.getItem('taxiDriverForm') || 'null'); } catch { return null; }
  }
  function prefill(f) {
    if (!f) return;
    $('phone').value = f.phone || ''; $('name').value = f.name || '';
    $('car').value = f.car || ''; $('plate').value = f.plate || '';
    if (f.category && CATEGORIES[f.category]) {
      category = f.category;
      catChips.querySelectorAll('.chip').forEach((x) => x.classList.toggle('on', x.dataset.cat === category));
    }
  }

  async function login(form, silent) {
    const data = await api('/api/driver/login', { method: 'POST', body: JSON.stringify(form) });
    driver = data.driver || data;
    localStorage.setItem('taxiDriverForm', JSON.stringify(form));
    localStorage.setItem('taxiDriver', JSON.stringify(driver));
    showMain();
    connectSocket();
    loadHistory();
    if (!silent) toast(`أهلاً بيك ${driver.name || ''} 👋 فعّل الاتصال لاستلام الطلبات`);
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = {
      phone: $('phone').value.trim(), name: $('name').value.trim(),
      car: $('car').value.trim(), plate: $('plate').value.trim(), category,
    };
    if (form.phone.replace(/\D/g, '').length < 10) return toast('أدخل رقم هاتف صحيح');
    if (!form.name || !form.car || !form.plate) return toast('أكمل كل الحقول');
    $('loginBtn').disabled = true; $('loginBtn').textContent = 'جاري الدخول…';
    try { await login(form, false); }
    catch (err) { toast(err.message || 'تعذر تسجيل الدخول، حاول مرة أخرى'); }
    finally { $('loginBtn').disabled = false; $('loginBtn').textContent = 'تسجيل الدخول وبدء العمل'; }
  });

  $('logoutBtn').addEventListener('click', () => {
    setOnline(false);
    if (socket) { socket.disconnect(); socket = null; }
    driver = null; ride = null; hideOffer();
    localStorage.removeItem('taxiDriver');
    $('mainSections').classList.add('hidden');
    $('loginCard').classList.remove('hidden');
    toast('تم تسجيل الخروج، نشوفك قريباً 👋');
  });

  function showMain() {
    $('loginCard').classList.add('hidden');
    $('mainSections').classList.remove('hidden');
    renderProfile();
    setTimeout(() => map.invalidateSize(), 60);
  }

  function renderProfile() {
    if (!driver) return;
    $('dName').textContent = driver.name || '—';
    $('dCar').textContent = driver.car || '—';
    $('dPlate').textContent = driver.plate || '—';
    $('dCat').textContent = catName(driver.category);
    const rating = Number(driver.rating) || 0;
    $('dStars').textContent = stars(rating);
    $('dRating').textContent = rating ? rating.toFixed(1) : 'جديد';
    $('ratingAvg').textContent = rating ? `${rating.toFixed(1)} من 5` : 'لا تقييمات بعد';
    $('ratingStars').textContent = stars(rating);
    $('wallet').textContent = fmt(driver.wallet || 0);
    if (driver.earningsToday != null) $('earnToday').textContent = fmt(driver.earningsToday);
    if (driver.earningsWeek != null) $('earnWeek').textContent = fmt(driver.earningsWeek);
    const docs = driver.documents || {};
    $('docsList').innerHTML = Object.entries(DOC_AR).map(([key, label]) => {
      const [text, cls] = DOC_STATUS[docs[key]] || DOC_STATUS.pending;
      return `<div class="doc-row"><span>${label}</span><span class="badge ${cls}">${text}</span></div>`;
    }).join('');
  }

  /* ---------- الاتصال والطلبات ---------- */
  function connectSocket() {
    if (socket) socket.disconnect();
    if (typeof io === 'undefined') { toast('تعذر الاتصال بالخادم، حدّث الصفحة'); return; }
    socket = io();
    socket.on('connect', () => {
      if (!driver) return;
      socket.emit('register', { role: 'driver', id: driver.id, name: driver.name, lat: pos.lat, lng: pos.lng, category: driver.category });
      if (online) socket.emit('driver:online', { lat: pos.lat, lng: pos.lng });
    });
    socket.on('ride:offer', (payload) => {
      const r = (payload && payload.ride) || payload;
      if (r && !ride) showOffer(r);
    });
    socket.on('ride:update', (payload) => {
      const r = (payload && payload.ride) || payload;
      if (!r) return;
      if (ride && String(r.id) === String(ride.id)) {
        ride = { ...ride, ...r };
        if (r.status === 'cancelled') { toast('ألغى الراكب الرحلة ❌'); endRide(); }
        else if (r.status === 'completed') { toast('اكتملت الرحلة 🎉'); endRide(); loadHistory(); }
        else renderRide();
      }
    });
    socket.on('chat', (m) => {
      if (m && ride && String(m.rideId) === String(ride.id)) appendMsg(m.text, false, m.at);
    });
    socket.on('disconnect', () => { if (online) toast('انقطع الاتصال… جاري إعادة المحاولة'); });
  }

  function setOnline(on) {
    online = on;
    $('onlineToggle').classList.toggle('on', on);
    $('onlineLabel').textContent = on ? 'متصل — تستلم الطلبات الآن 🟢' : 'غير متصل';
    $('onlineHint').textContent = on ? 'خليك قريب من مناطق الطلب الحمراء على الخريطة' : 'فعّل الاتصال حتى توصلك طلبات الركاب';
    const badge = $('onlineBadge');
    badge.textContent = on ? 'متصل' : 'متوقف';
    badge.className = 'badge ' + (on ? 'green' : 'gray');
    if (socket && socket.connected && driver) {
      if (on) socket.emit('driver:online', { lat: pos.lat, lng: pos.lng });
      else socket.emit('driver:offline');
    }
    if (!on) hideOffer();
  }
  $('onlineToggle').addEventListener('click', () => {
    if (!driver) return toast('سجّل دخولك أولاً');
    setOnline(!online);
    toast(online ? 'أنت متصل الآن، بانتظار أول طلب 🚕' : 'تم إيقاف استلام الطلبات');
  });

  /* ---------- طلب وارد ---------- */
  function showOffer(r) {
    offer = r;
    beep();
    $('offerCat').textContent = catName(r.category);
    $('offerPrice').textContent = fmt(r.total || 0);
    $('offerMeta').textContent = [
      r.distanceKm != null ? `${Number(r.distanceKm).toFixed(1)} كم` : null,
      r.durationMin != null ? `${fmtNum(r.durationMin)} دقيقة` : null,
    ].filter(Boolean).join(' • ') || 'رحلة جديدة قريبة منك';
    $('offerFrom').textContent = placeName(r.from);
    $('offerTo').textContent = placeName(r.to);
    $('offerPassenger').textContent = r.passengerName || 'راكب';
    $('offerPickup').textContent = r.pickupDistanceKm != null
      ? `يبعد عنك ${Number(r.pickupDistanceKm).toFixed(1)} كم` : 'قريب من موقعك';
    $('offerCard').classList.remove('hidden');
    $('offerCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
    markRidePoints(r);
    const from = placeLatLng(r.from);
    if (from) drawRoute(pos, from);

    let left = 20;
    $('offerCountdown').textContent = left;
    clearInterval(offerTimer);
    offerTimer = setInterval(() => {
      left -= 1;
      $('offerCountdown').textContent = Math.max(0, left);
      if (left <= 5 && left > 0) beep();
      if (left <= 0) { toast('انتهى وقت قبول الطلب ⏰'); hideOffer(); }
    }, 1000);
  }
  function hideOffer() {
    clearInterval(offerTimer); offerTimer = null; offer = null;
    $('offerCard').classList.add('hidden');
    if (!ride) clearRideMap();
  }

  $('rejectBtn').addEventListener('click', () => {
    if (offer && socket) socket.emit('ride:reject', { rideId: offer.id });
    hideOffer();
    toast('تم رفض الطلب، بانتظار طلب آخر');
  });

  $('acceptBtn').addEventListener('click', () => {
    if (!offer || !socket) return;
    const accepted = offer;
    $('acceptBtn').disabled = true;
    let done = false;
    const finish = (ok) => {
      if (done) return; done = true;
      $('acceptBtn').disabled = false;
      if (ok) {
        ride = accepted; stageIdx = 0;
        hideOffer(); // offer يُصفّر لكن ride محفوظ
        ride = accepted;
        $('chatBox').innerHTML = '<p class="muted small" id="chatEmpty">لا توجد رسائل بعد — اكتب للراكب إذا احتجت.</p>';
        renderRide();
        toast('تم قبول الرحلة ✅ توجّه إلى الراكب');
      } else {
        hideOffer();
        toast('الطلب لم يعد متاحاً، ربما قبله سائق آخر');
      }
    };
    socket.emit('ride:accept', { rideId: accepted.id }, (ack) => finish(!!ack && ack.ok !== false));
    setTimeout(() => {
      if (!done) { done = true; $('acceptBtn').disabled = false; toast('لم يصل تأكيد الخادم، تحقق من الاتصال وحاول مجدداً'); }
    }, 6000);
  });

  /* ---------- رحلة نشطة ---------- */
  function renderRide() {
    if (!ride) return;
    $('activeCard').classList.remove('hidden');
    $('ridePrice').textContent = fmt(ride.total || 0);
    $('ridePassenger').textContent = ride.passengerName || 'راكب';
    $('rideMeta').textContent = [
      catName(ride.category),
      ride.distanceKm != null ? `${Number(ride.distanceKm).toFixed(1)} كم` : null,
      ride.durationMin != null ? `${fmtNum(ride.durationMin)} دقيقة` : null,
      STATUS_AR[ride.status] || ride.status || '',
    ].filter(Boolean).join(' • ');
    $('rideFrom').textContent = placeName(ride.from);
    $('rideTo').textContent = placeName(ride.to);
    // مزامنة المرحلة مع حالة الخادم إن وصلت
    const serverIdx = STAGES.findIndex((s) => s.status === ride.status);
    if (serverIdx >= 0) stageIdx = Math.max(stageIdx, serverIdx + 1);
    document.querySelectorAll('#rideSteps .st').forEach((el, i) => el.classList.toggle('on', i < stageIdx));
    const next = STAGES[stageIdx];
    $('stageBtn').textContent = next ? next.label : '🏁 اكتملت الرحلة';
    $('stageBtn').disabled = !next;
    const { from, to } = markRidePoints(ride);
    if (stageIdx <= 1 && from) drawRoute(pos, from);
    else if (to) drawRoute(from || pos, to);
    $('activeCard').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  $('stageBtn').addEventListener('click', () => {
    if (!ride || !socket || stageIdx >= STAGES.length) return;
    const stage = STAGES[stageIdx];
    socket.emit('ride:status', { rideId: ride.id, status: stage.status });
    ride.status = stage.status;
    stageIdx += 1;
    if (stage.status === 'arrived') toast('أُبلغ الراكب بوصولك 📍');
    if (stage.status === 'in_progress') toast('بدأت الرحلة، قيادة آمنة 🚕');
    if (stage.status === 'completed') {
      toast(`اكتملت الرحلة 🎉 أضيف ${fmt(ride.total || 0)} إلى أرباحك`);
      setTimeout(() => { endRide(); loadHistory(); }, 900);
      renderRide();
      return;
    }
    renderRide();
  });

  function endRide() {
    ride = null; stageIdx = 0;
    $('activeCard').classList.add('hidden');
    clearRideMap();
    map.flyTo([pos.lat, pos.lng], 13);
  }

  $('callBtn').addEventListener('click', () => {
    if (ride && ride.passengerPhone) window.location.href = `tel:${ride.passengerPhone}`;
    else toast('📞 الاتصال الصوتي تجريبي — استخدم الدردشة للتواصل مع الراكب');
  });

  /* ---------- الدردشة ---------- */
  function appendMsg(text, me, at) {
    const empty = $('chatEmpty'); if (empty) empty.remove();
    const div = document.createElement('div');
    div.className = 'msg' + (me ? ' me' : '');
    const time = at ? new Date(at).toLocaleTimeString('ar-IQ', { hour: 'numeric', minute: '2-digit' }) : '';
    div.innerHTML = `${esc(text)}${time ? `<small>${esc(time)}</small>` : ''}`;
    $('chatBox').appendChild(div);
    $('chatBox').scrollTop = $('chatBox').scrollHeight;
  }
  function sendChat(text) {
    const t = String(text || '').trim();
    if (!t || !ride) return;
    if (socket) socket.emit('chat', { rideId: ride.id, text: t });
    appendMsg(t, true, Date.now());
  }
  $('chatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat($('chatInput').value);
    $('chatInput').value = '';
  });
  $('quickChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-msg]');
    if (b) sendChat(b.dataset.msg);
  });

  /* ---------- الأرباح والسجل ---------- */
  async function loadHistory() {
    if (!driver) return;
    try {
      const data = await api(`/api/driver/history?driverId=${encodeURIComponent(driver.id)}`);
      const earnings = data.earnings || {};
      $('earnToday').textContent = fmt(earnings.today ?? driver.earningsToday ?? 0);
      $('earnWeek').textContent = fmt(earnings.week ?? driver.earningsWeek ?? 0);
      $('earnTotal').textContent = fmt(earnings.total ?? 0);
      const todayNet = Number(earnings.today ?? driver.earningsToday ?? 0);
      if (todayNet > 0) {
        const commissionEst = Math.round(todayNet * 15 / 85);
        $('commissionNote').textContent =
          `الأرباح المعروضة صافية بعد خصم عمولة المنصة تلقائياً (عمولة اليوم التقديرية ≈ ${fmt(commissionEst)}). رصيد محفظتك: ${fmt(driver.wallet || 0)}.`;
      }
      renderBars(data.daily || []);
      renderHistory(data.rides || []);
    } catch {
      renderBars([]);
      renderHistory([]);
    }
  }

  function renderBars(daily) {
    const days = daily.slice(-7);
    const max = Math.max(1, ...days.map((d) => Number(d.amount) || 0));
    $('earnBars').innerHTML = days.length
      ? days.map((d) => {
          const h = Math.max(4, Math.round((Number(d.amount) || 0) / max * 100));
          const label = String(d.day || '').slice(5) || d.day || '';
          return `<div class="bar" style="height:${h}%" title="${esc(d.day || '')}: ${esc(fmt(d.amount || 0))}"><span>${esc(label)}</span></div>`;
        }).join('')
      : '<p class="muted small">ستظهر أرباحك اليومية هنا بعد أول رحلة.</p>';
  }

  function renderHistory(rides) {
    $('tripsCount').textContent = `${fmtNum(rides.length)} رحلة`;
    if (!rides.length) {
      $('historyList').innerHTML = '<p class="muted">لا توجد رحلات بعد. فعّل الاتصال واستلم أول طلب!</p>';
      return;
    }
    $('historyList').innerHTML = rides.slice(0, 30).map((r) => {
      const st = STATUS_AR[r.status] || r.status || '';
      const cls = r.status === 'completed' ? 'green' : (r.status === 'cancelled' ? 'red' : 'gray');
      const rating = r.rating ? ` <span style="color:var(--yellow2)">${esc(stars(r.rating))}</span>` : '';
      return `<div class="list-item">
        <span style="font-size:22px">${esc((CATEGORIES[r.category] || {}).icon || '🚕')}</span>
        <div style="flex:1;min-width:0">
          <b>${esc(placeName(r.from))} ← ${esc(placeName(r.to))}</b>
          <div class="muted small">${esc(fmtDate(r.createdAt || r.completedAt))}${r.passengerName ? ` • ${esc(r.passengerName)}` : ''}${rating}</div>
        </div>
        <div style="text-align:left"><b style="color:var(--green)">${esc(fmt(r.total || 0))}</b><br><span class="badge ${cls}">${esc(st)}</span></div>
      </div>`;
    }).join('');
  }

  /* ---------- تنقّل سفلي ---------- */
  $('bottomNav').addEventListener('click', (e) => {
    const b = e.target.closest('[data-target]');
    if (!b) return;
    document.querySelectorAll('#bottomNav button').forEach((x) => x.classList.toggle('on', x === b));
    const el = $(b.dataset.target);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    else window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  /* ---------- بدء التشغيل: استعادة الجلسة ---------- */
  const form = savedForm();
  prefill(form);
  if (form && form.phone && form.name && form.car && form.plate) {
    login(form, true).catch(() => { /* يبقى نموذج الدخول معبّأ */ });
  }
})();
