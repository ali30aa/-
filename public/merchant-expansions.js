'use strict';
/* وصلني v29 — توسعات التاجر (يُحمّل بعد merchant.js): حجوزات طاولات، إعداد الطاولات،
   إكمال استلام ذاتي برمز، عروض ذكية. آمن إن غابت الجلسة أو العناصر — لا يكسر الصفحة. */
(() => {
  try {
    const T = window.Taxi || {};
    const esc = T.esc || ((s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const icon = T.icon || (() => '');
    const toast = T.toast || ((m) => { if (T.alertDialog) T.alertDialog(m); });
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
    const token = () => { const s = session.get('merchant'); return (s && s.token) || null; };
    const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
    const statusText = (s) => ({ pending: 'بانتظار قرارك', confirmed: 'مؤكد', approved: 'مقبول',
      rejected: 'مرفوض', cancelled: 'ملغي', completed: 'اكتمل' }[s] || (T.statusLabel ? T.statusLabel(s) : s) || '—');

    const style = document.createElement('style');
    style.textContent = `
      .mx-sec{display:none}.mx-sec.on{display:block}
      .mx-card{background:#fff;border:1px solid #e9e0f7;border-radius:22px;padding:16px;margin-bottom:14px;box-shadow:0 8px 26px rgba(59,15,110,.08)}
      .mx-card>h3{font-size:16px;font-weight:900;color:#2a0a4a;margin:0 0 4px;display:flex;align-items:center;gap:8px}
      .mx-card>h3 .ic{color:#7c3aed}
      .mx-sub{font-size:13px;color:#7a6a96;line-height:1.75;margin:0 0 12px}
      .mx-item{border:1.5px solid #e9e0f7;border-radius:17px;padding:14px;margin-bottom:11px;background:#fff}
      .mx-head{display:flex;align-items:center;gap:10px;margin-bottom:6px}
      .mx-ic{width:42px;height:42px;flex:none;border-radius:13px;background:#f3ecfe;color:#5b21b6;display:flex;align-items:center;justify-content:center}
      .mx-badge{margin-inline-start:auto;font-size:12px;font-weight:800;padding:4px 11px;border-radius:999px;background:#fff6db;color:#6b4e00;border:1px solid #f3d67b}
      .mx-badge.ok{background:#e2f4ee;color:#065f4a;border-color:#bfe3d4}.mx-badge.bad{background:#fdecea;color:#8c1d15;border-color:#f3b8b3}
      .mx-kv{display:flex;justify-content:space-between;gap:14px;font-size:13.5px;padding:4px 0;line-height:1.65}
      .mx-kv span{color:#7a6a96}.mx-kv b{text-align:end}
      .mx-field{margin-bottom:12px}.mx-field label{display:block;font-size:13.5px;font-weight:700;color:#3d2a5c;margin-bottom:6px}
      .mx-input{width:100%;min-height:52px;border:1.5px solid #e9e0f7;border-radius:15px;background:#fdfbff;padding:10px 14px;
        font-size:16px;color:#241036;font-family:inherit;box-sizing:border-box}
      .mx-input:focus{outline:none;border-color:#7c3aed;box-shadow:0 0 0 3px rgba(124,58,237,.18)}
      textarea.mx-input{min-height:80px;resize:vertical;line-height:1.6}
      .mx-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px}
      .mx-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:12px}
      .mx-btn{flex:1;min-width:130px;display:flex;align-items:center;justify-content:center;gap:8px;min-height:52px;border-radius:16px;
        font-weight:900;font-size:15px;font-family:inherit;cursor:pointer;border:none;padding:10px 14px}
      .mx-btn:active{transform:scale(.98)}.mx-btn[disabled]{opacity:.55;pointer-events:none}
      .mx-primary{background:linear-gradient(140deg,#3b0f6e,#5b21b6 55%,#7c3aed);color:#fff;box-shadow:0 10px 24px rgba(91,33,182,.32)}
      .mx-gold{background:linear-gradient(135deg,#ffd23e,#ffc61a 55%,#f5a800);color:#433200}
      .mx-outline{background:#fff;border:1.5px solid #ddd0f5;color:#3d2a5c}
      .mx-danger{background:#fdecea;color:#d92d20}
      .mx-switch-row{display:flex;align-items:center;gap:12px;padding:6px 0}
      .mx-switch{position:relative;width:58px;height:34px;flex:none;border-radius:999px;background:#ddd0f5;border:none;cursor:pointer;transition:background .2s}
      .mx-switch::after{content:"";position:absolute;top:4px;inset-inline-start:4px;width:26px;height:26px;border-radius:50%;
        background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.25);transition:transform .2s}
      .mx-switch.on{background:#7c3aed}.mx-switch.on::after{transform:translateX(-24px)}
      .mx-empty{text-align:center;padding:24px 16px;color:#7a6a96;font-size:14px;line-height:1.8}
      .mx-err{background:#fdecea;border:1.5px solid #f3b8b3;border-radius:15px;padding:12px 14px;font-size:14px;color:#8c1d15;margin-bottom:12px;line-height:1.7}
      .mx-ok{background:#f3ecfe;border:1.5px solid #e9e0f7;border-radius:15px;padding:12px 14px;font-size:14px;color:#2a0a4a;margin-bottom:12px;line-height:1.75}
      .mx-chips{display:flex;flex-wrap:wrap;gap:8px}
      .mx-chip{min-height:44px;padding:8px 16px;border-radius:999px;border:1.5px solid #ddd0f5;background:#fff;font-weight:800;
        font-size:14px;color:#3d2a5c;font-family:inherit;cursor:pointer}
      .mx-chip.on{background:linear-gradient(140deg,#3b0f6e,#7c3aed);border-color:transparent;color:#fff}`;
    document.head.appendChild(style);

    let section = null;
    function reservationHtml(r) {
      const pending = ['pending', 'new'].includes(r.status) || !r.status;
      return `<div class="mx-item" data-mx-res="${esc(r.id)}">
        <div class="mx-head"><span class="mx-ic">${icon('calendar')}</span>
          <b>${esc(r.customerName || r.passengerName || (r.customer && r.customer.name) || 'زبون')}</b>
          <span class="mx-badge${r.status === 'confirmed' || r.status === 'approved' ? ' ok' : r.status === 'rejected' || r.status === 'cancelled' ? ' bad' : ''}">${esc(statusText(r.status))}</span></div>
        ${r.sourceName ? `<div class="mx-kv"><span>المطعم</span><b>${esc(r.sourceName)}</b></div>` : ''}
        <div class="mx-kv"><span>التاريخ والوقت</span><b>${esc(r.date || '')}${r.time ? ' — ' + esc(r.time) : ''}</b></div>
        ${r.partySize ? `<div class="mx-kv"><span>عدد الأشخاص</span><b>${esc(r.partySize)}</b></div>` : ''}
        ${(r.customerPhone || (r.customer && r.customer.phone)) ? `<div class="mx-kv"><span>هاتف الزبون</span><b dir="ltr">${esc(r.customerPhone || r.customer.phone)}</b></div>` : ''}
        ${r.note ? `<div class="mx-kv"><span>ملاحظة</span><b>${esc(r.note)}</b></div>` : ''}
        ${pending ? `<div class="mx-actions">
          <button type="button" class="mx-btn mx-primary" data-mx-accept>${icon('check')}قبول الحجز</button>
          <button type="button" class="mx-btn mx-danger" data-mx-reject>رفض</button></div>
          <div data-mx-msg></div>` : ''}
      </div>`;
    }
    function sourceHtml(s) {
      const tb = s.tableBooking || {};
      const type = s.type || s.sourceType || 'restaurant';
      return `<div class="mx-item" data-mx-source="${esc(s.id)}" data-mx-type="${esc(type)}">
        <div class="mx-head"><span class="mx-ic">${icon(type === 'store' ? 'store' : 'food')}</span><b>${esc(s.name || '—')}</b></div>
        <div class="mx-switch-row"><div style="flex:1"><b>حجز الطاولات مفعّل</b>
          <div style="font-size:12.5px;color:#7a6a96">يظهر مطعمك للزبائن ضمن حجوزات الطاولات</div></div>
          <button type="button" class="mx-switch${tb.enabled ? ' on' : ''}" data-mx-tb-enabled role="switch"
            aria-checked="${!!tb.enabled}" aria-label="تفعيل حجز الطاولات"></button></div>
        <div class="mx-grid2" style="margin-top:10px">
          <div class="mx-field"><label>سعة الطاولات (عدد الأشخاص)</label>
            <input class="mx-input" type="number" min="0" inputmode="numeric" data-mx-tb-capacity value="${esc(tb.capacity ?? '')}" placeholder="مثال: 40"></div>
          <div class="mx-field"><label>أوقات الحجز (افصل بفاصلة)</label>
            <input class="mx-input" type="text" dir="ltr" data-mx-tb-slots
              value="${esc(Array.isArray(tb.slots) ? tb.slots.join(', ') : (tb.slots || ''))}" placeholder="12:00, 14:00, 19:00"></div>
        </div>
        <div data-mx-msg></div>
        <button type="button" class="mx-btn mx-primary" data-mx-tb-save>${icon('check')}حفظ إعداد الطاولات</button>
      </div>`;
    }
    async function render() {
      if (!section) return;
      section.innerHTML = '<div class="mx-card"><div class="mx-empty">جارٍ التحميل…</div></div>';
      let data;
      try { data = await api('/api/merchant/expansions', { token: token() }); }
      catch (e) {
        section.innerHTML = `<div class="mx-card"><div class="mx-err">${esc(e.message || 'تعذّر التحميل')}</div>
          <button type="button" class="mx-btn mx-outline" data-mx-retry>حاول مجدداً</button></div>`;
        section.querySelector('[data-mx-retry]').addEventListener('click', render);
        return;
      }
      const reservations = Array.isArray(data.reservations) ? data.reservations : [];
      const sources = Array.isArray(data.sources) ? data.sources : [];
      sources0 = sources;
      section.innerHTML = `
        <div class="mx-card"><h3>${icon('calendar')}حجوزات الطاولات</h3>
          <p class="mx-sub">طلبات حجز الطاولات من الزبائن — اقبلها أو ارفضها مع سبب واضح يصل الزبون.</p>
          ${reservations.length ? reservations.map(reservationHtml).join('')
            : '<div class="mx-empty">لا حجوزات طاولات بعد. فعّل حجز الطاولات لمطعمك من الأسفل لتصلك الطلبات.</div>'}
        </div>
        <div class="mx-card"><h3>${icon('food')}إعداد طاولات مطاعمي</h3>
          <p class="mx-sub">لكل مطعم: التفعيل والسعة وأوقات الحجز المتاحة للزبائن.</p>
          ${sources.length ? sources.map(sourceHtml).join('')
            : '<div class="mx-empty">لا مصادر مرتبطة بحسابك بعد.</div>'}
        </div>
        <div class="mx-card"><h3>${icon('bag')}إكمال استلام ذاتي (Pickup)</h3>
          <p class="mx-sub">عند وصول زبون الاستلام الذاتي، أدخل رقم الطلب ورمز الاستلام الذي يظهر عنده لإكمال الطلب.</p>
          <div class="mx-grid2">
            <div class="mx-field"><label>رقم الطلب</label>
              <input class="mx-input" type="text" data-mx-pickup-id placeholder="رقم الطلب كما يظهر في الطلبات"></div>
            <div class="mx-field"><label>رمز الاستلام</label>
              <input class="mx-input" type="text" inputmode="numeric" dir="ltr" data-mx-pickup-code placeholder="----"></div>
          </div>
          <div data-mx-pickup-msg></div>
          <button type="button" class="mx-btn mx-gold" data-mx-pickup-send>${icon('check')}إكمال الاستلام</button>
        </div>
        <div class="mx-card"><h3>${icon('ticket')}إنشاء عرض ذكي</h3>
          <p class="mx-sub">يصل عرضك فقط للزبائن القريبين الذين وافقوا على العروض الذكية واختاروا هذا الاهتمام، وضمن سقفهم الأسبوعي.</p>
          <div class="mx-field"><label>عنوان العرض</label>
            <input class="mx-input" type="text" maxlength="90" data-mx-offer-title placeholder="مثال: خصم ٢٠٪ على المشويات اليوم"></div>
          <div class="mx-field"><label>نص العرض</label>
            <textarea class="mx-input" maxlength="300" data-mx-offer-body placeholder="تفاصيل العرض وشروطه باختصار"></textarea></div>
          <div class="mx-field"><label>الاهتمام</label><div class="mx-chips" data-mx-offer-interest>
            ${[['restaurant', 'مطاعم'], ['market', 'سوبر ماركت'], ['taxi', 'تكسي'], ['parcel', 'طرود']].map(([v, lbl], i) =>
              `<button type="button" class="mx-chip${i === 0 ? ' on' : ''}" data-v="${v}">${lbl}</button>`).join('')}
          </div></div>
          <div class="mx-grid2">
            <div class="mx-field"><label>رمز خصم (اختياري)</label>
              <input class="mx-input" type="text" dir="ltr" data-mx-offer-coupon placeholder="WASSALNI20"></div>
            <div class="mx-field"><label>نطاق الوصول (كم)</label>
              <input class="mx-input" type="number" min="1" max="50" inputmode="numeric" data-mx-offer-radius value="5"></div>
          </div>
          <div class="mx-grid2">
            <div class="mx-field"><label>يبدأ</label><input class="mx-input" type="datetime-local" data-mx-offer-start></div>
            <div class="mx-field"><label>ينتهي</label><input class="mx-input" type="datetime-local" data-mx-offer-end></div>
          </div>
          <div data-mx-offer-msg></div>
          <button type="button" class="mx-btn mx-primary" data-mx-offer-send>${icon('send')}نشر العرض الذكي</button>
        </div>
        <button type="button" class="mx-btn mx-outline" data-mx-refresh>${icon('refresh')}تحديث</button>`;
      bind(data);
    }
    function bind() {
      section.querySelector('[data-mx-refresh]').addEventListener('click', render);
      section.querySelectorAll('[data-mx-res]').forEach((el) => {
        const id = encodeURIComponent(el.dataset.mxRes);
        const decide = async (btn, accept) => {
          let reason;
          if (!accept) {
            reason = await T.promptDialog('سبب الرفض (يصل الزبون):', 'لا طاولات متاحة في هذا الوقت');
            if (reason === null) return;
          }
          btn.disabled = true;
          try {
            await api(`/api/merchant/table-reservations/${id}/decide`,
              { method: 'POST', token: token(), body: { accept, reason: reason || undefined } });
            toast(accept ? 'تم قبول الحجز' : 'تم رفض الحجز');
            render();
          } catch (e) {
            el.querySelector('[data-mx-msg]').innerHTML = `<div class="mx-err" style="margin-top:12px">${esc(e.message || 'تعذّر تنفيذ القرار')}</div>`;
            btn.disabled = false;
          }
        };
        const a = el.querySelector('[data-mx-accept]'); if (a) a.addEventListener('click', () => decide(a, true));
        const r = el.querySelector('[data-mx-reject]'); if (r) r.addEventListener('click', () => decide(r, false));
      });
      section.querySelectorAll('[data-mx-source]').forEach((el) => {
        const toggle = el.querySelector('[data-mx-tb-enabled]');
        toggle.addEventListener('click', () => {
          toggle.classList.toggle('on');
          toggle.setAttribute('aria-checked', String(toggle.classList.contains('on')));
        });
        el.querySelector('[data-mx-tb-save]').addEventListener('click', async (ev) => {
          const btn = ev.currentTarget; btn.disabled = true;
          const slotsRaw = el.querySelector('[data-mx-tb-slots]').value.trim();
          try {
            await api(`/api/merchant/sources/${encodeURIComponent(el.dataset.mxType)}/${encodeURIComponent(el.dataset.mxSource)}/table-booking`,
              { method: 'PUT', token: token(), body: {
                enabled: toggle.classList.contains('on'),
                capacity: num(el.querySelector('[data-mx-tb-capacity]').value, 0) || undefined,
                slots: slotsRaw ? slotsRaw.split(/[،,]/).map((s) => s.trim()).filter(Boolean) : [] } });
            toast('حُفظ إعداد الطاولات');
            render();
          } catch (e) {
            el.querySelector('[data-mx-msg]').innerHTML = `<div class="mx-err">${esc(e.message || 'تعذّر الحفظ')}</div>`;
            btn.disabled = false;
          }
        });
      });
      section.querySelector('[data-mx-pickup-send]').addEventListener('click', async (ev) => {
        const orderId = section.querySelector('[data-mx-pickup-id]').value.trim();
        const code = section.querySelector('[data-mx-pickup-code]').value.trim();
        const msg = section.querySelector('[data-mx-pickup-msg]');
        if (!orderId || !code) { msg.innerHTML = '<div class="mx-err">أدخل رقم الطلب ورمز الاستلام</div>'; return; }
        ev.currentTarget.disabled = true;
        try {
          await api(`/api/merchant/orders/${encodeURIComponent(orderId)}/pickup-complete`,
            { method: 'POST', token: token(), body: { code } });
          msg.innerHTML = '<div class="mx-ok">اكتمل الاستلام الذاتي بنجاح.</div>';
          section.querySelector('[data-mx-pickup-id]').value = '';
          section.querySelector('[data-mx-pickup-code]').value = '';
        } catch (e) { msg.innerHTML = `<div class="mx-err">${esc(e.message || 'تعذّر إكمال الاستلام — تأكد من الرقم والرمز')}</div>`; }
        ev.currentTarget.disabled = false;
      });
      let interest = 'restaurant';
      section.querySelectorAll('[data-mx-offer-interest] .mx-chip').forEach((c) => c.addEventListener('click', () => {
        section.querySelectorAll('[data-mx-offer-interest] .mx-chip').forEach((x) => x.classList.remove('on'));
        c.classList.add('on'); interest = c.dataset.v;
      }));
      section.querySelector('[data-mx-offer-send]').addEventListener('click', async (ev) => {
        const val = (sel) => (section.querySelector(sel) || {}).value || '';
        const msg = section.querySelector('[data-mx-offer-msg]');
        const title = val('[data-mx-offer-title]').trim();
        if (!title) { msg.innerHTML = '<div class="mx-err">عنوان العرض مطلوب</div>'; return; }
        ev.currentTarget.disabled = true;
        let lat; let lng;
        const src = sources0[0];
        if (src && src.lat !== undefined) { lat = src.lat; lng = src.lng; }
        if (lat === undefined && T.geolocate) {
          try { const p = await T.geolocate(); lat = p.lat; lng = p.lng; } catch { /* الخادم يقرر */ }
        }
        try {
          await api('/api/merchant/smart-offers', { method: 'POST', token: token(), body: {
            title, body: val('[data-mx-offer-body]').trim() || undefined, interest,
            startsAt: val('[data-mx-offer-start]') ? new Date(val('[data-mx-offer-start]')).toISOString() : undefined,
            endsAt: val('[data-mx-offer-end]') ? new Date(val('[data-mx-offer-end]')).toISOString() : undefined,
            lat, lng, radiusKm: num(val('[data-mx-offer-radius]'), 5),
            couponCode: val('[data-mx-offer-coupon]').trim() || undefined } });
          msg.innerHTML = '<div class="mx-ok">نُشر العرض الذكي — سيصل الزبائن الموافقين القريبين ضمن سقفهم الأسبوعي.</div>';
          toast('نُشر العرض الذكي');
        } catch (e) { msg.innerHTML = `<div class="mx-err">${esc(e.message || 'تعذّر نشر العرض')}</div>`; }
        ev.currentTarget.disabled = false;
      });
    }
    let sources0 = [];
    /* حقن تبويب + قسم داخل واجهة التاجر دون تعديل ملفاتها */
    function inject() {
      if (!token() || document.querySelector('[data-mtab="expansions"]')) return;
      const tabs = document.querySelector('.merchant-tabs');
      const shell = document.getElementById('merchantAppView');
      if (!tabs || !shell) return;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.dataset.mtab = 'expansions';
      btn.innerHTML = `${icon('calendar')}<span>حجوزات وعروض</span>`;
      const accountBtn = tabs.querySelector('[data-mtab="account"]');
      if (accountBtn) tabs.insertBefore(btn, accountBtn);
      else tabs.appendChild(btn);
      section = document.createElement('section');
      section.id = 'mtabExpansions';
      section.className = 'merchant-sec mx-sec';
      shell.appendChild(section);
      btn.addEventListener('click', () => {
        tabs.querySelectorAll('[data-mtab]').forEach((b) => b.classList.toggle('on', b === btn));
        shell.querySelectorAll('.merchant-sec').forEach((s) => s.classList.toggle('on', s === section));
        render();
      });
      /* إن ضغط التاجر تبويباً أصلياً، أخفِ قسمنا (merchant.js يدير أقسامه بنفسه) */
      tabs.querySelectorAll('[data-mtab]:not([data-mtab="expansions"])').forEach((b) =>
        b.addEventListener('click', () => { section.classList.remove('on'); btn.classList.remove('on'); }));
    }
    function init() {
      inject();
      let tries = 0;
      const iv = setInterval(() => { tries += 1; inject(); if (tries >= 20) clearInterval(iv); }, 2000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.MerchantExpansions = { render };
  } catch (e) {
    if (window.console) console.warn('[merchant-expansions] disabled:', e && e.message);
  }
})();
