'use strict';
/* تكسي العراق — لوحة التحكم: مراقبة حية، حسابات، تسعير، عروض الإدارة، دعم */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtKm, fmtDate, fmtDateTime, icon, toast, api, session } = T;
  T.hydrateIcons();

  const S = {
    token: null, data: null, socket: null, map: null, mapLayer: null,
    nearby: [], walletUser: null, section: 'overview', pricingDirty: false,
  };
  const TITLES = {
    overview: 'نظرة عامة حية', rides: 'الرحلات', drivers: 'السائقون',
    passengers: 'الركاب', pricing: 'التسعير', coupons: 'العروض الترويجية', tickets: 'تذاكر الدعم',
  };
  const ACTIVE = ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'];
  const pill = (status) => `<span class="status-pill st-${esc(status)}"><i></i>${T.statusLabel(status)}</span>`;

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
      session.set('admin', { token: S.token });
      enterApp();
    } catch (e) {
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; btn.innerHTML = old; }
  }
  function logout() {
    session.clear('admin');
    S.token = null; S.data = null;
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    $('appView').classList.add('hidden');
    $('loginView').classList.remove('hidden');
  }
  async function enterApp() {
    $('loginView').classList.add('hidden');
    $('appView').classList.remove('hidden');
    if (!S.map) {
      S.map = T.initMap('adminMap', [33.3152, 44.3661], 11);
      S.mapLayer = L.layerGroup().addTo(S.map);
    }
    setTimeout(() => S.map.invalidateSize(), 120);
    connectSocket();
    await loadOverview();
  }
  async function loadOverview() {
    try {
      const data = await api('/api/admin/overview', { token: S.token });
      S.data = data.overview || data;
      renderAll();
    } catch (e) {
      if (e.status === 401) { toast('انتهت جلسة الإدارة، سجّل دخولك مجدداً'); logout(); }
      else toast(e.message);
    }
  }
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      $('liveNote').textContent = 'متصل — التحديثات لحظية';
    });
    S.socket.on('disconnect', () => { $('liveNote').textContent = 'انقطع الاتصال الحي — جارٍ إعادة المحاولة'; });
    /* يصل عند تغيّر المواقع مخنوقاً كل ثانيتين من الخادم */
    S.socket.on('admin:update', (payload) => {
      if (payload && payload.overview) { S.data = payload.overview; renderAll(); }
      else loadOverview();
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
    renderRecent();
    renderRides();
    renderDrivers();
    renderPassengers();
    if (!S.pricingDirty) renderPricing();
    renderCoupons();
    renderTickets();
    renderNavCounts();
  }
  function renderNavCounts() {
    const d = S.data;
    const active = (d.rides || []).filter((r) => ACTIVE.includes(r.status)).length;
    const pending = (d.drivers || []).filter((x) => T.docStatus(x) === 'pending').length;
    const open = (d.tickets || []).filter((t) => t.status === 'open').length;
    const set = (id, n) => { const el = $(id); el.textContent = fmtNum(n); el.classList.toggle('hidden', !n); };
    set('navActiveRides', active);
    set('navPendingDocs', pending);
    set('navOpenTickets', open);
    $('overviewTicketsNote').innerHTML = open
      ? `<div class="banner banner-warn" style="margin:0">${icon('headset')}<div><b>${fmtNum(open)} ${open === 1 ? 'تذكرة دعم مفتوحة' : 'تذاكر دعم مفتوحة'}</b>راجعها من قسم تذاكر الدعم.</div></div>`
      : `<div class="banner banner-info" style="margin:0">${icon('check')}<div><b>لا تذاكر دعم مفتوحة</b>كل رسائل الركاب معالجة حالياً.</div></div>`;
  }
  function renderKpis() {
    const k = S.data.kpis || {};
    const cards = [
      ['car', 'رحلات مكتملة اليوم', fmtNum(k.ridesToday || 0), ''],
      ['cash', 'إيرادات اليوم', fmt(k.revenueToday || 0), 'yellow'],
      ['wallet', 'عمولة المنصة اليوم', fmt(k.commissionToday || 0), ''],
      ['wheel', 'سائقون متصلون الآن', fmtNum(k.driversOnline ?? S.nearby.length), ''],
      ['users', 'ركاب مسجلون', fmtNum(k.passengers ?? (S.data.passengers || []).length), 'yellow'],
      ['nav', 'رحلات نشطة الآن', fmtNum(k.activeRides ?? (S.data.rides || []).filter((r) => ACTIVE.includes(r.status)).length), ''],
    ];
    $('kpiGrid').innerHTML = cards.map(([ic, lbl, val, cls]) => `
      <div class="kpi ${cls}"><div class="kpi-ic">${icon(ic)}</div>
      <div class="kpi-val">${val}</div><div class="kpi-lbl">${lbl}</div></div>`).join('');
  }
  function renderChart() {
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
    if (!S.map || !S.mapLayer) return;
    S.mapLayer.clearLayers();
    const drivers = S.nearby.length ? S.nearby
      : (S.data?.drivers || []).filter((d) => d.status === 'online');
    const bounds = [];
    drivers.forEach((d) => {
      if (typeof d.lat !== 'number' || typeof d.lng !== 'number') return;
      L.marker([d.lat, d.lng], { icon: T.driverMapIcon(true) })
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
      <td>${r.payment === 'wallet' ? 'محفظة' : 'نقداً'}</td>` : ''}
      <td>${pill(r.status)}</td>
    </tr>`;
  }
  function renderRecent() {
    const rides = (S.data.rides || []).slice(0, 8);
    $('recentRides').innerHTML = rides.map((r) => rideRow(r, false)).join('');
    $('recentEmpty').innerHTML = rides.length ? ''
      : T.emptyState('list', 'لا رحلات بعد', 'أول طلبات الركاب ستظهر هنا فور وصولها.');
  }
  function renderRides() {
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
  function renderDrivers() {
    const q = $('driversSearch').value.trim();
    const f = $('driversFilter').value;
    const drivers = (S.data.drivers || []).filter((d) => {
      const docs = T.docStatus(d);
      if (f === 'online' && d.status !== 'online') return false;
      if (f === 'suspended' && d.status !== 'suspended') return false;
      if (['pending', 'approved', 'rejected'].includes(f) && docs !== f) return false;
      if (!q) return true;
      return [d.name, d.phone, d.plate, d.car].some((v) => v && String(v).includes(q));
    });
    $('driversTableBody').innerHTML = drivers.map((d) => {
      const docs = d.documents || {};
      const docStatus = T.docStatus(d);
      const suspended = d.status === 'suspended';
      return `<tr>
        <td><span class="cell-main">${esc(d.name || '—')}</span><br><span class="cell-sub num">${esc(d.phone || '')}</span></td>
        <td>${esc(d.car || '—')}<br><span class="cell-sub num">${esc(d.plate || '')}</span></td>
        <td>${T.CATEGORIES[d.category]?.name || esc(d.category || '—')}</td>
        <td>${T.ratingText(d.rating)}</td>
        <td>${pill(docStatus)}
          <br><span class="cell-sub num">إجازة: ${esc(docs.licenseNumber || 'لم تُرسل')}</span>
          <br><span class="cell-sub num">سنوية: ${esc(docs.registrationNumber || 'لم تُرسل')}</span></td>
        <td>${pill(d.status || 'offline')}</td>
        <td><div class="row-actions">
          ${docStatus !== 'approved' ? `<button class="mini-act" type="button" data-driver-act="approve-docs" data-id="${esc(d.id)}">${icon('check')}اعتماد المستندات</button>` : ''}
          ${docStatus === 'pending' ? `<button class="mini-act danger" type="button" data-driver-act="reject-docs" data-id="${esc(d.id)}">${icon('x')}رفض المستندات</button>` : ''}
          ${suspended
            ? `<button class="mini-act" type="button" data-driver-act="activate" data-id="${esc(d.id)}">${icon('power')}تفعيل الحساب</button>`
            : `<button class="mini-act warn" type="button" data-driver-act="suspend" data-id="${esc(d.id)}">${icon('ban')}إيقاف الحساب</button>`}
        </div></td>
      </tr>`;
    }).join('');
    $('driversEmpty').innerHTML = drivers.length ? ''
      : T.emptyState('wheel', 'لا سائقون مطابقون', 'حسابات السائقين المسجلة ستظهر هنا لاعتماد مستنداتها وإدارتها.');
    $('driversTableBody').querySelectorAll('[data-driver-act]').forEach((el) => {
      el.addEventListener('click', () => driverAction(el.dataset.id, el.dataset.driverAct));
    });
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
    const q = $('passengersSearch').value.trim();
    const list = (S.data.passengers || []).filter((u) =>
      !q || [u.name, u.phone].some((v) => v && String(v).includes(q)));
    $('passengersTableBody').innerHTML = list.map((u) => `<tr>
      <td><span class="cell-main">${esc(u.name || '—')}</span></td>
      <td class="num">${esc(u.phone || '—')}</td>
      <td class="num">${fmtNum(u.rides ?? 0)}</td>
      <td class="num"><b>${fmt(u.wallet || 0)}</b></td>
      <td>${u.createdAt ? fmtDate(u.createdAt) : '—'}</td>
      <td><div class="row-actions">
        <button class="mini-act yellow" type="button" data-wallet="${esc(u.id)}" data-name="${esc(u.name || '')}" data-balance="${u.wallet || 0}">${icon('wallet')}شحن / تعديل المحفظة</button>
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
    const p = S.data.pricing || {};
    const cats = p.categories || {};
    $('pricingCats').innerHTML = Object.keys(T.CATEGORIES).map((c) => `
      <h4 style="margin:${c === 'economy' ? '0' : '20px'} 0 11px;font-size:15.5px">${T.CATEGORIES[c].name}</h4>
      <div class="pricing-grid">${CAT_FIELDS.map(([key, label]) => `
        <div class="field" style="margin:0"><label>${label}</label>
        <input class="input num" type="number" min="0" step="50" data-price-cat="${c}" data-price-key="${key}"
          value="${cats[c]?.[key] ?? ''}"></div>`).join('')}</div>`).join('');
    $('pricingGeneral').innerHTML = GENERAL_FIELDS.map(([key, label, step]) => `
      <div class="field" style="margin:0"><label>${label}</label>
      <input class="input num" type="number" min="0" step="${step}" data-price-general="${key}" value="${p[key] ?? ''}"></div>`).join('');
    document.querySelectorAll('[data-price-cat],[data-price-general]').forEach((el) => {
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
          await api('/api/admin/coupons', { method: 'DELETE', body: { code }, token: S.token });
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'taxi-iraq-rides.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      toast('نُزّل ملف الرحلات');
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  }

  /* ---------- تنقل وربط ---------- */
  function switchSection(name) {
    S.section = name;
    document.querySelectorAll('#adminNav [data-section]').forEach((el) => {
      el.classList.toggle('on', el.dataset.section === name);
    });
    Object.keys(TITLES).forEach((key) => {
      $('sec' + key.charAt(0).toUpperCase() + key.slice(1)).classList.toggle('on', key === name);
    });
    $('adminTitle').textContent = TITLES[name];
    if (name === 'overview' && S.map) setTimeout(() => { S.map.invalidateSize(); renderMap(); }, 80);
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
    $('pricingForm').addEventListener('submit', savePricing);
    $('btnCreateCoupon').addEventListener('click', createCoupon);
    $('btnWalletCancel').addEventListener('click', () => $('walletModal').classList.remove('on'));
    $('walletModal').addEventListener('click', (e) => {
      if (e.target === $('walletModal')) $('walletModal').classList.remove('on');
    });
    $('btnWalletConfirm').addEventListener('click', confirmWalletAdjust);
  }
  function init() {
    bind();
    const saved = session.get('admin');
    if (saved && saved.token) {
      S.token = saved.token;
      enterApp();
    }
  }
  init();
})();
