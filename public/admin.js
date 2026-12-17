'use strict';
/* تكسي العراق — لوحة تحكم الإدارة */
(() => {
  const { CATEGORIES, fmt, fmtNum, $, esc, toast, api, initMap, pinIcon, stars } = window.Taxi;
  const STATUS_AR = {
    online: ['متصل 🟢', 'green'], offline: ['غير متصل', 'gray'], suspended: ['موقوف ⛔', 'red'],
    pending: ['بانتظار سائق', ''], accepted: ['مقبولة', 'green'], arriving: ['السائق في الطريق', 'green'],
    arrived: ['وصل السائق', 'green'], in_progress: ['جارية 🚕', 'green'], completed: ['مكتملة ✅', 'gray'],
    cancelled: ['ملغاة ❌', 'red'], rejected: ['مرفوضة', 'red'],
    open: ['مفتوحة', ''], in_progress_ticket: ['قيد المعالجة', 'green'], resolved: ['تم الحل ✅', 'green'], closed: ['مغلقة', 'gray'],
  };
  const ACTIVE = ['pending', 'accepted', 'arriving', 'arrived', 'in_progress'];
  const DOC_AR = { license: 'رخصة', registration: 'استمارة', insurance: 'تأمين' };

  let overview = null;
  let socket = null;
  let map = null;
  let markersLayer = null;
  let chartMode = 'rides';
  let pricingDirty = false;
  let token = localStorage.getItem('taxiAdminToken') || '';

  const authOpts = (opts = {}) => ({
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  });
  const placeName = (p) => (typeof p === 'string' ? p : (p && (p.name || p.address)) || '—');
  const placeLatLng = (p) => (p && typeof p === 'object' && Number.isFinite(+p.lat) && Number.isFinite(+p.lng))
    ? { lat: +p.lat, lng: +p.lng } : null;
  const catName = (c) => (CATEGORIES[c] ? `${CATEGORIES[c].icon} ${CATEGORIES[c].name}` : c || '—');
  const badge = (status) => {
    const [text, cls] = STATUS_AR[status] || [status || '—', 'gray'];
    return `<span class="badge ${cls}">${esc(text)}</span>`;
  };
  const fmtDate = (d) => {
    const t = new Date(d);
    return Number.isNaN(t.getTime()) ? '—' : t.toLocaleString('ar-IQ', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  };
  const matches = (q, ...fields) => !q || fields.some((f) => String(f ?? '').toLowerCase().includes(q));

  /* ---------- الدخول ---------- */
  async function login(username, password, silent) {
    const data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    token = data.token || 'admin';
    localStorage.setItem('taxiAdminToken', token);
    await showDashboard();
    if (!silent) toast('أهلاً بيك في لوحة التحكم 🛠️');
  }

  $('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginBtn').disabled = true; $('loginBtn').textContent = 'جاري الدخول…';
    try { await login($('username').value.trim(), $('password').value, false); }
    catch (err) { toast(err.message || 'بيانات الدخول غير صحيحة'); }
    finally { $('loginBtn').disabled = false; $('loginBtn').textContent = 'دخول لوحة التحكم'; }
  });

  $('logoutBtn').addEventListener('click', () => {
    token = ''; localStorage.removeItem('taxiAdminToken');
    if (socket) { socket.disconnect(); socket = null; }
    $('dashboard').classList.add('hidden');
    $('loginCard').classList.remove('hidden');
    toast('تم تسجيل الخروج');
  });

  async function showDashboard() {
    $('loginCard').classList.add('hidden');
    $('dashboard').classList.remove('hidden');
    if (!map) {
      map = initMap('map', [33.3152, 44.3661], 11);
      markersLayer = L.layerGroup().addTo(map);
    }
    setTimeout(() => map.invalidateSize(), 60);
    connectSocket();
    await fetchOverview();
  }

  /* ---------- البيانات الحية ---------- */
  async function fetchOverview() {
    try {
      overview = await api('/api/admin/overview', authOpts());
      renderAll();
    } catch (err) {
      toast(err.message || 'تعذر جلب بيانات لوحة التحكم');
    }
  }
  $('refreshBtn').addEventListener('click', async () => { await fetchOverview(); toast('تم تحديث البيانات 🔄'); });

  function connectSocket() {
    if (socket) socket.disconnect();
    if (typeof io === 'undefined') return;
    socket = io();
    socket.on('connect', () => {
      socket.emit('register', { role: 'admin' });
      $('liveBadge').textContent = '● مباشر';
      $('liveBadge').className = 'badge green pulse';
    });
    socket.on('admin:update', (payload) => {
      const ov = (payload && payload.overview) || payload;
      if (ov && ov.kpis) { overview = ov; renderAll(); }
    });
    socket.on('drivers:nearby', (drivers) => {
      if (!overview || !Array.isArray(drivers)) return;
      const byId = new Map(drivers.map((d) => [String(d.id), d]));
      let changed = false;
      (overview.drivers || []).forEach((d) => {
        const n = byId.get(String(d.id));
        if (n) { d.lat = n.lat; d.lng = n.lng; if (n.status) d.status = n.status; changed = true; }
      });
      drivers.forEach((n) => {
        if (!(overview.drivers || []).some((d) => String(d.id) === String(n.id))) {
          overview.drivers.push(n); changed = true;
        }
      });
      if (changed) { renderMap(); renderDrivers(); }
    });
    socket.on('disconnect', () => {
      $('liveBadge').textContent = '○ غير متصل';
      $('liveBadge').className = 'badge red';
    });
  }

  /* ---------- العرض ---------- */
  function renderAll() {
    if (!overview) return;
    renderKpis(); renderChart(); renderMap(); renderDrivers(); renderRides();
    renderPassengers(); renderCoupons(); renderTickets();
    if (!pricingDirty) renderPricing();
  }

  function renderKpis() {
    const k = overview.kpis || {};
    const items = [
      [fmtNum(k.ridesToday || 0), '🚕 رحلات اليوم'],
      [fmt(k.revenueToday || 0), '💰 إيراد اليوم'],
      [fmt(k.commissionToday || 0), '🏦 عمولة اليوم'],
      [fmtNum(k.driversOnline || 0), '🟢 سائقون متصلون'],
      [fmtNum(k.passengers || 0), '🧍 الركاب'],
      [fmtNum(k.activeRides || 0), '🔴 رحلات نشطة الآن'],
    ];
    $('kpis').innerHTML = items.map(([v, label]) => `<div class="kpi"><b>${esc(v)}</b><span>${esc(label)}</span></div>`).join('');
  }

  function renderChart() {
    const daily = (overview.daily || []).slice(-7);
    const max = Math.max(1, ...daily.map((d) => Number(d[chartMode]) || 0));
    $('chartBars').innerHTML = daily.length
      ? daily.map((d) => {
          const val = Number(d[chartMode]) || 0;
          const h = Math.max(4, Math.round(val / max * 100));
          const label = String(d.day || '').slice(5) || d.day || '';
          const title = chartMode === 'revenue' ? fmt(val) : `${fmtNum(val)} رحلة`;
          return `<div class="bar" style="height:${h}%" title="${esc(d.day || '')}: ${esc(title)}"><span>${esc(label)}</span></div>`;
        }).join('')
      : '<p class="muted small">لا توجد بيانات بعد.</p>';
    const total = daily.reduce((s, d) => s + (Number(d[chartMode]) || 0), 0);
    $('chartNote').textContent = chartMode === 'revenue'
      ? `إجمالي إيراد آخر 7 أيام: ${fmt(total)}`
      : `إجمالي رحلات آخر 7 أيام: ${fmtNum(total)} رحلة`;
  }
  $('chartChips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (!b) return;
    chartMode = b.dataset.mode;
    document.querySelectorAll('#chartChips .chip').forEach((x) => x.classList.toggle('on', x === b));
    renderChart();
  });

  function renderMap() {
    if (!map || !markersLayer) return;
    markersLayer.clearLayers();
    (overview.drivers || []).forEach((d) => {
      if (!Number.isFinite(+d.lat) || !Number.isFinite(+d.lng)) return;
      const cls = d.status === 'suspended' ? 'dest' : (d.status === 'online' ? 'car' : 'me');
      const icon = (CATEGORIES[d.category] || {}).icon || '🚕';
      L.marker([+d.lat, +d.lng], { icon: pinIcon(icon, cls) })
        .addTo(markersLayer)
        .bindPopup(`<b>${esc(d.name || 'سائق')}</b>${d.simulated ? ' <span class="badge">تجريبي</span>' : ''}<br>
          ${esc(d.car || '')} • <span class="plate">${esc(d.plate || '—')}</span><br>
          ${esc(catName(d.category))} • ${esc((STATUS_AR[d.status] || [d.status])[0])}<br>
          أرباح اليوم: ${esc(fmt(d.earningsToday || 0))}`);
    });
    const active = (overview.rides || []).filter((r) => ACTIVE.includes(r.status));
    active.forEach((r) => {
      const from = placeLatLng(r.from); const to = placeLatLng(r.to);
      if (from) L.marker([from.lat, from.lng], { icon: pinIcon('🧍', 'me') }).addTo(markersLayer)
        .bindPopup(`<b>انطلاق رحلة</b><br>${esc(r.passengerName || 'راكب')}: ${esc(placeName(r.from))} ← ${esc(placeName(r.to))}`);
      if (to) L.marker([to.lat, to.lng], { icon: pinIcon('🏁', 'dest') }).addTo(markersLayer)
        .bindPopup(`<b>وجهة رحلة</b><br>${esc(placeName(r.to))} • ${esc(fmt(r.total || 0))}`);
      if (from && to) L.polyline([[from.lat, from.lng], [to.lat, to.lng]], { color: '#0e7490', weight: 3, dashArray: '6 6' }).addTo(markersLayer);
    });
    $('activeRidesChips').innerHTML = active.length
      ? active.map((r) => `<span class="chip">🚕 ${esc(r.passengerName || 'راكب')} ← ${esc(placeName(r.to))} • ${esc(fmt(r.total || 0))} • ${esc((STATUS_AR[r.status] || [r.status])[0])}</span>`).join('')
      : '<span class="chip">لا توجد رحلات نشطة الآن</span>';
  }

  function docsSummary(docs) {
    if (!docs) return '<span class="badge gray">—</span>';
    return Object.entries(DOC_AR).map(([key, label]) => {
      const st = docs[key];
      const cls = st === 'approved' ? 'green' : (st === 'rejected' ? 'red' : '');
      const mark = st === 'approved' ? '✅' : (st === 'rejected' ? '❌' : '⏳');
      return `<span class="badge ${cls}">${label} ${mark}</span>`;
    }).join(' ');
  }

  function renderDrivers() {
    const q = $('driverSearch').value.trim().toLowerCase();
    const drivers = (overview.drivers || []).filter((d) => matches(q, d.name, d.phone, d.plate, d.car));
    $('driversCount').textContent = fmtNum((overview.drivers || []).length);
    $('driversBody').innerHTML = drivers.length ? drivers.map((d) => `<tr>
      <td><b>${esc(d.name || '—')}</b>${d.simulated ? ' <span class="badge">تجريبي</span>' : ''}<br><span class="muted small" dir="ltr">${esc(d.phone || '')}</span></td>
      <td>${esc(d.car || '—')}<br><span class="plate">${esc(d.plate || '—')}</span></td>
      <td>${esc(catName(d.category))}</td>
      <td><span style="color:var(--yellow2)">${esc(stars(d.rating || 0))}</span><br><span class="muted small">${d.rating ? Number(d.rating).toFixed(1) : 'جديد'}</span></td>
      <td>${badge(d.status)}</td>
      <td><b style="color:var(--green)">${esc(fmt(d.earningsToday || 0))}</b></td>
      <td>${docsSummary(d.documents)}</td>
      <td><div class="actions">
        ${d.status !== 'online' ? `<button type="button" class="btn primary sm" data-driver="${esc(d.id)}" data-status="online">✅ اعتماد / تفعيل</button>` : ''}
        ${d.status !== 'offline' ? `<button type="button" class="btn ghost sm" data-driver="${esc(d.id)}" data-status="offline">غير متصل</button>` : ''}
        ${d.status !== 'suspended' ? `<button type="button" class="btn danger sm" data-driver="${esc(d.id)}" data-status="suspended">⛔ إيقاف</button>` : ''}
      </div></td>
    </tr>`).join('') : '<tr><td colspan="8" class="muted">لا يوجد سائقون مطابقون.</td></tr>';
  }
  $('driverSearch').addEventListener('input', renderDrivers);

  $('driversBody').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-driver]');
    if (!b) return;
    b.disabled = true;
    try {
      await api('/api/admin/driver-status', authOpts({
        method: 'POST', body: JSON.stringify({ driverId: b.dataset.driver, status: b.dataset.status }),
      }));
      const d = (overview.drivers || []).find((x) => String(x.id) === String(b.dataset.driver));
      if (d) d.status = b.dataset.status;
      renderDrivers(); renderMap();
      toast(b.dataset.status === 'suspended' ? 'تم إيقاف السائق ⛔' : 'تم تحديث حالة السائق ✅');
      fetchOverview();
    } catch (err) { toast(err.message || 'تعذر تحديث حالة السائق'); b.disabled = false; }
  });

  function renderRides() {
    const q = $('rideSearch').value.trim().toLowerCase();
    const rides = (overview.rides || []).filter((r) =>
      matches(q, r.id, r.passengerName, r.driverName, placeName(r.from), placeName(r.to), r.status));
    $('ridesCount').textContent = fmtNum((overview.rides || []).length);
    $('ridesBody').innerHTML = rides.length ? rides.slice(0, 100).map((r) => `<tr>
      <td class="muted small">#${esc(String(r.id ?? '').slice(-6))}</td>
      <td><b>${esc(r.passengerName || '—')}</b></td>
      <td>${esc(r.driverName || 'بانتظار سائق')}</td>
      <td>${esc(placeName(r.from))} ← ${esc(placeName(r.to))}</td>
      <td>${esc(catName(r.category))}</td>
      <td><b style="color:var(--green)">${esc(fmt(r.total || 0))}</b></td>
      <td>${badge(r.status)}</td>
      <td class="muted small">${esc(fmtDate(r.createdAt))}</td>
    </tr>`).join('') : '<tr><td colspan="8" class="muted">لا توجد رحلات مطابقة.</td></tr>';
  }
  $('rideSearch').addEventListener('input', renderRides);

  function renderPassengers() {
    const q = $('passengerSearch').value.trim().toLowerCase();
    const passengers = (overview.passengers || []).filter((p) => matches(q, p.name, p.phone));
    $('passengersCount').textContent = fmtNum((overview.passengers || []).length);
    $('passengersBody').innerHTML = passengers.length ? passengers.slice(0, 100).map((p) => `<tr>
      <td><b>${esc(p.name || '—')}</b></td>
      <td dir="ltr" style="text-align:right">${esc(p.phone || '—')}</td>
      <td><b style="color:var(--green)">${esc(fmt(p.wallet || 0))}</b></td>
      <td>${esc(fmtNum(p.rides || 0))}</td>
    </tr>`).join('') : '<tr><td colspan="4" class="muted">لا يوجد ركاب مطابقون.</td></tr>';
  }
  $('passengerSearch').addEventListener('input', renderPassengers);

  /* ---------- الأسعار ---------- */
  function renderPricing() {
    const pricing = overview.pricing || {};
    const cats = pricing.categories || {};
    $('pricingCats').innerHTML = Object.entries(CATEGORIES).map(([key, c]) => {
      const p = cats[key] || {};
      const field = (name, label) => `<div class="field"><label for="p-${key}-${name}">${label}</label>
        <input class="input" id="p-${key}-${name}" type="number" step="any" min="0" value="${esc(p[name] ?? '')}"></div>`;
      return `<div class="card" style="box-shadow:none">
        <h3>${c.icon} ${c.name}</h3>
        ${field('base', 'الأجرة الأساسية (د.ع)')}
        ${field('perKm', 'سعر الكيلومتر (د.ع)')}
        ${field('perMin', 'سعر الدقيقة (د.ع)')}
        ${field('min', 'الحد الأدنى (د.ع)')}
      </div>`;
    }).join('');
    $('p-surge').value = pricing.surge ?? '';
    $('p-commission').value = pricing.commission ?? '';
    $('p-airportFare').value = pricing.airportFare ?? '';
    $('p-intercityPerKm').value = pricing.intercityPerKm ?? '';
    $('p-intercityMin').value = pricing.intercityMin ?? '';
  }
  $('pricingForm').addEventListener('input', () => { pricingDirty = true; });

  $('pricingForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const num = (id) => {
      const v = parseFloat($(id).value);
      return Number.isFinite(v) ? v : 0;
    };
    const categories = {};
    Object.keys(CATEGORIES).forEach((key) => {
      categories[key] = {
        base: num(`p-${key}-base`), perKm: num(`p-${key}-perKm`),
        perMin: num(`p-${key}-perMin`), min: num(`p-${key}-min`),
      };
    });
    const pricing = {
      categories,
      surge: num('p-surge') || 1,
      commission: num('p-commission'),
      airportFare: num('p-airportFare'),
      intercityPerKm: num('p-intercityPerKm'),
      intercityMin: num('p-intercityMin'),
    };
    $('pricingBtn').disabled = true; $('pricingBtn').textContent = 'جاري الحفظ…';
    try {
      const data = await api('/api/admin/pricing', authOpts({ method: 'POST', body: JSON.stringify({ pricing }) }));
      if (overview) overview.pricing = data.pricing || pricing;
      pricingDirty = false;
      renderPricing();
      toast('تم حفظ الأسعار وتطبيقها فوراً على كل الرحلات الجديدة ✅');
    } catch (err) { toast(err.message || 'تعذر حفظ الأسعار'); }
    finally { $('pricingBtn').disabled = false; $('pricingBtn').textContent = '💾 حفظ الأسعار وتطبيقها فوراً'; }
  });

  /* ---------- الكوبونات ---------- */
  function renderCoupons() {
    const coupons = overview.coupons || [];
    $('couponsList').innerHTML = coupons.length ? coupons.map((c) => `<div class="list-item">
      <span style="font-size:22px">🎟️</span>
      <div style="flex:1"><b dir="ltr">${esc(c.code)}</b> <span class="badge ${c.active === false ? 'gray' : 'green'}">${c.active === false ? 'غير مفعّل' : 'مفعّل'}</span>
      <div class="muted small">${esc(c.desc || '')}</div></div>
      <b style="color:var(--green)">خصم ${esc(fmtNum(c.percent || 0))}%</b>
    </div>`).join('') : '<p class="muted">لا توجد كوبونات بعد.</p>';
  }

  $('couponForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      code: $('couponCode').value.trim().toUpperCase(),
      percent: parseFloat($('couponPercent').value),
      desc: $('couponDesc').value.trim(),
    };
    if (!payload.code || !Number.isFinite(payload.percent)) return toast('أدخل كود الكوبون ونسبة الخصم');
    try {
      const data = await api('/api/admin/coupons', authOpts({ method: 'POST', body: JSON.stringify(payload) }));
      if (overview) overview.coupons = data.coupons || [...(overview.coupons || []), { ...payload, active: true }];
      renderCoupons();
      e.target.reset();
      toast(`تمت إضافة الكوبون ${payload.code} 🎟️`);
    } catch (err) { toast(err.message || 'تعذر إضافة الكوبون'); }
  });

  /* ---------- تذاكر الدعم ---------- */
  function renderTickets() {
    const tickets = overview.tickets || [];
    $('ticketsCount').textContent = fmtNum(tickets.filter((t) => t.status === 'open').length) + ' مفتوحة';
    const options = [['open', 'مفتوحة'], ['in_progress', 'قيد المعالجة'], ['resolved', 'تم الحل'], ['closed', 'مغلقة']];
    $('ticketsList').innerHTML = tickets.length ? tickets.map((t) => `<div class="list-item" style="align-items:flex-start">
      <span style="font-size:22px">🎧</span>
      <div style="flex:1;min-width:0">
        <b>${esc(t.name || 'مستخدم')}</b> <span class="muted small" dir="ltr">${esc(t.phone || '')}</span>
        <div>${esc(t.message || '')}</div>
        <div class="muted small">${esc(fmtDate(t.createdAt))}</div>
      </div>
      <select class="input" data-ticket="${esc(t.id)}" style="width:auto;padding:9px 10px" aria-label="حالة التذكرة">
        ${options.map(([v, label]) => `<option value="${v}"${t.status === v ? ' selected' : ''}>${label}</option>`).join('')}
        ${options.some(([v]) => v === t.status) ? '' : `<option value="${esc(t.status || '')}" selected>${esc(t.status || '—')}</option>`}
      </select>
    </div>`).join('') : '<p class="muted">لا توجد تذاكر دعم 🎉</p>';
  }

  $('ticketsList').addEventListener('change', async (e) => {
    const sel = e.target.closest('[data-ticket]');
    if (!sel) return;
    const prev = ((overview.tickets || []).find((t) => String(t.id) === String(sel.dataset.ticket)) || {}).status;
    try {
      await api('/api/admin/ticket', authOpts({
        method: 'POST', body: JSON.stringify({ ticketId: sel.dataset.ticket, status: sel.value }),
      }));
      const t = (overview.tickets || []).find((x) => String(x.id) === String(sel.dataset.ticket));
      if (t) t.status = sel.value;
      renderTickets();
      toast('تم تحديث حالة التذكرة ✅');
    } catch (err) {
      toast(err.message || 'تعذر تحديث التذكرة');
      if (prev) sel.value = prev;
    }
  });

  /* ---------- بدء التشغيل ---------- */
  if (token) {
    showDashboard().catch(() => {
      $('dashboard').classList.add('hidden');
      $('loginCard').classList.remove('hidden');
    });
  }
})();
