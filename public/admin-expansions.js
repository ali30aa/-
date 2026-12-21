'use strict';
/* وصلني v29 — توسعات الإدارة (يُحمّل بعد admin.js): أسعار التوسعات، تأكيد طلبات النقل،
   حجوزات الطاولات، العروض الذكية، الروابط العائلية. آمن إن غابت الجلسة — لا يكسر اللوحة. */
(() => {
  try {
    const T = window.Taxi || {};
    const esc = T.esc || ((s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const icon = T.icon || (() => '');
    const toast = T.toast || ((m) => { if (T.alertDialog) T.alertDialog(m); });
    const fmt = T.fmt || ((n) => Math.round(Number(n) || 0).toLocaleString('en') + ' د.ع');
    const session = T.session || {
      get(role) { try { return JSON.parse(localStorage.getItem('taxi_' + role + '_session') || 'null'); } catch { return null; } },
    };
    async function api(path, opts = {}) {
      if (T.api) return T.api(path, opts);
      const headers = { 'Content-Type': 'application/json' };
      if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
      const res = await fetch(path, { method: opts.method || 'GET', headers, credentials: 'same-origin',
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { const e = new Error(data.error || data.message || 'حدث خطأ'); e.status = res.status; throw e; }
      return data;
    }
    const token = () => { const s = session.get('admin'); return (s && s.token) || null; };
    const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
    const fmtDT = (t) => { if (!t) return '—'; try {
      return new Date(t).toLocaleString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    } catch { return String(t); } };
    const svcName = { parcel: 'طرد', hourly: 'بالساعة', moving: 'نقل أثاث', tuktuk: 'تك تك', shared: 'جماعية' };
    const statusText = (s) => ({ pending_confirmation: 'بانتظار مراجعة الإدارة', awaiting_confirmation: 'بانتظار تأكيد السعر',
      pending: 'قيد الانتظار', confirmed: 'مؤكد', approved: 'مقبول', rejected: 'مرفوض', cancelled: 'ملغي',
      active: 'مفعّل', invited: 'بانتظار القبول' }[s] || (T.statusLabel ? T.statusLabel(s) : s) || '—');
    const placeName = (p) => (!p ? '—' : (typeof p === 'string' ? p : (p.name || p.label || p.address || '—')));

    const style = document.createElement('style');
    style.textContent = `
      .ax-card{background:#fff;border:1px solid #dce8e1;border-radius:20px;padding:18px;margin-bottom:16px;box-shadow:0 6px 24px rgba(4,63,52,.08)}
      .ax-card>h3{font-size:17px;font-weight:900;color:#0d211b;margin:0 0 4px;display:flex;align-items:center;gap:9px}
      .ax-card>h3 .ic{color:#f5a800}
      .ax-sub{font-size:13px;color:#63766e;line-height:1.75;margin:0 0 14px}
      .ax-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
      .ax-group{border:1.5px solid #dce8e1;border-radius:17px;padding:14px;background:#fbfdfc}
      .ax-group h4{margin:0 0 12px;font-size:15px;font-weight:900;color:#0d211b;display:flex;align-items:center;gap:8px}
      .ax-group h4 .ic{color:#00795f}
      .ax-field{margin-bottom:11px}.ax-field label{display:block;font-size:13px;font-weight:700;color:#33473f;margin-bottom:5px}
      .ax-input{width:100%;min-height:50px;border:1.5px solid #dce8e1;border-radius:14px;background:#fff;padding:9px 13px;
        font-size:16px;color:#0d211b;font-family:inherit;box-sizing:border-box}
      .ax-input:focus{outline:none;border-color:#00795f;box-shadow:0 0 0 3px rgba(0,121,95,.16)}
      textarea.ax-input{min-height:76px;resize:vertical;line-height:1.6}
      .ax-item{border:1.5px solid #dce8e1;border-radius:17px;padding:14px;margin-bottom:11px;background:#fff}
      .ax-head{display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap}
      .ax-ic{width:42px;height:42px;flex:none;border-radius:13px;background:#e2f4ee;color:#0d211b;display:flex;align-items:center;justify-content:center}
      .ax-badge{margin-inline-start:auto;font-size:12px;font-weight:800;padding:4px 11px;border-radius:999px;background:#fff6db;color:#6b4e00;border:1px solid #f3d67b}
      .ax-badge.ok{background:#e2f4ee;color:#0d211b;border-color:#ffd9b8}.ax-badge.bad{background:#fdecea;color:#8c1d15;border-color:#f3b8b3}
      .ax-kv{display:flex;justify-content:space-between;gap:14px;font-size:13.5px;padding:4px 0;line-height:1.65}
      .ax-kv span{color:#63766e}.ax-kv b{text-align:end}
      .ax-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;align-items:center}
      .ax-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:50px;border-radius:15px;
        font-weight:900;font-size:14.5px;font-family:inherit;cursor:pointer;border:none;padding:9px 20px}
      .ax-btn:active{transform:scale(.98)}.ax-btn[disabled]{opacity:.55;pointer-events:none}
      .ax-primary{background:linear-gradient(135deg,#0aa87e,#00795f);color:#fff}
      .ax-gold{background:linear-gradient(135deg,#ffd23e,#ffc61a 55%,#f5a800);color:#433200}
      .ax-outline{background:#fff;border:1.5px solid #c9dcd2;color:#33473f}
      .ax-danger{background:#fdecea;color:#d92d20}
      .ax-empty{text-align:center;padding:24px 16px;color:#63766e;font-size:14px;line-height:1.8}
      .ax-err{background:#fdecea;border:1.5px solid #f3b8b3;border-radius:15px;padding:12px 14px;font-size:14px;color:#8c1d15;margin-bottom:12px;line-height:1.7}
      .ax-ok{background:#f0f9f5;border:1.5px solid #bfe3d4;border-radius:15px;padding:12px 14px;font-size:14px;color:#0d211b;margin-bottom:12px;line-height:1.75}
      .ax-chips{display:flex;flex-wrap:wrap;gap:8px}
      .ax-chip{min-height:44px;padding:8px 16px;border-radius:999px;border:1.5px solid #c9dcd2;background:#fff;font-weight:800;
        font-size:14px;color:#33473f;font-family:inherit;cursor:pointer}
      .ax-chip.on{background:linear-gradient(150deg,#0aa87e,#00795f);border-color:#0d211b;color:#fff}
      .ax-photos{display:flex;gap:9px;flex-wrap:wrap;margin-top:10px}
      .ax-photos img{width:80px;height:80px;object-fit:cover;border-radius:13px;border:1.5px solid #dce8e1}`;
    document.head.appendChild(style);

    /* حقول الإعدادات حسب عقد الخادم */
    const SETTINGS_FIELDS = [
      ['parcel', 'box', 'الطرود', [
        ['base', 'السعر الأساسي (د.ع)'], ['perKm', 'لكل كم (د.ع)'], ['perKg', 'لكل كغم (د.ع)'],
        ['maxBikeKg', 'أقصى وزن للدراجة (كغم)']]],
      ['hourly', 'clock', 'سيارة بالساعة', [
        ['economy', 'اقتصادية / ساعة (د.ع)'], ['super', 'سوبر / ساعة (د.ع)'],
        ['plus', 'بلس VIP / ساعة (د.ع)'], ['minHours', 'الحد الأدنى للساعات'], ['maxHours', 'الحد الأقصى للساعات']]],
      ['moving', 'store', 'نقل الأثاث', [
        ['base', 'السعر الأساسي (د.ع)'], ['perKm', 'لكل كم (د.ع)'],
        ['perHelper', 'لكل عامل تحميل (د.ع)'], ['floorFee', 'رسوم الطابق بلا مصعد (د.ع)']]],
      ['tuktuk', 'car', 'تك تك', [
        ['mode', 'طريقة سعر التك تك العام', 'select',
          [['fixed', 'ثابت — كروة واحدة داخل القضاء'], ['metered', 'محسوب — بالكيلو والدقيقة']]],
        ['fixedFare', 'السعر الثابت للكروة (د.ع)'],
        ['base', 'المحسوب: السعر الأساسي (د.ع)'], ['perKm', 'المحسوب: لكل كم (د.ع)'],
        ['perMin', 'المحسوب: لكل دقيقة (د.ع)'], ['minFare', 'المحسوب: الحد الأدنى للأجرة (د.ع)'],
        ['commissionPercent', 'نسبة عمولة التك تك ٪']]],
      ['shared', 'users', 'الرحلة الجماعية', [
        ['discountPercent', 'نسبة خصم المشاركة ٪'], ['maxDetourKm', 'أقصى انحراف عن المسار (كم)'], ['maxWaitMin', 'أقصى انتظار للمطابقة (دقيقة)']]],
    ];
    let section = null;
    function settingsHtml(settings) {
      const s = settings || {};
      return `<div class="ax-card"><h3>${icon('settings')}أسعار التوسعات</h3>
        <p class="ax-sub">تُستخدم هذه القيم فوراً في حساب الأسعار عند الزبون. سعر التك تك العام افتراضياً ثابت 1000 د.ع للكروة داخل القضاء، ويمكن تبديله إلى محسوب بالكيلو والدقيقة. أسعار قضاء/محافظة خاصة تُضبط من «التسعير ← أسعار المناطق» وتغلّب العام، ونسبة عمولة التك تك مستقلة عن عمولة التكسي.</p>
        <div class="ax-grid">${SETTINGS_FIELDS.map(([group, ic, title, fields]) => `
          <div class="ax-group"><h4>${icon(ic)}${title}</h4>
            ${fields.map(([key, label, type, options]) => `<div class="ax-field"><label>${esc(label)}</label>
              ${type === 'select'
                ? `<select class="ax-input" data-ax-set="${group}.${key}">${(options || []).map(([v, lbl]) =>
                    `<option value="${esc(v)}"${s[group] && s[group][key] === v ? ' selected' : ''}>${esc(lbl)}</option>`).join('')}</select>`
                : `<input class="ax-input" data-ax-set="${group}.${key}" type="${type === 'text' ? 'text' : 'number'}"
                ${type === 'text' ? '' : 'min="0" step="any" inputmode="decimal"'}
                value="${esc(s[group] && s[group][key] !== undefined ? s[group][key] : '')}">`}</div>`).join('')}
          </div>`).join('')}</div>
        <div data-ax-set-msg style="margin-top:12px"></div>
        <button type="button" class="ax-btn ax-primary" data-ax-set-save>${icon('check')}حفظ أسعار التوسعات</button>
      </div>`;
    }
    function movingHtml(r) {
      const needs = r.needsConfirmation === true
        || ['pending_confirmation'].includes(r.status);
      const photos = [].concat(r.photoUrls || [], r.photoUrl ? [r.photoUrl] : []).filter(Boolean);
      return `<div class="ax-item" data-ax-ride="${esc(r.id)}">
        <div class="ax-head"><span class="ax-ic">${icon('store')}</span>
          <b>نقل أثاث — ${esc(r.passengerName || (r.passenger && r.passenger.name) || 'زبون')}</b>
          <span class="ax-badge${needs ? '' : ' ok'}">${esc(statusText(r.status))}</span></div>
        <div class="ax-kv"><span>من</span><b>${esc(placeName(r.from || r.fromName))}</b></div>
        <div class="ax-kv"><span>إلى</span><b>${esc(placeName(r.to || r.toName))}</b></div>
        ${r.description ? `<div class="ax-kv"><span>الوصف</span><b>${esc(r.description)}</b></div>` : ''}
        <div class="ax-kv"><span>عمال / طوابق / مصعد</span><b>${esc(r.helpers ?? '—')} / ${esc(r.floors ?? '—')} / ${r.elevator ? 'يوجد' : 'لا يوجد'}</b></div>
        ${(r.total !== undefined || r.fare !== undefined) ? `<div class="ax-kv"><span>السعر التقديري</span><b>${esc(fmt(r.total ?? r.fare))}</b></div>` : ''}
        ${r.scheduledAt ? `<div class="ax-kv"><span>الموعد</span><b>${esc(fmtDT(r.scheduledAt))}</b></div>` : ''}
        ${photos.length ? `<div class="ax-photos">${photos.map((u) => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}
        ${needs ? `<div class="ax-actions">
            <input class="ax-input" style="max-width:220px" type="number" min="0" inputmode="numeric"
              data-ax-moving-total placeholder="سعر نهائي معدل (اختياري)" value="${esc(r.total ?? r.fare ?? '')}">
            <button type="button" class="ax-btn ax-gold" data-ax-confirm-moving>${icon('check')}تأكيد السعر وبدء البحث عن سائق نقل</button>
          </div><div data-ax-msg></div>` : ''}
      </div>`;
    }
    function rideRowHtml(r) {
      const type = r.serviceType || r.type || '';
      return `<div class="ax-item"><div class="ax-head"><span class="ax-ic">${icon({ parcel: 'box', hourly: 'clock', shared: 'users' }[type] || 'car')}</span>
        <b>${esc(svcName[type] || type)} — ${esc(r.passengerName || (r.passenger && r.passenger.name) || 'زبون')}</b>
        <span class="ax-badge">${esc(statusText(r.status))}</span></div>
        <div class="ax-kv"><span>من</span><b>${esc(placeName(r.from || r.fromName))}</b></div>
        ${(r.to || r.toName) ? `<div class="ax-kv"><span>إلى</span><b>${esc(placeName(r.to || r.toName))}</b></div>` : ''}
        ${(r.total !== undefined || r.fare !== undefined) ? `<div class="ax-kv"><span>السعر</span><b>${esc(fmt(r.total ?? r.fare))}</b></div>` : ''}
        ${r.createdAt ? `<div class="ax-kv"><span>أُنشئ</span><b>${esc(fmtDT(r.createdAt))}</b></div>` : ''}
      </div>`;
    }
    function reservationHtml(r) {
      return `<div class="ax-item"><div class="ax-head"><span class="ax-ic">${icon('calendar')}</span>
        <b>${esc(r.sourceName || r.restaurantName || 'مطعم')} — ${esc(r.customerName || r.passengerName || 'زبون')}</b>
        <span class="ax-badge${r.status === 'confirmed' || r.status === 'approved' ? ' ok' : r.status === 'rejected' || r.status === 'cancelled' ? ' bad' : ''}">${esc(statusText(r.status))}</span></div>
        <div class="ax-kv"><span>التاريخ والوقت</span><b>${esc(r.date || '')}${r.time ? ' — ' + esc(r.time) : ''}</b></div>
        ${r.partySize ? `<div class="ax-kv"><span>الأشخاص</span><b>${esc(r.partySize)}</b></div>` : ''}
        ${r.note ? `<div class="ax-kv"><span>ملاحظة</span><b>${esc(r.note)}</b></div>` : ''}
      </div>`;
    }
    function offerHtml(o) {
      return `<div class="ax-item" data-ax-offer="${esc(o.id)}"><div class="ax-head"><span class="ax-ic">${icon('ticket')}</span>
        <b>${esc(o.title || 'عرض ذكي')}</b>
        <span class="ax-badge">${esc({ taxi: 'تكسي', restaurant: 'مطاعم', market: 'سوبر ماركت', parcel: 'طرود' }[o.interest] || o.interest || '')}</span></div>
        ${o.body ? `<div class="ax-kv"><span>النص</span><b>${esc(o.body)}</b></div>` : ''}
        ${o.sourceName ? `<div class="ax-kv"><span>المصدر</span><b>${esc(o.sourceName)}</b></div>` : ''}
        ${o.couponCode ? `<div class="ax-kv"><span>رمز الخصم</span><b dir="ltr">${esc(o.couponCode)}</b></div>` : ''}
        ${(o.startsAt || o.endsAt) ? `<div class="ax-kv"><span>الفترة</span><b>${esc(fmtDT(o.startsAt))} ← ${esc(fmtDT(o.endsAt))}</b></div>` : ''}
        ${o.radiusKm ? `<div class="ax-kv"><span>النطاق</span><b>${esc(o.radiusKm)} كم</b></div>` : ''}
        <div class="ax-actions"><button type="button" class="ax-btn ax-danger" data-ax-offer-del>${icon('trash')}حذف العرض</button></div>
        <div data-ax-msg></div>
      </div>`;
    }
    function familyHtml(l) {
      const owner = l.owner || {}; const member = l.member || {};
      return `<div class="ax-item"><div class="ax-head"><span class="ax-ic">${icon('users')}</span>
        <b>${esc(owner.name || l.ownerName || '—')} يدفع عن ${esc(member.name || l.memberName || '—')}</b>
        <span class="ax-badge${l.status === 'active' ? ' ok' : ''}">${esc(statusText(l.status))}</span></div>
        <div class="ax-kv"><span>هاتف الدافع / المستفيد</span><b dir="ltr">${esc(owner.phone || l.ownerPhone || '—')} / ${esc(member.phone || l.memberPhone || '—')}</b></div>
        <div class="ax-kv"><span>حد المشوار / الشهري</span><b>${l.limitPerRide ? esc(fmt(l.limitPerRide)) : 'بلا حد'} / ${l.monthlyLimit ? esc(fmt(l.monthlyLimit)) : 'بلا حد'}</b></div>
        ${l.spentThisMonth !== undefined ? `<div class="ax-kv"><span>المصروف هذا الشهر</span><b>${esc(fmt(l.spentThisMonth))}</b></div>` : ''}
      </div>`;
    }
    async function render() {
      if (!section) return;
      section.innerHTML = '<div class="ax-card"><div class="ax-empty">جارٍ التحميل…</div></div>';
      let data;
      try { data = await api('/api/admin/expansions', { token: token() }); }
      catch (e) {
        section.innerHTML = `<div class="ax-card"><div class="ax-err">${esc(e.message || 'تعذّر التحميل')}</div>
          <button type="button" class="ax-btn ax-outline" data-ax-retry>حاول مجدداً</button></div>`;
        section.querySelector('[data-ax-retry]').addEventListener('click', render);
        return;
      }
      const rides = Array.isArray(data.rides) ? data.rides : [];
      const moving = rides.filter((r) => (r.serviceType || r.type) === 'moving');
      const others = rides.filter((r) => (r.serviceType || r.type) !== 'moving');
      const reservations = Array.isArray(data.reservations) ? data.reservations : [];
      const offers = Array.isArray(data.smartOffers) ? data.smartOffers : [];
      const familyLinks = Array.isArray(data.familyLinks) ? data.familyLinks : [];
      section.innerHTML = `
        ${settingsHtml(data.settings)}
        <div class="ax-card"><h3>${icon('store')}طلبات نقل الأثاث</h3>
          <p class="ax-sub">راجع كل طلب وعدّل السعر النهائي إن لزم ثم أكّد — عندها فقط يبدأ البحث عن سائق نقل.</p>
          ${moving.length ? moving.map(movingHtml).join('') : '<div class="ax-empty">لا طلبات نقل أثاث بعد.</div>'}
        </div>
        <div class="ax-card"><h3>${icon('box')}خدمات التوسعات الأخرى</h3>
          <p class="ax-sub">طرود وبالساعة وجماعية — للمتابعة.</p>
          ${others.length ? others.map(rideRowHtml).join('') : '<div class="ax-empty">لا خدمات أخرى بعد.</div>'}
        </div>
        <div class="ax-card"><h3>${icon('calendar')}حجوزات الطاولات</h3>
          ${reservations.length ? reservations.map(reservationHtml).join('') : '<div class="ax-empty">لا حجوزات طاولات بعد.</div>'}
        </div>
        <div class="ax-card"><h3>${icon('ticket')}العروض الذكية</h3>
          <p class="ax-sub">تصل فقط للزبائن الموافقين على العروض الذكية ضمن اهتماماتهم وسقفهم الأسبوعي وقربهم من الموقع.</p>
          <div class="ax-grid">
            <div class="ax-field"><label>عنوان العرض</label>
              <input class="ax-input" type="text" maxlength="90" data-ax-offer-title></div>
            <div class="ax-field"><label>رمز خصم (اختياري)</label>
              <input class="ax-input" type="text" dir="ltr" data-ax-offer-coupon></div>
          </div>
          <div class="ax-field"><label>نص العرض</label>
            <textarea class="ax-input" maxlength="300" data-ax-offer-body></textarea></div>
          <div class="ax-field"><label>الاهتمام</label><div class="ax-chips" data-ax-offer-interest>
            ${[['taxi', 'تكسي'], ['restaurant', 'مطاعم'], ['market', 'سوبر ماركت'], ['parcel', 'طرود']].map(([v, lbl], i) =>
              `<button type="button" class="ax-chip${i === 0 ? ' on' : ''}" data-v="${v}">${lbl}</button>`).join('')}
          </div></div>
          <div class="ax-grid">
            <div class="ax-field"><label>خط العرض (lat)</label>
              <input class="ax-input" type="number" step="any" dir="ltr" data-ax-offer-lat placeholder="33.3152"></div>
            <div class="ax-field"><label>خط الطول (lng)</label>
              <input class="ax-input" type="number" step="any" dir="ltr" data-ax-offer-lng placeholder="44.3661"></div>
            <div class="ax-field"><label>النطاق (كم)</label>
              <input class="ax-input" type="number" min="1" max="100" inputmode="numeric" data-ax-offer-radius value="5"></div>
            <div class="ax-field"><label>يبدأ</label><input class="ax-input" type="datetime-local" data-ax-offer-start></div>
            <div class="ax-field"><label>ينتهي</label><input class="ax-input" type="datetime-local" data-ax-offer-end></div>
          </div>
          <div data-ax-offer-msg></div>
          <button type="button" class="ax-btn ax-primary" data-ax-offer-send>${icon('send')}نشر عرض ذكي</button>
          <div style="margin-top:18px">${offers.length ? offers.map(offerHtml).join('')
            : '<div class="ax-empty">لا عروض ذكية منشورة بعد.</div>'}</div>
        </div>
        <div class="ax-card"><h3>${icon('users')}الروابط العائلية</h3>
          <p class="ax-sub">عرض فقط — الإدارة لا تعدّل حدود العائلات.</p>
          ${familyLinks.length ? familyLinks.map(familyHtml).join('') : '<div class="ax-empty">لا روابط عائلية بعد.</div>'}
        </div>
        <button type="button" class="ax-btn ax-outline" data-ax-refresh>${icon('refresh')}تحديث</button>`;
      bind();
    }
    function bind() {
      section.querySelector('[data-ax-refresh]').addEventListener('click', render);
      section.querySelector('[data-ax-set-save]').addEventListener('click', async (ev) => {
        const settings = {};
        section.querySelectorAll('[data-ax-set]').forEach((input) => {
          const [group, key] = input.dataset.axSet.split('.');
          settings[group] = settings[group] || {};
          const v = input.value.trim();
          if (v === '') return;
          settings[group][key] = input.type === 'number' ? num(v, 0) : v;
        });
        ev.currentTarget.disabled = true;
        try {
          await api('/api/admin/expansions/settings', { method: 'PUT', token: token(), body: { settings } });
          section.querySelector('[data-ax-set-msg]').innerHTML = '<div class="ax-ok">حُفظت أسعار التوسعات.</div>';
          toast('حُفظت أسعار التوسعات');
        } catch (e) {
          section.querySelector('[data-ax-set-msg]').innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
        }
        ev.currentTarget.disabled = false;
      });
      section.querySelectorAll('[data-ax-ride]').forEach((el) => {
        const btn = el.querySelector('[data-ax-confirm-moving]');
        if (!btn) return;
        btn.addEventListener('click', async () => {
          const totalRaw = el.querySelector('[data-ax-moving-total]').value.trim();
          btn.disabled = true;
          try {
            await api(`/api/admin/rides/${encodeURIComponent(el.dataset.axRide)}/confirm-moving`,
              { method: 'POST', token: token(), body: totalRaw === '' ? {} : { total: num(totalRaw, 0) } });
            toast('تم تأكيد طلب النقل وبدأ البحث عن سائق');
            render();
          } catch (e) {
            el.querySelector('[data-ax-msg]').innerHTML = `<div class="ax-err" style="margin-top:12px">${esc(e.message || 'تعذّر التأكيد')}</div>`;
            btn.disabled = false;
          }
        });
      });
      let interest = 'taxi';
      section.querySelectorAll('[data-ax-offer-interest] .ax-chip').forEach((c) => c.addEventListener('click', () => {
        section.querySelectorAll('[data-ax-offer-interest] .ax-chip').forEach((x) => x.classList.remove('on'));
        c.classList.add('on'); interest = c.dataset.v;
      }));
      section.querySelector('[data-ax-offer-send]').addEventListener('click', async (ev) => {
        const val = (sel) => (section.querySelector(sel) || {}).value || '';
        const msg = section.querySelector('[data-ax-offer-msg]');
        const title = val('[data-ax-offer-title]').trim();
        if (!title) { msg.innerHTML = '<div class="ax-err">عنوان العرض مطلوب</div>'; return; }
        ev.currentTarget.disabled = true;
        try {
          await api('/api/admin/smart-offers', { method: 'POST', token: token(), body: {
            title, body: val('[data-ax-offer-body]').trim() || undefined, interest,
            startsAt: val('[data-ax-offer-start]') ? new Date(val('[data-ax-offer-start]')).toISOString() : undefined,
            endsAt: val('[data-ax-offer-end]') ? new Date(val('[data-ax-offer-end]')).toISOString() : undefined,
            lat: val('[data-ax-offer-lat]') === '' ? undefined : num(val('[data-ax-offer-lat]')),
            lng: val('[data-ax-offer-lng]') === '' ? undefined : num(val('[data-ax-offer-lng]')),
            radiusKm: num(val('[data-ax-offer-radius]'), 5),
            couponCode: val('[data-ax-offer-coupon]').trim() || undefined } });
          toast('نُشر العرض الذكي');
          render();
        } catch (e) {
          msg.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر نشر العرض')}</div>`;
          ev.currentTarget.disabled = false;
        }
      });
      section.querySelectorAll('[data-ax-offer]').forEach((el) => {
        const btn = el.querySelector('[data-ax-offer-del]');
        if (!btn) return;
        btn.addEventListener('click', async () => {
          if (!await T.confirmDialog('حذف هذا العرض الذكي نهائياً؟')) return;
          btn.disabled = true;
          try {
            await api(`/api/admin/smart-offers/${encodeURIComponent(el.dataset.axOffer)}`,
              { method: 'DELETE', token: token() });
            toast('حُذف العرض');
            render();
          } catch (e) {
            el.querySelector('[data-ax-msg]').innerHTML = `<div class="ax-err" style="margin-top:12px">${esc(e.message || 'تعذّر الحذف')}</div>`;
            btn.disabled = false;
          }
        });
      });
    }

    /* ---------- أسعار المناطق: قضاء/محافظة (v46) داخل قسم التسعير ---------- */
    let pzMap = null; let pzEditingId = null; let pzZones = []; let pzMoveTimer = null;
    let pzCommissionRules = []; let pzRouteFares = []; let pzDistrictMeteredFares = [];
    const pzSpecText = (spec, label) => !spec ? `${label}: السعر العام`
      : spec.mode === 'fixed' ? `${label}: ثابت ${fmt(spec.fixedFare)}`
      : `${label}: محسوب (أساس ${fmt(spec.base)} + ${fmt(spec.perKm)}/كم + ${fmt(spec.perMin)}/دقيقة، حد أدنى ${fmt(spec.minFare)})`;
    function pzSpecFields(svc, title) {
      return `<div class="ax-group"><h4>${icon('car')}${title}</h4>
        <div class="ax-field"><label><input type="checkbox" data-pz="${svc}On" style="width:20px;height:20px;vertical-align:-4px">
          سعر خاص لهذه المنطقة (بدون تفعيل يُستخدم العام)</label></div>
        <div class="ax-field"><label>طريقة السعر</label>
          <select class="ax-input" data-pz="${svc}Mode">
            <option value="fixed">ثابت — كروة واحدة داخل القضاء</option>
            <option value="metered">محسوب — أساس + كيلو + دقيقة</option></select></div>
        <div class="ax-field"><label>السعر الثابت (د.ع)</label>
          <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="${svc}FixedFare" placeholder="1000"></div>
        <div class="ax-field"><label>المحسوب: الأساس (د.ع)</label>
          <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="${svc}Base"></div>
        <div class="ax-field"><label>المحسوب: لكل كم (د.ع)</label>
          <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="${svc}PerKm"></div>
        <div class="ax-field"><label>المحسوب: لكل دقيقة (د.ع)</label>
          <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="${svc}PerMin"></div>
        <div class="ax-field"><label>المحسوب: الحد الأدنى (د.ع)</label>
          <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="${svc}MinFare"></div>
      </div>`;
    }
    function pzEl(root, key) { return root.querySelector(`[data-pz="${key}"]`); }
    function pzFillSpec(root, svc, spec) {
      pzEl(root, svc + 'On').checked = Boolean(spec);
      pzEl(root, svc + 'Mode').value = spec && spec.mode === 'metered' ? 'metered' : 'fixed';
      pzEl(root, svc + 'FixedFare').value = spec ? (spec.fixedFare ?? '') : '';
      pzEl(root, svc + 'Base').value = spec ? (spec.base ?? '') : '';
      pzEl(root, svc + 'PerKm').value = spec ? (spec.perKm ?? '') : '';
      pzEl(root, svc + 'PerMin').value = spec ? (spec.perMin ?? '') : '';
      pzEl(root, svc + 'MinFare').value = spec ? (spec.minFare ?? '') : '';
    }
    function pzReadSpec(root, svc) {
      if (!pzEl(root, svc + 'On').checked) return null;
      return { mode: pzEl(root, svc + 'Mode').value,
        fixedFare: num(pzEl(root, svc + 'FixedFare').value),
        base: num(pzEl(root, svc + 'Base').value),
        perKm: num(pzEl(root, svc + 'PerKm').value),
        perMin: num(pzEl(root, svc + 'PerMin').value),
        minFare: num(pzEl(root, svc + 'MinFare').value) };
    }
    const pzDeliveryText = (d) => !d ? 'التوصيل: التسعيرة العامة'
      : `التوصيل: داخل القضاء ${d.insideFee == null ? 'بالعامة' : fmt(d.insideFee)}`
        + ` • إلى قضاء آخر ${d.outsideFee == null ? 'بالعامة' : fmt(d.outsideFee)}`;
    /* v91: قاعدة عمولة ذي قار عدا الناصرية — العمولة الفعلية للمنطقة */
    const pzCommissionRule = () => pzCommissionRules.find((r) => r && r.enabled !== false
      && String(r.governorate || '').includes('ذي قار')) || null;
    const pzNormPlace = (v) => String(v || '').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه')
      .replace(/^(محافظة|قضاء|ناحية)\s+/, '').replace(/^ال/, '').trim();
    function pzEffectiveCommissionText(z) {
      if (z.commissionPercent != null) return `${esc(z.commissionPercent)}٪ (خاصة بالمنطقة)`;
      const rule = pzCommissionRule();
      if (!rule) return 'العامة';
      const place = pzNormPlace(z.district || z.name);
      const gov = pzNormPlace(z.governorate);
      const excluded = (rule.excludedDistricts || []).some((x) => pzNormPlace(x) === place);
      const inDhiQar = gov.includes('ذي قار') || ['شطره', 'رفاعي', 'قلعه سكر', 'غراف', 'دوايه',
        'نصر', 'فجر', 'سوق الشيوخ', 'جبايش', 'فهود', 'اصلاح', 'سيد دخيل', 'بطحاء',
        'كرمه بني سعيد', 'عكيكه', 'فضليه', 'منار'].includes(place);
      return inDhiQar && !excluded
        ? `${esc(rule.commissionPercent)}٪ (قاعدة ذي قار عدا الناصرية)` : 'العامة';
    }
    function pzRenderCommissionRule(card) {
      const box = card.querySelector('[data-commission-rule]');
      if (!box) return;
      const rule = pzCommissionRules.find((r) => r && String(r.governorate || '').includes('ذي قار'));
      if (!rule) {
        box.innerHTML = '<div class="ax-empty">لا قاعدة عمولة محافظة محفوظة بعد.</div>';
        return;
      }
      box.innerHTML = `
        <div class="ax-head"><span class="ax-ic">${icon('wallet')}</span><b>${esc(rule.name)}</b>
          <span class="ax-badge${rule.enabled === false ? ' bad' : ' ok'}">${rule.enabled === false ? 'موقوفة' : 'مفعّلة'}</span></div>
        <p class="ax-sub">عمولة التكسي والتك تك والدلفري/التوصيل مثبتة
          <b>${esc(rule.commissionPercent)}٪</b> لكل أقضية ${esc(rule.governorate)}
          عدا ${(rule.excludedDistricts || []).map(esc).join('، ') || '—'}،
          والمستثنى يبقى على العمولة العامة. لا تغيّر القاعدة أسعار المناطق
          (مثل الرفاعي)، وعمولة منطقة صريحة تضبطها لقضاء بعينه تغلّبها.</p>
        <div class="ax-grid">
          <div class="ax-field"><label>نسبة عمولة القاعدة ٪</label>
            <input class="ax-input" type="number" min="0" max="90" step="any" inputmode="decimal"
              data-cr="commissionPercent" value="${esc(rule.commissionPercent)}"></div>
          <div class="ax-field"><label>الحالة</label>
            <select class="ax-input" data-cr="enabled">
              <option value="true"${rule.enabled === false ? '' : ' selected'}>مفعّلة — تُطبق على الطلبات المنطلقة من أقضية ذي قار عدا الناصرية</option>
              <option value="false"${rule.enabled === false ? ' selected' : ''}>موقوفة — يُستخدم العام/الخاص بالمنطقة</option>
            </select></div>
        </div>
        <div data-cr-msg></div>
        <div class="ax-actions">
          <button type="button" class="ax-btn ax-primary" data-cr-save>${icon('check')}حفظ قاعدة العمولة</button>
        </div>`;
      box.querySelector('[data-cr-save]').addEventListener('click', async (ev) => {
        const msg = box.querySelector('[data-cr-msg]');
        ev.currentTarget.disabled = true;
        try {
          const data = await api(`/api/admin/commission-rules/${encodeURIComponent(rule.id)}`, {
            method: 'PUT', token: token(),
            body: { commissionPercent: num(box.querySelector('[data-cr="commissionPercent"]').value),
              enabled: box.querySelector('[data-cr="enabled"]').value === 'true' },
          });
          pzCommissionRules = data.commissionRules || pzCommissionRules;
          pzRenderCommissionRule(card); pzRenderList(card);
          const done = card.querySelector('[data-cr-msg]');
          if (done) done.innerHTML = '<div class="ax-ok">حُفظت قاعدة العمولة وبدأ تطبيقها على الطلبات الجديدة المنطلقة من أقضية ذي قار عدا الناصرية.</div>';
          toast('حُفظت قاعدة العمولة');
        } catch (e) {
          msg.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
          ev.currentTarget.disabled = false;
        }
      });
    }
    /* v121: كروات مسار ثابتة للتكسي الداخلي من الرفاعي، بالاتجاهين */
    function pzRenderRouteFares(card) {
      const box = card.querySelector('[data-route-fares]');
      if (!box) return;
      if (!pzRouteFares.length) {
        box.innerHTML = '<div class="ax-empty">لا كروات مسار ثابتة محفوظة بعد.</div>';
        return;
      }
      box.innerHTML = `
        <div class="ax-head"><span class="ax-ic">${icon('car')}</span>
          <b>كروات التكسي الداخلي الثابتة — من الرفاعي</b></div>
        <p class="ax-sub">أسعار ثابتة نهائية بالاتجاهين ولكل الفئات (اقتصادية/سوبر/بلس)،
          لا تتغير بالمسافة أو الوقت أو الازدحام، وللتكسي الداخلي فقط —
          لا بين المحافظات ولا التك تك ولا التوصيل.</p>
        ${pzRouteFares.map((r) => `
        <div class="ax-grid" data-route-fare="${esc(r.id)}" style="align-items:end">
          <div class="ax-field"><label>${esc(r.fromDistrict)} ← ${esc(r.toDistrict)} (د.ع)</label>
            <input class="ax-input" type="number" min="1" inputmode="numeric"
              data-rf="fare" value="${esc(r.fare)}"></div>
          <div class="ax-field"><label>الحالة</label>
            <select class="ax-input" data-rf="enabled">
              <option value="true"${r.enabled === false ? '' : ' selected'}>مفعّلة</option>
              <option value="false"${r.enabled === false ? ' selected' : ''}>موقوفة</option>
            </select></div>
          <div class="ax-actions" style="margin:0">
            <button type="button" class="ax-btn ax-primary" data-rf-save>${icon('check')}حفظ الكروة</button>
          </div>
        </div>`).join('')}
        <div data-rf-msg></div>`;
      box.querySelectorAll('[data-route-fare]').forEach((el) => {
        el.querySelector('[data-rf-save]').addEventListener('click', async (ev) => {
          const msg = box.querySelector('[data-rf-msg]');
          ev.currentTarget.disabled = true;
          try {
            const data = await api(`/api/admin/route-fares/${encodeURIComponent(el.dataset.routeFare)}`, {
              method: 'PUT', token: token(),
              body: { fare: num(el.querySelector('[data-rf="fare"]').value),
                enabled: el.querySelector('[data-rf="enabled"]').value === 'true' },
            });
            pzRouteFares = data.routeFares || pzRouteFares;
            pzRenderRouteFares(card);
            const done = card.querySelector('[data-rf-msg]');
            if (done) done.innerHTML = '<div class="ax-ok">حُفظت الكروة الثابتة وبدأ تطبيقها على طلبات التكسي الداخلي الجديدة.</div>';
            toast('حُفظت كروة المسار');
          } catch (e) {
            msg.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
            ev.currentTarget.disabled = false;
          }
        });
      });
    }
    /* v123: تسعيرة داخل القضاء بالكيلومتر بسقف (الرفاعي) */
    function pzRenderDistrictMeteredFares(card) {
      const box = card.querySelector('[data-district-metered-fares]');
      if (!box) return;
      if (!pzDistrictMeteredFares.length) {
        box.innerHTML = '<div class="ax-empty">لا تسعيرة داخل قضاء بالكيلومتر محفوظة بعد.</div>';
        return;
      }
      box.innerHTML = `
        <div class="ax-head"><span class="ax-ic">${icon('car')}</span>
          <b>كروة التكسي الداخلي داخل قضاء الرفاعي — بالكيلومتر بسقف</b></div>
        <p class="ax-sub">داخل القضاء نفسه فقط ولكل الفئات: حد أدنى، وسعر لكل كيلومتر،
          وسقف لا تُتجاوز الكروة مهما طالت المسافة داخل القضاء، بلا وقت أو ذروة.
          مثال: 1-2 كم بالحد الأدنى، 3 كم = 1,500، 4 كم وفوق بالسقف.</p>
        ${pzDistrictMeteredFares.map((r) => `
        <div class="ax-grid" data-district-metered-fare="${esc(r.id)}" style="align-items:end">
          <div class="ax-field"><label>داخل ${esc(r.district)} — الحد الأدنى (د.ع)</label>
            <input class="ax-input" type="number" min="1" inputmode="numeric"
              data-dmf="minFare" value="${esc(r.minFare)}"></div>
          <div class="ax-field"><label>سعر الكيلومتر (د.ع)</label>
            <input class="ax-input" type="number" min="1" inputmode="numeric"
              data-dmf="perKm" value="${esc(r.perKm)}"></div>
          <div class="ax-field"><label>السقف الأقصى (د.ع)</label>
            <input class="ax-input" type="number" min="1" inputmode="numeric"
              data-dmf="maxFare" value="${esc(r.maxFare)}"></div>
          <div class="ax-field"><label>الحالة</label>
            <select class="ax-input" data-dmf="enabled">
              <option value="true"${r.enabled === false ? '' : ' selected'}>مفعّلة</option>
              <option value="false"${r.enabled === false ? ' selected' : ''}>موقوفة</option>
            </select></div>
          <div class="ax-actions" style="margin:0">
            <button type="button" class="ax-btn ax-primary" data-dmf-save>${icon('check')}حفظ التسعيرة</button>
          </div>
        </div>`).join('')}
        <div data-dmf-msg></div>`;
      box.querySelectorAll('[data-district-metered-fare]').forEach((el) => {
        el.querySelector('[data-dmf-save]').addEventListener('click', async (ev) => {
          const msg = box.querySelector('[data-dmf-msg]');
          ev.currentTarget.disabled = true;
          try {
            const data = await api(`/api/admin/district-metered-fares/${encodeURIComponent(el.dataset.districtMeteredFare)}`, {
              method: 'PUT', token: token(),
              body: { minFare: num(el.querySelector('[data-dmf="minFare"]').value),
                perKm: num(el.querySelector('[data-dmf="perKm"]').value),
                maxFare: num(el.querySelector('[data-dmf="maxFare"]').value),
                enabled: el.querySelector('[data-dmf="enabled"]').value === 'true' },
            });
            pzDistrictMeteredFares = data.districtMeteredFares || pzDistrictMeteredFares;
            pzRenderDistrictMeteredFares(card);
            const done = card.querySelector('[data-dmf-msg]');
            if (done) done.innerHTML = '<div class="ax-ok">حُفظت تسعيرة داخل القضاء وبدأ تطبيقها على طلبات التكسي الداخلي الجديدة.</div>';
            toast('حُفظت تسعيرة داخل القضاء');
          } catch (e) {
            msg.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
            ev.currentTarget.disabled = false;
          }
        });
      });
    }
    function pzFillDelivery(root, delivery) {
      pzEl(root, 'deliveryOn').checked = Boolean(delivery);
      pzEl(root, 'deliveryInsideFee').value = delivery ? (delivery.insideFee ?? '') : '';
      pzEl(root, 'deliveryOutsideFee').value = delivery ? (delivery.outsideFee ?? '') : '';
    }
    function pzReadDelivery(root) {
      if (!pzEl(root, 'deliveryOn').checked) return null;
      const fee = (k) => pzEl(root, k).value.trim() === '' ? null : num(pzEl(root, k).value);
      return { insideFee: fee('deliveryInsideFee'), outsideFee: fee('deliveryOutsideFee') };
    }
    function pzResetForm(card) {
      pzEditingId = null;
      ['name', 'governorate', 'district', 'commissionPercent'].forEach((k) => { pzEl(card, k).value = ''; });
      pzEl(card, 'radiusKm').value = 8;
      pzEl(card, 'enabled').value = 'true';
      pzEl(card, 'usePin').checked = true;
      pzFillSpec(card, 'tuktuk', null); pzFillSpec(card, 'taxi', null); pzFillDelivery(card, null);
      card.querySelector('[data-pz-title]').textContent = 'إضافة منطقة جديدة';
      card.querySelector('[data-pz-save]').innerHTML = `${icon('check')}حفظ المنطقة`;
      card.querySelector('[data-pz-cancel]').classList.add('hidden');
      card.querySelector('[data-pz-msg]').innerHTML = '';
    }
    function pzRenderList(card) {
      const list = card.querySelector('[data-pz-list]');
      list.innerHTML = pzZones.length ? pzZones.map((z) => `
        <div class="ax-item" data-pz-zone="${esc(z.id)}">
          <div class="ax-head"><span class="ax-ic">${icon('pin')}</span><b>${esc(z.name)}</b>
            <span class="ax-badge${z.enabled === false ? ' bad' : ' ok'}">${z.enabled === false ? 'موقوفة' : 'مفعّلة'}</span></div>
          <div class="ax-kv"><span>المحافظة / القضاء</span><b>${esc(z.governorate || '—')} / ${esc(z.district || '—')}</b></div>
          <div class="ax-kv"><span>الدبوس ونصف القطر</span><b>${z.lat != null ? `${esc(z.radiusKm)} كم حول الدبوس` : 'بالاسم فقط'}</b></div>
          <div class="ax-kv"><span>الأسعار</span><b>${esc(pzSpecText(z.tuktuk, 'تك تك'))}<br>${esc(pzSpecText(z.taxi, 'تكسي'))}<br>${esc(pzDeliveryText(z.delivery))}</b></div>
          <div class="ax-kv"><span>عمولة المنطقة الفعلية</span><b>${pzEffectiveCommissionText(z)}</b></div>
          <div class="ax-actions">
            <button type="button" class="ax-btn ax-outline" data-pz-edit>تعديل</button>
            <button type="button" class="ax-btn ax-danger" data-pz-del>حذف</button>
          </div><div data-pz-item-msg></div>
        </div>`).join('')
        : '<div class="ax-empty">لا مناطق مسعّرة بعد — كل الطلبات بالسعر العام. أضف أول قضاء من النموذج أعلاه.</div>';
      list.querySelectorAll('[data-pz-zone]').forEach((el) => {
        const zone = pzZones.find((z) => z.id === el.dataset.pzZone);
        el.querySelector('[data-pz-edit]').addEventListener('click', () => {
          pzEditingId = zone.id;
          pzEl(card, 'name').value = zone.name || '';
          pzEl(card, 'governorate').value = zone.governorate || '';
          pzEl(card, 'district').value = zone.district || '';
          pzEl(card, 'radiusKm').value = zone.radiusKm ?? 8;
          pzEl(card, 'commissionPercent').value = zone.commissionPercent ?? '';
          pzEl(card, 'enabled').value = zone.enabled === false ? 'false' : 'true';
          pzEl(card, 'usePin').checked = zone.lat != null;
          pzFillSpec(card, 'tuktuk', zone.tuktuk); pzFillSpec(card, 'taxi', zone.taxi); pzFillDelivery(card, zone.delivery);
          card.querySelector('[data-pz-title]').textContent = 'تعديل منطقة: ' + zone.name;
          card.querySelector('[data-pz-save]').innerHTML = `${icon('check')}حفظ التعديل`;
          card.querySelector('[data-pz-cancel]').classList.remove('hidden');
          if (pzMap && zone.lat != null) pzMap.setView([zone.lat, zone.lng], 12);
          card.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
        el.querySelector('[data-pz-del]').addEventListener('click', async (ev) => {
          if (T.confirmDialog && !await T.confirmDialog(`حذف منطقة «${zone.name}» نهائياً؟ ترجع طلباتها للسعر العام.`)) return;
          ev.currentTarget.disabled = true;
          try {
            const data = await api(`/api/admin/pricing-zones/${encodeURIComponent(zone.id)}`,
              { method: 'DELETE', token: token() });
            pzZones = data.zones || [];
            if (pzEditingId === zone.id) pzResetForm(card);
            pzRenderList(card); toast('حُذفت المنطقة');
          } catch (e) {
            el.querySelector('[data-pz-item-msg]').innerHTML = `<div class="ax-err" style="margin-top:12px">${esc(e.message || 'تعذّر الحذف')}</div>`;
            ev.currentTarget.disabled = false;
          }
        });
      });
    }
    async function pzLoad(card) {
      try {
        const data = await api('/api/admin/pricing-zones', { token: token() });
        pzZones = Array.isArray(data.zones) ? data.zones : [];
        pzCommissionRules = Array.isArray(data.commissionRules) ? data.commissionRules : [];
        pzRouteFares = Array.isArray(data.routeFares) ? data.routeFares : [];
        pzDistrictMeteredFares = Array.isArray(data.districtMeteredFares) ? data.districtMeteredFares : [];
      } catch (e) {
        card.querySelector('[data-pz-list]').innerHTML =
          `<div class="ax-err">${esc(e.message || 'تعذّر تحميل المناطق')}</div>`;
        return;
      }
      pzRenderCommissionRule(card);
      pzRenderRouteFares(card);
      pzRenderDistrictMeteredFares(card);
      pzRenderList(card);
    }
    function injectPricingZones() {
      if (!token() || document.querySelector('[data-pz-card]')) return;
      const sec = document.getElementById('secPricing');
      if (!sec) return;
      const card = document.createElement('div');
      card.className = 'ax-card'; card.dataset.pzCard = '1';
      card.innerHTML = `
        <h3>${icon('pin')}أسعار المناطق — قضاء / محافظة</h3>
        <p class="ax-sub">سعر خاص لقضاء أو محافظة يغلّب السعر العام عند انطلاق الرحلة منها، للتك تك والتكسي
          (ثابت أو محسوب) مع عمولة اختيارية. يُحدَّد قضاء الانطلاق تلقائياً من موقع الزبون،
          وإن لم توجد منطقة مطابقة يُستخدم السعر العام. الزبون يرى السعر النهائي فقط قبل التأكيد.
          وسعر التوصيل هنا لقضاء المحل: داخل نفس القضاء بسعر، وإلى قضاء آخر بسعر مختلف
          (مثال: مطعم بالرفاعي توصيله داخل الرفاعي 1000، وإلى قلعة سكر بسعر آخر) —
          وسعر المحل الخاص إن وُجد يبقى هو المطبق.</p>
        <div class="ax-item" data-commission-rule style="margin-bottom:16px">
          <div class="ax-empty">جارٍ تحميل قاعدة عمولة ذي قار…</div>
        </div>
        <div class="ax-item" data-route-fares style="margin-bottom:16px">
          <div class="ax-empty">جارٍ تحميل كروات التكسي الداخلي الثابتة…</div>
        </div>
        <div class="ax-item" data-district-metered-fares style="margin-bottom:16px">
          <div class="ax-empty">جارٍ تحميل تسعيرة داخل قضاء الرفاعي…</div>
        </div>
        <h4 data-pz-title style="margin:0 0 12px;font-size:15px;font-weight:900;color:#0d211b">إضافة منطقة جديدة</h4>
        <div class="ax-grid">
          <div class="ax-field"><label>ابحث عن القضاء/المحافظة بالاسم</label>
            <div style="display:flex;gap:8px">
              <input class="ax-input" type="text" data-pz="search" placeholder="مثال: قضاء الناصرية">
              <button type="button" class="ax-btn ax-outline" data-pz-search-btn style="flex:none">بحث</button>
            </div><div data-pz-results style="margin-top:8px"></div></div>
          <div class="ax-field"><label>اسم المنطقة كما يظهر عندك</label>
            <input class="ax-input" type="text" data-pz="name" placeholder="مثال: الناصرية"></div>
          <div class="ax-field"><label>المحافظة (تُملأ من الدبوس ويمكن تعديلها)</label>
            <input class="ax-input" type="text" data-pz="governorate"></div>
          <div class="ax-field"><label>القضاء (يُملأ من الدبوس؛ اتركه فارغاً إن كان السعر للمحافظة كلها)</label>
            <input class="ax-input" type="text" data-pz="district"></div>
        </div>
        <div class="ax-field"><label>أو حرّك الخريطة تحت الدبوس المركزي لتحديد مركز المنطقة</label>
          <div style="position:relative">
            <div id="pzMap" style="height:260px;border-radius:16px;overflow:hidden;border:1.5px solid #dce8e1;z-index:0"></div>
            <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-100%);z-index:500;pointer-events:none;color:#d92d20;font-size:34px;line-height:1">${icon('pin')}</div>
          </div></div>
        <div class="ax-grid">
          <div class="ax-field"><label><input type="checkbox" data-pz="usePin" checked style="width:20px;height:20px;vertical-align:-4px">
            مطابقة أيضاً بالقرب من الدبوس ضمن نصف القطر</label></div>
          <div class="ax-field"><label>نصف القطر حول الدبوس (كم)</label>
            <input class="ax-input" type="number" min="0.5" max="100" step="any" inputmode="decimal" data-pz="radiusKm" value="8"></div>
          <div class="ax-field"><label>نسبة عمولة المنطقة ٪ (فارغة = العامة)</label>
            <input class="ax-input" type="number" min="0" max="90" step="any" inputmode="decimal" data-pz="commissionPercent" placeholder="العامة"></div>
          <div class="ax-field"><label>الحالة</label>
            <select class="ax-input" data-pz="enabled">
              <option value="true">مفعّلة — تُطبق أسعارها</option>
              <option value="false">موقوفة — يُستخدم العام</option></select></div>
        </div>
        <div class="ax-grid">${pzSpecFields('tuktuk', 'سعر التك تك في المنطقة')}${pzSpecFields('taxi', 'سعر التكسي في المنطقة')}
          <div class="ax-group"><h4>${icon('bike')}سعر التوصيل من محلات هذه المنطقة</h4>
            <div class="ax-field"><label><input type="checkbox" data-pz="deliveryOn" style="width:20px;height:20px;vertical-align:-4px">
              سعر توصيل خاص لهذا القضاء (بدون تفعيل تُستخدم التسعيرة العامة بالمسافة)</label></div>
            <div class="ax-field"><label>التوصيل داخل نفس القضاء (د.ع)</label>
              <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="deliveryInsideFee" placeholder="1000"></div>
            <div class="ax-field"><label>التوصيل إلى قضاء آخر (د.ع)</label>
              <input class="ax-input" type="number" min="0" inputmode="numeric" data-pz="deliveryOutsideFee" placeholder="مثال: 3000"></div>
            <p class="ax-sub">اترك أيّاً منهما فارغاً ليُحسب بالتسعيرة العامة. يُحدَّد قضاء المحل وقضاء الزبون
              تلقائياً من مواقعهما، ويظهر السعر للزبون قبل التأكيد ويُحسب أجر الدلفري وعمولته منه.</p>
          </div></div>
        <p class="ax-sub" style="margin-top:10px">سعر التكسي في المنطقة للفئة الاقتصادية، وسوبر ×1.25 وبلس ×1.5 تلقائياً.
          رحلات بين المحافظات تبقى بتسعيرتها العامة.</p>
        <div data-pz-msg></div>
        <div class="ax-actions">
          <button type="button" class="ax-btn ax-primary" data-pz-save>${icon('check')}حفظ المنطقة</button>
          <button type="button" class="ax-btn ax-outline hidden" data-pz-cancel>إلغاء التعديل</button>
        </div>
        <h4 style="margin:20px 0 12px;font-size:15px;font-weight:900;color:#0d211b">المناطق المسعّرة</h4>
        <div data-pz-list><div class="ax-empty">جارٍ التحميل…</div></div>`;
      sec.appendChild(card);
      if (typeof L !== 'undefined' && T.initMap) {
        pzMap = T.initMap('pzMap', [31.0, 46.2], 7);
        pzMap.on('moveend', () => {
          clearTimeout(pzMoveTimer);
          pzMoveTimer = setTimeout(async () => {
            const c = pzMap.getCenter();
            const a = T.reverseArea ? await T.reverseArea(c.lat, c.lng) : null;
            if (!a) return;
            if (a.governorate) pzEl(card, 'governorate').value = a.governorate;
            if (a.district) pzEl(card, 'district').value = a.district;
            if (!pzEl(card, 'name').value.trim() && a.district) pzEl(card, 'name').value = a.district;
          }, 400);
        });
        setTimeout(() => pzMap.invalidateSize(), 300);
      }
      const navBtn = document.querySelector('[data-section="pricing"]');
      if (navBtn) navBtn.addEventListener('click', () => {
        setTimeout(() => { if (pzMap) pzMap.invalidateSize(); pzLoad(card); }, 150);
      });
      card.querySelector('[data-pz-search-btn]').addEventListener('click', async (ev) => {
        const q = pzEl(card, 'search').value.trim();
        const box = card.querySelector('[data-pz-results]');
        if (!q) { box.innerHTML = '<div class="ax-err">اكتب اسم القضاء أو المحافظة أولاً</div>'; return; }
        ev.currentTarget.disabled = true; box.innerHTML = '<div class="ax-empty">جارٍ البحث…</div>';
        try {
          const places = T.searchPlaces ? await T.searchPlaces(q) : [];
          box.innerHTML = places.length ? places.map((pl, i) =>
            `<button type="button" class="ax-chip" data-pz-place="${i}" style="display:block;width:100%;text-align:start;margin-bottom:6px;height:auto;padding:10px 14px">${esc(pl.name)}<br><small>${esc(pl.detail || '')}</small></button>`).join('')
            : '<div class="ax-empty">لا نتائج — جرّب اسماً آخر أو حدّد الدبوس على الخريطة</div>';
          box.querySelectorAll('[data-pz-place]').forEach((btn) => btn.addEventListener('click', () => {
            const pl = places[Number(btn.dataset.pzPlace)];
            pzEl(card, 'name').value = String(pl.name || '').split('،')[0].trim();
            if (pzMap) pzMap.setView([pl.lat, pl.lng], 12);
            box.innerHTML = '';
          }));
        } catch (e) {
          box.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر البحث الآن')}</div>`;
        }
        ev.currentTarget.disabled = false;
      });
      card.querySelector('[data-pz-cancel]').addEventListener('click', () => pzResetForm(card));
      card.querySelector('[data-pz-save]').addEventListener('click', async (ev) => {
        const msg = card.querySelector('[data-pz-msg]');
        const center = pzMap ? pzMap.getCenter() : null;
        const usePin = pzEl(card, 'usePin').checked && center;
        const body = {
          name: pzEl(card, 'name').value.trim(),
          governorate: pzEl(card, 'governorate').value.trim(),
          district: pzEl(card, 'district').value.trim(),
          lat: usePin ? center.lat : null, lng: usePin ? center.lng : null,
          radiusKm: num(pzEl(card, 'radiusKm').value, 8),
          commissionPercent: pzEl(card, 'commissionPercent').value.trim() === ''
            ? null : num(pzEl(card, 'commissionPercent').value),
          enabled: pzEl(card, 'enabled').value === 'true',
          tuktuk: pzReadSpec(card, 'tuktuk'), taxi: pzReadSpec(card, 'taxi'),
          delivery: pzReadDelivery(card),
        };
        ev.currentTarget.disabled = true;
        try {
          const data = pzEditingId
            ? await api(`/api/admin/pricing-zones/${encodeURIComponent(pzEditingId)}`,
              { method: 'PUT', token: token(), body })
            : await api('/api/admin/pricing-zones', { method: 'POST', token: token(), body });
          pzZones = data.zones || pzZones;
          pzResetForm(card); pzRenderList(card);
          msg.innerHTML = '<div class="ax-ok">حُفظت المنطقة وبدأ تطبيق سعرها على الطلبات المنطلقة منها.</div>';
          toast('حُفظت منطقة التسعير');
        } catch (e) {
          msg.innerHTML = `<div class="ax-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
        }
        ev.currentTarget.disabled = false;
      });
      pzLoad(card);
    }

    function inject() {
      injectPricingZones();
      if (!token() || document.querySelector('[data-section="expansions"]')) return;
      const nav = document.getElementById('adminNav');
      const main = document.querySelector('.admin-main');
      if (!nav || !main) return;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.dataset.section = 'expansions';
      btn.innerHTML = `${icon('box')}<span class="lbl">التوسعات</span>`;
      nav.appendChild(btn);
      section = document.createElement('section');
      section.id = 'secExpansions';
      section.className = 'admin-sec';
      main.appendChild(section);
      btn.addEventListener('click', () => {
        nav.querySelectorAll('[data-section]').forEach((b) => b.classList.toggle('on', b === btn));
        main.querySelectorAll('.admin-sec').forEach((s) => s.classList.toggle('on', s === section));
        const title = document.getElementById('adminTitle');
        if (title) title.textContent = 'التوسعات — طرود ونقل وعروض ذكية';
        render();
      });
      nav.querySelectorAll('[data-section]:not([data-section="expansions"])').forEach((b) =>
        b.addEventListener('click', () => { section.classList.remove('on'); btn.classList.remove('on'); }));
    }
    function init() {
      inject();
      let tries = 0;
      const iv = setInterval(() => { tries += 1; inject(); if (tries >= 20) clearInterval(iv); }, 2000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.AdminExpansions = { render };
  } catch (e) {
    if (window.console) console.warn('[admin-expansions] disabled:', e && e.message);
  }
})();
