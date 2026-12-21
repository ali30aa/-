'use strict';
/* وصلني — حساب المتجر: موافقة الطلبات أولاً، تحضير، قائمة وصور من الاستوديو */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtDateTime, icon, toast, api, session } = T;
  T.hydrateIcons();
  T.bindInstallGuide({
    appName: 'وصلني متجر', icon: '/icons/merchant-192.png',
    colorDesc: 'بنفسجية بحقيبة ذهبية', buttonSelector: '.install-merchant-btn',
  });

  /* v130: نغمة البيانو 11 المعتمدة لطلب التاجر الجديد داخل التطبيق أيضاً */
  const merchantRing = T.createAlertRingtone({
    notes: [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5], step: 0.2, interval: 2200,
  });
  const S = { token: null, merchant: null, sources: [], orders: [], sales: null, socket: null, seenPending: new Set(), itemCtx: null, sourceCtx: null, orderFilter: 'all', reportPeriod: 'week', report: null, reportLoading: false };
  T.installBackGuard(() => {
    const active = document.querySelector('[data-mtab].on');
    if (active && active.dataset.mtab !== 'dashboard') goTab('dashboard');
  });
  function goTab(tab) {
    const btn = document.querySelector(`[data-mtab="${tab}"]`);
    if (btn) btn.click();
  }

  async function login(ev) {
    ev.preventDefault();
    const err = $('merchantLoginError');
    err.classList.remove('on');
    const btn = $('btnMerchantLogin');
    btn.disabled = true;
    const btnLabel = btn.textContent;
    btn.textContent = 'جارٍ تسجيل الدخول…';
    try {
      const phone = $('merchantPhone').value.trim()
        .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
        .replace(/[\s-]/g, '');
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { role: 'merchant', phone, password: $('merchantPassword').value },
      });
      S.token = data.token;
      session.set('merchant', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
      await enterApp();
    } catch (e) {
      err.textContent = e.message;
      err.classList.add('on');
      toast(e.message);
      err.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } finally { btn.disabled = false; btn.textContent = btnLabel; }
  }
  function logout(callServer = true) {
    if (callServer && S.token) api('/api/auth/logout', { method: 'POST', token: S.token }).catch(() => {});
    session.clear('merchant');
    S.token = null; S.merchant = null; S.orders = []; S.sources = [];
    if (S.socket) { S.socket.disconnect(); S.socket = null; }
    $('merchantAppView').classList.add('hidden');
    $('merchantLoginView').classList.remove('hidden');
  }
  async function enterApp() {
    $('merchantLoginView').classList.add('hidden');
    $('merchantAppView').classList.remove('hidden');
    connectSocket();
    await loadAll();
  }
  async function loadAll() {
    try {
      const me = await T.verifyWithRetry('/api/merchant/me', S.token);
      if (me.token) { // استُعيدت من الكوكي
        S.token = me.token;
        session.set('merchant', { token: S.token, sessionExpiresAt: me.sessionExpiresAt || null });
      }
      const orders = await api('/api/merchant/orders', { token: S.token });
      S.merchant = me.merchant;
      S.sources = me.sources || [];
      S.orders = orders.orders || [];
      S.sales = orders.sales || (me.merchant && me.merchant.sales);
      renderAll();
    } catch (e) {
      if (e.status === 401 || e.status === 403) { toast(e.message); logout(false); }
      else toast('تعذّر الاتصال الآن — جلستك محفوظة، أعد المحاولة بعد لحظات');
    } finally { T.hideBootSplash(); }
  }
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      const live = $('merchantLive'); live.className = 'live-dot is-online'; live.innerHTML = '<i></i>متصل — الطلبات لحظية';
    });
    S.socket.on('disconnect', () => { const live = $('merchantLive'); live.className = 'live-dot is-offline'; live.innerHTML = '<i></i>انقطع الاتصال — إعادة محاولة'; });
    S.socket.on('order:new', (payload) => {
      const o = payload && payload.order;
      if (o && !S.seenPending.has(o.id)) {
        S.seenPending.add(o.id);
        merchantRing.start();
        showAlert(`طلب جديد بانتظار موافقتك من ${o.passengerName || 'زبون'} — المجموع ${fmt(o.total)}`);
      }
      loadAll();
    });
    let t = null;
    S.socket.on('order:update', () => { clearTimeout(t); t = setTimeout(loadAll, 400); });
    S.socket.on('merchant:account', () => loadAll());
    S.socket.on('notification:new', () => window.dispatchEvent(new Event('wassalni:notification')));
    T.onBanned(S.socket, logout);
  }
  function showAlert(msg) {
    const el = $('merchantAlert');
    el.innerHTML = `${icon('alert')}<span><b>طلب جديد!</b> ${esc(msg)}</span>
      <button class="ring-mute-btn" type="button" data-ring-mute>${icon('volume')}<span>كتم النغمة مؤقتاً</span></button>`;
    const muteBtn = el.querySelector('[data-ring-mute]');
    if (muteBtn) muteBtn.addEventListener('click', () => {
      const muted = merchantRing.toggleMute();
      muteBtn.querySelector('span:last-child').textContent = muted ? 'تشغيل النغمة' : 'كتم النغمة مؤقتاً';
    });
    el.classList.remove('hidden');
    clearTimeout(el._h);
    el._h = setTimeout(() => { if (!S.orders.some((o) => o.status === 'pending_merchant')) el.classList.add('hidden'); }, 12000);
  }

  function dayStart(offset = 0) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    return d.getTime() - offset * 86400000;
  }
  const orderAt = (o) => o.deliveredAt || o.updatedAt || o.createdAt || 0;
  function deliveredOrders() { return S.orders.filter((o) => o.status === 'delivered'); }
  function salesOnDay(offset) {
    const from = dayStart(offset); const to = from + 86400000;
    return deliveredOrders().filter((o) => orderAt(o) >= from && orderAt(o) < to)
      .reduce((sum, o) => sum + (o.subtotal || 0), 0);
  }
  function greeting() {
    const h = new Date().getHours();
    if (h < 5) return 'ليلة سعيدة،';
    if (h < 12) return 'صباح الخير،';
    if (h < 17) return 'نهارك سعيد،';
    return 'مساء الخير،';
  }

  function renderAll() {
    if (!S.merchant) return;
    const name = S.merchant.name || 'حساب المتجر';
    $('merchantName').textContent = name;
    $('merchantHello').textContent = greeting();
    $('merchantAvatar').textContent = (name.trim()[0] || 'و');
    $('merchantSourcesLine').textContent = (S.merchant.sources || [])
      .map((x) => x.name + (x.approvalStatus === 'pending' ? ' (بانتظار الموافقة)' : '')).join(' • ')
      || 'أنشئ متجرك أو مطعمك من تبويب «متجري»';
    const openCount = S.sources.filter((x) => x.isOpen !== false).length;
    $('merchantOpenChip').textContent = S.sources.length
      ? (openCount ? `${fmtNum(openCount)} من ${fmtNum(S.sources.length)} مفتوح لاستقبال الطلبات` : 'كل متاجرك مغلقة الآن')
      : '';
    const pending = S.orders.filter((o) => o.status === 'pending_merchant').length;
    if (!pending) merchantRing.stop();
    const pc = $('pendingCount');
    pc.textContent = fmtNum(pending);
    pc.classList.toggle('hidden', !pending);
    renderDashboard();
    renderOrders();
    renderSources();
    renderAccount();
  }

  /* v77: لوحة قيادة التاجر الحية — كل رقم من طلباته ومتاجره الحقيقية */
  function renderDashboard() {
    const wrap = $('merchantDashboard');
    if (!wrap) return;
    const sales = S.sales || {};
    const pending = S.orders.filter((o) => o.status === 'pending_merchant');
    const preparing = S.orders.filter((o) => ['accepted', 'preparing'].includes(o.status));
    const withDriver = S.orders.filter((o) => ['ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'].includes(o.status));
    const deliveredToday = deliveredOrders().filter((o) => orderAt(o) >= dayStart(0));
    const todaySales = sales.salesToday || 0;
    const yesterdaySales = salesOnDay(1);
    const avgOrder = deliveredToday.length ? Math.round(todaySales / deliveredToday.length) : 0;
    let deltaHtml = '';
    if (yesterdaySales > 0) {
      const pct = Math.round(((todaySales - yesterdaySales) / yesterdaySales) * 100);
      deltaHtml = `<span class="${pct >= 0 ? 'up' : 'down'}">${pct >= 0 ? '▲' : '▼'} ${fmtNum(Math.abs(pct))}% عن أمس</span>`;
    } else if (todaySales > 0) {
      deltaHtml = '<span class="up">أول مبيعاتك اليوم — بالتوفيق</span>';
    }
    /* رسم آخر 7 أيام من الطلبات المسلّمة الحقيقية */
    const days = [6, 5, 4, 3, 2, 1, 0].map((off) => ({
      off, value: off === 0 ? todaySales : salesOnDay(off),
      label: off === 0 ? 'اليوم' : new Date(dayStart(off)).toLocaleDateString('ar-IQ-u-nu-latn', { weekday: 'short' }),
    }));
    const maxDay = Math.max(...days.map((d) => d.value), 1);
    const chartHtml = days.some((d) => d.value > 0) ? `
      <div class="m-chart">${days.map((d) => `
        <div class="m-chart-col${d.off === 0 ? ' today' : ''}">
          <span class="m-chart-val">${d.value ? fmtNum(d.value) : ''}</span>
          <span class="m-chart-bar" style="height:${Math.max(4, Math.round((d.value / maxDay) * 78))}px"></span>
          <span class="m-chart-day">${esc(d.label)}</span>
        </div>`).join('')}
      </div>` : '<div class="m-empty-note">لا مبيعات مسلّمة في آخر 7 أيام بعد — أول طلب يصل زبونك سيظهر هنا.</div>';
    /* ما يحتاج انتباهك */
    const attn = [];
    if (pending.length) attn.push(['bag', `${fmtNum(pending.length)} طلب بانتظار موافقتك`, 'وافق أو ارفض قبل انتهاء المهلة', 'orders', 'pending']);
    S.sources.forEach((src) => {
      if (src.approvalStatus === 'pending') attn.push(['clock', `${src.name} بانتظار موافقة الإدارة`, 'جهّز قائمتك وصورك أثناء الانتظار', 'menu', null]);
      if (src.approvalStatus === 'rejected') attn.push(['alert', `${src.name} مرفوض من الإدارة`, src.approvalRejectReason || 'عدّل البيانات ليُعاد للمراجعة', 'menu', null]);
      if (src.isOpen === false && src.approvalStatus !== 'pending') attn.push(['power', `${src.name} مغلق الآن`, 'لن تصلك طلبات جديدة حتى تفتحه', 'menu', null]);
      const items = (src.type === 'restaurant' ? src.menu : src.products) || [];
      items.filter((i) => i.stock != null && i.stock <= 3 && i.available !== false).slice(0, 3)
        .forEach((i) => attn.push(['box', `مخزون منخفض: ${i.name}`, `بقي ${fmtNum(i.stock)} في ${src.name}`, 'menu', null]));
    });
    /* الأكثر مبيعاً من الطلبات المسلّمة */
    const itemAgg = new Map();
    deliveredOrders().forEach((o) => (o.items || []).forEach((i) => {
      const cur = itemAgg.get(i.name) || { name: i.name, qty: 0, revenue: 0 };
      cur.qty += i.qty || 1;
      cur.revenue += (i.price || 0) * (i.qty || 1);
      itemAgg.set(i.name, cur);
    }));
    const topItems = [...itemAgg.values()].sort((a, b) => b.qty - a.qty).slice(0, 5);
    const recent = S.orders.slice(0, 5);
    wrap.innerHTML = `
    <div class="m-dash">
      <div class="m-sales-hero">
        <div class="m-sales-lbl">${icon('cash')} مبيعات اليوم (أصناف مسلّمة)</div>
        <div class="m-sales-val num">${fmt(todaySales)}</div>
        <div class="m-sales-sub">
          ${deltaHtml}
          <span>${fmtNum(deliveredToday.length)} طلب مسلّم اليوم</span>
          ${avgOrder ? `<span>متوسط الطلب ${fmt(avgOrder)}</span>` : ''}
          <span>إجمالي المبيعات ${fmt(sales.salesTotal || 0)}</span>
        </div>
      </div>
      <div class="m-kpis">
        <button type="button" class="m-kpi${pending.length ? ' hot' : ''}" data-dash-go="orders" data-dash-filter="pending">
          <span class="m-kpi-ic">${icon('bag')}</span><b class="num">${fmtNum(pending.length)}</b><span>بانتظار موافقتك</span></button>
        <button type="button" class="m-kpi" data-dash-go="orders" data-dash-filter="preparing">
          <span class="m-kpi-ic">${icon('clock')}</span><b class="num">${fmtNum(preparing.length)}</b><span>قيد التحضير</span></button>
        <button type="button" class="m-kpi" data-dash-go="orders" data-dash-filter="driver">
          <span class="m-kpi-ic">${icon('bike')}</span><b class="num">${fmtNum(withDriver.length)}</b><span>جاهز / مع الدلفري</span></button>
        <button type="button" class="m-kpi" data-dash-go="orders" data-dash-filter="done">
          <span class="m-kpi-ic">${icon('check')}</span><b class="num">${fmtNum(sales.ordersDelivered || 0)}</b><span>طلبات مُسلّمة</span></button>
      </div>
      ${attn.length ? `<div class="m-panel m-attn">
        <div class="m-panel-head"><h3>${icon('alert')} يحتاج انتباهك</h3></div>
        ${attn.slice(0, 6).map(([ic, title, sub, tab, filter]) => `
          <button type="button" class="m-row" style="width:100%;text-align:start;background:none" data-dash-go="${tab}"${filter ? ` data-dash-filter="${filter}"` : ''}>
            <span class="m-row-ic">${icon(ic)}</span>
            <span class="m-row-main"><b>${esc(title)}</b><span>${esc(sub)}</span></span>
            <span class="m-row-end">${icon('back')}</span>
          </button>`).join('')}
      </div>` : ''}
      <div class="m-quick">
        <button type="button" data-dash-add-item><span class="m-q-ic m-q-violet">${icon('plus')}</span>إضافة صنف</button>
        <button type="button" data-dash-go="menu"><span class="m-q-ic m-q-gold">${icon('store')}</span>متجري وقائمتي</button>
        <button type="button" data-dash-go="expansions"><span class="m-q-ic m-q-pink">${icon('ticket')}</span>حجوزات وعروض</button>
        <button type="button" data-dash-go="account"><span class="m-q-ic m-q-teal">${icon('chart')}</span>تقارير وتسويات</button>
      </div>
      <div class="m-panel">
        <div class="m-panel-head"><h3>${icon('chart')} مبيعات آخر 7 أيام</h3><span class="m-panel-note">د.ع — أصناف مسلّمة</span></div>
        ${chartHtml}
      </div>
      <div class="m-panel">
        <div class="m-panel-head"><h3>${icon('star')} الأكثر مبيعاً عندك</h3></div>
        ${topItems.length ? topItems.map((i, idx) => `
          <div class="m-row">
            <span class="m-row-ic">${icon(idx === 0 ? 'star' : 'bag')}</span>
            <span class="m-row-main"><b>${esc(i.name)}</b><span>بيع ${fmtNum(i.qty)} مرة</span></span>
            ${i.revenue ? `<span class="m-row-end num">${fmt(i.revenue)}</span>` : ''}
          </div>`).join('')
          : '<div class="m-empty-note">لا أصناف مباعة بعد — بعد أول طلب مسلّم ستظهر هنا أصنافك الأقوى.</div>'}
      </div>
      <div class="m-panel">
        <div class="m-panel-head"><h3>${icon('history')} أحدث الطلبات</h3>
          <button type="button" class="mini-act" data-dash-go="orders">كل الطلبات</button></div>
        ${recent.length ? recent.map((o) => `
          <button type="button" class="m-row" style="width:100%;text-align:start;background:none" data-dash-go="orders">
            <span class="m-row-ic">${icon('bag')}</span>
            <span class="m-row-main"><b>${esc(o.sourceName || '')} — ${esc(o.passengerName || 'زبون')}</b>
            <span>${T.orderStatusLabel(o.status)} • ${fmtDateTime(o.createdAt)}</span></span>
            <span class="m-row-end num">${fmt(o.total)}</span>
          </button>`).join('')
          : '<div class="m-empty-note">لا طلبات بعد — طلبات زبائنك ستظهر هنا لحظياً مع تنبيه صوتي.</div>'}
      </div>
    </div>`;
    wrap.querySelectorAll('[data-dash-go]').forEach((el) => el.addEventListener('click', () => {
      if (el.dataset.dashFilter) S.orderFilter = el.dataset.dashFilter;
      goTab(el.dataset.dashGo);
      if (el.dataset.dashGo === 'orders') renderOrders();
    }));
    const addBtn = wrap.querySelector('[data-dash-add-item]');
    if (addBtn) addBtn.addEventListener('click', () => {
      const src = S.sources[0];
      if (src) openItemForm(src.type, src, null);
      else { goTab('menu'); toast('أنشئ متجرك أولاً ثم أضف أصنافك'); }
    });
  }

  function orderCard(o, history) {
    const items = o.items || [];
    const actions = [];
    if (o.status === 'pending_merchant') {
      actions.push(`<button class="btn merchant-cta btn-sm" type="button" data-m-accept="${esc(o.id)}">${icon('check')} موافقة على الطلب</button>`);
      actions.push(`<button class="btn btn-danger btn-sm" type="button" data-m-reject="${esc(o.id)}">${icon('x')} رفض</button>`);
    } else if (o.status === 'accepted') {
      actions.push(`<button class="btn merchant-cta btn-sm" type="button" data-m-status="preparing" data-id="${esc(o.id)}">${icon('clock')} بدء التحضير</button>`);
    } else if (o.status === 'preparing') {
      actions.push(`<button class="btn btn-yellow btn-sm" type="button" data-m-status="ready" data-id="${esc(o.id)}">${icon('check')} جاهز للاستلام</button>`);
    }
    return `<div class="merchant-order ${o.status === 'pending_merchant' ? 'is-pending' : ''} st-${esc(o.status)}">
      <div class="m-order-top">
        <span class="m-order-store">${esc(o.sourceName || '')}</span>
        <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span>
        <span class="m-order-total num">${fmt(o.total)}</span>
      </div>
      <div class="m-order-time num">${fmtDateTime(o.createdAt)}</div>
      <div class="m-order-items">
        ${items.map((i) => `<span class="m-item-chip"><span class="m-qty num">${fmtNum(i.qty || 1)}×</span>${esc(i.name)}${i.note ? ` <small>(${esc(i.note)})</small>` : ''}</span>`).join('')}
      </div>
      <div class="m-order-meta">
        الزبون: <b>${esc(o.passengerName || '—')}</b>${o.phone ? ` • <a href="tel:${esc(o.phone)}" class="num">${esc(o.phone)}</a>` : ''}<br>
        العنوان: ${esc(o.deliveryAddress || '—')}${o.note ? `<br>ملاحظة: ${esc(o.note)}` : ''}<br>
        ${o.itemsDiscount ? `الأصناف قبل خصوماتك ${fmt(o.subtotalBeforeDiscount)} − خصومات الأصناف ${fmt(o.itemsDiscount)} = ` : ''}الأصناف ${fmt(o.subtotal)} + ${o.priceIncludesDelivery
          ? 'التوصيل مشمول في أسعارك (لا يدفع الزبون رسماً إضافياً)'
          : `توصيل ${fmt(o.deliveryFee)}`} = <b>${fmt(o.total)}</b>
        • الدفع: ${T.paymentLabel(o.payment)}${o.payment === 'cash' ? ' عند الاستلام' : ''}
        ${o.driverName ? `<br>سائق الدلفري: <b>${esc(o.driverName)}</b>` : ''}
        ${o.cancelReason ? `<br><span class="muted">${esc(o.cancelReason)}</span>` : ''}
      </div>
      ${o.status === 'pending_merchant' && o.approvalDeadline
        ? `<span class="m-deadline">${icon('clock')} وافق قبل ${esc(new Date(o.approvalDeadline).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' }))} وإلا أُلغي الطلب تلقائياً</span>` : ''}
      ${actions.length && !history ? `<div class="merchant-order-actions">${actions.join('')}</div>` : ''}
    </div>`;
  }
  const ORDER_FILTERS = [
    ['all', 'الكل', () => true],
    ['pending', 'بانتظار الموافقة', (o) => o.status === 'pending_merchant'],
    ['preparing', 'قيد التحضير', (o) => ['accepted', 'preparing'].includes(o.status)],
    ['driver', 'جاهز / مع الدلفري', (o) => ['ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'].includes(o.status)],
    ['done', 'منتهية', (o) => !T.ORDER_ACTIVE.includes(o.status)],
  ];
  function renderOrders() {
    const filtersEl = $('merchantOrderFilters');
    if (filtersEl) {
      filtersEl.innerHTML = ORDER_FILTERS.map(([key, label, fn]) => `
        <button type="button" role="tab" data-m-filter="${key}" class="${S.orderFilter === key ? 'on' : ''}">
          ${label}<span class="m-f-count num">${fmtNum(S.orders.filter(fn).length)}</span>
        </button>`).join('');
      filtersEl.querySelectorAll('[data-m-filter]').forEach((el) => el.addEventListener('click', () => {
        S.orderFilter = el.dataset.mFilter;
        renderOrders();
      }));
    }
    const activeFn = (ORDER_FILTERS.find(([k]) => k === S.orderFilter) || ORDER_FILTERS[0])[2];
    const list = S.orders.filter(activeFn);
    const isDone = S.orderFilter === 'done';
    $('merchantOrders').innerHTML = list.slice(0, isDone ? 30 : 100).map((o) => orderCard(o, isDone)).join('');
    const emptyTexts = {
      all: ['bag', 'لا طلبات بعد', 'طلبات زبائن مطعمك/متجرك ستظهر هنا لحظياً مع تنبيه صوتي لتوافق عليها.'],
      pending: ['check', 'لا طلبات بانتظار موافقتك', 'كل طلب جديد سيظهر هنا فوراً مع نغمة تنبيه.'],
      preparing: ['clock', 'لا طلبات قيد التحضير', 'بعد موافقتك على طلب وبدء تحضيره سيظهر هنا.'],
      driver: ['bike', 'لا طلبات جاهزة أو مع الدلفري', 'عندما تعلّم طلباً جاهزاً سيُعرض على سائقي الدلفري ويظهر هنا.'],
      done: ['history', 'لا طلبات منتهية بعد', 'الطلبات المُسلّمة والملغاة ستظهر هنا.'],
    };
    const [eIcon, eTitle, eSub] = emptyTexts[S.orderFilter] || emptyTexts.all;
    $('merchantOrdersEmpty').innerHTML = list.length ? '' : T.emptyState(eIcon, eTitle, eSub);
    $('merchantOrders').querySelectorAll('[data-m-accept]').forEach((el) =>
      el.addEventListener('click', () => decide(el.dataset.mAccept, 'accept', el)));
    $('merchantOrders').querySelectorAll('[data-m-reject]').forEach((el) =>
      el.addEventListener('click', async () => {
        const reason = await T.promptDialog('سبب رفض الطلب (يصل الزبون):', '');
        if (reason === null) return;
        if (!reason.trim()) { toast('اذكر سبب الرفض'); return; }
        decide(el.dataset.mReject, 'reject', el, reason.trim());
      }));
    $('merchantOrders').querySelectorAll('[data-m-status]').forEach((el) =>
      el.addEventListener('click', async () => {
        el.disabled = true;
        try {
          await api(`/api/merchant/orders/${encodeURIComponent(el.dataset.id)}/status`,
            { method: 'POST', body: { status: el.dataset.mStatus }, token: S.token });
          toast(el.dataset.mStatus === 'ready' ? 'الطلب جاهز — يُعرض الآن على سائقي الدلفري' : 'بدأ تحضير الطلب');
          loadAll();
        } catch (e) { toast(e.message); el.disabled = false; }
      }));
  }
  async function decide(orderId, decision, btn, reason) {
    btn.disabled = true;
    try {
      await api(`/api/merchant/orders/${encodeURIComponent(orderId)}/${decision}`,
        { method: 'POST', body: reason ? { reason } : {}, token: S.token });
      toast(decision === 'accept' ? 'وافقت على الطلب — ابدأ التحضير' : 'رفضت الطلب وأُبلغ الزبون');
      loadAll();
    } catch (e) { toast(e.message); btn.disabled = false; }
  }

  function approvalBadge(src) {
    if (src.approvalStatus === 'pending') {
      return '<span class="approval-badge">بانتظار موافقة الإدارة — جهّز قائمتك وصورك الآن</span>';
    }
    if (src.approvalStatus === 'rejected') {
      return `<span class="approval-badge rejected">مرفوض من الإدارة${src.approvalRejectReason ? ': ' + esc(src.approvalRejectReason) : ''} — عدّل البيانات ليُعاد للمراجعة</span>`;
    }
    if (src.active === false) return '<span class="approval-badge rejected">معتمد لكنه غير مفعّل من الإدارة — منتجاتك لن تظهر للزبون حتى تفعّله الإدارة</span>';
    return '<span class="approval-badge ok">معتمد ويظهر للزبائن — منتجاتك المتوفرة تظهر فوراً</span>';
  }
  function renderSources() {
    const wrap = $('merchantSources');
    const createCard = `<div class="card merchant-card">
      <div class="entity-head"><h3>${icon('store')} متاجري ومطاعمي</h3>
        <button class="btn btn-yellow btn-sm" type="button" id="btnMerchantCreateSource">${icon('plus')} + إنشاء متجر / مطعم</button>
      </div>
      <p class="small muted" style="line-height:1.8">أنشئ متجرك بنفسك: الاسم والنوع والعنوان والموقع والصورة وساعات العمل وصفحة إنستغرام.
      يُربط بحسابك فوراً، ويظهر للزبائن بعد موافقة الإدارة — وبانتظارها جهّز قائمتك وأسعارك وصورك.</p>
    </div>`;
    if (!S.sources.length) {
      wrap.innerHTML = createCard + `<div class="card merchant-card">${T.emptyState('store', 'لا متجر في حسابك بعد',
        'اضغط «+ إنشاء متجر / مطعم» وأضف بياناته، ثم أضف أطباقك أو منتجاتك بصورها من الاستوديو.')}</div>`;
      $('btnMerchantCreateSource').addEventListener('click', () => openSourceForm(null));
      return;
    }
    const allItems = S.sources.flatMap((src) => (src.type === 'restaurant' ? src.menu : src.products) || []);
    const summaryHtml = `<div class="m-kpis" style="margin-bottom:13px">
      <div class="m-kpi"><span class="m-kpi-ic">${icon('store')}</span><b class="num">${fmtNum(S.sources.length)}</b><span>متاجري ومطاعمي</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('list')}</span><b class="num">${fmtNum(allItems.length)}</b><span>كل الأصناف</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('check')}</span><b class="num">${fmtNum(allItems.filter((i) => i.available !== false).length)}</b><span>متوفر للطلب</span></div>
      <div class="m-kpi"><span class="m-kpi-ic">${icon('ticket')}</span><b class="num">${fmtNum(allItems.filter((i) => i.discountType && i.discountValue).length)}</b><span>عليه خصم</span></div>
    </div>`;
    wrap.innerHTML = summaryHtml + createCard + S.sources.map((src) => {
      const isRest = src.type === 'restaurant';
      const items = (isRest ? src.menu : src.products) || [];
      return `<div class="card merchant-card">
        <div class="entity-head">
          <h3>${T.thumbHtml(src.imageUrl, isRest ? 'food' : 'store', 'thumb-sm')} ${esc(src.name || '')}</h3>
          <span class="open-badge ${src.isOpen !== false ? '' : 'closed'}"><i></i>${src.isOpen !== false ? 'مفتوح الآن' : 'مغلق الآن'}</span>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          ${approvalBadge(src)}
          ${src.priceIncludesDelivery ? '<span class="incl-badge">أسعارك تشمل التوصيل</span>' : '<span class="incl-badge">التوصيل يُضاف عند الطلب</span>'}
          ${src.instagram ? `<a class="ig-btn" href="${esc(src.instagramUrl || ('https://www.instagram.com/' + src.instagram + '/'))}" target="_blank" rel="noopener">${icon('instagram')}@${esc(src.instagram)}</a>` : ''}
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn ${src.isOpen !== false ? 'btn-danger' : 'btn-primary'} btn-sm" type="button"
            data-m-open="${esc(src.type)}:${esc(src.id)}" data-open="${src.isOpen !== false ? '0' : '1'}">
            ${icon('power')} ${src.isOpen !== false ? 'إغلاق استقبال الطلبات' : 'فتح استقبال الطلبات'}</button>
          <button class="btn btn-yellow btn-sm" type="button" data-m-add-item="${esc(src.type)}:${esc(src.id)}">
            ${icon('plus')} + إضافة ${isRest ? 'طبق' : 'منتج'}</button>
          <button class="btn btn-outline btn-sm" type="button" data-m-edit-source="${esc(src.type)}:${esc(src.id)}">
            ${icon('edit')} تعديل بيانات المتجر</button>
        </div>
        <div>${items.map((i) => `
          <div class="list-row merchant-item-row" style="cursor:default">
            ${T.thumbHtml(i.imageUrl, isRest ? 'food' : 'box', 'thumb-sm')}
            <span class="row-main merchant-item-main">
              <span class="row-title">${esc(i.name || '')}</span>
              ${[i.category, i.description, i.unit].filter(Boolean).length
                ? `<span class="row-sub">${esc([i.category, i.description, i.unit].filter(Boolean).join(' • '))}</span>` : ''}
              <span class="merchant-item-price">${T.itemPriceHtml(i)}${src.priceIncludesDelivery ? ' <span class="small muted">شامل التوصيل</span>' : ''}</span>
              <span class="merchant-item-avail">
                <button class="avail-switch ${i.available !== false ? 'on' : ''}" type="button"
                  data-m-avail="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}" data-avail="${i.available !== false ? '0' : '1'}"
                  aria-pressed="${i.available !== false}" title="زر التوفر: فعّله ليُطلب الصنف أو أطفئه">
                  <span class="as-track"><span class="as-knob"></span></span>${i.available !== false ? 'متوفر' : 'غير متوفر'}
                </button>
              </span>
            </span>
            <span class="row-actions merchant-item-actions">
              <button class="mini-act" type="button" data-m-edit-item="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}">${icon('edit')}تعديل والصورة</button>
              <button class="mini-act danger" type="button" data-m-del-item="${esc(src.type)}:${esc(src.id)}:${esc(i.id)}">${icon('trash')}حذف</button>
            </span>
          </div>`).join('') || T.emptyState(isRest ? 'food' : 'box', 'القائمة فارغة', 'أضف أول صنف بصورته من الاستوديو وسعره.')}
        </div>
      </div>`;
    }).join('');
    wrap.querySelectorAll('[data-m-open]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id] = el.dataset.mOpen.split(':');
      el.disabled = true;
      try {
        await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/open`,
          { method: 'PUT', body: { isOpen: el.dataset.open === '1' }, token: S.token });
        toast(el.dataset.open === '1' ? 'فُتح استقبال الطلبات' : 'أُغلق استقبال الطلبات');
        loadAll();
      } catch (e) { toast(e.message); el.disabled = false; }
    }));
    const createBtn = $('btnMerchantCreateSource');
    if (createBtn) createBtn.addEventListener('click', () => openSourceForm(null));
    wrap.querySelectorAll('[data-m-edit-source]').forEach((el) => el.addEventListener('click', () => {
      const [type, id] = el.dataset.mEditSource.split(':');
      openSourceForm(S.sources.find((x) => x.id === id && x.type === type));
    }));
    wrap.querySelectorAll('[data-m-avail]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id, itemId] = el.dataset.mAvail.split(':');
      const available = el.dataset.avail === '1';
      el.disabled = true;
      try {
        const data = await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}/available`,
          { method: 'PUT', body: { available }, token: S.token });
        toast(data.message || (available ? 'فُعّل الصنف — صار متوفراً ويمكن للزبون طلبه' : 'أُطفئ الصنف — يظهر للزبون غير متوفر ولا يُطلب'), 7000);
        loadAll();
      } catch (e) { toast(e.message); el.disabled = false; }
    }));
    wrap.querySelectorAll('[data-m-add-item]').forEach((el) => el.addEventListener('click', () => {
      const [type, id] = el.dataset.mAddItem.split(':');
      openItemForm(type, S.sources.find((x) => x.id === id), null);
    }));
    wrap.querySelectorAll('[data-m-edit-item]').forEach((el) => el.addEventListener('click', () => {
      const [type, id, itemId] = el.dataset.mEditItem.split(':');
      const src = S.sources.find((x) => x.id === id);
      const items = (type === 'restaurant' ? src.menu : src.products) || [];
      openItemForm(type, src, items.find((x) => x.id === itemId));
    }));
    wrap.querySelectorAll('[data-m-del-item]').forEach((el) => el.addEventListener('click', async () => {
      const [type, id, itemId] = el.dataset.mDelItem.split(':');
      if (!await T.confirmDialog('حذف هذا الصنف من قائمتك؟')) return;
      try {
        await api(`/api/merchant/sources/${type}/${encodeURIComponent(id)}/items/${encodeURIComponent(itemId)}`,
          { method: 'DELETE', token: S.token });
        toast('حُذف الصنف');
        loadAll();
      } catch (e) { toast(e.message); }
    }));
  }

  function openItemForm(type, src, item) {
    if (!src) return;
    const isRest = type === 'restaurant';
    const edit = Boolean(item);
    S.itemCtx = { type, src, item };
    $('merchantItemTitle').textContent = edit ? `تعديل ${item.name || ''}` : (isRest ? '+ إضافة طبق' : '+ إضافة منتج');
    $('merchantItemSub').textContent = `في ${src.name || ''} — الصورة من الاستوديو مباشرة`;
    $('merchantItemError').classList.remove('on');
    const v = item || { available: true };
    $('merchantItemFields').innerHTML = `
      <div class="field"><label>اسم ${isRest ? 'الطبق' : 'المنتج'} *</label>
        <input class="input" data-mf="name" value="${esc(v.name || '')}" required></div>
      <div class="field"><label>القسم</label>
        <input class="input" data-mf="category" value="${esc(v.category || '')}" placeholder="مثال: ${isRest ? 'مشويات' : 'ألبان'}"></div>
      <div class="field span-2"><label>وصف</label>
        <textarea class="input" data-mf="description">${esc(v.description || '')}</textarea></div>
      <div class="field"><label>السعر الذي تحدده أنت (د.ع) *</label>
        <input class="input num" data-mf="price" type="number" min="0" step="250" value="${v.price ?? ''}" required>
        <span class="small muted">${src.priceIncludesDelivery
          ? 'أسعار متجرك تشمل التوصيل — لن يُضاف أي رسم توصيل على الزبون'
          : 'التوصيل يُضاف على الزبون عند الطلب فوق هذا السعر'}</span></div>
      <div class="field"><label>خصم على هذا ${isRest ? 'الطبق' : 'المنتج'} (اختياري)</label>
        <select class="input" data-mf="discountType">
          <option value="" ${!v.discountType ? 'selected' : ''}>بدون خصم</option>
          <option value="percent" ${v.discountType === 'percent' ? 'selected' : ''}>نسبة مئوية %</option>
          <option value="amount" ${v.discountType === 'amount' ? 'selected' : ''}>مبلغ ثابت (د.ع)</option>
        </select></div>
      <div class="field"><label>قيمة الخصم</label>
        <input class="input num" data-mf="discountValue" type="number" min="0" step="any"
          value="${v.discountValue ? esc(v.discountValue) : ''}" placeholder="مثال: 20 أو 2000">
        <span class="small discount-preview" data-discount-preview></span></div>
      ${isRest ? '' : `<div class="field"><label>الوحدة</label>
        <input class="input" data-mf="unit" value="${esc(v.unit || '')}" placeholder="كغم / علبة / لتر"></div>
      <div class="field"><label>المخزون</label>
        <input class="input num" data-mf="stock" type="number" min="0" step="1" value="${v.stock ?? ''}" placeholder="فارغ = غير محدود"></div>`}
      ${T.imageFieldHtml('imageUrl', isRest ? 'صورة الطبق' : 'صورة المنتج', v.imageUrl || '')}
      <div class="field"><label>حلال (حسب تأكيدك أنت)</label>
        <select class="input" data-mf="halal"><option value="" ${v.halal == null ? 'selected' : ''}>غير محدد</option><option value="true" ${v.halal === true ? 'selected' : ''}>حلال</option><option value="false" ${v.halal === false ? 'selected' : ''}>غير حلال</option></select></div>
      <div class="field"><label>نباتي</label>
        <select class="input" data-mf="vegetarian"><option value="" ${v.vegetarian == null ? 'selected' : ''}>غير محدد</option><option value="true" ${v.vegetarian === true ? 'selected' : ''}>نباتي</option><option value="false" ${v.vegetarian === false ? 'selected' : ''}>غير نباتي</option></select></div>
      <div class="field"><label>السعرات (اختيارية)</label>
        <input class="input num" data-mf="calories" type="number" min="0" value="${v.calories ?? ''}" placeholder="اتركها فارغة إن لم تعرفها"></div>
      <div class="field"><label>مسببات حساسية</label>
        <input class="input" data-mf="allergens" value="${esc((v.allergens || []).join(','))}" placeholder="gluten,milk,egg,peanut,nuts,soy,fish,shellfish,sesame"></div>
      <label class="check-row"><input type="checkbox" data-mf="available" ${v.available !== false ? 'checked' : ''}>متوفر للطلب الآن</label>`;
    T.bindImageFields($('merchantItemFields'), () => S.token);
    const updDiscountPreview = () => {
      const f = $('merchantItemFields');
      const price = Number(f.querySelector('[data-mf="price"]').value) || 0;
      const type = f.querySelector('[data-mf="discountType"]').value || null;
      const value = Number(f.querySelector('[data-mf="discountValue"]').value) || 0;
      const box = f.querySelector('[data-discount-preview]');
      if (!type || !value || !price) { box.textContent = type ? 'أدخل قيمة الخصم لترى السعر بعد الخصم' : ''; return; }
      const d = T.itemPricing({ price, discountType: type, discountValue: value });
      box.textContent = d.finalPrice > 0 && d.hasDiscount
        ? `يراه الزبون: ${fmt(d.finalPrice)} بدل ${fmt(d.originalPrice)} (خصم ${fmtNum(d.discountPercent)}%)`
        : 'الخصم أكبر من السعر — قلّل قيمته';
    };
    $('merchantItemFields').querySelectorAll('[data-mf="price"],[data-mf="discountType"],[data-mf="discountValue"]')
      .forEach((el) => el.addEventListener('input', updDiscountPreview));
    updDiscountPreview();
    $('merchantItemModal').classList.add('on');
  }
  async function submitItemForm(ev) {
    ev.preventDefault();
    if (!S.itemCtx) return;
    const { type, src, item } = S.itemCtx;
    const get = (k) => {
      const el = $('merchantItemFields').querySelector(`[data-mf="${k}"]`);
      return el ? el.value.trim() : undefined;
    };
    const body = {
      name: get('name'), category: get('category'), description: get('description'),
      price: Number(get('price')),
      discountType: get('discountType') || null,
      discountValue: get('discountType') ? Number(get('discountValue')) : 0,
      imageUrl: $('merchantItemFields').querySelector('[data-ef="imageUrl"]').value,
      available: $('merchantItemFields').querySelector('[data-mf="available"]').checked,
      halal: get('halal') === '' ? null : get('halal') === 'true',
      vegetarian: get('vegetarian') === '' ? null : get('vegetarian') === 'true',
      calories: get('calories') === '' ? null : Number(get('calories')),
      allergens: get('allergens') ? get('allergens').split(',').map((x) => x.trim()).filter(Boolean) : [],
    };
    if (type !== 'restaurant') {
      body.unit = get('unit');
      body.stock = get('stock') === '' ? null : Number(get('stock'));
    }
    const btn = $('btnMerchantItemSave');
    btn.disabled = true;
    try {
      const base = `/api/merchant/sources/${type}/${encodeURIComponent(src.id)}/items`;
      const data = item
        ? await api(`${base}/${encodeURIComponent(item.id)}`, { method: 'PUT', body, token: S.token })
        : await api(base, { method: 'POST', body, token: S.token });
      toast(data.message || (item ? 'حُفظت التعديلات' : 'أُضيف الصنف بصورته'), 7000);
      $('merchantItemModal').classList.remove('on');
      S.itemCtx = null;
      loadAll();
    } catch (e) {
      const err = $('merchantItemError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  /* إنشاء/تعديل متجر التاجر بنفسه */
  function openSourceForm(src) {
    const edit = Boolean(src);
    S.sourceCtx = { src };
    $('merchantSourceTitle').textContent = edit ? `تعديل ${src.name || 'المتجر'}` : '+ إنشاء متجر / مطعم جديد';
    $('merchantSourceSub').textContent = edit
      ? 'عدّل بيانات متجرك وصورته وإنستغرام وخيار التوصيل — تنعكس فوراً عند الزبون.'
      : 'يُربط بحسابك تلقائياً ويظهر للزبائن بعد موافقة الإدارة. جهّز قائمتك أثناء الانتظار.';
    $('merchantSourceError').classList.remove('on');
    const v = src || { isOpen: true, priceIncludesDelivery: false };
    const typeVal = edit ? (src.type === 'restaurant' ? 'restaurant'
      : src.shopKind === 'حلويات' ? 'sweets' : (src.shopKind === 'خضروات' || src.shopKind === 'خضار') ? 'vegetables'
      : src.shopKind === 'صيدلية' ? 'pharmacy'
      : (src.shopKind ? 'other' : 'market')) : 'restaurant';
    $('merchantSourceFields').innerHTML = `
      ${edit ? '' : `<div class="field"><label>نوع المتجر *</label>
        <select class="input" data-sf="type">
          <option value="restaurant" ${typeVal === 'restaurant' ? 'selected' : ''}>مطعم</option>
          <option value="market" ${typeVal === 'market' ? 'selected' : ''}>سوبر ماركت</option>
          <option value="sweets" ${typeVal === 'sweets' ? 'selected' : ''}>حلويات</option>
          <option value="vegetables" ${typeVal === 'vegetables' ? 'selected' : ''}>خضروات</option>
          <option value="pharmacy" ${typeVal === 'pharmacy' ? 'selected' : ''}>صيدلية</option>
          <option value="other" ${typeVal === 'other' ? 'selected' : ''}>غيره</option>
        </select></div>
      <div class="field"><label>نوع النشاط إن اخترت «غيره»</label>
        <input class="input" data-sf="shopKind" value="${esc(v.shopKind || '')}" placeholder="مثال: مكتبة"></div>`}
      ${edit && src.type !== 'restaurant' ? `<div class="field"><label>قسم المحل عند الزبون</label>
        <select class="input" data-sf="shopKind">
          <option value="" ${!v.shopKind ? 'selected' : ''}>سوبر ماركت</option>
          <option value="حلويات" ${v.shopKind === 'حلويات' ? 'selected' : ''}>حلويات</option>
          <option value="خضروات" ${(v.shopKind === 'خضروات' || v.shopKind === 'خضار') ? 'selected' : ''}>خضروات</option>
          <option value="صيدلية" ${v.shopKind === 'صيدلية' ? 'selected' : ''}>صيدلية</option>
          ${v.shopKind && !['حلويات', 'خضروات', 'خضار', 'صيدلية'].includes(v.shopKind)
            ? `<option value="${esc(v.shopKind)}" selected>${esc(v.shopKind)}</option>` : ''}
        </select></div>` : ''}
      <div class="field"><label>اسم المتجر / المطعم *</label>
        <input class="input" data-sf="name" value="${esc(v.name || '')}" required></div>
      <div class="field"><label>التصنيف</label>
        <input class="input" data-sf="category" value="${esc(v.category || '')}" placeholder="مثال: مشويات / مواد غذائية"></div>
      <div class="field span-2"><label>وصف يظهر للزبائن</label>
        <textarea class="input" data-sf="description">${esc(v.description || '')}</textarea></div>
      <div class="field span-2"><label>العنوان</label>
        <input class="input" data-sf="address" value="${esc(v.address || '')}" placeholder="الحي، الشارع، أقرب نقطة دالة"></div>
      <div class="field"><label>خط العرض (lat)</label>
        <input class="input num ltr" data-sf="lat" type="number" step="any" value="${v.lat ?? ''}"></div>
      <div class="field"><label>خط الطول (lng)</label>
        <input class="input num ltr" data-sf="lng" type="number" step="any" value="${v.lng ?? ''}"></div>
      <div class="field span-2">
        <button class="btn btn-outline btn-sm" type="button" id="btnSourceMyLocation">${icon('target')} تحديد موقعي الحالي كموقع المتجر</button>
        <span class="small muted">قف عند متجرك واضغط الزر ليُحفظ موقعه على الخريطة بدقة للدلفري والزبون.</span>
      </div>
      ${T.imageFieldHtml('imageUrl', 'صورة المتجر / المطعم', v.imageUrl || '')}
      <div class="field"><label>وقت الفتح</label>
        <input class="input" data-sf="openTime" type="time" value="${esc(v.openTime || '')}"></div>
      <div class="field"><label>وقت الإغلاق</label>
        <input class="input" data-sf="closeTime" type="time" value="${esc(v.closeTime || '')}"></div>
      <div class="field"><label>الحد الأدنى للطلب (د.ع)</label>
        <input class="input num" data-sf="minOrder" type="number" min="0" step="250" value="${v.minOrder ?? 0}"></div>
      <div class="field"><label>رسم توصيل خاص (اختياري)</label>
        <input class="input num" data-sf="deliveryFee" type="number" min="0" step="250" value="${v.deliveryFee ?? ''}" placeholder="فارغ = تسعيرة وصلني العامة"></div>
      <div class="field span-2"><label>صفحة إنستغرام</label>
        <input class="input ltr" data-sf="instagram" value="${esc(v.instagram ? '@' + v.instagram : '')}" placeholder="@my.restaurant أو رابط الصفحة">
        <span class="small muted">يظهر زر إنستغرام أنيق في صفحة متجرك عند الزبون يفتح صفحتك.</span></div>
      <label class="check-row span-2"><input type="checkbox" data-sf="priceIncludesDelivery" ${v.priceIncludesDelivery ? 'checked' : ''}>
        أسعاري تشمل التوصيل (لا يُضاف أي رسم توصيل على الزبون، وتتحمّله أنت من أسعارك)</label>
      <label class="check-row"><input type="checkbox" data-sf="isOpen" ${v.isOpen !== false ? 'checked' : ''}>مفتوح لاستقبال الطلبات</label>`;
    T.bindImageFields($('merchantSourceFields'), () => S.token);
    const locBtn = $('btnSourceMyLocation');
    if (locBtn) locBtn.addEventListener('click', () => {
      if (!navigator.geolocation) { toast('جهازك لا يدعم تحديد الموقع'); return; }
      locBtn.disabled = true;
      navigator.geolocation.getCurrentPosition((pos) => {
        $('merchantSourceFields').querySelector('[data-sf="lat"]').value = pos.coords.latitude.toFixed(6);
        $('merchantSourceFields').querySelector('[data-sf="lng"]').value = pos.coords.longitude.toFixed(6);
        toast('حُدد موقع المتجر من موقعك الحالي');
        locBtn.disabled = false;
      }, () => { toast('تعذّر تحديد الموقع — فعّل إذن الموقع أو أدخل الإحداثيات يدوياً'); locBtn.disabled = false; },
      { enableHighAccuracy: true, timeout: 12000 });
    });
    $('merchantSourceModal').classList.add('on');
  }
  async function submitSourceForm(ev) {
    ev.preventDefault();
    if (!S.sourceCtx) return;
    const src = S.sourceCtx.src;
    const get = (k) => {
      const el = $('merchantSourceFields').querySelector(`[data-sf="${k}"]`);
      return el ? el.value.trim() : undefined;
    };
    const body = {
      name: get('name'), category: get('category'), description: get('description'),
      address: get('address'), shopKind: get('shopKind'),
      lat: get('lat') === '' || get('lat') === undefined ? null : Number(get('lat')),
      lng: get('lng') === '' || get('lng') === undefined ? null : Number(get('lng')),
      imageUrl: $('merchantSourceFields').querySelector('[data-ef="imageUrl"]').value,
      openTime: get('openTime'), closeTime: get('closeTime'),
      minOrder: Number(get('minOrder') || 0),
      deliveryFee: get('deliveryFee') === '' || get('deliveryFee') === undefined ? null : Number(get('deliveryFee')),
      instagram: get('instagram'),
      priceIncludesDelivery: $('merchantSourceFields').querySelector('[data-sf="priceIncludesDelivery"]').checked,
      isOpen: $('merchantSourceFields').querySelector('[data-sf="isOpen"]').checked,
    };
    if (!src) body.type = get('type');
    const btn = $('btnMerchantSourceSave');
    btn.disabled = true;
    try {
      if (src) {
        await api(`/api/merchant/sources/${src.type}/${encodeURIComponent(src.id)}`,
          { method: 'PUT', body, token: S.token });
        toast('حُفظت بيانات متجرك وانعكست عند الزبون');
      } else {
        const data = await api('/api/merchant/sources', { method: 'POST', body, token: S.token });
        toast(data.message || 'أُنشئ متجرك بانتظار موافقة الإدارة');
      }
      $('merchantSourceModal').classList.remove('on');
      S.sourceCtx = null;
      loadAll();
    } catch (e) {
      const err = $('merchantSourceError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  async function loadReport() {
    if (S.reportLoading || !S.token) return;
    S.reportLoading = true;
    try {
      S.report = await api(`/api/merchant/report?period=${encodeURIComponent(S.reportPeriod)}`, { token: S.token });
    } catch { S.report = null; }
    S.reportLoading = false;
    renderReport();
  }
  function renderReport() {
    const wrap = $('merchantReport');
    if (!wrap) return;
    const periods = [['day', 'اليوم'], ['week', 'آخر 7 أيام']];
    const head = `<div class="card merchant-card">
      <h3>${icon('chart')} تقاريري وتسوياتي</h3>
      <div class="m-report-periods" style="margin-top:12px">
        ${periods.map(([k, lbl]) => `<button type="button" data-m-period="${k}" class="${S.reportPeriod === k ? 'on' : ''}">${lbl}</button>`).join('')}
      </div>`;
    if (!S.report) {
      wrap.innerHTML = head + '<div class="m-empty-note">جارٍ تحميل تقريرك…</div></div>';
    } else {
      const st = S.report.statement || {};
      const settlements = S.report.settlements || [];
      wrap.innerHTML = head + `
      <div class="m-stat-grid">
        <div class="m-stat gold"><span>مبيعات الفترة (أصناف مسلّمة)</span><b class="num">${fmt(st.sales || 0)}</b></div>
        <div class="m-stat"><span>طلبات مسلّمة بالفترة</span><b class="num">${fmtNum(st.orders || 0)}</b></div>
        <div class="m-stat"><span>مبيعات نقدية</span><b class="num">${fmt(st.cashSales || 0)}</b></div>
        <div class="m-stat"><span>مبيعات إلكترونية</span><b class="num">${fmt(st.electronicSales || 0)}</b></div>
        <div class="m-stat"><span>خصومات أصنافك بالفترة</span><b class="num">${fmt(st.itemDiscounts || 0)}</b></div>
        <div class="m-stat"><span>رسوم توصيل بالفترة</span><b class="num">${fmt(st.deliveryFees || 0)}</b></div>
        <div class="m-stat gold"><span>المستحق لك الآن (لم يُسوَّ بعد)</span><b class="num">${fmt(st.outstanding || 0)}</b></div>
        <div class="m-stat"><span>سُوّي لك حتى الآن</span><b class="num">${fmt(st.settlementsPaidTotal || 0)}</b></div>
      </div>
      <h3 style="margin-top:18px">${icon('wallet')} آخر التسويات المستلمة</h3>
      ${settlements.length ? settlements.slice(0, 10).map((x) => `
        <div class="m-settle-row">
          <span class="m-row-ic" style="width:40px;height:40px;flex:none;border-radius:13px;display:grid;place-items:center;background:var(--m-soft);color:var(--m-violet)">${icon('cash')}</span>
          <span class="m-row-main"><b class="num">${fmt(x.amount)}</b>
          <span>${fmtDateTime(x.paidAt)}${x.note ? ' • ' + esc(x.note) : ''}</span></span>
        </div>`).join('')
        : '<div class="m-empty-note">لا تسويات مستلمة بعد — عندما تسوّي الإدارة مستحقاتك ستظهر هنا بتاريخها ومبلغها.</div>'}
    </div>`;
    }
    wrap.querySelectorAll('[data-m-period]').forEach((el) => el.addEventListener('click', () => {
      if (S.reportPeriod === el.dataset.mPeriod) return;
      S.reportPeriod = el.dataset.mPeriod;
      S.report = null;
      renderReport();
      loadReport();
    }));
  }
  function renderAccount() {
    renderReport();
    if (!S.report && !S.reportLoading) loadReport();
    $('merchantAccountInfo').innerHTML = `<div class="card merchant-card">
      <h3>${icon('store')} حسابك</h3>
      <p style="line-height:1.9">${esc(S.merchant.name || '')}<br>
      <span class="num muted">${esc(S.merchant.phone || '')}</span><br>
      متاجرك: ${esc((S.merchant.sources || []).map((x) => x.name
        + (x.approvalStatus === 'pending' ? ' (بانتظار موافقة الإدارة)' : x.approvalStatus === 'rejected' ? ' (مرفوض)' : '')).join('، ')
        || 'لا شيء بعد — أنشئ متجرك من تبويب «متجري»')}</p>
      <button id="btnMerchantLogout2" class="btn btn-danger" type="button" style="max-width:280px">${icon('logout')} تسجيل الخروج</button>
    </div>`;
    $('btnMerchantLogout2').addEventListener('click', () => logout(true));
    T.mountSupportContact($('merchantSupport'));
    $('merchantChangePassword').innerHTML = T.changePasswordHtml();
    T.bindChangePassword($('merchantChangePassword'), () => S.token);
  }

  document.querySelectorAll('[data-mtab]').forEach((el) => el.addEventListener('click', () => {
    document.querySelectorAll('[data-mtab]').forEach((x) => x.classList.toggle('on', x === el));
    document.querySelectorAll('.merchant-sec').forEach((x) => x.classList.remove('on'));
    const sec = $('mtab' + el.dataset.mtab.charAt(0).toUpperCase() + el.dataset.mtab.slice(1));
    if (sec) sec.classList.add('on');
    if (el.dataset.mtab === 'account') loadReport();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }));
  T.bindPushButton($('btnPushM'), () => S.token);
  T.bindNotificationBell($('btnBellM'), { getToken: () => S.token, app: 'merchant', badge: $('bellCountM') });
  $('formMerchantLogin').addEventListener('submit', login);
  $('btnMerchantLogout').addEventListener('click', () => logout(true));
  $('btnMerchantRefresh').addEventListener('click', loadAll);
  $('merchantItemForm').addEventListener('submit', submitItemForm);
  $('merchantSourceForm').addEventListener('submit', submitSourceForm);
  $('btnMerchantSourceCancel').addEventListener('click', () => {
    $('merchantSourceModal').classList.remove('on');
    S.sourceCtx = null;
  });
  $('btnMerchantItemCancel').addEventListener('click', () => {
    $('merchantItemModal').classList.remove('on');
    S.itemCtx = null;
  });

  const saved = session.get('merchant');
  if (saved && saved.token) {
    S.token = saved.token;
    enterApp();
  } else {
    T.hideBootSplash(); /* v51: الدخول فوراً، والكوكي خلفياً */
    T.verifyWithRetry('/api/merchant/me', null, 2)
      .then((me) => {
        if (me && me.token) {
          S.token = me.token;
          session.set('merchant', { token: S.token, sessionExpiresAt: me.sessionExpiresAt || null });
          enterApp();
        } else T.hideBootSplash();
      })
      .catch(() => T.hideBootSplash());
  }
})();
