'use strict';
/* وصلني v29 — توسعات السائق (يُحمّل بعد driver.js): خدمات الطرود/بالساعة/النقل/الجماعية
   مع رمزَي استلام وتسليم الطرد. آمن إن غابت الجلسة أو العناصر — لا يكسر الصفحة. */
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
    const token = () => { const s = session.get('driver'); return (s && s.token) || null; };
    const fmtDT = (t) => { if (!t) return '—'; try {
      return new Date(t).toLocaleString('ar-IQ-u-nu-latn', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
    } catch { return String(t); } };
    const svcName = { parcel: 'طرد', hourly: 'سيارة بالساعة', moving: 'نقل أثاث', tuktuk: 'تك تك', shared: 'رحلة جماعية' };
    const svcIcon = { parcel: 'box', hourly: 'clock', moving: 'store', shared: 'users' };
    const statusText = (s) => (T.statusLabel ? T.statusLabel(s) : s) || '—';
    const placeName = (p) => (!p ? '—' : (typeof p === 'string' ? p : (p.name || p.label || p.address || '—')));
    const mapLink = (p) => (p && typeof p === 'object' && p.lat !== undefined && p.lng !== undefined)
      ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(p.lat + ',' + p.lng)}` : null;

    /* أنماط ذاتية (صفحة السائق لا تحمّل expansions.css) */
    const style = document.createElement('style');
    style.textContent = `
      /* داخل تدفق بطاقة عمل السائق — لا زر عائم يغطي الكتابة */
      .dx-fab{display:flex;align-items:center;justify-content:center;gap:7px;flex:1;min-height:42px;padding:8px 12px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--brand-dark);font:inherit;font-size:13.5px;font-weight:800;cursor:pointer}
      .dx-fab .ic{color:var(--brand);width:18px;height:18px}.dx-fab:active{transform:scale(.98)}
      .dx-fab .dx-count{background:#ffc61a;color:#433200;border-radius:999px;min-width:24px;height:24px;padding:0 7px;
        display:inline-flex;align-items:center;justify-content:center;font-size:13px}
      .dx-drawer-count{background:#ffc61a;color:#433200;border-radius:999px;min-width:22px;height:22px;padding:0 6px;
        display:inline-flex;align-items:center;justify-content:center;font-size:12px;font-weight:900;margin-inline-start:8px}
      .dx-overlay{position:fixed;inset:0;z-index:1200;background:rgba(3,46,38,.55);display:flex;align-items:flex-end;justify-content:center}
      .dx-overlay.hidden{display:none!important}
      .dx-sheet{background:#eef4f1;width:100%;max-width:640px;max-height:94dvh;overflow-y:auto;border-radius:26px 26px 0 0;
        padding:0 16px calc(20px + env(safe-area-inset-bottom,0px));box-shadow:0 -18px 50px rgba(3,46,38,.35)}
      @media(min-width:700px){.dx-overlay{align-items:center}.dx-sheet{border-radius:26px;max-height:92dvh}}
      .dx-head{position:sticky;top:0;z-index:5;background:linear-gradient(150deg,#043f34,#006b54);color:#fff;margin:0 -16px 16px;
        padding:calc(14px + env(safe-area-inset-top,0px)) 18px 16px;border-radius:0 0 22px 22px;display:flex;align-items:center;gap:12px}
      .dx-head h2{font-size:19px;font-weight:900;margin:0}.dx-head p{font-size:12.5px;opacity:.88;margin:2px 0 0}
      .dx-close{margin-inline-start:auto;width:40px;height:40px;border-radius:13px;background:rgba(255,255,255,.14);color:#fff;
        display:flex;align-items:center;justify-content:center;cursor:pointer;border:none}
      .dx-item{background:#fff;border:1.5px solid #dce8e1;border-radius:18px;padding:15px;margin-bottom:12px;box-shadow:0 6px 24px rgba(4,63,52,.08)}
      .dx-item-head{display:flex;align-items:center;gap:10px;margin-bottom:8px}
      .dx-ic{width:44px;height:44px;flex:none;border-radius:14px;background:#e2f4ee;color:#043f34;display:flex;align-items:center;justify-content:center}
      .dx-badge{margin-inline-start:auto;font-size:12px;font-weight:800;padding:4px 11px;border-radius:999px;background:#fff6db;color:#6b4e00;border:1px solid #f3d67b}
      .dx-kv{display:flex;justify-content:space-between;gap:14px;font-size:13.5px;padding:4px 0;line-height:1.65}
      .dx-kv span{color:#63766e}.dx-kv b{text-align:end}
      .dx-actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:13px}
      .dx-btn{flex:1;min-width:140px;display:flex;align-items:center;justify-content:center;gap:8px;min-height:54px;border-radius:16px;
        font-weight:900;font-size:15px;font-family:inherit;cursor:pointer;border:none;padding:10px 14px;text-decoration:none}
      .dx-btn:active{transform:scale(.98)}.dx-btn[disabled]{opacity:.55;pointer-events:none}
      .dx-gold{background:linear-gradient(135deg,#ffd23e,#ffc61a 55%,#f5a800);color:#433200}
      .dx-primary{background:linear-gradient(135deg,#006b54,#00a87e);color:#fff}
      .dx-outline{background:#fff;border:1.5px solid #c9dcd2;color:#33473f}
      .dx-danger{background:#fdecea;color:#d92d20}
      .dx-empty{text-align:center;padding:28px 16px;color:#63766e;font-size:14.5px;line-height:1.8}
      .dx-err{background:#fdecea;border:1.5px solid #f3b8b3;border-radius:15px;padding:12px 14px;font-size:14px;color:#8c1d15;margin-bottom:14px;line-height:1.7}
      .dx-note{background:#fff6db;border:1.5px solid #f3d67b;border-radius:15px;padding:12px 14px;font-size:13.5px;color:#6b4e00;margin-bottom:14px;line-height:1.75}
      .dx-photos{display:flex;gap:9px;flex-wrap:wrap;margin-top:10px}
      .dx-photos img{width:80px;height:80px;object-fit:cover;border-radius:13px;border:1.5px solid #dce8e1}
      .dx-sec-t{font-size:16px;font-weight:900;color:#043f34;margin:18px 0 10px}
      .dx-ic-input{width:100%;box-sizing:border-box;padding:12px 13px;border:1.5px solid #c9dcd2;border-radius:13px;font:inherit;font-size:14.5px;margin-bottom:9px;background:#fff}
      .dx-ic-results{border:1.5px solid #dce8e1;border-radius:13px;overflow:hidden;margin:-4px 0 10px;background:#fff}
      .dx-ic-result{display:block;width:100%;text-align:start;background:#fff;border:none;border-bottom:1px solid #eef2ef;padding:10px 12px;font:inherit;cursor:pointer}
      .dx-ic-seats{display:flex;gap:9px;margin:10px 0}
      .dx-ic-seat{flex:1;min-height:52px;border-radius:14px;border:2.5px solid rgba(255,255,255,.85);color:#fff;font:inherit;font-weight:900;font-size:17px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.22)}
      .dx-ic-seat.free{background:linear-gradient(150deg,#2bd47e,#0c9a52)}
      .dx-ic-seat.booked{background:linear-gradient(150deg,#f0524a,#c81e1e)}
      .dx-ic-seat:active{transform:scale(.95)}`;
    document.head.appendChild(style);

    let overlay = null; let fab = null;
    function ensureOverlay() {
      if (overlay && document.body.contains(overlay)) return overlay;
      overlay = document.createElement('div');
      overlay.className = 'dx-overlay hidden';
      overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true');
      overlay.innerHTML = '<div class="dx-sheet" dir="rtl"></div>';
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) closePanel(); });
      return overlay;
    }
    function closePanel() {
      if (overlay) overlay.classList.add('hidden');
      document.body.style.overflow = '';
    }
    function openPanel(bodyHtml) {
      const ov = ensureOverlay();
      const sheet = ov.querySelector('.dx-sheet');
      sheet.innerHTML = `<div class="dx-head"><span class="dx-ic" style="background:rgba(255,217,77,.16);color:#ffd94d;border:1.5px solid rgba(255,217,77,.6)">${icon('box')}</span>
        <div><h2>خدماتي الإضافية</h2><p>بين المحافظات · طرود · تك تك</p></div>
        <button type="button" class="dx-close" data-dx-close aria-label="إغلاق">${icon('x')}</button></div>
        <div data-dx-body>${bodyHtml || ''}</div>`;
      sheet.scrollTop = 0;
      ov.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
      sheet.querySelector('[data-dx-close]').addEventListener('click', closePanel);
      return sheet.querySelector('[data-dx-body]');
    }

    /* الخطوة التالية حسب الحالة — للطرد يُطلب الرمز قبل الإرسال */
    function nextAction(r) {
      const type = r.serviceType || r.type;
      switch (r.status) {
        case 'accepted': return { status: 'arriving', label: 'أنا في الطريق إلى نقطة الاستلام' };
        case 'arriving': return { status: 'arrived', label: 'وصلت إلى نقطة الاستلام' };
        case 'arrived': return { status: 'in_progress',
          label: type === 'parcel' ? 'استلمت الطرد — أدخل رمز الاستلام' : 'بدء التنفيذ',
          code: type === 'parcel' ? 'pickup' : null };
        case 'in_progress': return { status: 'completed',
          label: type === 'parcel' ? 'تم التسليم — أدخل رمز التسليم'
            : type === 'hourly' ? 'إنهاء الحجز بالساعة' : 'إكمال الخدمة',
          code: type === 'parcel' ? 'delivery' : null,
          hourlyFinish: type === 'hourly' };
        default: return null;
      }
    }
    function rideHtml(r) {
      const type = r.serviceType || r.type || 'parcel';
      const next = nextAction(r);
      const fromLink = mapLink(r.from); const toLink = mapLink(r.to);
      const photos = [].concat(r.photoUrls || [], r.photoUrl ? [r.photoUrl] : []).filter(Boolean);
      return `<div class="dx-item" data-dx-ride="${esc(r.id)}">
        <div class="dx-item-head"><span class="dx-ic">${icon(svcIcon[type] || 'box')}</span>
          <b>${esc(svcName[type] || type)}</b><span class="dx-badge">${esc(statusText(r.status))}</span></div>
        <div class="dx-kv"><span>من</span><b>${esc(placeName(r.from || r.fromName))}</b></div>
        ${(r.to || r.toName) ? `<div class="dx-kv"><span>إلى</span><b>${esc(placeName(r.to || r.toName))}</b></div>` : ''}
        ${(r.passengerName || (r.passenger && r.passenger.name))
          ? `<div class="dx-kv"><span>الزبون</span><b>${esc(r.passengerName || r.passenger.name)}</b></div>` : ''}
        ${r.recipientName ? `<div class="dx-kv"><span>المستلم</span><b>${esc(r.recipientName)}${r.recipientPhone ? ' — ' + esc(r.recipientPhone) : ''}</b></div>` : ''}
        ${r.description ? `<div class="dx-kv"><span>الوصف</span><b>${esc(r.description)}</b></div>` : ''}
        ${type === 'parcel' && r.size ? `<div class="dx-kv"><span>حجم الطرد</span><b>${esc({ small: 'صغير', medium: 'متوسط', large: 'كبير' }[r.size] || r.size)}${r.weightKg ? ' — ' + esc(r.weightKg) + ' كغم' : ''}</b></div>` : ''}
        ${type === 'hourly' && r.hours ? `<div class="dx-kv"><span>الساعات المحجوزة</span><b>${esc(r.hours)}</b></div>` : ''}
        ${type === 'moving' ? `<div class="dx-kv"><span>عمال / طوابق / مصعد</span><b>${esc(r.helpers ?? '—')} / ${esc(r.floors ?? '—')} / ${r.elevator ? 'يوجد' : 'لا يوجد'}</b></div>` : ''}
        ${type === 'shared' && (r.ridersCount !== undefined || (Array.isArray(r.riders) && r.riders.length))
          ? `<div class="dx-kv"><span>ركاب المشاركة</span><b>${esc(r.ridersCount ?? r.riders.length)}</b></div>` : ''}
        ${(r.total !== undefined || r.fare !== undefined) ? `<div class="dx-kv"><span>الأجرة</span><b>${esc(fmt(r.total ?? r.fare))}</b></div>` : ''}
        ${r.payment ? `<div class="dx-kv"><span>الدفع</span><b>${esc({ cash: 'نقداً', wallet: 'المحفظة', family: 'المحفظة العائلية' }[r.payment] || r.payment)}</b></div>` : ''}
        ${r.scheduledAt ? `<div class="dx-kv"><span>الموعد</span><b>${esc(fmtDT(r.scheduledAt))}</b></div>` : ''}
        ${photos.length ? `<div class="dx-photos">${photos.map((u) => `<img src="${esc(u)}" alt="">`).join('')}</div>` : ''}
        <div class="dx-actions">
          ${fromLink ? `<a class="dx-btn dx-outline" href="${esc(fromLink)}" target="_blank" rel="noopener">${icon('nav')}ملاحة للاستلام</a>` : ''}
          ${toLink ? `<a class="dx-btn dx-outline" href="${esc(toLink)}" target="_blank" rel="noopener">${icon('flag')}ملاحة للوجهة</a>` : ''}
          ${next ? `<button type="button" class="dx-btn dx-gold" data-dx-next>${icon('check')}${esc(next.label)}</button>` : ''}
        </div>
        <div data-dx-msg></div>
      </div>`;
    }

    /* بين المحافظات v93: السائق يعلن رحلته ويعلّم كراسيه المحجوزة بالأحمر،
       والفارغة خضراء، وتنعكس فوراً عند الزبون. سيارات الصالون 4 كراسي 1-4. */
    const icState = { from: null, to: null, booked: new Set(), timers: {} };
    function icSeatRow(seats, tripId) {
      return `<div class="dx-ic-seats">${seats.map((st) =>
        `<button type="button" class="dx-ic-seat ${st.state === 'booked' ? 'booked' : 'free'}"
          data-dx-ic-seat="${st.seat}" ${tripId ? `data-dx-ic-trip="${esc(tripId)}"` : ''}
          aria-label="كرسي ${st.seat} ${st.state === 'booked' ? 'محجوز أحمر' : 'فارغ أخضر'}">${st.seat}</button>`).join('')}</div>`;
    }
    function icSectionHtml(myTrips) {
      const draftSeats = [1, 2, 3, 4].map((n) => ({ seat: n, state: icState.booked.has(n) ? 'booked' : 'free' }));
      return `<h3 class="dx-sec-t">رحلة بين المحافظات — كراسي سيارتك</h3>
      <div class="dx-item">
        <div class="dx-note">أعلن رحلتك: المبدأ والمقصد ووقت الانطلاق، وعلّم الكراسي المحجوزة عندك
        بالضغط عليها فتصير <b>حمراء</b> عند الزبون، والفارغة تبقى <b>خضراء</b> ليحجزها.</div>
        <input class="dx-ic-input" data-dx-ic-from type="search" placeholder="المبدأ — من أين تنطلق؟" autocomplete="off">
        <div class="dx-ic-results" data-dx-ic-from-results style="display:none"></div>
        <input class="dx-ic-input" data-dx-ic-to type="search" placeholder="المقصد — ابحث مثلاً: بغداد" autocomplete="off">
        <div class="dx-ic-results" data-dx-ic-to-results style="display:none"></div>
        <label class="small" style="display:block;margin-bottom:5px;color:#63766e">وقت الانطلاق</label>
        <input class="dx-ic-input" data-dx-ic-depart type="datetime-local">
        <div class="small" style="color:#63766e">كراسي سيارتك الصالون 1-4 — اضغط الكرسي المحجوز ليصير أحمر:</div>
        <div data-dx-ic-draft>${icSeatRow(draftSeats, null)}</div>
        <div class="dx-actions"><button type="button" class="dx-btn dx-primary" data-dx-ic-create>إعلان الرحلة للزبائن</button></div>
        <div data-dx-ic-msg></div>
      </div>
      ${(myTrips || []).map((t) => `<div class="dx-item">
        <div class="dx-item-head"><span class="dx-ic">${icon('road')}</span><b>${esc(t.from.name)} ← ${esc(t.to.name)}</b>
          <span class="dx-badge">${esc(fmtDT(t.departAt))}</span></div>
        <div class="dx-kv"><span>سعر الكرسي</span><b>${esc(fmt(t.seatPrice))}</b></div>
        <div class="dx-kv"><span>كراسي فارغة خضراء</span><b>${esc(t.freeSeats)} من 4</b></div>
        <div class="small" style="color:#63766e">علّم أو حرّر كراسيك — كرسي الزبون المحجوز لا يتغيّر من هنا:</div>
        ${icSeatRow(t.seats, t.id)}
        <div class="dx-actions"><button type="button" class="dx-btn dx-danger" data-dx-ic-cancel="${esc(t.id)}">إلغاء هذه الرحلة</button></div>
      </div>`).join('')}`;
    }
    function icBindPlace(body, inputSel, resultsSel, key) {
      const input = body.querySelector(inputSel); const box = body.querySelector(resultsSel);
      if (!input || !box) return;
      input.addEventListener('input', () => {
        icState[key] = null;
        clearTimeout(icState.timers[key]);
        const q = input.value.trim();
        if (q.length < 2) { box.style.display = 'none'; box.innerHTML = ''; return; }
        icState.timers[key] = setTimeout(async () => {
          try {
            const places = T.searchPlaces ? await T.searchPlaces(q, key === 'to' ? icState.from : null) : [];
            box.innerHTML = places.length ? places.map((p, i) =>
              `<button type="button" class="dx-ic-result" data-i="${i}"><b>${esc(p.name)}</b>${p.detail ? `<br><span style="color:#63766e;font-size:12.5px">${esc(p.detail)}</span>` : ''}</button>`).join('')
              : '<p style="margin:0;padding:11px 12px;color:#63766e">لا نتائج — جرّب اسم المحافظة</p>';
            box.style.display = 'block';
            box.querySelectorAll('[data-i]').forEach((btn) => btn.addEventListener('click', () => {
              const p = places[Number(btn.dataset.i)];
              icState[key] = { name: p.name, lat: p.lat, lng: p.lng };
              input.value = p.name; box.style.display = 'none'; box.innerHTML = '';
            }));
          } catch { box.innerHTML = '<p style="margin:0;padding:11px 12px;color:#8c1d15">تعذّر البحث الآن</p>'; box.style.display = 'block'; }
        }, 350);
      });
    }
    function icWire(body, reload) {
      icBindPlace(body, '[data-dx-ic-from]', '[data-dx-ic-from-results]', 'from');
      icBindPlace(body, '[data-dx-ic-to]', '[data-dx-ic-to-results]', 'to');
      const draft = body.querySelector('[data-dx-ic-draft]');
      if (draft) draft.querySelectorAll('[data-dx-ic-seat]').forEach((btn) => btn.addEventListener('click', () => {
        const n = Number(btn.dataset.dxIcSeat);
        if (icState.booked.has(n)) icState.booked.delete(n); else icState.booked.add(n);
        btn.className = 'dx-ic-seat ' + (icState.booked.has(n) ? 'booked' : 'free');
      }));
      body.querySelectorAll('[data-dx-ic-trip]').forEach((btn) => btn.addEventListener('click', async () => {
        const bookedNow = btn.classList.contains('booked');
        btn.disabled = true;
        try {
          await api('/api/intercity/trips/' + encodeURIComponent(btn.dataset.dxIcTrip) + '/seats',
            { method: 'POST', token: token(), body: { seat: Number(btn.dataset.dxIcSeat), booked: !bookedNow } });
          toast(!bookedNow ? 'صار الكرسي أحمر محجوزاً عند الزبون' : 'صار الكرسي أخضر فارغاً عند الزبون');
          reload();
        } catch (e) { toast(e.message || 'تعذّر تغيير الكرسي'); btn.disabled = false; }
      }));
      body.querySelectorAll('[data-dx-ic-cancel]').forEach((btn) => btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api('/api/intercity/trips/' + encodeURIComponent(btn.dataset.dxIcCancel) + '/cancel',
            { method: 'POST', token: token(), body: {} });
          toast('أُلغيت الرحلة'); reload();
        } catch (e) { toast(e.message || 'تعذّر الإلغاء'); btn.disabled = false; }
      }));
      const create = body.querySelector('[data-dx-ic-create]');
      if (create) create.addEventListener('click', async () => {
        const msg = body.querySelector('[data-dx-ic-msg]');
        if (!icState.from || !icState.to) {
          if (msg) msg.innerHTML = '<div class="dx-err">اختر المبدأ والمقصد من نتائج البحث أولاً</div>';
          return;
        }
        const departVal = body.querySelector('[data-dx-ic-depart]').value;
        create.disabled = true;
        try {
          await api('/api/intercity/trips', { method: 'POST', token: token(), body: {
            from: icState.from, to: icState.to,
            departAt: departVal ? new Date(departVal).getTime() : Date.now() + 3600000,
            bookedSeats: [...icState.booked],
          } });
          icState.booked = new Set();
          toast('أُعلنت رحلتك — الزبائن يرون سيارتك وكراسيك الآن');
          reload();
        } catch (e) {
          if (msg) msg.innerHTML = `<div class="dx-err">${esc(e.message || 'تعذّر إعلان الرحلة')}</div>`;
          create.disabled = false;
        }
      });
    }

    async function loadAndRender(body) {
      body.innerHTML = '<div class="dx-empty">جارٍ التحميل…</div>';
      let data;
      try { data = await api('/api/driver/expansions', { token: token() }); }
      catch (e) {
        body.innerHTML = `<div class="dx-err">${esc(e.message || 'تعذّر التحميل')}</div>
          <button type="button" class="dx-btn dx-outline" data-dx-retry>حاول مجدداً</button>`;
        body.querySelector('[data-dx-retry]').addEventListener('click', () => loadAndRender(body));
        return;
      }
      const rides = Array.isArray(data.rides) ? data.rides : [];
      let myIcTrips = [];
      try { const ic = await api('/api/intercity/my-trips', { token: token() }); myIcTrips = ic.trips || []; } catch { myIcTrips = []; }
      const reservations = Array.isArray(data.reservations) ? data.reservations : [];
      updateFabCount(rides.filter((r) => !['completed', 'cancelled'].includes(r.status)).length);
      body.innerHTML = icSectionHtml(myIcTrips) +
        (rides.length ? rides.map(rideHtml).join('')
          : '<div class="dx-empty">لا خدمات إضافية مسندة إليك الآن.<br>عند قبولك طلب طرد أو بالساعة أو نقل أو جماعية سيظهر هنا مع تفاصيله.</div>')
        + (reservations.length ? `<h3 class="dx-sec-t">حجوزات مرتبطة</h3>` + reservations.map((r) => `
            <div class="dx-item"><div class="dx-item-head"><span class="dx-ic">${icon('calendar')}</span>
              <b>${esc(r.sourceName || r.restaurantName || 'حجز طاولة')}</b><span class="dx-badge">${esc(statusText(r.status))}</span></div>
              <div class="dx-kv"><span>التاريخ</span><b>${esc(r.date || fmtDT(r.startsAt))}${r.time ? ' — ' + esc(r.time) : ''}</b></div>
              ${r.partySize ? `<div class="dx-kv"><span>الأشخاص</span><b>${esc(r.partySize)}</b></div>` : ''}
            </div>`).join('') : '')
        + `<button type="button" class="dx-btn dx-outline" data-dx-refresh>${icon('refresh')}تحديث</button>`;
      body.querySelector('[data-dx-refresh]').addEventListener('click', () => loadAndRender(body));
      icWire(body, () => loadAndRender(body));
      body.querySelectorAll('[data-dx-ride]').forEach((el) => {
        const ride = rides.find((r) => String(r.id) === el.dataset.dxRide);
        const btn = el.querySelector('[data-dx-next]');
        if (!ride || !btn) return;
        btn.addEventListener('click', async () => {
          const next = nextAction(ride);
          if (!next) return;
          let confirmationCode;
          if (next.code) {
            confirmationCode = await T.promptDialog(next.code === 'pickup'
              ? 'أدخل رمز الاستلام الذي يعطيك إياه مرسِل الطرد:'
              : 'أدخل رمز التسليم الذي يعطيك إياه مستلم الطرد:');
            if (confirmationCode === null) return;
            confirmationCode = confirmationCode.trim();
            if (!confirmationCode) { toast('الرمز مطلوب لإتمام هذه الخطوة'); return; }
          }
          btn.disabled = true;
          const msg = el.querySelector('[data-dx-msg]');
          try {
            await api(`/api/driver/rides/${encodeURIComponent(ride.id)}/status`, {
              method: 'POST', token: token(),
              body: { status: next.status, confirmationCode } });
            toast(next.status === 'completed' ? 'اكتملت الخدمة، أحسنت' : 'تم تحديث الحالة');
            loadAndRender(body);
          } catch (e) {
            msg.innerHTML = `<div class="dx-err" style="margin-top:12px">${esc(e.message || 'تعذّر تحديث الحالة — تأكد من الرمز وحاول مجدداً')}</div>`;
            btn.disabled = false;
          }
        });
      });
    }
    function updateFabCount(n) {
      [fab, drawerBtn].forEach((btn) => {
        if (!btn) return;
        const c = btn.querySelector('.dx-count, .dx-drawer-count');
        if (c) { c.textContent = n; c.style.display = n > 0 ? '' : 'none'; }
      });
    }
    let drawerBtn = null;
    function injectFab() {
      if (!token()) return;
      /* الزر داخل بطاقة العمل في الرئيسية (بعد زر بدء العمل وقبل الإشعارات)
         ضمن التدفق الطبيعي — لا يطفو فوق أي نص ولا يغطي الكتابة */
      const home = document.getElementById('stageHomeD');
      if (home && !(fab && home.contains(fab))) {
        fab = document.createElement('button');
        fab.type = 'button'; fab.className = 'dx-fab'; fab.dataset.dxServices = '1';
        fab.innerHTML = `${icon('box')}خدماتي الإضافية<span class="dx-count" style="display:none">0</span>`;
        fab.addEventListener('click', () => { const body = openPanel(''); loadAndRender(body); });
        const chips = document.getElementById('driverHomeChips');
        const anchor = document.getElementById('btnPushD');
        if (chips && anchor && chips.contains(anchor)) chips.insertBefore(fab, anchor);
        else if (anchor && home.contains(anchor)) home.insertBefore(fab, anchor);
        else home.appendChild(fab);
      }
      /* ومدخل ثانٍ مرتب في القائمة الجانبية بجانب بقية الأقسام */
      const nav = document.querySelector('#drawerD nav');
      if (nav && !(drawerBtn && nav.contains(drawerBtn))) {
        drawerBtn = document.createElement('button');
        drawerBtn.type = 'button'; drawerBtn.className = 'drawer-item'; drawerBtn.dataset.dxServices = '1';
        drawerBtn.innerHTML = `${icon('box')}خدماتي الإضافية<span class="dx-drawer-count" style="display:none">0</span><span class="chev">${icon('back')}</span>`;
        drawerBtn.addEventListener('click', () => {
          const drawer = document.getElementById('drawerD');
          const ov = document.getElementById('drawerOverlayD');
          if (drawer) drawer.classList.remove('on');
          if (ov) ov.classList.remove('on');
          const body = openPanel(''); loadAndRender(body);
        });
        const logout = document.getElementById('btnLogoutD');
        if (logout && nav.contains(logout)) nav.insertBefore(drawerBtn, logout);
        else nav.appendChild(drawerBtn);
      }
      if (!injectFab.counted) {
        injectFab.counted = true;
        /* عدّاد صامت عند الإقلاع — لا يظهر شيء إن فشل أو لا خدمات */
        api('/api/driver/expansions', { token: token() }).then((data) => {
          const rides = data && Array.isArray(data.rides) ? data.rides : [];
          updateFabCount(rides.filter((r) => !['completed', 'cancelled'].includes(r.status)).length);
        }).catch(() => { /* صامت */ });
      }
    }
    function init() {
      injectFab();
      let tries = 0;
      const iv = setInterval(() => { tries += 1; injectFab(); if (tries >= 20) clearInterval(iv); }, 2000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.DriverExpansions = { open: () => { const b = openPanel(''); loadAndRender(b); } };
  } catch (e) {
    if (window.console) console.warn('[driver-expansions] disabled:', e && e.message);
  }
})();
