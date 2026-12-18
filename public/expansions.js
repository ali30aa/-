'use strict';
/* وصلني v29 — توسعات الزبون (يُحمّل بعد app.js): طرود، سيارة بالساعة، نقل أثاث، رحلة جماعية،
   مساعد صوتي، تصفح كضيف، محفظة عائلية، حجوزات طاولات، عروض ذكية.
   آمن تماماً إن غابت العناصر أو الجلسة أو الخادم — لا يكسر الصفحة أبداً. */
(() => {
  try {
    const T = window.Taxi || {};
    const $ = T.$ || ((id) => document.getElementById(id));
    const esc = T.esc || ((s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const icon = T.icon || (() => '');
    const toast = T.toast || ((m) => { try { alert(m); } catch { /* صامت */ } });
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
    const token = () => { const s = session.get('passenger'); return (s && s.token) || null; };
    const lang = () => { try { return localStorage.getItem('wassalni-lang') === 'en' ? 'en' : 'ar'; } catch { return 'ar'; } };
    const en = () => lang() === 'en';
    const fmt = (n) => (T.fmt ? T.fmt(n) : (Math.round(Number(n) || 0).toLocaleString('en') + (en() ? ' IQD' : ' د.ع')));
    const fmtKm = (n) => (T.fmtKm && !en() ? T.fmtKm(n) : ((Math.round((Number(n) || 0) * 10) / 10) + (en() ? ' km' : ' كم')));
    const fmtDT = (t) => {
      if (!t) return '—';
      try { return new Date(t).toLocaleString(en() ? 'en-GB' : 'ar-IQ-u-nu-latn',
        { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return String(t); }
    };
    const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };

    /* ---------- نصوص عربي/إنجليزي ---------- */
    const L = {
      parcel: ['إرسال طرد', 'Send a parcel'], parcelSub: ['دراجة أو سيارة حسب الحجم، برمزَي استلام وتسليم', 'Bike or car by size, with pickup & delivery codes'],
      hourly: ['سيارة بالساعة', 'Car by the hour'], hourlySub: ['سائق معك لمشاويرك المتعددة', 'A driver stays with you for multiple stops'],
      moving: ['نقل أثاث', 'Furniture moving'], movingSub: ['بيك أب أو شاحنة مع عمال تحميل', 'Pickup or truck with loading helpers'],
      shared: ['رحلة جماعية', 'Shared ride'], sharedSub: ['شارك المشوار وادفع أقل', 'Share the ride and pay less'],
      voice: ['المساعد الصوتي', 'Voice assistant'], guest: ['تصفح كضيف', 'Browse as guest'],
      guestSub: ['شاهد المطاعم والأسعار دون حساب — سجّل عند الطلب', 'See restaurants and prices without an account — sign in to order'],
      myServices: ['خدماتي', 'My services'], family: ['المحفظة العائلية', 'Family wallet'],
      reservations: ['حجوزات طاولاتي', 'My table reservations'], smart: ['العروض الذكية', 'Smart offers'],
      from: ['من أين؟', 'From where?'], to: ['إلى أين؟', 'To where?'],
      searchPlace: ['ابحث عن مكان أو عنوان…', 'Search a place or address…'],
      myLocation: ['موقعي', 'My location'], clear: ['مسح', 'Clear'],
      pinMap: ['تحديد بالدبوس على الخريطة', 'Pick with map pin'],
      pinHint: ['حرّك الخريطة حتى يصبح الدبوس فوق المكان المطلوب، ثم أكّد النقطة.', 'Move the map until the pin is over the place, then confirm the point.'],
      confirmPin: ['تأكيد هذه النقطة', 'Confirm this point'],
      mapFail: ['تعذّر تحميل الخريطة — استخدم البحث أو موقعي الحالي', 'Could not load the map — use search or my location'],
      pinPoint: ['نقطة محددة بالدبوس', 'Point picked with pin'],
      searching: ['جارٍ البحث…', 'Searching…'], noPlaces: ['لا نتائج — جرّب كلمات أخرى', 'No results — try other words'],
      locFail: ['تعذّر تحديد موقعك — فعّل إذن الموقع أو ابحث عن المكان', 'Could not locate you — enable location or search instead'],
      needLogin: ['سجّل الدخول أولاً لإتمام هذا الطلب', 'Sign in first to complete this request'],
      needFromTo: ['اختر نقطة الانطلاق والوجهة بالبحث أو الدبوس أولاً', 'Pick pickup and destination by search or map pin first'],
      needFrom: ['اختر نقطة الانطلاق بالبحث أو الدبوس أولاً', 'Pick the pickup point by search or map pin first'],
      quote: ['احسب السعر', 'Get price'], quoting: ['جارٍ حساب السعر…', 'Calculating…'],
      total: ['السعر الإجمالي', 'Total price'], distance: ['المسافة', 'Distance'],
      vehicle: ['المركبة المناسبة', 'Suitable vehicle'], bike: ['دراجة نارية', 'Motorbike'], car: ['سيارة', 'Car'],
      pickupTruck: ['بيك أب', 'Pickup truck'], truck: ['شاحنة نقل', 'Moving truck'],
      payment: ['طريقة الدفع', 'Payment method'], cash: ['نقداً', 'Cash'], wallet: ['المحفظة', 'Wallet'],
      familyPay: ['المحفظة العائلية', 'Family wallet'],
      onlinePay: ['الدفع أونلاين', 'Online payment'],
      onlineSoon: ['قيد التفعيل قريباً', 'Coming soon'],
      onlineSoonMsg: ['الدفع الأونلاين قيد التفعيل قريباً — اختر النقد أو المحفظة الآن', 'Online payment is coming soon — choose cash or wallet for now'],
      onlineNote: ['سوبر كي وبطاقة عبر صفحة بوابة QiCard المستضافة — لا نحفظ بيانات بطاقتك', 'SuperQi & card via the hosted QiCard gateway page — we never store your card details'],
      payNowOnline: ['إتمام الدفع الأونلاين', 'Complete online payment'],
      confirmTitle: ['تأكيد الطلب', 'Confirm request'], confirmSend: ['تأكيد وإرسال الطلب', 'Confirm & send'],
      back: ['رجوع للتعديل', 'Back to edit'], sending: ['جارٍ الإرسال…', 'Sending…'],
      description: ['وصف الطلب', 'Description'], optional: ['اختياري', 'optional'],
      schedule: ['موعد مجدول (اختياري)', 'Scheduled time (optional)'],
      size: ['حجم الطرد', 'Parcel size'], sizeS: ['صغير', 'Small'], sizeM: ['متوسط', 'Medium'], sizeL: ['كبير', 'Large'],
      weight: ['الوزن التقريبي (كغم)', 'Approx. weight (kg)'],
      recipientName: ['اسم المستلم', 'Recipient name'], recipientPhone: ['هاتف المستلم', 'Recipient phone'],
      parcelDesc: ['ماذا يحتوي الطرد؟ مثال: مستندات، هدية…', 'What is inside? e.g. documents, a gift…'],
      photo: ['صورة من الاستوديو', 'Photo from gallery'], photoAdd: ['إضافة صورة', 'Add photo'],
      photoUploading: ['جارٍ رفع الصورة…', 'Uploading photo…'], photoFail: ['تعذّر رفع الصورة، حاول مجدداً', 'Photo upload failed, try again'],
      category: ['فئة السيارة', 'Car category'], economy: ['اقتصادية', 'Economy'], super: ['سوبر', 'Super'], plus: ['بلس VIP', 'Plus VIP'],
      hours: ['عدد الساعات', 'Hours'], hourWord: ['ساعة', 'hour(s)'],
      helpers: ['عمال تحميل', 'Loading helpers'], floors: ['عدد الطوابق (بدون مصعد)', 'Floors (no elevator)'],
      elevator: ['يوجد مصعد', 'Elevator available'],
      movingDesc: ['ماذا ستنقل؟ مثال: غرفة نوم، ثلاجة، كنب…', 'What are you moving? e.g. bedroom set, fridge, sofas…'],
      movingNote: ['بعد الإرسال تراجع الإدارة الطلب وتؤكد السعر النهائي قبل البحث عن سائق نقل.', 'After sending, our team reviews and confirms the final price before finding a moving driver.'],
      sharedNote: ['إن وُجدت رحلة جماعية قريبة من مسارك سنضمّك إليها بخصم، وإلا نبدأ رحلة جماعية جديدة بانتظار ركاب آخرين.', 'If a shared ride near your route exists you will join it at a discount; otherwise a new shared ride starts waiting for other riders.'],
      sharedDiscount: ['خصم المشاركة', 'Shared discount'],
      resultTitle: ['تم استلام طلبك', 'Request received'],
      pickupCode: ['رمز الاستلام — أعطه للسائق عند استلام الطرد منك', 'Pickup code — give it to the driver when handing over the parcel'],
      deliveryCode: ['رمز التسليم — أرسله للمستلم، يعطيه للسائق عند الاستلام', 'Delivery code — send it to the recipient to give the driver'],
      joinedShared: ['انضممت إلى رحلة جماعية قائمة — الخصم مطبق على سعرِك.', 'You joined an existing shared ride — discount applied.'],
      newShared: ['بدأت رحلة جماعية جديدة بانتظار ركاب آخرين على مسارك.', 'A new shared ride started, waiting for other riders on your route.'],
      movingPending: ['طلبك بانتظار مراجعة الإدارة وتأكيد السعر النهائي، وسنعلمك فور التأكيد.', 'Your request awaits team review and final price confirmation.'],
      status: ['الحالة', 'Status'], close: ['إغلاق', 'Close'], done: ['تم', 'Done'],
      empty: ['لا شيء هنا بعد', 'Nothing here yet'],
      loadFail: ['تعذّر التحميل الآن — تحقق من اتصالك وحاول مجدداً', 'Could not load — check your connection and retry'],
      retry: ['حاول مجدداً', 'Retry'], refresh: ['تحديث', 'Refresh'],
      extend: ['تمديد ساعة', 'Extend 1 hour'], finishHourly: ['إنهاء الحجز بالساعة', 'Finish hourly booking'],
      extendOk: ['تم التمديد بنجاح', 'Extended successfully'], finishOk: ['تم إنهاء الحجز بالساعة', 'Hourly booking finished'],
      confirmFinish: ['إنهاء الحجز بالساعة الآن؟', 'Finish the hourly booking now?'],
      invite: ['دعوة فرد عائلة', 'Invite a family member'], phone: ['رقم الهاتف', 'Phone number'],
      limitPerRide: ['حد كل مشوار (د.ع، 0 = بلا حد)', 'Per-ride limit (IQD, 0 = none)'],
      monthlyLimit: ['الحد الشهري (د.ع، 0 = بلا حد)', 'Monthly limit (IQD, 0 = none)'],
      sendInvite: ['إرسال الدعوة', 'Send invite'], inviteOk: ['أُرسلت الدعوة — بانتظار قبول الطرف الآخر', 'Invite sent — awaiting acceptance'],
      asOwner: ['من أدفع عنهم', 'People I pay for'], asMember: ['من يدفع عني', 'Who pays for me'],
      accept: ['قبول', 'Accept'], reject: ['رفض', 'Reject'], leave: ['مغادرة', 'Leave'],
      remove: ['إزالة', 'Remove'], editLimits: ['تعديل الحدود', 'Edit limits'], save: ['حفظ', 'Save'],
      pendingInvite: ['دعوة بانتظار ردّك', 'Invitation awaiting your reply'],
      activeLink: ['مفعّلة', 'Active'], paidHistory: ['سجل ما دفعته عن عائلتي', 'What I paid for my family'],
      familyExplain: ['ادعُ أفراد عائلتك برقم الهاتف وحدّد سقفاً لكل مشوار وللشهر، فيدفعون من محفظتك ضمن الحدود التي تضعها. لا يُخصم شيء دون قبولهم الدعوة أولاً.', 'Invite family by phone and set per-ride and monthly caps; they pay from your wallet within your limits. Nothing is charged before they accept.'],
      confirmRemove: ['إزالة هذا الارتباط العائلي؟', 'Remove this family link?'],
      confirmLeave: ['مغادرة هذه المحفظة العائلية؟', 'Leave this family wallet?'],
      newReservation: ['حجز طاولة جديد', 'New table reservation'],
      chooseRestaurant: ['اختر مطعماً يقبل حجز الطاولات', 'Choose a restaurant that accepts table bookings'],
      date: ['التاريخ', 'Date'], time: ['الوقت', 'Time'], partySize: ['عدد الأشخاص', 'Party size'],
      note: ['ملاحظة للمطعم', 'Note for the restaurant'], book: ['إرسال طلب الحجز', 'Send booking request'],
      bookOk: ['أُرسل طلب الحجز — بانتظار تأكيد المطعم', 'Booking sent — awaiting restaurant confirmation'],
      cancelReservation: ['إلغاء الحجز', 'Cancel booking'], confirmCancelRes: ['إلغاء هذا الحجز؟', 'Cancel this reservation?'],
      noBookable: ['لا مطاعم تقبل حجز الطاولات حالياً', 'No restaurants accept table bookings right now'],
      capacity: ['السعة', 'Capacity'], slots: ['الأوقات المتاحة', 'Available times'],
      smartExplain: ['عروض قريبة منك حسب اهتماماتك، بسقف أسبوعي تتحكم به. لا تصلك أي عروض دون موافقتك، ويمكنك الإيقاف فوراً في أي وقت.', 'Nearby offers matching your interests, with a weekly cap you control. Nothing arrives without your consent; stop anytime instantly.'],
      smartOn: ['العروض الذكية مفعّلة', 'Smart offers on'], smartOff: ['العروض الذكية متوقفة', 'Smart offers off'],
      stopNow: ['إيقاف فوري', 'Stop now'], interests: ['اهتماماتي', 'My interests'],
      maxPerWeek: ['الحد الأقصى أسبوعياً', 'Max per week'],
      iTaxi: ['تكسي', 'Taxi'], iRestaurant: ['مطاعم', 'Restaurants'], iMarket: ['سوبر ماركت', 'Supermarket'], iParcel: ['طرود', 'Parcels'],
      dismiss: ['إخفاء', 'Dismiss'], coupon: ['رمز الخصم', 'Coupon code'],
      smartSaved: ['حُفظت إعدادات العروض الذكية', 'Smart offer settings saved'],
      smartStopped: ['أُوقفت العروض الذكية فوراً', 'Smart offers stopped instantly'],
      noOffers: ['لا عروض قريبة الآن — ستظهر هنا عند توفرها وضمن سقفك الأسبوعي', 'No nearby offers right now — they will appear here within your weekly cap'],
      voiceTitle: ['المساعد الصوتي', 'Voice assistant'],
      voiceHint: ['قل مثلاً: «اطلب تكسي إلى المنصور»، «ابحث عن بيتزا»، «افتح المطاعم»، «اطلب طرد إلى الكرادة»', 'Say e.g. "Order a taxi to Mansour", "Search for pizza", "Open restaurants", "Send a parcel to Karrada"'],
      voiceTap: ['اضغط وتكلم', 'Tap and speak'], voiceListening: ['أستمع إليك… تكلّم الآن', 'Listening… speak now'],
      voiceHeard: ['سمعتك تقول:', 'You said:'], voiceConfirm: ['تنفيذ هذا الأمر؟', 'Run this command?'],
      voiceYes: ['نعم، نفّذ', 'Yes, do it'], voiceNo: ['إلغاء', 'Cancel'],
      voiceUnsupported: ['هذا الجهاز/المتصفح لا يدعم التعرف على الصوت (شائع على آيفون داخل التطبيق المثبّت). اكتب أمرك في الخانة أدناه وسيُنفَّذ بنفس الطريقة.', 'This device/browser does not support speech recognition (common on iPhone installed apps). Type your command below and it runs the same way.'],
      voiceDenied: ['رُفض إذن الميكروفون. فعّله من إعدادات الهاتف ← وصلني ← الميكروفون، أو اكتب أمرك أدناه.', 'Microphone permission denied. Enable it in phone settings, or type your command below.'],
      voiceType: ['أو اكتب أمرك هنا… مثال: اطلب تكسي إلى المنصور', 'Or type your command… e.g. order a taxi to Mansour'],
      voiceRun: ['تنفيذ الأمر المكتوب', 'Run typed command'],
      voiceStop: ['إيقاف الاستماع', 'Stop listening'],
      voiceNoSpeech: ['لم أسمع شيئاً — حاول مجدداً وتكلم بوضوح', 'I heard nothing — try again and speak clearly'],
      voiceUnknown: ['لم أفهم الأمر. جرّب: «اطلب تكسي إلى…» أو «ابحث عن…» أو «افتح المطاعم»', 'I did not understand. Try: "Order a taxi to…", "Search for…" or "Open restaurants"'],
      actTaxi: ['طلب تكسي إلى', 'Order a taxi to'], actSearch: ['البحث عن', 'Search for'],
      actRestaurants: ['فتح المطاعم', 'Open restaurants'], actMarket: ['فتح السوبر ماركت', 'Open supermarket'],
      actParcel: ['إرسال طرد إلى', 'Send a parcel to'],
    };
    const t = (k) => (L[k] ? L[k][en() ? 1 : 0] : k);
    const svcName = (s) => t(s) || s;
    const svcIcon = { parcel: 'box', hourly: 'clock', moving: 'store', shared: 'users' };
    const statusText = (s) => {
      const map = {
        searching: ['جارٍ البحث عن سائق', 'Finding a driver'], scheduled: ['مجدول', 'Scheduled'],
        accepted: ['قبل السائق الطلب', 'Driver accepted'], arriving: ['السائق في الطريق إليك', 'Driver on the way to you'],
        arrived: ['السائق وصل', 'Driver arrived'], in_progress: ['جارٍ التنفيذ', 'In progress'],
        completed: ['اكتمل', 'Completed'], cancelled: ['أُلغي', 'Cancelled'], no_driver: ['لم يتوفر سائق بعد', 'No driver yet'],
        pending_confirmation: ['بانتظار مراجعة الإدارة', 'Awaiting team review'], awaiting_confirmation: ['بانتظار تأكيد السعر', 'Awaiting price confirmation'],
        confirmed: ['مؤكد', 'Confirmed'], pending: ['قيد الانتظار', 'Pending'], approved: ['مقبول', 'Approved'],
        rejected: ['مرفوض', 'Rejected'], active: ['مفعّل', 'Active'], invited: ['بانتظار القبول', 'Awaiting acceptance'],
      };
      return map[s] ? map[s][en() ? 1 : 0] : (T.statusLabel && !en() ? T.statusLabel(s) : (s || '—'));
    };
    const placeName = (p) => (!p ? '—' : (typeof p === 'string' ? p : (p.name || p.label || p.address || '—')));

    /* ---------- تحميل CSS إن لم يربطه الأب ---------- */
    if (!document.querySelector('link[href*="expansions.css"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet'; link.href = '/expansions.css';
      document.head.appendChild(link);
    }

    /* ---------- لوحة overlay واحدة يعاد استخدامها ---------- */
    let overlay = null;
    function ensureOverlay() {
      if (overlay && document.body.contains(overlay)) return overlay;
      overlay = document.createElement('div');
      overlay.className = 'wx-overlay hidden';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.innerHTML = '<div class="wx-sheet" data-no-i18n></div>';
      document.body.appendChild(overlay);
      overlay.addEventListener('click', (e) => { if (e.target === overlay) closePanel(); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePanel(); });
      return overlay;
    }
    function openPanel(title, sub, iconName, bodyHtml) {
      const ov = ensureOverlay();
      ov.dir = en() ? 'ltr' : 'rtl';
      ov.lang = en() ? 'en' : 'ar';
      const sheet = ov.querySelector('.wx-sheet');
      sheet.innerHTML =
        `<div class="wx-head"><span class="wx-head-ic">${icon(iconName || 'box')}</span>` +
        `<div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>` +
        `<button type="button" class="wx-close" data-wx-close aria-label="${esc(t('close'))}">${icon('x')}</button></div>` +
        `<div class="wx-body">${bodyHtml || ''}</div>`;
      sheet.scrollTop = 0;
      ov.classList.remove('hidden');
      document.body.style.overflow = 'hidden';
      sheet.querySelector('[data-wx-close]').addEventListener('click', closePanel);
      return sheet.querySelector('.wx-body');
    }
    function closePanel() {
      if (overlay) overlay.classList.add('hidden');
      document.body.style.overflow = '';
      stopVoice();
    }
    const errBox = (msg) => `<div class="wx-err" role="alert">${esc(msg)}</div>`;
    const emptyBox = (iconName, msg) => `<div class="wx-empty">${icon(iconName || 'info')}<div>${esc(msg)}</div></div>`;
    const loadingBox = () => `<div class="wx-empty"><span class="wx-spin" style="border-color:rgba(0,121,95,.25);border-top-color:#00795f"></span><div>${esc(t('searching'))}</div></div>`;

    /* ---------- منتقي مكان: بحث Nominatim داخل العراق + موقعي الحالي ---------- */
    async function searchPlaces(q) {
      if (T.searchPlaces) return T.searchPlaces(q);
      const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=7&countrycodes=iq'
        + '&viewbox=38.79,37.38,48.57,29.06&bounded=1'
        + '&accept-language=' + (en() ? 'en' : 'ar') + '&q=' + encodeURIComponent(q);
      const res = await fetch(url, { headers: { Accept: 'application/json' } });
      if (!res.ok) throw new Error(t('loadFail'));
      const data = await res.json();
      return data.map((p) => {
        const parts = String(p.display_name || '').split(',').map((s) => s.trim()).filter(Boolean);
        return { name: parts.slice(0, 2).join(en() ? ', ' : '، '), detail: parts.slice(2, 5).join(en() ? ', ' : '، '),
          lat: parseFloat(p.lat), lng: parseFloat(p.lon) };
      });
    }
    function locFieldHtml(key, label) {
      return `<div class="wx-field" data-wx-loc="${key}"><label>${esc(label)}</label>
        <div class="wx-loc-row">
          <input class="wx-input" type="search" autocomplete="off" placeholder="${esc(t('searchPlace'))}" data-wx-loc-input>
          <button type="button" class="wx-loc-btn" data-wx-loc-me>${icon('target')}${esc(t('myLocation'))}</button>
        </div>
        <button type="button" class="wx-pin-btn" data-wx-loc-pin>${icon('pin')}${esc(t('pinMap'))}</button>
        <div class="wx-pin-panel wx-hidden" data-wx-loc-map-wrap>
          <div class="wx-map-wrap"><div class="wx-map" data-wx-loc-map></div>
            <div class="wx-center-pin" aria-hidden="true">${icon('pin')}</div></div>
          <p class="wx-pin-hint">${esc(t('pinHint'))}</p>
          <div class="wx-pin-address" data-wx-loc-pin-address></div>
          <button type="button" class="wx-btn wx-btn-primary wx-btn-sm" data-wx-loc-pin-confirm>${icon('check')}${esc(t('confirmPin'))}</button>
        </div>
        <div data-wx-loc-results></div><div data-wx-loc-picked></div></div>`;
    }
    function bindLocField(root, key, state) {
      const wrap = root.querySelector(`[data-wx-loc="${key}"]`);
      if (!wrap) return;
      const input = wrap.querySelector('[data-wx-loc-input]');
      const results = wrap.querySelector('[data-wx-loc-results]');
      const picked = wrap.querySelector('[data-wx-loc-picked]');
      const renderPicked = () => {
        const v = state[key];
        picked.innerHTML = v
          ? `<div class="wx-picked">${icon('pin')}<span>${esc(v.name)}</span><button type="button" data-wx-loc-clear>${esc(t('clear'))}</button></div>`
          : '';
        const c = picked.querySelector('[data-wx-loc-clear]');
        if (c) c.addEventListener('click', () => { state[key] = null; input.value = ''; renderPicked(); });
      };
      state['_render_' + key] = renderPicked;
      const pinWrap = wrap.querySelector('[data-wx-loc-map-wrap]');
      const pinAddress = wrap.querySelector('[data-wx-loc-pin-address]');
      let pinMap = null; let pinCenter = null; let pinName = ''; let pinSeq = 0;
      const syncPinMap = () => {
        if (pinMap && state[key]) pinMap.setView([state[key].lat, state[key].lng], Math.max(pinMap.getZoom(), 15));
      };
      const updatePinCenter = async () => {
        if (!pinMap) return;
        const c = pinMap.getCenter();
        pinCenter = { lat: c.lat, lng: c.lng };
        const my = ++pinSeq;
        pinName = t('pinPoint');
        if (pinAddress) pinAddress.textContent = pinName;
        if (T.reverseName) {
          try {
            const name = await T.reverseName(c.lat, c.lng);
            if (my === pinSeq && name) { pinName = name; if (pinAddress) pinAddress.textContent = name; }
          } catch { /* تبقى تسمية الدبوس العامة مع الإحداثيات في الطلب */ }
        }
      };
      wrap.querySelector('[data-wx-loc-pin]').addEventListener('click', () => {
        if (!pinWrap.classList.contains('wx-hidden')) { pinWrap.classList.add('wx-hidden'); return; }
        if (typeof L === 'undefined') { toast(t('mapFail')); return; }
        pinWrap.classList.remove('wx-hidden');
        const start = state[key] || state[key === 'from' ? 'to' : 'from'] || { lat: 33.3152, lng: 44.3661 };
        if (!pinMap) {
          pinMap = L.map(wrap.querySelector('[data-wx-loc-map]'), { zoomControl: true, attributionControl: true })
            .setView([start.lat, start.lng], state[key] ? 16 : 12);
          L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 19,
            attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
          }).addTo(pinMap);
          pinMap.on('moveend', updatePinCenter);
        } else {
          pinMap.setView([start.lat, start.lng], state[key] ? 16 : pinMap.getZoom());
        }
        setTimeout(() => { pinMap.invalidateSize(); updatePinCenter(); }, 60);
      });
      wrap.querySelector('[data-wx-loc-pin-confirm]').addEventListener('click', async () => {
        if (!pinMap) return;
        const c = pinMap.getCenter();
        let name = pinName || t('pinPoint');
        if (T.reverseName && name === t('pinPoint')) {
          try { name = await T.reverseName(c.lat, c.lng); } catch { /* الإحداثيات محفوظة رغم فشل التسمية */ }
        }
        state[key] = { name, lat: c.lat, lng: c.lng };
        input.value = name; results.innerHTML = ''; pinWrap.classList.add('wx-hidden'); renderPicked();
      });
      let timer = null; let seq = 0;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        const q = input.value.trim();
        if (q.length < 3) { results.innerHTML = ''; return; }
        timer = setTimeout(async () => {
          const my = ++seq;
          results.innerHTML = `<div class="wx-results"><div class="wx-result"><span>${esc(t('searching'))}</span></div></div>`;
          try {
            const places = await searchPlaces(q);
            if (my !== seq) return;
            results.innerHTML = places.length
              ? '<div class="wx-results">' + places.map((p, i) =>
                  `<button type="button" class="wx-result" data-i="${i}">${icon('pin')}<span><b>${esc(p.name)}</b>${p.detail ? `<span>${esc(p.detail)}</span>` : ''}</span></button>`).join('') + '</div>'
              : `<div class="wx-results"><div class="wx-result"><span>${esc(t('noPlaces'))}</span></div></div>`;
            results.querySelectorAll('.wx-result[data-i]').forEach((btn) => {
              btn.addEventListener('click', () => {
                const p = places[Number(btn.dataset.i)];
                state[key] = { name: p.name, lat: p.lat, lng: p.lng };
                input.value = p.name; results.innerHTML = ''; renderPicked(); syncPinMap();
              });
            });
          } catch (e) {
            if (my === seq) results.innerHTML = `<div class="wx-results"><div class="wx-result"><span>${esc(e.message || t('loadFail'))}</span></div></div>`;
          }
        }, 450);
      });
      wrap.querySelector('[data-wx-loc-me]').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget; btn.disabled = true;
        try {
          const pos = T.geolocate ? await T.geolocate() : await new Promise((resolve, reject) => {
            if (!navigator.geolocation) return reject(new Error(t('locFail')));
            navigator.geolocation.getCurrentPosition(
              (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
              () => reject(new Error(t('locFail'))), { enableHighAccuracy: true, timeout: 12000 });
          });
          let name = en() ? 'My current location' : 'موقعي الحالي';
          if (T.reverseName) { try { name = await T.reverseName(pos.lat, pos.lng); } catch { /* الاسم الافتراضي يكفي */ } }
          state[key] = { name, lat: pos.lat, lng: pos.lng };
          input.value = name; results.innerHTML = ''; renderPicked(); syncPinMap();
        } catch (e) { toast(e.message || t('locFail')); }
        btn.disabled = false;
      });
      renderPicked();
    }

    /* ---------- لوحة طلب خدمة (طرد/ساعة/نقل/جماعية) ---------- */
    let configCache = null;
    async function loadConfig() {
      if (configCache) return configCache;
      try { configCache = await api('/api/expansions/config', { token: token() || undefined }); }
      catch { configCache = null; }
      return configCache;
    }
    function openService(serviceType, preset) {
      if (!token()) { toast(t('needLogin')); return; }
      const state = { serviceType, from: null, to: null, category: 'economy', hours: 2, size: 'small',
        weightKg: '', helpers: 1, floors: 0, elevator: false, payment: 'cash', photoUrls: [], quote: null };
      const isHourly = serviceType === 'hourly';
      const body = openPanel(svcName(serviceType), t(serviceType + 'Sub'), svcIcon[serviceType], `
        <div data-wx-form>
          <div class="wx-sec">
            ${locFieldHtml('from', t('from'))}
            ${isHourly ? '' : locFieldHtml('to', t('to'))}
            ${serviceType === 'parcel' ? `
              <div class="wx-field"><label>${esc(t('size'))}</label><div class="wx-chips" data-wx-size>
                ${[['small', 'sizeS'], ['medium', 'sizeM'], ['large', 'sizeL']].map(([v, k]) =>
                  `<button type="button" class="wx-chip${v === 'small' ? ' on' : ''}" data-v="${v}">${icon('box')}${esc(t(k))}</button>`).join('')}
              </div></div>
              <div class="wx-grid2">
                <div class="wx-field"><label>${esc(t('weight'))}</label>
                  <input class="wx-input" type="number" min="0" step="0.5" inputmode="decimal" data-wx-weight placeholder="1"></div>
                <div class="wx-field"><label>${esc(t('recipientPhone'))}</label>
                  <input class="wx-input" type="tel" inputmode="tel" dir="ltr" data-wx-rphone placeholder="07xxxxxxxxx"></div>
              </div>
              <div class="wx-field"><label>${esc(t('recipientName'))}</label>
                <input class="wx-input" type="text" data-wx-rname></div>` : ''}
            ${isHourly ? `
              <div class="wx-field"><label>${esc(t('category'))}</label><div class="wx-chips" data-wx-cat>
                ${['economy', 'super', 'plus'].map((v) =>
                  `<button type="button" class="wx-chip${v === 'economy' ? ' on' : ''}" data-v="${v}">${icon('car')}${esc(t(v))}</button>`).join('')}
              </div></div>
              <div class="wx-field"><label>${esc(t('hours'))}</label>
                <div class="wx-stepper"><button type="button" data-wx-h="-1" aria-label="-">−</button>
                <b><span data-wx-hours>2</span> ${esc(t('hourWord'))}</b>
                <button type="button" data-wx-h="1" aria-label="+">+</button></div></div>` : ''}
            ${serviceType === 'moving' ? `
              <div class="wx-grid2">
                <div class="wx-field"><label>${esc(t('helpers'))}</label>
                  <div class="wx-stepper"><button type="button" data-wx-help="-1" aria-label="-">−</button>
                  <b data-wx-helpers>1</b><button type="button" data-wx-help="1" aria-label="+">+</button></div></div>
                <div class="wx-field"><label>${esc(t('floors'))}</label>
                  <div class="wx-stepper"><button type="button" data-wx-fl="-1" aria-label="-">−</button>
                  <b data-wx-floors>0</b><button type="button" data-wx-fl="1" aria-label="+">+</button></div></div>
              </div>
              <div class="wx-switch-row"><div class="grow"><b>${esc(t('elevator'))}</b></div>
                <button type="button" class="wx-switch" data-wx-elevator role="switch" aria-checked="false" aria-label="${esc(t('elevator'))}"></button></div>` : ''}
            ${serviceType === 'shared' ? `<div class="wx-note" style="margin:4px 0 0">${esc(t('sharedNote'))}</div>` : ''}
            ${serviceType === 'moving' ? `<div class="wx-note" style="margin:10px 0 0">${esc(t('movingNote'))}</div>` : ''}
          </div>
          <div class="wx-sec">
            <div class="wx-field"><label>${esc(t('description'))} (${esc(t('optional'))})</label>
              <textarea class="wx-input" data-wx-desc maxlength="500" placeholder="${esc(serviceType === 'moving' ? t('movingDesc') : serviceType === 'parcel' ? t('parcelDesc') : '')}"></textarea></div>
            ${(serviceType === 'parcel' || serviceType === 'moving') ? `
            <div class="wx-field"><label>${esc(t('photo'))} (${esc(t('optional'))})</label>
              <label class="wx-btn wx-btn-outline" style="cursor:pointer">${icon('image')}${esc(t('photoAdd'))}
                <input type="file" accept="image/*" class="hidden" data-wx-photo></label>
              <div class="wx-photo-prev" data-wx-photo-prev></div></div>` : ''}
            <div class="wx-field"><label>${esc(t('schedule'))}</label>
              <input class="wx-input" type="datetime-local" data-wx-sched></div>
            <div class="wx-field" style="margin-bottom:0"><label>${esc(t('payment'))}</label>
              <div class="wx-chips" data-wx-pay>
                <button type="button" class="wx-chip on" data-v="cash">${icon('cash')}${esc(t('cash'))}</button>
                <button type="button" class="wx-chip" data-v="wallet">${icon('wallet')}${esc(t('wallet'))}</button>
                <button type="button" class="wx-chip wx-pay-online" data-v="superqi">${icon('card')}${esc(t('onlinePay'))}<small data-wx-online-sub>${esc(t('onlineSoon'))}</small></button>
                <button type="button" class="wx-chip" data-v="family">${icon('users')}${esc(t('familyPay'))}</button>
              </div>
              <p class="wx-note" data-wx-online-note style="margin:8px 0 0">${esc(t('onlineNote'))}</p></div>
          </div>
          <div data-wx-quote-slot></div>
          <div data-wx-msg></div>
          <button type="button" class="wx-btn wx-btn-primary" data-wx-quote>${icon('ticket')}${esc(t('quote'))}</button>
        </div>
        <div data-wx-confirm class="hidden"></div>
        <div data-wx-result class="hidden"></div>`);
      bindLocField(body, 'from', state);
      if (!isHourly) bindLocField(body, 'to', state);
      if (preset && preset.toQuery) {
        const input = body.querySelector('[data-wx-loc="to"] [data-wx-loc-input]');
        if (input) { input.value = preset.toQuery; input.dispatchEvent(new Event('input', { bubbles: true })); }
      }
      const chipGroup = (sel, apply) => {
        const g = body.querySelector(sel); if (!g) return;
        g.querySelectorAll('.wx-chip').forEach((c) => c.addEventListener('click', () => {
          g.querySelectorAll('.wx-chip').forEach((x) => x.classList.remove('on'));
          c.classList.add('on'); apply(c.dataset.v); state.quote = null;
          const slot = body.querySelector('[data-wx-quote-slot]'); if (slot) slot.innerHTML = '';
        }));
      };
      chipGroup('[data-wx-size]', (v) => { state.size = v; });
      chipGroup('[data-wx-cat]', (v) => { state.category = v; });
      state.onlineEnabled = false;
      loadConfig().then((cfg) => {
        state.onlineEnabled = Boolean(cfg && cfg.payments && cfg.payments.superqi && cfg.payments.superqi.enabled);
        const sub = body.querySelector('[data-wx-online-sub]');
        if (sub) sub.textContent = state.onlineEnabled ? 'QiCard' : t('onlineSoon');
        const chip = body.querySelector('.wx-pay-online');
        if (chip) chip.classList.toggle('wx-soon', !state.onlineEnabled);
      });
      chipGroup('[data-wx-pay]', (v) => {
        if (v === 'superqi' && !state.onlineEnabled) {
          toast(t('onlineSoonMsg'));
          const g = body.querySelector('[data-wx-pay]');
          g.querySelectorAll('.wx-chip').forEach((x) => x.classList.toggle('on', x.dataset.v === state.payment));
          return;
        }
        state.payment = v;
      });
      const stepper = (btnSel, get, set, min, max, labelSel) => {
        body.querySelectorAll(btnSel).forEach((b) => b.addEventListener('click', () => {
          const v = Math.max(min, Math.min(max, get() + Number(b.dataset.wxH || b.dataset.wxHelp || b.dataset.wxFl || 0)));
          set(v); const lbl = body.querySelector(labelSel); if (lbl) lbl.textContent = v;
          state.quote = null; const slot = body.querySelector('[data-wx-quote-slot]'); if (slot) slot.innerHTML = '';
        }));
      };
      stepper('[data-wx-h]', () => state.hours, (v) => { state.hours = v; }, 1, 24, '[data-wx-hours]');
      stepper('[data-wx-help]', () => state.helpers, (v) => { state.helpers = v; }, 0, 10, '[data-wx-helpers]');
      stepper('[data-wx-fl]', () => state.floors, (v) => { state.floors = v; }, 0, 30, '[data-wx-floors]');
      const elev = body.querySelector('[data-wx-elevator]');
      if (elev) elev.addEventListener('click', () => {
        state.elevator = !state.elevator;
        elev.classList.toggle('on', state.elevator);
        elev.setAttribute('aria-checked', String(state.elevator));
      });
      const photoInput = body.querySelector('[data-wx-photo]');
      if (photoInput) photoInput.addEventListener('change', async () => {
        const file = photoInput.files && photoInput.files[0];
        if (!file) return;
        const prev = body.querySelector('[data-wx-photo-prev]');
        toast(t('photoUploading'));
        try {
          const url = T.uploadImageFile ? await T.uploadImageFile(file, token())
            : (await api('/api/uploads/image', { method: 'POST', token: token(),
                body: { dataUrl: await new Promise((res, rej) => { const r = new FileReader();
                  r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); }) } })).url;
          if (!url) throw new Error(t('photoFail'));
          state.photoUrls.push(url);
          if (prev) prev.innerHTML += `<img src="${esc(url)}" alt="">`;
        } catch (e) { toast(e.message || t('photoFail')); }
        photoInput.value = '';
      });
      loadConfig(); // تسخين الإعدادات (حدود الطرد/الساعات) دون حجب الواجهة
      const collect = () => ({
        serviceType,
        from: state.from, to: isHourly ? null : state.to,
        category: isHourly ? state.category : undefined,
        hours: isHourly ? state.hours : undefined,
        size: serviceType === 'parcel' ? state.size : undefined,
        weightKg: serviceType === 'parcel' ? (num((body.querySelector('[data-wx-weight]') || {}).value, 0) || undefined) : undefined,
        helpers: serviceType === 'moving' ? state.helpers : undefined,
        floors: serviceType === 'moving' ? state.floors : undefined,
        elevator: serviceType === 'moving' ? state.elevator : undefined,
        shared: serviceType === 'shared' ? true : undefined,
      });
      const msg = body.querySelector('[data-wx-msg]');
      body.querySelector('[data-wx-quote]').addEventListener('click', async (ev) => {
        msg.innerHTML = '';
        if (!state.from || (!isHourly && !state.to)) { msg.innerHTML = errBox(isHourly ? t('needFrom') : t('needFromTo')); return; }
        const btn = ev.currentTarget; btn.disabled = true;
        btn.innerHTML = `<span class="wx-spin"></span>${esc(t('quoting'))}`;
        try {
          const q = await api('/api/expansions/quote', { method: 'POST', token: token(), body: collect() });
          state.quote = q;
          const slot = body.querySelector('[data-wx-quote-slot]');
          const bd = q.breakdown && typeof q.breakdown === 'object' ? Object.entries(q.breakdown) : [];
          const veh = Array.isArray(q.vehicleTypes) && q.vehicleTypes.length
            ? q.vehicleTypes.map((v) => ({ motorbike: t('bike'), bike: t('bike'), car: t('car'),
                pickup: t('pickupTruck'), truck: t('truck') }[v] || v)).join(' / ') : '';
          slot.innerHTML = `<div class="wx-quote">
            <div class="wx-q-lbl">${esc(t('total'))}</div>
            <div class="wx-q-total">${esc(fmt(q.total))}</div>
            ${q.distanceKm ? `<div class="wx-q-lbl">${esc(t('distance'))}: ${esc(fmtKm(q.distanceKm))}</div>` : ''}
            ${veh ? `<div class="wx-q-lbl">${esc(t('vehicle'))}: ${esc(veh)}</div>` : ''}
            ${q.sharedDiscountPercent ? `<div class="wx-q-lbl">${esc(t('sharedDiscount'))}: ${esc(q.sharedDiscountPercent)}%</div>` : ''}
            ${bd.length ? `<table>${bd.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(fmt(v))}</td></tr>`).join('')}</table>` : ''}
          </div>
          <button type="button" class="wx-btn wx-btn-gold" data-wx-review style="margin-bottom:14px">${icon('check')}${esc(t('confirmTitle'))}</button>`;
          slot.querySelector('[data-wx-review]').addEventListener('click', () => showConfirm(body, state, collect));
          slot.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } catch (e) { msg.innerHTML = errBox(e.message || t('loadFail')); }
        btn.disabled = false;
        btn.innerHTML = `${icon('ticket')}${esc(t('quote'))}`;
      });
    }
    function summaryRows(state) {
      const rows = [[t('from'), state.from ? state.from.name : '—']];
      if (state.to) rows.push([t('to'), state.to.name]);
      if (state.serviceType === 'parcel') rows.push([t('size'), t({ small: 'sizeS', medium: 'sizeM', large: 'sizeL' }[state.size] || 'sizeS')]);
      if (state.serviceType === 'hourly') rows.push([t('category'), t(state.category)], [t('hours'), state.hours + ' ' + t('hourWord')]);
      if (state.serviceType === 'moving') rows.push([t('helpers'), state.helpers], [t('floors'), state.floors],
        [t('elevator'), state.elevator ? '✓' : '—']);
      rows.push([t('payment'), state.payment === 'cash' ? t('cash') : state.payment === 'wallet' ? t('wallet') : state.payment === 'superqi' ? t('onlinePay') : t('familyPay')]);
      if (state.quote && state.quote.total !== undefined) rows.push([t('total'), fmt(state.quote.total)]);
      return rows;
    }
    function showConfirm(body, state, collect) {
      const form = body.querySelector('[data-wx-form]');
      const conf = body.querySelector('[data-wx-confirm]');
      form.classList.add('hidden'); conf.classList.remove('hidden');
      conf.innerHTML = `<div class="wx-sec"><h3>${icon('check')}${esc(t('confirmTitle'))} — ${esc(svcName(state.serviceType))}</h3>
        ${summaryRows(state).map(([k, v]) => `<div class="wx-kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}
        </div><div data-wx-conf-msg></div>
        <div class="wx-actions">
          <button type="button" class="wx-btn wx-btn-outline" data-wx-back>${esc(t('back'))}</button>
          <button type="button" class="wx-btn wx-btn-gold" data-wx-send>${icon('send')}${esc(t('confirmSend'))}</button>
        </div>`;
      conf.querySelector('[data-wx-back]').addEventListener('click', () => {
        conf.classList.add('hidden'); form.classList.remove('hidden');
      });
      conf.querySelector('[data-wx-send]').addEventListener('click', async (ev) => {
        const btn = ev.currentTarget; btn.disabled = true;
        btn.innerHTML = `<span class="wx-spin"></span>${esc(t('sending'))}`;
        const val = (sel) => { const el = body.querySelector(sel); return el ? el.value.trim() : ''; };
        const sched = val('[data-wx-sched]');
        const payload = Object.assign(collect(), {
          description: val('[data-wx-desc]') || undefined,
          photoUrl: state.photoUrls[0] || undefined,
          photoUrls: state.photoUrls.length ? state.photoUrls : undefined,
          recipientName: val('[data-wx-rname]') || undefined,
          recipientPhone: val('[data-wx-rphone]') || undefined,
          payment: state.payment,
          scheduledAt: sched ? new Date(sched).toISOString() : undefined,
        });
        try {
          const res = await api('/api/expansions/request', { method: 'POST', token: token(), body: payload });
          if (res && res.payment && res.payment.formUrl) { window.location.href = res.payment.formUrl; return; }
          showResult(body, state, res || {});
        } catch (e) {
          conf.querySelector('[data-wx-conf-msg]').innerHTML = errBox(e.message || t('loadFail'));
          btn.disabled = false;
          btn.innerHTML = `${icon('send')}${esc(t('confirmSend'))}`;
        }
      });
    }
    function showResult(body, state, res) {
      const ride = res.ride || res || {};
      const conf = body.querySelector('[data-wx-confirm]');
      const out = body.querySelector('[data-wx-result]');
      conf.classList.add('hidden'); out.classList.remove('hidden');
      const pickupCode = ride.pickupCode || (ride.serviceDetails && ride.serviceDetails.pickupCode) || (ride.codes && ride.codes.pickup);
      const deliveryCode = ride.deliveryCode || (ride.serviceDetails && ride.serviceDetails.deliveryCode) || (ride.codes && ride.codes.delivery);
      let note = '';
      if (res.joinedShared) note = t('joinedShared');
      else if (state.serviceType === 'shared') note = t('newShared');
      else if (state.serviceType === 'moving') note = t('movingPending');
      out.innerHTML = `<div class="wx-sec"><h3>${icon('check')}${esc(t('resultTitle'))} — ${esc(svcName(state.serviceType))}</h3>
        ${note ? `<div class="wx-ok">${esc(note)}</div>` : ''}
        <div class="wx-kv"><span>${esc(t('status'))}</span><b>${esc(statusText(ride.status))}</b></div>
        ${ride.total !== undefined || ride.fare !== undefined || ride.price !== undefined
          ? `<div class="wx-kv"><span>${esc(t('total'))}</span><b>${esc(fmt(ride.total ?? ride.fare ?? ride.price))}</b></div>` : ''}
        ${pickupCode ? `<div class="wx-code"><span>${esc(t('pickupCode'))}</span><b>${esc(pickupCode)}</b></div>` : ''}
        ${deliveryCode ? `<div class="wx-code"><span>${esc(t('deliveryCode'))}</span><b>${esc(deliveryCode)}</b></div>` : ''}
        </div>
        <div class="wx-actions">
          <button type="button" class="wx-btn wx-btn-outline" data-wx-my>${esc(t('myServices'))}</button>
          <button type="button" class="wx-btn wx-btn-primary" data-wx-done>${esc(t('done'))}</button>
        </div>`;
      out.querySelector('[data-wx-done]').addEventListener('click', closePanel);
      out.querySelector('[data-wx-my]').addEventListener('click', () => openHub('services'));
    }

    /* ---------- مركز: خدماتي / عائلة / حجوزات / عروض ذكية ---------- */
    let meCache = null;
    async function loadMe(force) {
      if (meCache && !force) return meCache;
      meCache = await api('/api/me/expansions', { token: token() });
      return meCache;
    }
    function rideItemHtml(r) {
      const type = r.serviceType || r.type || 'parcel';
      const active = !['completed', 'cancelled'].includes(r.status);
      const pickupCode = r.pickupCode || (r.serviceDetails && r.serviceDetails.pickupCode) || (r.codes && r.codes.pickup);
      const deliveryCode = r.deliveryCode || (r.serviceDetails && r.serviceDetails.deliveryCode) || (r.codes && r.codes.delivery);
      return `<div class="wx-item" data-wx-ride="${esc(r.id)}">
        <div class="wx-item-head"><span class="wx-item-ic">${icon(svcIcon[type] || 'box')}</span>
          <b>${esc(svcName(type))}</b><span class="wx-badge${r.status === 'completed' ? ' ok' : r.status === 'cancelled' ? ' bad' : ''}">${esc(statusText(r.status))}</span></div>
        <div class="wx-kv"><span>${esc(t('from'))}</span><b>${esc(placeName(r.from || r.fromName || r.pickup))}</b></div>
        ${(r.to || r.toName) ? `<div class="wx-kv"><span>${esc(t('to'))}</span><b>${esc(placeName(r.to || r.toName))}</b></div>` : ''}
        ${(r.total !== undefined || r.fare !== undefined) ? `<div class="wx-kv"><span>${esc(t('total'))}</span><b>${esc(fmt(r.total ?? r.fare))}</b></div>` : ''}
        ${r.hours ? `<div class="wx-kv"><span>${esc(t('hours'))}</span><b>${esc(r.hours)}</b></div>` : ''}
        ${r.scheduledAt ? `<div class="wx-kv"><span>${esc(t('schedule').replace(/ \(.*\)/, ''))}</span><b>${esc(fmtDT(r.scheduledAt))}</b></div>` : ''}
        ${r.description ? `<div class="wx-kv"><span>${esc(t('description'))}</span><b>${esc(r.description)}</b></div>` : ''}
        ${active && pickupCode ? `<div class="wx-code"><span>${esc(t('pickupCode'))}</span><b>${esc(pickupCode)}</b></div>` : ''}
        ${active && deliveryCode ? `<div class="wx-code"><span>${esc(t('deliveryCode'))}</span><b>${esc(deliveryCode)}</b></div>` : ''}
        ${type === 'hourly' && active ? `<div class="wx-actions" style="margin-top:12px">
          <button type="button" class="wx-btn wx-btn-outline wx-btn-sm" data-wx-extend>${icon('clock')}${esc(t('extend'))}</button>
          <button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-finish>${esc(t('finishHourly'))}</button></div>` : ''}
      </div>`;
    }
    function bindRideActions(root, reload) {
      root.querySelectorAll('[data-wx-ride]').forEach((el) => {
        const id = el.dataset.wxRide;
        const ext = el.querySelector('[data-wx-extend]');
        if (ext) ext.addEventListener('click', async () => {
          ext.disabled = true;
          try { await api(`/api/rides/${encodeURIComponent(id)}/hourly/extend`,
            { method: 'POST', token: token(), body: { hours: 1 } }); toast(t('extendOk')); reload(); }
          catch (e) { toast(e.message || t('loadFail')); ext.disabled = false; }
        });
        const fin = el.querySelector('[data-wx-finish]');
        if (fin) fin.addEventListener('click', async () => {
          if (!window.confirm(t('confirmFinish'))) return;
          fin.disabled = true;
          try { await api(`/api/rides/${encodeURIComponent(id)}/hourly/finish`,
            { method: 'POST', token: token(), body: {} }); toast(t('finishOk')); reload(); }
          catch (e) { toast(e.message || t('loadFail')); fin.disabled = false; }
        });
      });
    }
    function familyLinkHtml(link, mine) {
      const other = mine ? (link.member || link.memberUser || {}) : (link.owner || link.ownerUser || {});
      const name = other.name || link.memberName || link.ownerName || '—';
      const phone = other.phone || link.memberPhone || link.ownerPhone || '';
      const pending = ['pending', 'invited'].includes(link.status);
      return `<div class="wx-item" data-wx-family="${esc(link.id)}">
        <div class="wx-item-head"><span class="wx-item-ic">${icon('users')}</span>
          <b>${esc(name)}${phone ? ` <span class="num" dir="ltr" style="color:#63766e;font-size:13px">${esc(phone)}</span>` : ''}</b>
          <span class="wx-badge${pending ? '' : ' ok'}">${esc(pending ? statusText(link.status) : t('activeLink'))}</span></div>
        <div class="wx-kv"><span>${esc(t('limitPerRide'))}</span><b>${link.limitPerRide ? esc(fmt(link.limitPerRide)) : '—'}</b></div>
        <div class="wx-kv"><span>${esc(t('monthlyLimit'))}</span><b>${link.monthlyLimit ? esc(fmt(link.monthlyLimit)) : '—'}</b></div>
        ${link.spentThisMonth !== undefined ? `<div class="wx-kv"><span>${en() ? 'Spent this month' : 'المصروف هذا الشهر'}</span><b>${esc(fmt(link.spentThisMonth))}</b></div>` : ''}
        <div class="wx-actions" style="margin-top:12px">
        ${!mine && pending ? `
          <button type="button" class="wx-btn wx-btn-primary wx-btn-sm" data-wx-fam-accept>${esc(t('accept'))}</button>
          <button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-fam-reject>${esc(t('reject'))}</button>` : ''}
        ${mine ? `
          <button type="button" class="wx-btn wx-btn-outline wx-btn-sm" data-wx-fam-edit>${icon('edit')}${esc(t('editLimits'))}</button>
          <button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-fam-remove>${esc(t('remove'))}</button>`
        : (!pending ? `<button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-fam-leave>${esc(t('leave'))}</button>` : '')}
        </div>
        ${mine ? `<div class="wx-grid2 hidden" data-wx-fam-form style="margin-top:12px">
          <div class="wx-field"><label>${esc(t('limitPerRide'))}</label>
            <input class="wx-input" type="number" min="0" inputmode="numeric" data-wx-fam-lpr value="${esc(link.limitPerRide || 0)}"></div>
          <div class="wx-field"><label>${esc(t('monthlyLimit'))}</label>
            <input class="wx-input" type="number" min="0" inputmode="numeric" data-wx-fam-ml value="${esc(link.monthlyLimit || 0)}"></div>
          <button type="button" class="wx-btn wx-btn-primary wx-btn-sm" data-wx-fam-save>${esc(t('save'))}</button></div>` : ''}
      </div>`;
    }
    function bindFamilyActions(root, reload) {
      root.querySelectorAll('[data-wx-family]').forEach((el) => {
        const id = encodeURIComponent(el.dataset.wxFamily);
        const on = (sel, fn) => { const b = el.querySelector(sel); if (b) b.addEventListener('click', () => fn(b)); };
        const act = async (btn, path, opts) => {
          btn.disabled = true;
          try { await api(path, Object.assign({ token: token() }, opts)); reload(); }
          catch (e) { toast(e.message || t('loadFail')); btn.disabled = false; }
        };
        on('[data-wx-fam-accept]', (b) => act(b, `/api/me/family/${id}/respond`, { method: 'POST', body: { accept: true } }));
        on('[data-wx-fam-reject]', (b) => act(b, `/api/me/family/${id}/respond`, { method: 'POST', body: { accept: false } }));
        on('[data-wx-fam-leave]', (b) => { if (window.confirm(t('confirmLeave'))) act(b, `/api/me/family/${id}/leave`, { method: 'POST', body: {} }); });
        on('[data-wx-fam-remove]', (b) => { if (window.confirm(t('confirmRemove'))) act(b, `/api/me/family/${id}`, { method: 'DELETE' }); });
        on('[data-wx-fam-edit]', () => { const f = el.querySelector('[data-wx-fam-form]'); if (f) f.classList.toggle('hidden'); });
        on('[data-wx-fam-save]', (b) => act(b, `/api/me/family/${id}`, { method: 'PUT', body: {
          limitPerRide: num((el.querySelector('[data-wx-fam-lpr]') || {}).value, 0),
          monthlyLimit: num((el.querySelector('[data-wx-fam-ml]') || {}).value, 0) } }));
      });
    }
    function reservationHtml(r) {
      const cancellable = !['cancelled', 'rejected', 'completed'].includes(r.status);
      return `<div class="wx-item" data-wx-res="${esc(r.id)}">
        <div class="wx-item-head"><span class="wx-item-ic">${icon('food')}</span>
          <b>${esc(r.sourceName || r.restaurantName || (r.source && r.source.name) || '—')}</b>
          <span class="wx-badge${r.status === 'confirmed' || r.status === 'approved' ? ' ok' : r.status === 'rejected' || r.status === 'cancelled' ? ' bad' : ''}">${esc(statusText(r.status))}</span></div>
        <div class="wx-kv"><span>${esc(t('date'))}</span><b>${esc(r.date || fmtDT(r.startsAt || r.reservedAt))}</b></div>
        ${r.time ? `<div class="wx-kv"><span>${esc(t('time'))}</span><b class="num">${esc(r.time)}</b></div>` : ''}
        ${r.partySize ? `<div class="wx-kv"><span>${esc(t('partySize'))}</span><b>${esc(r.partySize)}</b></div>` : ''}
        ${r.note ? `<div class="wx-kv"><span>${esc(t('note'))}</span><b>${esc(r.note)}</b></div>` : ''}
        ${r.rejectReason ? `<div class="wx-kv"><span>${en() ? 'Reason' : 'السبب'}</span><b>${esc(r.rejectReason)}</b></div>` : ''}
        ${cancellable ? `<div class="wx-actions" style="margin-top:12px">
          <button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-res-cancel>${esc(t('cancelReservation'))}</button></div>` : ''}
      </div>`;
    }
    function offerHtml(o, dismissable) {
      return `<div class="wx-offer" data-wx-offer="${esc(o.id)}">
        <b>${esc(o.title || '')}</b>${o.body ? `<p>${esc(o.body)}</p>` : ''}
        ${o.sourceName ? `<p>${esc(o.sourceName)}</p>` : ''}
        ${o.couponCode ? `<div><span class="wx-coupon">${esc(o.couponCode)}</span></div>` : ''}
        ${o.endsAt ? `<p>${en() ? 'Until' : 'حتى'} ${esc(fmtDT(o.endsAt))}</p>` : ''}
        ${dismissable ? `<div class="wx-actions" style="margin-top:10px">
          <button type="button" class="wx-btn wx-btn-outline wx-btn-sm" data-wx-offer-dismiss>${esc(t('dismiss'))}</button></div>` : ''}
      </div>`;
    }
    async function openHub(tab) {
      if (!token()) { toast(t('needLogin')); return; }
      const tabs = [['services', 'myServices', 'box'], ['family', 'family', 'users'],
        ['reservations', 'reservations', 'calendar'], ['smart', 'smart', 'ticket']];
      const body = openPanel(t('myServices'), '', 'box',
        `<div class="wx-tabs">${tabs.map(([k, lbl]) =>
          `<button type="button" data-wx-tab="${k}" class="${k === tab ? 'on' : ''}">${esc(t(lbl))}</button>`).join('')}</div>
         <div data-wx-tab-body>${loadingBox()}</div>`);
      const slot = body.querySelector('[data-wx-tab-body]');
      const reload = () => render(tab, true);
      async function render(which, force) {
        tab = which;
        body.querySelectorAll('[data-wx-tab]').forEach((b) => b.classList.toggle('on', b.dataset.wxTab === which));
        slot.innerHTML = loadingBox();
        let me;
        try { me = await loadMe(force); }
        catch (e) {
          slot.innerHTML = errBox(e.message || t('loadFail'))
            + `<button type="button" class="wx-btn wx-btn-outline" data-wx-retry>${esc(t('retry'))}</button>`;
          slot.querySelector('[data-wx-retry]').addEventListener('click', reload);
          return;
        }
        if (which === 'services') {
          const rides = Array.isArray(me.rides) ? me.rides : [];
          slot.innerHTML = rides.length ? rides.map(rideItemHtml).join('') : emptyBox('box', t('empty'));
          bindRideActions(slot, reload);
        } else if (which === 'family') {
          const fam = me.family || {};
          const asOwner = Array.isArray(fam.asOwner) ? fam.asOwner : [];
          const asMember = Array.isArray(fam.asMember) ? fam.asMember : [];
          const paid = Array.isArray(fam.paidHistory) ? fam.paidHistory : [];
          slot.innerHTML = `
            <div class="wx-sec"><h3>${icon('users')}${esc(t('family'))}</h3>
              <p class="wx-sub">${esc(t('familyExplain'))}</p>
              <div class="wx-field"><label>${esc(t('phone'))}</label>
                <input class="wx-input" type="tel" inputmode="tel" dir="ltr" data-wx-inv-phone placeholder="07xxxxxxxxx"></div>
              <div class="wx-grid2">
                <div class="wx-field"><label>${esc(t('limitPerRide'))}</label>
                  <input class="wx-input" type="number" min="0" inputmode="numeric" data-wx-inv-lpr value="0"></div>
                <div class="wx-field"><label>${esc(t('monthlyLimit'))}</label>
                  <input class="wx-input" type="number" min="0" inputmode="numeric" data-wx-inv-ml value="0"></div>
              </div>
              <div data-wx-inv-msg></div>
              <button type="button" class="wx-btn wx-btn-primary" data-wx-invite>${icon('send')}${esc(t('sendInvite'))}</button>
            </div>
            <div class="wx-sec"><h3>${esc(t('asOwner'))}</h3>
              ${asOwner.length ? asOwner.map((l) => familyLinkHtml(l, true)).join('') : emptyBox('users', t('empty'))}</div>
            <div class="wx-sec"><h3>${esc(t('asMember'))}</h3>
              ${asMember.length ? asMember.map((l) => familyLinkHtml(l, false)).join('') : emptyBox('users', t('empty'))}</div>
            ${paid.length ? `<div class="wx-sec"><h3>${esc(t('paidHistory'))}</h3>
              ${paid.map((p) => `<div class="wx-kv"><span>${esc(p.memberName || p.name || '')} — ${esc(fmtDT(p.createdAt || p.at))}</span><b>${esc(fmt(p.amount ?? p.total))}</b></div>`).join('')}</div>` : ''}`;
          bindFamilyActions(slot, reload);
          slot.querySelector('[data-wx-invite]').addEventListener('click', async (ev) => {
            const phone = slot.querySelector('[data-wx-inv-phone]').value.trim();
            const msgEl = slot.querySelector('[data-wx-inv-msg]');
            if (!phone) { msgEl.innerHTML = errBox(t('phone')); return; }
            ev.currentTarget.disabled = true;
            try {
              await api('/api/me/family/invite', { method: 'POST', token: token(), body: { phone,
                limitPerRide: num(slot.querySelector('[data-wx-inv-lpr]').value, 0),
                monthlyLimit: num(slot.querySelector('[data-wx-inv-ml]').value, 0) } });
              toast(t('inviteOk')); reload();
            } catch (e) { msgEl.innerHTML = errBox(e.message || t('loadFail')); ev.currentTarget.disabled = false; }
          });
        } else if (which === 'reservations') {
          const list = Array.isArray(me.reservations) ? me.reservations : [];
          slot.innerHTML = `<button type="button" class="wx-btn wx-btn-gold" data-wx-new-res style="margin-bottom:14px">${icon('calendar')}${esc(t('newReservation'))}</button>`
            + (list.length ? list.map(reservationHtml).join('') : emptyBox('calendar', t('empty')));
          slot.querySelector('[data-wx-new-res]').addEventListener('click', () => openReservationForm(reload));
          slot.querySelectorAll('[data-wx-res]').forEach((el) => {
            const b = el.querySelector('[data-wx-res-cancel]');
            if (b) b.addEventListener('click', async () => {
              if (!window.confirm(t('confirmCancelRes'))) return;
              b.disabled = true;
              try { await api(`/api/me/table-reservations/${encodeURIComponent(el.dataset.wxRes)}`,
                { method: 'DELETE', token: token() }); reload(); }
              catch (e) { toast(e.message || t('loadFail')); b.disabled = false; }
            });
          });
        } else if (which === 'smart') {
          renderSmart(slot, me, reload);
        }
      }
      body.querySelectorAll('[data-wx-tab]').forEach((b) =>
        b.addEventListener('click', () => render(b.dataset.wxTab, false)));
      render(tab || 'services', true);
    }
    function renderSmart(slot, me, reload) {
      const prefs = me.smartOffers || {};
      const offers = Array.isArray(me.offers) ? me.offers : [];
      const interests = Array.isArray(prefs.interests) ? prefs.interests : [];
      const optIn = !!prefs.optIn;
      slot.innerHTML = `
        <div class="wx-sec"><h3>${icon('ticket')}${esc(t('smart'))}</h3>
          <p class="wx-sub">${esc(t('smartExplain'))}</p>
          <div class="wx-switch-row"><div class="grow"><b>${esc(optIn ? t('smartOn') : t('smartOff'))}</b></div>
            <button type="button" class="wx-switch${optIn ? ' on' : ''}" data-wx-smart-toggle role="switch"
              aria-checked="${optIn}" aria-label="${esc(t('smart'))}"></button></div>
          ${optIn ? `<button type="button" class="wx-btn wx-btn-danger" data-wx-smart-stop style="margin-top:10px">${icon('ban')}${esc(t('stopNow'))}</button>` : ''}
          <div class="wx-field" style="margin-top:14px"><label>${esc(t('interests'))}</label>
            <div class="wx-chips" data-wx-interests>
              ${[['taxi', 'iTaxi'], ['restaurant', 'iRestaurant'], ['market', 'iMarket'], ['parcel', 'iParcel']].map(([v, k]) =>
                `<button type="button" class="wx-chip${interests.includes(v) ? ' on' : ''}" data-v="${v}">${esc(t(k))}</button>`).join('')}
            </div></div>
          <div class="wx-field"><label>${esc(t('maxPerWeek'))}</label>
            <div class="wx-stepper"><button type="button" data-wx-mpw="-1" aria-label="-">−</button>
            <b data-wx-mpw-val>${esc(prefs.maxPerWeek ?? 3)}</b>
            <button type="button" data-wx-mpw="1" aria-label="+">+</button></div></div>
          <div data-wx-smart-msg></div>
          <button type="button" class="wx-btn wx-btn-primary" data-wx-smart-save>${esc(t('save'))}</button>
        </div>
        ${optIn ? `<div class="wx-sec"><h3>${icon('ticket')}${en() ? 'Offers for you' : 'عروض لك'}</h3>
          ${offers.length ? offers.map((o) => offerHtml(o, true)).join('') : emptyBox('ticket', t('noOffers'))}</div>` : ''}`;
      let maxPerWeek = num(prefs.maxPerWeek, 3);
      slot.querySelectorAll('[data-wx-mpw]').forEach((b) => b.addEventListener('click', () => {
        maxPerWeek = Math.max(0, Math.min(21, maxPerWeek + Number(b.dataset.wxMpw)));
        slot.querySelector('[data-wx-mpw-val]').textContent = maxPerWeek;
      }));
      slot.querySelectorAll('[data-wx-interests] .wx-chip').forEach((c) =>
        c.addEventListener('click', () => c.classList.toggle('on')));
      const save = async (nextOptIn, btn) => {
        if (btn) btn.disabled = true;
        const chosen = Array.from(slot.querySelectorAll('[data-wx-interests] .wx-chip.on')).map((c) => c.dataset.v);
        let lat; let lng;
        if (nextOptIn) {
          try { const p = T.geolocate ? await T.geolocate() : null; if (p) { lat = p.lat; lng = p.lng; } }
          catch { /* بلا موقع: الخادم يقرر، والعروض العامة فقط */ }
        }
        try {
          await api('/api/me/smart-offers', { method: 'PUT', token: token(),
            body: { optIn: nextOptIn, interests: chosen, maxPerWeek, lat, lng } });
          toast(nextOptIn ? t('smartSaved') : t('smartStopped'));
          reload();
        } catch (e) {
          slot.querySelector('[data-wx-smart-msg]').innerHTML = errBox(e.message || t('loadFail'));
          if (btn) btn.disabled = false;
        }
      };
      slot.querySelector('[data-wx-smart-toggle]').addEventListener('click', (ev) => save(!optIn, ev.currentTarget));
      const stop = slot.querySelector('[data-wx-smart-stop]');
      if (stop) stop.addEventListener('click', (ev) => save(false, ev.currentTarget));
      slot.querySelector('[data-wx-smart-save]').addEventListener('click', (ev) => save(optIn, ev.currentTarget));
      slot.querySelectorAll('[data-wx-offer]').forEach((el) => {
        const b = el.querySelector('[data-wx-offer-dismiss]');
        if (b) b.addEventListener('click', async () => {
          b.disabled = true;
          try { await api(`/api/me/smart-offers/${encodeURIComponent(el.dataset.wxOffer)}/dismiss`,
            { method: 'POST', token: token(), body: {} }); el.remove(); }
          catch (e) { toast(e.message || t('loadFail')); b.disabled = false; }
        });
      });
    }
    async function openReservationForm(onDone) {
      const body = openPanel(t('newReservation'), t('chooseRestaurant'), 'calendar', loadingBox());
      let restaurants = [];
      try {
        const data = await api('/api/restaurants', { token: token() });
        const list = Array.isArray(data) ? data : (data.restaurants || data.sources || data.items || []);
        restaurants = list.filter((r) => r && r.tableBooking && r.tableBooking.enabled);
      } catch (e) {
        body.innerHTML = errBox(e.message || t('loadFail'));
        return;
      }
      if (!restaurants.length) { body.innerHTML = emptyBox('food', t('noBookable')); return; }
      let chosen = null; let party = 2;
      body.innerHTML = `<div class="wx-sec"><h3>${icon('food')}${esc(t('chooseRestaurant'))}</h3>
          <div data-wx-rest-list>${restaurants.map((r, i) => `
            <button type="button" class="wx-item" data-wx-rest="${i}" style="width:100%;text-align:start;cursor:pointer">
              <div class="wx-item-head"><span class="wx-item-ic">${icon('food')}</span><b>${esc(r.name || '—')}</b></div>
              ${r.tableBooking.capacity ? `<div class="wx-kv"><span>${esc(t('capacity'))}</span><b>${esc(r.tableBooking.capacity)}</b></div>` : ''}
              ${Array.isArray(r.tableBooking.slots) && r.tableBooking.slots.length
                ? `<div class="wx-kv"><span>${esc(t('slots'))}</span><b class="num">${esc(r.tableBooking.slots.join(' · '))}</b></div>` : ''}
            </button>`).join('')}</div></div>
        <div class="wx-sec hidden" data-wx-res-form>
          <div class="wx-grid2">
            <div class="wx-field"><label>${esc(t('date'))}</label><input class="wx-input" type="date" data-wx-res-date></div>
            <div class="wx-field"><label>${esc(t('time'))}</label><span data-wx-res-time-slot></span></div>
          </div>
          <div class="wx-field"><label>${esc(t('partySize'))}</label>
            <div class="wx-stepper"><button type="button" data-wx-party="-1" aria-label="-">−</button>
            <b data-wx-party-val>2</b><button type="button" data-wx-party="1" aria-label="+">+</button></div></div>
          <div class="wx-field"><label>${esc(t('note'))} (${esc(t('optional'))})</label>
            <textarea class="wx-input" data-wx-res-note maxlength="300"></textarea></div>
          <div data-wx-res-msg></div>
          <button type="button" class="wx-btn wx-btn-gold" data-wx-res-send>${icon('calendar')}${esc(t('book'))}</button>
        </div>`;
      const form = body.querySelector('[data-wx-res-form]');
      body.querySelectorAll('[data-wx-rest]').forEach((btn) => btn.addEventListener('click', () => {
        chosen = restaurants[Number(btn.dataset.wxRest)];
        body.querySelectorAll('[data-wx-rest]').forEach((x) => { x.style.borderColor = ''; });
        btn.style.borderColor = '#f5a800'; btn.style.boxShadow = '0 0 0 3px rgba(245,168,0,.25)';
        const slots = chosen.tableBooking && Array.isArray(chosen.tableBooking.slots) ? chosen.tableBooking.slots : [];
        body.querySelector('[data-wx-res-time-slot]').innerHTML = slots.length
          ? `<select class="wx-input" data-wx-res-time>${slots.map((s) => `<option value="${esc(s)}">${esc(s)}</option>`).join('')}</select>`
          : '<input class="wx-input" type="time" data-wx-res-time>';
        form.classList.remove('hidden');
        form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }));
      body.querySelectorAll('[data-wx-party]').forEach((b) => b.addEventListener('click', () => {
        party = Math.max(1, Math.min(30, party + Number(b.dataset.wxParty)));
        body.querySelector('[data-wx-party-val]').textContent = party;
      }));
      body.querySelector('[data-wx-res-send]').addEventListener('click', async (ev) => {
        const msgEl = body.querySelector('[data-wx-res-msg]');
        const date = (body.querySelector('[data-wx-res-date]') || {}).value;
        const time = (body.querySelector('[data-wx-res-time]') || {}).value;
        if (!chosen || !date || !time) { msgEl.innerHTML = errBox(en() ? 'Choose restaurant, date and time' : 'اختر المطعم والتاريخ والوقت'); return; }
        ev.currentTarget.disabled = true;
        try {
          await api('/api/me/table-reservations', { method: 'POST', token: token(), body: {
            sourceId: chosen.id, date, time, partySize: party,
            note: (body.querySelector('[data-wx-res-note]') || {}).value || undefined } });
          toast(t('bookOk'));
          openHub('reservations');
          if (onDone) onDone();
        } catch (e) { msgEl.innerHTML = errBox(e.message || t('loadFail')); ev.currentTarget.disabled = false; }
      });
    }

    /* ---------- المساعد الصوتي ---------- */
    let recognition = null;
    function stopVoice() {
      if (recognition) { try { recognition.abort(); } catch { /* صامت */ } recognition = null; }
    }
    function parseVoice(raw) {
      const s = String(raw || '').trim();
      const low = s.toLowerCase();
      const after = (re) => { const m = s.match(re); return m ? m[1].trim().replace(/[؟?.!]+$/, '') : null; };
      let q;
      if ((q = after(/(?:اطلب|أطلب|ارسل|أرسل|ودّي|ودي)\s+(?:طرد|طرود|باكج)\s+(?:إلى|الى|لـ|ل)\s*(.+)/))
        || (q = after(/(?:send|ship)\s+(?:a\s+)?parcel\s+to\s+(.+)/i))) return { action: 'parcel', query: q };
      if ((q = after(/(?:اطلب|أطلب|اريد|أريد|خذني|ودّيني|وديني)\s+(?:تكسي|تاكسي|سيارة)?\s*(?:إلى|الى|لـ|ل)\s*(.+)/))
        || (q = after(/(?:order|book|get)\s+(?:a\s+)?(?:taxi|car|ride)\s+to\s+(.+)/i))) return { action: 'taxi', query: q };
      if (/افتح\s+(?:المطاعم|مطاعم)|المطاعم$|open\s+restaurants?/i.test(low)) return { action: 'restaurants', query: '' };
      if (/افتح\s+(?:السوبر\s*ماركت|السوق|المتجر)|open\s+(?:supermarket|market|store)/i.test(low)) return { action: 'market', query: '' };
      if ((q = after(/(?:ابحث|دوّر|دور)\s+(?:عن|على)\s+(.+)/)) || (q = after(/search\s+(?:for\s+)?(.+)/i)))
        return { action: 'search', query: q };
      return null;
    }
    function voiceActionLabel(cmd) {
      if (cmd.action === 'taxi') return `${t('actTaxi')} «${cmd.query}»`;
      if (cmd.action === 'parcel') return `${t('actParcel')} «${cmd.query}»`;
      if (cmd.action === 'search') return `${t('actSearch')} «${cmd.query}»`;
      if (cmd.action === 'restaurants') return t('actRestaurants');
      return t('actMarket');
    }
    function openVoice() {
      const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
      const body = openPanel(t('voiceTitle'), t('voiceHint'), 'mic', `
        <div class="wx-sec" style="text-align:center">
          <div class="wx-mic-live" data-wx-mic-ic>${icon('mic')}</div>
          <div class="wx-heard hidden" data-wx-heard></div>
          <div data-wx-voice-msg></div>
          <button type="button" class="wx-btn wx-btn-primary" data-wx-voice-start>${icon('mic')}${esc(t('voiceTap'))}</button>
          <div class="wx-field" style="text-align:start;margin-top:16px">
            <label>${esc(t('voiceType'))}</label>
            <input class="wx-input" data-wx-voice-text autocomplete="off"
              placeholder="${esc(en() ? 'Order a taxi to Mansour' : 'اطلب تكسي إلى المنصور')}">
          </div>
          <button type="button" class="wx-btn wx-btn-outline" data-wx-voice-run>${esc(t('voiceRun'))}</button>
          <div data-wx-voice-confirm></div>
        </div>`);
      const msgEl = body.querySelector('[data-wx-voice-msg]');
      const heardEl = body.querySelector('[data-wx-heard]');
      const confirmEl = body.querySelector('[data-wx-voice-confirm]');
      const startBtn = body.querySelector('[data-wx-voice-start]');
      const micIc = body.querySelector('[data-wx-mic-ic]');
      const textEl = body.querySelector('[data-wx-voice-text]');
      function showConfirm(text) {
        const cmd = parseVoice(text);
        heardEl.classList.remove('hidden');
        heardEl.textContent = `${t('voiceHeard')} ${text}`;
        if (!cmd) { msgEl.innerHTML = errBox(t('voiceUnknown')); confirmEl.innerHTML = ''; return; }
        msgEl.innerHTML = '';
        confirmEl.innerHTML = `<div class="wx-ok" style="margin-top:14px;text-align:start">
            <b>${esc(t('voiceConfirm'))}</b><br>${esc(voiceActionLabel(cmd))}</div>
          <div class="wx-actions">
            <button type="button" class="wx-btn wx-btn-outline" data-wx-voice-no>${esc(t('voiceNo'))}</button>
            <button type="button" class="wx-btn wx-btn-gold" data-wx-voice-yes>${icon('check')}${esc(t('voiceYes'))}</button>
          </div>`;
        confirmEl.querySelector('[data-wx-voice-no]').addEventListener('click', () => { confirmEl.innerHTML = ''; });
        confirmEl.querySelector('[data-wx-voice-yes]').addEventListener('click', () => {
          if (cmd.action === 'parcel') { openService('parcel', { toQuery: cmd.query }); return; }
          closePanel();
          window.dispatchEvent(new CustomEvent('wassalni:voice', { detail: { action: cmd.action, query: cmd.query } }));
        });
      }
      /* البديل الكتابي يعمل دائماً — خصوصاً آيفون حيث التعرف الصوتي غير متاح غالباً */
      body.querySelector('[data-wx-voice-run]').addEventListener('click', () => {
        const text = textEl.value.trim();
        if (!text) { textEl.focus(); return; }
        showConfirm(text);
      });
      textEl.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); body.querySelector('[data-wx-voice-run]').click(); } });
      if (!SR) {
        msgEl.innerHTML = errBox(t('voiceUnsupported'));
        startBtn.disabled = true;
        return;
      }
      let listening = false;
      function setListening(on) {
        listening = on;
        micIc.classList.toggle('listening', on);
        startBtn.innerHTML = on
          ? `${icon('mic')}${esc(t('voiceStop'))}`
          : `${icon('mic')}${esc(t('voiceTap'))}`;
      }
      async function startListening(lang, retried) {
        /* إذن الميكروفون صراحة أولاً حتى يظهر طلب الإذن على آيفون/أندرويد
           بدل فشل صامت؛ نوقف المسار فوراً حتى لا يحجز الميكروفون عن التعرف */
        if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
          try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            stream.getTracks().forEach((tr) => tr.stop());
          } catch (e) {
            setListening(false);
            msgEl.innerHTML = errBox(t('voiceDenied'));
            return;
          }
        }
        stopVoice();
        recognition = new SR();
        recognition.lang = lang;
        recognition.interimResults = true;
        recognition.continuous = false;
        recognition.maxAlternatives = 1;
        let finalText = '';
        let heardAny = false;
        const noSpeechTimer = setTimeout(() => {
          if (!heardAny && recognition) { try { recognition.stop(); } catch { /* صامت */ } }
        }, 12000);
        recognition.onstart = () => {
          setListening(true);
          heardEl.classList.remove('hidden');
          heardEl.textContent = t('voiceListening');
        };
        recognition.onresult = (ev) => {
          heardAny = true;
          let interim = '';
          for (const r of ev.results) { if (r.isFinal) finalText += r[0].transcript; else interim += r[0].transcript; }
          heardEl.textContent = `${t('voiceHeard')} ${finalText || interim}`;
        };
        recognition.onerror = (ev) => {
          clearTimeout(noSpeechTimer);
          setListening(false);
          if ((ev.error === 'language-not-supported') && !retried) {
            startListening(en() ? 'en-US' : 'ar-SA', true);
            return;
          }
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') msgEl.innerHTML = errBox(t('voiceDenied'));
          else if (ev.error === 'no-speech' || ev.error === 'audio-capture') msgEl.innerHTML = errBox(t('voiceNoSpeech'));
          else if (ev.error !== 'aborted') msgEl.innerHTML = errBox(t('voiceUnsupported'));
        };
        recognition.onend = () => {
          clearTimeout(noSpeechTimer);
          setListening(false);
          const text = finalText.trim();
          if (text) showConfirm(text);
          else if (!heardAny && !msgEl.innerHTML) {
            heardEl.classList.add('hidden');
          }
        };
        try { recognition.start(); }
        catch { setListening(false); msgEl.innerHTML = errBox(t('voiceUnsupported')); }
      }
      startBtn.addEventListener('click', () => {
        if (listening) { stopVoice(); setListening(false); return; }
        confirmEl.innerHTML = ''; msgEl.innerHTML = '';
        heardEl.classList.remove('hidden');
        heardEl.textContent = t('voiceListening');
        startListening(en() ? 'en-US' : 'ar-IQ', false);
      });
    }

    /* ---------- حقن الواجهة في الصفحة ---------- */
    function injectServiceCards() {
      const grid = document.querySelector('.service-grid');
      if (!grid) return;
      /* البطاقات ثابتة في index.html حتى تظهر دائماً؛ هنا نربط الضغط فقط
         ونضيف أي بطاقة ناقصة (صفحة قديمة من الكاش) دون تكرار */
      ['parcel', 'hourly', 'moving', 'shared'].forEach((svc) => {
        let btn = grid.querySelector(`[data-wx-service="${svc}"]`);
        if (!btn) {
          btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `service-card wx-card svc-${svc}`;
          btn.dataset.wxService = svc;
          btn.innerHTML = `<span class="svc-ic">${icon(svcIcon[svc])}</span>
            <span class="svc-label">${esc(svcName(svc))}</span>
            <span class="svc-sub">${esc(t(svc + 'Sub'))}</span>`;
          grid.appendChild(btn);
        }
        if (!btn.dataset.wxBound) {
          btn.dataset.wxBound = '1';
          btn.addEventListener('click', () => openService(svc));
        }
      });
      let row = document.querySelector('.wx-voice-row');
      if (!row) {
        row = document.createElement('div');
        row.className = 'wx-voice-row';
        row.innerHTML = `<button type="button" class="wx-voice-btn" data-wx-voice>${icon('mic')}${esc(t('voice'))}</button>`;
        grid.insertAdjacentElement('afterend', row);
      }
      const voiceBtn = row.querySelector('[data-wx-voice]');
      if (voiceBtn && !voiceBtn.dataset.wxBound) {
        voiceBtn.dataset.wxBound = '1';
        voiceBtn.addEventListener('click', openVoice);
      }
    }
    function injectDrawerLinks() {
      const nav = document.querySelector('#drawer nav');
      if (!nav || nav.querySelector('[data-wx-hub]')) return;
      const items = [['services', 'myServices', 'box'], ['family', 'family', 'users'],
        ['reservations', 'reservations', 'calendar'], ['smart', 'smart', 'ticket']];
      const anchor = nav.querySelector('#btnLogout') || null;
      items.forEach(([tab, lbl, ic]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'drawer-item';
        btn.dataset.wxHub = tab;
        btn.innerHTML = `${icon(ic)}${esc(t(lbl))}<span class="chev">${icon('back')}</span>`;
        btn.addEventListener('click', () => {
          const drawer = $('drawer'); const ov = $('drawerOverlay');
          if (drawer) drawer.classList.remove('on');
          if (ov) ov.classList.remove('on');
          openHub(tab);
        });
        if (anchor) nav.insertBefore(btn, anchor); else nav.appendChild(btn);
      });
    }
    function injectGuestButton() {
      if (token()) return;
      const stage = $('stageAuth');
      if (!stage || stage.querySelector('[data-wx-guest]')) return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wx-guest-btn';
      btn.dataset.wxGuest = '1';
      btn.innerHTML = `${icon('search')}${esc(t('guest'))}`;
      btn.title = t('guestSub');
      btn.addEventListener('click', () => {
        window.dispatchEvent(new CustomEvent('wassalni:guest'));
      });
      const hero = stage.querySelector('.auth-hero');
      if (hero) hero.insertAdjacentElement('afterend', btn);
      else stage.insertBefore(btn, stage.firstChild);
      const sub = document.createElement('p');
      sub.className = 'small muted';
      sub.style.cssText = 'text-align:center;line-height:1.7;margin:2px 0 10px';
      sub.textContent = t('guestSub');
      btn.insertAdjacentElement('afterend', sub);
    }
    function injectSmartOffersHome() {
      /* قسم عروض ذكية في الرئيسية: يظهر فقط بعروض حقيقية وموافقة مفعّلة */
      if (!token() || document.querySelector('[data-wx-smart-home]')) return;
      const grid = document.querySelector('.service-grid');
      if (!grid) return;
      loadMe(false).then((me) => {
        const prefs = (me && me.smartOffers) || {};
        const offers = me && Array.isArray(me.offers) ? me.offers : [];
        if (!prefs.optIn || !offers.length) return;
        if (document.querySelector('[data-wx-smart-home]')) return;
        const sec = document.createElement('div');
        sec.dataset.wxSmartHome = '1';
        sec.innerHTML = `<p class="section-label">${icon('ticket')}${esc(t('smart'))}</p>`
          + offers.slice(0, 3).map((o) => offerHtml(o, true)).join('')
          + `<button type="button" class="wx-btn wx-btn-danger wx-btn-sm" data-wx-smart-stop-home>${icon('ban')}${esc(t('stopNow'))}</button>`;
        const anchor = document.querySelector('.wx-voice-row') || grid;
        anchor.insertAdjacentElement('afterend', sec);
        sec.querySelectorAll('[data-wx-offer]').forEach((el) => {
          const b = el.querySelector('[data-wx-offer-dismiss]');
          if (b) b.addEventListener('click', async () => {
            b.disabled = true;
            try { await api(`/api/me/smart-offers/${encodeURIComponent(el.dataset.wxOffer)}/dismiss`,
              { method: 'POST', token: token(), body: {} }); el.remove(); }
            catch (e) { toast(e.message || t('loadFail')); b.disabled = false; }
          });
        });
        sec.querySelector('[data-wx-smart-stop-home]').addEventListener('click', async (ev) => {
          ev.currentTarget.disabled = true;
          try {
            await api('/api/me/smart-offers', { method: 'PUT', token: token(),
              body: { optIn: false, interests: prefs.interests || [], maxPerWeek: prefs.maxPerWeek ?? 3 } });
            toast(t('smartStopped')); sec.remove(); meCache = null;
          } catch (e) { toast(e.message || t('loadFail')); ev.currentTarget.disabled = false; }
        });
      }).catch(() => { /* صامت: لا قسم دون بيانات حقيقية */ });
    }
    function init() {
      injectServiceCards();
      injectDrawerLinks();
      injectGuestButton();
      injectSmartOffersHome();
      /* إعادة حقن خفيفة إن أعاد app.js رسم الرئيسية/الدرج لاحقاً */
      let tries = 0;
      const iv = setInterval(() => {
        tries += 1;
        injectServiceCards(); injectDrawerLinks(); injectGuestButton();
        if (tries >= 10) clearInterval(iv);
      }, 1500);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.WassalniExpansions = { openService, openHub, openVoice, closePanel };
  } catch (e) {
    if (window.console) console.warn('[expansions] disabled:', e && e.message);
  }
})();
