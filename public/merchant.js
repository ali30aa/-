'use strict';
/* وصلني — حساب التاجر: موافقة الطلبات أولاً، تحضير، قائمة وصور من الاستوديو */
(() => {
  const T = window.Taxi;
  const { $, esc, fmt, fmtNum, fmtDateTime, icon, toast, api, session } = T;
  T.hydrateIcons();

  const S = { token: null, merchant: null, sources: [], orders: [], sales: null, socket: null, seenPending: new Set(), itemCtx: null };

  async function login(ev) {
    ev.preventDefault();
    const err = $('merchantLoginError');
    err.classList.remove('on');
    const btn = $('btnMerchantLogin');
    btn.disabled = true;
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { role: 'merchant', phone: $('merchantPhone').value.trim(), password: $('merchantPassword').value },
      });
      S.token = data.token;
      session.set('merchant', { token: S.token, sessionExpiresAt: data.sessionExpiresAt || null });
      await enterApp();
    } catch (e) {
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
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
      const [me, orders] = await Promise.all([
        api('/api/merchant/me', { token: S.token }),
        api('/api/merchant/orders', { token: S.token }),
      ]);
      S.merchant = me.merchant;
      S.sources = me.sources || [];
      S.orders = orders.orders || [];
      S.sales = orders.sales || (me.merchant && me.merchant.sales);
      renderAll();
    } catch (e) {
      if (e.status === 401 || e.status === 403) { toast(e.message); logout(false); }
      else toast(e.message);
    }
  }
  function connectSocket() {
    if (S.socket) { if (!S.socket.connected) S.socket.connect(); return; }
    S.socket = io();
    S.socket.on('connect', () => {
      S.socket.emit('register', { token: S.token });
      $('merchantLive').innerHTML = '<i></i>متصل — الطلبات لحظية';
    });
    S.socket.on('disconnect', () => { $('merchantLive').textContent = 'انقطع الاتصال — إعادة محاولة'; });
    S.socket.on('order:new', (payload) => {
      const o = payload && payload.order;
      if (o && !S.seenPending.has(o.id)) {
        S.seenPending.add(o.id);
        T.beep(4);
        if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
        showAlert(`طلب جديد بانتظار موافقتك من ${o.passengerName || 'زبون'} — المجموع ${fmt(o.total)}`);
      }
      loadAll();
    });
    let t = null;
    S.socket.on('order:update', () => { clearTimeout(t); t = setTimeout(loadAll, 400); });
    S.socket.on('merchant:account', () => loadAll());
    T.onBanned(S.socket, logout);
  }
  function showAlert(msg) {
    const el = $('merchantAlert');
    el.innerHTML = `${icon('alert')}<span><b>طلب جديد!</b> ${esc(msg)}</span>`;
    el.classList.remove('hidden');
    clearTimeout(el._h);
    el._h = setTimeout(() => el.classList.add('hidden'), 12000);
  }

  function renderAll() {
    if (!S.merchant) return;
    $('merchantName').textContent = S.merchant.name || 'حساب التاجر';
    $('merchantSourcesLine').textContent = (S.merchant.sources || [])
      .map((x) => x.name).join(' • ') || 'لا مصدر مربوط بعد — تواصل مع الإدارة';
    const sales = S.sales || {};
    const pending = S.orders.filter((o) => o.status === 'pending_merchant').length;
    const cards = [
      ['bag', 'بانتظار موافقتك', fmtNum(pending), pending ? 'yellow' : ''],
      ['cash', 'مبيعات اليوم (أصناف)', fmt(sales.salesToday || 0), ''],
      ['chart', 'إجمالي المبيعات', fmt(sales.salesTotal || 0), 'yellow'],
      ['check', 'طلبات مُسلّمة', fmtNum(sales.ordersDelivered || 0), ''],
    ];
    $('merchantStats').innerHTML = cards.map(([ic, lbl, val, cls]) => `
      <div class="kpi ${cls}"><div class="kpi-ic">${icon(ic)}</div>
      <div class="kpi-val">${val}</div><div class="kpi-lbl">${lbl}</div></div>`).join('');
    const pc = $('pendingCount');
    pc.textContent = fmtNum(pending);
    pc.classList.toggle('hidden', !pending);
    renderOrders();
    renderSources();
    renderAccount();
  }

  function orderCard(o, history) {
    const items = o.items || [];
    const actions = [];
    if (o.status === 'pending_merchant') {
      actions.push(`<button class="btn btn-primary btn-sm" type="button" data-m-accept="${esc(o.id)}">${icon('check')} موافقة على الطلب</button>`);
      actions.push(`<button class="btn btn-danger btn-sm" type="button" data-m-reject="${esc(o.id)}">${icon('x')} رفض</button>`);
    } else if (o.status === 'accepted') {
      actions.push(`<button class="btn btn-primary btn-sm" type="button" data-m-status="preparing" data-id="${esc(o.id)}">${icon('clock')} بدء التحضير</button>`);
    } else if (o.status === 'preparing') {
      actions.push(`<button class="btn btn-yellow btn-sm" type="button" data-m-status="ready" data-id="${esc(o.id)}">${icon('check')} جاهز للاستلام</button>`);
    }
    return `<div class="merchant-order ${o.status === 'pending_merchant' ? 'is-pending' : ''}">
      <div class="merchant-order-head">
        <span><b>${esc(o.sourceName || '')}</b>
          <span class="status-pill st-${esc(o.status)}"><i></i>${T.orderStatusLabel(o.status)}</span></span>
        <span class="small muted num">${fmtDateTime(o.createdAt)}</span>
      </div>
      <div class="merchant-order-body">
        <div>${items.map((i) => `${fmtNum(i.qty || 1)} × <b>${esc(i.name)}</b>${i.note ? ` <span class="muted small">(${esc(i.note)})</span>` : ''}`).join('<br>')}</div>
        <div class="small" style="margin-top:8px;line-height:1.8">
          الزبون: <b>${esc(o.passengerName || '—')}</b>${o.phone ? ` • <a href="tel:${esc(o.phone)}" class="num">${esc(o.phone)}</a>` : ''}<br>
          العنوان: ${esc(o.deliveryAddress || '—')}${o.note ? `<br>ملاحظة: ${esc(o.note)}` : ''}<br>
          الأصناف ${fmt(o.subtotal)} + توصيل ${fmt(o.deliveryFee)} = <b>${fmt(o.total)}</b>
          • الدفع: ${T.paymentLabel(o.payment)}${o.payment === 'cash' ? ' عند الاستلام' : ''}
          ${o.driverName ? `<br>سائق الدلفري: <b>${esc(o.driverName)}</b>` : ''}
          ${o.cancelReason ? `<br><span class="muted">${esc(o.cancelReason)}</span>` : ''}
          ${o.status === 'pending_merchant' && o.approvalDeadline ? `<br><span class="muted">وافق قبل ${esc(new Date(o.approvalDeadline).toLocaleTimeString('ar-IQ-u-nu-latn', { hour: 'numeric', minute: '2-digit' }))} وإلا أُلغي الطلب تلقائياً</span>` : ''}
        </div>
      </div>
      ${actions.length && !history ? `<div class="merchant-order-actions">${actions.join('')}</div>` : ''}
    </div>`;
  }
  function renderOrders() {
    const active = S.orders.filter((o) => T.ORDER_ACTIVE.includes(o.status));
    const history = S.orders.filter((o) => !T.ORDER_ACTIVE.includes(o.status));
    $('merchantOrders').innerHTML = active.map((o) => orderCard(o, false)).join('');
    $('merchantOrdersEmpty').innerHTML = active.length ? ''
      : T.emptyState('bag', 'لا طلبات حالية', 'طلبات زبائن مطعمك/متجرك ستظهر هنا لحظياً مع تنبيه صوتي لتوافق عليها.');
    $('merchantHistory').innerHTML = history.slice(0, 30).map((o) => orderCard(o, true)).join('');
    $('merchantHistoryEmpty').innerHTML = history.length ? ''
      : T.emptyState('history', 'لا طلبات سابقة بعد', 'الطلبات المُسلّمة والملغاة ستظهر هنا.');
    $('merchantOrders').querySelectorAll('[data-m-accept]').forEach((el) =>
      el.addEventListener('click', () => decide(el.dataset.mAccept, 'accept', el)));
    $('merchantOrders').querySelectorAll('[data-m-reject]').forEach((el) =>
      el.addEventListener('click', () => {
        const reason = prompt('سبب رفض الطلب (يصل الزبون):', '');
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

  function renderSources() {
    const wrap = $('merchantSources');
    if (!S.sources.length) {
      wrap.innerHTML = `<div class="card">${T.emptyState('store', 'لا مطعم أو متجر مربوط بحسابك',
        'تواصل مع إدارة وصلني لربط مطعمك أو متجرك بحسابك، وبعدها تدير قائمتك وصورك من هنا.')}</div>`;
      return;
    }
    wrap.innerHTML = S.sources.map((src) => {
      const isRest = src.type === 'restaurant';
      const items = (isRest ? src.menu : src.products) || [];
      return `<div class="card">
        <div class="entity-head">
          <h3>${T.thumbHtml(src.imageUrl, isRest ? 'food' : 'store', 'thumb-sm')} ${esc(src.name || '')}</h3>
          <span class="open-badge ${src.isOpen !== false ? '' : 'closed'}"><i></i>${src.isOpen !== false ? 'مفتوح الآن' : 'مغلق الآن'}</span>
        </div>
        <div style="display:flex;gap:9px;flex-wrap:wrap;margin-bottom:12px">
          <button class="btn ${src.isOpen !== false ? 'btn-danger' : 'btn-primary'} btn-sm" type="button"
            data-m-open="${esc(src.type)}:${esc(src.id)}" data-open="${src.isOpen !== false ? '0' : '1'}">
            ${icon('power')} ${src.isOpen !== false ? 'إغلاق استقبال الطلبات' : 'فتح استقبال الطلبات'}</button>
          <button class="btn btn-yellow btn-sm" type="button" data-m-add-item="${esc(src.type)}:${esc(src.id)}">
            ${icon('plus')} + إضافة ${isRest ? 'طبق' : 'منتج'}</button>
        </div>
        <div>${items.map((i) => `
          <div class="list-row" style="cursor:default">
            ${T.thumbHtml(i.imageUrl, isRest ? 'food' : 'box', 'thumb-sm')}
            <span class="row-main"><span class="row-title">${esc(i.name || '')}</span>
              ${i.available === false ? ' <span class="badge badge-danger">غير متوفر</span>' : ''}
              <br><span class="row-sub">${esc([i.category, i.description, i.unit].filter(Boolean).join(' • '))}</span></span>
            <span class="row-end"><b class="num">${fmt(i.price)}</b></span>
            <span class="row-actions">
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
      if (!confirm('حذف هذا الصنف من قائمتك؟')) return;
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
      <div class="field"><label>السعر (د.ع) *</label>
        <input class="input num" data-mf="price" type="number" min="0" step="250" value="${v.price ?? ''}" required></div>
      ${isRest ? '' : `<div class="field"><label>الوحدة</label>
        <input class="input" data-mf="unit" value="${esc(v.unit || '')}" placeholder="كغم / علبة / لتر"></div>
      <div class="field"><label>المخزون</label>
        <input class="input num" data-mf="stock" type="number" min="0" step="1" value="${v.stock ?? ''}" placeholder="فارغ = غير محدود"></div>`}
      ${T.imageFieldHtml('imageUrl', isRest ? 'صورة الطبق' : 'صورة المنتج', v.imageUrl || '')}
      <label class="check-row"><input type="checkbox" data-mf="available" ${v.available !== false ? 'checked' : ''}>متوفر للطلب الآن</label>`;
    T.bindImageFields($('merchantItemFields'), () => S.token);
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
      imageUrl: $('merchantItemFields').querySelector('[data-ef="imageUrl"]').value,
      available: $('merchantItemFields').querySelector('[data-mf="available"]').checked,
    };
    if (type !== 'restaurant') {
      body.unit = get('unit');
      body.stock = get('stock') === '' ? null : Number(get('stock'));
    }
    const btn = $('btnMerchantItemSave');
    btn.disabled = true;
    try {
      const base = `/api/merchant/sources/${type}/${encodeURIComponent(src.id)}/items`;
      if (item) await api(`${base}/${encodeURIComponent(item.id)}`, { method: 'PUT', body, token: S.token });
      else await api(base, { method: 'POST', body, token: S.token });
      toast(item ? 'حُفظت التعديلات' : 'أُضيف الصنف بصورته');
      $('merchantItemModal').classList.remove('on');
      S.itemCtx = null;
      loadAll();
    } catch (e) {
      const err = $('merchantItemError');
      err.textContent = e.message;
      err.classList.add('on');
    } finally { btn.disabled = false; }
  }

  function renderAccount() {
    $('merchantAccountInfo').innerHTML = `<div class="card">
      <h3>${icon('store')} حسابك</h3>
      <p style="line-height:1.9">${esc(S.merchant.name || '')}<br>
      <span class="num muted">${esc(S.merchant.phone || '')}</span><br>
      المصادر المرتبطة: ${esc((S.merchant.sources || []).map((x) => x.name).join('، ') || 'لا شيء بعد')}</p>
      <button id="btnMerchantLogout2" class="btn btn-danger" type="button" style="max-width:280px">${icon('logout')} تسجيل الخروج</button>
    </div>`;
    $('btnMerchantLogout2').addEventListener('click', () => logout(true));
    $('merchantChangePassword').innerHTML = T.changePasswordHtml();
    T.bindChangePassword($('merchantChangePassword'), () => S.token);
  }

  document.querySelectorAll('[data-mtab]').forEach((el) => el.addEventListener('click', () => {
    document.querySelectorAll('[data-mtab]').forEach((x) => x.classList.toggle('on', x === el));
    document.querySelectorAll('.merchant-sec').forEach((x) => x.classList.remove('on'));
    $('mtab' + el.dataset.mtab.charAt(0).toUpperCase() + el.dataset.mtab.slice(1)).classList.add('on');
  }));
  $('formMerchantLogin').addEventListener('submit', login);
  $('btnMerchantLogout').addEventListener('click', () => logout(true));
  $('btnMerchantRefresh').addEventListener('click', loadAll);
  $('merchantItemForm').addEventListener('submit', submitItemForm);
  $('btnMerchantItemCancel').addEventListener('click', () => {
    $('merchantItemModal').classList.remove('on');
    S.itemCtx = null;
  });

  const saved = session.get('merchant');
  if (saved && saved.token) {
    S.token = saved.token;
    enterApp();
  }
})();
