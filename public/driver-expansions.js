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
      .offer-wrap{z-index:1500!important} /* v101 بطاقة قبول الحجز فوق شاشة المبدأ/المقصد دائماً */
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
      /* v99: مستطيل المبدأ/المقصد مثل تصميم الزبون — خط ثابت كراج لكراج */
      .dx-ic-route-box{background:linear-gradient(160deg,#fff8ea,#fff);border:1.5px solid #f0d9a8;
        border-radius:20px;padding:14px;margin-bottom:12px;box-shadow:0 8px 26px rgba(146,96,0,.10)}
      .dx-ic-field{display:flex;align-items:center;gap:9px;margin-bottom:10px}
      .dx-ic-field .dx-ic-input{flex:1;min-width:0;margin-bottom:0}
      .dx-ic-dot{width:13px;height:13px;border-radius:50%;flex:none;border:2.5px solid #fff;box-shadow:0 0 0 2px rgba(0,0,0,.08)}
      .dx-ic-dot-from{background:#00a87e}.dx-ic-dot-to{background:#e8590c}
      .dx-ic-pin{flex:none;width:44px;height:44px;border-radius:14px;border:1.5px solid #f0d9a8;
        background:#fff;color:#b97a00;display:flex;align-items:center;justify-content:center;cursor:pointer;font:inherit}
      .dx-ic-pin:active{transform:scale(.95)}.dx-ic-pin .ic{width:21px;height:21px}
      .dx-ic-legend{display:flex;align-items:center;gap:6px;margin:2px 0 0;font-size:12.5px;color:#63766e;flex-wrap:wrap}
      .dx-ic-key{width:15px;height:15px;border-radius:5px;display:inline-block}
      .dx-ic-key-free{background:#12b76a}.dx-ic-key-booked{background:#e03131}
      .dx-ic-results{border:1.5px solid #dce8e1;border-radius:13px;overflow:hidden;margin:-4px 0 10px;background:#fff}
      .dx-ic-result{display:block;width:100%;text-align:start;background:#fff;border:none;border-bottom:1px solid #eef2ef;padding:10px 12px;font:inherit;cursor:pointer}
      .dx-ic-seats{display:flex;gap:9px;margin:10px 0}
      .dx-ic-seat{flex:1;min-height:52px;border-radius:14px;border:2.5px solid rgba(255,255,255,.85);color:#fff;font:inherit;font-weight:900;font-size:17px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.22)}
      .dx-ic-seat.free{background:linear-gradient(150deg,#2bd47e,#0c9a52)}
      .dx-ic-seat.booked{background:linear-gradient(150deg,#f0524a,#c81e1e)}
      .dx-ic-seat:active{transform:scale(.95)}
      /* v97: بطاقة بين المحافظات الكبيرة في واجهة السائق — برتقالي/ذهبي */
      .dx-ic-card{display:flex;align-items:center;gap:13px;width:100%;box-sizing:border-box;margin-top:10px;
        padding:15px 16px;border:none;border-radius:20px;cursor:pointer;font:inherit;text-align:start;color:#fff;
        background:linear-gradient(140deg,#7a3c00,#c25e00 45%,#e07b00 75%,#f59e0b);
        box-shadow:0 14px 32px rgba(194,94,0,.38),inset 0 1px 0 rgba(255,255,255,.35)}
      .dx-ic-card:active{transform:scale(.985)}
      .dx-ic-card-ic{width:54px;height:54px;flex:none;border-radius:17px;display:flex;align-items:center;justify-content:center;
        background:rgba(255,217,77,.20);border:1.5px solid rgba(255,217,77,.75);color:#ffd94d}
      .dx-ic-card-ic .ic{width:30px;height:30px}
      .dx-ic-card-tx{flex:1;min-width:0}
      .dx-ic-card-tx b{display:block;font-size:18.5px;font-weight:900;line-height:1.35}
      .dx-ic-card-tx span{display:block;font-size:12.5px;opacity:.92;line-height:1.6;margin-top:1px}
      .dx-ic-card-badge{flex:none;background:#e03131;color:#fff;border-radius:999px;min-width:27px;height:27px;
        padding:0 8px;display:inline-flex;align-items:center;justify-content:center;font-size:13.5px;font-weight:900;
        box-shadow:0 5px 14px rgba(224,49,49,.5)}
      .dx-ic-card-chev{flex:none;opacity:.85;display:flex}
      .dx-head-ic{background:linear-gradient(150deg,#7a3c00,#c25e00 55%,#e07b00)}
      /* v100: مجسم السيارة الكحلية مكشوفة السقف بكراسيها البيضاء — نفس
         صورة الزبون، مرفوع لفوق وأصغر وثابت لا يتحرك صاعداً نازلاً */
      .dx-car{position:relative;width:min(72%,270px);margin:0 auto}
      .dx-car-inner{position:relative}
      .dx-car-img{width:100%;height:auto;display:block;border-radius:24px;filter:drop-shadow(0 14px 22px rgba(10,25,60,.22))}
      .dx-ic-prices{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 2px}
      .dx-ic-price{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:800;color:#63766e}
      .dx-ic-price input{width:100%;box-sizing:border-box;padding:10px 6px;border:1.5px solid #e3cf9e;border-radius:12px;
        font:inherit;font-size:14px;font-weight:800;text-align:center;background:#fffdf6;color:#16233a}
      @media(max-width:380px){.dx-ic-prices{grid-template-columns:repeat(2,1fr)}}
      .dx-seat{position:absolute;width:22%;aspect-ratio:.72;transform:translate(-50%,-50%);
        border-radius:24% 24% 18% 18%/16% 16% 13% 13%;border:2.5px solid rgba(255,255,255,.95);
        cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;font:inherit;
        box-shadow:inset 0 -14px 20px rgba(0,0,0,.20),inset 0 10px 14px rgba(255,255,255,.35),0 6px 16px rgba(10,25,60,.28);
        transition:transform .15s,background .2s}
      .dx-seat:active{transform:translate(-50%,-50%) scale(.94)}
      .dx-seat-num{display:flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:50%;
        background:rgba(10,25,45,.78);color:#fff;font-weight:800;font-size:11px;line-height:1;
        border:1.5px solid rgba(255,255,255,.9);box-shadow:0 3px 9px rgba(0,0,0,.35)}
      .dx-seat.free{background:linear-gradient(160deg,rgba(47,224,140,.42),rgba(12,154,82,.52))}
      .dx-seat.booked{background:linear-gradient(160deg,rgba(255,106,94,.55),rgba(200,30,30,.62))}
      .dx-seat.by-passenger{cursor:default}
      .dx-seat.driver-seat{background:linear-gradient(160deg,rgba(38,58,92,.20),rgba(16,28,48,.30));
        border-color:rgba(217,164,65,.85);cursor:default}
      .dx-booking{display:flex;align-items:center;gap:11px;background:#fff8ea;border:1.5px solid #f0d9a8;
        border-radius:15px;padding:11px 13px;margin-top:9px}
      .dx-booking-seat{flex:none;width:38px;height:38px;border-radius:12px;background:#e03131;color:#fff;
        display:flex;align-items:center;justify-content:center;font-weight:900;font-size:16px}
      .dx-booking b{font-size:14.5px;color:#16233a}
      .dx-booking .dx-booking-sub{font-size:12.5px;color:#63766e;line-height:1.6}
      .dx-booking-status{margin-inline-start:auto;flex:none;font-size:12px;font-weight:800;padding:4px 10px;
        border-radius:999px;background:#fff6db;color:#6b4e00;border:1px solid #f3d67b}
      /* v101: واجهة سائق المحافظات الأولى نفسها — مبدأ/مقصد وسيارة،
         بلا خريطة ولا إيقاف اتصال ولا بطاقات الواجهة العادية */
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #mapD,
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] .topbar,
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #btnGpsD,
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetDragHandleD,
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetPeekD{display:none!important}
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetD{
        inset:0;width:100%;max-width:680px;margin:0 auto;height:100dvh;max-height:100dvh;
        border-radius:0;padding:0 14px calc(24px + env(safe-area-inset-bottom,0px));
        overflow-y:auto;transform:none!important;background:#eef4f1;box-shadow:none}
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #stageHomeD>*:not(#dxIcPrimary):not(#docsBanner){display:none!important}
      #dxIcPrimary{display:none!important}
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #dxIcPrimary{display:flex!important}
      .dx-ic-primary{padding-top:calc(12px + env(safe-area-inset-top,0px))}
      .dx-ic-primary-bar{display:block;margin-bottom:12px}
      .dx-ic-primary-actions{display:flex;align-items:stretch;gap:8px}
      .dx-ic-primary-title{width:auto;min-width:0;margin-top:12px}
      .dx-ic-primary-title b{display:block;font-size:clamp(19px,5.4vw,22px);font-weight:900;color:#043f34;line-height:1.35;white-space:nowrap;overflow-wrap:normal;word-break:normal}
      .dx-ic-primary-title span{display:block;max-width:34em;margin-top:2px;font-size:12.5px;color:#63766e;line-height:1.6;overflow-wrap:normal;word-break:normal}
      .dx-ic-mini{flex:1 1 0;min-width:0;justify-content:center;white-space:nowrap;min-height:42px;padding:8px 6px;border:1.5px solid #c9dcd2;border-radius:999px;
        background:#fff;color:#043f34;font:inherit;font-size:13px;font-weight:900;cursor:pointer;
        display:inline-flex;align-items:center;gap:6px}
      .dx-ic-mini:active{transform:scale(.97)}
      .dx-booking-card{margin-top:9px}
      .dx-booking-open{width:100%;box-sizing:border-box;text-align:start;font:inherit;cursor:pointer}
      .dx-booking-open:active{transform:scale(.99)}
      .dx-booking-tap{display:block;margin-top:7px;font-size:12.5px;font-weight:900;color:#b97a00}
      .dx-booking-detail{background:#fff;border:1.5px solid #f0d9a8;border-top:none;
        border-radius:0 0 15px 15px;padding:12px 13px;margin-top:-8px}
      .dx-booking-detail .dx-actions{margin-top:10px}
      /* v105: شاشة سائق بين المحافظات نفس نموذج 3 لزبون بين المحافظات
         بالكامل — نفس الألوان الزمردية الفاتحة ونفس التصميم وترتيب
         العناصر والبطاقات: صندوق مبدأ/مقصد، رقائق، بطاقة رئيسية فيها
         المعلومات بجانب السيارة، بلاطات كروة، وزر زمردي عريض */
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetD{
        background:linear-gradient(180deg,#f2fbf6,#fbfefd)}
      .dx-ic-primary-title b{color:#0b2e24}
      .dx-ic-primary-title span{color:#63766e}
      .dx-ic-mini{border:1.5px solid #bfe8d2;background:#e9f9f1;color:#047857;
        box-shadow:0 4px 14px rgba(4,120,87,.12)}
      .dx-ic-mini.dx-ic-logout{border-color:#f3c2c2;background:#fdf0f0;color:#b42318;
        box-shadow:0 4px 14px rgba(180,35,24,.12)}
      .dx-ic-route-box{background:#fff;border:1.5px solid #cdeede;border-radius:22px;
        box-shadow:0 10px 28px rgba(4,120,87,.08)}
      .dx-ic-input{min-height:54px;border:1.5px solid #e3ece6;border-radius:15px;background:#fbfdfc;padding:12px 15px}
      .dx-ic-input:focus{border-color:#0aa87e;background:#fff;box-shadow:0 0 0 4px rgba(0,168,126,.14);outline:none}
      .dx-ic-pin{border-color:#bfe8d2;color:#047857;background:#e9f9f1}
      .dx-ic-results{border:1.5px solid #e3ece6;border-radius:14px}
      .dx-usual{margin:2px 0 10px}
      .dx-usual-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px}
      .dx-usual-head b{font-size:16px;font-weight:900;color:#0b2e24}
      .dx-usual-chips{display:flex;gap:8px;flex-wrap:wrap}
      .dx-usual-chip{min-height:40px;padding:8px 18px;border-radius:999px;border:1.5px solid #cdeede;
        background:#fff;color:#14532d;font:inherit;font-size:14px;font-weight:800;cursor:pointer;
        transition:transform .12s,background .15s}
      .dx-usual-chip:active{transform:scale(.96);background:#079669;border-color:#079669;color:#fff;
        box-shadow:0 8px 20px rgba(7,150,105,.35)}
      .dx-usual-note{margin:7px 0 0;font-size:12.5px;color:#63766e;line-height:1.65}
      #dxIcPrimary .dx-item{background:#fff;border:1.5px solid #d9efe3;border-radius:24px;
        box-shadow:0 12px 32px rgba(4,120,87,.09)}
      .dx-ic-trip-main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr);gap:12px;align-items:center;margin-top:6px}
      .dx-ic-trip-info,.dx-ic-trip-car{min-width:0}
      #dxIcPrimary .dx-item-head b{flex:1;min-width:0;line-height:1.55;overflow-wrap:anywhere}
      #dxIcPrimary .dx-badge{flex:none;white-space:nowrap}
      #dxIcPrimary .dx-kv span{flex:none}
      #dxIcPrimary .dx-kv b{min-width:0;overflow-wrap:anywhere}
      #dxIcPrimary .dx-booking-main{flex:1;min-width:0}
      #dxIcPrimary .dx-booking-status{white-space:nowrap}
      .dx-ic-trip-car .dx-car{width:100%}
      #dxIcPrimary .dx-ic{background:linear-gradient(140deg,#047857,#079669);color:#fff;border-radius:50%}
      #dxIcPrimary .dx-badge{background:#e9f9f1;color:#065f46;border:1.5px solid #bfe8d2}
      #dxIcPrimary .dx-sec-t{color:#0b2e24}
      #dxIcPrimary .dx-kv b{color:#0b2e24}
      .dx-ic-price{background:#e9f9f1;border:1.5px solid #bfe8d2;border-radius:14px;padding:9px 4px;
        align-items:center;color:#065f46;font-size:12.5px}
      .dx-ic-price.booked{background:#fdf0f0;border-color:#f3c2c2;color:#b42318}
      .dx-ic-price input{border:none;background:transparent;padding:2px;font-size:14.5px;font-weight:900;color:inherit}
      @media(max-width:380px){.dx-ic-trip-main{grid-template-columns:1fr 1fr;gap:8px}
        #dxIcPrimary .dx-ic-prices{grid-template-columns:repeat(4,1fr)}
        .dx-ic-price{font-size:11px;padding:8px 2px}}
      [data-dx-ic-create]{background:linear-gradient(135deg,#079669,#047857);color:#fff;border:none;
        width:100%;min-height:52px;font-size:16px;font-weight:900;border-radius:16px}
      #dxIcPrimary .dx-primary{background:linear-gradient(135deg,#079669,#047857);color:#fff;border:none}
      #dxIcPrimary .dx-outline{background:#e9f9f1;border:1.5px solid #bfe8d2;color:#047857}
      #dxIcPrimary .dx-danger{background:#fdf0f0;border:1.5px solid #f3c2c2;color:#b42318}
      #dxIcPrimary .dx-ic-bookings-card{background:#e9f9f1;border:1.5px solid #bfe8d2;border-radius:18px;
        box-shadow:none}
      #dxIcPrimary .dx-ic-bookings-card .dx-sec-t{color:#065f46}
      #dxIcPrimary .dx-ic-bookings-card .dx-empty{color:#3f6b58}
      #dxIcPrimary .dx-booking{background:#e9f9f1;border:1.5px solid #bfe8d2}
      #dxIcPrimary .dx-ic-bookings-card .dx-booking{background:#fff}
      #dxIcPrimary .dx-booking b{color:#0b2e24}
      #dxIcPrimary .dx-booking-status{background:#fff;color:#065f46;border:1.5px solid #bfe8d2}
      #dxIcPrimary .dx-booking-tap{color:#047857}
      #dxIcPrimary .dx-booking-detail{border:1.5px solid #bfe8d2}
      #dxIcPrimary .dx-note{background:#e9f9f1;border:1.5px solid #bfe8d2;color:#065f46}
      #dxIcPrimary .dx-err{background:#fdf0f0;border:1.5px solid #f3c2c2;color:#b42318}
      #dxIcPrimary>[data-dx-ic-refresh]{width:100%;margin-top:12px}
      .dx-ic-card{background:linear-gradient(135deg,#079669,#047857);
        box-shadow:0 14px 32px rgba(4,120,87,.35),inset 0 1px 0 rgba(255,255,255,.35)}
      .dx-ic-card-ic{background:rgba(255,255,255,.18);border:1.5px solid rgba(255,255,255,.5);color:#fff}
      .dx-head-ic{background:linear-gradient(150deg,#047857,#079669)}
      html[data-theme="dark"] body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetD{
        background:linear-gradient(180deg,#0c1f18,#101613)}
      html[data-theme="dark"] #dxIcPrimary .dx-item,
      html[data-theme="dark"] .dx-ic-route-box{background:#16241d;border-color:#1f4d3a}
      html[data-theme="dark"] .dx-ic-primary-title b,
      html[data-theme="dark"] .dx-usual-head b,
      html[data-theme="dark"] #dxIcPrimary .dx-sec-t{color:#d1fae5}
      html[data-theme="dark"] .dx-usual-chip{background:#16241d;border-color:#1f4d3a;color:#a7f3d0}
      html[data-theme="dark"] #dxIcPrimary .dx-ic-bookings-card{background:#12291f;border-color:#1f4d3a}

      /* v106: رأس سليم بلا تكديس + الشاشة كلها بصفحة واحدة بلا تمرير —
         الأزرار بصف، والعنوان والوصف تحته بعرض الشاشة، وكل الأقسام
         مضغوطة داخل ارتفاع الهاتف: مبدأ/مقصد، خطوطي المعتادة، نوع
         السيارة، السيارة وكراسيها، الكروة، الإعلان/الإغلاق، الحجوزات */
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetD{
        overflow:hidden;padding:0 12px calc(8px + env(safe-area-inset-bottom,0px))}
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #stageHomeD{height:100%}
      body.driver-intercity-primary[data-driver-stage="stageHomeD"] #docsBanner{
        position:fixed;top:calc(8px + env(safe-area-inset-top,0px));inset-inline:12px;z-index:60}
      #dxIcPrimary{display:flex;flex-direction:column;height:100%;min-height:0;
        padding-top:calc(8px + env(safe-area-inset-top,0px));box-sizing:border-box}
      #dxIcPrimary .dx-ic-primary-bar{flex:none;margin-bottom:7px}
      #dxIcPrimary .dx-ic-mini{min-height:38px;font-size:12.5px}
      #dxIcPrimary .dx-ic-primary-title{margin-top:7px}
      #dxIcPrimary .dx-ic-primary-title b{font-size:20px;line-height:1.25}
      #dxIcPrimary .dx-ic-primary-title span{font-size:11.5px;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #dxIcPrimary [data-dx-ic-primary-body]{flex:1;min-height:0;display:flex;flex-direction:column;gap:6px;position:relative}
      #dxIcPrimary [data-dx-ic-primary-body]>.dx-sec-t{display:none}
      #dxIcPrimary [data-dx-ic-primary-body]>.dx-note,
      #dxIcPrimary [data-dx-ic-primary-body]>.dx-err{
        position:absolute;top:0;inset-inline:0;z-index:50;margin:0;padding:8px 11px;font-size:12.5px;line-height:1.5;
        box-shadow:0 12px 30px rgba(4,63,52,.22)}
      #dxIcPrimary .dx-ic-route-box{flex:none;padding:9px 11px;margin:0;border-radius:18px;position:relative}
      #dxIcPrimary .dx-ic-field{margin-bottom:6px;min-height:24px}
      #dxIcPrimary .dx-ic-field>b{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-size:14px}
      #dxIcPrimary .dx-ic-input{min-height:42px;padding:8px 12px;font-size:13.5px}
      #dxIcPrimary .dx-ic-pin{width:42px;height:42px;border-radius:13px}
      #dxIcPrimary .dx-ic-legend{font-size:11.5px;line-height:1.35;margin:0}
      #dxIcPrimary .dx-ic-results{position:absolute;inset-inline:10px;z-index:40;margin:2px 0 0;
        max-height:38dvh;overflow-y:auto;box-shadow:0 16px 36px rgba(4,63,52,.24)}
      #dxIcPrimary .dx-usual{flex:none;margin:0}
      #dxIcPrimary .dx-usual-head{margin-bottom:4px}
      #dxIcPrimary .dx-usual-head b{font-size:14.5px;line-height:1.3}
      #dxIcPrimary .dx-usual-chips{display:grid;grid-template-columns:1fr 1fr;gap:6px}
      #dxIcPrimary .dx-usual-suggested .dx-usual-chips{grid-template-columns:repeat(3,1fr)}
      #dxIcPrimary .dx-usual-chip{min-height:36px;padding:5px 8px;font-size:11.5px;line-height:1.35;overflow-wrap:anywhere}
      #dxIcPrimary .dx-usual-note{display:none}
      #dxIcPrimary .dx-item{margin:0;padding:10px 12px;border-radius:20px}
      #dxIcPrimary .dx-ic-trip{flex:1;min-height:0;display:flex;flex-direction:column}
      #dxIcPrimary .dx-ic-trip-main{flex:1;min-height:112px;grid-template-columns:minmax(0,1.35fr) minmax(0,.65fr);gap:8px;margin:0}
      #dxIcPrimary .dx-ic-trip-car{display:flex;align-items:center;justify-content:center;min-height:0}
      #dxIcPrimary .dx-ic-trip-car .dx-car{width:clamp(68px,15dvh,94px)}
      #dxIcPrimary .dx-seat-num{width:18px;height:18px;font-size:10px}
      #dxIcPrimary .dx-ic-trip-info .dx-ic-legend{display:none}
      #dxIcPrimary .dx-ic-trip-info .field{margin:0!important}
      #dxIcPrimary .dx-ic-trip-info .field label{font-size:12.5px;margin-bottom:4px}
      #dxIcPrimary .dx-item-head{margin-bottom:5px;gap:7px}
      #dxIcPrimary .dx-item-head .dx-ic{width:34px;height:34px;border-radius:11px}
      #dxIcPrimary .dx-badge{font-size:11px;padding:3px 9px}
      #dxIcPrimary .dx-kv{font-size:12.5px;padding:2px 0;line-height:1.45}
      #dxIcPrimary .dx-ic-prices{flex:none;grid-template-columns:repeat(4,1fr);gap:5px;margin:6px 0 0}
      #dxIcPrimary .dx-ic-price{font-size:10.5px;gap:2px;padding:5px 2px;border-radius:11px}
      #dxIcPrimary .dx-ic-price input{height:28px;padding:1px;font-size:13.5px}
      #dxIcPrimary .dx-actions{flex:none;gap:7px;margin-top:7px}
      #dxIcPrimary .dx-btn{min-width:0;min-height:42px;padding:7px 10px;font-size:14px;border-radius:14px}
      #dxIcPrimary [data-dx-ic-create]{min-height:44px;font-size:15px}
      #dxIcPrimary [data-dx-ic-msg]:not(:empty){position:absolute;inset-inline:12px;bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:55}
      #dxIcPrimary [data-dx-ic-msg] .dx-err{margin:0;box-shadow:0 14px 34px rgba(140,29,21,.28)}
      #dxIcPrimary .dx-ic-bookings-card{flex:none;padding:8px 12px}
      #dxIcPrimary .dx-ic-bookings-head{display:flex;align-items:center;justify-content:space-between;gap:8px}
      #dxIcPrimary .dx-ic-bookings-head .dx-sec-t{margin:0;font-size:14.5px;line-height:1.3}
      .dx-ic-refresh-mini{display:none}
      #dxIcPrimary .dx-ic-refresh-mini{display:inline-flex;align-items:center;min-height:30px;padding:4px 12px;
        border:1.5px solid #bfe8d2;border-radius:999px;background:#fff;color:#047857;
        font:inherit;font-size:12px;font-weight:900;cursor:pointer}
      #dxIcPrimary .dx-ic-bookings-card .dx-empty{padding:3px 0 1px!important;font-size:12px;line-height:1.45;text-align:start}
      #dxIcPrimary .dx-ic-bookings-list{display:grid;gap:6px;margin-top:6px}
      #dxIcPrimary .dx-ic-bookings-list:has(>.dx-booking-card:nth-child(2)){grid-template-columns:1fr 1fr}
      #dxIcPrimary .dx-booking-card{margin:0;min-width:0}
      #dxIcPrimary .dx-booking{gap:8px;padding:7px 9px;margin:0;border-radius:13px}
      #dxIcPrimary .dx-booking-seat{width:32px;height:32px;border-radius:10px;font-size:14px}
      #dxIcPrimary .dx-booking b{font-size:13.5px;line-height:1.35}
      #dxIcPrimary .dx-booking .dx-booking-sub{font-size:11.5px;line-height:1.4;overflow-wrap:anywhere}
      #dxIcPrimary .dx-booking-tap{margin-top:2px;font-size:11px;line-height:1.35}
      #dxIcPrimary .dx-booking-status{font-size:11px;padding:3px 8px}
      #dxIcPrimary .dx-booking-detail{position:fixed;inset-inline:12px;z-index:70;
        bottom:calc(10px + env(safe-area-inset-bottom,0px));margin:0;padding:11px 13px;
        border-radius:18px;box-shadow:0 22px 54px rgba(4,63,52,.34)}
      @media(max-height:650px){
        #dxIcPrimary .dx-ic-mini{min-height:34px}
        #dxIcPrimary .dx-ic-primary-title{margin-top:5px}
        #dxIcPrimary .dx-ic-primary-title b{font-size:18px}
        #dxIcPrimary .dx-ic-primary-title span{font-size:11px}
        #dxIcPrimary .dx-ic-input{min-height:38px}
        #dxIcPrimary .dx-ic-pin{width:38px;height:38px}
        #dxIcPrimary .dx-usual-chip{min-height:32px}
        #dxIcPrimary .dx-ic-trip-main{min-height:96px}
        #dxIcPrimary .dx-ic-trip-car .dx-car{width:clamp(62px,14dvh,82px)}
        #dxIcPrimary .dx-btn{min-height:38px}
        #dxIcPrimary [data-dx-ic-create]{min-height:40px}
      }
      `;
    document.head.appendChild(style);

    let overlay = null; let fab = null;
    let icPrimary = null; let icPrimaryBody = null; let icPrimaryKey = '';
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
    function openPanel(bodyHtml, opts) {
      const o = opts || {};
      const ov = ensureOverlay();
      const sheet = ov.querySelector('.dx-sheet');
      sheet.innerHTML = `<div class="dx-head ${o.headClass || ''}"><span class="dx-ic" style="background:rgba(255,217,77,.16);color:#ffd94d;border:1.5px solid rgba(255,217,77,.6)">${icon(o.icon || 'box')}</span>
        <div><h2>${esc(o.title || 'خدماتي الإضافية')}</h2><p>${esc(o.sub || 'بين المحافظات · طرود · تك تك')}</p></div>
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
    const icState = { from: null, to: null, booked: new Set(), timers: {}, prices: {}, usualLines: [] };
    const myVehicleType = () => { const s = session.get('driver'); return (s && s.driver && s.driver.vehicleType) || 'car'; };
    const isSaloon = () => { const s = session.get('driver'); const d = s && s.driver; return Boolean(d && d.driverClass === 'intercity' && myVehicleType() === 'car'); }; // v98 صنف محافظات فقط
    /* v97: مجسم السيارة الكحلية مكشوفة السقف بكراسيها البيضاء — نفس صورة
       الزبون (ic-car-art.js) وبنفس مواضع الكراسي، أرقام صغيرة منطقية */
    const IC_SEAT_POS = { 1: [66.4, 50.7], 2: [33.7, 70.7], 3: [50, 70.9], 4: [65.9, 70.7] };
    function icCarHtml(seats, tripId) {
      const seatBtn = (n) => {
        const st = seats.find((x) => x.seat === n) || { state: 'free' };
        const byPassenger = st.by === 'passenger';
        const [x, y] = IC_SEAT_POS[n];
        return `<button type="button" class="dx-seat ${st.state === 'booked' ? 'booked' : 'free'}${byPassenger ? ' by-passenger' : ''}"
          style="left:${x}%;top:${y}%" data-dx-ic-seat="${n}" ${tripId ? `data-dx-ic-trip="${esc(tripId)}"` : ''}
          aria-label="كرسي ${n} ${st.state === 'booked' ? (byPassenger ? 'محجوز من زبون' : 'محجوز أحمر') : 'فارغ أخضر'}"><span class="dx-seat-num">${n}</span></button>`;
      };
      return `<div class="dx-car" aria-label="سيارتك الصالون مكشوفة السقف بكراسي بيضاء">
        <div class="dx-car-inner">
          <img class="dx-car-img" src="${window.WASSALNI_IC_CAR || ''}" alt="" draggable="false">
          <span class="dx-seat driver-seat" style="left:33.5%;top:50.7%" title="كرسي السائق" aria-label="كرسي السائق"></span>
          ${seatBtn(1)}${seatBtn(2)}${seatBtn(3)}${seatBtn(4)}
        </div>
      </div>`;
    }
    const bookingStatusText = (b) => {
      const s = b.rideStatus || b.status;
      if (['searching', 'pending'].includes(s)) return 'بانتظار قبولك';
      if (['accepted', 'arriving', 'arrived', 'in_progress', 'scheduled'].includes(s)) return 'حجز مؤكد';
      if (s === 'completed') return 'اكتمل';
      return 'محجوز';
    };
    /* v102: الدالتان التاليتان كانتا مستدعاتين وغير معرّفتين، فكان رسم
       الشاشة ينهار بعد نجاح الجلب وتبقى عالقة على «جارٍ التحميل…» */
    const money = (n) => Math.round(Number(n) || 0).toLocaleString('en');
    function icPriceInputsHtml(prices, tripId, seats) {
      return `<div class="dx-ic-prices" aria-label="كروة كل كرسي">${[1, 2, 3, 4].map((n) => {
        const v = prices ? (prices[n] ?? prices[String(n)]) : '';
        const st = (seats || []).find((x) => x.seat === n);
        return `<label class="dx-ic-price${st && st.state === 'booked' ? ' booked' : ''}">كروة كرسي ${n}<input type="number" inputmode="numeric"
          min="250" step="250" placeholder="تلقائي" data-dx-ic-price="${n}"${tripId ? ` data-dx-ic-price-trip="${esc(tripId)}"` : ''}
          value="${v ? esc(v) : ''}" aria-label="كروة كرسي ${n} بالدينار"></label>`;
      }).join('')}</div>`;
    }
    function icBookingsHtml(trip) {
      const rows = (trip && trip.bookings) || [];
      if (!rows.length) return '<div class="dx-empty">لا حجوزات على رحلتك بعد. أعلن الخط من كراج إلى كراج وستصلك حجوزات الكراسي هنا.</div>';
      const groups = new Map();
      for (const b of rows) {
        const key = b.rideId || ('seat-' + b.seat + '-' + b.at);
        if (!groups.has(key)) groups.set(key, { ...b, seats: [] });
        const g = groups.get(key);
        if (!g.seats.includes(b.seat)) g.seats.push(b.seat);
      }
      return [...groups.values()].map((b) => {
        const seats = (Array.isArray(b.seats) && b.seats.length ? b.seats : [b.seat]).slice().sort((a, c) => a - c);
        const pending = b.rideStatus === 'searching' || b.status === 'pending';
        const status = pending ? 'بانتظار قبولك'
          : b.rideStatus === 'accepted' ? 'مؤكد — قبلته'
          : b.rideStatus === 'cancelled' ? 'ملغي' : 'محجوز';
        const phone = b.phone ? `<a href="tel:${esc(b.phone)}" dir="ltr">${esc(b.phone)}</a>` : '—';
        const amount = b.total != null ? money(b.total) + ' د.ع' : 'حسب كروة الكرسي';
        const inner = `<span class="dx-booking-seat">${esc(seats.join('،'))}</span>
            <span class="dx-booking-main"><b>${esc(b.name || 'زبون')}</b>
              <span class="dx-booking-sub" style="display:block">كرسي ${esc(seats.join(' و'))} · ${esc(amount)} · ${esc(b.phone || '—')}</span>
              ${pending ? '<span class="dx-booking-tap">اضغط الحجز لقبوله أو رفضه</span>' : ''}</span>
            <span class="dx-booking-status">${esc(status)}</span>`;
        if (!pending || !b.rideId) return `<div class="dx-booking-card"><div class="dx-booking">${inner}</div></div>`;
        return `<div class="dx-booking-card">
          <button type="button" class="dx-booking dx-booking-open" data-dx-ic-booking-open="${esc(b.rideId)}"
            aria-expanded="false" aria-label="فتح طلب حجز ${esc(b.name || 'الزبون')} للقبول أو الرفض">${inner}</button>
          <div class="dx-booking-detail hidden" data-dx-ic-booking-detail="${esc(b.rideId)}">
            <div class="dx-kv"><span>الزبون</span><b>${esc(b.name || 'زبون')}</b></div>
            <div class="dx-kv"><span>رقم الزبون</span><b>${phone}</b></div>
            <div class="dx-kv"><span>الكرسي</span><b>${esc(seats.join(' و'))}</b></div>
            <div class="dx-kv"><span>المبلغ</span><b>${esc(amount)}</b></div>
            <div class="dx-kv"><span>الخط</span><b>${esc(trip.fromName)} ← ${esc(trip.toName)}</b></div>
            <div class="dx-actions">
              <button type="button" class="dx-btn dx-primary" data-dx-ic-booking-accept="${esc(b.rideId)}">${icon('check')} اقبل الرحلة</button>
              <button type="button" class="dx-btn dx-danger" data-dx-ic-booking-reject="${esc(b.rideId)}">${icon('x')} رفض</button>
            </div>
          </div>
        </div>`;
      }).join('');
    }
    function icCarTypeFieldHtml() {
      const sess = session.get('driver'); const d = (sess && sess.driver) || {};
      const current = icState.carType || d.carType || d.car || '';
      const types = T.SALOON_CAR_TYPES || ['أخرى'];
      const known = types.includes(current);
      return `<div class="field" style="margin:10px 0">
        <label for="dxIcCarType">نوع السيارة</label>
        <select id="dxIcCarType" class="dx-ic-input" data-dx-ic-car-type>
          ${types.map((x) => `<option value="${esc(x)}"${(known ? current : 'أخرى') === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}
        </select>
        <input class="dx-ic-input${known ? ' hidden' : ''}" data-dx-ic-car-type-other type="text"
          placeholder="اكتب نوع سيارتك" value="${known ? '' : esc(current)}">
      </div>`;
    }
    /* v104: «خطوطي المعتادة» من خطوطه الحقيقية السابقة بضغطة تعبّي
       المبدأ والمقصد؛ بلا سابق اقتراحات مدن حقيقية للمقصد فقط */
    const IC_SUGGESTED = [
      { name: 'كراج كربلاء', lat: 32.616, lng: 44.024 },
      { name: 'كراج النجف', lat: 32.0, lng: 44.333 },
      { name: 'كراج بغداد', lat: 33.315, lng: 44.366 },
    ];
    function icUsualHtml() {
      const lines = (icState.usualLines || []).slice(0, 2);
      if (lines.length) {
        return `<div class="dx-usual"><div class="dx-usual-head"><b>خطوطي المعتادة</b></div>
          <div class="dx-usual-chips">${lines.map((l, i) =>
            `<button type="button" class="dx-usual-chip" data-dx-ic-usual="${i}">${esc(l.from.name)} ← ${esc(l.to.name)}</button>`).join('')}</div>
          <p class="dx-usual-note">اضغط خطاً فيتعبّى المبدأ والمقصد مباشرة.</p></div>`;
      }
      return `<div class="dx-usual dx-usual-suggested"><div class="dx-usual-head"><b>خطوط مقترحة</b></div>
        <div class="dx-usual-chips">${IC_SUGGESTED.map((c, i) =>
          `<button type="button" class="dx-usual-chip" data-dx-ic-suggest="${i}">إلى ${esc(c.name.replace(/^كراج\s*/, ''))}</button>`).join('')}</div>
        <p class="dx-usual-note">ما عندك خطوط سابقة بعد — اختر مقصداً مقترحاً أو ابحث بنفسك، وخطوطك الجاية تصير «خطوطي المعتادة».</p></div>`;
    }
    function icSectionHtml(myTrips) {
      const current = (myTrips || [])[0];
      /* v103: رحلة جارية واحدة فقط — الشاشة تبقى فيها رحلته الجارية
         وحدها، ولا نموذج إعلان رحلة ثانية حتى يغلقها/يلغيها */
      if (current) {
        const t = current;
        return `<h3 class="dx-sec-t">رحلتي الجارية</h3>
        <div class="dx-ic-route-box">
          <div class="dx-ic-field"><span class="dx-ic-dot dx-ic-dot-from"></span><b>${esc(t.from.name)}</b></div>
          <div class="dx-ic-field"><span class="dx-ic-dot dx-ic-dot-to"></span><b>${esc(t.to.name)}</b></div>
          <p class="dx-ic-legend"><span class="dx-ic-key dx-ic-key-free"></span>كرسي فارغ
            <span class="dx-ic-key dx-ic-key-booked"></span>كرسي محجوز</p>
        </div>
        <div class="dx-item dx-ic-trip">
          <div class="dx-ic-trip-main">
            <div class="dx-ic-trip-info">
              <div class="dx-item-head"><span class="dx-ic">${icon('road')}</span>
                <b>${esc(t.from.name)} ← ${esc(t.to.name)}</b></div>
              <span class="dx-badge">${t.freeSeats ? 'باقي ' + esc(t.freeSeats) + ' كرسي فارغ' : 'اكتملت الكراسي'}</span>
              <div class="dx-kv" style="margin-top:10px"><span>نوع السيارة</span><b>${esc(t.carType || (t.driver && t.driver.carType) || (t.driver && t.driver.car) || '—')}</b></div>
              <p class="dx-ic-legend"><span class="dx-ic-key dx-ic-key-free"></span>كرسي فارغ
                <span class="dx-ic-key dx-ic-key-booked"></span>كرسي محجوز</p>
            </div>
            <div class="dx-ic-trip-car">${icCarHtml(t.seats, t.id)}</div>
          </div>
          ${icPriceInputsHtml(t.seatPrices, t.id, t.seats)}
          <div class="dx-actions"><button type="button" class="dx-btn dx-outline" data-dx-ic-save-prices="${esc(t.id)}">حفظ كروة الكراسي</button></div>
          <div class="dx-ic-bookings-head"><h3 class="dx-sec-t">حجوزات الزبائن على هذه الرحلة</h3><button type="button" class="dx-ic-refresh-mini" data-dx-ic-refresh aria-label="تحديث الرحلات والحجوزات">تحديث</button></div>
          <div class="dx-ic-bookings-list">${icBookingsHtml(t)}</div>
          <div class="dx-actions"><button type="button" class="dx-btn dx-danger" data-dx-ic-cancel="${esc(t.id)}">إغلاق / إلغاء الرحلة الجارية</button></div>
        </div>`;
      }
      const draftSeats = [1, 2, 3, 4].map((n) => ({ seat: n, state: icState.booked.has(n) ? 'booked' : 'free' }));
      /* v105: نفس ترتيب نموذج الزبون — صندوق المبدأ/المقصد أولاً،
         ثم رقائق «خطوطي المعتادة»، ثم البطاقة الرئيسية */
      return `<div class="dx-ic-route-box">
        <div class="dx-ic-field">
          <span class="dx-ic-dot dx-ic-dot-from"></span>
          <input class="dx-ic-input" data-dx-ic-from type="search" placeholder="المبدأ — كراج الانطلاق، مثلاً: كراج الرفاعي" autocomplete="off" value="${esc(icState.from ? icState.from.name : '')}">
          <button class="dx-ic-pin" type="button" data-dx-ic-gps aria-label="تحديد موقعي الحالي" title="موقعي الحالي">${icon('pin')}</button>
        </div>
        <div class="dx-ic-results" data-dx-ic-from-results style="display:none"></div>
        <div class="dx-ic-field">
          <span class="dx-ic-dot dx-ic-dot-to"></span>
          <input class="dx-ic-input" data-dx-ic-to type="search" placeholder="المقصد — كراج الوصول، مثلاً: كراج كربلاء" autocomplete="off" value="${esc(icState.to ? icState.to.name : '')}">
        </div>
        <div class="dx-ic-results" data-dx-ic-to-results style="display:none"></div>
        <p class="dx-ic-legend"><span class="dx-ic-key dx-ic-key-free"></span>كرسي فارغ
          <span class="dx-ic-key dx-ic-key-booked"></span>كرسي محجوز</p>
      </div>
      ${icUsualHtml()}
      <div class="dx-item dx-ic-trip">
        <div class="dx-ic-trip-main">
          <div class="dx-ic-trip-info">
            ${icCarTypeFieldHtml()}
            <p class="dx-ic-legend"><span class="dx-ic-key dx-ic-key-free"></span>كرسي فارغ
              <span class="dx-ic-key dx-ic-key-booked"></span>كرسي محجوز</p>
          </div>
          <div class="dx-ic-trip-car" data-dx-ic-draft>${icCarHtml(draftSeats, null)}</div>
        </div>
        ${icPriceInputsHtml(icState.prices, null, draftSeats)}
        <div class="dx-actions"><button type="button" class="dx-btn dx-primary" data-dx-ic-create>إعلان الرحلة — جاهز للانطلاق</button></div>
        <div data-dx-ic-msg></div>
      </div>
      <div class="dx-item dx-ic-bookings-card"><div class="dx-ic-bookings-head"><h3 class="dx-sec-t" style="margin-top:0">حجوزات الزبائن</h3><button type="button" class="dx-ic-refresh-mini" data-dx-ic-refresh aria-label="تحديث الرحلات والحجوزات">تحديث</button></div>
        <div class="dx-empty" style="padding:10px 6px">لا حجوزات بعد — تظهر هنا بالاسم والرقم والكرسي بعد إعلان رحلتك.</div></div>`;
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
      body.querySelectorAll('[data-dx-ic-booking-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const detail = body.querySelector(`[data-dx-ic-booking-detail="${btn.dataset.dxIcBookingOpen}"]`);
          if (!detail) return;
          const open = detail.classList.toggle('hidden') === false;
          btn.setAttribute('aria-expanded', open ? 'true' : 'false');
          if (open) detail.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      });
      const decideBooking = async (btn, rideId, decision) => {
        btn.disabled = true;
        try {
          await api('/api/intercity/bookings/' + encodeURIComponent(rideId) + '/' + decision,
            { method: 'POST', token: token(), body: {} });
          toast(decision === 'accept'
            ? 'تم قبول الحجز — الكرسي مؤكد وأحمر عند الزبون'
            : 'تم رفض الحجز — رجع الكرسي أخضر');
          reload();
        } catch (e) {
          btn.disabled = false;
          toast(e.message || 'تعذّر تنفيذ القرار، حاول مرة أخرى');
        }
      };
      body.querySelectorAll('[data-dx-ic-booking-accept]').forEach((btn) => {
        btn.addEventListener('click', () => decideBooking(btn, btn.dataset.dxIcBookingAccept, 'accept'));
      });
      body.querySelectorAll('[data-dx-ic-booking-reject]').forEach((btn) => {
        btn.addEventListener('click', () => decideBooking(btn, btn.dataset.dxIcBookingReject, 'reject'));
      });
      body.querySelectorAll('[data-dx-ic-usual]').forEach((btn) => btn.addEventListener('click', () => {
        const line = (icState.usualLines || [])[Number(btn.dataset.dxIcUsual)];
        if (!line) return;
        icState.from = { ...line.from }; icState.to = { ...line.to };
        const fi = body.querySelector('[data-dx-ic-from]'); if (fi) fi.value = line.from.name;
        const ti = body.querySelector('[data-dx-ic-to]'); if (ti) ti.value = line.to.name;
        toast('تعبّى خطك المعتاد: ' + line.from.name + ' ← ' + line.to.name);
      }));
      body.querySelectorAll('[data-dx-ic-suggest]').forEach((btn) => btn.addEventListener('click', () => {
        const city = IC_SUGGESTED[Number(btn.dataset.dxIcSuggest)];
        if (!city) return;
        icState.to = { ...city };
        const ti = body.querySelector('[data-dx-ic-to]'); if (ti) ti.value = city.name;
        toast('اختير المقصد ' + city.name + ' — حدّد المبدأ ثم أعلن رحلتك');
      }));
      icBindPlace(body, '[data-dx-ic-from]', '[data-dx-ic-from-results]', 'from');
      /* v99: دبوس صغير بجانب المبدأ يحدّد موقع السائق الحالي مثل الزبون */
      const gpsBtn = body.querySelector('[data-dx-ic-gps]');
      if (gpsBtn) gpsBtn.addEventListener('click', async () => {
        gpsBtn.disabled = true;
        try {
          const loc = await T.geolocate();
          const name = await T.reverseName(loc.lat, loc.lng);
          icState.from = { name, lat: loc.lat, lng: loc.lng };
          const fromInput = body.querySelector('[data-dx-ic-from]');
          if (fromInput) fromInput.value = name;
          toast('حُدّد موقعك الحالي مبدأً لخطّك');
        } catch { toast('تعذّر تحديد موقعك — فعّل إذن الموقع أو اكتب كراج الانطلاق'); }
        gpsBtn.disabled = false;
      });
      icBindPlace(body, '[data-dx-ic-to]', '[data-dx-ic-to-results]', 'to');
      const draft = body.querySelector('[data-dx-ic-draft]');
      if (draft) draft.querySelectorAll('[data-dx-ic-seat]').forEach((btn) => btn.addEventListener('click', () => {
        const n = Number(btn.dataset.dxIcSeat);
        if (icState.booked.has(n)) icState.booked.delete(n); else icState.booked.add(n);
        btn.classList.toggle('booked', icState.booked.has(n));
        btn.classList.toggle('free', !icState.booked.has(n));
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
          toast('أُغلقت الرحلة — تكدر تعلن رحلة جديدة الآن'); reload();
        } catch (e) { toast(e.message || 'تعذّر الإلغاء'); btn.disabled = false; }
      }));
      body.querySelectorAll('[data-dx-ic-price]:not([data-dx-ic-price-trip])').forEach((input) => {
        input.addEventListener('input', () => { icState.prices[input.dataset.dxIcPrice] = input.value; });
      });
      body.querySelectorAll('[data-dx-ic-save-prices]').forEach((btn) => btn.addEventListener('click', async () => {
        const seatPrices = {};
        body.querySelectorAll(`[data-dx-ic-price-trip="${btn.dataset.dxIcSavePrices}"]`).forEach((input) => {
          if (input.value) seatPrices[input.dataset.dxIcPrice] = Number(input.value);
        });
        btn.disabled = true;
        try {
          await api('/api/intercity/trips/' + encodeURIComponent(btn.dataset.dxIcSavePrices) + '/prices',
            { method: 'POST', token: token(), body: { seatPrices } });
          toast('حُفظت كروة الكراسي — تظهر للزبون الآن');
          reload();
        } catch (e) { toast(e.message || 'تعذّر حفظ الأسعار'); btn.disabled = false; }
      }));
      const carTypeSel = body.querySelector('[data-dx-ic-car-type]');
      if (carTypeSel) {
        const other = body.querySelector('[data-dx-ic-car-type-other]');
        const syncCarType = () => {
          if (other) other.classList.toggle('hidden', carTypeSel.value !== 'أخرى');
          icState.carType = carTypeSel.value === 'أخرى' ? (other ? other.value.trim() : '') : carTypeSel.value;
        };
        carTypeSel.addEventListener('change', syncCarType);
        if (other) other.addEventListener('input', syncCarType);
        syncCarType();
      }
      const create = body.querySelector('[data-dx-ic-create]');
      if (create) create.addEventListener('click', async () => {
        const msg = body.querySelector('[data-dx-ic-msg]');
        if (!icState.from || !icState.to) {
          if (msg) msg.innerHTML = '<div class="dx-err">اختر المبدأ والمقصد من نتائج البحث أولاً</div>';
          return;
        }
        const seatPrices = {};
        body.querySelectorAll('[data-dx-ic-price]:not([data-dx-ic-price-trip])').forEach((input) => {
          if (input.value) seatPrices[input.dataset.dxIcPrice] = Number(input.value);
        });
        create.disabled = true;
        try {
          await api('/api/intercity/trips', { method: 'POST', token: token(), body: {
            from: icState.from, to: icState.to, carType: icState.carType || '',
            seatPrices,
            bookedSeats: [...icState.booked],
          } });
          icState.booked = new Set();
          toast('أُعلن خطّك — الزبائن الباحثون عنه يرون سيارتك وكراسيك الآن');
          reload();
        } catch (e) {
          if (msg) msg.innerHTML = `<div class="dx-err">${esc(e.message || 'تعذّر إعلان الرحلة')}</div>`;
          create.disabled = false;
        }
      });
    }

    /* v97: قسم بين المحافظات المستقل في تطبيق السائق.
       v102: المبدأ والمقصد ومجسم السيارة وكروة الكراسي تُرسم فوراً قبل
       أي طلب شبكة — لا تعلق الشاشة على «جارٍ التحميل…» أبداً، حتى لو
       تأخرت الشبكة أو انقطعت أو غاب GPS. رحلاته تُجلب خلفياً بمهلة،
       وعند الفشل تبقى الشاشة عاملة مع تنبيه صادق وزر إعادة محاولة. */
    let icLastTrips = [];
    let icLoadSeq = 0;
    function icRender(body, trips, noticeHtml) {
      /* حفظ ما كتبه السائق قبل إعادة الرسم حتى لا يضيع أثناء التحديث */
      const typed = {};
      body.querySelectorAll('[data-dx-ic-from], [data-dx-ic-to]').forEach((el) => {
        typed[el.hasAttribute('data-dx-ic-from') ? 'from' : 'to'] = el.value;
      });
      const typedPrices = {};
      body.querySelectorAll('[data-dx-ic-price]').forEach((el) => {
        typedPrices[(el.dataset.dxIcPriceTrip || 'draft') + ':' + el.dataset.dxIcPrice] = el.value;
      });
      const primaryScreen = Boolean(body.closest && body.closest('#dxIcPrimary'));
      body.innerHTML = (noticeHtml || '') + icSectionHtml(trips)
        + (primaryScreen || trips.length ? '' : '<div class="dx-empty">لا رحلات معلنة الآن</div>')
        + (primaryScreen ? '' : `<button type="button" class="dx-btn dx-outline" data-dx-ic-refresh>${icon('refresh')}تحديث الرحلات والحجوزات</button>`);
      if (!icState.from && typed.from) {
        const el = body.querySelector('[data-dx-ic-from]'); if (el) el.value = typed.from;
      }
      if (!icState.to && typed.to) {
        const el = body.querySelector('[data-dx-ic-to]'); if (el) el.value = typed.to;
      }
      body.querySelectorAll('[data-dx-ic-price]').forEach((el) => {
        const k = (el.dataset.dxIcPriceTrip || 'draft') + ':' + el.dataset.dxIcPrice;
        if (typedPrices[k] !== undefined && typedPrices[k] !== '') el.value = typedPrices[k];
      });
      body.querySelectorAll('[data-dx-ic-refresh]').forEach((b) => b.addEventListener('click', () => loadIntercity(body)));
      const retry = body.querySelector('[data-dx-ic-retry]');
      if (retry) retry.addEventListener('click', () => loadIntercity(body));
      icWire(body, () => loadIntercity(body));
    }
    function icRenderFallback(body, message) {
      body.innerHTML = `<div class="dx-err">${esc(message || 'تعذّر عرض الشاشة الآن')}</div>
        <button type="button" class="dx-btn dx-outline" data-dx-ic-retry>حاول مجدداً</button>`;
      const retry = body.querySelector('[data-dx-ic-retry]');
      if (retry) retry.addEventListener('click', () => loadIntercity(body));
    }
    async function loadIntercity(body) {
      const seq = ++icLoadSeq;
      try {
        icRender(body, icLastTrips,
          '<div class="dx-note" data-dx-ic-loading>جارٍ تحديث رحلاتك وحجوزاتك…</div>');
      } catch (e) {
        icRenderFallback(body, e && e.message);
        return;
      }
      let timer = null;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => {
          const e = new Error('تأخر رد الخادم — تحقق من الإنترنت وحاول مجدداً');
          e.transient = true;
          reject(e);
        }, 15000);
      });
      try {
        const ic = await Promise.race([api('/api/intercity/my-trips', { token: token() }), timeout]);
        if (seq !== icLoadSeq) return;
        icLastTrips = (ic && ic.trips) || [];
        icState.usualLines = (ic && ic.usualLines) || [];
        updateIcCard(icLastTrips);
        icRender(body, icLastTrips, '');
      } catch (e) {
        if (seq !== icLoadSeq) return;
        try {
          icRender(body, icLastTrips,
            `<div class="dx-err">${esc((e && e.message) || 'تعذّر تحديث رحلاتك الآن')} — تكدر تحدد المبدأ والمقصد والكروة، ثم أعد المحاولة.
              <button type="button" class="dx-btn dx-outline" data-dx-ic-retry style="margin-top:10px">حاول مجدداً</button></div>`);
        } catch (e2) {
          icRenderFallback(body, e2 && e2.message);
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    function openIntercity() {
      const home = document.getElementById('stageHomeD');
      if (isSaloon() && home && home.classList.contains('on')) {
        syncIntercityPrimary(true);
        const sheet = document.getElementById('sheetD');
        if (sheet) sheet.scrollTop = 0;
        return;
      }
      const body = openPanel('', { title: 'بين المحافظات', sub: '', icon: 'road', headClass: 'dx-head-ic' });
      loadIntercity(body);
    }
    /* v101: شاشة المبدأ/المقصد هي الواجهة الأساسية نفسها لسائق
       المحافظات عند الفتح، لا طبقة فوق الخريطة تُغلق فتظهر الخريطة */
    function ensureIntercityPrimary() {
      const home = document.getElementById('stageHomeD');
      if (!home) return null;
      if (icPrimary && document.body.contains(icPrimary)) return icPrimary;
      icPrimary = document.createElement('section');
      icPrimary.id = 'dxIcPrimary';
      icPrimary.className = 'dx-ic-primary';
      icPrimary.innerHTML = `<div class="dx-ic-primary-bar">
          <div class="dx-ic-primary-actions">
            <button type="button" class="dx-ic-mini" data-dx-ic-menu>${icon('menu')} القائمة</button>
            <button type="button" class="dx-ic-mini" data-dx-ic-bell>${icon('bell')} إشعارات</button>
            <button type="button" class="dx-ic-mini dx-ic-logout" data-dx-ic-logout aria-label="تسجيل الخروج">${icon('logout')} خروج</button>
          </div>
          <div class="dx-ic-primary-title"><b>بين المحافظات — رحلتي</b>
            <span>المبدأ والمقصد وكروة كل كرسي — أحمر محجوز، أخضر غير محجوز</span></div>
        </div><div data-dx-ic-primary-body></div>`;
      home.prepend(icPrimary);
      icPrimaryBody = icPrimary.querySelector('[data-dx-ic-primary-body]');
      icPrimary.querySelector('[data-dx-ic-menu]').addEventListener('click', () => {
        const b = document.getElementById('btnMenuD'); if (b) b.click();
      });
      icPrimary.querySelector('[data-dx-ic-bell]').addEventListener('click', () => {
        const b = document.getElementById('btnBellD'); if (b) b.click();
      });
      /* v105: زر خروج واضح لسائق المحافظات في شاشته، بتأكيد قبل
         الخروج، وينفّذ نفس تسجيل خروج بقية الأصناف (btnLogoutD) */
      icPrimary.querySelector('[data-dx-ic-logout]').addEventListener('click', async () => {
        const ok = T.confirmDialog
          ? await T.confirmDialog('تسجيل الخروج من حسابك؟', { confirmText: 'خروج', danger: true })
          : true;
        if (!ok) return;
        const b = document.getElementById('btnLogoutD'); if (b) b.click();
      });
      return icPrimary;
    }
    function syncIntercityPrimary(forceLoad) {
      const home = document.getElementById('stageHomeD');
      const active = Boolean(token() && isSaloon() && home && home.classList.contains('on'));
      document.body.classList.toggle('driver-intercity-primary', active);
      if (!active) { // v144: لوحة محافظات قديمة لا تبقى فوق خريطة داخلي/تك تك/دلفري
        if (icPrimary) { icPrimary.remove(); icPrimary = null; icPrimaryBody = null; icPrimaryKey = ''; }
        return;
      }
      ensureIntercityPrimary();
      const key = token() + '|' + (document.body.dataset.driverClass || '');
      if (forceLoad || icPrimaryKey !== key) {
        icPrimaryKey = key;
        loadIntercity(icPrimaryBody);
      }
    }
    let icCard = null; let icDrawerBtn = null;
    function updateIcCard(trips) {
      const pending = (trips || []).reduce((n, t) => n + (t.bookings || [])
        .filter((b) => ['searching', 'pending'].includes(b.rideStatus || b.status)).length, 0);
      [icCard, icDrawerBtn].forEach((el) => {
        if (!el) return;
        const badge = el.querySelector('.dx-ic-card-badge, .dx-drawer-count');
        if (badge) { badge.textContent = pending; badge.style.display = pending > 0 ? '' : 'none'; }
      });
      if (icCard) {
        const sub = icCard.querySelector('[data-dx-ic-sub]');
        if (sub) sub.textContent = trips && trips.length
          ? `عندك ${trips.length} ${trips.length === 1 ? 'رحلة معلنة' : 'رحلات معلنة'} — علّم كراسيك واستلم الحجوزات`
          : 'حدّد خطّك من كراج إلى كراج وعلّم كراسيك واستلم الحجوزات';
      }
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
      const reservations = Array.isArray(data.reservations) ? data.reservations : [];
      updateFabCount(rides.filter((r) => !['completed', 'cancelled'].includes(r.status)).length);
      /* v97: بين المحافظات صار قسماً مستقلاً بأيقونة في الواجهة — من هنا توجيه إليه */
      const icEntry = isSaloon()
        ? `<button type="button" class="dx-ic-card" data-dx-ic-open style="margin:0 0 14px">
            <span class="dx-ic-card-ic">${icon('road')}</span>
            <span class="dx-ic-card-tx"><b>بين المحافظات</b><span>حدّد خطّك من كراج إلى كراج وعلّم كراسيك واستلم الحجوزات</span></span>
            <span class="dx-ic-card-chev">${icon('back')}</span></button>`
        : '<div class="dx-note">رحلات بين المحافظات لصنف تكسي محافظات فقط — صنفك الحالي لا تصله إشعاراتها. تغيير الصنف يكون من الإدارة.</div>';
      body.innerHTML = icEntry +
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
      const icOpen = body.querySelector('[data-dx-ic-open]');
      if (icOpen) icOpen.addEventListener('click', openIntercity);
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
      /* v97/v98: بطاقة بين المحافظات الكبيرة في واجهة السائق — لصنف محافظات فقط،
         بعد زر «ابدأ العمل» وقبل رقائق الإشعارات، دون إزحام الخريطة */
      const homeEl = document.getElementById('stageHomeD');
      if (!isSaloon()) { // v144: مداخل المحافظات تُزال فوراً لغير صنفها
        if (icCard) { icCard.remove(); icCard = null; }
        if (icDrawerBtn) { icDrawerBtn.remove(); icDrawerBtn = null; }
      }
      if (homeEl && isSaloon() && !(icCard && homeEl.contains(icCard))) {
        icCard = document.createElement('button');
        icCard.type = 'button'; icCard.className = 'dx-ic-card'; icCard.dataset.dxIntercity = '1';
        icCard.setAttribute('aria-label', 'بين المحافظات — رحلاتك وكراسي سيارتك');
        icCard.innerHTML = `<span class="dx-ic-card-ic">${icon('road')}</span>
          <span class="dx-ic-card-tx"><b>بين المحافظات</b><span data-dx-ic-sub>حدّد خطّك من كراج إلى كراج وعلّم كراسيك واستلم الحجوزات</span></span>
          <span class="dx-ic-card-badge" style="display:none">0</span>
          <span class="dx-ic-card-chev">${icon('back')}</span>`;
        icCard.addEventListener('click', openIntercity);
        const chipsEl = document.getElementById('driverHomeChips');
        if (chipsEl && homeEl.contains(chipsEl)) homeEl.insertBefore(icCard, chipsEl);
        else homeEl.appendChild(icCard);
      }
      /* ومدخل مرتب في القائمة الجانبية لسيارات الصالون */
      const navEl = document.querySelector('#drawerD nav');
      if (navEl && isSaloon() && !(icDrawerBtn && navEl.contains(icDrawerBtn))) {
        icDrawerBtn = document.createElement('button');
        icDrawerBtn.type = 'button'; icDrawerBtn.className = 'drawer-item'; icDrawerBtn.dataset.dxIntercity = '1';
        icDrawerBtn.innerHTML = `${icon('road')}بين المحافظات<span class="dx-drawer-count" style="display:none">0</span><span class="chev">${icon('back')}</span>`;
        icDrawerBtn.addEventListener('click', () => {
          const drawer = document.getElementById('drawerD');
          const ov = document.getElementById('drawerOverlayD');
          if (drawer) drawer.classList.remove('on');
          if (ov) ov.classList.remove('on');
          openIntercity();
        });
        const logoutEl = document.getElementById('btnLogoutD');
        if (logoutEl && navEl.contains(logoutEl)) navEl.insertBefore(icDrawerBtn, logoutEl);
        else navEl.appendChild(icDrawerBtn);
      }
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
        if (isSaloon()) {
          api('/api/intercity/my-trips', { token: token() })
            .then((ic) => updateIcCard(ic.trips || [])).catch(() => { /* صامت */ });
        }
      }
    }
    function init() {
      injectFab();
      syncIntercityPrimary(false);
      window.addEventListener('wassalni:driver-stage', () => syncIntercityPrimary(false));
      window.addEventListener('wassalni:driver-account', () => syncIntercityPrimary(false));
      const refreshPrimary = () => {
        const home = document.getElementById('stageHomeD');
        if (isSaloon() && home && home.classList.contains('on')) syncIntercityPrimary(true);
      };
      window.addEventListener('wassalni:driver-ride-offer', refreshPrimary);
      window.addEventListener('wassalni:driver-ride-update', refreshPrimary);
      window.addEventListener('wassalni:intercity-trip', refreshPrimary);
      let tries = 0;
      const iv = setInterval(() => {
        tries += 1; injectFab(); syncIntercityPrimary(false);
        if (tries >= 90) clearInterval(iv);
      }, 2000);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
    window.DriverExpansions = { open: () => { const b = openPanel(''); loadAndRender(b); }, openIntercity };
  } catch (e) {
    if (window.console) console.warn('[driver-expansions] disabled:', e && e.message);
  }
})();
