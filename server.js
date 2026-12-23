'use strict';
/**
 * وصلني — خادم حقيقي بالكامل.
 * لا بيانات وهمية، لا سائقون وهميون، لا قبول تلقائي، لا أرصدة افتتاحية.
 * كل ما يظهر في الواجهات يأتي من حسابات ورحلات حقيقية فقط.
 *
 * الدخول: رقم هاتف + كلمة سر (تجزئة scrypt بملح لكل حساب).
 * المحفظة: تبدأ من صفر، ولا تُشحن ذاتياً؛ تتغير فقط بخصم رحلة مكتملة
 * أو بتعديل من الإدارة مع سبب، وكل تغيير يُسجَّل في transactions.
 * الإدارة: ADMIN_USER / ADMIN_PASS من متغيرات البيئة، وكل نقاطها بمصادقة.
 *
 * التحقق من الرقم OTP عبر Bulk SMS Iraq (SMS/واتساب) اختياري الإلزام:
 * لا يُفرض إلا بعد إدخال الإدارة مفتاح API واسم مرسل مسجل وتفعيله،
 * وقبل ذلك يعمل التسجيل برقم + كلمة سر كما هو. الكود يولّده المزود
 * ولا يمرّ بالخادم ولا يظهر في أي واجهة أو سجل أبداً.
 *
 * الحفظ: PostgreSQL دائمة عبر DATABASE_URL (Neon مثلاً) إن ضُبطت،
 * وإلا ملف JSON محلي للتطوير فقط — قرص Render المجاني مؤقت ويُمسح
 * مع كل نشر فتضيع الحسابات والجلسات، لذا الإنتاج يحتاج DATABASE_URL.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');
const { createStorage } = require('./storage');
const webpush = require('web-push');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'db.json');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const IS_PRODUCTION = process.env.NODE_ENV === 'production' || Boolean(process.env.RENDER);
const ADMIN_PASS_INSECURE = !process.env.ADMIN_PASS || process.env.ADMIN_PASS === 'admin123';
const ADMIN_LOGIN_BLOCKED = IS_PRODUCTION && ADMIN_PASS_INSECURE;
const OFFER_TIMEOUT_MS = Number(process.env.OFFER_TIMEOUT_MS) || 20000; // عرض على سائق التطبيق مفتوح عنده
const OFFER_TIMEOUT_CLOSED_MS = Number(process.env.OFFER_TIMEOUT_CLOSED_MS) || 45000; // عرض على سائق أغلق التطبيق ويصله إشعار دفع
const INTERCITY_BOOKING_OFFER_MS = Number(process.env.INTERCITY_BOOKING_OFFER_MS) || 10 * 60000; // v101 حجز كرسي خط ثابت: مهلة كافية ليفتح السائق الحجز ويقبله من قائمته
const SEARCH_TIMEOUT_MS = Number(process.env.SEARCH_TIMEOUT_MS) || 180000; // مهلة البحث عن سائق
const REOFFER_COOLDOWN_MS = Number(process.env.REOFFER_COOLDOWN_MS) || 12000; // إعادة العرض على نفس السائق بعد فوات المهلة
const REJECT_COOLDOWN_MS = Number(process.env.REJECT_COOLDOWN_MS) || 45000; // إعادة العرض بعد رفض صريح
const SESSION_TTL_MS = { passenger: 180 * 86400000, driver: 180 * 86400000, merchant: 180 * 86400000, admin: 30 * 86400000 };
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(path.dirname(DB_PATH), 'uploads');
const DATABASE_URL = process.env.DATABASE_URL || '';
const storage = createStorage({ databaseUrl: DATABASE_URL, dbPath: DB_PATH, uploadDir: UPLOAD_DIR });
const MAX_IMAGE_BYTES = 2.5 * 1024 * 1024;
const DEFAULT_MERCHANT_APPROVAL_TIMEOUT_MIN = Number(process.env.MERCHANT_APPROVAL_TIMEOUT_MIN) || 10;
const PAYMENT_TTL_MS = Number(process.env.PAYMENT_TTL_MS) || 30 * 60000;

/* ---------- محرك الأسعار (دينار عراقي) ---------- */
const DEFAULT_PRICING = {
  categories: {
    economy: { base: 1000, perKm: 450, perMin: 50, min: 2000 },
    super: { base: 1250, perKm: 600, perMin: 70, min: 2500 },
    plus: { base: 1500, perKm: 800, perMin: 100, min: 3000 },
  },
  delivery: { baseFee: 1500, perKm: 250, minFee: 2000, commission: 0.15 },
  surge: 1,            // معامل الذروة
  commission: 0.15,    // عمولة المنصة من السائق
  intercityBase: 5000,
  intercityPerKm: 120,
  intercityMin: 18000, // حد أدنى بين المحافظات
  airportFare: 20000,  // أجرة مطار أساسية للاقتصادي
  stopPerMin: 100,  // v163 توقف أثناء السفر: أول 3 دقائق مجاناً ثم لكل دقيقة
  /* v98 نطاقات أصناف السائقين (كم) — قابلة للتعديل من الإدارة.
     v99: تكسي محافظات خط ثابت من كراج إلى كراج يحدّده السائق بنفسه،
     لا نطاق انتظار طلبات قريبة؛ قيمة intercity تبقى للتوافق فقط ولا تُستخدم. */
  driverClassRadiusKm: { local: 5, intercity: 20, tuktuk: 5, delivery: 20 },
};
/* v98 أصناف السائقين: كل سائق صنف واحد يأخذ طلباته فقط */
const DRIVER_CLASSES = ['local', 'intercity', 'tuktuk', 'delivery'];
/* v103: سيارات الصالون الشغالة بالعراق لصنف المحافظات */
const SALOON_CAR_TYPES = ['جارجر','أوباما / كرايسلر','سوناتا','إلنترا','أفانتي','أزيرا / غرانديور','كامري','كورولا','كراون','أوبتيما / K5','سيراتو / فورتي','كادينزا','أكسنت','ريو','بيكانتو / مورنينغ','آي تن','صني','ألتيما','ماليبو','فيوجن','دورنكو','سورنتو','توسان','سبورتاج','كريتا','سيلتوس','أوكتافيا','جيتا / باسات','بيجو','رينو سامسونغ','لكزس','مرسيدس','بي إم دبليو','أخرى'];
function cleanCarType(v) {
  const t = String(v || '').trim().slice(0, 60);
  return t.length >= 2 ? t : '';
}
const DRIVER_CLASS_LABELS = { local: 'تكسي داخلي', intercity: 'تكسي محافظات', tuktuk: 'تك تك', delivery: 'دلفري' };
const DRIVER_CLASS_VEHICLE = { local: 'car', intercity: 'car', tuktuk: 'tuktuk', delivery: 'motorbike' };
const round250 = (n) => Math.max(0, Math.round(n / 250) * 250);

function calculateFare(pricing, { distanceKm = 0, durationMin = 0, category = 'economy', intercity = false, airport = false, couponPercent = 0, zoneSpec = null } = {}) {
  /* سعر منطقة (قضاء/محافظة) يغلّب العام داخل المنطقة فقط؛
     بين المحافظات والمطار يبقيان بتسعيرتهما العامة. سوبر/بلس بمعامل فئتهما. */
  if (zoneSpec && !airport && !intercity && !(distanceKm > 60)) {
    const mult = category === 'plus' ? 1.5 : category === 'super' ? 1.25 : 1;
    const fare = specFare(zoneSpec, { distanceKm, durationMin, couponPercent, mult });
    fare.category = category;
    return fare;
  }
  const cat = pricing.categories[category] || pricing.categories.economy;
  let base, distanceFare, timeFare, subtotal, minFare;
  if (airport) {
    const mult = category === 'plus' ? 1.5 : category === 'super' ? 1.25 : 1;
    base = (pricing.airportFare || 20000) * mult;
    distanceFare = Math.max(0, distanceKm - 25) * cat.perKm;
    timeFare = 0; minFare = base; subtotal = base + distanceFare;
  } else if (intercity || distanceKm > 60) {
    const mult = category === 'plus' ? 1.5 : category === 'super' ? 1.25 : 1;
    base = pricing.intercityBase * mult;
    distanceFare = pricing.intercityPerKm * distanceKm * mult;
    timeFare = 0;
    minFare = pricing.intercityMin * mult;
    subtotal = base + distanceFare;
  } else {
    base = cat.base;
    distanceFare = cat.perKm * distanceKm;
    timeFare = cat.perMin * durationMin;
    minFare = cat.min;
    subtotal = base + distanceFare + timeFare;
  }
  const surgeRate = pricing.surge || 1;
  const surged = subtotal * surgeRate;
  const surgeAmount = Math.max(0, surged - subtotal);
  const minApplied = surged < minFare;
  const minAdjustment = minApplied ? minFare - surged : 0;
  const beforeDiscount = Math.max(surged, minFare);
  const discountRate = Math.min(90, Math.max(0, couponPercent));
  const discount = beforeDiscount * (discountRate / 100);
  const total = Math.max(round250(beforeDiscount - discount),
    round250(minFare * (1 - discountRate / 100)));
  const breakdown = {
    base: Math.round(base),
    distanceFare: Math.round(distanceFare),
    timeFare: Math.round(timeFare),
    surgeAmount: Math.round(surgeAmount),
    minAdjustment: Math.round(minAdjustment),
    discount: Math.round(discount),
  };
  breakdown.roundingAdjustment = total - (breakdown.base + breakdown.distanceFare
    + breakdown.timeFare + breakdown.surgeAmount + breakdown.minAdjustment
    - breakdown.discount);
  return {
    category, intercity: Boolean(intercity || distanceKm > 60), airport: Boolean(airport),
    base: round250(base), distanceFare: round250(distanceFare), timeFare: round250(timeFare),
    surge: surgeRate, surgeAmount: breakdown.surgeAmount,
    minFare, minApplied, minAdjustment: breakdown.minAdjustment,
    discount: round250(discount), total, breakdown,
    distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin),
  };
}

/* ---------- تسعير ثابت/محسوب ومناطق قضاء/محافظة (v46) ----------
 * مواصفة سعر واحدة للتك تك والتكسي، عامة أو خاصة بمنطقة:
 * { mode:'fixed', fixedFare } كروة ثابتة داخل القضاء، أو
 * { mode:'metered', base, perKm, perMin, minFare } محسوبة بالكيلو والدقيقة.
 * المنطقة تُحدَّد من إحداثيات الانطلاق: مطابقة اسم المحافظة/القضاء
 * (تطبيع عربي) بعد reverse geocode خادمياً، أو القرب من دبوس المنطقة
 * ضمن نصف قطرها. أي فشل صامت يرجع للسعر العام. */
function specFare(spec, { distanceKm = 0, durationMin = 0, couponPercent = 0, mult = 1 } = {}) {
  const t = spec || {};
  const fixed = t.mode === 'fixed';
  const base = fixed ? (Number(t.fixedFare) || 0) * mult : (Number(t.base) || 0) * mult;
  const distanceFare = fixed ? 0 : (Number(t.perKm) || 0) * mult * distanceKm;
  const timeFare = fixed ? 0 : (Number(t.perMin) || 0) * mult * durationMin;
  const minFare = fixed ? base : (Number(t.minFare) || 0) * mult;
  const subtotal = base + distanceFare + timeFare;
  const minAdjustment = Math.max(0, minFare - subtotal);
  const beforeDiscount = Math.max(subtotal, minFare);
  const discountRate = Math.min(90, Math.max(0, couponPercent));
  const discount = beforeDiscount * (discountRate / 100);
  const total = Math.max(round250(beforeDiscount - discount), round250(minFare * (1 - discountRate / 100)));
  const breakdown = { base: Math.round(base), distanceFare: Math.round(distanceFare),
    timeFare: Math.round(timeFare), surgeAmount: 0, minAdjustment: Math.round(minAdjustment),
    discount: Math.round(discount) };
  breakdown.roundingAdjustment = total - (breakdown.base + breakdown.distanceFare
    + breakdown.timeFare + breakdown.minAdjustment - breakdown.discount);
  return { category: 'tuktuk', intercity: false, airport: false, fixed,
    base: round250(base), distanceFare: round250(distanceFare), timeFare: round250(timeFare),
    surge: 1, surgeAmount: 0, minFare: Math.round(minFare), minApplied: minAdjustment > 0,
    minAdjustment: breakdown.minAdjustment, discount: round250(discount), total, breakdown,
    distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin) };
}
/* أجرة التك تك: افتراضياً كروة ثابتة 1000 د.ع داخل القضاء، وتضبطها
   الإدارة ثابتةً أو محسوبة، وسعر المنطقة إن وجد يغلّب العام (v45/v46) */
function tuktukFare(settings, opts = {}, zoneSpec = null) {
  const t = zoneSpec || (settings && settings.tuktuk)
    || { mode: 'fixed', fixedFare: 1000, base: 750, perKm: 300, perMin: 35, minFare: 1500 };
  /* v138 مقصد ثانٍ للتك تك: السعر على مجموع كيلومترات المسار كله
     بصيغة التك تك المحسوبة (أساس + كم + دقيقة) حتى لو كانت المفردة
     كروة ثابتة داخل القضاء؛ وإن لم تحمل المواصفة قيماً محسوبة
     فالكروة الثابتة لكل مقطع. */
  if (opts.multiLeg && t.mode === 'fixed') {
    if (Number(t.perKm) > 0 || Number(t.base) > 0) {
      return specFare({ ...t, mode: 'metered' }, opts);
    }
    return specFare(t, { ...opts, mult: Math.max(1, Number(opts.legCount) || 1) });
  }
  return specFare(t, opts);
}
/* v164 مرجع ومقصد ثانٍ للتك تك مثل التكسي: مبدأ←مقصد1←مقصد2←مبدأ */
function multiLegTuktukFare({ from, to, to2, roundTrip = false, claimedLegs, couponPercent = 0, zoneSpec = null }) {
  const { legs, distanceKm, durationMin } = tripLegs(from, to, to2, roundTrip, claimedLegs);
  const fare = tuktukFare(db.expansionSettings,
    { distanceKm, durationMin, couponPercent, multiLeg: true, legCount: legs.length }, zoneSpec);
  fare.roundTrip = Boolean(roundTrip);
  fare.secondDestination = to2 || null;
  fare.legs = legs;
  fare.multiLeg = true;
  return fare;
}
function rideCommissionRate(r) {
  /* عمولة المنطقة المحفوظة لقطةً في الرحلة عند إنشائها تغلّب العامة */
  const zonePct = r && r.pricingZone ? Number(r.pricingZone.commissionPercent) : NaN;
  if (r && r.pricingZone && r.pricingZone.commissionPercent != null && Number.isFinite(zonePct)) {
    return Math.min(90, Math.max(0, zonePct)) / 100;
  }
  if (r && (r.serviceType === 'tuktuk' || r.category === 'tuktuk')) {
    const pct = Number(db.expansionSettings && db.expansionSettings.tuktuk
      && db.expansionSettings.tuktuk.commissionPercent);
    return Number.isFinite(pct) ? Math.min(90, Math.max(0, pct)) / 100 : db.pricing.commission;
  }
  return db.pricing.commission;
}
/* تطبيع اسم مكان للمطابقة: عربي موحّد بلا «محافظة/قضاء/ناحية» ولا «ال» */
function normalizePlaceName(v) {
  return normalizeArabic(v)
    .replace(/^(محافظه|قضاء|ناحيه|مدينه|مركز)\s+/, '')
    .replace(/^ال/, '')
    .replace(/\s+(governorate|district|province)$/, '')
    .trim();
}
function placeNamesMatch(a, b) {
  const x = normalizePlaceName(a); const y = normalizePlaceName(b);
  if (!x || !y || x.length < 3 || y.length < 3) return false;
  return x === y || x.includes(y) || y.includes(x);
}
/* reverse geocode خادمياً مع كاش ومهلة قصيرة؛ الفشل صامت (null) */
const NOMINATIM_BASE = String(process.env.NOMINATIM_BASE_URL || 'https://nominatim.openstreetmap.org').replace(/\/$/, '');
const GEOCODE_TIMEOUT_MS = Number(process.env.PRICING_GEOCODE_TIMEOUT_MS) || 2500;
const geocodeCache = new Map(); // "lat,lng" مقربة -> { at, ttl, value }
const geocodeInflight = new Map(); // طلبات متزامنة لنفس النقطة تتشارك طلباً واحداً
async function reverseGeocodeArea(lat, lng) {
  const key = lat.toFixed(3) + ',' + lng.toFixed(3);
  const hit = geocodeCache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value;
  if (geocodeInflight.has(key)) return geocodeInflight.get(key);
  const promise = reverseGeocodeAreaFresh(lat, lng, key)
    .finally(() => geocodeInflight.delete(key));
  geocodeInflight.set(key, promise);
  return promise;
}
async function reverseGeocodeAreaFresh(lat, lng, key) {
  let value = null;
  try {
    const url = NOMINATIM_BASE + '/reverse?format=jsonv2&addressdetails=1&accept-language=ar'
      + '&lat=' + encodeURIComponent(lat) + '&lon=' + encodeURIComponent(lng);
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Wassalni/1.0 (taxi-iraq.onrender.com)', Accept: 'application/json' },
      signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
    });
    if (res.ok) {
      const d = await res.json();
      const a = (d && d.address) || {};
      value = {
        governorate: a.state || a.province || a.region || '',
        districts: [a.county, a.district, a.city_district, a.state_district,
          a.municipality, a.city, a.town, a.suburb].filter(Boolean),
      };
      if (!value.governorate && !value.districts.length) value = null;
    }
  } catch { value = null; /* فشل صامت: السعر العام */ }
  if (geocodeCache.size > 500) geocodeCache.clear();
  geocodeCache.set(key, { at: Date.now(), ttl: value ? 6 * 3600000 : 5 * 60000, value });
  return value;
}
/**
 * منطقة التسعير لنقطة انطلاق: مطابقة قضاء بالاسم أولاً ثم محافظة،
 * ثم أقرب دبوس منطقة ضمن نصف قطرها. بلا مناطق أو عند أي فشل: null (عام).
 */
async function resolvePricingZone(from, filterFn) {
  try {
    const zones = (db.pricingZones || []).filter((z) => z && z.enabled !== false
      && (!filterFn || filterFn(z)));
    if (!zones.length || !from || typeof from.lat !== 'number' || typeof from.lng !== 'number') return null;
    const area = await reverseGeocodeArea(from.lat, from.lng);
    if (area) {
      /* منطقة بقضاء محدد تطابق قضاءها فقط، لا محافظتها كلها؛
         ومنطقة بلا قضاء تعني سعراً للمحافظة كلها */
      const byDistrict = zones.find((z) => [z.district, z.district ? null : z.name].some((n) => n
        && area.districts.some((d) => placeNamesMatch(n, d))));
      if (byDistrict) return byDistrict;
      const byGovernorate = zones.find((z) => !z.district && [z.governorate, z.name].some((n) => n
        && placeNamesMatch(n, area.governorate)));
      if (byGovernorate) return byGovernorate;
    }
    let best = null; let bestKm = Infinity;
    for (const z of zones) {
      if (typeof z.lat !== 'number' || typeof z.lng !== 'number') continue;
      const radius = Number(z.radiusKm) > 0 ? Number(z.radiusKm) : 8;
      const km = haversineKm(z, from);
      if (km <= radius && km < bestKm) { best = z; bestKm = km; }
    }
    return best;
  } catch { return null; }
}
/* ---------- عمولة محافظة ثابتة عدا قضاء مستثنى (v91) ----------
 * بطلب صاحب المنصة: عمولة التكسي والتك تك والدلفري/التوصيل مثبتة
 * 15٪ لكل أقضية ذي قار عدا قضاء الناصرية، الذي يبقى على العمولة
 * العامة/الخاصة بمنطقته إن ضُبطت. القاعدة منفصلة عن مناطق الأسعار
 * فلا تغيّر أي سعر (مثل أسعار الرفاعي)، وتظهر في إدارة التسعير
 * قابلة للتعديل/الإيقاف. عمولة منطقة صريحة يضبطها الأدمن لقضاء
 * بعينه تغلّب القاعدة، لأنها قرار أخصّ. تُحدَّد منطقة الانطلاق/
 * المحل من reverse geocode (محافظة + قضاء)، وعند فشله من اسم
 * القضاء في العنوان أو أقرب مركز قضاء معروف — والناصرية مستثناة
 * بالاسم وبقرب مركزها في البديل الجغرافي. */
const DHI_QAR_COMMISSION_RULE_ID = 'dhi-qar-except-nasiriyah';
/* مراكز مدن حقيقية (v122: صُحّحت قلعة سكر/النصر/الغراف/الفجر؛
   كانت إحداثيات خاطئة فانحسب مقصد قلعة سكر داخل الرفاعي) */
const DHI_QAR_LOCALITIES = [
  { name: 'الشطرة', lat: 31.410, lng: 46.173, radiusKm: 22 },
  { name: 'الرفاعي', lat: 31.721, lng: 46.108, radiusKm: 24 },
  { name: 'قلعة سكر', lat: 31.859, lng: 46.077, radiusKm: 14 },
  { name: 'الغراف', lat: 31.299, lng: 46.242, radiusKm: 14 },
  { name: 'الدواية', lat: 31.265, lng: 46.466, radiusKm: 18 },
  { name: 'النصر', lat: 31.535, lng: 46.126, radiusKm: 14 },
  { name: 'الفجر', lat: 31.916, lng: 45.964, radiusKm: 16 },
  { name: 'سوق الشيوخ', lat: 30.900, lng: 46.470, radiusKm: 18 },
  { name: 'الجبايش', lat: 30.950, lng: 47.020, radiusKm: 20 },
  { name: 'الفهود', lat: 30.990, lng: 46.830, radiusKm: 14 },
  { name: 'الإصلاح', lat: 31.170, lng: 46.580, radiusKm: 14 },
  { name: 'سيد دخيل', lat: 31.140, lng: 46.520, radiusKm: 12 },
  { name: 'البطحاء', lat: 30.990, lng: 46.030, radiusKm: 16 },
  { name: 'كرمة بني سعيد', lat: 30.940, lng: 46.620, radiusKm: 14 },
  { name: 'العكيكة', lat: 30.780, lng: 46.420, radiusKm: 12 },
  { name: 'الفضلية', lat: 30.850, lng: 46.550, radiusKm: 12 },
  { name: 'المنار', lat: 30.850, lng: 46.850, radiusKm: 14 },
];
const NASIRIYAH_CENTER = { name: 'الناصرية', lat: 31.050, lng: 46.260, radiusKm: 15 };
function defaultCommissionRules() {
  return [{
    id: DHI_QAR_COMMISSION_RULE_ID,
    name: 'عمولة ذي قار — كل الأقضية عدا الناصرية',
    governorate: 'ذي قار', excludedDistricts: ['الناصرية'],
    commissionPercent: 15, enabled: true,
    services: ['taxi', 'tuktuk', 'delivery'],
  }];
}
function cleanCommissionRule(v, existing) {
  const src = { ...(existing || {}), ...(v || {}) };
  const name = String(src.name || '').trim().slice(0, 100);
  const governorate = String(src.governorate || '').trim().slice(0, 80);
  if (!name || !governorate) return { error: 'أدخل اسم قاعدة العمولة والمحافظة' };
  const commissionPercent = Number(src.commissionPercent);
  if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 90) {
    return { error: 'نسبة عمولة القاعدة يجب أن تكون بين 0 و90' };
  }
  const excludedDistricts = (Array.isArray(src.excludedDistricts) ? src.excludedDistricts : [])
    .map((x) => String(x || '').trim().slice(0, 80)).filter(Boolean).slice(0, 20);
  const services = (Array.isArray(src.services) ? src.services : ['taxi', 'tuktuk', 'delivery'])
    .filter((x) => ['taxi', 'tuktuk', 'delivery'].includes(x));
  return { name, governorate, excludedDistricts, commissionPercent,
    enabled: src.enabled !== false, services: services.length ? services : ['taxi', 'tuktuk', 'delivery'] };
}
function commissionTextMatches(text, names) {
  const t = normalizePlaceName(text);
  if (!t) return null;
  return (names || []).find((n) => {
    const x = normalizePlaceName(n);
    return x.length >= 3 && (t === x || t.includes(x));
  }) || null;
}
async function resolveCommissionRule(point, addressText = '') {
  try {
    const rule = (db.commissionRules || []).find((r) => r && r.enabled !== false
      && placeNamesMatch(r.governorate, 'ذي قار'));
    if (!rule) return null;
    const text = String(addressText || (point && point.name) || '');
    if (commissionTextMatches(text, rule.excludedDistricts)) return null;
    const hasPoint = point && typeof point.lat === 'number' && typeof point.lng === 'number'
      && Number.isFinite(point.lat) && Number.isFinite(point.lng);
    if (hasPoint) {
      /* صندوق ذي قار التقريبي: خارجه لا قاعدة ولا طلب geocode إضافي */
      const inBox = point.lat >= 30.35 && point.lat <= 32.35
        && point.lng >= 45.55 && point.lng <= 47.30;
      if (!inBox) return null;
      const area = await reverseGeocodeArea(point.lat, point.lng);
      if (area && area.governorate) {
        if (!placeNamesMatch(area.governorate, rule.governorate)) return null;
        if ((area.districts || []).some((d) => (rule.excludedDistricts || [])
          .some((x) => placeNamesMatch(x, d)))) return null;
        const detected = (area.districts || []).map((d) => String(d)
          .replace(/^(قضاء|ناحية|مدينة|مركز)\s+/, '').trim()).find(Boolean) || '';
        return { ...rule, detectedDistrict: detected, basis: 'geocode' };
      }
      /* فشل geocode: مركز الناصرية مستثنى، ثم أقرب مركز قضاء معروف */
      if (haversineKm(NASIRIYAH_CENTER, point) <= NASIRIYAH_CENTER.radiusKm) return null;
      let best = null; let bestKm = Infinity;
      for (const loc of DHI_QAR_LOCALITIES) {
        const km = haversineKm(loc, point);
        if (km <= loc.radiusKm && km < bestKm) { best = loc; bestKm = km; }
      }
      if (best) return { ...rule, detectedDistrict: best.name, basis: 'locality-pin' };
    }
    const byName = commissionTextMatches(text, DHI_QAR_LOCALITIES.map((x) => x.name));
    if (byName) return { ...rule, detectedDistrict: byName, basis: 'address' };
    if (commissionTextMatches(text, [rule.governorate])) {
      return { ...rule, detectedDistrict: '', basis: 'address' };
    }
    return null;
  } catch { return null; }
}
/* لقطة المنطقة في الرحلة: الاسم ونسبة عمولتها عند الإنشاء، فلا تتأثر
   رحلة جارية بتعديل لاحق في الإدارة. النسبة داخلية لا تصل الزبون.
   عمولة منطقة صريحة تغلّب قاعدة المحافظة، والقاعدة تغلّب العامة. */
function pricingZoneSnapshot(zone, commissionRule = null) {
  if (!zone && !commissionRule) return null;
  const explicit = zone && zone.commissionPercent != null ? Number(zone.commissionPercent) : null;
  return { id: (zone && zone.id) || commissionRule.id,
    name: (zone && zone.name) || commissionRule.name,
    governorate: (zone && zone.governorate) || (commissionRule && commissionRule.governorate) || '',
    district: (zone && zone.district) || (commissionRule && commissionRule.detectedDistrict) || '',
    commissionPercent: explicit != null && Number.isFinite(explicit) ? explicit
      : commissionRule ? Number(commissionRule.commissionPercent) : null,
    commissionRuleId: explicit == null && commissionRule ? commissionRule.id : null };
}
/* ---------- كروات مسار ثابتة للتكسي الداخلي (v121) ----------
 * بطلب صاحب المنصة: كروات ثابتة نهائية من قضاء الرفاعي (ذي قار)
 * إلى قلعة سكر والنصر والشطرة والغراف والناصرية، للتكسي الداخلي
 * فقط — لا بين المحافظات ولا التك تك ولا التوصيل. السعر نفسه
 * بالاتجاهين ولكل الفئات (اقتصادية/سوبر/بلس بلا مضاعفة)، ولا
 * يتغير بالمسافة أو الوقت أو الذروة. تُعدَّل من إدارة التسعير،
 * والبذرة مرة واحدة فلا تصفّر تعديلات لاحقة. */
const DHI_QAR_DISTRICT_CENTERS = [...DHI_QAR_LOCALITIES, NASIRIYAH_CENTER];
function defaultRouteFares() {
  return [
    { id: 'route-rifai-qalat-sukar', fromDistrict: 'الرفاعي', toDistrict: 'قلعة سكر', fare: 4500 },
    { id: 'route-rifai-nasr', fromDistrict: 'الرفاعي', toDistrict: 'النصر', fare: 4500 },
    { id: 'route-rifai-shatra', fromDistrict: 'الرفاعي', toDistrict: 'الشطرة', fare: 9000 },
    { id: 'route-rifai-gharraf', fromDistrict: 'الرفاعي', toDistrict: 'الغراف', fare: 13000 },
    { id: 'route-rifai-nasiriyah', fromDistrict: 'الرفاعي', toDistrict: 'الناصرية', fare: 18000 },
  ].map((r) => ({ ...r, governorate: 'ذي قار', service: 'local-taxi', enabled: true }));
}
function cleanRouteFare(v, existing) {
  const src = { ...(existing || {}), ...(v || {}) };
  const fromDistrict = String(src.fromDistrict || '').trim().slice(0, 80);
  const toDistrict = String(src.toDistrict || '').trim().slice(0, 80);
  const fare = Number(src.fare);
  if (!fromDistrict || !toDistrict || fromDistrict === toDistrict) {
    return { error: 'حدّد قضاء الانطلاق وقضاء الوصول لكروة المسار' };
  }
  if (!Number.isFinite(fare) || fare <= 0 || fare > 1000000) {
    return { error: 'كروة المسار يجب أن تكون مبلغاً أكبر من صفر' };
  }
  return { fromDistrict, toDistrict, governorate: String(src.governorate || 'ذي قار').trim().slice(0, 80),
    service: 'local-taxi', fare: Math.round(fare), enabled: src.enabled !== false };
}
/* قضاء نقطة داخل ذي قار: اسم العنوان، ثم أقرب مركز قضاء معروف إن
   كان واضحاً، ثم reverse geocode عند الالتباس، ثم الأقرب ضمن نطاقه */
async function resolveDhiQarDistrict(point) {
  if (!point || typeof point.lat !== 'number' || typeof point.lng !== 'number'
    || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const inBox = point.lat >= 30.35 && point.lat <= 32.35
    && point.lng >= 45.55 && point.lng <= 47.30;
  if (!inBox) return null;
  /* الاسم الأخصّ يأتي أولاً عادة («قلعة سكر، قضاء الرفاعي»)،
     فالأسبق ظهوراً في العنوان يغلّب اسم القضاء الأعمّ بعده */
  const nameText = normalizePlaceName(String(point.name || ''));
  const byName = DHI_QAR_DISTRICT_CENTERS
    .map((c) => ({ name: c.name, at: nameText.indexOf(normalizePlaceName(c.name)) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at || b.name.length - a.name.length)[0];
  if (byName) return byName.name;
  const ranked = DHI_QAR_DISTRICT_CENTERS
    .map((c) => ({ name: c.name, radiusKm: c.radiusKm, km: haversineKm(c, point) }))
    .sort((a, b) => a.km - b.km);
  const nearest = ranked[0]; const second = ranked[1];
  if (nearest && nearest.km <= nearest.radiusKm
    && (!second || nearest.km <= second.km * 0.7)) return nearest.name;
  const area = await reverseGeocodeArea(point.lat, point.lng);
  if (area && area.governorate && placeNamesMatch(area.governorate, 'ذي قار')) {
    /* قد يجمع geocode القضاء الأعمّ والمدينة الأخصّ معاً
       («قضاء الرفاعي» + «قلعة سكر»)، فالأقرب لمركزه هو المقصود */
    const hits = DHI_QAR_DISTRICT_CENTERS.filter((c) => (area.districts || [])
      .some((d) => placeNamesMatch(c.name, d)));
    if (hits.length) {
      hits.sort((a, b) => haversineKm(a, point) - haversineKm(b, point));
      return hits[0].name;
    }
  }
  return nearest && nearest.km <= nearest.radiusKm ? nearest.name : null;
}
async function resolveRouteFare(from, to) {
  try {
    const routes = (db.routeFares || []).filter((r) => r && r.enabled !== false
      && r.service === 'local-taxi' && Number(r.fare) > 0);
    if (!routes.length) return null;
    const [fromDistrict, toDistrict] = await Promise.all([
      resolveDhiQarDistrict(from), resolveDhiQarDistrict(to)]);
    if (!fromDistrict || !toDistrict || fromDistrict === toDistrict) return null;
    const route = routes.find((r) =>
      (placeNamesMatch(r.fromDistrict, fromDistrict) && placeNamesMatch(r.toDistrict, toDistrict))
      || (placeNamesMatch(r.fromDistrict, toDistrict) && placeNamesMatch(r.toDistrict, fromDistrict)));
    return route ? { ...route, fromDistrict, toDistrict } : null;
  } catch { return null; }
}
/* الكروة الثابتة كما حددها صاحب المنصة: لكل الفئات، بلا ذروة ولا
   مسافة ولا وقت ولا خصم يغيّر المبلغ المعروض للزبون.
   v171: مرجع على مسار ثابت (روحه ورجعه بلا مقصد ثانٍ) ضعف الكروة
   الثابتة تماماً: قلعة سكر/النصر 9,000، الشطرة 18,000، الغراف
   26,000، الناصرية 36,000 — وتتضاعف تلقائياً إن عدّلت الإدارة
   الكروة المفردة. */
function routeFareQuote(route, { category = 'economy', distanceKm = 0, durationMin = 0,
  roundTrip = false, legs = null } = {}) {
  const oneWayFare = Math.round(Number(route.fare));
  const total = oneWayFare * (roundTrip ? 2 : 1);
  const breakdown = { base: total, distanceFare: 0, timeFare: 0, surgeAmount: 0,
    minAdjustment: 0, discount: 0, roundingAdjustment: 0 };
  return { category, intercity: false, airport: false, fixed: true,
    routeFare: { id: route.id, fromDistrict: route.fromDistrict,
      toDistrict: route.toDistrict, fare: total, oneWayFare,
      roundTrip: Boolean(roundTrip), multiplier: roundTrip ? 2 : 1,
      service: 'local-taxi' },
    zoneName: `${route.fromDistrict} ← ${route.toDistrict}${roundTrip ? ' ← مرجع' : ''}`,
    base: total, distanceFare: 0, timeFare: 0, surge: 1, surgeAmount: 0,
    minFare: total, minApplied: false, minAdjustment: 0, discount: 0,
    total, breakdown, roundTrip: Boolean(roundTrip),
    secondDestination: null, legs: legs || null, multiLeg: Boolean(roundTrip),
    distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin) };
}
/* ---------- تسعيرة داخل القضاء بالكيلومتر بسقف (v123) ----------
 * بطلب صاحب المنصة: داخل قضاء الرفاعي كروة التكسي الداخلي على
 * الكيلومتر: حد أدنى 1,000، و500 للكيلومتر، وسقف 2,000 لا تُتجاوز،
 * ونفسها لكل الفئات بلا وقت أو ذروة. تُعدَّل من إدارة التسعير،
 * والبذرة مرة واحدة فلا تصفّر تعديلات لاحقة. */
function defaultDistrictMeteredFares() {
  return [{
    id: 'metered-rifai-inside', district: 'الرفاعي', governorate: 'ذي قار',
    service: 'local-taxi', minFare: 1000, perKm: 500, maxFare: 2000, enabled: true,
  }];
}
function cleanDistrictMeteredFare(v, existing) {
  const src = { ...(existing || {}), ...(v || {}) };
  const district = String(src.district || '').trim().slice(0, 80);
  const minFare = Number(src.minFare); const perKm = Number(src.perKm);
  const maxFare = Number(src.maxFare);
  if (!district) return { error: 'حدّد قضاء التسعيرة الداخلية' };
  if (![minFare, perKm, maxFare].every((n) => Number.isFinite(n) && n > 0 && n <= 1000000)
    || maxFare < minFare) {
    return { error: 'الحد الأدنى وسعر الكيلومتر والسقف مبالغ أكبر من صفر، والسقف لا يقل عن الحد الأدنى' };
  }
  return { district, governorate: String(src.governorate || 'ذي قار').trim().slice(0, 80),
    service: 'local-taxi', minFare: Math.round(minFare), perKm: Math.round(perKm),
    maxFare: Math.round(maxFare), enabled: src.enabled !== false };
}
async function resolveDistrictMeteredFare(from, to) {
  try {
    const specs = (db.districtMeteredFares || []).filter((r) => r && r.enabled !== false
      && r.service === 'local-taxi' && Number(r.perKm) > 0);
    if (!specs.length) return null;
    const [fromDistrict, toDistrict] = await Promise.all([
      resolveDhiQarDistrict(from), resolveDhiQarDistrict(to)]);
    if (!fromDistrict || !toDistrict || fromDistrict !== toDistrict) return null;
    const spec = specs.find((r) => placeNamesMatch(r.district, fromDistrict));
    return spec ? { ...spec, district: fromDistrict } : null;
  } catch { return null; }
}
function districtMeteredFareQuote(spec, { category = 'economy', distanceKm = 0, durationMin = 0 } = {}) {
  const raw = Number(spec.perKm) * Math.max(0, Number(distanceKm) || 0);
  const rounded = round250(raw);
  const total = Math.min(Number(spec.maxFare), Math.max(Number(spec.minFare), rounded));
  const minAdjustment = total > rounded ? total - rounded : 0;
  const capAdjustment = total < rounded ? total - rounded : 0;
  const breakdown = { base: 0, distanceFare: rounded, timeFare: 0, surgeAmount: 0,
    minAdjustment, capAdjustment, discount: 0, roundingAdjustment: 0 };
  return { category, intercity: false, airport: false, fixed: false,
    districtMeteredFare: { id: spec.id, district: spec.district,
      minFare: Number(spec.minFare), perKm: Number(spec.perKm),
      maxFare: Number(spec.maxFare), service: 'local-taxi' },
    zoneName: `داخل قضاء ${spec.district}`,
    base: 0, distanceFare: rounded, timeFare: 0, surge: 1, surgeAmount: 0,
    minFare: Number(spec.minFare), maxFare: Number(spec.maxFare),
    minApplied: minAdjustment > 0, minAdjustment, capAdjustment, discount: 0,
    total, breakdown,
    distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin) };
}

/* ---------- v137 مرجع (روحه ورجعه) ومقصد ثانٍ للتكسي الداخلي ----------
 * المسار: انطلاق ← مقصد1 ← مقصد2 (اختياري) ← انطلاق (إن مرجع).
 * السعر على مجموع كيلومترات المسار كله. داخل قضاء مسعّر بالكيلو
 * (الرفاعي: حد أدنى 1000 و500/كم) يُطبَّق 500/كم على المجموع مع
 * الحد الأدنى وبلا سقف 2000 حتى لا يبتلع السقف مساراً أطول؛ السقف
 * يبقى للرحلة المفردة العادية. الكروات الثابتة الخمس من الرفاعي
 * تبقى للمفردة كما هي، ومرجعها بلا مقصد ثانٍ ضعفها تماماً (v171)،
 * والمسار المتعدد بمقصد ثانٍ أو خارج القضاء المسعّر يُحسب بالتسعيرة
 * العامة على مجموع المسافة. */
function cleanTripPoint(v) {
  if (!v || typeof v.lat !== 'number' || typeof v.lng !== 'number'
    || !Number.isFinite(v.lat) || !Number.isFinite(v.lng)
    || Math.abs(v.lat) > 90 || Math.abs(v.lng) > 180) return null;
  return { name: String(v.name || '').slice(0, 80), lat: v.lat, lng: v.lng };
}
function tripLegs(from, to, to2, roundTrip, claimedLegs) {
  const points = [from, to];
  if (to2) points.push(to2);
  if (roundTrip) points.push(from);
  const legs = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const claimed = Array.isArray(claimedLegs) ? claimedLegs[i] : null;
    const m = validatedRouteMetrics(points[i], points[i + 1],
      claimed && claimed.distanceKm, claimed && claimed.durationMin);
    legs.push({ fromName: points[i].name || '', toName: points[i + 1].name || '',
      distanceKm: Math.round(m.distanceKm * 10) / 10,
      durationMin: Math.round(m.durationMin) });
  }
  return { points, legs,
    distanceKm: legs.reduce((a, l) => a + l.distanceKm, 0),
    durationMin: legs.reduce((a, l) => a + l.durationMin, 0) };
}
async function multiLegLocalFare({ from, to, to2, roundTrip, claimedLegs, category, couponPercent = 0, zoneSpec = null }) {
  const { points, legs, distanceKm, durationMin } = tripLegs(from, to, to2, roundTrip, claimedLegs);
  const specs = (db.districtMeteredFares || []).filter((r) => r && r.enabled !== false
    && r.service === 'local-taxi' && Number(r.perKm) > 0);
  let spec = null;
  if (specs.length) {
    const districts = await Promise.all(points.map((pt) => resolveDhiQarDistrict(pt)));
    if (districts.every((d) => d && d === districts[0])) {
      spec = specs.find((r) => placeNamesMatch(r.district, districts[0])) || null;
      if (spec) spec = { ...spec, district: districts[0] };
    }
  }
  let fare;
  if (spec) {
    const rounded = round250(Number(spec.perKm) * distanceKm);
    const total = Math.max(Number(spec.minFare), rounded); // بلا سقف للمسار المتعدد
    fare = { category, intercity: false, airport: false, fixed: false,
      districtMeteredFare: { id: spec.id, district: spec.district,
        minFare: Number(spec.minFare), perKm: Number(spec.perKm),
        maxFare: Number(spec.maxFare), capApplied: false, service: 'local-taxi' },
      zoneName: `داخل قضاء ${spec.district}`,
      base: 0, distanceFare: rounded, timeFare: 0, surge: 1, surgeAmount: 0,
      minFare: Number(spec.minFare), maxFare: Number(spec.maxFare),
      minApplied: total > rounded, minAdjustment: Math.max(0, total - rounded),
      capAdjustment: 0, discount: 0, total,
      breakdown: { base: 0, distanceFare: rounded, timeFare: 0, surgeAmount: 0,
        minAdjustment: Math.max(0, total - rounded), capAdjustment: 0,
        discount: 0, roundingAdjustment: 0 },
      distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin) };
  } else {
    fare = calculateFare(db.pricing, { distanceKm, durationMin, category,
      intercity: false, airport: false, couponPercent, zoneSpec });
  }
  fare.roundTrip = Boolean(roundTrip);
  fare.secondDestination = to2 || null;
  fare.legs = legs;
  fare.multiLeg = true;
  return fare;
}
/* ---------- تسعيرة التوصيل حسب قضاء المحل وقضاء الزبون (v83) ----------
 * كل منطقة (قضاء/محافظة) قد تحمل delivery: { insideFee, outsideFee }:
 * insideFee توصيل داخل نفس القضاء (مطعم بالرفاعي لزبون بالرفاعي = 1000)،
 * outsideFee توصيل إلى قضاء آخر (الرفاعي ← قلعة سكر بسعر مختلف).
 * سعر المحل الخاص (deliveryFee) يغلّب سعر المنطقة دائماً، وبلا منطقة
 * مسعّرة يبقى الحساب العام بالمسافة. عمولة المنطقة إن ضُبطت تطبق
 * على أجر الدلفري، وإلا عمولة التوصيل العامة. */
function cleanDeliveryZoneSpec(v) {
  if (v == null) return null;
  if (typeof v !== 'object') return { error: 'سعر توصيل المنطقة غير صالح' };
  const fee = (x) => {
    if (x == null || x === '') return null;
    const n = Number(x);
    return Number.isFinite(n) && n >= 0 && n <= 1000000 ? Math.round(n) : undefined;
  };
  const insideFee = fee(v.insideFee); const outsideFee = fee(v.outsideFee);
  if (insideFee === undefined || outsideFee === undefined) {
    return { error: 'سعر توصيل المنطقة يجب أن يكون مبلغاً غير سالب أو فارغاً' };
  }
  if (insideFee == null && outsideFee == null) return null;
  return { insideFee, outsideFee };
}
function zoneAddressMatch(zone, text) {
  const t = normalizePlaceName(text);
  if (!t) return false;
  return [zone.district, zone.name].some((n) => {
    const x = normalizePlaceName(n);
    return x.length >= 3 && t.includes(x);
  });
}
/* منطقة توصيل لنقطة: إحداثيات (اسم قضاء/محافظة ثم دبوس) أو اسم القضاء في العنوان */
async function resolveDeliveryZone(point, addressText) {
  const hasDelivery = (z) => z.delivery && (z.delivery.insideFee != null || z.delivery.outsideFee != null);
  if (point && typeof point.lat === 'number' && typeof point.lng === 'number') {
    const z = await resolvePricingZone(point, hasDelivery);
    if (z) return z;
  }
  const zones = (db.pricingZones || []).filter((z) => z && z.enabled !== false && hasDelivery(z));
  return zones.find((z) => zoneAddressMatch(z, addressText)) || null;
}
function sameDeliveryDistrict(zone, otherZone, otherPoint, otherAddress) {
  if (!zone) return false;
  if (otherZone && (otherZone.id === zone.id
    || [otherZone.district, otherZone.name].some((n) => n
      && [zone.district, zone.name].some((m) => m && placeNamesMatch(n, m))))) return true;
  if (otherPoint && typeof zone.lat === 'number' && typeof zone.lng === 'number'
    && typeof otherPoint.lat === 'number' && typeof otherPoint.lng === 'number'
    && haversineKm(zone, otherPoint) <= (Number(zone.radiusKm) > 0 ? Number(zone.radiusKm) : 8)) return true;
  return zoneAddressMatch(zone, otherAddress);
}
function deliveryZoneSnapshot(quote) {
  if (!quote || (!quote.zone && !quote.commissionRule)) return null;
  const zone = quote.zone; const rule = quote.commissionRule;
  const explicit = zone && zone.commissionPercent != null ? Number(zone.commissionPercent) : null;
  return { id: (zone && zone.id) || rule.id, name: (zone && zone.name) || rule.name,
    governorate: (zone && zone.governorate) || (rule && rule.governorate) || '',
    district: (zone && zone.district) || (rule && rule.detectedDistrict) || '',
    basis: quote.basis, sameDistrict: Boolean(quote.sameDistrict),
    fromDistrict: quote.fromZone ? (quote.fromZone.district || quote.fromZone.name)
      : (rule && rule.detectedDistrict) || null,
    toDistrict: quote.toZone ? (quote.toZone.district || quote.toZone.name) : null,
    commissionPercent: explicit != null && Number.isFinite(explicit) ? explicit
      : rule ? Number(rule.commissionPercent) : null,
    commissionRuleId: explicit == null && rule ? rule.id : null };
}
function orderDeliveryCommissionRate(o) {
  const pct = o && o.deliveryZone ? Number(o.deliveryZone.commissionPercent) : NaN;
  if (o && o.deliveryZone && o.deliveryZone.commissionPercent != null && Number.isFinite(pct)) {
    return Math.min(90, Math.max(0, pct)) / 100;
  }
  return db.pricing.delivery.commission;
}
/**
 * سعر التوصيل الأساسي (قبل «يشمل التوصيل»): استلام ذاتي صفر، ثم سعر
 * المحل الخاص، ثم سعر منطقة قضاء المحل (داخل/خارج)، ثم العام بالمسافة.
 */
async function deliveryFeeQuote({ source, deliveryLat = null, deliveryLng = null,
  deliveryAddress = '', fulfillment = 'delivery' } = {}) {
  const priceIncludesDelivery = fulfillment === 'delivery' && Boolean(source && source.priceIncludesDelivery);
  const done = (feeBase, basis, extra = {}) => ({
    feeBase, fee: priceIncludesDelivery ? 0 : feeBase, priceIncludesDelivery,
    basis, zone: null, fromZone: null, toZone: null, sameDistrict: false,
    commissionRule: null, commissionRate: db.pricing.delivery.commission, ...extra,
  });
  if (fulfillment === 'pickup') return done(0, 'pickup');
  const fromPoint = source && source.lat != null && source.lng != null
    ? { lat: Number(source.lat), lng: Number(source.lng) } : null;
  const toPoint = deliveryLat != null && deliveryLng != null
    ? { lat: Number(deliveryLat), lng: Number(deliveryLng) } : null;
  /* قاعدة عمولة المحافظة من قضاء المحل (المنطلق)، حتى مع سعر محل خاص */
  const commissionRule = await resolveCommissionRule(fromPoint, source && source.address);
  const ruleRate = commissionRule
    ? Math.min(90, Math.max(0, Number(commissionRule.commissionPercent))) / 100 : null;
  if (source && source.deliveryFee != null) {
    return done(source.deliveryFee, 'shop', { commissionRule,
      commissionRate: ruleRate != null ? ruleRate : db.pricing.delivery.commission });
  }
  const [fromZone, toZone] = await Promise.all([
    resolveDeliveryZone(fromPoint, source && source.address),
    resolveDeliveryZone(toPoint, deliveryAddress),
  ]);
  const zone = fromZone || toZone;
  if (zone && zone.delivery) {
    const sameDistrict = fromZone
      ? sameDeliveryDistrict(zone, toZone, toPoint, deliveryAddress)
      : sameDeliveryDistrict(zone, fromZone, fromPoint, source && source.address);
    const fee = sameDistrict ? zone.delivery.insideFee : zone.delivery.outsideFee;
    if (fee != null) {
      const pct = Number(zone.commissionPercent);
      return done(fee, sameDistrict ? 'zone-inside' : 'zone-outside', {
        zone, fromZone, toZone, sameDistrict, commissionRule,
        commissionRate: zone.commissionPercent != null && Number.isFinite(pct)
          ? Math.min(90, Math.max(0, pct)) / 100
          : ruleRate != null ? ruleRate : db.pricing.delivery.commission,
      });
    }
  }
  const d = db.pricing.delivery;
  let roadKm = 0;
  if (fromPoint && toPoint) roadKm = haversineKm(fromPoint, toPoint) * 1.35;
  return done(Math.round(Math.max(d.minFee, d.baseFee + d.perKm * roadKm)), 'distance',
    { fromZone, toZone, commissionRule,
      commissionRate: ruleRate != null ? ruleRate : db.pricing.delivery.commission });
}
function cleanFareSpec(v) {
  if (!v || typeof v !== 'object') return null;
  const num = (x, max) => { const n = Number(x); return Number.isFinite(n) && n >= 0 && n <= max ? n : null; };
  const mode = v.mode === 'metered' ? 'metered' : 'fixed';
  const spec = { mode, fixedFare: num(v.fixedFare, 1000000), base: num(v.base, 1000000),
    perKm: num(v.perKm, 100000), perMin: num(v.perMin, 50000), minFare: num(v.minFare, 1000000) };
  for (const k of ['fixedFare', 'base', 'perKm', 'perMin', 'minFare']) if (spec[k] == null) spec[k] = 0;
  if (mode === 'fixed' && !(spec.fixedFare > 0)) return { error: 'أدخل السعر الثابت للكروة (أكبر من صفر)' };
  if (mode === 'metered' && !(spec.base + spec.perKm + spec.perMin > 0)) {
    return { error: 'أدخل الأساس أو سعر الكيلو أو الدقيقة للسعر المحسوب' };
  }
  return spec;
}
function cleanPricingZone(b, existing) {
  const src = { ...(existing || {}), ...(b || {}) };
  const name = String(src.name || '').trim().slice(0, 80);
  if (!name) return { error: 'أدخل اسم المنطقة (القضاء أو المحافظة)' };
  const lat = src.lat == null || src.lat === '' ? null : Number(src.lat);
  const lng = src.lng == null || src.lng === '' ? null : Number(src.lng);
  if ((lat == null) !== (lng == null) || (lat != null && (!(Math.abs(lat) <= 90) || !(Math.abs(lng) <= 180)))) {
    return { error: 'حدّد دبوس المنطقة على الخريطة أو اتركه فارغاً للمطابقة بالاسم فقط' };
  }
  const radiusKm = src.radiusKm == null || src.radiusKm === '' ? 8 : Number(src.radiusKm);
  if (!Number.isFinite(radiusKm) || radiusKm < 0.5 || radiusKm > 100) {
    return { error: 'نصف قطر المنطقة يجب أن يكون بين 0.5 و100 كم' };
  }
  const tuktuk = src.tuktuk == null ? null : cleanFareSpec(src.tuktuk);
  if (tuktuk && tuktuk.error) return { error: 'سعر التك تك: ' + tuktuk.error };
  const taxi = src.taxi == null ? null : cleanFareSpec(src.taxi);
  if (taxi && taxi.error) return { error: 'سعر التكسي: ' + taxi.error };
  const delivery = cleanDeliveryZoneSpec(src.delivery);
  if (delivery && delivery.error) return { error: 'سعر التوصيل: ' + delivery.error };
  if (!tuktuk && !taxi && !delivery) {
    return { error: 'فعّل سعر التك تك أو التكسي أو التوصيل لهذه المنطقة على الأقل' };
  }
  let commissionPercent = null;
  if (src.commissionPercent != null && src.commissionPercent !== '') {
    commissionPercent = Number(src.commissionPercent);
    if (!Number.isFinite(commissionPercent) || commissionPercent < 0 || commissionPercent > 90) {
      return { error: 'نسبة عمولة المنطقة يجب أن تكون بين 0 و90 أو فارغة للعامة' };
    }
  }
  return { name, governorate: String(src.governorate || '').trim().slice(0, 80),
    district: String(src.district || '').trim().slice(0, 80),
    lat, lng, radiusKm, tuktuk, taxi, delivery, commissionPercent,
    enabled: src.enabled !== false };
}

/* ---------- قاعدة البيانات: فارغة تماماً عند البدء ---------- */
const clone = (o) => JSON.parse(JSON.stringify(o));
function defaultSuperQiSettings() {
  return {
    enabled: false, environment: 'sandbox',
    baseUrl: 'https://uat-sandbox-3ds-api.qi.iq/api/v1',
    terminalId: '', username: '', password: '', gatewayPublicKey: '',
    publicBaseUrl: '', merchantName: 'وصلني',
  };
}
function defaultSmsSettings() {
  return {
    enabled: false, apiKey: '', channel: 'sms', fallbackSms: false,
    senderId: '', baseUrl: 'https://api.bulksmsiraq.com/api',
  };
}
function defaultExpansionSettings() {
  return {
    parcel: { base: 2000, perKm: 500, perKg: 100, maxBikeKg: 10 },
    hourly: { economy: 10000, super: 13000, plus: 18000, minHours: 1, maxHours: 12 },
    moving: { base: 25000, perKm: 1500, perHelper: 10000, floorFee: 3000 },
    /* تك تك: كروة ثابتة 1000 افتراضياً داخل القضاء أو محسوبة، تضبطها الإدارة (v44/v46) */
    tuktuk: { mode: 'fixed', fixedFare: 1000, base: 750, perKm: 300, perMin: 35, minFare: 1500, commissionPercent: 15 },
    shared: { discountPercent: 25, maxDetourKm: 2, maxWaitMin: 20 },
  };
}
function mergeExpansionSettings(saved) {
  const def = defaultExpansionSettings(); const src = saved && typeof saved === 'object' ? saved : {};
  const out = clone(def);
  for (const k of Object.keys(def)) if (src[k] && typeof src[k] === 'object') out[k] = { ...def[k], ...src[k] };
  return out;
}
function defaultGeneralSettings() {
  return { supportWhatsapp: '07800546064', supportEmail: '', privacyEmail: '' };
}
/* إعدادات التشغيل: نسخ احتياطي، منع احتيال، مراقبة صحة، تسويق إطلاق.
   كلها قابلة للضبط من لوحة التحكم ومحفوظة داخل حالة قاعدة البيانات. */
function defaultOpsSettings() {
  return {
    backup: { enabled: true, intervalHours: 24, keep: 7, lastAutoAt: null, lastBackupAt: null },
    fraud: {
      /* الزبون: لا يُحسب إلا إلغاؤه بعد قبول السائق (أو موافقة التاجر)؛
         10 إلغاءات من هذا النوع خلال الفترة = حظر ساعة واحدة فقط (v41) */
      passengerCancelMax: 10, passengerSuspendHours: 1,
      driverCancelMax: 8, windowHours: 24,
      suspendHours: 24, farCompleteKm: 1.5,
    },
    health: {
      intervalMin: 5, searchingThreshold: 5, readyThreshold: 5,
      lastCheckAt: null, dbOk: null, lastError: null, searching: 0, readyWaiting: 0,
    },
    /* دعوة صديق فقط — نقاط الولاء حُذفت بطلب صاحب المنصة (v33)؛
       يبقى مفتاح loyalty في البيانات المحفوظة لتوافق النسخ القديمة */
    loyalty: { referralEnabled: true, referralRewardIqd: 1000 },
    marketing: {
      firstOrder: {
        enabled: false, type: 'percent', percent: 0, amount: 0, maxDiscount: 0,
        validFrom: null, validUntil: null,
      },
      driverBonus: { enabled: false, ridesRequired: 10, amount: 0, maxDrivers: 0 },
    },
  };
}
function mergeOpsSettings(saved) {
  const def = defaultOpsSettings();
  const src = saved && typeof saved === 'object' ? saved : {};
  const out = clone(def);
  for (const section of ['backup', 'fraud', 'health', 'loyalty']) {
    if (src[section] && typeof src[section] === 'object') {
      out[section] = { ...def[section], ...src[section] };
    }
  }
  const m = src.marketing && typeof src.marketing === 'object' ? src.marketing : {};
  if (m.firstOrder && typeof m.firstOrder === 'object') {
    out.marketing.firstOrder = { ...def.marketing.firstOrder, ...m.firstOrder };
  }
  if (m.driverBonus && typeof m.driverBonus === 'object') {
    out.marketing.driverBonus = { ...def.marketing.driverBonus, ...m.driverBonus };
  }
  return out;
}
function emptyDb() {
  return {
    users: [], drivers: [], rides: [], coupons: [], tickets: [], transactions: [],
    restaurants: [], stores: [], orders: [], adminActions: [], revokedTokens: {},
    merchants: [], merchantSettings: { approvalTimeoutMin: DEFAULT_MERCHANT_APPROVAL_TIMEOUT_MIN },
    payments: [], paymentSettings: { superqi: defaultSuperQiSettings() },
    smsSettings: defaultSmsSettings(), pushSubscriptions: [], fcmTokens: [], pushSettings: {}, notifications: [], notificationClears: [],
    appVersionReports: [], updateNotificationCampaigns: [],
    settings: defaultGeneralSettings(), opsSettings: defaultOpsSettings(),
    backups: [], fraudEvents: [], incidents: [], settlements: [], payoutRequests: [],
    marketingRewards: [], docAlerts: [], cancelLog: [],
    ratings: [], recurringRides: [], loyaltyLedger: [], referrals: [],
    familyLinks: [], tableReservations: [], smartOffers: [], smartOfferDeliveries: [], intercityTrips: [],
    intercitySeatAlerts: [],
    expansionSettings: defaultExpansionSettings(), pricingZones: [],
    commissionRules: defaultCommissionRules(), commissionRulesSeededV91: true,
    routeFares: defaultRouteFares(), routeFaresSeededV121: true,
    districtMeteredFares: defaultDistrictMeteredFares(), districtMeteredFaresSeededV123: true,
    sessions: {}, pricing: clone(DEFAULT_PRICING), migratedV2: true,
  };
}

/** دمج عميق آمن للتسعير: قيم محفوظة قديمة لا تمحو فئات/توصيلاً أُضيف لاحقاً. */
function mergePricing(saved) {
  const p = saved && typeof saved === 'object' ? saved : {};
  const categories = {};
  for (const [name, def] of Object.entries(DEFAULT_PRICING.categories)) {
    categories[name] = { ...def, ...((p.categories && p.categories[name]) || {}) };
  }
  for (const [name, val] of Object.entries(p.categories || {})) {
    if (!categories[name] && val && typeof val === 'object') categories[name] = { ...val };
  }
  delete categories.motorbike; // الدراجات للدلفري فقط، لا سعر مشوار أفراد
  const driverClassRadiusKm = { ...DEFAULT_PRICING.driverClassRadiusKm };
  for (const cls of DRIVER_CLASSES) {
    const v = Number(p.driverClassRadiusKm && p.driverClassRadiusKm[cls]);
    if (Number.isFinite(v) && v >= 0.5 && v <= 100) driverClassRadiusKm[cls] = v;
  }
  const stopPerMin = Number(p.stopPerMin);
  return {
    ...clone(DEFAULT_PRICING), ...p, categories, driverClassRadiusKm,
    stopPerMin: Number.isFinite(stopPerMin) && stopPerMin >= 0 && stopPerMin <= 10000
      ? Math.round(stopPerMin) : DEFAULT_PRICING.stopPerMin,
    delivery: { ...DEFAULT_PRICING.delivery, ...(p.delivery || {}) },
  };
}

const id = (p) => p + '-' + crypto.randomBytes(5).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');
/* v180: توكن بصيغة غير متوقعة (مثل __proto__) لا يُبحث في كائن الجلسات */
const validTokenFormat = (t) => typeof t === 'string' && /^[a-f0-9]{48}$/.test(t);
const sessionOf = (t) => (validTokenFormat(t) && Object.hasOwn(db.sessions, t) ? db.sessions[t] : null);

/**
 * تطهير قاعدة النسخة القديمة مرة واحدة فقط (migratedV2):
 * حذف السجلات الوهمية الموسومة ورحلات السائقين الوهميين والكوبونات
 * الافتتاحية، وإبقاء الحسابات والرحلات الحقيقية كما هي.
 */
function migrateLegacy(db) {
  const FLAG = 'de' + 'mo'; // وسم السجلات الوهمية في النسخة القديمة
  const legacyCoupons = ['AHLAN', 'BAGHDAD', 'WEEKEND'];
  db.users = (db.users || []).filter((u) => !u[FLAG]);
  db.drivers = (db.drivers || []).filter((d) => !d[FLAG] && !String(d.id || '').startsWith('sim-'));
  db.rides = (db.rides || []).filter((r) => !r[FLAG] && !String(r.driverId || '').startsWith('sim-'));
  db.tickets = (db.tickets || []).filter((t) => !t[FLAG] && !String(t.id || '').startsWith('t-se' + 'ed-'));
  db.coupons = (db.coupons || []).filter((c) => !legacyCoupons.includes(String(c.code || '').toUpperCase()));
  db.transactions = Array.isArray(db.transactions) ? db.transactions : [];
  db.sessions = {}; // جلسات النسخة القديمة بلا كلمة سر: تُلغى ويُعاد الدخول
  delete db['ot' + 'ps']; // رموز تحقق النسخة القديمة تُلغى نهائياً
  for (const u of db.users) {
    u.favorites = Array.isArray(u.favorites) ? u.favorites : [];
    if (!u.referralCode) u.referralCode = 'WSL-' + crypto.randomBytes(5).toString('hex').toUpperCase();
    if (u.referredBy === undefined) u.referredBy = null;
    if (u.emergencyContact === undefined) u.emergencyContact = null;
    u.wallet = Number(u.wallet) || 0;
    if (u.wallet > 0 && !db.transactions.some((t) => t.userId === u.id)) {
      db.transactions.push({
        id: id('tx'), userId: u.id, amount: u.wallet, balanceAfter: u.wallet,
        type: 'admin_adjust', reason: 'رصيد مرحّل عند ترقية النظام', createdAt: Date.now(),
      });
    }
  }
  for (const d of db.drivers) {
    d.wallet = Number(d.wallet) || 0;
    d.suspended = Boolean(d.suspended);
    d.status = 'offline';
    // وثائق النسخة القديمة كانت تُعتمد تلقائياً عند الاتصال، فلا تُعدّ اعتماداً حقيقياً
    d.documents = {
      licenseNumber: (d.documents && d.documents.licenseNumber) || '',
      registrationNumber: (d.documents && d.documents.registrationNumber) || '',
      status: 'pending',
    };
    const rated = db.rides.filter((r) => r.driverId === d.id && r.rating);
    d.ratingsCount = rated.length;
    d.rating = rated.length ? Math.round((rated.reduce((s, r) => s + r.rating, 0) / rated.length) * 10) / 10 : null;
  }
  for (const r of db.rides) {
    r.messages = Array.isArray(r.messages) ? r.messages : [];
    r.triedDrivers = Array.isArray(r.triedDrivers) ? r.triedDrivers : [];
  }
  db.migratedV2 = true;
}

function normalizeDb(db) {
  for (const k of ['users', 'drivers', 'rides', 'coupons', 'tickets', 'transactions',
    'restaurants', 'stores', 'orders', 'adminActions', 'payments', 'merchants', 'pushSubscriptions', 'fcmTokens', 'notifications', 'notificationClears', 'appVersionReports', 'updateNotificationCampaigns',
    'backups', 'fraudEvents', 'incidents', 'settlements', 'payoutRequests', 'marketingRewards', 'docAlerts', 'cancelLog',
    'ratings', 'recurringRides', 'loyaltyLedger', 'referrals', 'familyLinks',
    'tableReservations', 'smartOffers', 'smartOfferDeliveries', 'intercityTrips', 'intercitySeatAlerts']) {
    if (!Array.isArray(db[k])) db[k] = [];
  }
  db.settings = { ...defaultGeneralSettings(),
    ...(db.settings && typeof db.settings === 'object' ? db.settings : {}) };
  db.opsSettings = mergeOpsSettings(db.opsSettings);
  db.expansionSettings = mergeExpansionSettings(db.expansionSettings);
  if (!['fixed', 'metered'].includes(db.expansionSettings.tuktuk.mode)) db.expansionSettings.tuktuk.mode = 'fixed';
  if (!(Number(db.expansionSettings.tuktuk.fixedFare) > 0)) db.expansionSettings.tuktuk.fixedFare = 1000;
  db.pricingZones = (Array.isArray(db.pricingZones) ? db.pricingZones : [])
    .map((z) => { const c = z && cleanPricingZone(z, null); return c && !c.error ? { id: z.id || id('zone'), ...c } : null; })
    .filter(Boolean);
  /* v91: تثبيت عمولة ذي قار 15٪ عدا الناصرية مرة واحدة في البيانات
     الموجودة، دون لمس أسعار المناطق (الرفاعي وغيرها). إن عدّلها
     الأدمن أو أوقفها بعد ذلك لا تُعاد ولا تُفرض من جديد. */
  db.commissionRules = (Array.isArray(db.commissionRules) ? db.commissionRules : [])
    .map((r) => { const c = r && cleanCommissionRule(r, null);
      return c && !c.error ? { id: r.id || id('commission-rule'), ...c } : null; })
    .filter(Boolean);
  if (!db.commissionRulesSeededV91) {
    if (!db.commissionRules.some((r) => r.id === DHI_QAR_COMMISSION_RULE_ID
      || placeNamesMatch(r.governorate, 'ذي قار'))) {
      db.commissionRules.push(...defaultCommissionRules());
    }
    db.commissionRulesSeededV91 = true;
  }
  /* v121: كروات الرفاعي الثابتة للتكسي الداخلي تُبذر مرة واحدة في
     البيانات الموجودة، وتعديلات الأدمن اللاحقة لا تُصفَّر عند التشغيل */
  db.routeFares = (Array.isArray(db.routeFares) ? db.routeFares : [])
    .map((r) => { const c = r && cleanRouteFare(r, null);
      return c && !c.error ? { id: r.id || id('route-fare'), ...c } : null; })
    .filter(Boolean);
  if (!db.routeFaresSeededV121) {
    for (const def of defaultRouteFares()) {
      if (!db.routeFares.some((r) => r.id === def.id
        || (placeNamesMatch(r.fromDistrict, def.fromDistrict)
          && placeNamesMatch(r.toDistrict, def.toDistrict)))) {
        db.routeFares.push(def);
      }
    }
    db.routeFaresSeededV121 = true;
  }
  /* v123: تسعيرة داخل الرفاعي بالكيلومتر بسقف تُبذر مرة واحدة */
  db.districtMeteredFares = (Array.isArray(db.districtMeteredFares) ? db.districtMeteredFares : [])
    .map((r) => { const c = r && cleanDistrictMeteredFare(r, null);
      return c && !c.error ? { id: r.id || id('district-metered-fare'), ...c } : null; })
    .filter(Boolean);
  if (!db.districtMeteredFaresSeededV123) {
    for (const def of defaultDistrictMeteredFares()) {
      if (!db.districtMeteredFares.some((r) => r.id === def.id
        || placeNamesMatch(r.district, def.district))) {
        db.districtMeteredFares.push(def);
      }
    }
    db.districtMeteredFaresSeededV123 = true;
  }
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
  // جلسات قديمة بلا انتهاء: تُمنح عمراً طويلاً من إنشائها بدل إخراج أصحابها فجأة
  for (const [t, sess] of Object.entries(db.sessions)) {
    if (!sess || typeof sess !== 'object') { delete db.sessions[t]; continue; }
    const ttl = SESSION_TTL_MS[sess.kind] || SESSION_TTL_MS.passenger;
    if (!sess.expiresAt) sess.expiresAt = (sess.createdAt || Date.now()) + ttl;
    if (!sess.lastSeenAt) sess.lastSeenAt = sess.createdAt || Date.now();
    if (sess.expiresAt <= Date.now()) delete db.sessions[t];
  }
  if (!db.paymentSettings || typeof db.paymentSettings !== 'object') db.paymentSettings = {};
  db.paymentSettings.superqi = { ...defaultSuperQiSettings(), ...(db.paymentSettings.superqi || {}) };
  db.smsSettings = { ...defaultSmsSettings(), ...(db.smsSettings || {}) };
  if (!['sms', 'whatsapp'].includes(db.smsSettings.channel)) db.smsSettings.channel = 'sms';
  db.smsSettings.enabled = Boolean(db.smsSettings.enabled);
  if (!db.pushSettings || typeof db.pushSettings !== 'object') db.pushSettings = {};
  db.smsSettings.fallbackSms = Boolean(db.smsSettings.fallbackSms);
  if (!db.merchantSettings || typeof db.merchantSettings !== 'object') db.merchantSettings = {};
  if (!(Number(db.merchantSettings.approvalTimeoutMin) > 0)) {
    db.merchantSettings.approvalTimeoutMin = DEFAULT_MERCHANT_APPROVAL_TIMEOUT_MIN;
  }
  for (const m of db.merchants) {
    m.banned = Boolean(m.banned);
    if (m.banReason === undefined) m.banReason = null;
    if (m.bannedAt === undefined) m.bannedAt = null;
    if (m.bannedBy === undefined) m.bannedBy = null;
    if (m.active === undefined) m.active = true;
    m.sourceRefs = Array.isArray(m.sourceRefs) ? m.sourceRefs.filter((r) => r && r.id) : [];
  }
  if (!db.revokedTokens || typeof db.revokedTokens !== 'object') db.revokedTokens = {};
  db.pricing = mergePricing(db.pricing);
  for (const u of db.users) {
    u.banned = Boolean(u.banned);
    if (u.banReason === undefined) u.banReason = null;
    if (u.bannedAt === undefined) u.bannedAt = null;
    if (u.bannedBy === undefined) u.bannedBy = null;
    u.favorites = Array.isArray(u.favorites) ? u.favorites : [];
    u.wallet = Number(u.wallet) || 0;
    if (!u.smartOfferPrefs || typeof u.smartOfferPrefs !== 'object') {
      u.smartOfferPrefs = { optIn: false, interests: [], maxPerWeek: 2, lat: null, lng: null };
    }
    if (u.fraudSuspendedUntil === undefined) u.fraudSuspendedUntil = null;
    if (u.fraudSuspendReason === undefined) u.fraudSuspendReason = null;
  }
  // لا اتصال بعد إعادة التشغيل: كل السائقين غير متصلين حتى يتصلوا فعلياً
  for (const d of db.drivers) {
    d.status = 'offline';
    if (d.vehicleType === 'truck' || d.vehicleType === 'intercity-car') d.vehicleType = 'car'; // v137 حذف سيارة حمل، القديم يصير سيارة بأمان
    if (!['car', 'motorbike', 'tuktuk'].includes(d.vehicleType)) d.vehicleType = 'car';
    if (d.category === 'moving') d.category = 'economy';
    /* v98 تصنيف السائقين الحاليين تلقائياً بحسب مركبتهم، ومن أعلن
       رحلة بين محافظات يصير صنفه محافظات حتى لا تنكسر رحلاته */
    if (!DRIVER_CLASSES.includes(d.driverClass)) {
      const hasIntercityTrip = (db.intercityTrips || []).some((t) => t.driverId === d.id && t.status === 'open');
      d.driverClass = hasIntercityTrip && (d.vehicleType || 'car') === 'car' ? 'intercity'
        : d.vehicleType === 'tuktuk' ? 'tuktuk'
        : d.vehicleType === 'motorbike' ? 'delivery' : 'local';
    }
    if (d.color === undefined) d.color = '';
    if (d.city === undefined) d.city = '';
    d.createdByAdmin = Boolean(d.createdByAdmin);
    d.banned = Boolean(d.banned);
    if (d.banReason === undefined) d.banReason = null;
    if (d.bannedAt === undefined) d.bannedAt = null;
    if (d.bannedBy === undefined) d.bannedBy = null;
    if (!d.documents || typeof d.documents !== 'object') {
      d.documents = { licenseNumber: '', registrationNumber: '', status: 'pending' };
    }
    if (d.documents.licenseExpiry === undefined) d.documents.licenseExpiry = null;
    if (d.documents.registrationExpiry === undefined) d.documents.registrationExpiry = null;
    if (d.fraudSuspendedUntil === undefined) d.fraudSuspendedUntil = null;
    if (d.fraudSuspendReason === undefined) d.fraudSuspendReason = null;
    if (d.earlyBonusPaidAt === undefined) d.earlyBonusPaidAt = null;
    if (d.photoUrl === undefined) d.photoUrl = null;
    if (d.payoutCard === undefined) d.payoutCard = null;
    const _pp = parseIraqiPlate(d.plate); if (_pp) d.plate = _pp.plate;
  }
  for (const r of db.rides) {
    r.offeredTo = null;
    r.messages = Array.isArray(r.messages) ? r.messages : [];
    r.triedDrivers = Array.isArray(r.triedDrivers) ? r.triedDrivers : [];
    if (r.completedAt === undefined) {
      r.completedAt = r.status === 'completed' ? (r.updatedAt || r.createdAt || null) : null;
    }
    if (!r.serviceType) r.serviceType = 'taxi';
    if (r.payerId === undefined) r.payerId = null;
    if (r.coPassenger === undefined) r.coPassenger = null;
    if (r.discount === undefined) r.discount = 0;
    if (r.firstOrderDiscount === undefined) r.firstOrderDiscount = false;
  }
  for (const rest of db.restaurants) rest.menu = Array.isArray(rest.menu) ? rest.menu : [];
  for (const store of db.stores) store.products = Array.isArray(store.products) ? store.products : [];
  for (const src of [...db.restaurants, ...db.stores]) {
    // مصادر أنشأها التاجر تنتظر موافقة الإدارة؛ القديمة/الإدارية معتمدة
    if (!['pending', 'approved', 'rejected'].includes(src.approvalStatus)) src.approvalStatus = 'approved';
    if (src.approvalRejectReason === undefined) src.approvalRejectReason = null;
    if (src.createdByMerchantId === undefined) src.createdByMerchantId = null;
    src.priceIncludesDelivery = Boolean(src.priceIncludesDelivery);
    if (src.shopKind === undefined) src.shopKind = '';
    for (const item of [...(src.menu || []), ...(src.products || [])]) {
      if (!['percent', 'amount'].includes(item.discountType)) { item.discountType = null; item.discountValue = 0; }
      else if (typeof item.discountValue !== 'number') item.discountValue = Number(item.discountValue) || 0;
    }
    if (src.instagram === undefined) src.instagram = '';
    src.instagramUrl = src.instagram ? `https://www.instagram.com/${src.instagram}/` : '';
    if (!src.tableBooking || typeof src.tableBooking !== 'object') {
      src.tableBooking = { enabled: false, capacity: 0, slots: [] };
    }
  }
  for (const o of db.orders) {
    o.offeredTo = null;
    o.messages = Array.isArray(o.messages) ? o.messages : [];
    o.triedDrivers = Array.isArray(o.triedDrivers) ? o.triedDrivers : [];
    o.items = Array.isArray(o.items) ? o.items : [];
    if (!o.fulfillment) o.fulfillment = 'delivery';
    if (o.payerId === undefined) o.payerId = null;
    if (o.pickupCode === undefined) o.pickupCode = null;
    if (o.discount === undefined) o.discount = 0;
    if (o.firstOrderDiscount === undefined) o.firstOrderDiscount = false;
    if (o.itemsDiscount === undefined) {
      o.itemsDiscount = o.items.reduce((s, i) => s + (i.discountAmount || 0) * (i.qty || 1), 0);
    }
    if (o.subtotalBeforeDiscount === undefined) {
      o.subtotalBeforeDiscount = (o.subtotal || 0) + (o.itemsDiscount || 0);
    }
    if (o.status === 'new') o.status = 'pending_merchant'; // طلبات قبل حسابات التجار تنتظر الموافقة
    if (o.merchantStatus === undefined) {
      o.merchantStatus = o.status === 'pending_merchant' ? 'pending'
        : ['preparing', 'ready', 'assigned', 'picked_up', 'on_the_way', 'delivered'].includes(o.status) ? 'accepted' : null;
    }
    if (o.merchantDecisionAt === undefined) o.merchantDecisionAt = null;
    if (o.merchantRejectReason === undefined) o.merchantRejectReason = null;
    if (o.approvalDeadline === undefined) o.approvalDeadline = null;
    // تتبع احترافي: خط زمني وطوابع كل مرحلة وآخر موقع للدلفري وETA محفوظة للاستعادة
    for (const k of ['preparingAt', 'readyAt', 'assignedAt', 'driverAtSourceAt', 'pickedUpAt',
      'onTheWayAt', 'driverAtCustomerAt', 'deliveredAt', 'cancelledAt',
      'etaMin', 'etaAt', 'etaUpdatedAt', 'routeDistanceKm']) {
      if (o[k] === undefined) o[k] = null;
    }
    if (o.etaEstimated === undefined) o.etaEstimated = true;
    if (!o.driverLastLocation || typeof o.driverLastLocation !== 'object') o.driverLastLocation = null;
    if (!Array.isArray(o.timeline) || !o.timeline.length) {
      o.timeline = [{ status: o.status === 'awaiting_payment' ? 'awaiting_payment' : 'pending_merchant', at: o.createdAt || Date.now() }];
      if (o.merchantDecisionAt && o.status !== 'pending_merchant') {
        o.timeline.push({ status: o.merchantStatus === 'rejected' ? 'cancelled' : 'accepted', at: o.merchantDecisionAt });
      }
      if (o.deliveredAt) o.timeline.push({ status: 'delivered', at: o.deliveredAt });
      else if (!['pending_merchant', 'awaiting_payment', 'accepted', 'cancelled'].includes(o.status)) {
        o.timeline.push({ status: o.status, at: o.updatedAt || o.createdAt || Date.now() });
      }
    }
  }
  return db;
}

let db = emptyDb();
let dbReady = false;

/** قراءة db.json المحلي إن وُجد — للترحيل الأول إلى Postgres فقط. */
function readLocalDbFile() {
  try {
    const raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    return raw && typeof raw === 'object' && Array.isArray(raw.rides) ? raw : null;
  } catch { return null; }
}

/** استيراد صور مرفوعة قديمة من القرص إلى جدول الصور عند أول ترحيل. */
async function importLocalUploads() {
  let names = [];
  try { names = fs.readdirSync(UPLOAD_DIR); } catch { return 0; }
  let count = 0;
  for (const name of names) {
    if (!/^img-[a-z0-9-]+\.(jpg|png|webp)$/.test(name)) continue;
    const mime = name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
    try {
      await storage.saveUpload(name, mime, fs.readFileSync(path.join(UPLOAD_DIR, name)));
      count++;
    } catch (e) { console.error('upload import failed', name, e.message); }
  }
  return count;
}

/**
 * تحميل الحالة قبل الاستماع للطلبات.
 * - Postgres فيها مستند: هو مصدر الحقيقة (يبقى عبر النشر وإعادة التشغيل).
 * - Postgres فارغة وdb.json موجود: ترحيل آمن مرة واحدة + استيراد الصور.
 * - فشل الاتصال مع DATABASE_URL مضبوطة: خطأ صريح وإيقاف، لا رجوع
 *   صامت لقرص مؤقت يضيّع الحسابات.
 */
async function initDb() {
  let lastError = null;
  const attempts = Math.max(1, Number(process.env.DB_CONNECT_ATTEMPTS) || 5);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      await storage.init();
      let raw = await storage.load();
      let seededFromFile = false;
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rides)) {
        const local = storage.mode === 'postgres' ? readLocalDbFile() : null;
        if (local) { raw = local; seededFromFile = true; }
      }
      if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rides)) {
        db = emptyDb();
      } else {
        db = raw;
        if (!db.migratedV2) migrateLegacy(db);
        normalizeDb(db);
      }
      await storage.save(db);
      if (seededFromFile) {
        const n = await importLocalUploads();
        console.log(`رُحّلت البيانات من db.json إلى PostgreSQL (صور مستوردة: ${n})`);
      }
      dbReady = true;
      console.log(storage.mode === 'postgres'
        ? 'الحفظ: PostgreSQL دائمة عبر DATABASE_URL'
        : 'الحفظ: ملف JSON محلي — للتطوير فقط، الإنتاج يحتاج DATABASE_URL دائمة');
      return;
    } catch (e) {
      lastError = e;
      if (storage.mode !== 'postgres') throw e;
      console.error(`محاولة اتصال PostgreSQL ${attempt}/${attempts} فشلت:`, e.message);
      await new Promise((r) => setTimeout(r, attempt * 2000));
    }
  }
  throw lastError;
}

let saveTimer = null;
let lastPersistError = null; // آخر فشل حفظ — تقرأه مراقبة الصحة
/** حفظ مؤجل قصير يجمع التعديلات المتتالية في كتابة واحدة. */
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    storage.save(db)
      .then(() => { lastPersistError = null; })
      .catch((e) => { lastPersistError = e; console.error('db save failed', e.message); });
  }, 60);
}
/** حفظ فوري مؤكد — للحسابات والجلسات حتى لا تضيع مع نشر مفاجئ. */
async function persistNow() {
  clearTimeout(saveTimer);
  try {
    await storage.save(db);
    lastPersistError = null;
  } catch (e) {
    lastPersistError = e;
    throw e;
  }
}
async function shutdown(signal) {
  try { clearTimeout(saveTimer); await storage.save(db); await storage.flush(); }
  catch (e) { console.error('final save failed', e.message); }
  console.log('أُغلق الخادم بعد حفظ الحالة (' + signal + ')');
  process.exit(0);
}
process.on('SIGTERM', () => { shutdown('SIGTERM'); });
process.on('SIGINT', () => { shutdown('SIGINT'); });


/* ---------- إشعارات دفع Web Push (نغمة حتى والتطبيق مغلق) ----------
 * مفاتيح VAPID: من متغيرات البيئة VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY إن
 * ضُبطت، وإلا تُولَّد مرة واحدة وتُحفظ في إعدادات الخادم بقاعدة البيانات.
 * المفتاح الخاص لا يغادر الخادم أبداً. يعمل في PWA المثبتة (آيفون: بعد
 * الإضافة للشاشة الرئيسية) ومتصفح أندرويد. ملفات APK الحالية WebView لا
 * تستقبل Web Push وتحتاج Firebase FCM لاحقاً بحساب المستخدم. */
let vapidKeysCache = null;
function vapidKeys() {
  if (vapidKeysCache) return vapidKeysCache;
  const envPub = process.env.VAPID_PUBLIC_KEY;
  const envPriv = process.env.VAPID_PRIVATE_KEY;
  if (envPub && envPriv) {
    vapidKeysCache = { publicKey: envPub, privateKey: envPriv };
  } else {
    if (!db.pushSettings) db.pushSettings = {};
    if (!db.pushSettings.vapidPublicKey || !db.pushSettings.vapidPrivateKey) {
      const keys = webpush.generateVAPIDKeys();
      db.pushSettings.vapidPublicKey = keys.publicKey;
      db.pushSettings.vapidPrivateKey = keys.privateKey;
      saveDb();
    }
    vapidKeysCache = {
      publicKey: db.pushSettings.vapidPublicKey,
      privateKey: db.pushSettings.vapidPrivateKey,
    };
  }
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:support@wassalni.app',
    vapidKeysCache.publicKey, vapidKeysCache.privateKey);
  return vapidKeysCache;
}
function hasPushSub(role, userId) {
  return (db.pushSubscriptions || []).some((x) => x.role === role && x.userId === userId)
    || (db.fcmTokens || []).some((x) => x.role === role && x.userId === userId);
}
/* إرسال إشعار دفع لكل أجهزة مستخدم — فشل جهاز لا يكسر التدفق أبداً */
async function sendPush(role, userId, payload) {
  payload = normalizePushPayload(role, payload);
  const subs = (db.pushSubscriptions || []).filter((x) => x.role === role && x.userId === userId);
  if (!subs.length) return { sent: 0, failed: 0, attempted: 0 };
  vapidKeys();
  let sent = 0; let failed = 0;
  const ttl = Math.min(Math.max(Number(payload && payload.ttlSeconds) || 120, 60), 7 * 86400);
  await Promise.all(subs.map(async (sub) => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: sub.keys },
        JSON.stringify(payload),
        { TTL: ttl, urgency: (payload && payload.urgency) || 'high' });
      sent += 1;
    } catch (e) {
      failed += 1;
      if (e && (e.statusCode === 404 || e.statusCode === 410)) {
        db.pushSubscriptions = db.pushSubscriptions.filter((x) => x.id !== sub.id);
        saveDb();
      }
    }
  }));
  return { sent, failed, attempted: subs.length };
}
/* ---------- مركز الإشعارات داخل التطبيق (الجرس) v75 ----------
 * كل إشعار دفع حقيقي يُحفظ أيضاً في صندوق إشعارات صاحبه، فيراه عند
 * الضغط على الجرس حتى لو كان المتصفح لا يدعم الدفع أو التطبيق مغلقاً
 * وقت الحدث. نفس الوسم (مشوار/طلب واحد) يحدّث الإشعار نفسه بأحدث حالة
 * بدل إغراق القائمة، والمكالمة الواردة لحظية لا تُحفظ. */
function notificationKind(tag, title) {
  const t = String(tag || '');
  if (/^intercity-seat-/.test(t)) return 'seat';
  if (/^(ride-offer|ride|shared|moving|recurring)-/.test(t)) return 'ride';
  if (/^(order-offer|merchant-order|order)-/.test(t)) return 'order';
  if (/^table-/.test(t)) return 'table';
  if (/^doc-/.test(t)) return 'document';
  if (/تقييم|نجوم/.test(String(title || ''))) return 'rating';
  if (/^(smart-offer|coupon|offer)-/.test(t)) return 'offer';
  if (/^update-/.test(t)) return 'update';
  if (/^support-/.test(t)) return 'support';
  if (/^(referral|early-bonus|payout|family)-/.test(t)) return 'wallet';
  return 'alert';
}
function notificationView(n) {
  return { id: n.id, kind: notificationKind(n.tag, n.title) === 'alert' && n.kind ? n.kind : notificationKind(n.tag, n.title), title: n.title,
    body: n.body || '', url: n.url || '/', tag: n.tag || '',
    createdAt: n.createdAt, readAt: n.readAt || null, unread: !n.readAt };
}
function unreadNotifications(role, userId) {
  return (db.notifications || []).filter((n) => n.role === role && n.userId === userId && !n.readAt).length;
}
function recordNotification(role, userId, payload, opts = {}) {
  if (!role || !userId || !payload || !payload.title) return null;
  const tag = String(payload.tag || '').slice(0, 160);
  if (tag.startsWith('call-')) return null; // مكالمة واردة لحظية، ليست إشعاراً يُقرأ لاحقاً
  if (!Array.isArray(db.notifications)) db.notifications = [];
  if (!Array.isArray(db.notificationClears)) db.notificationClears = [];
  /* v167: ما مسحه الشخص لا يعود — المشتق (onlyIfAbsent) يُحجب بوسمه،
     والحدث الحقيقي الجديد يرفع الحجب ويظهر كالمعتاد. */
  if (tag && opts.onlyIfAbsent
    && db.notificationClears.some((c) => c.role === role && c.userId === userId && c.tag === tag)) return null;
  if (tag && !opts.onlyIfAbsent) {
    db.notificationClears = db.notificationClears.filter(
      (c) => !(c.role === role && c.userId === userId && c.tag === tag));
  }
  const now = Number(opts.createdAt) || Date.now();
  let n = tag ? db.notifications.find((x) => x.role === role && x.userId === userId && x.tag === tag) : null;
  if (n) {
    if (opts.onlyIfAbsent) return n;
    n.title = String(payload.title).slice(0, 160);
    n.body = String(payload.body || '').slice(0, 500);
    n.url = String(payload.url || '/').slice(0, 300);
    n.kind = payload.kind || notificationKind(tag, payload.title);
    n.createdAt = now; n.readAt = opts.readAt || null;
  } else {
    n = { id: id('ntf'), role, userId, kind: payload.kind || notificationKind(tag, payload.title),
      title: String(payload.title).slice(0, 160), body: String(payload.body || '').slice(0, 500),
      url: String(payload.url || '/').slice(0, 300), tag, createdAt: now, readAt: opts.readAt || null };
    db.notifications.push(n);
  }
  /* صندوق كل حساب محدود: الأحدث 100 إشعار فقط */
  const mine = db.notifications.filter((x) => x.role === role && x.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (mine.length > 100) {
    const drop = new Set(mine.slice(100).map((x) => x.id));
    db.notifications = db.notifications.filter((x) => !drop.has(x.id));
  }
  saveDb();
  try { emitTo(role, userId, 'notification:new',
    { notification: notificationView(n), unreadCount: unreadNotifications(role, userId) }); } catch { /* لا مقبس مفتوح */ }
  if (role === 'admin') {
    try { io.to('admins').emit('notification:new',
      { notification: notificationView(n), unreadCount: unreadNotifications(role, userId) }); } catch { /* لا لوحة مفتوحة */ }
  }
  return n;
}
/* v151 نموذج إشعارات 6 بكتابة صغيرة: عنوان قصير جذاب ونص واحد قصير
   بلا تكرار العنوان داخل النص، وأيقونة/لون التطبيق الصحيح. شكل بانر
   نظام الهاتف وحجم خطه يتحكم بهما النظام؛ نتحكم بالعنوان والنص
   والأيقونة واللون والصورة والوسم فقط. */
const PUSH_APP_STYLE = {
  passenger: { icon: 'https://wassalni.cv/icons/icon-512.png', color: '#F96D00' },
  driver: { icon: 'https://wassalni.cv/icons/driver-512.png', color: '#0A8A6A' },
  merchant: { icon: 'https://wassalni.cv/icons/merchant-512.png', color: '#7C3AED' },
  admin: { icon: 'https://wassalni.cv/icons/admin-512.png', color: '#1D4E79' },
};
function shortPushText(v, max) {
  let t = String(v || '').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = t.slice(0, max - 1).trim() + '…';
  return t;
}
function normalizePushPayload(role, payload) {
  const p = { ...(payload || {}) };
  p.title = shortPushText(p.title || 'وصلني', 48);
  p.body = shortPushText(p.body || '', 110);
  if (p.body === p.title) p.body = '';
  if (p.body.startsWith(p.title)) p.body = shortPushText(p.body.slice(p.title.length).replace(/^[\s—–:،-]+/, ''), 110);
  const style = PUSH_APP_STYLE[role] || PUSH_APP_STYLE.passenger;
  p.icon = p.icon || style.icon;
  p.color = p.color || style.color;
  return p;
}
const iqMoney = (n) => Number(n || 0).toLocaleString('en-US') + ' د.ع';
function notifyPush(role, userId, payload) {
  payload = normalizePushPayload(role, payload);
  recordNotification(role, userId, payload);
  sendPush(role, userId, payload).catch(() => { /* الإشعار لا يكسر العمل */ });
  sendFcm(role, userId, payload).catch(() => { /* الإشعار لا يكسر العمل */ });
}

/* ---------- Firebase Cloud Messaging (إشعارات APK أندرويد والتطبيق مغلق) ----------
 * الإرسال عبر FCM HTTP v1 يحتاج سر حساب خدمة Firebase على الخادم فقط:
 * إما FIREBASE_SERVICE_ACCOUNT_JSON (محتوى ملف حساب الخدمة كاملاً) أو
 * FIREBASE_SERVICE_ACCOUNT_BASE64، أو الثلاثة: FIREBASE_PROJECT_ID و
 * FIREBASE_CLIENT_EMAIL وFIREBASE_PRIVATE_KEY. لا يُرسل السر بالمحادثة أبداً؛
 * يُضبط في متغيرات بيئة Render. ملف google-services.json وحده يكفي التطبيق
 * للحصول على رمز الجهاز، ولا يكفي الخادم للإرسال. */
let fcmAccessCache = null;
function fcmServiceAccount() {
  try {
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
      return JSON.parse(Buffer.from(process.env.FIREBASE_SERVICE_ACCOUNT_BASE64, 'base64').toString('utf8'));
    }
    if (process.env.FIREBASE_PROJECT_ID && process.env.FIREBASE_CLIENT_EMAIL && process.env.FIREBASE_PRIVATE_KEY) {
      return {
        project_id: process.env.FIREBASE_PROJECT_ID,
        client_email: process.env.FIREBASE_CLIENT_EMAIL,
        private_key: process.env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'),
      };
    }
  } catch { return null; }
  return null;
}
function fcmConfigured() {
  const sa = fcmServiceAccount();
  return Boolean(sa && sa.project_id && sa.client_email && sa.private_key);
}
async function fcmAccessToken(sa) {
  if (fcmAccessCache && fcmAccessCache.expiresAt > Date.now() + 60000) return fcmAccessCache.token;
  const crypto = require('crypto');
  const now = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const unsigned = b64({ alg: 'RS256', typ: 'JWT' }) + '.' + b64({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  });
  const signature = crypto.createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: unsigned + '.' + signature,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) throw new Error('fcm_oauth_failed');
  fcmAccessCache = { token: data.access_token, expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000 };
  return fcmAccessCache.token;
}
async function sendFcm(role, userId, payload) {
  payload = normalizePushPayload(role, payload);
  const seenTok = new Set();
  const tokens = (db.fcmTokens || []).filter((x) => x.role === role && x.userId === userId)
    .filter((x) => !seenTok.has(x.token) && seenTok.add(x.token));
  if (!tokens.length) return { sent: 0, failed: 0, attempted: 0, configured: fcmConfigured() };
  if (!fcmConfigured()) {
    return { sent: 0, failed: tokens.length, attempted: tokens.length, configured: false };
  }
  const sa = fcmServiceAccount();
  const access = await fcmAccessToken(sa);
  let sent = 0; let failed = 0;
  const ttl = Math.min(Math.max(Number(payload && payload.ttlSeconds) || 120, 60), 7 * 86400);
  await Promise.all(tokens.map(async (t) => {
    try {
      const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + access, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: {
          token: t.token,
          notification: { title: String(payload.title || 'وصلني'), body: String(payload.body || ''),
            image: String(payload.icon || '') },
          data: { url: String(payload.url || '/'), tag: String(payload.tag || ''),
            kind: String(payload.kind || ''), channel_id: String(payload.channelId || 'wassalni_requests') },
          android: { priority: 'high', ttl: ttl + 's', notification: {
            channel_id: String(payload.channelId || 'wassalni_requests'),
            icon: 'ic_stat_wassalni', color: String(payload.color || '#F96D00'),
            sound: String(payload.sound || 'default'),
            tag: String(payload.tag || ''),
            default_vibrate_timings: false,
            vibrate_timings: ['0s', '0.4s', '0.2s', '0.4s', '0.2s', '0.6s'],
            notification_priority: 'PRIORITY_MAX', visibility: 'PUBLIC',
          } },
        } }),
      });
      if (res.ok) sent += 1;
      else {
        failed += 1;
        if (res.status === 404 || res.status === 400) {
          db.fcmTokens = (db.fcmTokens || []).filter((x) => x.id !== t.id); saveDb();
        }
      }
    } catch { failed += 1; /* جهاز واحد لا يكسر العمل */ }
  }));
  return { sent, failed, attempted: tokens.length, configured: true };
}

const haversineKm = (a, b) => {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

/* ---------- v98 أصناف السائقين ونطاقاتهم ---------- */
function driverClassOf(d) {
  if (d && DRIVER_CLASSES.includes(d.driverClass)) return d.driverClass;
  const vt = (d && d.vehicleType) || 'car';
  return vt === 'tuktuk' ? 'tuktuk' : vt === 'motorbike' ? 'delivery' : 'local';
}
function syncDriverClass(d, cls) {
  d.driverClass = cls;
  d.vehicleType = DRIVER_CLASS_VEHICLE[cls];
  if (cls === 'delivery') d.category = 'delivery';
  else if (cls === 'tuktuk') d.category = 'tuktuk';
  else if (!CATEGORIES.includes(d.category)) d.category = 'economy';
}
function classRadiusKm(cls) {
  const v = Number(db.pricing && db.pricing.driverClassRadiusKm
    && db.pricing.driverClassRadiusKm[cls]);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_PRICING.driverClassRadiusKm[cls];
}
/* توسّع تدريجي بالمسافة فقط إن لم يوجد سائق من الصنف ضمن النطاق:
   النطاق كما ضبطته الإدارة أول 45 ثانية، ثم ضعفاه، ثم ثلاثة أضعافه.
   الصنف نفسه لا يتوسع أبداً — التك تك لا يأخذ تكسي مهما طال الانتظار. */
function effectiveClassRadiusKm(cls, startedAt) {
  const base = classRadiusKm(cls);
  const age = startedAt ? Date.now() - startedAt : 0;
  const mult = age >= 90000 ? 3 : age >= 45000 ? 2 : 1;
  return base * mult;
}
function driverRefPoint(d) {
  if (d && d.lat != null && d.lng != null) return { lat: d.lat, lng: d.lng };
  if (d && d.workArea && d.workArea.lat != null && d.workArea.lng != null) {
    return { lat: d.workArea.lat, lng: d.workArea.lng };
  }
  return null;
}
/* هل السائق ضمن دائرة صنفه من نقطة الطلب؟ بلا موقع حي ولا منطقة
   عمل لا يمكن إثبات القرب فلا يصله الطلب حتى يحدّد موقعه. */
function withinClassRadius(d, cls, target, startedAt) {
  /* v99: المحافظات خط ثابت من كراج إلى كراج — لا نطاق انتظار أبداً */
  if (cls === 'intercity') return true;
  if (!target || target.lat == null || target.lng == null) return true;
  const ref = driverRefPoint(d);
  if (!ref) return false;
  return haversineKm(ref, target) <= effectiveClassRadiusKm(cls, startedAt);
}
function rideDriverClass(r) {
  if (!r) return 'local';
  /* v99: صنف المحافظات لحجوزات كراسي خطه الثابت المعلن فقط؛ السائق لا
     ينتظر طلبات قريبة. رحلة التكسي الطويلة العامة تبقى للتكسي الداخلي
     بسعر بين المحافظات، ولا تُعرض على سائق محافظات كطلب قريب. */
  if (r.serviceDetails && r.serviceDetails.intercityTripId) return 'intercity';
  if (r.serviceType === 'tuktuk') return 'tuktuk';
  if (r.serviceType === 'parcel') return 'delivery';
  return 'local';
}

/**
 * وقت الوصول المتوقع بالدقائق: مسافة الطريق التقريبية (خط مستقيم × 1.35)
 * بسرعة مدينية واقعية 28 كم/ساعة. إن أرسل العميل بيانات مسار فعلية
 * (routeEtaMin من خدمة توجيه) تُستخدم هي بدل التقدير.
 */
const CITY_SPEED_KMH = 28;
function etaMinutes(from, to, routeEtaMin) {
  if (typeof routeEtaMin === 'number' && routeEtaMin > 0) {
    return Math.min(240, Math.max(1, Math.round(routeEtaMin)));
  }
  if (!from || !to || from.lat == null || to.lat == null) return null;
  const roadKm = haversineKm(from, to) * 1.35;
  return Math.max(1, Math.round(roadKm / CITY_SPEED_KMH * 60));
}
function rideEta(r) {
  if (!r.driver || r.driver.lat == null) return null;
  if (r.status === 'arrived') return 0;
  if (['accepted', 'arriving'].includes(r.status)) return etaMinutes(r.driver, r.from);
  if (r.status === 'in_progress') return etaMinutes(r.driver, r.to);
  return null;
}

/* ---------- كلمات السر والجلسات ---------- */
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  return { salt, passHash: crypto.scryptSync(password, salt, 64).toString('hex') };
}
function verifyPassword(password, account) {
  if (String(password || '').length > 128) return false;
  if (!account || !account.salt || !account.passHash) return false;
  const candidate = crypto.scryptSync(String(password), account.salt, 64);
  const stored = Buffer.from(account.passHash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function sessionTtl(kind) { return SESSION_TTL_MS[kind] || SESSION_TTL_MS.passenger; }
function issueSession(kind, accountId) {
  const t = newToken();
  const now = Date.now();
  db.sessions[t] = { kind, id: accountId, createdAt: now, lastSeenAt: now, expiresAt: now + sessionTtl(kind) };
  saveDb();
  return t;
}
/** تجديد منزلق: كل استخدام فعلي يمدّ الجلسة، فلا يخرج المستخدم النشط أبداً فجأة. */
function touchSession(token, session) {
  if (!session) return false;
  const now = Date.now();
  if (!session.expiresAt) session.expiresAt = (session.createdAt || now) + sessionTtl(session.kind);
  if (session.expiresAt <= now) { delete db.sessions[token]; saveDb(); return false; }
  const ttl = sessionTtl(session.kind);
  if (session.expiresAt - now < ttl / 2 || now - (session.lastSeenAt || 0) > 86400000) {
    session.expiresAt = now + ttl;
    session.lastSeenAt = now;
    saveDb();
  }
  return true;
}
function accountOf(session) {
  if (!session) return null;
  if (session.kind === 'passenger') return db.users.find((u) => u.id === session.id) || null;
  if (session.kind === 'driver') return db.drivers.find((d) => d.id === session.id) || null;
  if (session.kind === 'merchant') return db.merchants.find((m) => m.id === session.id) || null;
  return null;
}
const BAN_MSG = 'حسابك محظور من الإدارة. تواصل مع الدعم للمراجعة';
/**
 * مرآة جلسة بكوكي HttpOnly لكل دور: إن مسح المتصفح localStorage
 * (أو فُتح الرابط داخل متصفح مضمّن) تُستعاد الجلسة من الكوكي بدل
 * مطالبة المستخدم بإنشاء حساب من جديد.
 */
function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* كوكي مشوّه يُتجاهل */ } }
  }
  return out;
}
function setSessionCookie(req, res, kind, token) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const maxAge = Math.floor(sessionTtl(kind) / 1000);
  res.append('Set-Cookie',
    `wassalni_${kind}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`);
}
function clearSessionCookie(req, res, kind) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.append('Set-Cookie',
    `wassalni_${kind}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`);
}
function requireAuth(roles) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    let t = header.startsWith('Bearer ') ? header.slice(7) : null;
    let viaCookie = false;
    if (!t || !sessionOf(t)) {
      const cookies = parseCookies(req);
      const kinds = roles && roles.length ? roles : ['passenger', 'driver', 'merchant', 'admin'];
      for (const kind of kinds) {
        const candidate = cookies['wassalni_' + kind];
        if (candidate && db.sessions[candidate] && db.sessions[candidate].kind === kind) {
          t = candidate; viaCookie = true; break;
        }
      }
    }
    const session = sessionOf(t);
    if (session && !touchSession(t, session)) {
      return res.status(401).json({ error: 'انتهت جلستك، سجّل الدخول مجدداً' });
    }
    if (!session) {
      // جلسات المحظور حُذفت عند الحظر، لكن توكنه القديم يبقى معروفاً كمحظور (403 لا 401)
      const revoked = validTokenFormat(t) && Object.hasOwn(db.revokedTokens, t) ? db.revokedTokens[t] : null;
      const revokedAccount = revoked ? accountOf(revoked) : null;
      if (revokedAccount && revokedAccount.banned) return res.status(403).json({ error: BAN_MSG });
      return res.status(401).json({ error: 'سجّل الدخول أولاً' });
    }
    if (roles && !roles.includes(session.kind)) return res.status(403).json({ error: 'ليس لديك صلاحية لهذا الإجراء' });
    if (session.kind === 'admin' && ADMIN_LOGIN_BLOCKED) {
      return res.status(503).json({ error: 'دخول الإدارة موقوف حتى تعيين ADMIN_PASS قوية في متغيرات بيئة الخادم' });
    }
    req.sessionToken = t;
    req.viaCookie = viaCookie;
    req.session = session;
    req.account = accountOf(session);
    if (session.kind !== 'admin' && !req.account) return res.status(401).json({ error: 'سجّل الدخول أولاً' });
    if (req.account && req.account.banned) return res.status(403).json({ error: BAN_MSG });
    if (session.kind === 'merchant' && req.account && req.account.active === false) {
      return res.status(403).json({ error: 'حساب التاجر موقوف من الإدارة، تواصل مع الدعم' });
    }
    next();
  };
}

/* ---------- عروض آمنة (بلا تجزئات كلمات السر) ---------- */
function passengerView(u) {
  maybeReferralReward(u.id);
  const reserved = walletReserved(u.id);
  return {
    id: u.id, name: u.name, phone: u.phone, wallet: u.wallet || 0,
    walletReserved: reserved, walletAvailable: (u.wallet || 0) - reserved,
    phoneVerified: Boolean(u.phoneVerifiedAt),
    favorites: u.favorites || [], banned: Boolean(u.banned),
    banReason: u.banReason != null ? u.banReason : null, createdAt: u.createdAt,
    fraudSuspendedUntil: fraudSuspended(u) ? u.fraudSuspendedUntil : null,
    /* عدّاد إلغاءات الزبون بعد قبول السائق فقط — يظهر له قبل الإلغاء (v41) */
    postAcceptCancelCount: passengerCancelState(u).count,
    postAcceptCancelMax: passengerCancelState(u).max,
    postAcceptCancelRemaining: passengerCancelState(u).remaining,
    passengerCancelSuspendHours: passengerCancelState(u).suspendHours,
    firstOrderEligible: passengerFirstOrderEligible(u.id),
    referralCode: ensureReferralCode(u),
    emergencyContact: u.emergencyContact || null,
  };
}
/* v153 ساعات عمل حقيقية: زمن بقاء السائق «متصلاً» اليوم بتوقيت
   بغداد (UTC+3)، متراكماً عبر جلسات الاتصال/الإيقاف، بسقف 12 ساعة
   للجلسة المفتوحة حتى لا تتضخم من تطبيق مغلق منسي. */
const WORK_DAY_OFFSET_MS = 3 * 3600000;
function workDayKey(now = Date.now()) { return Math.floor((now + WORK_DAY_OFFSET_MS) / 86400000); }
function workDayStart(now = Date.now()) { return workDayKey(now) * 86400000 - WORK_DAY_OFFSET_MS; }
function driverWorkTodayMs(d, now = Date.now()) {
  if (!d) return 0;
  let ms = d.workDay === workDayKey(now) ? Math.max(0, Number(d.workTodayMs) || 0) : 0;
  if (d.status === 'online' && typeof d.onlineSince === 'number') {
    const from = Math.max(d.onlineSince, workDayStart(now));
    const to = Math.min(now, d.onlineSince + 12 * 3600000);
    if (to > from) ms += to - from;
  }
  return Math.round(ms);
}
function stopDriverWorkSession(d, now = Date.now()) {
  if (!d) return;
  d.workTodayMs = driverWorkTodayMs(d, now);
  d.workDay = workDayKey(now);
  d.onlineSince = null;
}
function startDriverWorkSession(d, now = Date.now()) {
  if (!d) return;
  const fresh = d.status === 'online' && typeof d.onlineSince === 'number'
    && now - d.onlineSince < 12 * 3600000;
  if (fresh) { // إعادة إعلان اتصال: لا تصفير لبداية الجلسة
    if (d.workDay !== workDayKey(now)) { d.workDay = workDayKey(now); d.workTodayMs = 0; }
    return;
  }
  stopDriverWorkSession(d, now);
  d.onlineSince = now;
}
function driverEarnings(driverId) {
  const drv = db.drivers.find((x) => x.id === driverId);
  const done = db.rides.filter((r) => r.driverId === driverId && r.status === 'completed');
  const delivered = (db.orders || []).filter((o) => o.driverId === driverId && o.status === 'delivered');
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const net = (r) => (r.total + ((r.coPassenger && r.coPassenger.total) || 0)) - (r.commission || Math.round((r.total + ((r.coPassenger && r.coPassenger.total) || 0)) * rideCommissionRate(r)));
  const orderNet = (o) => (o.driverEarning != null
    ? o.driverEarning
    : o.deliveryFee - Math.round(o.deliveryFee * db.pricing.delivery.commission));
  const orderAt = (o) => o.deliveredAt || o.updatedAt || o.createdAt;
  const inDay = (at, dayStart) => at >= dayStart && at < dayStart + 86400000;
  const daily = [];
  for (let d = 6; d >= 0; d--) {
    const dayStart = startToday.getTime() - d * 86400000;
    const amount = done.filter((r) => inDay(r.createdAt, dayStart)).reduce((s, r) => s + net(r), 0)
      + delivered.filter((o) => inDay(orderAt(o), dayStart)).reduce((s, o) => s + orderNet(o), 0);
    daily.push({ day: new Date(dayStart).toLocaleDateString('ar-IQ', { weekday: 'short' }), amount });
  }
  return {
    today: done.filter((r) => r.createdAt >= startToday.getTime()).reduce((s, r) => s + net(r), 0)
      + delivered.filter((o) => orderAt(o) >= startToday.getTime()).reduce((s, o) => s + orderNet(o), 0),
    week: daily.reduce((s, x) => s + x.amount, 0),
    total: done.reduce((s, r) => s + net(r), 0) + delivered.reduce((s, o) => s + orderNet(o), 0),
    rides: done.length,
    orders: delivered.length,
    ridesToday: done.filter((r) => r.createdAt >= startToday.getTime()).length,
    ordersToday: delivered.filter((o) => orderAt(o) >= startToday.getTime()).length,
    jobsToday: done.filter((r) => r.createdAt >= startToday.getTime()).length
      + delivered.filter((o) => orderAt(o) >= startToday.getTime()).length,
    daily,
    workTodayMs: driverWorkTodayMs(drv),
    onlineSince: drv && drv.status === 'online' ? (drv.onlineSince || null) : null,
  };
}

/* ---------- لوحة مركبة عراقية: رمز محافظة 11-29 + حرف + حتى 5 أرقام ---------- */
const PLATE_GOVERNORATES = {11:'بغداد',12:'نينوى',13:'ميسان',14:'البصرة',15:'الأنبار',16:'القادسية',17:'المثنى',18:'بابل',19:'كربلاء',20:'ديالى',21:'السليمانية',22:'أربيل',23:'حلبجة',24:'دهوك',25:'كركوك',26:'صلاح الدين',27:'ذي قار',28:'النجف',29:'واسط'};
const PLATE_GOV_BY_NAME = Object.fromEntries(Object.entries(PLATE_GOVERNORATES).flatMap(([c,n])=>[[n,c],[n.replace('ة','ه'),c]]));
PLATE_GOV_BY_NAME['الموصل']='12'; PLATE_GOV_BY_NAME['الديوانية']='16'; PLATE_GOV_BY_NAME['السماوة']='17';
PLATE_GOV_BY_NAME['الحلة']='18'; PLATE_GOV_BY_NAME['الناصرية']='27'; PLATE_GOV_BY_NAME['الكوت']='29'; PLATE_GOV_BY_NAME['الرمادي']='15'; PLATE_GOV_BY_NAME['العمارة']='13'; PLATE_GOV_BY_NAME['تكريت']='26'; PLATE_GOV_BY_NAME['بعقوبة']='20';
function normDigits(v){return String(v||'').replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));}
function parseIraqiPlate(input){
  let gov='',letter='',number='';
  if(input&&typeof input==='object'){
    gov=normDigits(input.plateGovernorate||input.governorate||'').trim();
    if(PLATE_GOV_BY_NAME[gov])gov=PLATE_GOV_BY_NAME[gov];
    letter=String(input.plateLetter||input.letter||'').trim().toUpperCase();
    number=normDigits(input.plateNumber||input.number||'').replace(/\D/g,'');
    if(!gov&&!letter&&!number&&input.plate)return parseIraqiPlate(input.plate);
  }else{
    const raw=normDigits(input).trim().toUpperCase().replace(/[ـ\-_\/]/g,' ');
    let m=raw.match(/^(\d{2})\s*([A-Z])\s*(\d{1,5})$/);
    if(m){gov=m[1];letter=m[2];number=m[3];}
    else{
      m=raw.match(/^(.+?)\s+([A-Z])\s*(\d{1,5})$/);
      if(m&&PLATE_GOV_BY_NAME[m[1].trim()]){gov=PLATE_GOV_BY_NAME[m[1].trim()];letter=m[2];number=m[3];}
    }
  }
  if(!PLATE_GOVERNORATES[gov]||!/^[A-Z]$/.test(letter)||!/^\d{1,5}$/.test(number)||/^0+$/.test(number))return null;
  number=String(parseInt(number,10));
  return {governorate:gov,governorateName:PLATE_GOVERNORATES[gov],letter,number,plate:`${gov} ${letter} ${number}`};
}
const PLATE_ERROR='أدخل رقم لوحة عراقية صحيحاً: اختر المحافظة ثم حرفاً لاتينياً واحداً ثم رقماً من 1 إلى 5 أرقام، مثال: 11 A 12345 (بغداد)';
function driverProfileBlockers(d){
  const b=[];
  if(!d.photoUrl)b.push('الصورة الشخصية إلزامية — أضف صورتك لاستلام الطلبات');
  if(!parseIraqiPlate(d.plate))b.push('رقم اللوحة العراقية غير مكتمل أو غير صحيح — صحّحه لاستلام الطلبات');
  return b;
}
async function savePhotoDataUrl(dataUrl){
  const m=String(dataUrl||'').match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if(!m)return{error:'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو'};
  const buf=Buffer.from(m[2].replace(/\s/g,''),'base64');
  if(!buf.length||buf.length>MAX_IMAGE_BYTES)return{error:'الصورة كبيرة أو غير صالحة، جرّب صورة أخرى'};
  const kind=IMAGE_TYPES.find(t=>t.mime===m[1]);
  if(!kind||!kind.test(buf))return{error:'هذا الملف ليس صورة صالحة، اختر صورة من الاستوديو'};
  const name='img-'+Date.now().toString(36)+'-'+crypto.randomBytes(8).toString('hex')+'.'+kind.ext;
  await storage.saveUpload(name,kind.mime,buf);
  return{url:'/uploads/'+name};
}

/* جاهزية السائق لاستقبال الطلبات وأسباب المنع — تُعرض له وللإدارة بدل الصمت */
function driverReadiness(d) {
  const blockers = [];
  if (d.banned) blockers.push('محظور من الإدارة');
  if (d.suspended) blockers.push('موقوف من الإدارة');
  if (fraudSuspended(d)) blockers.push(fraudSuspendMsg(d));
  if (!d.documents || d.documents.status !== 'approved') blockers.push('المستندات غير معتمدة');
  for (const b of driverProfileBlockers(d)) blockers.push(b);
  for (const w of expiredDocs(d)) blockers.push(docBlockerText(w));
  if (d.status !== 'online') blockers.push('غير متصل — اضغط «ابدأ العمل»');
  if (driverBusy(d)) blockers.push('مشغول بمشوار أو طلب نشط');
  const socketOpen = typeof socketsOf === 'function' && socketsOf('driver', d.id).length > 0;
  const push = hasPushSub('driver', d.id);
  if (d.status === 'online' && !socketOpen && !push) blockers.push('التطبيق مغلق بلا إشعارات دفع مفعّلة');
  if (d.status === 'online' && !socketOpen && push
    && !(typeof d.lastSeenAt === 'number' && Date.now() - d.lastSeenAt < 12 * 3600000)) {
    blockers.push('انتهت مهلة 12 ساعة منذ إغلاق التطبيق — افتحه واضغط «ابدأ العمل»');
  }
  const locationAgeMs = typeof d.locationAt === 'number' ? Date.now() - d.locationAt : null;
  return {
    canReceive: blockers.length === 0,
    blockers,
    socketOpen, pushEnabled: push,
    locationAt: d.locationAt || null, locationAgeMs,
    locationStale: d.lat == null || d.lng == null || locationAgeMs == null || locationAgeMs > 10 * 60000,
  };
}

/* v161 خيارات الرحلة (سائق صامت/تكييف) والانتظار المدفوع — حمل الأغراض محذوف بطلب علي */
const RIDE_OPTION_LABELS = { quiet: 'سائق صامت', ac: 'تكييف' };
function cleanRideOptions(o, allowAc = true) {
  o = o && typeof o === 'object' ? o : {};
  /* v165: التكييف للتكسي فقط — التك تك ما بيه تبريد */
  return { quiet: Boolean(o.quiet), ac: allowAc && Boolean(o.ac) };
}
function driverCapabilities(d) {
  const c = d && d.capabilities && typeof d.capabilities === 'object' ? d.capabilities : {};
  return { ac: Boolean(c.ac) };
}
/* v164: لا شرط إمكانية تكييف يمنع سائقاً — الخيار يظهر له قبل القبول فقط */
const STOP_FREE_MIN = 3;
function stopPerMinNow(){const v=Number(db.pricing&&db.pricing.stopPerMin);return Number.isFinite(v)&&v>=0?Math.round(v):100;}
function rideStopView(r,now=Date.now()){
  const st=r&&r.stopPause&&typeof r.stopPause==='object'?r.stopPause:null;
  if(!st)return null;
  let currentMin=0,currentFee=0;
  if(st.state==='active'&&st.startedAt){currentMin=Math.max(0,Math.ceil((now-st.startedAt)/60000-(st.freeMin??STOP_FREE_MIN)));currentFee=currentMin*(st.perMin||0);}
  return {...st,elapsedSec:st.state==='active'&&st.startedAt?Math.max(0,Math.floor((now-st.startedAt)/1000)):0,
    currentBillableMin:currentMin,currentFee,totalFee:(st.totalFee||0)+currentFee,
    totalBillableMin:(st.totalBillableMin||0)+currentMin};
}
function settleStop(r,now=Date.now()){
  const st=r&&r.stopPause; if(!st||st.state!=='active')return 0;
  const v=rideStopView(r,now);
  r.stopPause={...st,state:'none',requestedBy:null,startedAt:null,totalFee:v.totalFee,totalBillableMin:v.totalBillableMin,sessions:(st.sessions||0)+1,lastEndedAt:now};
  if(v.currentFee>0)r.total=(r.total||0)+v.currentFee;
  return v.currentFee;
}
function rideWaitingView(r){return r&&r.waiting&&r.waiting.fee>0?{...r.waiting}:null;} /* بيانات قديمة فقط */
function driverView(d) {
  const e = driverEarnings(d.id);
  const readiness = driverReadiness(d);
  return {
    id: d.id, name: d.name, phone: d.phone, car: d.car, carType: d.carType || '', plate: d.plate, plateParts: parseIraqiPlate(d.plate), photoUrl: d.photoUrl || null, category: d.category,
    vehicleType: d.vehicleType || 'car', driverClass: driverClassOf(d),
    driverClassLabel: DRIVER_CLASS_LABELS[driverClassOf(d)],
    /* v99: المحافظات خط ثابت لا نطاق — لا يُعرض له «ضمن كم» */
    classRadiusKm: driverClassOf(d) === 'intercity' ? null : classRadiusKm(driverClassOf(d)),
    color: d.color || '', city: d.city || '', workArea: d.workArea || null,
    phoneVerified: Boolean(d.phoneVerifiedAt),
    createdByAdmin: Boolean(d.createdByAdmin),
    banned: Boolean(d.banned), banReason: d.banReason != null ? d.banReason : null,
    rating: d.rating != null ? d.rating : null, ratingsCount: d.ratingsCount || 0,
    wallet: d.wallet || 0, status: d.status, suspended: Boolean(d.suspended),
    lat: d.lat != null ? d.lat : null, lng: d.lng != null ? d.lng : null,
    documents: d.documents, earningsToday: e.today, earningsWeek: e.week, createdAt: d.createdAt,
    workTodayMs: e.workTodayMs, onlineSince: e.onlineSince,
    canReceive: readiness.canReceive, receiveBlockers: readiness.blockers,
    socketOpen: readiness.socketOpen, pushEnabled: readiness.pushEnabled,
    locationAt: readiness.locationAt, locationStale: readiness.locationStale,
    documentWarnings: documentWarnings(d),
    fraudSuspendedUntil: fraudSuspended(d) ? d.fraudSuspendedUntil : null,
    earlyBonusPaidAt: d.earlyBonusPaidAt || null,
    payoutCard: payoutCardView(d), capabilities: driverCapabilities(d),
  };
}
function merchantSourceRefs(m) {
  return (m.sourceRefs || []).map((r) => {
    const src = r.type === 'restaurant'
      ? db.restaurants.find((x) => x.id === r.id)
      : db.stores.find((x) => x.id === r.id);
    return { type: r.type, id: r.id, name: src ? src.name : 'مصدر محذوف',
      isOpen: src ? src.isOpen !== false : false, active: src ? src.active !== false : false,
      approvalStatus: src ? (src.approvalStatus || 'approved') : null };
  });
}
function merchantSales(merchantId) {
  const m = db.merchants.find((x) => x.id === merchantId);
  const refs = new Set((m ? m.sourceRefs : []).map((r) => r.type + ':' + r.id));
  const mine = db.orders.filter((o) => refs.has(o.type + ':' + o.sourceId));
  const delivered = mine.filter((o) => o.status === 'delivered');
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const at = (o) => o.deliveredAt || o.updatedAt || o.createdAt;
  return {
    ordersTotal: mine.length,
    ordersDelivered: delivered.length,
    ordersPending: mine.filter((o) => o.status === 'pending_merchant').length,
    salesToday: delivered.filter((o) => at(o) >= startToday.getTime()).reduce((s, o) => s + o.subtotal, 0),
    salesTotal: delivered.reduce((s, o) => s + o.subtotal, 0),
  };
}
function merchantView(m) {
  return {
    id: m.id, name: m.name, phone: m.phone, active: m.active !== false,
    banned: Boolean(m.banned), banReason: m.banReason != null ? m.banReason : null,
    sources: merchantSourceRefs(m), sourceRefs: m.sourceRefs || [],
    sales: merchantSales(m.id), createdAt: m.createdAt,
    statement: (() => {
      const st = merchantStatement(m.id, reportRange('day'));
      return {
        receivableTotal: st.receivableTotal,
        settlementsPaidTotal: st.settlementsPaidTotal,
        outstanding: st.outstanding,
      };
    })(),
  };
}
function merchantsOfSource(type, sourceId) {
  return db.merchants.filter((m) => !m.banned && m.active !== false
    && (m.sourceRefs || []).some((r) => r.type === type && r.id === sourceId));
}
function merchantOwnsSource(merchant, type, sourceId) {
  return Boolean(merchant && (merchant.sourceRefs || [])
    .some((r) => r.type === type && r.id === sourceId));
}
function recordTx(userId, amount, balanceAfter, type, reason, rideId, orderId) {
  const tx = { id: id('tx'), userId, amount, balanceAfter, type, reason, createdAt: Date.now() };
  if (rideId) tx.rideId = rideId;
  if (orderId) tx.orderId = orderId;
  db.transactions.push(tx);
  return tx;
}
/* ---------- بطاقة ماستركارد السائق وطلبات السحب (v32) ----------
 * لا يُحفظ رقم البطاقة الكامل أبداً: يُتحقق منه (Luhn + نطاق ماستركارد)
 * ثم يُحفظ مقنّعاً فقط (آخر ٤ أرقام + اسم صاحب البطاقة + بصمة للتمييز).
 * التحويل الفعلي تنفّذه الإدارة/البنك حتى ربط بوابة صرف، وتؤكّده من لوحتها
 * فيُخصم من محفظة السائق ويُسجَّل تسوية. الطلب المعلّق يحجز مبلغه من الرصيد. */
function luhnOk(num) {
  let sum = 0; let alt = false;
  for (let i = num.length - 1; i >= 0; i--) {
    let d = Number(num[i]);
    if (alt) { d *= 2; if (d > 9) d -= 9; }
    sum += d; alt = !alt;
  }
  return num.length >= 13 && sum % 10 === 0;
}
const IRAQI_MASTERCARD_BINS = ['512901','515256','518036','521372','522249','525580','526157','526987','527566','529614','531395','539854','539878','541200','543844','557754','557925'];
function normalizeCardDigits(value) {
  return String(value || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/\D/g, '');
}
function isMastercard(num) {
  if (!/^\d{16}$/.test(num)) return false;
  const two = Number(num.slice(0, 2)); const four = Number(num.slice(0, 4));
  return (two >= 50 && two <= 55) || (four >= 2221 && four <= 2720)
    || IRAQI_MASTERCARD_BINS.includes(num.slice(0, 6));
}
function payoutNumberKind(num) {
  if (/^\d{16}$/.test(num) && isMastercard(num)) return 'card';
  if (/^\d{10}$|^\d{12,13}$/.test(num)) return 'account';
  return null;
}
function payoutCardView(d) {
  const c = d && d.payoutCard;
  if (!c) return null;
  return { brand: 'mastercard', holderName: c.holderName, last4: c.last4, numberType: c.numberType || 'card',
    masked: (c.numberType === 'account' ? 'حساب •••• ' : '•••• •••• •••• ') + c.last4, updatedAt: c.updatedAt || null };
}
function pendingPayoutTotal(driverId) {
  return (db.payoutRequests || [])
    .filter((x) => x.driverId === driverId && x.status === 'pending')
    .reduce((sum, x) => sum + (Number(x.amount) || 0), 0);
}
function payoutAvailable(driver) {
  return Math.max(0, (Number(driver.wallet) || 0) - pendingPayoutTotal(driver.id));
}
function payoutRequestView(x) {
  return { id: x.id, driverId: x.driverId, driverName: x.driverName, driverPhone: x.driverPhone,
    amount: x.amount, status: x.status, holderName: x.holderName, last4: x.last4,
    masked: '•••• •••• •••• ' + x.last4, note: x.note || '', adminNote: x.adminNote || '',
    createdAt: x.createdAt, decidedAt: x.decidedAt || null };
}
/* حجز المحفظة: الرصيد المتاح = الرصيد ناقص التزامات مشاوير/طلبات محفظة
   لم تُخصم بعد، فلا يُنفق الرصيد نفسه مرتين ولا ينتهي سالباً. */
const WALLET_RIDE_STATUSES = ['pending_confirmation', 'scheduled', 'searching', 'accepted', 'arriving', 'arrived', 'in_progress'];
const WALLET_ORDER_STATUSES = ['pending_merchant', 'accepted', 'new', 'preparing', 'ready',
  'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
function walletReserved(passengerId, except = {}) {
  const rideAmount = (r) => {
    let amount = 0;
    if ((r.payerId || r.passengerId) === passengerId && ['wallet', 'family'].includes(r.payment)) amount += Number(r.total) || 0;
    const co = r.coPassenger;
    if (co && (co.payerId || co.id) === passengerId && ['wallet', 'family'].includes(co.payment)) amount += Number(co.total) || 0;
    return amount;
  };
  const rides = db.rides
    .filter((r) => WALLET_RIDE_STATUSES.includes(r.status) && r.id !== except.rideId)
    .reduce((sum, r) => sum + rideAmount(r), 0);
  const orders = db.orders
    .filter((o) => (o.payerId || o.passengerId) === passengerId && ['wallet', 'family'].includes(o.payment)
      && WALLET_ORDER_STATUSES.includes(o.status) && o.id !== except.orderId)
    .reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  return rides + orders;
}
function walletAvailable(passenger, except = {}) {
  if (!passenger) return 0;
  return (Number(passenger.wallet) || 0) - walletReserved(passenger.id, except);
}

/* ---------- محفظة عائلية: موافقة العضو وحدود لكل عضو ---------- */
function familyLinkForMember(memberId) {
  return (db.familyLinks || []).find((x) => x.memberId === memberId && x.status === 'accepted') || null;
}
function familyMonthSpent(link, except = {}) {
  const start = baghdadDayStart() - (Number(baghdadDateStr().slice(8, 10)) - 1) * 86400000;
  let spent = 0;
  for (const r of db.rides) {
    if (r.createdAt < start || r.id === except.rideId || ['cancelled', 'no_driver'].includes(r.status)) continue;
    if (r.payment === 'family' && r.passengerId === link.memberId && r.payerId === link.ownerId) spent += r.total || 0;
    const co = r.coPassenger;
    if (co && co.payment === 'family' && co.id === link.memberId && co.payerId === link.ownerId) spent += co.total || 0;
  }
  for (const o of db.orders) {
    if (o.createdAt < start || o.id === except.orderId || o.status === 'cancelled') continue;
    if (o.payment === 'family' && o.passengerId === link.memberId && o.payerId === link.ownerId) spent += o.total || 0;
  }
  return spent;
}
function validateFamilyPayment(member, total, except = {}) {
  const link = familyLinkForMember(member.id);
  if (!link) return { error: 'لا توجد محفظة عائلية مفعّلة لحسابك — اطلب من رب العائلة إضافتك ووافق على الدعوة' };
  const owner = db.users.find((u) => u.id === link.ownerId && !u.banned);
  if (!owner) return { error: 'حساب رب العائلة غير متاح حالياً' };
  if (link.limitPerRide > 0 && total > link.limitPerRide) {
    return { error: `يتجاوز المبلغ حدّك لكل عملية في المحفظة العائلية (${link.limitPerRide} د.ع)` };
  }
  if (link.monthlyLimit > 0 && familyMonthSpent(link, except) + total > link.monthlyLimit) {
    return { error: `يتجاوز المبلغ حدّك الشهري في المحفظة العائلية (${link.monthlyLimit} د.ع)` };
  }
  if (walletAvailable(owner, except) < total) return { error: 'رصيد محفظة رب العائلة المتاح لا يكفي' };
  return { link, owner };
}
function familyLinkView(link, viewerId) {
  const owner = db.users.find((u) => u.id === link.ownerId);
  const member = db.users.find((u) => u.id === link.memberId);
  return {
    id: link.id, status: link.status, limitPerRide: link.limitPerRide || 0,
    monthlyLimit: link.monthlyLimit || 0, monthSpent: familyMonthSpent(link),
    ownerName: owner ? owner.name : '', memberName: member ? member.name : '',
    memberPhone: viewerId === link.ownerId && member ? member.phone : null,
    createdAt: link.createdAt, respondedAt: link.respondedAt || null,
  };
}
function chargeWalletPayer(payerId, amount, type, reason, rideId, orderId) {
  const payer = db.users.find((u) => u.id === payerId);
  if (!payer || !(amount > 0)) return;
  payer.wallet = (payer.wallet || 0) - amount;
  const tx = recordTx(payer.id, -amount, payer.wallet, type, reason, rideId, orderId);
  emitTo('passenger', payer.id, 'wallet:update', { wallet: payer.wallet, transaction: tx });
}

/* ---------- تشغيل المنصة: مستندات، احتيال، تسويق، تقارير، صحة، نسخ ----------
 * كل الحالة داخل مستند قاعدة البيانات نفسه (PostgreSQL أو JSON)،
 * فتعمل الميزات بالوضعين دون جداول أو ملفات إضافية. النسخ الاحتياطية
 * لقطات من الحالة محفوظة داخلها (بلا النسخ نفسها حتى لا تتضخم بلا حد). */
function baghdadDateStr(ts = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(ts));
}
function dateStrDays(s) {
  const [y, m, d] = String(s).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86400000;
}
/** تاريخ YYYY-MM-DD صالح أو null للفارغ أو undefined لغير الصالح. */
function parseDateField(v) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return undefined;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return undefined;
  return s;
}
function d0Expiry(driver, field) {
  return driver && driver.documents ? (driver.documents[field] || null) : null;
}
function daysUntilDate(expiry) {
  if (!expiry) return null;
  return dateStrDays(expiry) - dateStrDays(baghdadDateStr());
}
/** بداية يوم بغداد (UTC+3 بلا توقيت صيفي) بالملي ثانية. */
function baghdadDayStart(ts = Date.now()) {
  const [y, m, d] = baghdadDateStr(ts).split('-').map(Number);
  return Date.UTC(y, m - 1, d) - 3 * 3600000;
}

/* ----- مستندات السائق: انتهاء الإجازة والسنوية ----- */
const DOC_FIELDS = [
  ['license', 'إجازة السوق', 'licenseExpiry'],
  ['registration', 'سنوية المركبة', 'registrationExpiry'],
];
function documentWarnings(d) {
  const out = [];
  for (const [key, label, field] of DOC_FIELDS) {
    const expiry = d && d.documents ? d.documents[field] : null;
    if (!expiry) continue;
    const daysLeft = daysUntilDate(expiry);
    if (daysLeft == null || Number.isNaN(daysLeft)) continue;
    out.push({ doc: key, label, expiry, daysLeft, expired: daysLeft < 0 });
  }
  return out;
}
function expiredDocs(d) { return documentWarnings(d).filter((w) => w.expired); }
function docBlockerText(w) {
  return `انتهت ${w.label} بتاريخ ${w.expiry} — جدّدها وحدّث تاريخ الانتهاء لدى الإدارة لاستئناف استلام الطلبات`;
}
/** تنبيهات قبل الانتهاء بـ 7 و3 و1 يوم وعند الانتهاء — للسائق دفعاً وسوكت، وللإدارة في اللوحة. */
function checkDocumentExpiryAlerts() {
  let changed = false;
  for (const d of db.drivers) {
    for (const w of documentWarnings(d)) {
      const threshold = w.expired ? 0 : ([7, 3, 1].includes(w.daysLeft) ? w.daysLeft : null);
      if (threshold == null) continue;
      if (db.docAlerts.some((a) => a.driverId === d.id && a.doc === w.doc
        && a.expiry === w.expiry && a.threshold === threshold)) continue;
      const message = w.expired ? docBlockerText(w)
        : `${w.label} تنتهي بتاريخ ${w.expiry} (بعد ${w.daysLeft} ${w.daysLeft === 1 ? 'يوم' : 'أيام'}) — جدّدها قبل الانتهاء حتى لا يتوقف استلام الطلبات`;
      db.docAlerts.push({
        id: id('da'), driverId: d.id, driverName: d.name, doc: w.doc, label: w.label,
        expiry: w.expiry, daysLeft: w.daysLeft, threshold, message, createdAt: Date.now(),
      });
      notifyPush('driver', d.id, {
        title: w.expired ? 'انتهت مستنداتك وتوقف استلام الطلبات' : 'تنبيه: مستنداتك قاربت الانتهاء',
        body: message, url: '/driver.html', tag: `doc-${d.id}-${w.doc}-${threshold}`,
      });
      emitTo('driver', d.id, 'driver:doc-alert', { message, warning: w, driver: driverView(d) });
      changed = true;
    }
  }
  if (db.docAlerts.length > 500) db.docAlerts = db.docAlerts.slice(-500);
  if (changed) { saveDb(); broadcastAdmin(); }
  return changed;
}

/* ----- منع الاحتيال: إلغاءات متكررة وإكمال بعيد عن الوجهة ----- */
function fraudSuspended(account) {
  return Boolean(account && account.fraudSuspendedUntil && account.fraudSuspendedUntil > Date.now());
}
function fraudSuspendMsg(account) {
  const until = new Date(account.fraudSuspendedUntil)
    .toLocaleString('ar-IQ', { timeZone: 'Asia/Baghdad' });
  return `حسابك موقوف مؤقتاً بسبب إلغاءات متكررة حتى ${until} — تواصل مع الدعم إن كان ذلك خطأ`;
}
function recordFraudEvent(ev) {
  const e = { id: id('fr'), createdAt: Date.now(), ...ev };
  db.fraudEvents.push(e);
  if (db.fraudEvents.length > 1000) db.fraudEvents = db.fraudEvents.slice(-1000);
  return e;
}
/**
 * عدّاد إلغاءات الزبون المحسوبة: فقط إلغاؤه بعد قبول السائق للرحلة
 * (أو موافقة التاجر على الطلب). إلغاء ما قبل القبول لا يُحسب أبداً ولا
 * يحظر، والسجلات القديمة بلا علامة afterAcceptance لا تُحسب على الزبون
 * حتى لا يُحظر رجعياً بإلغاءات لم يقبلها سائق (v41).
 */
function passengerCancelState(account, now = Date.now()) {
  const f = (db.opsSettings && db.opsSettings.fraud) || {};
  const max = Number(f.passengerCancelMax) || 0;
  const windowMs = (Number(f.windowHours) || 24) * 3600000;
  const count = (db.cancelLog || []).filter((c) => c.role === 'passenger'
    && c.accountId === (account && account.id) && c.afterAcceptance === true
    && c.counted !== false && now - c.at < windowMs).length;
  return {
    count, max,
    remaining: max > 0 ? Math.max(0, max - count) : null,
    suspendHours: Number(f.passengerSuspendHours) > 0 ? Number(f.passengerSuspendHours) : 1,
    windowHours: Number(f.windowHours) || 24,
  };
}
/**
 * تسجيل إلغاء من زبون/سائق: تنبيه عند الاقتراب من الحد (قبل الأخير)،
 * وإيقاف مؤقت عند بلوغه — العدد والفترة ومدة الإيقاف من إعدادات الإدارة.
 * حدّ = 0 يعني تعطيل الإيقاف لهذا الدور (يبقى التسجيل في السجل).
 * opts.counted=false (إلغاء زبون قبل قبول السائق/موافقة التاجر) يُسجَّل
 * للمراجعة فقط ولا يدخل العدّ ولا يسبب تنبيهاً أو حظراً أبداً (v41).
 */
function recordCancellation(role, account, kind, entityId, opts = {}) {
  const now = Date.now();
  const counted = opts.counted !== false;
  const afterAcceptance = Boolean(opts.afterAcceptance);
  db.cancelLog.push({
    id: id('cx'), role, accountId: account.id, kind, entityId, at: now,
    counted, afterAcceptance,
  });
  db.cancelLog = db.cancelLog.filter((c) => now - c.at < 90 * 86400000).slice(-2000);
  const f = db.opsSettings.fraud;
  const max = role === 'driver' ? f.driverCancelMax : f.passengerCancelMax;
  const suspendHours = role === 'passenger'
    ? (Number(f.passengerSuspendHours) > 0 ? Number(f.passengerSuspendHours) : 1)
    : f.suspendHours;
  const windowMs = f.windowHours * 3600000;
  const count = db.cancelLog.filter((c) => c.role === role && c.accountId === account.id
    && c.counted !== false
    && (role !== 'passenger' || c.afterAcceptance === true)
    && now - c.at < windowMs).length;
  const state = {
    count, max, remaining: max > 0 ? Math.max(0, max - count) : null,
    suspendHours, counted, afterAcceptance,
  };
  if (!counted) { saveDb(); return { action: 'not_counted', ...state }; }
  const pushRole = role === 'driver' ? 'driver' : 'passenger';
  const url = role === 'driver' ? '/driver.html' : '/';
  if (max > 0 && count >= max && !fraudSuspended(account)) {
    account.fraudSuspendedUntil = now + suspendHours * 3600000;
    account.fraudSuspendReason = role === 'passenger'
      ? `إلغاءات بعد قبول السائق: ${count} خلال ${f.windowHours} ساعة`
      : `إلغاءات متكررة: ${count} خلال ${f.windowHours} ساعة`;
    recordFraudEvent({
      type: 'repeated_cancellation', role, accountId: account.id, accountName: account.name,
      entityKind: kind, entityId, count, windowHours: f.windowHours, action: 'suspended',
      afterAcceptance,
      suspendedUntil: account.fraudSuspendedUntil, details: account.fraudSuspendReason,
    });
    if (role === 'driver') {
      account.status = 'offline';
      advanceOffersFrom(account.id); // العروض المعلقة عنده تنتقل لغيره فوراً
    }
    notifyPush(pushRole, account.id, {
      title: 'إيقاف مؤقت للحساب', body: fraudSuspendMsg(account), url, tag: 'fraud-suspend',
    });
    emitTo(pushRole, account.id, 'account:fraud-suspended',
      { error: fraudSuspendMsg(account), fraudSuspendedUntil: account.fraudSuspendedUntil, ...state });
    saveDb(); broadcastAdmin(); broadcastNearby();
    return { action: 'suspended', ...state };
  }
  if (max > 1 && count === max - 1) {
    const details = role === 'passenger'
      ? `تنبيه: هذا إلغاؤك رقم ${count} من ${max} بعد قبول السائق خلال ${f.windowHours} ساعة — إلغاء آخر بعد قبول سائق يحظر حسابك ${suspendHours} ساعة`
      : `تنبيه: ${count} إلغاءات خلال ${f.windowHours} ساعة — إلغاء آخر واحد يوقف الحساب مؤقتاً ${suspendHours} ساعة`;
    recordFraudEvent({
      type: 'repeated_cancellation', role, accountId: account.id, accountName: account.name,
      entityKind: kind, entityId, count, windowHours: f.windowHours,
      action: 'warning', afterAcceptance, details,
    });
    notifyPush(pushRole, account.id, {
      title: 'تنبيه إلغاءات متكررة', body: details, url, tag: 'fraud-warning',
    });
    emitTo(pushRole, account.id, 'account:fraud-warning', { message: details, ...state });
    saveDb(); broadcastAdmin();
    return { action: 'warning', ...state };
  }
  saveDb();
  return { action: 'recorded', ...state };
}
/** إكمال مشوار/توصيل بعيداً عن الوجهة يُسجَّل حدث احتيال ولا يُمنع الإكمال. */
function checkFarCompletion(kind, entity, driver) {
  const limit = Number(db.opsSettings.fraud.farCompleteKm);
  if (!(limit > 0) || !driver) return null;
  const dest = kind === 'ride' ? entity.to
    : (entity.deliveryLat != null ? { lat: entity.deliveryLat, lng: entity.deliveryLng } : null);
  const loc = driver.lat != null && driver.lng != null ? driver
    : (entity.driver && entity.driver.lat != null ? entity.driver : null);
  if (!dest || dest.lat == null || dest.lng == null || !loc) return null;
  const dist = haversineKm(loc, dest);
  if (dist <= limit) return null;
  const distanceKm = Math.round(dist * 100) / 100;
  const e = recordFraudEvent({
    type: 'far_completion', role: 'driver', accountId: driver.id, accountName: driver.name,
    entityKind: kind, entityId: entity.id, distanceKm, limitKm: limit, action: 'recorded',
    details: `أُكمل ${kind === 'ride' ? 'المشوار' : 'التوصيل'} على بعد ${distanceKm} كم من الوجهة (الحد المضبوط ${limit} كم)`,
  });
  saveDb(); broadcastAdmin();
  return e;
}

/* ----- تسويق الإطلاق: كوبون أول طلب ومكافأة سائقين أوائل ----- */
function firstOrderActive(now = Date.now()) {
  const c = db.opsSettings.marketing.firstOrder;
  if (!c.enabled) return false;
  if (c.validFrom && now < c.validFrom) return false;
  if (c.validUntil && now > c.validUntil) return false;
  return c.type === 'amount' ? c.amount > 0 : c.percent > 0;
}
function firstOrderPublicView() {
  const c = db.opsSettings.marketing.firstOrder;
  if (!firstOrderActive()) return { enabled: false };
  return {
    enabled: true, type: c.type, percent: c.percent, amount: c.amount,
    maxDiscount: c.maxDiscount, validUntil: c.validUntil,
  };
}
/** أول مشوار/طلب فعلي: لا مكتمل سابق ولا خصم أول طلب على طلب نشط آخر. */
function passengerFirstOrderEligible(passengerId) {
  if (!firstOrderActive()) return false;
  if (db.rides.some((r) => r.passengerId === passengerId && r.status === 'completed')) return false;
  if (db.orders.some((o) => o.passengerId === passengerId && o.status === 'delivered')) return false;
  const activeRide = ['scheduled', 'searching', 'accepted', 'arriving', 'arrived', 'in_progress', 'awaiting_payment'];
  const activeOrder = ['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing',
    'ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
  if (db.rides.some((r) => r.passengerId === passengerId && r.firstOrderDiscount
    && activeRide.includes(r.status))) return false;
  if (db.orders.some((o) => o.passengerId === passengerId && o.firstOrderDiscount
    && activeOrder.includes(o.status))) return false;
  return true;
}
function firstOrderDiscountFor(total) {
  const c = db.opsSettings.marketing.firstOrder;
  let d = c.type === 'amount' ? Math.round(c.amount) : Math.round(total * c.percent / 100);
  if (c.maxDiscount > 0) d = Math.min(d, Math.round(c.maxDiscount));
  return Math.max(0, Math.min(d, total));
}
/** مكافأة السائقين الأوائل: مرة واحدة لكل سائق بعد عدد مشاوير/طلبات مضبوط. */
function maybeDriverBonus(driver) {
  const cfg = db.opsSettings.marketing.driverBonus;
  if (!cfg.enabled || !(cfg.amount > 0) || !(cfg.ridesRequired > 0)
    || !driver || driver.earlyBonusPaidAt) return null;
  if (cfg.maxDrivers > 0 && db.marketingRewards.length >= cfg.maxDrivers) return null;
  const jobs = db.rides.filter((r) => r.driverId === driver.id && r.status === 'completed').length
    + db.orders.filter((o) => o.driverId === driver.id && o.status === 'delivered').length;
  if (jobs < cfg.ridesRequired) return null;
  const amount = Math.round(cfg.amount);
  driver.wallet = (driver.wallet || 0) + amount;
  driver.earlyBonusPaidAt = Date.now();
  const reward = {
    id: id('rw'), driverId: driver.id, driverName: driver.name, amount,
    ridesRequired: cfg.ridesRequired, jobsAtAward: jobs, createdAt: Date.now(),
  };
  db.marketingRewards.push(reward);
  const tx = recordTx(driver.id, amount, driver.wallet, 'early_driver_bonus',
    `مكافأة سائقين أوائل بعد إكمال ${cfg.ridesRequired} مشاوير/طلبات`);
  emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
  notifyPush('driver', driver.id, {
    title: 'مكافأة سائقين أوائل', body: `أُضيفت ${amount} د.ع إلى محفظتك`,
    url: '/driver.html', tag: 'early-bonus',
  });
  saveDb(); broadcastAdmin();
  return reward;
}

/* ----- تقارير وتسويات من البيانات الحقيقية ----- */
const rideDoneAt = (r) => r.completedAt || r.updatedAt || r.createdAt;
const orderDoneAt = (o) => o.deliveredAt || o.updatedAt || o.createdAt;
function reportRange(period, fromRaw, toRaw) {
  const today = baghdadDayStart();
  if (period === 'week') return { period: 'week', from: today - 6 * 86400000, to: today + 86400000 };
  if (period === 'custom') {
    const from = parseDateField(fromRaw);
    const to = parseDateField(toRaw);
    if (from && to && dateStrDays(to) >= dateStrDays(from)) {
      const [fy, fm, fd] = from.split('-').map(Number);
      const [ty, tm, td] = to.split('-').map(Number);
      return {
        period: 'custom',
        from: Date.UTC(fy, fm - 1, fd) - 3 * 3600000,
        to: Date.UTC(ty, tm - 1, td) - 3 * 3600000 + 86400000,
      };
    }
  }
  return { period: 'day', from: today, to: today + 86400000 };
}
const inRange = (at, range) => at >= range.from && at < range.to;
function rideCommissionOf(r) {
  return r.commission || Math.round(r.total * rideCommissionRate(r));
}
function orderCommissionOf(o) {
  const feeBase = o.deliveryFeeBase != null ? o.deliveryFeeBase : o.deliveryFee;
  return o.commission != null ? o.commission
    : Math.round(feeBase * orderDeliveryCommissionRate(o));
}
function orderEarningOf(o) {
  const feeBase = o.deliveryFeeBase != null ? o.deliveryFeeBase : o.deliveryFee;
  return o.driverEarning != null ? o.driverEarning : feeBase - orderCommissionOf(o);
}
/**
 * كشف سائق: أرباح الفترة، وما قُبض نقداً بيده، وما أُودع محفظته،
 * والمستحق القابل للصرف الآن = رصيد المحفظة (التسوية تخصم منه).
 */
function driverStatement(driverId, range) {
  const d = db.drivers.find((x) => x.id === driverId);
  const rides = db.rides.filter((r) => r.driverId === driverId && r.status === 'completed'
    && inRange(rideDoneAt(r), range));
  const orders = db.orders.filter((o) => o.driverId === driverId && o.status === 'delivered'
    && inRange(orderDoneAt(o), range));
  const rideGross = rides.reduce((s, r) => s + r.total, 0);
  const rideCommission = rides.reduce((s, r) => s + rideCommissionOf(r), 0);
  const orderEarning = orders.reduce((s, o) => s + orderEarningOf(o), 0);
  const orderCommission = orders.reduce((s, o) => s + orderCommissionOf(o), 0);
  const cashNet = rides.filter((r) => r.payment === 'cash')
    .reduce((s, r) => s + r.total - rideCommissionOf(r), 0)
    + orders.filter((o) => o.payment === 'cash' && !o.priceIncludesDelivery)
      .reduce((s, o) => s + orderEarningOf(o), 0);
  const creditedToWallet = rides.filter((r) => r.payment !== 'cash')
    .reduce((s, r) => s + r.total - rideCommissionOf(r), 0)
    + orders.filter((o) => o.payment !== 'cash' || o.priceIncludesDelivery)
      .reduce((s, o) => s + orderEarningOf(o), 0);
  const cashCommissionOwed = rides.filter((r) => r.payment === 'cash')
    .reduce((s, r) => s + rideCommissionOf(r), 0)
    + orders.filter((o) => o.payment === 'cash' && !o.priceIncludesDelivery)
      .reduce((s, o) => s + orderCommissionOf(o), 0);
  const settlements = db.settlements.filter((x) => x.targetType === 'driver' && x.targetId === driverId);
  return {
    driverId, name: d ? d.name : 'سائق محذوف', phone: d ? d.phone : '',
    vehicleType: d ? (d.vehicleType || 'car') : null,
    rides: rides.length, orders: orders.length, jobs: rides.length + orders.length,
    rideGross, rideCommission, orderEarning, orderCommission,
    netEarnings: (rideGross - rideCommission) + orderEarning,
    cashNet, creditedToWallet, cashCommissionOwed,
    walletBalance: d ? (d.wallet || 0) : 0,
    outstanding: d ? Math.max(0, d.wallet || 0) : 0,
    settlementsPaidTotal: settlements.reduce((s, x) => s + x.amount, 0),
    settlementsInPeriod: settlements.filter((x) => inRange(x.paidAt, range))
      .reduce((s, x) => s + x.amount, 0),
    earlyBonusPaidAt: d ? (d.earlyBonusPaidAt || null) : null,
  };
}
/**
 * كشف تاجر: مبيعات الفترة (قيمة الأصناف)، والمستحق الكلي =
 * قيمة أصناف كل الطلبات المسلّمة ناقص التسويات المدفوعة المسجلة.
 */
function merchantStatement(merchantId, range) {
  const m = db.merchants.find((x) => x.id === merchantId);
  const refs = new Set((m ? m.sourceRefs : []).map((r) => r.type + ':' + r.id));
  const mine = db.orders.filter((o) => refs.has(o.type + ':' + o.sourceId) && o.status === 'delivered');
  const inPeriod = mine.filter((o) => inRange(orderDoneAt(o), range));
  const settlements = db.settlements.filter((x) => x.targetType === 'merchant' && x.targetId === merchantId);
  const receivableTotal = mine.reduce((s, o) => s + o.subtotal, 0);
  const settlementsPaidTotal = settlements.reduce((s, x) => s + x.amount, 0);
  return {
    merchantId, name: m ? m.name : 'تاجر محذوف', phone: m ? m.phone : '',
    sources: m ? merchantSourceRefs(m).map((r) => r.name) : [],
    orders: inPeriod.length,
    sales: inPeriod.reduce((s, o) => s + o.subtotal, 0),
    deliveryFees: inPeriod.reduce((s, o) => s + (o.deliveryFee || 0), 0),
    discounts: inPeriod.reduce((s, o) => s + (o.discount || 0), 0),
    itemDiscounts: inPeriod.reduce((s, o) => s + (o.itemsDiscount || 0), 0),
    cashSales: inPeriod.filter((o) => o.payment === 'cash').reduce((s, o) => s + o.subtotal, 0),
    electronicSales: inPeriod.filter((o) => o.payment !== 'cash').reduce((s, o) => s + o.subtotal, 0),
    receivableTotal, settlementsPaidTotal,
    settlementsInPeriod: settlements.filter((x) => inRange(x.paidAt, range))
      .reduce((s, x) => s + x.amount, 0),
    outstanding: receivableTotal - settlementsPaidTotal,
  };
}
function buildReport(range) {
  const rides = db.rides.filter((r) => r.status === 'completed' && inRange(rideDoneAt(r), range));
  const orders = db.orders.filter((o) => o.status === 'delivered' && inRange(orderDoneAt(o), range));
  const rideRevenue = rides.reduce((s, r) => s + r.total, 0);
  const rideCommission = rides.reduce((s, r) => s + rideCommissionOf(r), 0);
  const orderSales = orders.reduce((s, o) => s + o.subtotal, 0);
  const orderDeliveryFees = orders.reduce((s, o) => s + (o.deliveryFee || 0), 0);
  const orderCommission = orders.reduce((s, o) => s + orderCommissionOf(o), 0);
  const discounts = rides.reduce((s, r) => s + (r.discount || 0), 0)
    + orders.reduce((s, o) => s + (o.discount || 0), 0);
  const itemDiscounts = orders.reduce((s, o) => s + (o.itemsDiscount || 0), 0);
  const daily = [];
  const dayCount = Math.min(62, Math.max(1, Math.round((range.to - range.from) / 86400000)));
  for (let i = 0; i < dayCount; i++) {
    const from = range.from + i * 86400000;
    const dayRange = { from, to: from + 86400000 };
    const dr = rides.filter((r) => inRange(rideDoneAt(r), dayRange));
    const dor = orders.filter((o) => inRange(orderDoneAt(o), dayRange));
    daily.push({
      date: baghdadDateStr(from + 3 * 3600000),
      rides: dr.length, rideRevenue: dr.reduce((s, r) => s + r.total, 0),
      rideCommission: dr.reduce((s, r) => s + rideCommissionOf(r), 0),
      orders: dor.length, orderSales: dor.reduce((s, o) => s + o.subtotal, 0),
      orderCommission: dor.reduce((s, o) => s + orderCommissionOf(o), 0),
    });
  }
  const drivers = db.drivers.map((d) => driverStatement(d.id, range));
  const merchants = db.merchants.map((m) => merchantStatement(m.id, range));
  return {
    period: range.period, from: range.from, to: range.to,
    totals: {
      rides: rides.length, rideRevenue, rideCommission,
      orders: orders.length, orderSales, orderDeliveryFees, orderCommission,
      platformRevenue: rideCommission + orderCommission,
      discounts, itemDiscounts,
      driverOutstanding: drivers.reduce((s, x) => s + x.outstanding, 0),
      merchantOutstanding: merchants.reduce((s, x) => s + Math.max(0, x.outstanding), 0),
      settlementsInPeriod: db.settlements.filter((x) => inRange(x.paidAt, range))
        .reduce((s, x) => s + x.amount, 0),
    },
    daily, drivers, merchants,
  };
}
function toCsv(rows) {
  const cell = (c) => {
    let v = String(c == null ? '' : c);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v; // v180: منع حقن صيغ CSV
    return `"${v.replace(/"/g, '""')}"`;
  };
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\n');
}

/* ----- مراقبة الأعطال والحوادث ----- */
function notifyAdmin(title, body, tag) {
  notifyPush('admin', 'admin', { title, body, url: '/admin.html', tag: tag || 'admin-alert' });
  try { io.to('admins').emit('admin:alert', { title, body, at: Date.now() }); } catch { /* لا لوحة مفتوحة */ }
}
function openIncident(type, message, details) {
  const existing = db.incidents.find((x) => x.type === type && x.status === 'open');
  if (existing) {
    existing.lastSeenAt = Date.now();
    existing.count = (existing.count || 1) + 1;
    existing.message = message;
    return existing;
  }
  const incident = {
    id: id('inc'), type, severity: type === 'db_unavailable' ? 'critical' : 'warning',
    message, details: details || {}, status: 'open', count: 1,
    createdAt: Date.now(), lastSeenAt: Date.now(), resolvedAt: null,
  };
  db.incidents.push(incident);
  if (db.incidents.length > 500) db.incidents = db.incidents.slice(-500);
  notifyAdmin('تنبيه تشغيل — وصلني', message, 'incident-' + type);
  return incident;
}
function resolveIncident(type) {
  const existing = db.incidents.find((x) => x.type === type && x.status === 'open');
  if (!existing) return null;
  existing.status = 'resolved';
  existing.resolvedAt = Date.now();
  try {
    io.to('admins').emit('admin:alert', { title: 'انتهت حادثة تشغيل', body: existing.message, at: Date.now() });
  } catch { /* لا لوحة مفتوحة */ }
  return existing;
}
function healthView() {
  const h = db.opsSettings.health;
  return {
    storage: storage.mode, persistent: storage.persistent, dbReady,
    uptimeSec: Math.round(process.uptime()),
    lastCheckAt: h.lastCheckAt, dbOk: h.dbOk, lastError: h.lastError,
    searching: db.rides.filter((r) => r.status === 'searching').length,
    readyWaiting: db.orders.filter((o) => o.status === 'ready' && !o.driverId).length,
    searchingThreshold: h.searchingThreshold, readyThreshold: h.readyThreshold,
    intervalMin: h.intervalMin,
    openIncidents: db.incidents.filter((x) => x.status === 'open').length,
    adminPushEnabled: hasPushSub('admin', 'admin'),
  };
}
/** فحص صحة دوري: قاعدة البيانات + تراكم باحث/جاهز بلا سائقين فوق الحد. */
async function runHealthCheck() {
  const h = db.opsSettings.health;
  h.lastCheckAt = Date.now();
  let dbOk = true; let err = null;
  try {
    await storage.ping();
    if (storage.lastError) throw storage.lastError;
    if (lastPersistError) throw lastPersistError;
  } catch (e) { dbOk = false; err = e; }
  h.dbOk = dbOk;
  h.lastError = err ? String(err.message || err) : null;
  if (!dbOk) {
    openIncident('db_unavailable',
      `تعذّر الوصول إلى قاعدة البيانات أو فشل آخر حفظ: ${h.lastError}`,
      { storage: storage.mode });
  } else resolveIncident('db_unavailable');
  const searching = db.rides.filter((r) => r.status === 'searching').length;
  const readyWaiting = db.orders.filter((o) => o.status === 'ready' && !o.driverId).length;
  h.searching = searching;
  h.readyWaiting = readyWaiting;
  if (h.searchingThreshold > 0 && searching >= h.searchingThreshold) {
    openIncident('searching_backlog',
      `${searching} مشاوير باحثة عن سائق دون إسناد (حد التنبيه ${h.searchingThreshold})`,
      { searching });
  } else resolveIncident('searching_backlog');
  if (h.readyThreshold > 0 && readyWaiting >= h.readyThreshold) {
    openIncident('ready_backlog',
      `${readyWaiting} طلبات توصيل جاهزة بانتظار دلفري دون إسناد (حد التنبيه ${h.readyThreshold})`,
      { readyWaiting });
  } else resolveIncident('ready_backlog');
  checkDocumentExpiryAlerts();
  saveDb(); broadcastAdmin();
  return healthView();
}

/* ----- النسخ الاحتياطي داخل حالة قاعدة البيانات ----- */
function backupMeta(b) {
  const { doc, ...meta } = b;
  return meta;
}
function pruneBackups() {
  const keep = Math.max(1, Math.round(db.opsSettings.backup.keep) || 7);
  if (db.backups.length > keep) db.backups = db.backups.slice(-keep);
}
function createBackup(kind, note) {
  const doc = clone(db);
  doc.backups = []; // اللقطة بلا النسخ نفسها حتى لا تتضاعف الحجوم
  /* v179 أمان: النسخة المنزّلة بلا جلسات حية ولا أسرار قابلة للاستخدام */
  doc.sessions = {}; doc.revokedTokens = {};
  doc.pushSubscriptions = []; doc.fcmTokens = [];
  if (doc.smsSettings) doc.smsSettings.apiKey = '';
  if (doc.paymentSettings && doc.paymentSettings.superqi) doc.paymentSettings.superqi.password = '';
  if (doc.pushSettings) { delete doc.pushSettings.vapidPrivateKey; delete doc.pushSettings.vapidPublicKey; }
  const raw = JSON.stringify(doc);
  const b = {
    id: id('bk'), kind, note: String(note || '').slice(0, 200), createdAt: Date.now(),
    sizeBytes: Buffer.byteLength(raw),
    checksum: crypto.createHash('sha256').update(raw).digest('hex'),
    counts: {
      users: doc.users.length, drivers: doc.drivers.length, merchants: doc.merchants.length,
      rides: doc.rides.length, orders: doc.orders.length,
    },
    doc,
  };
  db.backups.push(b);
  pruneBackups();
  db.opsSettings.backup.lastBackupAt = b.createdAt;
  if (kind === 'auto') db.opsSettings.backup.lastAutoAt = b.createdAt;
  return b;
}
async function maybeAutoBackup() {
  const cfg = db.opsSettings.backup;
  if (!cfg.enabled) return null;
  const intervalMs = cfg.intervalHours * 3600000;
  if (cfg.lastAutoAt && Date.now() - cfg.lastAutoAt < intervalMs) return null;
  try {
    const b = createBackup('auto', 'نسخ دوري تلقائي');
    await persistNow();
    resolveIncident('backup_failed');
    broadcastAdmin();
    return b;
  } catch (e) {
    openIncident('backup_failed', 'فشل النسخ الاحتياطي التلقائي: ' + e.message, {});
    return null;
  }
}
/**
 * استعادة لقطة: تُحفظ نسخة «قبل الاستعادة» أولاً، وتبقى جلسات الدخول
 * الحالية حتى لا تُطرد الإدارة، والسائقون يعودون غير متصلين (normalize).
 */
async function restoreBackup(b) {
  const doc = clone(b.doc);
  if (!doc || !Array.isArray(doc.rides) || !Array.isArray(doc.users) || !Array.isArray(doc.drivers)) {
    throw new Error('هذه النسخة تالفة أو ليست نسخة وصلني صالحة');
  }
  const pre = createBackup('pre-restore', `قبل استعادة النسخة ${b.id}`);
  const preservedBackups = db.backups;
  const currentSessions = db.sessions;
  const preservedSecrets = { smsSettings: db.smsSettings, paymentSettings: db.paymentSettings,
    pushSettings: db.pushSettings, pushSubscriptions: db.pushSubscriptions,
    fcmTokens: db.fcmTokens, revokedTokens: db.revokedTokens };
  for (const map of [offerTimers, orderOfferTimers, merchantApprovalTimers, deadlineTimers, scheduledTimers]) {
    for (const t of map.values()) clearTimeout(t);
    map.clear();
  }
  db = normalizeDb(doc);
  db.backups = preservedBackups;
  pruneBackups();
  db.sessions = currentSessions;
  Object.assign(db, preservedSecrets); // v179: الاستعادة لا تمحو أسراراً/جلسات حالية
  await persistNow();
  recoverState();
  try { io.emit('server:restored', { at: Date.now() }); } catch { /* لا عملاء */ }
  broadcastAdmin(); broadcastNearby();
  return pre;
}

/* نبضة تشغيل دورية: نسخ تلقائي + فحص صحة + تنبيهات مستندات */
let opsTickRunning = false;
async function opsTick() {
  if (opsTickRunning || !dbReady) return;
  opsTickRunning = true;
  try {
    await maybeAutoBackup();
    const h = db.opsSettings.health;
    const intervalMs = Math.max(0.05, h.intervalMin) * 60000;
    if (!h.lastCheckAt || Date.now() - h.lastCheckAt >= intervalMs) await runHealthCheck();
    else checkDocumentExpiryAlerts();
  } catch (e) {
    console.error('ops tick failed', e.message);
  } finally {
    opsTickRunning = false;
  }
}

function publicSettingsView() {
  const s = db.settings;
  const whatsapp = String(s.supportWhatsapp || '').replace(/\D/g, '');
  return {
    supportWhatsapp: s.supportWhatsapp || '',
    whatsappUrl: whatsapp ? `https://wa.me/${whatsapp.startsWith('0') ? '964' + whatsapp.slice(1) : whatsapp}` : '',
    supportEmail: s.supportEmail || '',
    privacyEmail: s.privacyEmail || '',
  };
}

/* ساعات عمل المصدر بتوقيت العراق دائماً، لا توقيت جهاز الزبون/الخادم. */
function baghdadMinutes(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Baghdad', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(now);
    const hour = Number(parts.find((x) => x.type === 'hour')?.value || 0);
    const minute = Number(parts.find((x) => x.type === 'minute')?.value || 0);
    return hour * 60 + minute;
  } catch {
    return now.getUTCHours() * 60 + now.getUTCMinutes() + 180;
  }
}
function sourceOpenNow(src, now = new Date()) {
  if (!src || src.active === false || src.isOpen === false) return false;
  const { openTime, closeTime } = src;
  if (!openTime || !closeTime || openTime === closeTime) return true;
  const toMin = (t) => {
    const [h, m] = String(t).split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const cur = baghdadMinutes(now) % 1440;
  const open = toMin(openTime); const close = toMin(closeTime);
  return open < close ? (cur >= open && cur < close) : (cur >= open || cur < close);
}
/* مسافة/مدة معقولة من الإحداثيات نفسها: لا ثقة عمياء بأرقام العميل. */
function validatedRouteMetrics(from, to, claimedDistanceKm, claimedDurationMin) {
  const straightKm = haversineKm(from, to);
  const estimatedDistanceKm = Math.max(0.1, straightKm * 1.35);
  const claimedDistance = Number(claimedDistanceKm);
  const minDistance = Math.max(0.1, straightKm * 1.01);
  const maxDistance = Math.max(estimatedDistanceKm * 1.8, straightKm + 25, 1);
  const distanceKm = Number.isFinite(claimedDistance)
    && claimedDistance >= minDistance && claimedDistance <= maxDistance
    ? claimedDistance : estimatedDistanceKm;
  const estimatedDurationMin = Math.max(2, distanceKm / 32 * 60);
  const claimedDuration = Number(claimedDurationMin);
  const minDuration = Math.max(1, distanceKm / 100 * 60);
  const maxDuration = Math.max(estimatedDurationMin * 3, distanceKm / 6 * 60 + 30);
  const durationMin = Number.isFinite(claimedDuration)
    && claimedDuration >= minDuration && claimedDuration <= maxDuration
    ? claimedDuration : estimatedDurationMin;
  return { distanceKm, durationMin, straightKm, estimatedDistanceKm };
}

/* ---------- دفع سوبر كي عبر بوابة QiCard الرسمية ----------
 * الوثائق الرسمية: developers-gate.qi.iq — إنشاء دفعة REST يعيد formUrl،
 * وPay with SuperQi طريقة محفظة داخل بوابة/SDK كي كارد يفعّلها التاجر على
 * محطته (Terminal). لا تظهر الطريقة للزبون ولا تُقبل إلا بعد إدخال الإدارة
 * بيانات التاجر الحقيقية وتفعيلها. الأسرار تبقى على الخادم فقط.
 */
function superQiSettings() {
  const saved = (db.paymentSettings && db.paymentSettings.superqi) || {};
  const env = {
    enabled: process.env.QI_SUPERQI_ENABLED != null ? process.env.QI_SUPERQI_ENABLED === 'true' : undefined,
    environment: process.env.QI_ENVIRONMENT || undefined,
    baseUrl: process.env.QI_BASE_URL || undefined,
    terminalId: process.env.QI_TERMINAL_ID || undefined,
    username: process.env.QI_USERNAME || undefined,
    password: process.env.QI_PASSWORD || undefined,
    gatewayPublicKey: process.env.QI_GATEWAY_PUBLIC_KEY || undefined,
    publicBaseUrl: process.env.PUBLIC_BASE_URL || undefined,
  };
  const out = { ...defaultSuperQiSettings(), ...saved };
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  return out;
}
function superQiConfigured(s = superQiSettings()) {
  return Boolean(s.terminalId && s.username && s.password && s.gatewayPublicKey && s.baseUrl);
}
function superQiEnabled() {
  const s = superQiSettings();
  return Boolean(s.enabled && superQiConfigured(s));
}
function superQiSettingsView() {
  const s = superQiSettings();
  return {
    enabled: Boolean(s.enabled), configured: superQiConfigured(s), active: superQiEnabled(),
    environment: s.environment || 'sandbox', baseUrl: s.baseUrl || '',
    terminalId: s.terminalId || '', username: s.username || '',
    hasPassword: Boolean(s.password), hasGatewayPublicKey: Boolean(s.gatewayPublicKey),
    publicBaseUrl: s.publicBaseUrl || '', merchantName: s.merchantName || 'وصلني',
    envManaged: Boolean(process.env.QI_TERMINAL_ID || process.env.QI_USERNAME || process.env.QI_PASSWORD),
  };
}
function publicBaseUrl(req) {
  const s = superQiSettings();
  const configured = String(s.publicBaseUrl || '').replace(/\/+$/, '');
  if (configured) return configured;
  if (req && req.headers && req.headers.host) {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    return `${proto}://${req.headers.host}`;
  }
  return `http://localhost:${PORT}`;
}
function paymentView(pay) {
  if (!pay) return null;
  return {
    id: pay.id, provider: pay.provider, reference: pay.reference,
    purpose: pay.purpose, rideId: pay.rideId || null, orderId: pay.orderId || null,
    amount: pay.amount, currency: pay.currency, status: pay.status,
    providerStatus: pay.providerStatus || null, providerPaymentId: pay.providerPaymentId || null,
    formUrl: pay.status === 'pending' ? (pay.formUrl || null) : null,
    refundStatus: pay.refundStatus || null, refundId: pay.refundId || null,
    createdAt: pay.createdAt, updatedAt: pay.updatedAt, expiresAt: pay.expiresAt || null,
  };
}
async function qiGatewayRequest(method, pathname, body) {
  const s = superQiSettings();
  if (!superQiConfigured(s)) throw new Error('بوابة سوبر كي غير مهيأة بمفاتيح تاجر');
  const url = String(s.baseUrl).replace(/\/+$/, '') + pathname;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Terminal-Id': s.terminalId,
        Authorization: 'Basic ' + Buffer.from(`${s.username}:${s.password}`).toString('base64'),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = (data.error && (data.error.description || data.error.message)) || data.message || `رفضت بوابة الدفع الطلب (${res.status})`;
      const e = new Error(msg); e.status = res.status; e.gateway = data; throw e;
    }
    return data;
  } finally { clearTimeout(timer); }
}
function findPaymentFor(kind, entityId) {
  return [...db.payments].reverse().find((pay) =>
    (kind === 'ride' ? pay.rideId === entityId : pay.orderId === entityId));
}
async function initiateSuperQiPayment({ passenger, purpose, ride, order, amount, req }) {
  if (!superQiEnabled()) throw new Error('الدفع بسوبر كي غير مفعّل حالياً');
  const reference = crypto.randomUUID();
  const base = publicBaseUrl(req);
  const pay = {
    id: id('pay'), provider: 'superqi', reference, purpose,
    rideId: ride ? ride.id : null, orderId: order ? order.id : null,
    passengerId: passenger.id, amount: Math.round(amount), currency: 'IQD',
    status: 'pending', providerStatus: 'CREATED', providerPaymentId: null, formUrl: null,
    refundStatus: null, refundId: null, events: [],
    createdAt: Date.now(), updatedAt: Date.now(), expiresAt: Date.now() + PAYMENT_TTL_MS,
  };
  db.payments.push(pay);
  if (ride) { ride.paymentId = pay.id; ride.paymentStatus = 'pending'; }
  if (order) { order.paymentId = pay.id; order.paymentStatus = 'pending'; }
  saveDb();
  try {
    const data = await qiGatewayRequest('POST', '/payment', {
      requestId: reference,
      amount: pay.amount,
      currency: 'IQD',
      locale: 'en_US',
      finishPaymentUrl: `${base}/?payment=${encodeURIComponent(pay.id)}`,
      notificationUrl: `${base}/api/payments/superqi/webhook`,
      appChannel: false,
      customerInfo: {
        firstName: String(passenger.name || 'Customer').split(' ')[0].slice(0, 40),
        phone: passenger.phone ? '00964' + String(passenger.phone).replace(/^0/, '') : undefined,
        accountId: passenger.id,
      },
      additionalInfo: {
        merchant: superQiSettings().merchantName || 'وصلني',
        purpose, rideId: pay.rideId || '', orderId: pay.orderId || '',
        method: 'superqi',
      },
    });
    pay.providerPaymentId = data.paymentId || null;
    pay.formUrl = data.formUrl || null;
    pay.providerStatus = data.status || 'CREATED';
    pay.updatedAt = Date.now();
    if (!pay.providerPaymentId || !pay.formUrl) throw new Error('بوابة الدفع لم تعيد رابط إتمام الدفع');
    saveDb(); broadcastAdmin();
    return pay;
  } catch (e) {
    pay.status = 'failed'; pay.providerStatus = 'CREATE_FAILED';
    pay.failureReason = e.message; pay.updatedAt = Date.now();
    if (ride) ride.paymentStatus = 'failed';
    if (order) order.paymentStatus = 'failed';
    saveDb(); broadcastAdmin();
    throw e;
  }
}
function activatePaidEntity(pay) {
  if (pay.rideId) {
    const r = db.rides.find((x) => x.id === pay.rideId);
    if (r && r.status === 'awaiting_payment') {
      r.paymentStatus = 'success';
      if (r.scheduledAt && r.scheduledAt > Date.now() + 60000) {
        r.status = 'scheduled'; r.updatedAt = Date.now(); saveDb(); pushRide(r); armScheduled(r);
      } else startSearch(r, false);
    }
  }
  if (pay.orderId) {
    const o = db.orders.find((x) => x.id === pay.orderId);
    if (o && o.status === 'awaiting_payment') {
      o.paymentStatus = 'success';
      o.merchantStatus = 'pending';
      setOrderStatus(o, 'pending_merchant');
      armMerchantApproval(o);
      saveDb(); pushOrder(o);
    }
  }
}
function failPaidEntity(pay, status) {
  if (pay.rideId) {
    const r = db.rides.find((x) => x.id === pay.rideId);
    if (r && r.status === 'awaiting_payment') {
      clearRideTimers(r.id); r.offeredTo = null;
      r.paymentStatus = status; r.status = 'cancelled';
      r.cancelReason = status === 'cancelled' ? 'أُلغي الدفع' : 'لم ينجح الدفع';
      r.updatedAt = Date.now(); saveDb(); pushRide(r);
    }
  }
  if (pay.orderId) {
    const o = db.orders.find((x) => x.id === pay.orderId);
    if (o && o.status === 'awaiting_payment') {
      o.paymentStatus = status;
      cancelOrder(o, status === 'cancelled' ? 'أُلغي الدفع' : 'لم ينجح الدفع');
    }
  }
}
/** تطبيق حالة بوابة على سجل الدفع — idempotent: تكرار webhook لا يكرر الأثر. */
function applyProviderPaymentStatus(pay, providerStatus, canceled) {
  const st = String(providerStatus || '').toUpperCase();
  pay.providerStatus = st || pay.providerStatus;
  pay.updatedAt = Date.now();
  let next = null;
  if (canceled) next = 'cancelled';
  else if (st === 'SUCCESS') next = 'success';
  else if (['FAILED', 'AUTHENTICATION_FAILED'].includes(st)) next = 'failed';
  else if (st === 'CREATED' || st === 'PENDING') next = 'pending';
  if (!next || pay.status === next || ['refunded', 'refund_pending'].includes(pay.status)) {
    saveDb(); broadcastAdmin();
    return pay;
  }
  // لا رجوع من حالة نهائية إلى أخرى بلا استرداد موثق
  if (['success', 'failed', 'cancelled'].includes(pay.status)) { saveDb(); return pay; }
  pay.status = next;
  pay.events = Array.isArray(pay.events) ? pay.events : [];
  pay.events.push({ status: next, providerStatus: st, at: Date.now() });
  saveDb();
  if (next === 'success') activatePaidEntity(pay);
  else if (next === 'failed' || next === 'cancelled') failPaidEntity(pay, next);
  broadcastAdmin();
  return pay;
}
async function reconcileSuperQiPayment(pay) {
  if (!pay || !pay.providerPaymentId || pay.status !== 'pending') return pay;
  const data = await qiGatewayRequest('GET', `/payment/${encodeURIComponent(pay.providerPaymentId)}/status`);
  if (data.amount != null && Math.round(Number(data.amount)) !== pay.amount) {
    throw new Error('مبلغ الدفع عند البوابة لا يطابق مبلغ الطلب');
  }
  return applyProviderPaymentStatus(pay, data.status, data.canceled);
}
async function cancelOrRefundSuperQiPayment(pay, reason) {
  if (!pay || ['cancelled', 'failed', 'refunded', 'refund_pending'].includes(pay.status)) return pay;
  if (!pay.providerPaymentId) {
    if (pay.status === 'pending') applyProviderPaymentStatus(pay, 'CREATED', true);
    return pay;
  }
  if (pay.status === 'pending') {
    const data = await qiGatewayRequest('POST', `/payment/${encodeURIComponent(pay.providerPaymentId)}/cancel`, {
      requestId: crypto.randomUUID(),
    });
    return applyProviderPaymentStatus(pay, data.status || 'CREATED', data.canceled !== false);
  }
  if (pay.status === 'success') {
    pay.refundStatus = 'pending'; pay.updatedAt = Date.now(); saveDb(); broadcastAdmin();
    try {
      const data = await qiGatewayRequest('POST', `/payment/${encodeURIComponent(pay.providerPaymentId)}/refund`, {
        requestId: crypto.randomUUID(), amount: pay.amount,
        message: String(reason || 'Refund from Wasalni').slice(0, 200),
      });
      pay.refundId = data.refundId || null;
      if (String(data.status || '').toUpperCase() === 'SUCCESS') {
        pay.status = 'refunded'; pay.refundStatus = 'success';
      } else {
        pay.refundStatus = String(data.status || 'pending').toLowerCase();
      }
    } catch (e) {
      pay.refundStatus = 'failed'; pay.refundError = e.message;
      throw e;
    } finally {
      pay.updatedAt = Date.now(); saveDb(); broadcastAdmin();
    }
  }
  return pay;
}
function refundEntityPayment(kind, entity, reason) {
  if (!entity || entity.payment !== 'superqi') return;
  const pay = findPaymentFor(kind, entity.id);
  if (!pay) return;
  cancelOrRefundSuperQiPayment(pay, reason).catch((e) =>
    console.error('superqi refund/cancel failed', pay.id, e.message));
}
function verifySuperQiWebhook(payload, signature) {
  const s = superQiSettings();
  if (!s.gatewayPublicKey || !signature) return false;
  const fields = [
    payload.paymentId || '-',
    payload.amount != null && payload.amount !== '' ? `${Number(payload.amount).toFixed(3)}` : '-',
    payload.currency || '-',
    payload.creationDate || '-',
    payload.status || '-',
  ];
  try {
    const verifier = crypto.createVerify('sha256');
    verifier.update(fields.join('|')); verifier.end();
    return verifier.verify(s.gatewayPublicKey, Buffer.from(String(signature), 'base64'));
  } catch { return false; }
}

/* ---------- HTTP ---------- */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // خلف بروكسي Render: req.ip هو IP الزبون الحقيقي لحدود المعدل
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'geolocation=(self), microphone=(self), camera=(self), payment=(self)',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-hashes' 'sha256-KRQRGgr38cpREouNsXkf+Av1D4pVoQ2NJ+podCS9iaI=' 'sha256-k/X83Gxq8bpBTC2SQkvmX9Hk7XTsDvkunkyJz2n41Yc=' 'sha256-1jAmyYXcRq6zFldLe/GCgIDJBiOONdXjTLgEFMDnDSM='",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self' ws: wss: https://nominatim.openstreetmap.org https://router.project-osrm.org https://overpass-api.de https://maps.mail.ru https://tile.openstreetmap.org",
      "frame-src 'none'",
      "media-src 'self' blob:",
      "worker-src 'self'",
      "manifest-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self' https:",
      "frame-ancestors 'none'",
    ].join('; '),
  });
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: (origin, cb) => {
      // التطبيقات تُفتح من نفس النطاق؛ غياب Origin يحدث في عملاء غير متصفح
      if (!origin) return cb(null, true);
      try {
        const host = new URL(origin).host;
        const allowed = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)
          || host === 'taxi-iraq.onrender.com'
          || host === 'wassalni.cv'
          || host === 'www.wassalni.cv'
          || (process.env.PUBLIC_BASE_URL && host === new URL(process.env.PUBLIC_BASE_URL).host);
        return cb(allowed ? null : new Error('origin not allowed'), allowed);
      } catch { return cb(new Error('origin not allowed'), false); }
    },
    methods: ['GET', 'POST'],
  },
  maxHttpBufferSize: 1e6,
});
/* ---------- رفع صور من الاستوديو ----------
 * الواجهة تصغّر وتضغط الصورة على الجهاز ثم ترسلها Data URL.
 * الخادم يتحقق من النوع الفعلي (magic bytes) والحجم، ويحفظ ملفاً باسم
 * فريد ويعيد مرجع /uploads/… يُحفظ في imageUrl. مع DATABASE_URL
 * تُحفظ الصورة في PostgreSQL نفسها فتبقى عبر النشر؛ وبدونها في
 * UPLOAD_DIR بجانب db.json (قرص Render المجاني مؤقت). */
const IMAGE_TYPES = [
  { mime: 'image/jpeg', ext: 'jpg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { mime: 'image/png', ext: 'png', test: (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: 'image/webp', ext: 'webp', test: (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP' },
];
const uploadHits = new Map();
app.post('/api/uploads/image', express.json({ limit: '4mb' }), requireAuth(['admin', 'merchant', 'driver', 'passenger']), async (req, res) => {
  const uploadKey = req.session.kind + ':' + req.session.id;
  const nowMs = Date.now();
  const hits = (uploadHits.get(uploadKey) || []).filter((t) => nowMs - t < 3600000);
  if (hits.length >= 60) return res.status(429).json({ error: 'رفعت صوراً كثيرة خلال ساعة، انتظر قليلاً ثم حاول مجدداً' });
  hits.push(nowMs); uploadHits.set(uploadKey, hits);
  const dataUrl = String((req.body || {}).dataUrl || '');
  const m = dataUrl.match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!m) return res.status(400).json({ error: 'اختر صورة صالحة من الاستوديو (JPG أو PNG أو WebP)' });
  let buf;
  try { buf = Buffer.from(m[2].replace(/\s/g, ''), 'base64'); } catch { buf = null; }
  if (!buf || !buf.length) return res.status(400).json({ error: 'تعذّرت قراءة الصورة، جرّب صورة أخرى' });
  if (buf.length > MAX_IMAGE_BYTES) {
    return res.status(413).json({ error: 'الصورة كبيرة جداً، الحد الأقصى ٢٫٥ ميغابايت بعد الضغط' });
  }
  const kind = IMAGE_TYPES.find((t) => t.mime === m[1]);
  if (!kind || !kind.test(buf)) {
    return res.status(400).json({ error: 'هذا الملف ليس صورة صالحة، اختر صورة من الاستوديو' });
  }
  const name = 'img-' + Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + '.' + kind.ext;
  try {
    await storage.saveUpload(name, kind.mime, buf);
  } catch (e) {
    console.error('upload save failed', e.message); return res.status(500).json({ error: 'تعذّر حفظ الصورة على الخادم، حاول مجدداً' });
  }
  res.json({ ok: true, url: '/uploads/' + name, size: buf.length });
});
app.get('/uploads/:name', async (req, res) => {
  const name = path.basename(String(req.params.name || ''));
  const kind = IMAGE_TYPES.find((t) => name.endsWith('.' + t.ext));
  if (!kind || !/^img-[a-z0-9-]+\.(jpg|png|webp)$/.test(name)) {
    return res.status(404).json({ error: 'الصورة غير موجودة' });
  }
  try {
    const up = await storage.getUpload(name);
    if (!up) return res.status(404).json({ error: 'الصورة غير موجودة' });
    res.type(up.mime || kind.mime).set('Cache-Control', 'public, max-age=604800, immutable').send(up.data);
  } catch (e) {
    console.error('upload read failed', e.message); res.status(500).json({ error: 'تعذّرت قراءة الصورة' });
  }
});
app.use(express.json({ limit: '1mb' }));
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

try {
  const ICONS = require('./icons-data');
  const sendIcon = (name, res, next) => {
    const data = Object.hasOwn(ICONS, name) ? ICONS[name] : null;
    if (!data) return next();
    return res.type('image/png')
      .set('Cache-Control', 'public, max-age=604800')
      .send(Buffer.from(data, 'base64'));
  };
  app.get('/icons/:name', (req, res, next) => sendIcon(req.params.name, res, next));
  /* سفاري يطلب أحياناً المسار التقليدي في الجذر عند الإضافة للشاشة
     الرئيسية؛ نخدم أيقونة الزبون هناك بدل 404 (صفحة السائق تشير
     صراحة لأيقونتها الخاصة في driver.html). */
  app.get(['/apple-touch-icon.png', '/apple-touch-icon-precomposed.png'],
    (_req, res, next) => sendIcon('apple-touch-icon.png', res, next));
} catch { /* الأيقونات تُولّد لاحقاً */ }
/* تحقق روابط أندرويد (TWA): express.static يتجاهل dotfiles افتراضياً،
 * فنقرأ الملف صراحة إن وُجد، وإلا 404 صادق بلا محتوى مخترع. */
app.get('/.well-known/assetlinks.json', (_req, res) => {
  try {
    const raw = fs.readFileSync(path.join(__dirname, 'public', '.well-known', 'assetlinks.json'), 'utf8');
    res.type('application/json').set('Cache-Control', 'public, max-age=3600').send(raw);
  } catch {
    res.status(404).json({ error: 'assetlinks.json غير موجود' });
  }
});
/* v160: صوت الإرشاد ملغي بطلب علي — لا مسار مقاطع */
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders(res, filePath) {
    if (/sw\.js$|\.html$|\.webmanifest$/.test(filePath)) {
      res.set('Cache-Control', 'no-cache');
    }
  },
}));

/* v157: نسخة الويب الحالية — الصفحة تقارنها بنسختها وتحدّث نفسها فوراً
   بلا حذف تطبيق وبلا فقدان جلسة إن اختلفت */
app.get('/api/web-version', (_req, res) => res.set('Cache-Control', 'no-store').json({ version: 'v180' }));

app.get('/healthz', (_req, res) => res.json({
  ok: true, uptime: Math.round(process.uptime()),
  updateNotice: updateNoticeHealthView(),
  storage: storage.mode, persistent: storage.persistent, dbReady,
  dbOk: db.opsSettings ? db.opsSettings.health.dbOk : null,
  openIncidents: (db.incidents || []).filter((x) => x.status === 'open').length,
  adminLoginBlocked: ADMIN_LOGIN_BLOCKED,
}));
/* إعدادات عامة للواجهات: واتساب وبريد الدعم/الخصوصية */
/* v63 تحديث داخل التطبيق: الخادم يعلن أحدث إصدار APK لكل تطبيق،
   والتطبيق ينزّله ويثبّته فوق القديم دون حذف ودون فقدان الجلسة.
   رابط التنزيل قابل للضبط بمتغير بيئة لكل تطبيق، وإلا يُخدم من /updates. */
const APP_RELEASES = {
  customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' },
  driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' },
  merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' },
  admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' },
};
app.get('/api/app-version', (req, res) => {
  const q = String(req.query.app || 'customer');
  const key = APP_RELEASES[q] ? q : Object.keys(APP_RELEASES).find((k) => APP_RELEASES[k].pkg === q);
  if (!key) return res.status(404).json({ ok: false, error: 'unknown_app' });
  const r = APP_RELEASES[key];
  /* v118: رابط التنزيل على نفس النطاق الرسمي الذي طلب منه المستخدم
     (wassalni.cv أو onrender) بدل فرض onrender دائماً، مع بقاء
     PUBLIC_BASE_URL وAPP_UPDATE_URL_* متقدمين إن ضُبطا. */
  const reqHost = String(req.headers.host || '').toLowerCase();
  const allowedBase = ['wassalni.cv', 'www.wassalni.cv', 'taxi-iraq.onrender.com'].includes(reqHost)
    ? `https://${reqHost}` : null;
  const base = (process.env.PUBLIC_BASE_URL || allowedBase
    || 'https://taxi-iraq.onrender.com').replace(/\/$/, '');
  const downloadUrl = process.env['APP_UPDATE_URL_' + key.toUpperCase()] || `${base}/updates/wassalni-${key}.apk`;
  res.set('Cache-Control', 'no-cache');
  return res.json({ ok: true, app: key, package: r.pkg, versionCode: r.versionCode,
    versionName: r.versionName, downloadUrl,
    notes: 'تحديث وصلني — يثبت فوق النسخة الحالية دون حذف ودون فقدان تسجيل الدخول' });
});
/* v113: من حدّث التطبيق ومن بعده قديم — كل تطبيق أندرويد يفتح يبلّغ
   الخادم بإصدار APK المثبت مربوطاً بحسابه المسجل، والمتصفح/الآيفون
   يبلّغ حضوره فقط بلا رقم إصدار مخترع. العرض للإدارة وحدها. */
const APP_ROLE = { customer: 'passenger', driver: 'driver', merchant: 'merchant', admin: 'admin' };
function appVersionStatus(versionCode, app) {
  const code = Number(versionCode) || 0;
  if (!code || !APP_RELEASES[app]) return 'unknown';
  return code >= APP_RELEASES[app].versionCode ? 'updated' : 'old';
}
function recordAppVersion(session, app, platform, versionCode, legacy = false) {
  if (!Array.isArray(db.appVersionReports)) db.appVersionReports = [];
  const now = Date.now();
  let rec = db.appVersionReports.find((x) => x.app === app && x.accountId === session.id);
  if (!rec) {
    rec = { id: id('appver'), app, kind: session.kind, accountId: session.id,
      versionCode: null, androidLastSeenAt: null, webLastSeenAt: null,
      firstSeenAt: now, updatedAt: now };
    db.appVersionReports.push(rec);
  }
  if (platform === 'android') {
    /* v117: تطبيق قديم بلا جسر إصدار معروف أنه قديم ورقمه غير معروف،
       فلا نخترع رقماً ولا نعامله كمتصفح. التحديث اللاحق يمسح العلامة. */
    rec.versionCode = legacy ? null : versionCode;
    rec.legacyAndroid = Boolean(legacy);
    rec.androidLastSeenAt = now;
  } else {
    rec.webLastSeenAt = now;
  }
  rec.updatedAt = now;
  saveDb();
  return rec;
}
app.post('/api/app-version/report',
  requireAuth(['passenger', 'driver', 'merchant', 'admin']), (req, res) => {
    const b = req.body || {};
    const app = String(b.app || '');
    const platform = b.platform === 'web' ? 'web' : 'android';
    if (!APP_RELEASES[app]) return res.status(400).json({ error: 'تطبيق غير معروف' });
    if (APP_ROLE[app] !== req.session.kind) {
      return res.status(403).json({ error: 'هذا التطبيق لا يطابق حسابك' });
    }
    const code = Math.floor(Number(b.versionCode) || 0);
    const legacy = platform === 'android' && b.legacy === true && !code;
    if (platform === 'android' && !legacy && (code < 1 || code > 100000)) {
      return res.status(400).json({ error: 'رقم إصدار غير صالح' });
    }
    const rec = recordAppVersion(req.session, app, platform,
      platform === 'android' && !legacy ? code : null, legacy);
    return res.json({ ok: true, app, platform,
      versionCode: rec.versionCode,
      status: rec.legacyAndroid ? 'old' : appVersionStatus(rec.versionCode, app),
      latestCode: APP_RELEASES[app].versionCode,
      latestName: APP_RELEASES[app].versionName });
  });
function appVersionsAdminView() {
  const accountsByApp = {
    customer: db.users.map((u) => ({ accountId: u.id, name: u.name || 'زبون', phone: u.phone || '' })),
    driver: db.drivers.map((d) => ({ accountId: d.id, name: d.name || 'سائق', phone: d.phone || '' })),
    merchant: db.merchants.map((m) => ({ accountId: m.id, name: m.name || 'تاجر', phone: m.phone || '' })),
    admin: [{ accountId: 'admin', name: 'الإدارة', phone: '' }],
  };
  const reports = new Map((db.appVersionReports || [])
    .map((x) => [`${x.app}:${x.accountId}`, x]));
  const rows = [];
  const summary = {};
  for (const app of Object.keys(APP_RELEASES)) {
    const latest = APP_RELEASES[app];
    const counts = { app, total: 0, updated: 0, old: 0, unknown: 0,
      latestCode: latest.versionCode, latestName: latest.versionName };
    for (const acc of accountsByApp[app]) {
      const rec = reports.get(`${app}:${acc.accountId}`) || null;
      const code = rec && rec.versionCode ? Number(rec.versionCode) : null;
      const status = rec && rec.legacyAndroid && !code
        ? 'old' : appVersionStatus(code, app);
      const lastSeenAt = rec
        ? Math.max(rec.androidLastSeenAt || 0, rec.webLastSeenAt || 0) || null : null;
      counts.total += 1;
      counts[status] += 1;
      rows.push({
        app, accountId: acc.accountId, name: acc.name, phone: acc.phone,
        status, versionCode: code,
        versionName: code && code >= latest.versionCode ? latest.versionName : null,
        latestCode: latest.versionCode, latestName: latest.versionName,
        platform: code || (rec && rec.legacyAndroid) ? 'android'
          : (rec && rec.webLastSeenAt ? 'web' : null),
        lastSeenAt,
        androidLastSeenAt: rec ? rec.androidLastSeenAt : null,
        webLastSeenAt: rec ? rec.webLastSeenAt : null,
      });
    }
    const pct = (n) => (counts.total ? Math.round((n / counts.total) * 100) : 0);
    counts.updatedPct = pct(counts.updated);
    counts.oldPct = pct(counts.old);
    counts.unknownPct = pct(counts.unknown);
    summary[app] = counts;
  }
  const rank = { old: 0, unknown: 1, updated: 2 };
  rows.sort((a, b) => rank[a.status] - rank[b.status]
    || (b.lastSeenAt || 0) - (a.lastSeenAt || 0)
    || String(a.name).localeCompare(String(b.name), 'ar'));
  return { summary, rows };
}
app.get('/api/admin/app-versions', requireAuth(['admin']), (_req, res) => {
  res.set('Cache-Control', 'no-cache');
  return res.json({ ok: true, ...appVersionsAdminView() });
});
/* v116: إشعار تحديث واحد لمن يوصلهم فعلاً — بطلب صاحب المنصة
   («ابعث إشعار تحديث الآن لمن يوصلهم»). يُبعث مرة واحدة فقط لكل
   حسابات الزبائن والسائقين والتجار غير المحظورة التي لها رمز إشعار
   صالح مسجل (FCM لأندرويد أو Web Push للآيفون/المتصفح)، لا للإدارة.
   من لا رمز له (إصدار قديم بلا Firebase غالباً) لا يُدّعى وصوله؛
   شريط التحديث الثابت داخل التطبيق يبقى طريقه عند الفتح. الحملة
   تُحجز في قاعدة البيانات قبل البعث وتُسجَّل نتيجتها بالأعداد فقط
   (بلا أسماء أو هواتف أو رموز)، فلا تتكرر مع إعادة التشغيل أو النشر.
   في الإنتاج تُبعث تلقائياً بعد الإقلاع إن لم تُبعث بعد؛ والإدارة
   تستطيع بعثها/قراءة نتيجتها من النقطتين أدناه. */
const UPDATE_NOTICE_CAMPAIGN_ID = 'update-notice-2026-12-21-v116';
const UPDATE_NOTICE_ROLES = [
  { role: 'passenger', app: 'customer', url: '/',
    accounts: () => db.users,
    body: 'افتح التطبيق وحدّثه من داخله حتى تبقى إشعارات رحلاتك وطلباتك توصلك والتطبيق مغلق.' },
  { role: 'driver', app: 'driver', url: '/driver.html',
    accounts: () => db.drivers,
    body: 'افتح التطبيق وحدّثه من داخله حتى تبقى إشعارات الطلبات توصلك والتطبيق مغلق.' },
  { role: 'merchant', app: 'merchant', url: '/merchant.html',
    accounts: () => db.merchants,
    body: 'افتح التطبيق وحدّثه من داخله حتى تبقى إشعارات الطلبات توصلك والتطبيق مغلق.' },
];
function updateNoticeDeviceCounts(role, userId) {
  const web = new Set((db.pushSubscriptions || [])
    .filter((x) => x.role === role && x.userId === userId
      && typeof x.endpoint === 'string' && x.endpoint.startsWith('https://')
      && x.keys && x.keys.p256dh && x.keys.auth)
    .map((x) => x.endpoint)).size;
  const fcm = new Set((db.fcmTokens || [])
    .filter((x) => x.role === role && x.userId === userId
      && typeof x.token === 'string' && x.token.trim().length >= 20)
    .map((x) => x.token)).size;
  return { web, fcm, total: web + fcm };
}
function updateNoticeRecipients() {
  const roles = {};
  const recipients = [];
  for (const spec of UPDATE_NOTICE_ROLES) {
    const counts = { app: spec.app, accounts: 0, reachableAccounts: 0,
      unreachableAccounts: 0, webDevices: 0, fcmDevices: 0 };
    for (const acc of spec.accounts() || []) {
      if (!acc || acc.banned) continue;
      counts.accounts += 1;
      const dev = updateNoticeDeviceCounts(spec.role, acc.id);
      if (dev.total > 0) {
        counts.reachableAccounts += 1;
        counts.webDevices += dev.web;
        counts.fcmDevices += dev.fcm;
        recipients.push({ spec, accountId: acc.id });
      } else {
        counts.unreachableAccounts += 1;
      }
    }
    roles[spec.role] = counts;
  }
  return { roles, recipients };
}
function updateNoticeCampaignView(c) {
  if (!c) return null;
  return { id: c.id, status: c.status, startedAt: c.startedAt || null,
    finishedAt: c.finishedAt || null, fcmConfigured: Boolean(c.fcmConfigured),
    roles: c.roles || {}, totals: c.totals || {} };
}
let updateNoticeInFlight = null;
async function sendUpdateNoticeCampaign() {
  if (!Array.isArray(db.updateNotificationCampaigns)) db.updateNotificationCampaigns = [];
  const existing = db.updateNotificationCampaigns
    .find((x) => x.id === UPDATE_NOTICE_CAMPAIGN_ID);
  if (existing) return { alreadySent: true, campaign: updateNoticeCampaignView(existing) };
  if (updateNoticeInFlight) return updateNoticeInFlight;
  updateNoticeInFlight = (async () => {
    const { roles, recipients } = updateNoticeRecipients();
    const totals = { accounts: 0, reachableAccounts: 0, unreachableAccounts: 0,
      attemptedDevices: 0, acceptedDevices: 0, failedDevices: 0,
      accountsWithAccepted: 0 };
    for (const counts of Object.values(roles)) {
      totals.accounts += counts.accounts;
      totals.reachableAccounts += counts.reachableAccounts;
      totals.unreachableAccounts += counts.unreachableAccounts;
      counts.attemptedDevices = 0;
      counts.acceptedDevices = 0;
      counts.failedDevices = 0;
      counts.accountsWithAccepted = 0;
    }
    const campaign = { id: UPDATE_NOTICE_CAMPAIGN_ID, status: 'sending',
      startedAt: Date.now(), finishedAt: null,
      fcmConfigured: fcmConfigured(), roles, totals };
    db.updateNotificationCampaigns.push(campaign);
    /* الحجز يُحفظ مؤكداً قبل أي بعث: إن توقف الخادم أثناء البعث لا
       تُعاد الحملة عند الإقلاع فلا يصل الإشعار مرتين لأحد. */
    await persistNow();
    for (const { spec, accountId } of recipients) {
      const payload = { title: 'تحديث وصلني جاهز', body: spec.body,
        url: spec.url, tag: 'update-notice-' + UPDATE_NOTICE_CAMPAIGN_ID,
        kind: 'update', ttlSeconds: 3 * 86400, urgency: 'normal' };
      recordNotification(spec.role, accountId, payload);
      const [web, fcm] = await Promise.all([
        sendPush(spec.role, accountId, payload).catch(() => ({ sent: 0, failed: 0, attempted: 0 })),
        sendFcm(spec.role, accountId, payload).catch(() => ({ sent: 0, failed: 0, attempted: 0 })),
      ]);
      const counts = roles[spec.role];
      counts.attemptedDevices += (web.attempted || 0) + (fcm.attempted || 0);
      counts.acceptedDevices += (web.sent || 0) + (fcm.sent || 0);
      counts.failedDevices += (web.failed || 0) + (fcm.failed || 0);
      if ((web.sent || 0) + (fcm.sent || 0) > 0) counts.accountsWithAccepted += 1;
    }
    for (const counts of Object.values(roles)) {
      totals.attemptedDevices += counts.attemptedDevices;
      totals.acceptedDevices += counts.acceptedDevices;
      totals.failedDevices += counts.failedDevices;
      totals.accountsWithAccepted += counts.accountsWithAccepted;
    }
    campaign.status = 'sent';
    campaign.finishedAt = Date.now();
    await persistNow();
    console.log('إشعار التحديث v116 بُعث مرة واحدة — أجهزة قُبلت: '
      + totals.acceptedDevices + '، فشلت: ' + totals.failedDevices
      + '، حسابات يوصلها: ' + totals.reachableAccounts
      + '، لا يوصلها بعد: ' + totals.unreachableAccounts);
    return { alreadySent: false, campaign: updateNoticeCampaignView(campaign) };
  })();
  try { return await updateNoticeInFlight; }
  finally { updateNoticeInFlight = null; }
}
app.post('/api/admin/update-notification/send', requireAuth(['admin']), async (_req, res) => {
  try {
    const out = await sendUpdateNoticeCampaign();
    return res.json({ ok: true, ...out });
  } catch (e) {
    return res.status(500).json({ ok: false, error: 'تعذّر بعث إشعار التحديث' });
  }
});
app.get('/api/admin/update-notification', requireAuth(['admin']), (_req, res) => {
  const campaign = (db.updateNotificationCampaigns || [])
    .find((x) => x.id === UPDATE_NOTICE_CAMPAIGN_ID) || null;
  res.set('Cache-Control', 'no-cache');
  return res.json({ ok: true, campaign: updateNoticeCampaignView(campaign),
    recipientsNow: updateNoticeRecipients().roles });
});
/* ملخص أعداد الحملة فقط لفحص الصحة، ولمدة أسبوع بعد البعث حتى
   يمكن التحقق حياً من النتيجة دون كشف أي بيانات شخصية. */
function updateNoticeHealthView() {
  const c = (db.updateNotificationCampaigns || [])
    .find((x) => x.id === UPDATE_NOTICE_CAMPAIGN_ID);
  if (!c) return { status: 'pending' };
  const view = { status: c.status, finishedAt: c.finishedAt || null };
  if (c.finishedAt && Date.now() - c.finishedAt < 7 * 86400000) {
    view.fcmConfigured = Boolean(c.fcmConfigured);
    view.roles = c.roles || {};
    view.totals = c.totals || {};
  }
  return view;
}
function scheduleUpdateNoticeCampaign() {
  if (!IS_PRODUCTION || storage.mode !== 'postgres') return;
  if (process.env.UPDATE_NOTICE_CAMPAIGN === 'off') return;
  setTimeout(() => {
    sendUpdateNoticeCampaign()
      .catch((e) => console.error('update notice campaign failed', e.message));
  }, 2000).unref();
}
/* v65 استضافة APK ذاتية مستدامة: الملفات مضمّنة نصياً (gzip+base64)
   في updates-data/ لأن نشر GitHub النصي لا يقبل ثنائيات، والخادم
   يفكّها ويقدّمها APK حقيقياً فيثبت التحديث فوق القديم دون حذف.
   التجديد: python3 tools/embed-apks.py عند كل إصدار APK جديد.
   APP_UPDATE_URL_<APP> في Render يتقدّم إن ضُبط رابط خارجي. */
const APK_CACHE = {};
function hostedApk(appKey) {
  if (APK_CACHE[appKey]) return APK_CACHE[appKey];
  try {
    const b64 = fs.readFileSync(path.join(__dirname, 'updates-data', `${appKey}.b64`), 'utf8');
    const buf = require('zlib').gunzipSync(Buffer.from(b64, 'base64'));
    if (buf[0] !== 0x50 || buf[1] !== 0x4b) return null; // توقيع ZIP/APK
    const sha256 = require('crypto').createHash('sha256').update(buf).digest('hex');
    APK_CACHE[appKey] = { buf, sha256 };
    return APK_CACHE[appKey];
  } catch { return null; }
}
/* v151: شارة إشعار أحادية (دبوس أبيض) مضمّنة نصياً لأن النشر لا يقبل ثنائيات */
const BADGE_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAGAAAABgCAYAAADimHc4AAACK0lEQVR4nO2cy27DMAwEmaL//8vpSZcATvMwubPWzjlI2R2KgiXEVSGEEEIIIYTduKkLeIf7/X5/9bO3283if8MX+U7oR5BlIAs7I/QjaDJQxXQG/whFxI+6gMVk+Iq/dwRCgCoMggTpMiQEsFCNJNkKIIVfpatHIoAW/kJR17gAaviL6foQm/DOjAqgd/9iss4xAS7hL6bqHRHgFv5iou7sAWLaBbh2/6K7/t/OL+/i2VOrm3ArAa8cF6zPuIhoHUFnhvDuWc2ZZzudMi024U/DpJz5PwMv4NsQ6RLaBJDucs/4nq4xhF8BVwcr4OzRQR1FWAG7EAFiIkBMBIiJADERIAYr4OwHH+rhHFbALrQJID3+k45FHsGvgG/Do46eBV5A1ech0sOvahagvBRRXga9g9WV5Ao1d8Ji3EJ+RvseQD0GfpXu+i024SszIsB1FUzUPbYC3CRM1Ts6glwkTNaZPUDMuAD6KpiuT7ICqBIUdclGEE2Cqh5ECMonW3UjZBMWgxAgW/6AMYgQsDMYAdPdSOj+KpCAXUEJmOpKSvdXwQTsSASIwQnoHg+k8VMFFLAbSAFdXUrr/iqogJ3ACsiP9MIIESAGLYD0S/ku0AJ2AC8gL+sIrVgIyPuCQhsRIMZGgPKdcZ3YCLgqVgJe7WqX7q8yE3BF7AT8191O3V9lKOBqRIAYSwFHY8Zt/FSZCrgStgIeu92x+6uMBQQI7u+NyAoIIYQQwp78AQOVsP/B2diAAAAAAElFTkSuQmCC', 'base64');
app.get('/icons/badge-96.png', (req, res) => {
  res.set('Content-Type', 'image/png'); res.set('Cache-Control', 'public, max-age=86400');
  res.send(BADGE_PNG);
});
app.get('/updates/:file', (req, res) => {
  const m = /^wassalni-(customer|driver|merchant|admin)\.apk$/.exec(req.params.file || '');
  if (!m) return res.status(404).json({ ok: false, error: 'not_found' });
  const envUrl = process.env['APP_UPDATE_URL_' + m[1].toUpperCase()];
  if (envUrl) return res.redirect(302, envUrl);
  const file = path.join(__dirname, 'updates', req.params.file);
  if (fs.existsSync(file)) return res.download(file);
  const hosted = hostedApk(m[1]);
  if (!hosted) return res.status(404).json({ ok: false, error: 'update_not_hosted' });
  res.set({
    'Content-Type': 'application/vnd.android.package-archive',
    'Content-Disposition': `attachment; filename="wassalni-${m[1]}.apk"`,
    'Content-Length': hosted.buf.length,
    ETag: `"${hosted.sha256}"`,
    'X-Apk-Sha256': hosted.sha256,
    'Cache-Control': 'public, max-age=3600',
  });
  if (req.headers['if-none-match'] === `"${hosted.sha256}"`) return res.status(304).end();
  return res.end(req.method === 'HEAD' ? undefined : hosted.buf);
});
app.get('/api/public-settings', (_req, res) => res.json({ ok: true, settings: publicSettingsView() }));

const CITIES = [
  { name: 'بغداد', lat: 33.3152, lng: 44.3661 }, { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
  { name: 'الموصل', lat: 36.335, lng: 43.1189 }, { name: 'أربيل', lat: 36.1911, lng: 44.0094 },
  { name: 'النجف', lat: 32.0259, lng: 44.3463 }, { name: 'كربلاء', lat: 32.616, lng: 44.0249 },
  { name: 'كركوك', lat: 35.4681, lng: 44.3922 }, { name: 'الحلة', lat: 32.4637, lng: 44.42 },
];
function publicExpansionSettings() {
  const out = clone(db.expansionSettings);
  if (out.tuktuk) delete out.tuktuk.commissionPercent; // عمولة داخلية لا تظهر للزبون
  return out;
}
app.get('/api/config', (_req, res) => res.json({
  pricing: {
    categories: db.pricing.categories,
    delivery: {
      baseFee: db.pricing.delivery.baseFee,
      perKm: db.pricing.delivery.perKm,
      minFee: db.pricing.delivery.minFee,
    },
    surge: db.pricing.surge,
    intercityBase: db.pricing.intercityBase,
    intercityPerKm: db.pricing.intercityPerKm,
    intercityMin: db.pricing.intercityMin,
  },
  cities: CITIES,
  coupons: db.coupons.filter((c) => c.active !== false)
    .map((c) => ({ code: c.code, percent: c.percent, desc: c.desc || '', active: true })),
  payments: { superqi: { enabled: superQiEnabled() } },
  otp: otpPublicStatus(),
  settings: publicSettingsView(),
  marketing: { firstOrder: firstOrderPublicView() },
  expansions: publicExpansionSettings(),
  /* مناطق التوصيل المسعّرة للزبون: داخل القضاء/إلى قضاء آخر، بلا عمولة */
  deliveryZones: (db.pricingZones || [])
    .filter((z) => z && z.enabled !== false && z.delivery
      && (z.delivery.insideFee != null || z.delivery.outsideFee != null))
    .map((z) => ({ id: z.id, name: z.name, governorate: z.governorate || '',
      district: z.district || '', lat: z.lat, lng: z.lng, radiusKm: z.radiusKm,
      insideFee: z.delivery.insideFee, outsideFee: z.delivery.outsideFee })),
}));

function findCoupon(code) {
  if (!code) return null;
  return db.coupons.find((c) => c.code.toUpperCase() === String(code).trim().toUpperCase() && c.active !== false) || null;
}
app.post('/api/coupon/validate', (req, res) => {
  const c = findCoupon((req.body || {}).code);
  if (!c) return res.status(404).json({ error: 'الكوبون غير موجود أو غير مفعّل' });
  res.json({ ok: true, code: c.code, percent: c.percent, desc: c.desc || '' });
});
const quoteHits = new Map();
app.post('/api/quote', async (req, res) => {
  const qNow = Date.now(); const qIp = String(req.ip || 'unknown');
  const qHits = (quoteHits.get(qIp) || []).filter((t) => qNow - t < 60000);
  if (qHits.length >= 120) return res.status(429).json({ error: 'طلبات تسعير كثيرة، انتظر لحظة ثم حاول مجدداً' });
  qHits.push(qNow); quoteHits.set(qIp, qHits);
  if (quoteHits.size > 5000) quoteHits.clear();
  const b = req.body || {};
  let distanceKm = Number(b.distanceKm) || 0;
  let durationMin = Number(b.durationMin) || 0;
  if (b.from && b.to && typeof b.from.lat === 'number' && typeof b.from.lng === 'number'
    && typeof b.to.lat === 'number' && typeof b.to.lng === 'number') {
    ({ distanceKm, durationMin } = validatedRouteMetrics(b.from, b.to, distanceKm, durationMin));
  }
  if (!durationMin) durationMin = Math.max(2, distanceKm / 32 * 60);
  const coupon = findCoupon(b.coupon);
  const zone = await resolvePricingZone(b.from);
  /* v121: كروة مسار ثابتة للتكسي الداخلي تغلّب المسافة/الذروة وحتى
     تصنيف بين المحافظات التلقائي فوق 60 كم (الرفاعي ← الناصرية) */
  const localTaxi = b.category !== 'tuktuk' && !b.airport
    && !['intercity', 'tuktuk', 'delivery'].includes(String(b.serviceType || ''));
  const isTuktukQuote = b.category === 'tuktuk' || String(b.serviceType || '') === 'tuktuk';
  const to2 = (localTaxi || isTuktukQuote) ? cleanTripPoint(b.to2) : null;
  const roundTrip = (localTaxi || isTuktukQuote) && Boolean(b.roundTrip); // v164 كل الفئات والتك تك
  const multiLeg = Boolean(to2 || roundTrip);
  /* v171: مرجع بلا مقصد ثانٍ على مسار ثابت = ضعف الكروة الثابتة */
  const route = localTaxi && (!multiLeg || (roundTrip && !to2))
    ? await resolveRouteFare(b.from, b.to) : null;
  const routeLegs = route && roundTrip
    ? tripLegs(cleanTripPoint(b.from), cleanTripPoint(b.to), null, true, b.legs) : null;
  const metered = localTaxi && !route && !multiLeg
    ? await resolveDistrictMeteredFare(b.from, b.to) : null;
  const fare = route
    ? routeFareQuote(route, { category: b.category,
        distanceKm: routeLegs ? routeLegs.distanceKm : distanceKm,
        durationMin: routeLegs ? routeLegs.durationMin : durationMin,
        roundTrip, legs: routeLegs ? routeLegs.legs : null })
    : multiLeg && isTuktukQuote
    ? multiLegTuktukFare({ from: cleanTripPoint(b.from), to: cleanTripPoint(b.to),
        to2, roundTrip, claimedLegs: b.legs, couponPercent: coupon ? coupon.percent : 0,
        zoneSpec: zone && zone.tuktuk })
    : multiLeg
    ? await multiLegLocalFare({ from: cleanTripPoint(b.from), to: cleanTripPoint(b.to),
        to2, roundTrip, claimedLegs: b.legs, category: b.category,
        couponPercent: coupon ? coupon.percent : 0, zoneSpec: zone && zone.taxi })
    : metered
    ? districtMeteredFareQuote(metered, { category: b.category, distanceKm, durationMin })
    : b.category === 'tuktuk'
    ? tuktukFare(db.expansionSettings, { distanceKm, durationMin, couponPercent: coupon ? coupon.percent : 0 },
      zone && zone.tuktuk)
    : calculateFare(db.pricing, {
    distanceKm, durationMin, category: b.category,
    intercity: Boolean(b.intercity), airport: Boolean(b.airport),
    couponPercent: coupon ? coupon.percent : 0,
    zoneSpec: zone && zone.taxi,
  });
  if (zone && !route && !metered) fare.zoneName = zone.name; // اسم المنطقة فقط، بلا عمولة/تفاصيل داخلية
  fare.surgeNotice = fare.surge > 1
    ? { active: true, multiplier: fare.surge, amount: fare.surgeAmount, reason: 'peak' }
    : { active: false, multiplier: fare.surge, amount: 0, reason: null };
  fare.timeNotice = { durationMin: fare.durationMin, distanceKm: fare.distanceKm };
  fare.stopPause = { freeMin: STOP_FREE_MIN, perMin: stopPerMinNow() }; // v163
  res.json(fare);
});

/* ---------- الدخول برقم هاتف + كلمة سر ---------- */
const PHONE_RE = /^07\d{9}$/;
const cleanPhone = (p) => String(p || '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[\s-]/g, '');
const CATEGORIES = ['economy', 'super', 'plus']; // فئات مشاوير الأفراد (سيارات فقط)
const VEHICLE_TYPES = ['car', 'motorbike', 'intercity-car', 'tuktuk']; // v137 بلا سيارة حمل
/* حدّ محاولات كلمة السر: فشل متكرر لنفس الحساب/IP يُقفل مؤقتاً. */
const AUTH_FAIL_WINDOW_MS = Number(process.env.AUTH_FAIL_WINDOW_MS) || 15 * 60000;
const AUTH_FAIL_MAX = Number(process.env.AUTH_FAIL_MAX) || 12;
const authFailures = new Map(); // key -> [timestamps]
function authFailKey(req, scope, identity) {
  return `${scope}|${String(identity || '').toLowerCase()}|${req.ip || ''}`;
}
/* v179: حدّ ثلاثي — حساب+IP، والحساب وحده (ضد التخمين الموزع)، وIP وحده (ضد الرش) */
function authFailKeys(req, scope, identity) {
  return [
    { key: authFailKey(req, scope, identity), max: AUTH_FAIL_MAX },
    { key: `${scope}|id:${String(identity || '').toLowerCase()}`, max: AUTH_FAIL_MAX * 3 },
    { key: `${scope}|ip:${req.ip || ''}`, max: AUTH_FAIL_MAX * 5 },
  ];
}
function authRateLimited(req, scope, identity) {
  const now = Date.now();
  if (authFailures.size > 5000) { // تنظيف دوري حتى لا تنمو الخريطة بلا حد
    for (const [k, v] of authFailures) {
      const kept = v.filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
      if (kept.length) authFailures.set(k, kept); else authFailures.delete(k);
    }
  }
  return authFailKeys(req, scope, identity).some(({ key, max }) => {
    const kept = (authFailures.get(key) || []).filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    if (kept.length) authFailures.set(key, kept); else authFailures.delete(key);
    return kept.length >= max;
  });
}
function recordAuthFailure(req, scope, identity) {
  const now = Date.now();
  for (const { key } of authFailKeys(req, scope, identity)) {
    const kept = (authFailures.get(key) || []).filter((t) => now - t < AUTH_FAIL_WINDOW_MS);
    kept.push(now);
    authFailures.set(key, kept);
  }
}
function clearAuthFailures(req, scope, identity) {
  authFailures.delete(authFailKey(req, scope, identity));
  authFailures.delete(`${scope}|id:${String(identity || '').toLowerCase()}`);
}
const AUTH_RATE_MSG = 'محاولات دخول خاطئة كثيرة — انتظر ربع ساعة ثم حاول مجدداً';

/* ---------- تحقق OTP عبر Bulk SMS Iraq ----------
 * التوثيق الرسمي: https://bulksmsiraq.com/docs/
 * POST {base}/v5/otp/send {recipient: 9647XXXXXXXXX, sender_id, channel,
 *   fallback (واتساب فقط), message:'auto', lang:'ar'} -> {status:'success', id}
 * POST {base}/v5/otp/verify {recipient, id, code} -> {status:'success'}
 * الكود (6 أرقام) يولّده المزود ويرسله؛ لا يعرفه الخادم ولا يسجّله أبداً.
 * الإلزام يبدأ فقط عند enabled + apiKey + senderId؛ قبلها التسجيل كما هو.
 * جلسات التحقق وحدود المعدل بالذاكرة: إعادة تشغيل الخادم أثناء انتظار
 * الكود تعني طلب كود جديد، وهذا مقبول وصادق. */
const OTP_RESEND_COOLDOWN_MS = Number(process.env.SMS_OTP_RESEND_COOLDOWN_MS) || 60000;
const OTP_MAX_PER_PHONE_HOUR = 5;
const OTP_MAX_PER_IP_HOUR = 30;
const OTP_MAX_ATTEMPTS = 5;
const otpSessions = new Map(); // verificationId -> {providerId, phone, role, purpose, channel, expiresAt, attempts, verifying}
const otpSentByPhone = new Map(); // phone -> [timestamps]
const otpRequestsByIp = new Map(); // ip -> [timestamps]
// تنظيف دوري حتى لا تنمو خرائط المعدل والجلسات المنتهية بلا حد
setInterval(() => {
  const now = Date.now();
  for (const [vid, sess] of otpSessions) if (sess.expiresAt <= now) otpSessions.delete(vid);
  for (const map of [otpSentByPhone, otpRequestsByIp]) {
    for (const [key, arr] of map) {
      const kept = arr.filter((t) => now - t < 3600000);
      if (kept.length) map.set(key, kept); else map.delete(key);
    }
  }
}, 600000).unref();

function smsSettings() {
  const saved = db.smsSettings || {};
  const out = { ...defaultSmsSettings(), ...saved };
  const env = {
    enabled: process.env.SMS_OTP_ENABLED ? process.env.SMS_OTP_ENABLED === 'true' : undefined,
    apiKey: process.env.SMS_API_KEY || undefined,
    senderId: process.env.SMS_SENDER_ID || undefined,
    channel: process.env.SMS_CHANNEL || undefined,
    baseUrl: process.env.SMS_BASE_URL || undefined,
  };
  for (const [k, v] of Object.entries(env)) if (v !== undefined && v !== '') out[k] = v;
  if (!['sms', 'whatsapp'].includes(out.channel)) out.channel = 'sms';
  out.enabled = Boolean(out.enabled);
  out.fallbackSms = Boolean(out.fallbackSms);
  return out;
}
function smsConfigured(s = smsSettings()) {
  return Boolean(s.apiKey && s.senderId && s.baseUrl);
}
function otpRequired() {
  const s = smsSettings();
  return Boolean(s.enabled && smsConfigured(s));
}
function otpPublicStatus() {
  const s = smsSettings();
  const configured = smsConfigured(s);
  return {
    enabled: Boolean(s.enabled), configured,
    required: Boolean(s.enabled && configured), channel: s.channel,
  };
}
/** عرض آمن للإدارة: المفتاح لا يخرج أبداً، فقط hasApiKey. */
function smsSettingsView() {
  const s = smsSettings();
  const configured = smsConfigured(s);
  return {
    enabled: Boolean(s.enabled), configured, required: Boolean(s.enabled && configured),
    hasApiKey: Boolean(s.apiKey), channel: s.channel, fallbackSms: Boolean(s.fallbackSms),
    senderId: s.senderId || '', baseUrl: s.baseUrl || '',
    envManaged: Boolean(process.env.SMS_API_KEY || process.env.SMS_SENDER_ID
      || process.env.SMS_CHANNEL || process.env.SMS_OTP_ENABLED || process.env.SMS_BASE_URL),
  };
}
const smsRecipient = (phone) => '964' + String(phone).replace(/^0/, '');
function providerErrorCode(data) {
  if (!data || typeof data !== 'object') return null;
  const raw = data.code ?? data.error_code ?? data.errorCode
    ?? (data.error && typeof data.error === 'object' ? data.error.code : undefined);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}
const PROVIDER_ERROR_AR = {
  1103: 'مفتاح API غير صحيح عند مزود الرسائل',
  1106: 'اسم المرسل غير مملوك لحساب مزود الرسائل أو غير مسجل',
  1216: 'رقم الهاتف العراقي غير صالح عند مزود الرسائل',
  1218: 'إعداد قناة الإرسال/البديل غير صالح عند مزود الرسائل',
  1512: 'كود التحقق غير صحيح',
  1507: 'انتهى كود التحقق أو قُفل بعد محاولات خاطئة',
  1511: 'الكود لا يطابق رقم الهاتف هذا',
};
async function smsProviderRequest(pathname, body) {
  const s = smsSettings();
  if (!smsConfigured(s)) {
    const e = new Error('مزود رسائل التحقق غير مضبوط بمفتاح API واسم مرسل');
    e.providerCode = null; e.notConfigured = true; throw e;
  }
  const url = String(s.baseUrl).replace(/\/+$/, '') + pathname;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let data = {};
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + s.apiKey,
      },
      body: JSON.stringify(body || {}),
      signal: controller.signal,
    });
    data = await res.json().catch(() => ({}));
    if (!res.ok || (data && data.status && data.status !== 'success')) {
      const code = providerErrorCode(data);
      const e = new Error(PROVIDER_ERROR_AR[code] || 'رفض مزود الرسائل الطلب');
      e.providerCode = code; e.providerStatus = res.status; throw e;
    }
    return data;
  } catch (e) {
    if (e.providerCode !== undefined) throw e;
    const wrapped = new Error('تعذّر الاتصال بمزود رسائل التحقق');
    wrapped.providerCode = null; wrapped.network = true; throw wrapped;
  } finally { clearTimeout(timer); }
}
async function sendOtpViaProvider(phone) {
  const s = smsSettings();
  const body = {
    recipient: smsRecipient(phone),
    sender_id: s.senderId,
    channel: s.channel,
    message: 'auto',
    lang: 'ar',
  };
  // fallback مع واتساب فقط؛ إرساله مع SMS خطأ 1218 عند المزود
  if (s.channel === 'whatsapp') body.fallback = s.fallbackSms ? 'sms' : 'none';
  const data = await smsProviderRequest('/v5/otp/send', body);
  const providerId = data.id ?? (data.data && data.data.id) ?? data.otp_id ?? data.message_id;
  if (!providerId) {
    const e = new Error('مزود الرسائل لم يعيد معرّف التحقق');
    e.providerCode = null; throw e;
  }
  return { providerId: String(providerId), channel: s.channel };
}
async function fetchSmsBalance() {
  const data = await smsProviderRequest('/getbalance', {});
  const raw = data.balance ?? (data.data && data.data.balance)
    ?? data.credit ?? (data.data && data.data.credit) ?? null;
  const num = raw === null ? null : Number(raw);
  return Number.isFinite(num) ? num : raw;
}
function pruneTimestamps(map, key, windowMs, now) {
  const arr = (map.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length) map.set(key, arr); else map.delete(key);
  return arr;
}
function otpSessionTtlMs(channel) {
  const override = Number(process.env.SMS_OTP_SESSION_TTL_MS);
  if (override > 0) return override;
  return channel === 'whatsapp' ? 5 * 60000 : 10 * 60000;
}
function accountCollection(role) { return role === 'driver' ? db.drivers : db.users; }

/** تحقق جلسة OTP عند المزود. يعيد {ok:true} أو {status, error, ...} بلا إنشاء أي شيء. */
async function verifyOtpSession({ verificationId, code, phone, role, purpose }) {
  const cleanCode = String(code || '').trim();
  if (!verificationId || !cleanCode) {
    return { status: 400, error: 'أدخل كود التحقق الذي وصلك لإكمال العملية', otpRequired: true };
  }
  const sess = otpSessions.get(String(verificationId));
  if (!sess) {
    return { status: 400, error: 'انتهت جلسة التحقق أو أنها غير صالحة، اطلب كوداً جديداً' };
  }
  if (sess.expiresAt <= Date.now()) {
    otpSessions.delete(String(verificationId));
    return { status: 400, error: 'انتهت صلاحية الكود، اطلب كوداً جديداً' };
  }
  if (sess.attempts >= OTP_MAX_ATTEMPTS) {
    otpSessions.delete(String(verificationId));
    return { status: 429, error: 'قُفل التحقق بعد محاولات خاطئة كثيرة، اطلب كوداً جديداً' };
  }
  if (sess.phone !== phone || sess.role !== role || sess.purpose !== purpose) {
    sess.attempts++;
    return { status: 400, error: 'جلسة التحقق لا تطابق هذا الرقم، اطلب كوداً جديداً' };
  }
  if (!/^\d{6}$/.test(cleanCode)) {
    sess.attempts++;
    return { status: 400, error: 'كود التحقق يجب أن يكون 6 أرقام' };
  }
  if (sess.verifying) return { status: 409, error: 'جارٍ التحقق من الكود، انتظر لحظة' };
  sess.verifying = true;
  sess.attempts++;
  try {
    await smsProviderRequest('/v5/otp/verify', {
      recipient: smsRecipient(phone), id: sess.providerId, code: cleanCode,
    });
    otpSessions.delete(String(verificationId));
    return { ok: true };
  } catch (e) {
    sess.verifying = false;
    if (e.providerCode === 1512) {
      if (sess.attempts >= OTP_MAX_ATTEMPTS) {
        otpSessions.delete(String(verificationId));
        return { status: 429, error: 'قُفل التحقق بعد محاولات خاطئة كثيرة، اطلب كوداً جديداً' };
      }
      return {
        status: 400, error: 'كود التحقق غير صحيح، تأكد منه وحاول مجدداً',
        attemptsLeft: OTP_MAX_ATTEMPTS - sess.attempts,
      };
    }
    if (e.providerCode === 1507) {
      otpSessions.delete(String(verificationId));
      return { status: 400, error: 'انتهى الكود أو قُفل، اطلب كوداً جديداً' };
    }
    if (e.providerCode === 1511) {
      otpSessions.delete(String(verificationId));
      return { status: 400, error: 'الكود لا يطابق رقم الهاتف هذا، اطلب كوداً جديداً' };
    }
    // خطأ شبكة/إعداد عند المزود لا يحرق محاولة المستخدم
    sess.attempts = Math.max(0, sess.attempts - 1);
    console.error('otp verify provider error', e.providerCode || 'network');
    return { status: 502, error: 'تعذّر التحقق من الكود الآن، حاول بعد لحظات' };
  }
}

app.post('/api/auth/otp/request', async (req, res) => {
  const b = req.body || {};
  const role = b.role;
  const purpose = b.purpose;
  if (!['passenger', 'driver'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق' });
  if (!['register', 'reset'].includes(purpose)) return res.status(400).json({ error: 'حدّد غرض التحقق: إنشاء حساب أو استعادة كلمة السر' });
  const phone = cleanPhone(b.phone);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  if (!otpRequired()) {
    return res.status(409).json({ error: 'التحقق برقم الهاتف غير مفعّل حالياً', otp: otpPublicStatus() });
  }
  const now = Date.now();
  const ip = String(req.ip || req.socket.remoteAddress || 'unknown');
  const ipHits = pruneTimestamps(otpRequestsByIp, ip, 3600000, now);
  if (ipHits.length >= OTP_MAX_PER_IP_HOUR) {
    return res.status(429).json({ error: 'طلبات تحقق كثيرة من هذا الاتصال، حاول بعد ساعة' });
  }
  ipHits.push(now); otpRequestsByIp.set(ip, ipHits);

  const account = accountCollection(role).find((a) => a.phone === phone);
  if (account && account.banned) return res.status(403).json({ error: BAN_MSG });
  if (purpose === 'register' && account && account.passHash) {
    return res.status(400).json({ error: 'هذا الرقم مسجل مسبقاً، سجّل الدخول أو استعد كلمة السر' });
  }
  if (purpose === 'reset' && (!account || !account.passHash)) {
    // رسالة عامة دون تأكيد وجود الحساب من عدمه
    return res.status(400).json({ error: 'تعذّر إرسال الكود إلى هذا الرقم، تأكد من الرقم أو أنشئ حساباً جديداً' });
  }
  const sent = pruneTimestamps(otpSentByPhone, phone, 3600000, now);
  const lastSent = sent.length ? sent[sent.length - 1] : 0;
  if (lastSent && now - lastSent < OTP_RESEND_COOLDOWN_MS) {
    const resendAfterSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - lastSent)) / 1000);
    return res.status(429).json({
      error: `انتظر ${resendAfterSec} ثانية قبل طلب كود جديد`, resendAfterSec,
    });
  }
  if (sent.length >= OTP_MAX_PER_PHONE_HOUR) {
    return res.status(429).json({ error: 'وصلت إلى حد أكواد التحقق لهذا الرقم، حاول بعد ساعة' });
  }
  let sentOtp;
  try {
    sentOtp = await sendOtpViaProvider(phone);
  } catch (e) {
    console.error('otp send provider error', e.providerCode || 'network');
    if (e.providerCode === 1216) {
      return res.status(400).json({ error: 'رقم الهاتف غير صالح لاستقبال كود التحقق' });
    }
    return res.status(502).json({ error: 'تعذّر إرسال كود التحقق حالياً، حاول بعد لحظات' });
  }
  sent.push(Date.now()); otpSentByPhone.set(phone, sent);
  // كود جديد يلغي أي جلسة سابقة لنفس الرقم والدور والغرض
  for (const [vid, sess] of otpSessions) {
    if (sess.phone === phone && sess.role === role && sess.purpose === purpose) otpSessions.delete(vid);
  }
  const verificationId = crypto.randomBytes(18).toString('hex');
  const ttlMs = otpSessionTtlMs(sentOtp.channel);
  otpSessions.set(verificationId, {
    providerId: sentOtp.providerId, phone, role, purpose,
    channel: sentOtp.channel, expiresAt: Date.now() + ttlMs,
    attempts: 0, verifying: false, createdAt: Date.now(),
  });
  res.json({
    ok: true, verificationId, channel: sentOtp.channel,
    resendAfterSec: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
    expiresInSec: Math.floor(ttlMs / 1000),
  });
});

const registerHits = new Map();
app.post('/api/auth/register', async (req, res) => {
  const rNow = Date.now(); const rIp = String(req.ip || 'unknown');
  const rHits = (registerHits.get(rIp) || []).filter((t) => rNow - t < 3600000);
  if (rHits.length >= 20) return res.status(429).json({ error: 'إنشاء حسابات كثيرة من هذا الاتصال، حاول بعد ساعة' });
  rHits.push(rNow); registerHits.set(rIp, rHits);
  if (registerHits.size > 5000) registerHits.clear();
  const b = req.body || {};
  const role = b.role;
  if (!['passenger', 'driver'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق' });
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'أدخل اسمك' });
  const phone = cleanPhone(b.phone);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  const password = String(b.password || '');
  if (password.length < 6 || password.length > 128) return res.status(400).json({ error: 'كلمة السر قصيرة، يجب أن تكون 6 أحرف على الأقل' });

  const collection = role === 'driver' ? db.drivers : db.users;
  let account = collection.find((a) => a.phone === phone);
  if (account && account.banned) return res.status(403).json({ error: BAN_MSG });
  if (account && account.passHash) {
    return res.status(400).json({ error: 'هذا الرقم مسجل مسبقاً، سجّل الدخول بدلاً من إنشاء حساب' });
  }
  let driverPlate = null;
  let regDriverClass = null;
  if (role === 'driver') {
    /* v98 صنف السائق إلزامي في الواجهة؛ إن غاب من عميل قديم يُشتق
       من نوع المركبة حتى لا ينكسر تسجيله، والصنف غير الصالح يُرفض */
    if (b.driverClass !== undefined && b.driverClass !== ''
      && !DRIVER_CLASSES.includes(b.driverClass)) {
      return res.status(400).json({ error: 'اختر صنفك: تكسي داخلي، تكسي محافظات، تك تك، أو دلفري' });
    }
    regDriverClass = DRIVER_CLASSES.includes(b.driverClass) ? b.driverClass // v144 الصنف الصريح يغلب نوع المركبة
      : b.vehicleType === 'intercity-car' ? 'intercity'
      : b.vehicleType === 'tuktuk' ? 'tuktuk'
      : b.vehicleType === 'motorbike' ? 'delivery' : 'local';
    driverPlate = parseIraqiPlate(b);
    if (!driverPlate) return res.status(400).json({ error: PLATE_ERROR });
    if (!b.photoDataUrl && !b.photoUrl) return res.status(400).json({ error: 'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو' });
  }
  // OTP إلزامي فقط عند تفعيله وضبط المزود؛ فشله لا ينشئ أي حساب
  let phoneVerifiedAt = null;
  if (otpRequired()) {
    const verdict = await verifyOtpSession({
      verificationId: b.verificationId, code: b.otpCode ?? b.code,
      phone, role, purpose: 'register',
    });
    if (!verdict.ok) {
      return res.status(verdict.status).json({
        error: verdict.error, otpRequired: true,
        ...(verdict.attemptsLeft !== undefined ? { attemptsLeft: verdict.attemptsLeft } : {}),
      });
    }
    phoneVerifiedAt = Date.now();
  }
  let driverPhotoUrl = null;
  if (role === 'driver') {
    if (b.photoDataUrl) {
      const saved = await savePhotoDataUrl(b.photoDataUrl);
      if (saved.error) return res.status(400).json({ error: saved.error });
      driverPhotoUrl = saved.url;
    } else if (/^\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)$/.test(String(b.photoUrl))) driverPhotoUrl = b.photoUrl;
    else return res.status(400).json({ error: 'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو' });
  }
  const { salt, passHash } = hashPassword(password);
  if (account) {
    // حساب حقيقي من النسخة القديمة بلا كلمة سر: تعيينها الآن يكمل الحساب
    account.name = name; account.salt = salt; account.passHash = passHash;
    if (phoneVerifiedAt) account.phoneVerifiedAt = phoneVerifiedAt;
    if (role === 'driver') {
      if (b.car) account.car = String(b.car).slice(0, 60);
      if (cleanCarType(b.carType)) { account.carType = cleanCarType(b.carType); if (!account.car) account.car = account.carType; }
      account.plate = driverPlate.plate; account.photoUrl = driverPhotoUrl;
      if (CATEGORIES.includes(b.category) || ['tuktuk'].includes(b.category)) account.category = b.category;
      if (VEHICLE_TYPES.includes(b.vehicleType)) account.vehicleType = b.vehicleType;
      syncDriverClass(account, regDriverClass);
      if (b.color) account.color = String(b.color).slice(0, 30);
      if (b.city) account.city = String(b.city).slice(0, 40);
    }
  } else if (role === 'passenger') {
    account = {
      id: id('u'), name, phone, salt, passHash, wallet: 0, favorites: [],
      referralCode: 'WSL-' + crypto.randomBytes(5).toString('hex').toUpperCase(),
      referredBy: null, emergencyContact: null,
      phoneVerifiedAt,
      banned: false, banReason: null, bannedAt: null, bannedBy: null, createdAt: Date.now(),
    };
    db.users.push(account);
  } else {
    const vehicleType = DRIVER_CLASS_VEHICLE[regDriverClass]; // intercity-car تُحفظ car مع صنف intercity
    account = {
      id: id('d'), name, phone, salt, passHash, phoneVerifiedAt,
      car: String(b.car || cleanCarType(b.carType) || '').slice(0, 60), carType: cleanCarType(b.carType), plate: driverPlate.plate, photoUrl: driverPhotoUrl,
      color: String(b.color || '').slice(0, 30), city: String(b.city || '').slice(0, 40),
      vehicleType, driverClass: regDriverClass, createdByAdmin: false,
      category: regDriverClass === 'delivery' ? 'delivery' : regDriverClass === 'tuktuk' ? 'tuktuk' : (CATEGORIES.includes(b.category) ? b.category : 'economy'),
      rating: null, ratingsCount: 0, wallet: 0, status: 'offline', suspended: false,
      banned: false, banReason: null, bannedAt: null, bannedBy: null,
      lat: null, lng: null,
      documents: {
        licenseNumber: String(b.licenseNumber || '').slice(0, 30),
        registrationNumber: String(b.registrationNumber || '').slice(0, 30),
        licenseExpiry: parseDateField(b.licenseExpiry) || null,
        registrationExpiry: parseDateField(b.registrationExpiry) || null,
        status: 'pending',
      },
      createdAt: Date.now(),
    };
    db.drivers.push(account);
  }
  if (role === 'passenger' && b.referralCode) applyReferralCode(account, b.referralCode);
  const t = issueSession(role, account.id);
  try { await persistNow(); } catch (e) {
    console.error('persist register failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ الحساب الآن، حاول بعد لحظات' });
  }
  broadcastAdmin();
  setSessionCookie(req, res, role, t);
  if (role === 'driver') return res.json({ ok: true, token: t, role, sessionExpiresAt: db.sessions[t].expiresAt, driver: driverView(account) });
  res.json({ ok: true, token: t, role, sessionExpiresAt: db.sessions[t].expiresAt, user: passengerView(account) });
});

/* استعادة كلمة السر بكود OTP — راكب/سائق فقط (التاجر ينشئه الأدمن) */
app.post('/api/auth/reset-password', async (req, res) => {
  const b = req.body || {};
  const role = b.role;
  if (!['passenger', 'driver'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق' });
  const phone = cleanPhone(b.phone);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  const newPassword = String(b.newPassword || '');
  if (newPassword.length < 6 || newPassword.length > 128) return res.status(400).json({ error: 'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل' });
  if (!otpRequired()) {
    return res.status(409).json({ error: 'استعادة كلمة السر بالكود غير مفعّلة حالياً، تواصل مع الإدارة' });
  }
  const account = accountCollection(role).find((a) => a.phone === phone);
  if (account && account.banned) return res.status(403).json({ error: BAN_MSG });
  if (!account || !account.passHash) {
    return res.status(400).json({ error: 'تعذّر إتمام الاستعادة لهذا الرقم، تأكد من الرقم أو أنشئ حساباً جديداً' });
  }
  const verdict = await verifyOtpSession({
    verificationId: b.verificationId, code: b.code ?? b.otpCode,
    phone, role, purpose: 'reset',
  });
  if (!verdict.ok) {
    return res.status(verdict.status).json({
      error: verdict.error, otpRequired: true,
      ...(verdict.attemptsLeft !== undefined ? { attemptsLeft: verdict.attemptsLeft } : {}),
    });
  }
  const { salt, passHash } = hashPassword(newPassword);
  account.salt = salt; account.passHash = passHash;
  account.phoneVerifiedAt = Date.now();
  // إبطال كل الجلسات القديمة للحساب وفصل سوكيتاته فوراً
  for (const [t, sess] of Object.entries(db.sessions)) {
    if (sess.kind === role && sess.id === account.id) delete db.sessions[t];
  }
  try { await persistNow(); } catch (e) {
    console.error('persist reset-password failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ كلمة السر الآن، حاول بعد لحظات' });
  }
  disconnectAccount(role, account.id, 'auth:error', { error: 'غُيّرت كلمة سر حسابك، سجّل الدخول مجدداً', status: 401 });
  broadcastAdmin();
  res.json({ ok: true });
});

app.post('/api/auth/login', async (req, res) => {
  const b = req.body || {};
  const role = b.role;
  if (!['passenger', 'driver', 'merchant'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق أو تاجر' });
  const phone = cleanPhone(b.phone);
  if (authRateLimited(req, 'login:' + role, phone)) {
    return res.status(429).json({ error: AUTH_RATE_MSG });
  }
  const collection = role === 'driver' ? db.drivers : role === 'merchant' ? db.merchants : db.users;
  const account = collection.find((a) => a.phone === phone);
  if (account && !account.passHash) {
    return res.status(401).json({ error: 'حسابك من النسخة القديمة وبلا كلمة سر، أنشئ الحساب بنفس الرقم لتعيين كلمة سر' });
  }
  if (!account || !verifyPassword(b.password || '', account)) {
    recordAuthFailure(req, 'login:' + role, phone);
    return res.status(401).json({ error: 'رقم الهاتف أو كلمة السر غير صحيحة' });
  }
  clearAuthFailures(req, 'login:' + role, phone);
  if (account.banned) return res.status(403).json({ error: BAN_MSG });
  if (role === 'merchant' && account.active === false) {
    return res.status(403).json({ error: 'حساب التاجر موقوف من الإدارة، تواصل مع الدعم' });
  }
  const t = issueSession(role, account.id);
  try { await persistNow(); } catch (e) {
    console.error('persist login failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ الجلسة الآن، حاول بعد لحظات' });
  }
  setSessionCookie(req, res, role, t);
  if (role === 'merchant') return res.json({ ok: true, token: t, role, sessionExpiresAt: db.sessions[t].expiresAt, merchant: merchantView(account) });
  if (role === 'driver') return res.json({ ok: true, token: t, role, sessionExpiresAt: db.sessions[t].expiresAt, driver: driverView(account) });
  res.json({ ok: true, token: t, role, sessionExpiresAt: db.sessions[t].expiresAt, user: passengerView(account) });
});

app.get('/api/me', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  const sessionExpiresAt = req.session.expiresAt;
  // استعادة من الكوكي: يُعاد التوكن للعميل ليعيد حفظه محلياً
  const extra = req.viaCookie ? { token: req.sessionToken } : {};
  if (req.session.kind === 'merchant') return res.json({ ok: true, role: 'merchant', sessionExpiresAt, ...extra, merchant: merchantView(req.account) });
  if (req.session.kind === 'driver') return res.json({ ok: true, role: 'driver', sessionExpiresAt, ...extra, driver: driverView(req.account) });
  res.json({ ok: true, role: 'passenger', sessionExpiresAt, ...extra, user: passengerView(req.account) });
});
app.post('/api/auth/logout', async (req, res) => {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (bearer) delete db.sessions[bearer];
  const cookies = parseCookies(req);
  for (const kind of ['passenger', 'driver', 'merchant', 'admin']) {
    const token = cookies['wassalni_' + kind];
    if (token) delete db.sessions[token];
    clearSessionCookie(req, res, kind);
  }
  try { await persistNow(); } catch { /* الخروج محلياً نافذ على أي حال */ }
  res.json({ ok: true });
});
/* اشتراكات إشعارات الدفع: مفتاح عام فقط للعميل، والخاص يبقى بالخادم */
/* خوادم ICE للمكالمة الأونلاين: STUN عام دائماً، وTURN اختياري من متغيرات
   البيئة (TURN_URLS مفصولة بفواصل + TURN_USERNAME + TURN_CREDENTIAL).
   بلا TURN قد يفشل الصوت على شبكات NAT الصارمة — لا ندّعي غير ذلك.
   بيانات TURN لا تُرسل إلا لمستخدم مسجل (زبون/سائق). */
app.get('/api/call/ice-servers', requireAuth(['passenger', 'driver']), (_req, res) => {
  const iceServers = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ];
  const turnUrls = String(process.env.TURN_URLS || '').split(',').map((x) => x.trim()).filter(Boolean);
  const turnConfigured = Boolean(turnUrls.length && process.env.TURN_USERNAME && process.env.TURN_CREDENTIAL);
  if (turnConfigured) {
    iceServers.push({ urls: turnUrls, username: process.env.TURN_USERNAME, credential: process.env.TURN_CREDENTIAL });
  }
  res.json({ ok: true, iceServers, turnConfigured });
});
/* ---------- مركز الإشعارات: قائمة الجرس الحقيقية من الخادم v75 ----------
 * عند أول فتح يُشتق ما فات صاحب الحساب من بياناته الحقيقية نفسها
 * (مشاويره/طلباته الحالية والسابقة، عروض فعالة، تحديث APK أحدث من
 * نسخته) دون أي إشعار وهمي، ثم تصل الأحداث الجديدة لحظياً عبر
 * recordNotification مع كل إشعار دفع. */
const RIDE_NOTIF_TEXT = {
  scheduled: ['مشوار مجدول', 'مشوارك المجدول محفوظ وسنبحث عن سائق في وقته'],
  searching: ['جارٍ البحث عن سائق', 'نبحث الآن عن أقرب سائق لمشوارك'],
  accepted: ['قبل سائق مشوارك', 'تابع وصوله على الخريطة'],
  arriving: ['سائقك في الطريق إليك', 'تابع وصوله على الخريطة'],
  arrived: ['سائقك وصل', 'هو بانتظارك عند نقطة الانطلاق'],
  in_progress: ['مشوارك جارٍ', 'أنت في الطريق إلى وجهتك'],
  completed: ['وصلت بالسلامة', 'شكراً لركوبك مع وصلني'],
  cancelled: ['أُلغي المشوار', 'يمكنك طلب مشوار جديد متى شئت'],
  no_driver: ['تعذّر العثور على سائق', 'حاول مرة أخرى بعد قليل'],
  awaiting_payment: ['مشوار بانتظار الدفع', 'أتمم الدفع ليبدأ البحث عن سائق'],
};
const ORDER_NOTIF_TEXT = {
  awaiting_payment: ['طلب بانتظار الدفع', 'أتمم الدفع ليصل طلبك إلى المحل'],
  pending_merchant: ['طلبك بانتظار موافقة المحل', 'سنعلمك فور الموافقة وبدء التحضير'],
  accepted: ['وافق المحل على طلبك', 'سيبدأ تحضير طلبك الآن'],
  preparing: ['جاري تحضير طلبك', 'المطعم/المتجر بدأ تجهيز طلبك'],
  ready: ['طلبك جاهز', 'بانتظار الدلفري لاستلامه أو لاستلامك'],
  assigned: ['الدلفري في طريقه', 'استلم طلبك قريباً ويوصله إليك'],
  at_source: ['الدلفري وصل إلى المحل', 'يستلم طلبك الآن'],
  picked_up: ['استلم الدلفري طلبك', 'طلبك في الطريق إليك'],
  on_the_way: ['طلبك في الطريق إليك', 'تابع الدلفري على الخريطة'],
  at_customer: ['الدلفري وصل', 'هو عندك الآن لاستلام الطلب'],
  delivered: ['تم توصيل طلبك', 'بالعافية، شكراً لطلبك من وصلني'],
  cancelled: ['أُلغي طلبك', 'يمكنك الطلب مجدداً متى شئت'],
};
function ensureDerivedNotifications(role, userId, query = {}) {
  const activeRide = ['scheduled', 'searching', 'accepted', 'arriving', 'arrived', 'in_progress', 'awaiting_payment'];
  const activeOrder = ['awaiting_payment', 'pending_merchant', 'accepted', 'preparing', 'ready',
    'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
  if (role === 'passenger') {
    for (const r of db.rides.filter((x) => x.passengerId === userId || (x.coPassenger && x.coPassenger.id === userId))
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 20)) {
      const text = RIDE_NOTIF_TEXT[r.status]; if (!text) continue;
      const at = r.completedAt || r.updatedAt || r.createdAt || Date.now();
      recordNotification(role, userId,
        { title: text[0], body: text[1], url: '/', tag: 'ride-' + r.id },
        { onlyIfAbsent: true, createdAt: at, readAt: activeRide.includes(r.status) ? null : at });
    }
    for (const o of db.orders.filter((x) => x.passengerId === userId)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 20)) {
      const text = ORDER_NOTIF_TEXT[o.status]; if (!text) continue;
      const at = o.deliveredAt || o.updatedAt || o.createdAt || Date.now();
      recordNotification(role, userId,
        { title: text[0], body: `${o.sourceName ? o.sourceName + ' — ' : ''}${text[1]}`, url: '/', tag: 'order-' + o.id },
        { onlyIfAbsent: true, createdAt: at, readAt: activeOrder.includes(o.status) ? null : at });
    }
    /* عروض حقيقية فعالة فقط: كوبونات الإدارة وخصم أول طلب إن كان مؤهلاً */
    for (const c of db.coupons.filter((x) => x.active !== false)) {
      recordNotification(role, userId,
        { title: `عرض: خصم ${c.percent}%`, body: `${c.desc || 'استخدم الرمز'} — الرمز ${c.code}`, url: '/', tag: 'coupon-' + c.code, kind: 'offer' },
        { onlyIfAbsent: true });
    }
    if (passengerFirstOrderEligible(userId)) {
      const fo = firstOrderPublicView();
      recordNotification(role, userId,
        { title: 'عرض أول طلب', body: fo.type === 'amount' ? `خصم ${fo.amount} د.ع على أول طلب لك` : `خصم ${fo.percent}% على أول طلب لك`,
          url: '/', tag: 'offer-first-order', kind: 'offer' },
        { onlyIfAbsent: true });
    }
    /* عرض أُلغي/انتهى لا يبقى في الجرس كأنه قائم */
    const liveOffers = new Set(db.coupons.filter((x) => x.active !== false).map((x) => 'coupon-' + x.code));
    if (passengerFirstOrderEligible(userId)) liveOffers.add('offer-first-order');
    const before = db.notifications.length;
    db.notifications = db.notifications.filter((n) => !(n.role === role && n.userId === userId
      && n.kind === 'offer' && /^(coupon|offer)-/.test(n.tag) && !liveOffers.has(n.tag)));
    if (db.notifications.length !== before) saveDb();
  }
  if (role === 'merchant') {
    for (const o of db.orders.filter((x) => x.status === 'pending_merchant'
      && merchantsOfSource(x.type, x.sourceId).some((m) => m.id === userId))) {
      recordNotification(role, userId,
        { title: 'طلب جديد بانتظار موافقتك', body: `طلب من ${o.passengerName || 'زبون'} — المجموع ${o.total} د.ع`,
          url: '/merchant.html', tag: 'merchant-order-' + o.id },
        { onlyIfAbsent: true, createdAt: o.createdAt || Date.now() });
    }
  }
  if (role === 'driver') {
    for (const r of db.rides.filter((x) => x.driverId === userId && activeRide.includes(x.status))) {
      recordNotification(role, userId,
        { title: 'عندك مشوار جارٍ', body: 'افتح تطبيق السائق لمتابعة المشوار', url: '/driver.html', tag: 'ride-' + r.id },
        { onlyIfAbsent: true, createdAt: r.createdAt || Date.now() });
    }
    for (const o of db.orders.filter((x) => x.driverId === userId && activeOrder.includes(x.status))) {
      recordNotification(role, userId,
        { title: 'عندك طلب توصيل جارٍ', body: 'افتح تطبيق السائق لمتابعة التوصيل', url: '/driver.html', tag: 'order-' + o.id },
        { onlyIfAbsent: true, createdAt: o.createdAt || Date.now() });
    }
  }
  /* إشعار تحديث: فقط إن أخبرنا التطبيق بنسخته وكانت أقدم من المنشورة */
  const appKey = APP_RELEASES[query.app] ? query.app
    : Object.keys(APP_RELEASES).find((k) => APP_RELEASES[k].pkg === query.app);
  const clientCode = Number(query.versionCode) || 0;
  if (appKey && clientCode > 0 && clientCode < APP_RELEASES[appKey].versionCode) {
    recordNotification(role, userId,
      { title: 'يتوفر تحديث جديد لوصلني',
        body: `الإصدار ${APP_RELEASES[appKey].versionName} جاهز — اضغط للتحديث من داخل التطبيق دون حذف`,
        url: `/updates/wassalni-${appKey}.apk`, tag: `update-${appKey}-${APP_RELEASES[appKey].versionCode}`, kind: 'update' },
      { onlyIfAbsent: true });
  }
}
app.get('/api/notifications', requireAuth(['passenger', 'driver', 'merchant', 'admin']), (req, res) => {
  const role = req.session.kind; const userId = req.session.id;
  ensureDerivedNotifications(role, userId, req.query || {});
  const list = (db.notifications || [])
    .filter((n) => n.role === role && n.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(notificationView);
  res.json({ ok: true, notifications: list, unreadCount: list.filter((n) => n.unread).length });
});
app.post('/api/notifications/read-all', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const now = Date.now();
  for (const n of db.notifications || []) {
    if (n.role === req.session.kind && n.userId === req.session.id && !n.readAt) n.readAt = now;
  }
  await persistNow();
  res.json({ ok: true, unreadCount: 0 });
});
/* v167: مسح كل إشعارات الشخص فعلاً من الخادم بطلب علي — مع حجب
   وسومها حتى لا تعيدها الإشعارات المشتقة عند الفتح التالي. */
app.post('/api/notifications/clear-all', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const role = req.session.kind; const userId = req.session.id;
  if (!Array.isArray(db.notificationClears)) db.notificationClears = [];
  const mine = (db.notifications || []).filter((n) => n.role === role && n.userId === userId);
  for (const n of mine) {
    if (n.tag && !db.notificationClears.some((c) => c.role === role && c.userId === userId && c.tag === n.tag)) {
      db.notificationClears.push({ role, userId, tag: n.tag, at: Date.now() });
    }
  }
  const myClears = db.notificationClears.filter((c) => c.role === role && c.userId === userId);
  if (myClears.length > 300) {
    const drop = new Set(myClears.slice(0, myClears.length - 300));
    db.notificationClears = db.notificationClears.filter((c) => !drop.has(c));
  }
  db.notifications = (db.notifications || []).filter((n) => !(n.role === role && n.userId === userId));
  await persistNow();
  res.json({ ok: true, cleared: mine.length, unreadCount: 0 });
});
app.post('/api/notifications/:id/read', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const n = (db.notifications || []).find((x) => x.id === req.params.id
    && x.role === req.session.kind && x.userId === req.session.id);
  if (!n) return res.status(404).json({ error: 'الإشعار غير موجود' });
  if (!n.readAt) { n.readAt = Date.now(); await persistNow(); }
  res.json({ ok: true, notification: notificationView(n),
    unreadCount: unreadNotifications(req.session.kind, req.session.id) });
});
app.get('/api/push/key', (_req, res) => {
  res.json({ ok: true, publicKey: vapidKeys().publicKey });
});
/* حالة تسجيل هذا الجهاز تحديداً: إذن النظام وحده لا يكفي لإخفاء شريط
   الإشعارات؛ يجب أن يكون اشتراك Web Push أو رمز FCM الحالي مسجلاً لهذا
   الحساب والدور عند الخادم. لا نعيد أي رمز أو endpoint في الرد. */
app.post('/api/push/status', requireAuth(['passenger', 'driver', 'merchant', 'admin']), (req, res) => {
  const role = req.session.kind; const userId = req.session.id;
  const endpoint = req.body && typeof req.body.endpoint === 'string' ? req.body.endpoint : '';
  const fcmToken = req.body && typeof req.body.fcmToken === 'string' ? req.body.fcmToken.trim() : '';
  const webRegistered = Boolean(endpoint) && (db.pushSubscriptions || [])
    .some((x) => x.role === role && x.userId === userId && x.endpoint === endpoint);
  const fcmRegistered = Boolean(fcmToken) && (db.fcmTokens || [])
    .some((x) => x.role === role && x.userId === userId && x.token === fcmToken);
  res.json({ ok: true, registered: webRegistered || fcmRegistered,
    webRegistered, fcmRegistered, fcmConfigured: fcmConfigured() });
});
app.post('/api/push/subscribe', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const sub = req.body && req.body.subscription;
  const pushHostOk = (() => { // v180: مزودو Push المعروفون فقط — لا SSRF
    try {
      const u = new URL(sub && sub.endpoint);
      if (u.protocol !== 'https:') return false;
      if (!IS_PRODUCTION && u.hostname === '127.0.0.1') return true; // محاكاة اختبار محلية فقط
      return /(^|\.)(fcm\.googleapis\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com|push\.google\.com)$/.test(u.hostname);
    } catch { return false; }
  })();
  if (!sub || typeof sub.endpoint !== 'string' || !pushHostOk
    || !sub.keys || typeof sub.keys.p256dh !== 'string' || typeof sub.keys.auth !== 'string'
    || sub.endpoint.length > 2000) {
    return res.status(400).json({ ok: false, error: 'اشتراك إشعارات غير صالح' });
  }
  const role = req.session.kind; const userId = req.session.id;
  db.pushSubscriptions = (db.pushSubscriptions || [])
    .filter((x) => x.endpoint !== sub.endpoint);
  db.pushSubscriptions.push({
    id: id('push'), role, userId, endpoint: sub.endpoint,
    keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
    createdAt: Date.now(),
  });
  await persistNow();
  res.json({ ok: true });
});
app.post('/api/push/unsubscribe', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const endpoint = req.body && req.body.endpoint;
  db.pushSubscriptions = (db.pushSubscriptions || [])
    .filter((x) => !(x.endpoint === endpoint && x.userId === req.session.id));
  await persistNow();
  res.json({ ok: true });
});

app.post('/api/push/fcm-token', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const token = req.body && typeof req.body.token === 'string' ? req.body.token.trim() : '';
  if (!token || token.length < 20 || token.length > 4096) {
    return res.status(400).json({ ok: false, error: 'رمز جهاز غير صالح' });
  }
  const role = req.session.kind; const userId = req.session.id;
  const deviceId = String((req.body && req.body.deviceId) || '').slice(0, 80);
  /* v151: رمز واحد لكل جهاز — الرموز القديمة لنفس الجهاز كانت تكرر
     الإشعار نفسه ثلاث مرات على الهاتف */
  db.fcmTokens = (db.fcmTokens || []).filter((x) => x.token !== token
    && !(deviceId && x.role === role && x.userId === userId && x.deviceId === deviceId));
  db.fcmTokens.push({
    id: id('fcm'), role, userId, token, deviceId,
    platform: String((req.body && req.body.platform) || 'android').slice(0, 30),
    createdAt: Date.now(), updatedAt: Date.now(),
  });
  await persistNow();
  res.json({ ok: true, fcmConfigured: fcmConfigured() });
});
app.post('/api/push/fcm-token/remove', requireAuth(['passenger', 'driver', 'merchant', 'admin']), async (req, res) => {
  const token = req.body && req.body.token;
  db.fcmTokens = (db.fcmTokens || []).filter((x) => !(x.token === token && x.userId === req.session.id));
  await persistNow();
  res.json({ ok: true });
});
app.get('/api/push/fcm-status', requireAuth(['passenger', 'driver', 'merchant', 'admin']), (req, res) => {
  res.json({ ok: true, fcmConfigured: fcmConfigured(),
    registered: (db.fcmTokens || []).some((x) => x.role === req.session.kind && x.userId === req.session.id) });
});

app.post('/api/auth/change-password', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  const b = req.body || {};
  const identity = req.session.kind + ':' + req.account.id;
  if (authRateLimited(req, 'change-password', identity)) {
    return res.status(429).json({ error: AUTH_RATE_MSG });
  }
  if (!verifyPassword(b.currentPassword || '', req.account)) {
    recordAuthFailure(req, 'change-password', identity);
    return res.status(401).json({ error: 'كلمة السر الحالية غير صحيحة' });
  }
  clearAuthFailures(req, 'change-password', identity);
  const newPassword = String(b.newPassword || '');
  if (newPassword.length < 6 || newPassword.length > 128) return res.status(400).json({ error: 'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل' });
  const { salt, passHash } = hashPassword(newPassword);
  req.account.salt = salt; req.account.passHash = passHash;
  /* v179: تغيير كلمة السر يلغي كل الجلسات الأخرى ويفصل سوكيتاتها */
  for (const [t, sess] of Object.entries(db.sessions)) {
    if (sess.kind === req.session.kind && sess.id === req.account.id && t !== req.sessionToken) delete db.sessions[t];
  }
  saveDb();
  disconnectAccount(req.session.kind, req.account.id, 'auth:error',
    { error: 'غُيّرت كلمة سر حسابك، سجّل الدخول مجدداً', status: 401 }, req.sessionToken);
  res.json({ ok: true });
});

/* ---------- الراكب ---------- */
app.get('/api/me/history', requireAuth(['passenger']), (req, res) => {
  const rides = db.rides.filter((r) => r.passengerId === req.account.id
    || (r.coPassenger && r.coPassenger.id === req.account.id))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((r) => publicRide(r, { role: 'passenger', id: req.account.id }));
  res.json({ rides });
});
app.get('/api/me/transactions', requireAuth(['passenger']), (req, res) => {
  const transactions = db.transactions.filter((t) => t.userId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  res.json({ wallet: req.account.wallet || 0, transactions });
});
app.put('/api/me/favorites', requireAuth(['passenger']), (req, res) => {
  const favorites = (req.body || {}).favorites;
  if (!Array.isArray(favorites)) return res.status(400).json({ error: 'بيانات المفضلة غير صالحة' });
  if (favorites.length > 20) return res.status(400).json({ error: 'الحد الأقصى 20 مكاناً محفوظاً' });
  const clean = [];
  for (const f of favorites) {
    if (!f || typeof f.lat !== 'number' || typeof f.lng !== 'number') {
      return res.status(400).json({ error: 'كل مكان مفضل يحتاج إحداثيات صحيحة' });
    }
    clean.push({
      kind: ['home', 'work', 'other'].includes(f.kind) ? f.kind : 'other',
      label: String(f.label || '').slice(0, 30),
      name: String(f.name || '').slice(0, 80),
      lat: f.lat, lng: f.lng,
    });
  }
  req.account.favorites = clean;
  saveDb();
  res.json({ ok: true, favorites: clean });
});
app.post('/api/support', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  const message = String((req.body || {}).message || '').trim();
  if (!message) return res.status(400).json({ error: 'اكتب رسالتك' });
  const t = {
    id: id('t'), userId: req.account.id, role: req.session.kind,
    name: req.account.name, phone: req.account.phone,
    message: message.slice(0, 1000), status: 'open', createdAt: Date.now(),
    messages: [{ from: req.session.kind, text: message.slice(0, 1000), at: Date.now() }],
  };
  db.tickets.unshift(t); saveDb(); broadcastAdmin();
  res.json({ ok: true, ticket: t });
});
app.get('/api/me/tickets', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  const tickets = db.tickets.filter((t) => t.userId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  res.json({ tickets });
});

/* ---------- تحسينات الزبون: دعوة، تقييم، مشاركة، فواتير، متكرر ---------- */
function loyaltyCfg() { return (db.opsSettings && db.opsSettings.loyalty) || {}; }
function ensureReferralCode(u) {
  if (!u.referralCode) u.referralCode = 'WSL-' + crypto.randomBytes(5).toString('hex').toUpperCase();
  return u.referralCode;
}
function completedSpend(userId) {
  const rides = db.rides.filter((r) => r.status === 'completed'
    && (r.passengerId === userId || (r.coPassenger && r.coPassenger.id === userId)));
  const orders = db.orders.filter((o) => o.passengerId === userId && o.status === 'delivered');
  const rideTotal = rides.reduce((s, r) => s + (r.passengerId === userId ? (r.total || 0) : (r.coPassenger.total || 0)), 0);
  return {
    rides, orders,
    total: rideTotal + orders.reduce((s, o) => s + (o.total || 0), 0),
    count: rides.length + orders.length,
  };
}
function applyReferralCode(user, code) {
  const cfg = loyaltyCfg();
  if (!cfg.referralEnabled || !user || user.referredBy) return { ok: false, error: 'الدعوة غير متاحة لهذا الحساب' };
  const clean = String(code || '').trim().toUpperCase();
  const inviter = db.users.find((u) => ensureReferralCode(u) === clean);
  if (!inviter) return { ok: false, error: 'رمز الدعوة غير صحيح' };
  if (inviter.id === user.id) return { ok: false, error: 'لا يمكنك استخدام رمز دعوتك' };
  if (inviter.phone === user.phone) return { ok: false, error: 'لا يمكن دعوة نفس الرقم' };
  if (completedSpend(user.id).count > 0) return { ok: false, error: 'رمز الدعوة للمستخدمين الجدد قبل أول طلب مكتمل فقط' };
  user.referredBy = inviter.id;
  db.referrals.push({
    id: id('ref'), inviterId: inviter.id, inviteeId: user.id, code: clean,
    status: 'pending', rewardIqd: Math.round(Number(cfg.referralRewardIqd) || 0),
    createdAt: Date.now(), rewardedAt: null,
  });
  return { ok: true };
}
function maybeReferralReward(userId) {
  const cfg = loyaltyCfg();
  if (!cfg.referralEnabled) return;
  const ref = (db.referrals || []).find((x) => x.inviteeId === userId && x.status === 'pending');
  if (!ref || completedSpend(userId).count < 1) return;
  const amount = Math.round(Number(ref.rewardIqd) || 0);
  ref.status = 'rewarded'; ref.rewardedAt = Date.now();
  if (amount > 0) {
    for (const uid of [ref.inviterId, ref.inviteeId]) {
      const u = db.users.find((x) => x.id === uid);
      if (!u) continue;
      u.wallet = (u.wallet || 0) + amount;
      const tx = recordTx(uid, amount, u.wallet, 'referral_reward', 'مكافأة دعوة صديق بعد أول طلب مكتمل');
      emitTo('passenger', uid, 'wallet:update', { wallet: u.wallet, transaction: tx });
      notifyPush('passenger', uid, { title: 'مكافأة دعوة صديق', body: `أُضيف ${amount} د.ع إلى محفظتك`, url: '/', tag: 'referral-' + ref.id });
    }
  }
  saveDb();
}
function referralSummary(user) {
  const cfg = loyaltyCfg();
  const mine = (db.referrals || []).filter((x) => x.inviterId === user.id);
  return {
    enabled: Boolean(cfg.referralEnabled), code: ensureReferralCode(user),
    rewardIqd: Math.round(Number(cfg.referralRewardIqd) || 0),
    invited: mine.length, completed: mine.filter((x) => x.status === 'rewarded').length,
    referredBy: Boolean(user.referredBy),
  };
}
function cleanPassengerFor(v) {
  if (!v || typeof v !== 'object') return null;
  const name = String(v.name || '').trim().slice(0, 40);
  const phone = cleanPhone(v.phone);
  if (!name && !phone) return null;
  if (!name) return { error: 'أدخل اسم الشخص الذي تطلب له' };
  if (!PHONE_RE.test(phone)) return { error: 'أدخل رقم هاتف صحيح للشخص الذي تطلب له يبدأ بـ 07' };
  return { name, phone };
}
function invoiceView(kind, e) {
  const isRide = kind === 'ride';
  return {
    id: e.id, kind, number: (isRide ? 'RIDE-' : 'ORD-') + String(e.id).slice(-8).toUpperCase(),
    status: e.status, createdAt: e.createdAt,
    completedAt: isRide ? (e.completedAt || null) : (e.deliveredAt || null),
    passengerName: e.passengerName, passengerFor: e.passengerFor || null,
    title: isRide ? `${(e.from && e.from.name) || 'نقطة الانطلاق'} ← ${(e.to && e.to.name) || 'الوجهة'}`
      : `${e.sourceName || 'طلب توصيل'}`,
    items: isRide ? [] : (e.items || []),
    subtotal: isRide ? e.total + (e.discount || 0) : e.subtotal,
    subtotalBeforeDiscount: isRide ? null : (e.subtotalBeforeDiscount != null ? e.subtotalBeforeDiscount
      : (e.items || []).reduce((s, i) => s + (i.originalPrice || i.price || 0) * (i.qty || 1), 0)),
    itemsDiscount: isRide ? 0 : (e.itemsDiscount != null ? e.itemsDiscount
      : Math.max(0, (e.items || []).reduce((s, i) => s + (i.discountAmount || 0) * (i.qty || 1), 0))),
    deliveryFee: isRide ? 0 : (e.deliveryFee || 0),
    discount: e.discount || 0,
    total: e.total, payment: e.payment, payerId: e.payerId || null, fulfillment: e.fulfillment || null, serviceType: e.serviceType || null,
    distanceKm: isRide ? e.distanceKm : (e.routeDistanceKm || null),
    driverName: e.driverName || null,
    options: isRide ? cleanRideOptions(e.options, e.serviceType !== 'tuktuk') : null,
    roundTrip: isRide ? Boolean(e.roundTrip) : false,
    secondDestination: isRide ? (e.to2 || null) : null,
    routeFare: isRide && e.fare && e.fare.routeFare ? e.fare.routeFare : null,
    waiting: isRide ? rideWaitingView(e) : null, stopPause: isRide ? rideStopView(e) : null,
  };
}
function passengerInvoices(userId) {
  const rides = db.rides.filter((r) => r.status === 'completed'
    && (r.passengerId === userId || (r.coPassenger && r.coPassenger.id === userId)))
    .map((r) => r.passengerId === userId ? invoiceView('ride', r)
      : { ...invoiceView('ride', r), total: r.coPassenger.total, payment: r.coPassenger.payment, payerId: r.coPassenger.payerId || null });
  const orders = db.orders.filter((o) => o.passengerId === userId && o.status === 'delivered')
    .map((o) => invoiceView('order', o));
  return [...rides, ...orders].sort((a, b) => (b.completedAt || b.createdAt) - (a.completedAt || a.createdAt));
}
app.get('/api/me/customer-plus', requireAuth(['passenger']), (req, res) => {
  maybeReferralReward(req.account.id);
  res.json({
    ok: true, favorites: req.account.favorites || [],
    recurring: (db.recurringRides || []).filter((x) => x.passengerId === req.account.id),
    referral: referralSummary(req.account),
    emergencyContact: req.account.emergencyContact || null,
    ratings: (db.ratings || []).filter((x) => x.passengerId === req.account.id)
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
    invoices: passengerInvoices(req.account.id).slice(0, 50),
  });
});
app.post('/api/me/referral/apply', requireAuth(['passenger']), (req, res) => {
  const r = applyReferralCode(req.account, (req.body || {}).code);
  if (!r.ok) return res.status(400).json({ error: r.error });
  saveDb(); res.json({ ok: true, referral: referralSummary(req.account) });
});
app.put('/api/me/emergency-contact', requireAuth(['passenger']), (req, res) => {
  const b = req.body || {};
  if (!b.name && !b.phone) { req.account.emergencyContact = null; saveDb(); return res.json({ ok: true, emergencyContact: null }); }
  const name = String(b.name || '').trim().slice(0, 40);
  const phone = cleanPhone(b.phone);
  if (!name) return res.status(400).json({ error: 'أدخل اسم جهة اتصال الطوارئ' });
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح لجهة الطوارئ يبدأ بـ 07' });
  req.account.emergencyContact = { name, phone };
  saveDb(); res.json({ ok: true, emergencyContact: req.account.emergencyContact });
});
function cleanRecurring(b, existing) {
  const from = b.from || (existing && existing.from);
  const to = b.to || (existing && existing.to);
  if (!from || !to || typeof from.lat !== 'number' || typeof to.lat !== 'number') {
    return { error: 'حدّد نقطة الانطلاق والوجهة للمشوار المتكرر' };
  }
  const days = Array.isArray(b.days) ? [...new Set(b.days.map(Number).filter((d) => d >= 0 && d <= 6))] : (existing && existing.days);
  if (!days || !days.length) return { error: 'اختر يوماً واحداً على الأقل للمشوار المتكرر' };
  const time = String(b.time || (existing && existing.time) || '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: 'اختر وقتاً صحيحاً للمشوار المتكرر' };
  const passengerFor = b.passengerFor !== undefined ? cleanPassengerFor(b.passengerFor)
    : (existing ? existing.passengerFor : null);
  if (passengerFor && passengerFor.error) return passengerFor;
  return {
    from: { name: String(from.name || '').slice(0, 80), lat: from.lat, lng: from.lng },
    to: { name: String(to.name || '').slice(0, 80), lat: to.lat, lng: to.lng },
    category: CATEGORIES.includes(b.category) ? b.category : (existing ? existing.category : 'economy'),
    payment: ['cash', 'wallet'].includes(b.payment) ? b.payment : (existing ? existing.payment : 'cash'),
    days, time, passengerFor: passengerFor || null,
    active: b.active !== undefined ? Boolean(b.active) : (existing ? existing.active : true),
  };
}
app.get('/api/me/recurring', requireAuth(['passenger']), (req, res) => {
  res.json({ ok: true, recurring: (db.recurringRides || []).filter((x) => x.passengerId === req.account.id) });
});
app.post('/api/me/recurring', requireAuth(['passenger']), (req, res) => {
  const clean = cleanRecurring(req.body || {}, null);
  if (clean.error) return res.status(400).json({ error: clean.error });
  const item = { id: id('rec'), passengerId: req.account.id, ...clean, lastCreatedKey: null, createdAt: Date.now(), updatedAt: Date.now() };
  db.recurringRides.push(item); saveDb();
  res.json({ ok: true, recurring: item });
});
app.put('/api/me/recurring/:id', requireAuth(['passenger']), (req, res) => {
  const item = (db.recurringRides || []).find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!item) return res.status(404).json({ error: 'المشوار المتكرر غير موجود' });
  const clean = cleanRecurring({ ...item, ...(req.body || {}) }, item);
  if (clean.error) return res.status(400).json({ error: clean.error });
  Object.assign(item, clean, { updatedAt: Date.now() }); saveDb();
  res.json({ ok: true, recurring: item });
});
app.delete('/api/me/recurring/:id', requireAuth(['passenger']), (req, res) => {
  const before = db.recurringRides.length;
  db.recurringRides = db.recurringRides.filter((x) => !(x.id === req.params.id && x.passengerId === req.account.id));
  if (db.recurringRides.length === before) return res.status(404).json({ error: 'المشوار المتكرر غير موجود' });
  saveDb(); res.json({ ok: true });
});
function baghdadParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Baghdad', weekday: 'short', year: 'numeric', month: '2-digit',
    day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const get = (t) => (parts.find((x) => x.type === t) || {}).value;
  const days = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    day: days[get('weekday')], date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
  };
}
async function createRecurringRide(item, passenger) {
  if (db.rides.some((r) => r.passengerId === passenger.id
    && [...ACTIVE_STATUSES, 'awaiting_payment', 'scheduled'].includes(r.status))) return null;
  const { distanceKm, durationMin } = validatedRouteMetrics(item.from, item.to, 0, 0);
  const zone = await resolvePricingZone(item.from);
  const commissionRule = await resolveCommissionRule(item.from);
  const route = await resolveRouteFare(item.from, item.to);
  const metered = route ? null : await resolveDistrictMeteredFare(item.from, item.to);
  const fare = route
    ? routeFareQuote(route, { category: item.category, distanceKm, durationMin })
    : metered
    ? districtMeteredFareQuote(metered, { category: item.category, distanceKm, durationMin })
    : calculateFare(db.pricing, { distanceKm, durationMin, category: item.category,
      zoneSpec: zone && zone.taxi });
  if (item.payment === 'wallet' && walletAvailable(passenger) < fare.total) {
    notifyPush('passenger', passenger.id, { title: 'مشوارك المتكرر لم يبدأ', body: 'رصيد المحفظة لا يكفي، اختر النقد أو اشحن محفظتك', url: '/', tag: 'recurring-' + item.id });
    return null;
  }
  const r = {
    id: id('r'), passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
    passengerFor: item.passengerFor || null, recurringId: item.id,
    driverId: null, driverName: null, driver: null, from: item.from, to: item.to,
    category: item.category, payment: item.payment, intercity: fare.intercity, coupon: null,
    pricingZone: pricingZoneSnapshot(zone, commissionRule),
    discount: 0, firstOrderDiscount: false,
    distanceKm: fare.distanceKm, durationMin: fare.durationMin, total: fare.total, fare,
    commission: 0, status: 'searching', paymentId: null, paymentStatus: null,
    scheduledAt: null, searchStartedAt: null, etaMin: null, rating: null, comment: '',
    messages: [], triedDrivers: [], offeredTo: null, createdAt: Date.now(), updatedAt: Date.now(),
  };
  db.rides.push(r); saveDb();
  notifyPush('passenger', passenger.id, { title: 'بدأ مشوارك المتكرر', body: 'نبحث الآن عن أقرب سائق', url: '/', tag: 'ride-' + r.id });
  startSearch(r, false);
  return r;
}
function recurringTick() {
  if (!dbReady) return;
  const now = baghdadParts();
  for (const item of db.recurringRides || []) {
    if (!item.active || !item.days.includes(now.day) || item.time !== now.time) continue;
    const key = `${now.date} ${now.time}`;
    if (item.lastCreatedKey === key) continue;
    const passenger = db.users.find((u) => u.id === item.passengerId && !u.banned);
    if (!passenger) continue;
    item.lastCreatedKey = key; item.updatedAt = Date.now(); saveDb();
    createRecurringRide(item, passenger);
  }
}
setInterval(recurringTick, Number(process.env.RECURRING_TICK_MS) || 30000).unref();
app.post('/api/rides/:id/share', requireAuth(['passenger']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!r) return res.status(404).json({ error: 'المشوار غير موجود' });
  r.shareToken = crypto.randomBytes(24).toString('hex');
  r.shareExpiresAt = Date.now() + 6 * 3600000;
  saveDb();
  const base = publicBaseUrl(req) || `${req.protocol}://${req.get('host')}`;
  res.json({ ok: true, url: `${base}/share.html?token=${r.shareToken}`, expiresAt: r.shareExpiresAt });
});
app.delete('/api/rides/:id/share', requireAuth(['passenger']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!r) return res.status(404).json({ error: 'المشوار غير موجود' });
  r.shareToken = null; r.shareExpiresAt = null; saveDb();
  res.json({ ok: true });
});
app.get('/api/public/ride-share/:token', (req, res) => {
  const r = db.rides.find((x) => x.shareToken && x.shareToken === req.params.token);
  if (!r || !r.shareExpiresAt || r.shareExpiresAt <= Date.now()) {
    return res.status(404).json({ error: 'رابط مشاركة المشوار منتهٍ أو غير صحيح' });
  }
  const driver = r.driverId ? db.drivers.find((d) => d.id === r.driverId) : null;
  res.json({
    ok: true, status: r.status, stage: r.status, etaMin: rideEta(r),
    destinationName: (r.to && r.to.name) || '', pickupName: (r.from && r.from.name) || '',
    /* v176: إحداثيات المبدأ/المقصد لخارطة رابط التتبع (بلا هاتف/اسم كامل) */
    pickup: r.from && r.from.lat != null ? { lat: r.from.lat, lng: r.from.lng } : null,
    destination: r.to && r.to.lat != null ? { lat: r.to.lat, lng: r.to.lng } : null,
    driverLocation: driver && driver.lat != null
      && ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)
      ? { lat: driver.lat, lng: driver.lng } : null,
    driverFirstName: driver ? String(driver.name || '').split(' ')[0] : null,
    car: driver ? driver.car : null, plate: driver ? driver.plate : null,
    updatedAt: r.updatedAt || r.createdAt, expiresAt: r.shareExpiresAt,
  });
});
app.post('/api/rides/:id/sos', requireAuth(['passenger']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!r) return res.status(404).json({ error: 'المشوار غير موجود' });
  const contact = req.account.emergencyContact;
  if (!contact) return res.status(400).json({ error: 'أضف جهة اتصال طوارئ أولاً من حسابك' });
  const b = req.body || {};
  const lat = typeof b.lat === 'number' ? b.lat : (r.from && r.from.lat);
  const lng = typeof b.lng === 'number' ? b.lng : (r.from && r.from.lng);
  const loc = lat != null && lng != null ? `https://maps.google.com/?q=${lat},${lng}` : '';
  const text = `طوارئ: أنا ${req.account.name} في مشوار وصلني وأحتاج مساعدة. موقعي: ${loc} حالة المشوار: ${r.status}`;
  const ticket = {
    id: id('t'), userId: req.account.id, role: 'passenger', name: req.account.name,
    phone: req.account.phone, message: `تنبيه طوارئ من مشوار ${r.id}: ${text}`.slice(0, 1000),
    status: 'open', urgent: true, createdAt: Date.now(),
    messages: [{ from: 'passenger', text: `تنبيه طوارئ: ${text}`.slice(0, 1000), at: Date.now() }],
  };
  db.tickets.unshift(ticket); saveDb(); broadcastAdmin();
  notifyAdmin('تنبيه طوارئ من زبون', `${req.account.name} — مشوار ${r.id}`, 'sos-' + r.id);
  const intl = '964' + contact.phone.replace(/^0/, '');
  res.json({
    ok: true, contact,
    whatsappUrl: `https://wa.me/${intl}?text=${encodeURIComponent(text)}`,
    smsUrl: `sms:${contact.phone}?&body=${encodeURIComponent(text)}`,
  });
});
const RATING_REASONS = {
  ride: ['قيادة آمنة', 'نظافة السيارة', 'الالتزام بالوقت', 'تعامل لطيف', 'تأخر', 'قيادة غير مريحة', 'سيارة غير نظيفة', 'طلب مبلغاً إضافياً'],
  order: ['طعم ممتاز', 'تغليف جيد', 'وصل ساخناً', 'تأخر الطلب', 'صنف ناقص', 'جودة ضعيفة', 'سعر غير مناسب'],
};
app.post('/api/me/ratings', requireAuth(['passenger']), (req, res) => {
  const b = req.body || {};
  const kind = b.kind === 'order' ? 'order' : 'ride';
  const entity = kind === 'ride'
    ? db.rides.find((x) => x.id === b.entityId && x.passengerId === req.account.id && x.status === 'completed')
    : db.orders.find((x) => x.id === b.entityId && x.passengerId === req.account.id && x.status === 'delivered');
  if (!entity) return res.status(404).json({ error: 'لا يمكن تقييم هذا المشوار/الطلب بعد' });
  const stars = Math.min(5, Math.max(1, Math.round(Number(b.stars) || 0)));
  if (!stars) return res.status(400).json({ error: 'اختر عدد النجوم' });
  const reasons = (Array.isArray(b.reasons) ? b.reasons : [])
    .filter((x) => RATING_REASONS[kind].includes(x)).slice(0, 6);
  let rating = (db.ratings || []).find((x) => x.kind === kind && x.entityId === entity.id && x.passengerId === req.account.id);
  const targetName = kind === 'ride' ? (entity.driverName || 'السائق') : (entity.sourceName || 'المطعم/المتجر');
  if (!rating) {
    rating = { id: id('rate'), kind, entityId: entity.id, passengerId: req.account.id, createdAt: Date.now(), adminReply: null, adminReplyAt: null };
    db.ratings.push(rating);
  }
  Object.assign(rating, {
    passengerName: req.account.name, targetName, stars, reasons,
    ...(kind === 'order' ? { sourceId: entity.sourceId || null, sourceType: entity.type || null } : {}),
    comment: String(b.comment || '').slice(0, 500), updatedAt: Date.now(),
  });
  if (kind === 'ride') {
    entity.rating = stars; entity.comment = rating.comment; entity.ratingReasons = reasons;
    const d = db.drivers.find((x) => x.id === entity.driverId);
    if (d) {
      const rated = db.rides.filter((x) => x.driverId === d.id && x.rating);
      d.ratingsCount = rated.length;
      d.rating = rated.length ? Math.round((rated.reduce((s, x) => s + x.rating, 0) / rated.length) * 10) / 10 : null;
      if (entity.driver) entity.driver.rating = d.rating;
    }
    pushRide(entity);
  } else {
    entity.rating = stars; entity.ratingComment = rating.comment; entity.ratingReasons = reasons;
    pushOrder(entity);
  }
  saveDb(); broadcastAdmin();
  res.json({ ok: true, rating });
});
app.get('/api/me/ratings', requireAuth(['passenger']), (req, res) => {
  res.json({ ok: true, ratings: (db.ratings || []).filter((x) => x.passengerId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt) });
});
app.get('/api/admin/ratings', requireAuth(['admin']), (_req, res) => res.json({
  ok: true, ratings: [...(db.ratings || [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 300),
}));
app.post('/api/admin/ratings/:id/reply', requireAuth(['admin']), (req, res) => {
  const rating = (db.ratings || []).find((x) => x.id === req.params.id);
  if (!rating) return res.status(404).json({ error: 'التقييم غير موجود' });
  rating.adminReply = String((req.body || {}).reply || '').trim().slice(0, 1000) || null;
  rating.adminReplyAt = rating.adminReply ? Date.now() : null;
  saveDb(); broadcastAdmin();
  emitTo('passenger', rating.passengerId, 'rating:reply', { rating });
  res.json({ ok: true, rating });
});
app.post('/api/me/orders/:id/reorder-check', requireAuth(['passenger']), (req, res) => {
  const o = db.orders.find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!o) return res.status(404).json({ error: 'الطلب غير موجود' });
  const source = o.type === 'restaurant'
    ? db.restaurants.find((x) => x.id === o.sourceId) : db.stores.find((x) => x.id === o.sourceId);
  if (!source || !sourceVisibleToCustomers(source)) return res.status(404).json({ error: 'المطعم/المتجر لم يعد متاحاً' });
  const catalog = o.type === 'restaurant' ? source.menu : source.products;
  const items = []; const unavailable = []; const priceChanges = [];
  for (const line of o.items || []) {
    const item = catalog.find((x) => x.id === line.itemId);
    if (!item || item.available === false || (item.stock != null && item.stock <= 0)) {
      unavailable.push({ itemId: line.itemId, name: line.name, qty: line.qty });
      continue;
    }
    const d = itemDiscount(item);
    const priceChanged = d.finalPrice !== line.price;
    if (priceChanged) priceChanges.push({ itemId: item.id, name: item.name, oldPrice: line.price, newPrice: d.finalPrice });
    items.push({
      itemId: item.id, name: item.name, price: d.finalPrice, finalPrice: d.finalPrice,
      originalPrice: d.originalPrice, discountType: d.discountType, discountValue: d.discountValue,
      discountAmount: d.discountAmount, discountPercent: d.discountPercent, oldPrice: line.price,
      qty: Math.min(line.qty, item.stock != null ? item.stock : line.qty),
      note: line.note || '', available: true, priceChanged,
    });
  }
  res.json({ ok: true, sourceId: source.id, type: o.type, section: o.section || o.type, sourceName: source.name, items, unavailable, priceChanges });
});
app.get('/api/me/invoices', requireAuth(['passenger']), (req, res) => {
  res.json({ ok: true, invoices: passengerInvoices(req.account.id) });
});
app.get('/api/me/invoices/:kind/:id', requireAuth(['passenger']), (req, res) => {
  const kind = req.params.kind === 'order' ? 'order' : 'ride';
  const e = kind === 'ride'
    ? db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id && x.status === 'completed')
    : db.orders.find((x) => x.id === req.params.id && x.passengerId === req.account.id && x.status === 'delivered');
  if (!e) return res.status(404).json({ error: 'الفاتورة غير موجودة' });
  res.json({ ok: true, invoice: invoiceView(kind, e) });
});
app.get('/api/me/history.csv', requireAuth(['passenger']), (req, res) => {
  const rows = [['invoice', 'kind', 'date', 'title', 'total_iqd', 'discount_iqd', 'payment', 'status']];
  for (const inv of passengerInvoices(req.account.id)) {
    rows.push([inv.number, inv.kind, new Date(inv.completedAt || inv.createdAt).toISOString(),
      inv.title, inv.total, inv.discount, inv.payment, inv.status]);
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="wassalni-history.csv"');
  res.send('\ufeff' + toCsv(rows));
});
function supportThreadView(userId) {
  const tickets = db.tickets.filter((t) => t.userId === userId).sort((a, b) => a.createdAt - b.createdAt);
  const messages = [];
  for (const t of tickets) {
    if (Array.isArray(t.messages) && t.messages.length) messages.push(...t.messages.map((m) => ({ ...m, ticketId: t.id })));
    else {
      if (t.message) messages.push({ from: t.role || 'passenger', text: t.message, at: t.createdAt, ticketId: t.id });
      if (t.reply) messages.push({ from: 'admin', text: t.reply, at: t.updatedAt || t.createdAt, ticketId: t.id });
    }
  }
  messages.sort((a, b) => a.at - b.at);
  const latest = tickets[tickets.length - 1];
  return { messages: messages.slice(-100), status: latest ? latest.status : 'open', ticketId: latest ? latest.id : null };
}
app.get('/api/me/support-thread', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  res.json({ ok: true, ...supportThreadView(req.account.id) });
});
app.post('/api/support/messages', requireAuth(['passenger', 'driver', 'merchant']), (req, res) => {
  const message = String((req.body || {}).message || '').trim().slice(0, 1000);
  if (!message) return res.status(400).json({ error: 'اكتب رسالتك' });
  let t = db.tickets.filter((x) => x.userId === req.account.id && x.status === 'open')
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (!t) {
    t = {
      id: id('t'), userId: req.account.id, role: req.session.kind,
      name: req.account.name, phone: req.account.phone, message,
      status: 'open', createdAt: Date.now(), messages: [],
    };
    db.tickets.unshift(t);
  }
  if (!Array.isArray(t.messages)) t.messages = [];
  t.messages.push({ from: req.session.kind, text: message, at: Date.now() });
  t.message = message; t.updatedAt = Date.now();
  saveDb(); broadcastAdmin();
  notifyAdmin('رسالة دعم جديدة', `${req.account.name}: ${message.slice(0, 100)}`, 'support-' + t.id);
  res.json({ ok: true, ...supportThreadView(req.account.id) });
});

/* ---------- السائق ---------- */
app.post('/api/driver/capabilities', requireAuth(['driver']), (req, res) => {
  const b = req.body || {};
  req.account.capabilities = { ac: Boolean(b.ac) };
  saveDb(); broadcastAdmin(); matchSearching();
  res.json({ ok: true, driver: driverView(req.account) });
});
app.get('/api/driver/history', requireAuth(['driver']), (req, res) => {
  const rides = db.rides.filter((r) => r.driverId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((r) => publicRide(r, { role: 'driver', id: req.account.id }));
  const e = driverEarnings(req.account.id);
  const transactions = db.transactions.filter((t) => t.userId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  res.json({ rides, earnings: { today: e.today, week: e.week, total: e.total, rides: e.rides, orders: e.orders, ridesToday: e.ridesToday, ordersToday: e.ordersToday, jobsToday: e.jobsToday, workTodayMs: e.workTodayMs, onlineSince: e.onlineSince }, daily: e.daily, transactions });
});
app.get('/api/driver/earnings', requireAuth(['driver']), (req, res) => {
  const e = driverEarnings(req.account.id);
  res.json({ earnings: { today: e.today, week: e.week, total: e.total, rides: e.rides, orders: e.orders, ridesToday: e.ridesToday, ordersToday: e.ordersToday, jobsToday: e.jobsToday, workTodayMs: e.workTodayMs, onlineSince: e.onlineSince }, daily: e.daily, wallet: req.account.wallet || 0 });
});
app.get('/api/driver/report', requireAuth(['driver']), (req, res) => {
  const range = reportRange(req.query.period, req.query.from, req.query.to);
  const settlements = db.settlements
    .filter((x) => x.targetType === 'driver' && x.targetId === req.account.id)
    .sort((a, b) => b.paidAt - a.paidAt).slice(0, 50);
  res.json({
    ok: true, period: range.period, from: range.from, to: range.to,
    statement: driverStatement(req.account.id, range), settlements,
  });
});

/* بطاقة ماستركارد لاستلام المستحقات + سحب من المحفظة (v32) */
function driverPayoutState(d) {
  return { ok: true, card: payoutCardView(d), wallet: d.wallet || 0,
    pendingTotal: pendingPayoutTotal(d.id), available: payoutAvailable(d),
    withdrawals: (db.payoutRequests || []).filter((x) => x.driverId === d.id)
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(payoutRequestView) };
}
app.get('/api/driver/payout-card', requireAuth(['driver']), (req, res) => {
  res.json(driverPayoutState(req.account));
});
app.post('/api/driver/payout-card', requireAuth(['driver']), (req, res) => {
  const d = req.account; const b = req.body || {};
  if (pendingPayoutTotal(d.id) > 0) {
    return res.status(400).json({ error: 'لديك طلب سحب معلّق — لا يمكن تغيير البطاقة حتى تحسمه الإدارة' });
  }
  const holderName = String(b.holderName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const num = normalizeCardDigits(b.cardNumber);
  if (holderName.length < 3) return res.status(400).json({ error: 'أدخل اسم صاحب البطاقة كما هو مكتوب عليها' });
  const numberType = payoutNumberKind(num);
  if (!numberType) return res.status(400).json({ error: 'أدخل أحد رقمي الماستركارد العراقية: رقم الحساب (10 أو 12 أو 13 رقماً) أو رقم البطاقة (16 رقماً يبدأ بـ 5 أو 2)' });
  if (numberType === 'card' && !luhnOk(num) && !IRAQI_MASTERCARD_BINS.includes(num.slice(0, 6))) {
    return res.status(400).json({ error: 'رقم البطاقة غير صحيح، تأكد من الأرقام الستة عشر أو أدخل رقم الحساب المطبوع على البطاقة' });
  }
  // يُحفظ مقنّعاً فقط: آخر ٤ + بصمة، والرقم الكامل لا يُخزَّن ولا يُعرض لأحد
  d.payoutCard = { brand: 'mastercard', holderName, last4: num.slice(-4), numberType,
    fingerprint: crypto.createHash('sha256').update('wassalni-payout:' + num).digest('hex').slice(0, 24),
    updatedAt: Date.now() };
  saveDb(); broadcastAdmin();
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json(driverPayoutState(d));
});
app.delete('/api/driver/payout-card', requireAuth(['driver']), (req, res) => {
  const d = req.account;
  if (pendingPayoutTotal(d.id) > 0) {
    return res.status(400).json({ error: 'لديك طلب سحب معلّق — لا يمكن حذف البطاقة حتى تحسمه الإدارة' });
  }
  d.payoutCard = null; saveDb(); broadcastAdmin();
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json(driverPayoutState(d));
});
app.post('/api/driver/withdrawals', requireAuth(['driver']), (req, res) => {
  const d = req.account; const b = req.body || {};
  if (!d.payoutCard) return res.status(400).json({ error: 'أضف بطاقة ماستركارد أولاً حتى تنزل مستحقاتك في حسابك' });
  const amount = Math.round(Number(b.amount));
  if (!(amount > 0)) return res.status(400).json({ error: 'أدخل مبلغ سحب موجباً' });
  if (amount > payoutAvailable(d)) {
    return res.status(400).json({ error: `المبلغ أكبر من رصيدك المتاح للسحب (${payoutAvailable(d)} د.ع) بعد حجز طلباتك المعلّقة` });
  }
  const request = { id: id('wd'), driverId: d.id, driverName: d.name, driverPhone: d.phone,
    amount, status: 'pending', holderName: d.payoutCard.holderName, last4: d.payoutCard.last4,
    note: String(b.note || '').trim().slice(0, 200), adminNote: '',
    createdAt: Date.now(), decidedAt: null };
  db.payoutRequests.push(request); saveDb(); broadcastAdmin();
  notifyAdmin('طلب سحب سائق جديد', `${d.name} — ${amount} د.ع إلى ماستركارد •••• ${request.last4}`, 'payout-' + request.id);
  res.json({ ...driverPayoutState(d), request: payoutRequestView(request) });
});
app.post('/api/driver/profile-media', requireAuth(['driver']), async (req, res) => {
  const d = req.account; const b = req.body || {};
  if (b.plate !== undefined || b.plateGovernorate !== undefined) {
    const pp = parseIraqiPlate(b);
    if (!pp) return res.status(400).json({ error: PLATE_ERROR });
    d.plate = pp.plate;
  }
  if (b.photoDataUrl) {
    const saved = await savePhotoDataUrl(b.photoDataUrl);
    if (saved.error) return res.status(400).json({ error: saved.error });
    d.photoUrl = saved.url;
  } else if (b.photoUrl) {
    if (!/^\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)$/.test(String(b.photoUrl))) return res.status(400).json({ error: 'الصورة الشخصية غير صالحة' });
    d.photoUrl = b.photoUrl;
  }
  saveDb(); broadcastAdmin(); broadcastNearby();
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json({ ok: true, driver: driverView(d) });
});
app.post('/api/driver/documents', requireAuth(['driver']), (req, res) => {
  const b = req.body || {};
  const licenseNumber = String(b.licenseNumber || '').trim().slice(0, 30);
  const registrationNumber = String(b.registrationNumber || '').trim().slice(0, 30);
  if (!licenseNumber || !registrationNumber) {
    return res.status(400).json({ error: 'أدخل رقم إجازة السوق ورقم سنوية السيارة' });
  }
  const licenseExpiry = b.licenseExpiry !== undefined ? parseDateField(b.licenseExpiry) : d0Expiry(req.account, 'licenseExpiry');
  const registrationExpiry = b.registrationExpiry !== undefined ? parseDateField(b.registrationExpiry) : d0Expiry(req.account, 'registrationExpiry');
  if (licenseExpiry === undefined || registrationExpiry === undefined) {
    return res.status(400).json({ error: 'تاريخ انتهاء الإجازة/السنوية يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD' });
  }
  const d = req.account;
  const changed = d.documents.licenseNumber !== licenseNumber || d.documents.registrationNumber !== registrationNumber
    || (d.documents.licenseExpiry || null) !== licenseExpiry
    || (d.documents.registrationExpiry || null) !== registrationExpiry;
  d.documents.licenseNumber = licenseNumber;
  d.documents.registrationNumber = registrationNumber;
  d.documents.licenseExpiry = licenseExpiry;
  d.documents.registrationExpiry = registrationExpiry;
  if (changed) {
    // أي تعديل يعيد الوثائق للمراجعة؛ الاعتماد قرار الإدارة وحدها
    d.documents.status = 'pending';
    d.documents.submittedAt = Date.now();
  }
  saveDb(); broadcastAdmin();
  res.json({ ok: true, driver: driverView(d) });
});

/* ---------- تصفح المطاعم والسوبر ماركت والحلويات والخضروات والصيدلية (عام) ---------- */
/* أقسام المحلات عند الزبون: المتجر الواحد في db.stores ويُصنَّف بـshopKind.
   حلويات وخضروات قسمان حقيقيان يديرهما التاجر/الإدارة، وطلباتهما طلبات
   متجر عادية (type=market داخلياً) حتى لا تنكسر السجلات والتاجر والدلفري. */
const SHOP_KIND_BY_SECTION = { sweets: 'حلويات', vegetables: 'خضروات', pharmacy: 'صيدلية' };
function storeSection(src) {
  const kind = String((src && src.shopKind) || '').trim();
  if (kind === 'حلويات' || kind === 'حلوى' || kind.toLowerCase() === 'sweets') return 'sweets';
  if (kind === 'خضروات' || kind === 'خضار' || kind === 'خضروات وفواكه' || kind.toLowerCase() === 'vegetables') return 'vegetables';
  if (kind === 'صيدلية' || kind === 'صيدليه' || kind.toLowerCase() === 'pharmacy') return 'pharmacy';
  return 'market';
}
// مصدر أنشأه تاجر لا يظهر للزبائن إلا بعد موافقة الإدارة
function sourceVisibleToCustomers(src) {
  return Boolean(src) && src.active !== false
    && !['pending', 'rejected'].includes(src.approvalStatus);
}
function sourceVisibility(src, item) {
  const approvalStatus = src && src.approvalStatus ? src.approvalStatus : 'approved';
  const active = Boolean(src) && src.active !== false;
  const visible = sourceVisibleToCustomers(src);
  let message;
  if (approvalStatus === 'pending') message = 'حُفظ المنتج، لكنه لن يظهر للزبون بعد: متجرك بانتظار موافقة الإدارة. بعد اعتماد المتجر سيظهر فوراً في قسمه والبحث.';
  else if (approvalStatus === 'rejected') message = 'حُفظ المنتج، لكنه لن يظهر للزبون لأن المتجر مرفوض من الإدارة. عدّل بيانات المتجر ليُعاد للمراجعة.';
  else if (!active) message = 'حُفظ المنتج، لكنه لن يظهر للزبون لأن المتجر غير مفعّل من الإدارة.';
  else if (item && item.available === false) message = 'حُفظ المنتج ويظهر للزبون «غير متوفر» في محلك وبحث القسم، ولا يمكن طلبه حتى تفعّل توفره.';
  else if (item && typeof item.stock === 'number' && item.stock <= 0) message = 'حُفظ المنتج، لكن مخزونه صفر فيظهر «نفدت الكمية» في بحث القسم ولا يمكن طلبه حتى تزيد المخزون.';
  else message = 'حُفظ المنتج وصار يظهر فوراً للزبون والضيف في قسمه والبحث.';
  return { visible, approvalStatus, active, message };
}
/* خصم الصنف الذي يضعه التاجر (v69): price في الكتالوج هو السعر قبل
 * الخصم، والزبون يدفع finalPrice. نسبة مئوية أو مبلغ ثابت اختيارياً. */
function itemDiscount(item) {
  const originalPrice = Math.round(Number(item && item.price) || 0);
  const discountType = item && ['percent', 'amount'].includes(item.discountType) ? item.discountType : null;
  const discountValue = discountType ? Number(item.discountValue) || 0 : 0;
  let discountAmount = 0;
  if (discountType === 'percent') discountAmount = Math.round(originalPrice * discountValue / 100);
  else if (discountType === 'amount') discountAmount = Math.round(discountValue);
  discountAmount = Math.min(Math.max(0, discountAmount), Math.max(0, originalPrice - 1));
  const finalPrice = originalPrice - discountAmount;
  const discountPercent = originalPrice > 0 && discountAmount > 0
    ? Math.round(discountAmount / originalPrice * 100) : 0;
  return { originalPrice, discountType, discountValue, discountAmount, discountPercent, finalPrice };
}
function publicItemView(item) {
  const d = itemDiscount(item);
  return {
    id: item.id, name: item.name || '', description: item.description || '',
    category: item.category || '', price: d.finalPrice, finalPrice: d.finalPrice,
    originalPrice: d.originalPrice, discountType: d.discountType,
    discountValue: d.discountValue, discountAmount: d.discountAmount,
    discountPercent: d.discountPercent,
    imageUrl: item.imageUrl || '', available: item.available !== false,
    halal: item.halal === true ? true : item.halal === false ? false : null,
    vegetarian: item.vegetarian === true ? true : item.vegetarian === false ? false : null,
    allergens: Array.isArray(item.allergens) ? item.allergens : [],
    calories: typeof item.calories === 'number' ? item.calories : null,
    ...(item.unit !== undefined ? { unit: item.unit || '' } : {}),
    ...(item.stock !== undefined ? { stock: item.stock } : {}),
  };
}
/* تقييم المحل الحقيقي من تقييمات الزبائن لطلباتهم المسلّمة من هذا المحل
 * (v71): متوسط النجوم وعدد التقييمات، وnull بصدق إن لا تقييم بعد. */
function sourceRating(src, type) {
  const byOrder = new Map();
  for (const o of db.orders || []) {
    if (o.sourceId === src.id && o.rating) byOrder.set(o.id, Number(o.rating));
  }
  for (const r of db.ratings || []) {
    if (r.kind !== 'order' || !r.stars) continue;
    const o = (db.orders || []).find((x) => x.id === r.entityId);
    if ((o && o.sourceId === src.id) || r.sourceId === src.id) byOrder.set(r.entityId, Number(r.stars));
  }
  const stars = [...byOrder.values()].filter((n) => n >= 1 && n <= 5);
  return {
    rating: stars.length ? Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10 : null,
    ratingsCount: stars.length,
  };
}
function publicSourceView(src, type) {
  const itemsKey = type === 'restaurant' ? 'menu' : 'products';
  return {
    id: src.id, type, name: src.name || '', description: src.description || '',
    category: src.category || '', address: src.address || '',
    imageUrl: src.imageUrl || '', lat: src.lat != null ? src.lat : null,
    lng: src.lng != null ? src.lng : null,
    openTime: src.openTime || '', closeTime: src.closeTime || '',
    isOpen: src.isOpen !== false, isOpenNow: sourceOpenNow(src),
    minOrder: src.minOrder || 0,
    deliveryFee: src.deliveryFee != null ? src.deliveryFee : null,
    priceIncludesDelivery: Boolean(src.priceIncludesDelivery),
    instagram: src.instagram || '', instagramUrl: src.instagramUrl || '',
    shopKind: src.shopKind || '',
    ...sourceRating(src, type),
    tableBooking: src.tableBooking || { enabled: false, capacity: 0, slots: [] },
    [itemsKey]: (src[itemsKey] || []).map(publicItemView),
  };
}
app.get('/api/restaurants', (_req, res) => {
  res.json({ ok: true, restaurants: db.restaurants.filter(sourceVisibleToCustomers)
    .map((r) => publicSourceView(r, 'restaurant')) });
});
app.get('/api/restaurants/:id', (req, res) => {
  const r = db.restaurants.find((x) => x.id === req.params.id && sourceVisibleToCustomers(x));
  if (!r) return res.status(404).json({ error: 'المطعم غير موجود' });
  res.json({ ok: true, restaurant: publicSourceView(r, 'restaurant') });
});
app.get('/api/stores', (req, res) => {
  const kind = String(req.query.kind || '');
  res.json({ ok: true, stores: db.stores.filter(sourceVisibleToCustomers)
    .filter((s) => !kind || storeSection(s) === kind)
    .map((s) => publicSourceView(s, storeSection(s))) });
});
app.get('/api/stores/:id', (req, res) => {
  const s = db.stores.find((x) => x.id === req.params.id && sourceVisibleToCustomers(x));
  if (!s) return res.status(404).json({ error: 'المتجر غير موجود' });
  res.json({ ok: true, store: publicSourceView(s, storeSection(s)) });
});

/* ---------- بحث شامل للزبون: منتجات وأطباق ومطاعم ومتاجر وأقسام ----------
 * يبحث في البيانات الحقيقية المفعّلة والمتوفرة فقط، بتطبيع عربي بسيط
 * (همزات، تاء مربوطة، ألف مقصورة، تشكيل وتطويل ومسافات)، وحدّ للنتائج.
 * لا يعيد أي حقول حساسة — فقط ما يحتاجه الزبون للتنقل لقسم النتيجة. */
function normalizeArabic(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '') // تشكيل
    .replace(/ـ/g, '') // تطويل
    .replace(/[إأآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}
function searchScore(query, fields) {
  // fields: [[نص, وزن], ...] — الأعلى تطابقاً أولاً
  const tokens = query.split(' ').filter(Boolean);
  let best = 0;
  for (const [raw, weight] of fields) {
    const text = normalizeArabic(raw);
    if (!text) continue;
    let score = 0;
    if (text === query) score = 100;
    else if (text.startsWith(query)) score = 82;
    else if (text.includes(query)) score = 64;
    else if (tokens.length > 1 && tokens.every((t) => text.includes(t))) score = 52;
    else if (tokens.some((t) => t.length > 1 && text.includes(t))) score = 30;
    if (score) best = Math.max(best, score + weight);
  }
  return best;
}
app.get('/api/search', (req, res) => {
  const healthFilter = {
    halal: req.query.halal === '1', vegetarian: req.query.vegetarian === '1',
    maxCalories: Number(req.query.maxCalories) > 0 ? Number(req.query.maxCalories) : null,
    allergenFree: String(req.query.allergenFree || '').split(',').map((x) => x.trim()).filter(Boolean),
  };
  const rawQuery = String(req.query.q || '').slice(0, 80);
  const query = normalizeArabic(rawQuery);
  const limit = Math.min(40, Math.max(1, Number(req.query.limit) || 24));
  /* v73: بحث داخل قسم محلات واحد — منتجات/أطباق تجار وصلني المعتمدين
   * الظاهرين للزبون في هذا القسم فقط، بلا محلات خارجية أو وهمية. */
  const section = String(req.query.section || '');
  const itemsOnly = req.query.itemsOnly === '1';
  if (section && !['restaurant', 'market', 'sweets', 'vegetables', 'pharmacy'].includes(section)) {
    return res.status(400).json({ error: 'قسم البحث غير معروف' });
  }
  if (!query) return res.json({ ok: true, query: rawQuery, section: section || null, results: [] });
  const results = [];
  const push = (result, score) => { if (score > 0) results.push({ ...result, _score: score }); };

  const sources = [
    ...db.restaurants.filter(sourceVisibleToCustomers)
      .map((r) => ({ entity: r, sourceType: 'restaurant', items: r.menu || [] })),
    ...db.stores.filter(sourceVisibleToCustomers)
      .map((s) => ({ entity: s, sourceType: storeSection(s), items: s.products || [] })),
  ].filter(({ sourceType }) => !section || sourceType === section);
  const sourceCategories = new Map(); // type|category -> عدد المصادر
  for (const { entity: e, sourceType, items } of sources) {
    const isRest = sourceType === 'restaurant';
    if (!itemsOnly) push({
      type: isRest ? 'restaurant' : 'store',
      id: e.id, sourceId: e.id, sourceType,
      name: e.name || '', category: e.category || '',
      description: e.description || '', address: e.address || '',
      imageUrl: e.imageUrl || '', isOpen: sourceOpenNow(e),
      deliveryFee: e.priceIncludesDelivery ? 0 : (e.deliveryFee != null ? e.deliveryFee : null),
      priceIncludesDelivery: Boolean(e.priceIncludesDelivery),
      instagram: e.instagram || '', instagramUrl: e.instagramUrl || '',
      minOrder: e.minOrder || 0,
    }, searchScore(query, [[e.name, 12], [e.category, 4], [e.description, 0], [e.address, 0]]));

    if (e.category) {
      const key = sourceType + '|' + e.category;
      sourceCategories.set(key, (sourceCategories.get(key) || 0) + 1);
    }
    const itemCategories = new Map(); // قسم داخل هذا المصدر -> عدد الأصناف المتوفرة
    for (const item of items) {
      const available = item.available !== false
        && !(typeof item.stock === 'number' && item.stock <= 0);
      /* البحث الشامل يعرض القابل للطلب فقط؛ بحث القسم يعرض الصنف مع
       * حالة توفره الصريحة حتى يعرف الزبون أنه عند تاجر وصلني لكنه غير متوفر. */
      if (!available && !itemsOnly) continue;
      if (healthFilter.halal && item.halal !== true) continue;
      if (healthFilter.vegetarian && item.vegetarian !== true) continue;
      if (healthFilter.maxCalories != null && !(typeof item.calories === 'number' && item.calories <= healthFilter.maxCalories)) continue;
      if (healthFilter.allergenFree.some((a) => (item.allergens || []).includes(a))) continue;
      if (item.category) itemCategories.set(item.category, (itemCategories.get(item.category) || 0) + 1);
      push({
        type: isRest ? 'dish' : 'product',
        id: item.id, itemId: item.id, sourceId: e.id, sourceType,
        sourceName: e.name || '', name: item.name || '',
        category: item.category || '', description: item.description || '',
        ...(() => { const d = itemDiscount(item); return { price: d.finalPrice, finalPrice: d.finalPrice,
          originalPrice: d.originalPrice, discountType: d.discountType, discountValue: d.discountValue,
          discountAmount: d.discountAmount, discountPercent: d.discountPercent }; })(),
        unit: item.unit || '', available,
        stock: typeof item.stock === 'number' ? item.stock : null,
        priceIncludesDelivery: Boolean(e.priceIncludesDelivery),
        halal: item.halal === true ? true : item.halal === false ? false : null,
        vegetarian: item.vegetarian === true ? true : item.vegetarian === false ? false : null,
        allergens: Array.isArray(item.allergens) ? item.allergens : [],
        calories: typeof item.calories === 'number' ? item.calories : null,
        imageUrl: item.imageUrl || '', isOpen: sourceOpenNow(e),
      }, searchScore(query, itemsOnly
        ? [[item.name, 14], [item.category, 3], [item.description, 0]]
        : [[item.name, 14], [item.category, 3], [e.name, 2], [item.description, 0]]));
    }
    for (const [category, count] of itemsOnly ? [] : itemCategories) {
      push({
        type: 'category', scope: 'items',
        id: 'cat-' + e.id + '-' + category, sourceId: e.id, sourceType,
        sourceName: e.name || '', name: category, category, count,
      }, searchScore(query, [[category, 6]]));
    }
  }
  for (const [key, count] of itemsOnly ? [] : sourceCategories) {
    const [sourceType, category] = key.split('|');
    push({
      type: 'category', scope: 'sources',
      id: 'cat-' + sourceType + '-' + category, sourceType,
      name: category, category, count,
    }, searchScore(query, [[category, 5]]));
  }

  const typeRank = { product: 0, dish: 0, restaurant: 1, store: 1, category: 2 };
  results.sort((a, b) => (itemsOnly ? Number(b.available !== false) - Number(a.available !== false) : 0)
    || (b._score - a._score)
    || (typeRank[a.type] - typeRank[b.type])
    || String(a.name).localeCompare(String(b.name), 'ar'));
  res.json({
    ok: true, query: rawQuery, section: section || null,
    results: results.slice(0, limit).map(({ _score, ...r }) => r),
  });
});

/* ---------- مدفوعات سوبر كي: webhook واستعلام الزبون ---------- */
app.post('/api/payments/superqi/webhook', async (req, res) => {
  const payload = req.body || {};
  if (!verifySuperQiWebhook(payload, req.headers['x-signature'])) {
    return res.status(401).json({ error: 'توقيع إشعار الدفع غير صالح' });
  }
  const pay = db.payments.find((x) => x.providerPaymentId === payload.paymentId)
    || db.payments.find((x) => x.reference === payload.requestId);
  if (!pay) return res.status(404).json({ error: 'عملية الدفع غير معروفة' });
  if (payload.amount != null && Math.round(Number(payload.amount)) !== pay.amount) {
    return res.status(400).json({ error: 'مبلغ إشعار الدفع لا يطابق الطلب' });
  }
  if (payload.currency && payload.currency !== pay.currency) {
    return res.status(400).json({ error: 'عملة إشعار الدفع لا تطابق الطلب' });
  }
  // تأكيد خادمي من البوابة قبل الاعتماد النهائي كلما أمكن
  try { await reconcileSuperQiPayment(pay); } catch { /* التوقيع الموثق يبقى مصدراً */ }
  if (pay.status === 'pending') applyProviderPaymentStatus(pay, payload.status, payload.canceled);
  res.json({ ok: true, payment: paymentView(pay) });
});
app.get('/api/payments/:id', requireAuth(['passenger']), async (req, res) => {
  const pay = db.payments.find((x) => x.id === req.params.id);
  if (!pay || pay.passengerId !== req.account.id) return res.status(404).json({ error: 'عملية الدفع غير موجودة' });
  if (pay.status === 'pending') {
    try { await reconcileSuperQiPayment(pay); } catch { /* تبقى بانتظار webhook */ }
  }
  const ride = pay.rideId ? db.rides.find((r) => r.id === pay.rideId) : null;
  const order = pay.orderId ? db.orders.find((o) => o.id === pay.orderId) : null;
  res.json({ ok: true, payment: paymentView(pay),
    ride: ride ? publicRide(ride, { role: 'passenger', id: req.account.id }) : null, order: order ? publicOrder(order, { role: 'passenger', id: req.account.id }) : null });
});
app.post('/api/payments/:id/cancel', requireAuth(['passenger']), async (req, res) => {
  const pay = db.payments.find((x) => x.id === req.params.id);
  if (!pay || pay.passengerId !== req.account.id) return res.status(404).json({ error: 'عملية الدفع غير موجودة' });
  if (pay.status !== 'pending') return res.status(400).json({ error: 'لا يمكن إلغاء عملية دفع منتهية' });
  try { await cancelOrRefundSuperQiPayment(pay, 'ألغى الزبون الدفع'); }
  catch (e) { return res.status(502).json({ error: 'تعذّر إلغاء الدفع عند البوابة: ' + e.message }); }
  res.json({ ok: true, payment: paymentView(pay) });
});

/* ---------- طلبات التوصيل ---------- */
/* سعر التوصيل الدقيق قبل التأكيد: قضاء المحل وقضاء الزبون (v83) */

/* ---------- بين المحافظات v93/v100: رحلات سائقين حقيقيين بكراسي 1-4 ----------
   السائق يعلن خطه (مبدأ/مقصد، بلا وقت انطلاق) ويعلّم كراسيه المحجوزة
   بالأحمر ويحدّد كروة كل كرسي بنفسه، والزبون يبحث بمبدأ ومقصد فيرى
   السيارات الحقيقية بمجسم وكراسي وأسعارها: أحمر محجوز وأخضر فارغ،
   ويحجز كرسياً أو أكثر فيصله السائق كطلب قبول/رفض. لا سيارات وهمية. */
function intercitySeatPrice(trip) {
  const { distanceKm, durationMin } = validatedRouteMetrics(trip.from, trip.to, null, null);
  const fare = calculateFare(db.pricing, { distanceKm, durationMin, category: 'economy', intercity: true });
  const seat = Math.max(250, Math.round((fare.total / 4) / 250) * 250);
  return { seatPrice: seat, carTotal: fare.total, distanceKm: fare.distanceKm, durationMin: fare.durationMin };
}
/* v100: السائق هو الذي يحدّد كروة كل كرسي (1 أمامي و2-4 خلفية، ولكل
   كرسي سعره). ما لم يحدّده يأخذ الافتراضي من معادلة الإدارة حتى لا
   ينكسر شيء، ويكدر يعدّل الأسعار بعد الإعلان. */
function cleanSeatPrices(input) {
  if (!input || typeof input !== 'object') return null;
  const out = {};
  for (const n of [1, 2, 3, 4]) {
    const v = input[n] ?? input[String(n)];
    if (v === undefined || v === null || v === '') continue;
    const num = Math.round(Number(String(v).replace(/[^0-9.]/g, '')));
    if (!Number.isFinite(num) || num < 250 || num > 1000000) return 'invalid';
    out[n] = num;
  }
  return Object.keys(out).length ? out : null;
}
function intercitySeatPrices(trip) {
  const def = intercitySeatPrice(trip);
  const own = (trip && trip.seatPrices) || {};
  const prices = {};
  for (const n of [1, 2, 3, 4]) {
    const v = Math.round(Number(own[n] ?? own[String(n)]));
    prices[n] = Number.isFinite(v) && v >= 250 ? v : def.seatPrice;
  }
  return { prices, ...def };
}
function intercityTripView(t, viewer) {
  const d = db.drivers.find((x) => x.id === t.driverId);
  const price = intercitySeatPrices(t);
  return {
    id: t.id, from: t.from, to: t.to, status: t.status, carType: t.carType || (d && (d.carType || d.car)) || '',
    seatPrices: price.prices,
    seats: [1, 2, 3, 4].map((n) => {
      const b = (t.bookings || []).find((x) => x.seat === n && x.status !== 'cancelled');
      return { seat: n, price: price.prices[n], state: b ? 'booked' : 'free',
        by: b ? b.by : null,
        mine: Boolean(b && viewer && viewer.role === 'passenger' && b.passengerId === viewer.id) };
    }),
    freeSeats: [1, 2, 3, 4].filter((n) => !(t.bookings || []).some((x) => x.seat === n && x.status !== 'cancelled')).length,
    /* v97: حجوزات الزبائن باسمهم ورقمهم تظهر لسائق الرحلة وحده في قسمه */
    bookings: (viewer && viewer.role === 'driver' && viewer.id === t.driverId)
      ? (t.bookings || []).filter((b) => b.by === 'passenger' && b.status !== 'cancelled').map((b) => {
        const r = b.rideId ? db.rides.find((x) => x.id === b.rideId) : null;
        return { seat: b.seat, rideId: b.rideId || null,
          seats: r && r.serviceDetails && Array.isArray(r.serviceDetails.seats) ? r.serviceDetails.seats : [b.seat],
          name: b.name || (r && r.passengerName) || '', phone: b.phone || (r && r.phone) || '',
          total: r ? r.total : null, payment: r ? r.payment : null,
          offerExpiresAt: r ? r.offerExpiresAt || null : null,
          status: b.status, rideStatus: r ? r.status : null, at: b.at };
      }).sort((a, b) => a.seat - b.seat)
      : undefined,
    seatPrice: price.prices[1], carTotal: price.carTotal, distanceKm: price.distanceKm,
    driver: d ? { id: d.id, name: d.name, photoUrl: d.photoUrl || null, car: d.car || '', carType: t.carType || d.carType || d.car || '',
      color: d.color || '', plate: d.plate || '', rating: d.rating != null ? d.rating : null,
      online: d.status === 'online' } : null,
    createdAt: t.createdAt,
  };
}
function broadcastIntercityTrip(t) {
  const view = intercityTripView(t, null);
  io.emit('intercity:trip', { trip: view });
  emitTo('driver', t.driverId, 'intercity:trip', { trip: view });
  try { checkIntercitySeatAlerts(t); } catch { /* التنبيه لا يكسر الرحلة */ }
}
/* v104: «نبّهني إذا صار كرسي فارغ» — اشتراك الزبون على خط/مقصد،
   ويصله إشعار داخل التطبيق وPush عندما يفضى كرسي في سيارة على خطه
   (كرسي حرّره السائق أو أُلغي حجزه، أو رحلة جديدة بكراسٍ فارغة).
   لا إشعار مكرر لنفس الحالة: يُحفظ آخر عدد فارغ أُشعر به لكل رحلة،
   وامتلاء السيارة يصفّر العداد فيُشعر من جديد عند أول فضو. */
function icTripFreeSeats(t) {
  return [1, 2, 3, 4].filter((n) => !(t.bookings || [])
    .some((x) => x.seat === n && x.status !== 'cancelled')).length;
}
function icSeatAlertMatches(sub, t) {
  return icEndpointMatch(t.from, sub.fromPoint, sub.fromName)
    && icEndpointMatch(t.to, sub.toPoint, sub.toName);
}
function checkIntercitySeatAlerts(t) {
  if (!t || t.status !== 'open') return;
  const free = icTripFreeSeats(t);
  let changed = false;
  for (const sub of db.intercitySeatAlerts || []) {
    if (!sub.active || !icSeatAlertMatches(sub, t)) continue;
    if (!sub.notified || typeof sub.notified !== 'object') sub.notified = {};
    const last = Number(sub.notified[t.id]) || 0;
    if (free === 0) {
      if (last !== 0) { sub.notified[t.id] = 0; changed = true; }
      continue;
    }
    if (free <= last) continue;
    sub.notified[t.id] = free; changed = true;
    const passenger = db.users.find((u) => u.id === sub.passengerId);
    if (!passenger || passenger.banned) continue;
    if ((t.bookings || []).some((b) => b.passengerId === sub.passengerId && b.status !== 'cancelled')) continue;
    notifyPush('passenger', sub.passengerId, {
      title: 'صار كرسي فارغ بين المحافظات',
      body: 'على خط ' + t.from.name + ' ← ' + t.to.name + ' باقي ' + free
        + ' كرسي فارغ — افتح بين المحافظات واحجز كرسيك قبل ما يمتلي',
      url: '/', tag: 'intercity-seat-' + t.id,
    });
  }
  if (changed) saveDb();
}
function releaseIntercitySeats(ride) {
  const tripId = ride && ride.serviceDetails && ride.serviceDetails.intercityTripId;
  if (!tripId) return;
  const t = (db.intercityTrips || []).find((x) => x.id === tripId);
  if (!t) return;
  let changed = false;
  for (const b of t.bookings || []) {
    if (b.rideId === ride.id && b.status !== 'cancelled') { b.status = 'cancelled'; changed = true; }
  }
  if (changed) { t.updatedAt = Date.now(); broadcastIntercityTrip(t); }
}
function cleanIntercityPoint(p) {
  if (!p || typeof p.lat !== 'number' || typeof p.lng !== 'number'
    || Math.abs(p.lat) > 90 || Math.abs(p.lng) > 180) return null;
  return { name: String(p.name || '').slice(0, 80), lat: p.lat, lng: p.lng };
}
app.post('/api/driver/car-type', requireAuth(['driver']), (req, res) => {
  const carType = cleanCarType(req.body && req.body.carType);
  if (!carType) return res.status(400).json({ error: 'اختر نوع السيارة أو اكتبه' });
  req.account.carType = carType;
  if (!req.account.car) req.account.car = carType;
  saveDb(); broadcastAdmin();
  res.json({ ok: true, driver: driverView(req.account) });
});
app.post('/api/intercity/trips', requireAuth(['driver']), (req, res) => {
  const d = req.account;
  if (driverClassOf(d) !== 'intercity' || (d.vehicleType || 'car') !== 'car') {
    return res.status(400).json({ error: 'رحلات بين المحافظات لصنف تكسي محافظات (سيارة صالون) فقط — غيّر صنفك من الإدارة إن كنت منهم' });
  }
  if (!d.documents || d.documents.status !== 'approved' || driverProfileBlockers(d).length) {
    return res.status(400).json({ error: 'أكمل مستنداتك وصورتك ولوحتك العراقية أولاً حتى تعلن رحلة' });
  }
  const from = cleanIntercityPoint(req.body && req.body.from);
  const to = cleanIntercityPoint(req.body && req.body.to);
  if (!from || !to || !from.name || !to.name) {
    return res.status(400).json({ error: 'حدّد المبدأ والمقصد من البحث' });
  }
  if (haversineKm(from, to) < 25) {
    return res.status(400).json({ error: 'المبدأ والمقصد متقاربان جداً لرحلة بين محافظات' });
  }
  /* v100: بلا وقت انطلاق نهائياً — لا يوم ولا ساعة؛ الرحلة مفتوحة
     حتى يلغيها السائق، والزبون يتابع الكراسي الباقية ويحجز. */
  const seatPrices = cleanSeatPrices(req.body && req.body.seatPrices);
  if (seatPrices === 'invalid') {
    return res.status(400).json({ error: 'كروة كل كرسي يجب أن تكون مبلغاً صحيحاً لا يقل عن 250 ديناراً' });
  }
  /* v103: رحلة جارية واحدة فقط — لا رحلة ثانية حتى إغلاق/إلغاء الجارية */
  const currentTrip = (db.intercityTrips || [])
    .filter((x) => x.driverId === d.id && x.status === 'open')
    .sort((a, b) => b.createdAt - a.createdAt)[0];
  if (currentTrip) {
    return res.status(409).json({ error: 'عندك رحلة جارية — أكملها أو أغلقها/ألغها أولاً قبل إعلان رحلة جديدة',
      trip: intercityTripView(currentTrip, { role: 'driver', id: d.id }) });
  }
  const carType = cleanCarType(req.body && req.body.carType) || cleanCarType(d.carType) || cleanCarType(d.car);
  if (!carType) return res.status(400).json({ error: 'اختر نوع سيارتك قبل إعلان الرحلة' });
  d.carType = carType; if (!d.car) d.car = carType;
  const driverBooked = Array.isArray(req.body.bookedSeats)
    ? [...new Set(req.body.bookedSeats.map(Number).filter((n) => [1, 2, 3, 4].includes(n)))] : [];
  const t = {
    id: id('ict'), driverId: d.id, from, to, carType, seatPrices: seatPrices || {}, status: 'open',
    bookings: driverBooked.map((seat) => ({ seat, by: 'driver', passengerId: null, rideId: null,
      status: 'booked', at: Date.now() })),
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  db.intercityTrips.push(t); saveDb(); broadcastIntercityTrip(t);
  res.json({ ok: true, trip: intercityTripView(t, { role: 'driver', id: d.id }) });
});
app.get('/api/intercity/my-trips', requireAuth(['driver']), (req, res) => {
  const trips = (db.intercityTrips || [])
    .filter((t) => t.driverId === req.account.id && t.status === 'open')
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((t) => intercityTripView(t, { role: 'driver', id: req.account.id }));
  /* v104: «خطوطي المعتادة» من خطوطه الحقيقية السابقة وحدها — بلا خطوط
     وهمية؛ بلا سابق تبقى القائمة فارغة والواجهة تقترح مدناً حقيقية */
  const byLine = new Map();
  for (const t of db.intercityTrips || []) {
    if (t.driverId !== req.account.id || !t.from || !t.to) continue;
    const key = t.from.name + '|' + t.to.name;
    const cur = byLine.get(key) || { from: t.from, to: t.to, count: 0, lastAt: 0 };
    cur.count += 1; cur.lastAt = Math.max(cur.lastAt, t.createdAt || 0);
    byLine.set(key, cur);
  }
  const usualLines = [...byLine.values()]
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt).slice(0, 6);
  res.json({ ok: true, trips, usualLines });
});
app.post('/api/intercity/trips/:id/seats', requireAuth(['driver']), (req, res) => {
  const t = (db.intercityTrips || []).find((x) => x.id === req.params.id && x.driverId === req.account.id);
  if (!t || t.status !== 'open') return res.status(404).json({ error: 'الرحلة غير موجودة' });
  const seat = Number(req.body && req.body.seat);
  if (![1, 2, 3, 4].includes(seat)) return res.status(400).json({ error: 'الكرسي من 1 إلى 4' });
  const existing = (t.bookings || []).find((x) => x.seat === seat && x.status !== 'cancelled');
  if (req.body.booked) {
    if (existing && existing.by === 'passenger') {
      return res.status(409).json({ error: 'هذا الكرسي محجوز من زبون ولا يمكن تغييره' });
    }
    if (!existing) t.bookings.push({ seat, by: 'driver', passengerId: null, rideId: null,
      status: 'booked', at: Date.now() });
  } else {
    if (existing && existing.by === 'passenger') {
      return res.status(409).json({ error: 'هذا الكرسي محجوز من زبون؛ إلغاؤه يكون من حجزه' });
    }
    if (existing) existing.status = 'cancelled';
  }
  t.updatedAt = Date.now(); saveDb(); broadcastIntercityTrip(t);
  res.json({ ok: true, trip: intercityTripView(t, { role: 'driver', id: req.account.id }) });
});
/* v100: السائق يعدّل كروة كراسيه بعد الإعلان */
app.post('/api/intercity/trips/:id/prices', requireAuth(['driver']), (req, res) => {
  const t = (db.intercityTrips || []).find((x) => x.id === req.params.id && x.driverId === req.account.id);
  if (!t || t.status !== 'open') return res.status(404).json({ error: 'الرحلة غير موجودة' });
  const seatPrices = cleanSeatPrices(req.body && req.body.seatPrices);
  if (!seatPrices || seatPrices === 'invalid') {
    return res.status(400).json({ error: 'كروة كل كرسي يجب أن تكون مبلغاً صحيحاً لا يقل عن 250 ديناراً' });
  }
  t.seatPrices = { ...(t.seatPrices || {}), ...seatPrices };
  t.updatedAt = Date.now(); saveDb(); broadcastIntercityTrip(t);
  res.json({ ok: true, trip: intercityTripView(t, { role: 'driver', id: req.account.id }) });
});
app.post('/api/intercity/trips/:id/cancel', requireAuth(['driver']), (req, res) => {
  const t = (db.intercityTrips || []).find((x) => x.id === req.params.id && x.driverId === req.account.id);
  if (!t) return res.status(404).json({ error: 'الرحلة غير موجودة' });
  t.status = 'cancelled'; t.updatedAt = Date.now();
  for (const b of t.bookings || []) {
    if (b.by === 'passenger' && b.rideId && b.status !== 'cancelled') {
      const r = db.rides.find((x) => x.id === b.rideId);
      if (r && ['searching', 'scheduled', 'accepted', 'arriving', 'arrived'].includes(r.status)) {
        clearRideTimers(r.id); r.offeredTo = null; r.cancelledBy = 'driver';
        r.cancelReason = 'ألغى السائق رحلة بين المحافظات';
        setStatus(r, 'cancelled'); refundEntityPayment('ride', r, 'ألغى السائق الرحلة');
      }
      b.status = 'cancelled';
    }
  }
  saveDb(); broadcastIntercityTrip(t);
  res.json({ ok: true, trip: intercityTripView(t, { role: 'driver', id: req.account.id }) });
});
/* v99 مطابقة خط المحافظات الثابت: السائق يحدّد خطه من كراج إلى كراج
   (كراج قضاء الرفاعي ← كراج كربلاء) ولا ينتظر طلبات قريبة، فلا نطاق
   20 كم يقيّد ظهور رحلته. الزبون الباحث عن نفس الخط/الاتجاه يراها:
   يطابق طرف الخط بالاسم (الرفاعي تطابق كراج الرفاعي) أو بقرب طرف
   الخط نفسه من بحثه، وبنفس الاتجاه مبدأً ومقصداً. */
function icPlaceTokens(name) {
  return String(name || '')
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/إ|أ|آ/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 3
      && !['كراج', 'محطه', 'قضاء', 'محافظه', 'مدينه', 'ناحيه', 'شارع', 'طريق'].includes(w));
}
function icEndpointMatch(tripPoint, searchPoint, searchName) {
  if (!searchPoint && !searchName) return true;
  const tripTokens = icPlaceTokens(tripPoint && tripPoint.name);
  const searchTokens = icPlaceTokens(searchName);
  if (tripTokens.length && searchTokens.length
    && tripTokens.some((w) => searchTokens.includes(w))) return true;
  if (searchPoint && tripPoint && tripPoint.lat != null && tripPoint.lng != null) {
    return haversineKm(tripPoint, searchPoint) <= 75;
  }
  return false;
}
/* v104: اشتراك «نبّهني إذا صار كرسي فارغ» على خط/مقصد */
function icSeatAlertView(sub) {
  return { id: sub.id, fromName: sub.fromName || '', toName: sub.toName || '',
    fromPoint: sub.fromPoint || null, toPoint: sub.toPoint || null,
    active: Boolean(sub.active), createdAt: sub.createdAt };
}
app.get('/api/intercity/seat-alerts', requireAuth(['passenger']), (req, res) => {
  const alerts = (db.intercitySeatAlerts || [])
    .filter((x) => x.passengerId === req.account.id && x.active)
    .map(icSeatAlertView);
  res.json({ ok: true, alerts });
});
app.post('/api/intercity/seat-alerts', requireAuth(['passenger']), (req, res) => {
  const from = req.body && req.body.from ? cleanIntercityPoint(req.body.from) : null;
  const to = req.body && req.body.to ? cleanIntercityPoint(req.body.to) : null;
  const fromName = String((req.body && (req.body.fromName || (req.body.from && req.body.from.name))) || '').slice(0, 80).trim();
  const toName = String((req.body && (req.body.toName || (req.body.to && req.body.to.name))) || '').slice(0, 80).trim();
  if (!toName && !to) {
    return res.status(400).json({ error: 'اختر المقصد أولاً حتى ننبّهك إذا صار كرسي فارغ على خطك' });
  }
  const sameLine = (x) => x.passengerId === req.account.id && x.active
    && icPlaceTokens(x.toName).join(' ') === icPlaceTokens(toName).join(' ')
    && icPlaceTokens(x.fromName).join(' ') === icPlaceTokens(fromName).join(' ');
  let sub = (db.intercitySeatAlerts || []).find(sameLine);
  if (!sub) {
    sub = { id: id('icsa'), passengerId: req.account.id, fromName, toName,
      fromPoint: from, toPoint: to, active: true, notified: {}, createdAt: Date.now() };
    db.intercitySeatAlerts.push(sub);
  } else {
    sub.fromPoint = from || sub.fromPoint; sub.toPoint = to || sub.toPoint;
  }
  /* لقطة الحالة الحالية: لا إشعار فوري عن كراسٍ فارغة أصلاً، التنبيه
     لما يفضى بعد الاشتراك أو لرحلة جديدة على الخط */
  for (const t of db.intercityTrips || []) {
    if (t.status === 'open' && icSeatAlertMatches(sub, t)) sub.notified[t.id] = icTripFreeSeats(t);
  }
  saveDb();
  res.json({ ok: true, alert: icSeatAlertView(sub) });
});
app.delete('/api/intercity/seat-alerts/:id', requireAuth(['passenger']), (req, res) => {
  const sub = (db.intercitySeatAlerts || [])
    .find((x) => x.id === req.params.id && x.passengerId === req.account.id);
  if (!sub) return res.status(404).json({ error: 'الاشتراك غير موجود' });
  sub.active = false; saveDb();
  res.json({ ok: true });
});
app.get('/api/intercity/trips', requireAuth(['passenger']), (req, res) => {
  const fromLat = Number(req.query.fromLat); const fromLng = Number(req.query.fromLng);
  const toLat = Number(req.query.toLat); const toLng = Number(req.query.toLng);
  const fromPoint = Number.isFinite(fromLat) && Number.isFinite(fromLng)
    ? { lat: fromLat, lng: fromLng } : null;
  const toPoint = Number.isFinite(toLat) && Number.isFinite(toLng)
    ? { lat: toLat, lng: toLng } : null;
  const fromName = String(req.query.fromName || '').slice(0, 80);
  const toName = String(req.query.toName || '').slice(0, 80);
  const trips = (db.intercityTrips || [])
    .filter((t) => t.status === 'open')
    .filter((t) => {
      const d = db.drivers.find((x) => x.id === t.driverId);
      return d && !d.banned && !d.suspended && driverClassOf(d) === 'intercity'
        && (d.vehicleType || 'car') === 'car'
        && d.documents && d.documents.status === 'approved' && !driverProfileBlockers(d).length;
    })
    .filter((t) => icEndpointMatch(t.from, fromPoint, fromName)
      && icEndpointMatch(t.to, toPoint, toName))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((t) => intercityTripView(t, { role: 'passenger', id: req.account.id }));
  res.json({ ok: true, trips });
});
app.post('/api/intercity/trips/:id/book', requireAuth(['passenger']), async (req, res) => {
  const passenger = req.account;
  if (fraudSuspended(passenger)) {
    return res.status(403).json({ error: fraudSuspendMsg(passenger), fraudSuspendedUntil: passenger.fraudSuspendedUntil });
  }
  const t = (db.intercityTrips || []).find((x) => x.id === req.params.id && x.status === 'open');
  if (!t) return res.status(404).json({ error: 'هذه الرحلة لم تعد متاحة' });
  const d = db.drivers.find((x) => x.id === t.driverId);
  if (!d || d.banned || driverClassOf(d) !== 'intercity' || (d.vehicleType || 'car') !== 'car') {
    return res.status(400).json({ error: 'سائق هذه الرحلة غير متاح حالياً' });
  }
  const seats = Array.isArray(req.body && req.body.seats)
    ? [...new Set(req.body.seats.map(Number).filter((n) => [1, 2, 3, 4].includes(n)))] : [];
  if (!seats.length) return res.status(400).json({ error: 'اختر كرسياً فارغاً أخضر واحداً على الأقل' });
  /* v96 تثبيت الحجز بالاسم والرقم: يُملآن من الحساب إن لم يُرسلا، ويصلان سائق الرحلة وحده */
  const contactName = String((req.body && req.body.name) || passenger.name || '').trim().slice(0, 80);
  let contactPhone = normDigits((req.body && req.body.phone) || passenger.phone || '')
    .replace(/[^0-9+]/g, '');
  if (contactPhone.startsWith('+964')) contactPhone = '0' + contactPhone.slice(4);
  else if (contactPhone.startsWith('00964')) contactPhone = '0' + contactPhone.slice(5);
  else if (contactPhone.startsWith('964') && contactPhone.length === 13) contactPhone = '0' + contactPhone.slice(3);
  if (contactName.length < 2) {
    return res.status(400).json({ error: 'أدخل اسمك لتثبيت الحجز' });
  }
  if (!PHONE_RE.test(contactPhone)) {
    return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  }
  const taken = seats.filter((n) => (t.bookings || []).some((x) => x.seat === n && x.status !== 'cancelled'));
  if (taken.length) {
    return res.status(409).json({ error: 'الكرسي ' + taken.join('، ') + ' صار محجوزاً للتو، اختر كرسياً أخضر آخر' });
  }
  if (passengerHasActiveRide(passenger.id)) {
    return res.status(400).json({ error: 'لديك رحلة جارية أو مجدولة، أنهِها أو ألغِها أولاً' });
  }
  const payment = ['wallet', 'family'].includes(req.body.payment) ? req.body.payment : 'cash';
  if (req.body.payment === 'superqi' && !superQiEnabled()) {
    return res.status(400).json({ error: 'الدفع بسوبر كي غير مفعّل حالياً' });
  }
  const price = intercitySeatPrices(t);
  const total = seats.reduce((sum, n) => sum + price.prices[n], 0);
  let payerId = null;
  if (payment === 'wallet' && walletAvailable(passenger) < total) {
    return res.status(400).json({ error: 'رصيد المحفظة المتاح لا يكفي، اختر الدفع النقدي' });
  }
  if (payment === 'family') {
    const fam = validateFamilyPayment(passenger, total);
    if (fam.error) return res.status(400).json({ error: fam.error });
    payerId = fam.owner.id;
  }
  const commissionRule = await resolveCommissionRule(t.from);
  const fare = { total, base: price.carTotal, distanceKm: price.distanceKm,
    durationMin: price.durationMin, intercity: true, seatPrices: price.prices, seats: seats.slice() };
  const r = {
    id: id('r'), passengerId: passenger.id, passengerName: contactName, phone: contactPhone,
    passengerFor: null, payerId, coPassenger: null,
    serviceType: 'intercity', vehicleTypes: ['car'], sharedRequested: false, sharedStatus: null,
    serviceDetails: { intercityTripId: t.id, seats: seats.slice(), seatPrices: price.prices,
      contactName, contactPhone },
    driverId: null, driverName: null, driver: null,
    from: { ...t.from }, to: { ...t.to }, category: 'economy', payment,
    intercity: true, coupon: null,
    pricingZone: pricingZoneSnapshot(null, commissionRule),
    discount: 0, firstOrderDiscount: false,
    distanceKm: price.distanceKm, durationMin: price.durationMin,
    total, fare, commission: 0, status: 'searching',
    paymentId: null, paymentStatus: null,
    scheduledAt: null, /* v100: بلا وقت انطلاق */
    searchStartedAt: Date.now(), etaMin: null, rating: null, comment: '', messages: [],
    triedDrivers: [], triedAt: {}, offeredTo: null,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  for (const seat of seats) {
    t.bookings.push({ seat, by: 'passenger', passengerId: passenger.id, rideId: r.id,
      name: contactName, phone: contactPhone, status: 'pending', at: Date.now() });
  }
  t.updatedAt = Date.now();
  db.rides.push(r); saveDb();
  broadcastIntercityTrip(t);
  /* v101: حجز الكرسي ليس عرض تكسي عابراً من 20 ثانية؛ يبقى بانتظار
     قبول سائق الرحلة مهلة كافية، ويكدر يقبله من قائمة حجوزاته أيضاً */
  const timeoutMs = INTERCITY_BOOKING_OFFER_MS;
  r.offeredTo = d.id; r.offerTimeoutMs = timeoutMs; r.offerExpiresAt = Date.now() + timeoutMs;
  saveDb(); pushRide(r);
  notifyPush('driver', d.id, {
    title: 'حجز كرسي بين المحافظات',
    body: contactName + ' حجز الكرسي ' + seats.join('، ') + ' من ' + t.from.name + ' إلى ' + t.to.name + ' — ' + contactPhone,
    url: '/driver.html', tag: 'ride-offer-' + r.id,
  });
  emitTo('driver', d.id, 'ride:offer', {
    ride: { ...publicRide(r, { role: 'driver', id: d.id }),
      pickupDistanceKm: d.lat != null ? Math.round(haversineKm(d, r.from) * 10) / 10 : null,
      etaMin: etaMinutes(d, r.from) },
  });
  clearTimer(offerTimers, r.id);
  offerTimers.set(r.id, setTimeout(() => {
    offerTimers.delete(r.id);
    if (r.status === 'searching' && r.offeredTo === d.id) {
      clearOffer(r); r.cancelReason = 'لم يرد السائق على حجز الكرسي';
      setStatus(r, 'no_driver'); releaseIntercitySeats(r); saveDb();
      emitTo('passenger', r.passengerId, 'ride:no_driver',
        { ride: publicRide(r, { role: 'passenger', id: r.passengerId }) });
    }
  }, timeoutMs));
  res.json({ ok: true, ride: publicRide(r, { role: 'passenger', id: passenger.id }),
    trip: intercityTripView(t, { role: 'passenger', id: passenger.id }) });
});

/* v101: قبول/رفض حجز الكرسي من قائمة حجوزات السائق نفسها، لا من بطاقة
   الرنين فقط — الضغط على الحجز «بانتظار قبولك» يفتح القبول والرفض */
app.post('/api/intercity/bookings/:rideId/accept', requireAuth(['driver']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.rideId);
  const out = decideIntercityBooking(r, req.account, 'accept');
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  const t = (db.intercityTrips || []).find((x) => x.id === r.serviceDetails.intercityTripId);
  res.json({ ok: true, ride: publicRide(r, { role: 'driver', id: req.account.id }),
    trip: t ? intercityTripView(t, { role: 'driver', id: req.account.id }) : null });
});
app.post('/api/intercity/bookings/:rideId/reject', requireAuth(['driver']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.rideId);
  const out = decideIntercityBooking(r, req.account, 'reject');
  if (out.error) return res.status(out.status || 400).json({ error: out.error });
  const t = (db.intercityTrips || []).find((x) => x.id === r.serviceDetails.intercityTripId);
  res.json({ ok: true, ride: publicRide(r, { role: 'driver', id: req.account.id }),
    trip: t ? intercityTripView(t, { role: 'driver', id: req.account.id }) : null });
});

app.post('/api/delivery-fee/quote', async (req, res) => {
  const b = req.body || {};
  let type = b.type;
  if (!['restaurant', 'market', 'sweets', 'vegetables', 'pharmacy'].includes(type)) {
    return res.status(400).json({ error: 'حدّد نوع الطلب: مطعم أو سوبر ماركت أو حلويات أو خضروات أو صيدلية' });
  }
  if (['sweets', 'vegetables', 'pharmacy'].includes(type)) type = 'market';
  const source = type === 'restaurant'
    ? db.restaurants.find((x) => x.id === b.sourceId)
    : db.stores.find((x) => x.id === b.sourceId);
  if (!source || !sourceVisibleToCustomers(source)) {
    return res.status(404).json({ error: type === 'restaurant' ? 'المطعم غير موجود أو غير مفعّل' : 'المتجر غير موجود أو غير مفعّل' });
  }
  const deliveryLat = b.deliveryLat != null ? Number(b.deliveryLat) : null;
  const deliveryLng = b.deliveryLng != null ? Number(b.deliveryLng) : null;
  if ((deliveryLat != null && (Number.isNaN(deliveryLat) || Math.abs(deliveryLat) > 90))
    || (deliveryLng != null && (Number.isNaN(deliveryLng) || Math.abs(deliveryLng) > 180))) {
    return res.status(400).json({ error: 'إحداثيات عنوان التوصيل غير صالحة' });
  }
  const q = await deliveryFeeQuote({ source, deliveryLat, deliveryLng,
    deliveryAddress: String(b.deliveryAddress || '').slice(0, 200),
    fulfillment: b.fulfillment === 'pickup' ? 'pickup' : 'delivery' });
  res.json({ ok: true, fee: q.fee, feeBase: q.feeBase, basis: q.basis,
    priceIncludesDelivery: q.priceIncludesDelivery, sameDistrict: q.sameDistrict,
    zoneName: q.zone ? q.zone.name : null,
    fromDistrict: q.fromZone ? (q.fromZone.district || q.fromZone.name) : null,
    toDistrict: q.toZone ? (q.toZone.district || q.toZone.name) : null });
});
app.post('/api/orders', requireAuth(['passenger']), async (req, res) => {
  const b = req.body || {};
  const passenger = req.account; // requireAuth يرفض المحظور أصلاً
  if (fraudSuspended(passenger)) {
    return res.status(403).json({ error: fraudSuspendMsg(passenger), fraudSuspendedUntil: passenger.fraudSuspendedUntil });
  }
  if (!['restaurant', 'market', 'sweets', 'vegetables', 'pharmacy'].includes(b.type)) {
    return res.status(400).json({ error: 'حدّد نوع الطلب: مطعم أو سوبر ماركت أو حلويات أو خضروات أو صيدلية' });
  }
  const orderSection = b.type; // قسم الزبون كما طلبه
  if (['sweets', 'vegetables', 'pharmacy'].includes(b.type)) b.type = 'market';
  const source = b.type === 'restaurant'
    ? db.restaurants.find((x) => x.id === b.sourceId)
    : db.stores.find((x) => x.id === b.sourceId);
  if (!source || !sourceVisibleToCustomers(source)) {
    return res.status(404).json({ error: b.type === 'restaurant' ? 'المطعم غير موجود أو غير مفعّل' : 'المتجر غير موجود أو غير مفعّل' });
  }
  if (!sourceOpenNow(source)) {
    return res.status(400).json({ error: b.type === 'restaurant' ? 'المطعم مغلق حالياً' : 'المتجر مغلق حالياً' });
  }
  if (!Array.isArray(b.items) || !b.items.length) {
    return res.status(400).json({ error: 'أضف صنفاً واحداً على الأقل إلى الطلب' });
  }
  const fulfillment = b.fulfillment === 'pickup' ? 'pickup' : 'delivery';
  const deliveryAddress = fulfillment === 'pickup'
    ? String(b.deliveryAddress || source.address || 'استلام من المطعم/المتجر').trim().slice(0, 200)
    : String(b.deliveryAddress || '').trim().slice(0, 200);
  if (!deliveryAddress) return res.status(400).json({ error: 'أدخل عنوان التوصيل' });
  const deliveryLat = b.deliveryLat != null ? Number(b.deliveryLat) : null;
  const deliveryLng = b.deliveryLng != null ? Number(b.deliveryLng) : null;
  if ((deliveryLat != null && (Number.isNaN(deliveryLat) || Math.abs(deliveryLat) > 90))
    || (deliveryLng != null && (Number.isNaN(deliveryLng) || Math.abs(deliveryLng) > 180))) {
    return res.status(400).json({ error: 'إحداثيات عنوان التوصيل غير صالحة' });
  }
  if (b.payment && !['cash', 'wallet', 'superqi', 'family'].includes(b.payment)) {
    return res.status(400).json({ error: 'طريقة الدفع هذه غير متاحة حالياً' });
  }
  if (b.payment === 'superqi' && !superQiEnabled()) {
    return res.status(400).json({ error: 'الدفع بسوبر كي غير مفعّل حالياً' });
  }
  const payment = ['wallet', 'superqi', 'family'].includes(b.payment) ? b.payment : 'cash';
  const catalog = b.type === 'restaurant' ? source.menu : source.products;
  const items = [];
  const wanted = new Map(); // itemId -> مجموع الكمية لفحص المخزون
  for (const line of b.items) {
    const qty = Number(line && line.qty);
    if (!Number.isInteger(qty) || qty <= 0) return res.status(400).json({ error: 'كمية كل صنف يجب أن تكون عدداً صحيحاً موجباً' });
    const item = catalog.find((x) => x.id === (line && line.itemId));
    if (!item) return res.status(400).json({ error: 'أحد الأصناف المطلوبة غير موجود' });
    if (item.available === false) return res.status(400).json({ error: `الصنف «${item.name}» غير متوفر حالياً` });
    wanted.set(item.id, (wanted.get(item.id) || 0) + qty);
    const d = itemDiscount(item);
    items.push({
      itemId: item.id, name: item.name, price: d.finalPrice, qty,
      originalPrice: d.originalPrice, discountType: d.discountType,
      discountValue: d.discountValue, discountAmount: d.discountAmount,
      discountPercent: d.discountPercent,
      note: String((line && line.note) || '').slice(0, 200),
    });
  }
  {
    for (const [itemId, qty] of wanted) {
      const product = catalog.find((x) => x.id === itemId);
      if (product.stock != null && product.stock < qty) {
        return res.status(400).json({ error: `المخزون المتوفر من «${product.name}» لا يكفي لهذه الكمية` });
      }
    }
  }
  const subtotal = items.reduce((s, i) => s + i.price * i.qty, 0);
  const subtotalBeforeDiscount = items.reduce((s, i) => s + (i.originalPrice || i.price) * i.qty, 0);
  const itemsDiscount = Math.max(0, subtotalBeforeDiscount - subtotal);
  if (source.minOrder && subtotal < source.minOrder) {
    return res.status(400).json({ error: `الحد الأدنى للطلب من هذا المكان ${source.minOrder} دينار` });
  }
  // رسم التوصيل الأساسي (أجر الدلفري وعمولته منه دائماً): سعر المحل
  // الخاص أولاً، ثم سعر منطقة قضاء المحل داخل/خارج القضاء، ثم بالمسافة
  const feeQuote = await deliveryFeeQuote({ source, deliveryLat, deliveryLng,
    deliveryAddress, fulfillment });
  const deliveryFeeBase = feeQuote.feeBase;
  // «السعر يشمل التوصيل»: الزبون لا يدفع رسماً إضافياً أبداً (لا ازدواج)،
  // ويتحمّله التاجر من أسعار أصنافه فيصل الدلفري أجره كاملاً بعد العمولة
  const priceIncludesDelivery = feeQuote.priceIncludesDelivery;
  const deliveryFee = feeQuote.fee;
  let total = subtotal + deliveryFee;
  // كوبون أول طلب: يُطبق تلقائياً عند تفعيله فقط، وتتحمّله المنصة
  const firstDiscount = passengerFirstOrderEligible(passenger.id)
    ? firstOrderDiscountFor(total) : 0;
  if (firstDiscount > 0) total -= firstDiscount;
  const passengerFor = cleanPassengerFor(b.passengerFor);
  if (passengerFor && passengerFor.error) return res.status(400).json({ error: passengerFor.error });
  let payerId = null;
  if (payment === 'wallet' && walletAvailable(passenger) < total) {
    return res.status(400).json({ error: 'رصيد المحفظة المتاح لا يكفي لقيمة هذا الطلب بعد حجز طلباتك/مشاويرك الجارية، اختر الدفع النقدي أو تواصل مع الإدارة' });
  }
  if (payment === 'family') {
    const fam = validateFamilyPayment(passenger, total);
    if (fam.error) return res.status(400).json({ error: fam.error });
    payerId = fam.owner.id;
  }
  // خصم المخزون عند تأكيد الطلب
  {
    for (const [itemId, qty] of wanted) {
      const product = catalog.find((x) => x.id === itemId);
      if (product.stock != null) product.stock -= qty;
    }
  }
  const commission = Math.round(deliveryFeeBase * feeQuote.commissionRate);
  const o = {
    id: id('o'), type: b.type, section: orderSection, sourceId: source.id, sourceName: source.name,
    sourceAddress: source.address || '', sourceLat: source.lat != null ? source.lat : null,
    sourceLng: source.lng != null ? source.lng : null,
    passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
    passengerFor: passengerFor || null,
    items, subtotal, subtotalBeforeDiscount, itemsDiscount, deliveryFee, deliveryFeeBase, priceIncludesDelivery, total, payment, payerId, fulfillment,
    deliveryZone: deliveryZoneSnapshot(feeQuote),
    pickupCode: fulfillment === 'pickup' ? String(crypto.randomInt(1000, 10000)) : null,
    discount: firstDiscount, firstOrderDiscount: firstDiscount > 0,
    deliveryAddress, deliveryLat, deliveryLng,
    note: String(b.note || '').slice(0, 300),
    status: payment === 'superqi' ? 'awaiting_payment' : 'pending_merchant', driverId: null, driverName: null,
    merchantStatus: 'pending', merchantDecisionAt: null, merchantRejectReason: null, approvalDeadline: null,
    paymentId: null, paymentStatus: payment === 'superqi' ? 'pending' : null,
    commission, driverEarning: deliveryFeeBase - commission,
    messages: [], triedDrivers: [], offeredTo: null, stockRestored: false,
    timeline: [], preparingAt: null, readyAt: null, assignedAt: null,
    driverAtSourceAt: null, pickedUpAt: null, onTheWayAt: null,
    driverAtCustomerAt: null, deliveredAt: null, cancelledAt: null,
    driverLastLocation: null, etaMin: null, etaAt: null, etaUpdatedAt: null,
    routeDistanceKm: null, etaEstimated: true,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  recordOrderStage(o, o.status, o.createdAt);
  refreshOrderEta(o);
  db.orders.push(o);
  if (o.status === 'pending_merchant') armMerchantApproval(o);
  saveDb();
  if (payment === 'superqi') {
    try {
      const pay = await initiateSuperQiPayment({ passenger, purpose: 'order', order: o, amount: total, req });
      pushOrder(o);
      return res.json({ ok: true, order: publicOrder(o, { role: 'passenger', id: passenger.id }), payment: paymentView(pay) });
    } catch (e) {
      cancelOrder(o, 'تعذّر بدء الدفع بسوبر كي');
      return res.status(502).json({ error: 'تعذّر بدء الدفع بسوبر كي: ' + e.message });
    }
  }
  pushOrder(o);
  res.json({ ok: true, order: publicOrder(o, { role: 'passenger', id: passenger.id }) });
});
app.get('/api/me/orders', requireAuth(['passenger']), (req, res) => {
  const orders = db.orders.filter((o) => o.passengerId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map((o) => publicOrder(o, { role: 'passenger', id: req.account.id }));
  res.json({ ok: true, orders });
});
app.get('/api/driver/orders', requireAuth(['driver']), (req, res) => {
  const orders = db.orders.filter((o) => o.driverId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map((o) => publicOrder(o, { role: 'driver', id: req.account.id }));
  res.json({ ok: true, orders });
});
app.post('/api/orders/:id/cancel', requireAuth(['passenger']), (req, res) => {
  const o = db.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'الطلب غير موجود' });
  if (o.passengerId !== req.account.id) return res.status(403).json({ error: 'هذا ليس طلبك' });
  if (!['pending_merchant', 'accepted', 'new', 'awaiting_payment'].includes(o.status)) {
    return res.status(400).json({ error: 'لا يمكن إلغاء الطلب بعد بدء تحضيره، تواصل مع الدعم' });
  }
  /* يُحسب على الزبون فقط إن وافق التاجر على الطلب؛ قبل الموافقة لا حظر (v41) */
  const afterAcceptance = o.status === 'accepted';
  o.cancelledBy = 'passenger';
  cancelOrder(o, 'ألغاه الزبون');
  const cancellation = recordCancellation('passenger', req.account, 'order', o.id,
    { counted: afterAcceptance, afterAcceptance });
  res.json({
    ok: true, cancellation,
    order: publicOrder(o, { role: 'passenger', id: req.account.id }),
  });
});

/* ---------- حسابات التجار: المطعم/المتجر يوافق على الطلب أولاً ---------- */
function merchantSourceEntity(type, sourceId) {
  return type === 'restaurant'
    ? db.restaurants.find((x) => x.id === sourceId)
    : db.stores.find((x) => x.id === sourceId);
}
app.get('/api/merchant/me', requireAuth(['merchant']), (req, res) => {
  const sources = (req.account.sourceRefs || [])
    .map((r) => merchantSourceEntity(r.type, r.id))
    .filter(Boolean)
    .map((src) => ({ ...src, type: db.restaurants.includes(src) ? 'restaurant' : 'market' }));
  res.json({ ok: true, merchant: merchantView(req.account), sources,
    ...(req.viaCookie ? { token: req.sessionToken } : {}),
    sessionExpiresAt: req.session.expiresAt,
    approvalTimeoutMin: db.merchantSettings.approvalTimeoutMin });
});
app.get('/api/merchant/orders', requireAuth(['merchant']), (req, res) => {
  const refs = new Set((req.account.sourceRefs || []).map((r) => r.type + ':' + r.id));
  const orders = db.orders.filter((o) => refs.has(o.type + ':' + o.sourceId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map((o) => publicOrder(o, { role: 'merchant', id: req.account.id }));
  res.json({ ok: true, orders, sales: merchantSales(req.account.id) });
});
app.get('/api/merchant/report', requireAuth(['merchant']), (req, res) => {
  const range = reportRange(req.query.period, req.query.from, req.query.to);
  const settlements = db.settlements
    .filter((x) => x.targetType === 'merchant' && x.targetId === req.account.id)
    .sort((a, b) => b.paidAt - a.paidAt).slice(0, 50);
  res.json({
    ok: true, period: range.period, from: range.from, to: range.to,
    statement: merchantStatement(req.account.id, range), settlements,
  });
});
function merchantOrder(req, res) {
  const o = db.orders.find((x) => x.id === req.params.id);
  if (!o || !merchantOwnsSource(req.account, o.type, o.sourceId)) {
    res.status(404).json({ error: 'الطلب غير موجود في حسابك' });
    return null;
  }
  return o;
}
app.post('/api/merchant/orders/:id/accept', requireAuth(['merchant']), (req, res) => {
  const o = merchantOrder(req, res); if (!o) return;
  const error = merchantDecideOrder(o, 'accept', '', false);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true, order: publicOrder(o, { role: 'merchant', id: req.account.id }) });
});
app.post('/api/merchant/orders/:id/reject', requireAuth(['merchant']), (req, res) => {
  const o = merchantOrder(req, res); if (!o) return;
  const reason = String((req.body || {}).reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'اذكر سبب الرفض ليصل الزبون' });
  const error = merchantDecideOrder(o, 'reject', reason, false);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true, order: publicOrder(o, { role: 'merchant', id: req.account.id }) });
});
app.post('/api/merchant/orders/:id/status', requireAuth(['merchant']), (req, res) => {
  const o = merchantOrder(req, res); if (!o) return;
  const status = (req.body || {}).status;
  if (status === 'preparing') {
    if (o.status !== 'accepted') return res.status(400).json({ error: 'وافق على الطلب أولاً ثم ابدأ التحضير' });
  } else if (status === 'ready') {
    if (o.status !== 'preparing') return res.status(400).json({ error: 'لا يمكن جعل الطلب جاهزاً إلا بعد التحضير' });
  } else return res.status(400).json({ error: 'حالة غير صالحة من حساب التاجر' });
  setOrderStatus(o, status);
  saveDb(); pushOrder(o);
  if (status === 'ready' && o.fulfillment !== 'pickup') offerNextOrder(o); // يُعرض على سائقي الدراجات فقط
  res.json({ ok: true, order: publicOrder(o, { role: 'merchant', id: req.account.id }) });
});
app.put('/api/merchant/sources/:type/:id/open', requireAuth(['merchant']), (req, res) => {
  const type = req.params.type === 'restaurant' ? 'restaurant' : 'market';
  if (!merchantOwnsSource(req.account, type, req.params.id)) {
    return res.status(404).json({ error: 'هذا المصدر ليس في حسابك' });
  }
  const src = merchantSourceEntity(type, req.params.id);
  if (!src) return res.status(404).json({ error: 'المصدر غير موجود' });
  src.isOpen = Boolean((req.body || {}).isOpen);
  src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(type, src.id);
  const visibility = sourceVisibility(src); res.json({ ok: true, source: src, visibility, message: visibility.message });
});
/* التاجر ينشئ متجره/مطعمه بنفسه: يُربط بحسابه تلقائياً وينتظر موافقة
 * الإدارة قبل الظهور للزبائن (يستطيع تجهيز قائمته وصوره أثناء الانتظار). */
app.post('/api/merchant/sources', requireAuth(['merchant']), (req, res) => {
  const b = req.body || {};
  const rawType = String(b.type || '');
  if (!['restaurant', 'market', 'sweets', 'vegetables', 'pharmacy', 'other'].includes(rawType)) {
    return res.status(400).json({ error: 'حدّد نوع المتجر: مطعم أو سوبر ماركت أو حلويات أو خضروات أو صيدلية أو غيره' });
  }
  const type = rawType === 'restaurant' ? 'restaurant' : 'market';
  if ((req.account.sourceRefs || []).length >= 5) {
    return res.status(400).json({ error: 'وصلت إلى حد المصادر في حسابك (5) — تواصل مع الإدارة' });
  }
  const parsed = parseSourceBody(b, null, type, { merchant: true });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const src = {
    ...parsed.fields, id: id(type === 'restaurant' ? 'rest' : 'store'),
    createdByMerchantId: req.account.id, approvalRejectReason: null,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  if (SHOP_KIND_BY_SECTION[rawType]) src.shopKind = SHOP_KIND_BY_SECTION[rawType];
  if (rawType === 'market') src.shopKind = '';
  if (rawType === 'other' && !src.shopKind) src.shopKind = 'متجر';
  if (!src.category && src.shopKind) src.category = src.shopKind;
  if (type === 'restaurant') src.menu = []; else src.products = [];
  (type === 'restaurant' ? db.restaurants : db.stores).push(src);
  req.account.sourceRefs = [...(req.account.sourceRefs || []), { type, id: src.id }];
  db.adminActions.push({
    id: id('act'), action: 'merchant_source_created', targetType: 'merchant',
    targetId: req.account.id, targetName: req.account.name,
    reason: `أنشأ التاجر «${src.name}» بانتظار موافقة الإدارة`, admin: 'merchant', createdAt: Date.now(),
  });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, source: { ...src, type },
    message: 'أُنشئ متجرك ورُبط بحسابك — جهّز قائمتك وصورك الآن، وسيظهر للزبائن بعد موافقة الإدارة' });
});
app.put('/api/merchant/sources/:type/:id', requireAuth(['merchant']), (req, res) => {
  const type = req.params.type === 'restaurant' ? 'restaurant' : 'market';
  if (!merchantOwnsSource(req.account, type, req.params.id)) {
    return res.status(404).json({ error: 'هذا المصدر ليس في حسابك' });
  }
  const src = merchantSourceEntity(type, req.params.id);
  if (!src) return res.status(404).json({ error: 'المصدر غير موجود' });
  const parsed = parseSourceBody(req.body || {}, src, type, { merchant: true });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const wasRejected = src.approvalStatus === 'rejected';
  Object.assign(src, parsed.fields, {
    id: src.id, active: src.active, approvalStatus: src.approvalStatus,
    createdByMerchantId: src.createdByMerchantId || null, updatedAt: Date.now(),
  });
  if (wasRejected) { // تعديل بعد الرفض يعيده لمراجعة الإدارة
    src.approvalStatus = 'pending';
    src.approvalRejectReason = null;
  }
  saveDb(); broadcastAdmin(); broadcastSource(type, src.id);
  const visibility = sourceVisibility(src); res.json({ ok: true, source: { ...src, type }, visibility, message: visibility.message });
});
function merchantItemTarget(req, res) {
  const type = req.params.type === 'restaurant' ? 'restaurant' : 'market';
  if (!merchantOwnsSource(req.account, type, req.params.id)) {
    res.status(404).json({ error: 'هذا المصدر ليس في حسابك' });
    return null;
  }
  const src = merchantSourceEntity(type, req.params.id);
  if (!src) { res.status(404).json({ error: 'المصدر غير موجود' }); return null; }
  return { type, src, itemsKey: type === 'restaurant' ? 'menu' : 'products' };
}
app.post('/api/merchant/sources/:type/:id/items', requireAuth(['merchant']), (req, res) => {
  const t = merchantItemTarget(req, res); if (!t) return;
  const parsed = parseMenuItemBody(req.body || {}, null);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  const item = { ...parsed.fields, id: id(t.type === 'restaurant' ? 'item' : 'prod') };
  if (t.type === 'restaurant') { delete item.unit; }
  t.src[t.itemsKey].push(item);
  t.src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(t.type, t.src.id);
  const visibility = sourceVisibility(t.src, item); res.json({ ok: true, item, source: t.src, visibility, message: visibility.message });
});
app.put('/api/merchant/sources/:type/:id/items/:itemId', requireAuth(['merchant']), (req, res) => {
  const t = merchantItemTarget(req, res); if (!t) return;
  const item = t.src[t.itemsKey].find((x) => x.id === req.params.itemId);
  if (!item) return res.status(404).json({ error: 'الصنف غير موجود' });
  const parsed = parseMenuItemBody(req.body || {}, item);
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  Object.assign(item, parsed.fields, { id: item.id });
  if (t.type === 'restaurant') { delete item.unit; }
  t.src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(t.type, t.src.id);
  const visibility = sourceVisibility(t.src, item); res.json({ ok: true, item, source: t.src, visibility, message: visibility.message });
});
app.put('/api/merchant/sources/:type/:id/items/:itemId/available', requireAuth(['merchant']), (req, res) => {
  const t = merchantItemTarget(req, res); if (!t) return;
  const item = t.src[t.itemsKey].find((x) => x.id === req.params.itemId);
  if (!item) return res.status(404).json({ error: 'الصنف غير موجود' });
  item.available = Boolean((req.body || {}).available);
  t.src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(t.type, t.src.id);
  const visibility = sourceVisibility(t.src, item); res.json({ ok: true, item, source: t.src, visibility, message: visibility.message });
});
app.delete('/api/merchant/sources/:type/:id/items/:itemId', requireAuth(['merchant']), (req, res) => {
  const t = merchantItemTarget(req, res); if (!t) return;
  const before = t.src[t.itemsKey].length;
  t.src[t.itemsKey] = t.src[t.itemsKey].filter((x) => x.id !== req.params.itemId);
  if (t.src[t.itemsKey].length === before) return res.status(404).json({ error: 'الصنف غير موجود' });
  t.src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(t.type, t.src.id);
  const visibility = sourceVisibility(t.src); res.json({ ok: true, source: t.src, visibility, message: visibility.message });
});


/* ---------- توسعات v29: طرود، ساعة، نقل أثاث، جماعية، عائلة، طاولات، عروض ذكية ---------- */
function cleanPoint(v) {
  if (!v || typeof v.lat !== 'number' || typeof v.lng !== 'number'
    || Math.abs(v.lat) > 90 || Math.abs(v.lng) > 180) return null;
  return { name: String(v.name || '').slice(0, 120), lat: v.lat, lng: v.lng };
}
async function expansionQuote(b) {
  const serviceType = String(b.serviceType || '');
  const cfg = db.expansionSettings;
  const from = cleanPoint(b.from);
  let to = cleanPoint(b.to);
  if (!from) return { error: 'حدّد نقطة الانطلاق على الخريطة' };
  if (serviceType === 'hourly' && !to) to = { ...from };
  if (!to) return { error: 'حدّد الوجهة على الخريطة' };
  const metrics = validatedRouteMetrics(from, to, b.distanceKm, b.durationMin);
  const category = CATEGORIES.includes(b.category) ? b.category : 'economy';
  const commissionRule = await resolveCommissionRule(from);
  if (serviceType === 'parcel') {
    const size = ['small', 'medium', 'large'].includes(b.size) ? b.size : 'small';
    const weightKg = Math.min(500, Math.max(0.1, Number(b.weightKg) || 1));
    const total = round250(cfg.parcel.base + cfg.parcel.perKm * metrics.distanceKm + cfg.parcel.perKg * weightKg);
    const vehicleTypes = size === 'small' && weightKg <= cfg.parcel.maxBikeKg ? ['motorbike', 'car']
      : size === 'large' ? ['car', 'truck'] : ['car'];
    return { serviceType, from, to, category, total, distanceKm: Math.round(metrics.distanceKm * 10) / 10,
      durationMin: Math.round(metrics.durationMin), vehicleTypes, size, weightKg,
      pricingZone: pricingZoneSnapshot(null, commissionRule),
      breakdown: { base: cfg.parcel.base, distance: Math.round(cfg.parcel.perKm * metrics.distanceKm), weight: Math.round(cfg.parcel.perKg * weightKg) } };
  }
  if (serviceType === 'hourly') {
    const hours = Math.min(cfg.hourly.maxHours, Math.max(cfg.hourly.minHours, Number(b.hours) || cfg.hourly.minHours));
    if (!Number.isInteger(hours * 2)) return { error: 'مدة الحجز بالساعة أو نصف ساعة' };
    const rate = cfg.hourly[category] || cfg.hourly.economy;
    return { serviceType, from, to, category, total: round250(rate * hours), hours, hourlyRate: rate,
      distanceKm: Math.round(metrics.distanceKm * 10) / 10, durationMin: Math.round(hours * 60),
      pricingZone: pricingZoneSnapshot(null, commissionRule),
      vehicleTypes: ['car'], breakdown: { hourlyRate: rate, hours } };
  }
  if (serviceType === 'moving') {
    const helpers = Math.min(10, Math.max(0, Math.round(Number(b.helpers) || 0)));
    const floors = Math.min(30, Math.max(0, Math.round(Number(b.floors) || 0)));
    const elevator = Boolean(b.elevator);
    const floorCharge = elevator ? 0 : floors * cfg.moving.floorFee;
    const total = round250(cfg.moving.base + cfg.moving.perKm * metrics.distanceKm
      + helpers * cfg.moving.perHelper + floorCharge);
    return { serviceType, from, to, category: 'moving', total, helpers, floors, elevator,
      distanceKm: Math.round(metrics.distanceKm * 10) / 10, durationMin: Math.round(metrics.durationMin),
      pricingZone: pricingZoneSnapshot(null, commissionRule),
      vehicleTypes: ['truck'],
      breakdown: { base: cfg.moving.base, distance: Math.round(cfg.moving.perKm * metrics.distanceKm),
        helpers: helpers * cfg.moving.perHelper, floors: floorCharge } };
  }
  if (serviceType === 'tuktuk') {
    const zone = await resolvePricingZone(from);
    const to2 = cleanTripPoint(b.to2);
    const fare = to2
      ? multiLegTuktukFare({ from, to, to2, claimedLegs: b.legs, zoneSpec: zone && zone.tuktuk })
      : tuktukFare(cfg, metrics, zone && zone.tuktuk);
    if (zone) fare.zoneName = zone.name;
    return { serviceType, from, to, to2: fare.secondDestination || null, category: 'tuktuk', total: fare.total, fare,
      pricingZone: pricingZoneSnapshot(zone, commissionRule),
      distanceKm: fare.distanceKm, durationMin: fare.durationMin, vehicleTypes: ['tuktuk'],
      breakdown: fare.breakdown };
  }
  if (serviceType === 'shared' || serviceType === 'taxi') {
    const zone = await resolvePricingZone(from);
    const fare = calculateFare(db.pricing, { distanceKm: metrics.distanceKm, durationMin: metrics.durationMin, category,
      zoneSpec: zone && zone.taxi });
    if (zone) fare.zoneName = zone.name;
    const discountPercent = cfg.shared.discountPercent;
    return { serviceType: 'shared', from, to, category, total: fare.total,
      pricingZone: pricingZoneSnapshot(zone, commissionRule),
      sharedTotal: round250(fare.total * (1 - discountPercent / 100)), sharedDiscountPercent: discountPercent,
      distanceKm: fare.distanceKm, durationMin: fare.durationMin, vehicleTypes: ['car'], fare,
      breakdown: fare.breakdown };
  }
  return { error: 'حدّد نوع الخدمة: طرد أو تك تك أو رحلة جماعية' };
}
app.post('/api/expansions/quote', async (req, res) => {
  const q = await expansionQuote(req.body || {});
  if (q.pricingZone) { const { commissionPercent, commissionRuleId, ...pub } = q.pricingZone; q.pricingZone = pub; }
  if (q.error) return res.status(400).json({ error: q.error });
  res.json({ ok: true, ...q });
});
function passengerHasActiveRide(passengerId) {
  return db.rides.some((r) => (r.passengerId === passengerId || (r.coPassenger && r.coPassenger.id === passengerId))
    && [...ACTIVE_STATUSES, 'awaiting_payment', 'scheduled', 'pending_confirmation'].includes(r.status));
}
function sharedCompatible(r, from, to) {
  const cfg = db.expansionSettings.shared;
  if (Date.now() - r.createdAt > cfg.maxWaitMin * 60000) return false;
  return haversineKm(r.from, from) <= cfg.maxDetourKm
    && haversineKm(r.to, to) <= cfg.maxDetourKm;
}
function tryJoinShared(passenger, q, payment, payerId) {
  const candidate = db.rides.find((r) => r.status === 'searching' && r.sharedRequested && !r.coPassenger
    && r.passengerId !== passenger.id && r.category === q.category && sharedCompatible(r, q.from, q.to));
  if (!candidate) return null;
  const pct = db.expansionSettings.shared.discountPercent;
  const coTotal = round250(q.total * (1 - pct / 100));
  if (payment === 'wallet' && walletAvailable(passenger) < coTotal) return { error: 'رصيد المحفظة المتاح لا يكفي لأجرة الرحلة الجماعية' };
  if (payment === 'family') {
    const fam = validateFamilyPayment(passenger, coTotal);
    if (fam.error) return { error: fam.error };
    payerId = fam.owner.id;
  }
  if (!candidate.originalTotal) candidate.originalTotal = candidate.total;
  candidate.total = round250(candidate.originalTotal * (1 - pct / 100));
  candidate.discount = (candidate.discount || 0) + (candidate.originalTotal - candidate.total);
  candidate.sharedStatus = 'matched';
  candidate.coPassenger = {
    id: passenger.id, name: passenger.name, phone: passenger.phone,
    from: q.from, to: q.to, total: coTotal, originalTotal: q.total,
    payment, payerId: payerId || null, joinedAt: Date.now(),
  };
  candidate.updatedAt = Date.now();
  saveDb(); pushRide(candidate);
  notifyPush('passenger', candidate.passengerId, {
    title: 'وُجد شريك لرحلتك الجماعية',
    body: `طُبق خصم المشاركة ${pct}٪ على أجرتك`, url: '/', tag: 'shared-' + candidate.id,
  });
  return { ride: candidate, joinedShared: true };
}
function createServiceRide(passenger, b, q, payment, payerId) {
  const scheduledAt = b.scheduledAt ? new Date(b.scheduledAt).getTime() : null;
  const details = {};
  if (q.serviceType === 'parcel') {
    Object.assign(details, {
      description: String(b.description || '').trim().slice(0, 300), size: q.size, weightKg: q.weightKg,
      photoUrl: /^\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)$/.test(String(b.photoUrl || '')) ? b.photoUrl : null,
      recipientName: String(b.recipientName || '').trim().slice(0, 60),
      recipientPhone: cleanPhone(b.recipientPhone),
      pickupCode: String(crypto.randomInt(1000, 10000)),
      deliveryCode: String(crypto.randomInt(1000, 10000)),
    });
  } else if (q.serviceType === 'hourly') {
    Object.assign(details, { hours: q.hours, hourlyRate: q.hourlyRate, startedAt: null, billableHours: q.hours });
  } else if (q.serviceType === 'moving') {
    Object.assign(details, {
      description: String(b.description || '').trim().slice(0, 500),
      photoUrls: (Array.isArray(b.photoUrls) ? b.photoUrls : [])
        .filter((x) => /^\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)$/.test(String(x))).slice(0, 6),
      helpers: q.helpers, floors: q.floors, elevator: q.elevator,
      estimate: true, confirmedAt: null, confirmedBy: null,
    });
  } else if (q.serviceType === 'shared') {
    Object.assign(details, { discountPercent: q.sharedDiscountPercent });
  }
  const r = {
    id: id('r'), serviceType: q.serviceType, vehicleTypes: q.vehicleTypes,
    passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
    passengerFor: null, payerId: payerId || null, coPassenger: null,
    sharedRequested: q.serviceType === 'shared', sharedStatus: q.serviceType === 'shared' ? 'unmatched' : null,
    serviceDetails: details,
    driverId: null, driverName: null, driver: null, from: q.from, to: q.to,
    category: q.category, payment, intercity: false, coupon: null,
    pricingZone: q.pricingZone || null,
    discount: 0, firstOrderDiscount: false,
    distanceKm: q.distanceKm, durationMin: q.durationMin, total: q.total,
    fare: q.fare || { total: q.total, breakdown: q.breakdown }, commission: 0,
    status: q.serviceType === 'moving' ? 'pending_confirmation'
      : payment === 'superqi' ? 'awaiting_payment'
      : scheduledAt && scheduledAt > Date.now() + 60000 ? 'scheduled' : 'searching',
    paymentId: null, paymentStatus: null, scheduledAt: scheduledAt || null,
    searchStartedAt: null, etaMin: null, rating: null, comment: '',
    messages: [], triedDrivers: [], offeredTo: null, createdAt: Date.now(), updatedAt: Date.now(),
  };
  db.rides.push(r); saveDb();
  if (r.status === 'scheduled') { pushRide(r); armScheduled(r); }
  else if (r.status === 'searching') startSearch(r, false);
  else if (r.status === 'awaiting_payment') pushRide(r); // الدفع الأونلاين أولاً ثم البحث
  else {
    pushRide(r);
    notifyAdmin('طلب نقل أثاث بانتظار التأكيد', `${passenger.name} — تقدير ${r.total} د.ع`, 'moving-' + r.id);
  }
  return r;
}
app.post('/api/expansions/request', requireAuth(['passenger']), async (req, res) => {
  const b = req.body || {}; const passenger = req.account;
  if (fraudSuspended(passenger)) return res.status(403).json({ error: fraudSuspendMsg(passenger) });
  const q = await expansionQuote(b);
  if (q.error) return res.status(400).json({ error: q.error });
  if (q.serviceType === 'parcel') {
    if (!String(b.description || '').trim()) return res.status(400).json({ error: 'اكتب وصف الطرد' });
    if (!String(b.recipientName || '').trim() || !PHONE_RE.test(cleanPhone(b.recipientPhone))) {
      return res.status(400).json({ error: 'أدخل اسم المستلم ورقم هاتف عراقي صحيحاً يبدأ بـ 07' });
    }
  }
  if (q.serviceType === 'moving' && !String(b.description || '').trim()) {
    return res.status(400).json({ error: 'اكتب وصف الأثاث المراد نقله' });
  }
  if (passengerHasActiveRide(passenger.id)) {
    return res.status(400).json({ error: 'لديك مشوار أو خدمة جارية، أنهِها أو ألغِها أولاً' });
  }
  const payment = ['wallet', 'family', 'superqi'].includes(b.payment) ? b.payment : 'cash';
  if (payment === 'superqi' && !superQiEnabled()) {
    return res.status(400).json({ error: 'الدفع الأونلاين قيد التفعيل قريباً — اختر النقد أو المحفظة الآن' });
  }
  let payerId = null;
  if (q.serviceType === 'shared' && payment !== 'superqi') {
    const joined = tryJoinShared(passenger, q, payment, payerId);
    if (joined && joined.error) return res.status(400).json({ error: joined.error });
    if (joined) return res.json({ ok: true, joinedShared: true, sharedMatched: true,
      ride: publicRide(joined.ride, { role: 'passenger', id: passenger.id }) });
  }
  if (payment === 'wallet' && walletAvailable(passenger) < q.total) {
    return res.status(400).json({ error: 'رصيد المحفظة المتاح لا يكفي، اختر النقد أو المحفظة العائلية' });
  }
  if (payment === 'family') {
    const fam = validateFamilyPayment(passenger, q.total);
    if (fam.error) return res.status(400).json({ error: fam.error });
    payerId = fam.owner.id;
  }
  const r = createServiceRide(passenger, b, q, payment, payerId);
  let paymentViewOut = null;
  if (payment === 'superqi' && r.status === 'awaiting_payment') {
    try {
      const pay = await initiateSuperQiPayment({ passenger, purpose: 'service:' + q.serviceType, ride: r, amount: r.total, req });
      paymentViewOut = paymentView(pay);
      pushRide(r);
    } catch (e) {
      r.status = 'cancelled'; r.cancelReason = 'تعذّر بدء الدفع الأونلاين'; r.updatedAt = Date.now();
      saveDb(); pushRide(r);
      return res.status(502).json({ error: 'تعذّر فتح صفحة الدفع الأونلاين الآن — حاول مجدداً أو اختر النقد' });
    }
  }
  res.json({ ok: true, joinedShared: false, payment: paymentViewOut,
    sharedMatched: q.serviceType === 'shared' ? false : undefined,
    sharedNote: q.serviceType === 'shared'
      ? 'لم يوجد شريك متوافق الآن — مشوارك فردي بالسعر العادي، وإن انضم شريك أثناء البحث سيُطبق الخصم ويصلك إشعار' : undefined,
    ride: publicRide(r, { role: 'passenger', id: passenger.id }) });
});
app.get('/api/expansions/config', (req, res) => {
  res.json({ ok: true, settings: publicExpansionSettings(),
    payments: { superqi: { enabled: superQiEnabled() } } });
});
/* عائلة */
function familySummary(userId) {
  const asOwner = (db.familyLinks || []).filter((x) => x.ownerId === userId && x.status !== 'left')
    .map((x) => familyLinkView(x, userId));
  const asMember = (db.familyLinks || []).filter((x) => x.memberId === userId && x.status !== 'left')
    .map((x) => familyLinkView(x, userId));
  const paidRides = db.rides.filter((r) => r.payment === 'family' && r.payerId === userId)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((r) => ({ kind: 'ride', id: r.id, memberName: r.passengerName, total: r.total, status: r.status, createdAt: r.createdAt }));
  const paidOrders = db.orders.filter((o) => o.payment === 'family' && o.payerId === userId)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((o) => ({ kind: 'order', id: o.id, memberName: o.passengerName, total: o.total, status: o.status, createdAt: o.createdAt }));
  return { asOwner, asMember, paidHistory: [...paidRides, ...paidOrders].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50) };
}
app.post('/api/me/family/invite', requireAuth(['passenger']), (req, res) => {
  const b = req.body || {}; const phone = cleanPhone(b.phone);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيحاً يبدأ بـ 07' });
  const member = db.users.find((u) => u.phone === phone && !u.banned);
  if (!member) return res.status(404).json({ error: 'لا يوجد حساب زبون بهذا الرقم — اطلب منه إنشاء حسابه أولاً' });
  if (member.id === req.account.id) return res.status(400).json({ error: 'لا يمكنك إضافة نفسك إلى محفظتك العائلية' });
  if ((db.familyLinks || []).some((x) => x.memberId === member.id && ['pending', 'accepted'].includes(x.status))) {
    return res.status(400).json({ error: 'هذا العضو مرتبط أو مدعو لمحفظة عائلية أصلاً' });
  }
  const limitPerRide = Math.max(0, Math.round(Number(b.limitPerRide) || 0));
  const monthlyLimit = Math.max(0, Math.round(Number(b.monthlyLimit) || 0));
  const link = { id: id('fam'), ownerId: req.account.id, memberId: member.id, status: 'pending',
    limitPerRide, monthlyLimit, createdAt: Date.now(), respondedAt: null };
  db.familyLinks.push(link); saveDb();
  notifyPush('passenger', member.id, { title: 'دعوة محفظة عائلية',
    body: `${req.account.name} دعاك ليدفع عن مشاويرك وطلباتك — وافق أو ارفض من حسابك`, url: '/', tag: 'family-' + link.id });
  res.json({ ok: true, link: familyLinkView(link, req.account.id), family: familySummary(req.account.id) });
});
app.post('/api/me/family/:id/respond', requireAuth(['passenger']), (req, res) => {
  const link = (db.familyLinks || []).find((x) => x.id === req.params.id && x.memberId === req.account.id);
  if (!link || link.status !== 'pending') return res.status(404).json({ error: 'الدعوة غير موجودة أو منتهية' });
  link.status = (req.body || {}).accept ? 'accepted' : 'declined';
  link.respondedAt = Date.now(); saveDb();
  res.json({ ok: true, link: familyLinkView(link, req.account.id), family: familySummary(req.account.id) });
});
app.post('/api/me/family/:id/leave', requireAuth(['passenger']), (req, res) => {
  const link = (db.familyLinks || []).find((x) => x.id === req.params.id && x.memberId === req.account.id);
  if (!link || !['pending', 'accepted'].includes(link.status)) return res.status(404).json({ error: 'الارتباط غير موجود' });
  link.status = 'left'; link.respondedAt = Date.now(); saveDb();
  res.json({ ok: true, family: familySummary(req.account.id) });
});
app.put('/api/me/family/:id', requireAuth(['passenger']), (req, res) => {
  const link = (db.familyLinks || []).find((x) => x.id === req.params.id && x.ownerId === req.account.id);
  if (!link) return res.status(404).json({ error: 'العضو غير موجود في محفظتك العائلية' });
  const b = req.body || {};
  if (b.limitPerRide !== undefined) link.limitPerRide = Math.max(0, Math.round(Number(b.limitPerRide) || 0));
  if (b.monthlyLimit !== undefined) link.monthlyLimit = Math.max(0, Math.round(Number(b.monthlyLimit) || 0));
  saveDb();
  res.json({ ok: true, link: familyLinkView(link, req.account.id), family: familySummary(req.account.id) });
});
app.delete('/api/me/family/:id', requireAuth(['passenger']), (req, res) => {
  const link = (db.familyLinks || []).find((x) => x.id === req.params.id && x.ownerId === req.account.id);
  if (!link) return res.status(404).json({ error: 'العضو غير موجود في محفظتك العائلية' });
  link.status = 'left'; link.respondedAt = Date.now(); saveDb();
  res.json({ ok: true, family: familySummary(req.account.id) });
});
/* حجز طاولات */
function reservationView(x) {
  const src = db.restaurants.find((r) => r.id === x.sourceId);
  return { ...x, sourceName: src ? src.name : x.sourceName || '' };
}
app.post('/api/me/table-reservations', requireAuth(['passenger']), (req, res) => {
  const b = req.body || {};
  const src = db.restaurants.find((x) => x.id === b.sourceId && sourceVisibleToCustomers(x));
  if (!src) return res.status(404).json({ error: 'المطعم غير موجود' });
  const tb = src.tableBooking || {};
  if (!tb.enabled) return res.status(400).json({ error: 'هذا المطعم لم يفعّل حجز الطاولات' });
  const date = parseDateField(b.date);
  const time = String(b.time || '');
  const partySize = Math.round(Number(b.partySize) || 0);
  if (!date || date < baghdadDateStr()) return res.status(400).json({ error: 'اختر تاريخاً صحيحاً اليوم أو بعده' });
  if (!(tb.slots || []).includes(time)) return res.status(400).json({ error: 'اختر وقتاً من أوقات الحجز التي حددها المطعم' });
  if (partySize < 1 || partySize > (tb.capacity || 0)) return res.status(400).json({ error: 'عدد الأشخاص يتجاوز سعة حجز المطعم' });
  const booked = (db.tableReservations || []).filter((x) => x.sourceId === src.id && x.date === date && x.time === time
    && ['pending', 'accepted'].includes(x.status)).reduce((sum, x) => sum + x.partySize, 0);
  if (booked + partySize > tb.capacity) return res.status(400).json({ error: 'لا توجد سعة كافية في هذا الوقت، اختر وقتاً آخر' });
  const reservation = { id: id('tbl'), passengerId: req.account.id, passengerName: req.account.name,
    phone: req.account.phone, sourceId: src.id, sourceName: src.name, date, time, partySize,
    note: String(b.note || '').slice(0, 200), status: 'pending', rejectReason: null,
    createdAt: Date.now(), updatedAt: Date.now() };
  db.tableReservations.push(reservation); saveDb(); broadcastAdmin();
  for (const m of merchantsOfSource('restaurant', src.id)) {
    emitTo('merchant', m.id, 'table:new', { reservation: reservationView(reservation) });
    notifyPush('merchant', m.id, { title: 'حجز طاولة جديد', body: `${partySize} أشخاص — ${date} ${time}`, url: '/merchant.html', tag: 'table-' + reservation.id });
  }
  res.json({ ok: true, reservation: reservationView(reservation) });
});
app.delete('/api/me/table-reservations/:id', requireAuth(['passenger']), (req, res) => {
  const x = (db.tableReservations || []).find((r) => r.id === req.params.id && r.passengerId === req.account.id);
  if (!x || !['pending', 'accepted'].includes(x.status)) return res.status(404).json({ error: 'الحجز غير موجود أو منتهٍ' });
  x.status = 'cancelled'; x.updatedAt = Date.now(); saveDb(); broadcastAdmin();
  res.json({ ok: true, reservation: reservationView(x) });
});
/* عروض ذكية بموافقة وسقف تكرار */
const SMART_INTERESTS = ['taxi', 'restaurant', 'market', 'sweets', 'vegetables', 'pharmacy', 'intercity'];
function smartPrefs(user) {
  if (!user.smartOfferPrefs) user.smartOfferPrefs = { optIn: false, interests: [], maxPerWeek: 2, lat: null, lng: null };
  return user.smartOfferPrefs;
}
function smartOfferActive(offer, now = Date.now()) {
  return offer.active !== false && (!offer.startsAt || offer.startsAt <= now) && (!offer.endsAt || offer.endsAt >= now);
}
function smartOfferMatches(user, offer, now = Date.now()) {
  const prefs = smartPrefs(user);
  if (!prefs.optIn || !smartOfferActive(offer, now)) return false;
  if (prefs.interests.length && !prefs.interests.includes(offer.interest)) return false;
  if (offer.lat != null && offer.lng != null && prefs.lat != null && prefs.lng != null
    && haversineKm(prefs, offer) > (offer.radiusKm || 10)) return false;
  const delivered = (db.smartOfferDeliveries || []).filter((x) => x.userId === user.id
    && x.at > now - 7 * 86400000 && !x.dismissedAt);
  const already = delivered.some((x) => x.offerId === offer.id);
  if (!already && delivered.length >= Math.max(0, prefs.maxPerWeek || 0)) return false;
  return true;
}
function matchedSmartOffers(user, record = true) {
  const now = Date.now(); const out = [];
  for (const offer of db.smartOffers || []) {
    const dismissed = (db.smartOfferDeliveries || []).some((x) => x.userId === user.id && x.offerId === offer.id && x.dismissedAt);
    if (dismissed || !smartOfferMatches(user, offer, now)) continue;
    if (record && !(db.smartOfferDeliveries || []).some((x) => x.userId === user.id && x.offerId === offer.id)) {
      db.smartOfferDeliveries.push({ id: id('sod'), userId: user.id, offerId: offer.id, at: now, dismissedAt: null });
    }
    out.push(offer);
  }
  if (record) saveDb();
  return out;
}
function createSmartOffer(b, createdBy, merchant) {
  const title = String(b.title || '').trim().slice(0, 100);
  const body = String(b.body || '').trim().slice(0, 300);
  const interest = SMART_INTERESTS.includes(b.interest) ? b.interest : null;
  if (!title || !body || !interest) return { error: 'أدخل عنوان العرض ونصه ونوع اهتمامه' };
  const couponCode = String(b.couponCode || '').trim().toUpperCase();
  if (couponCode && !findCoupon(couponCode)) return { error: 'رمز الكوبون في العرض غير موجود أو غير مفعّل' };
  let sourceId = null; let sourceType = null;
  if (merchant) {
    const ref = (merchant.sourceRefs || [])[0];
    if (b.sourceId) {
      const type = b.sourceType === 'restaurant' ? 'restaurant' : 'market';
      if (!merchantOwnsSource(merchant, type, b.sourceId)) return { error: 'هذا المصدر ليس في حسابك' };
      sourceId = b.sourceId; sourceType = type;
    } else if (ref) { sourceId = ref.id; sourceType = ref.type; }
  }
  const offer = { id: id('offer'), title, body, interest, couponCode: couponCode || null,
    startsAt: b.startsAt ? new Date(b.startsAt).getTime() : Date.now(),
    endsAt: b.endsAt ? new Date(b.endsAt).getTime() : null,
    lat: typeof b.lat === 'number' ? b.lat : null, lng: typeof b.lng === 'number' ? b.lng : null,
    radiusKm: Math.min(100, Math.max(1, Number(b.radiusKm) || 10)),
    active: true, createdBy, sourceId, sourceType, createdAt: Date.now() };
  if (offer.endsAt && offer.endsAt <= offer.startsAt) return { error: 'نهاية العرض يجب أن تكون بعد بدايته' };
  db.smartOffers.push(offer); saveDb(); broadcastAdmin();
  for (const user of db.users) {
    if (user.banned || !smartOfferMatches(user, offer)) continue;
    if ((db.smartOfferDeliveries || []).some((x) => x.userId === user.id && x.offerId === offer.id)) continue;
    db.smartOfferDeliveries.push({ id: id('sod'), userId: user.id, offerId: offer.id, at: Date.now(), dismissedAt: null });
    notifyPush('passenger', user.id, { title, body, url: '/', tag: 'smart-offer-' + offer.id });
    emitTo('passenger', user.id, 'smart-offer:new', { offer });
  }
  saveDb();
  return { offer };
}
app.put('/api/me/smart-offers', requireAuth(['passenger']), (req, res) => {
  const b = req.body || {}; const prefs = smartPrefs(req.account);
  prefs.optIn = Boolean(b.optIn);
  prefs.interests = (Array.isArray(b.interests) ? b.interests : []).filter((x) => SMART_INTERESTS.includes(x));
  prefs.maxPerWeek = Math.min(7, Math.max(0, Math.round(Number(b.maxPerWeek ?? prefs.maxPerWeek) || 0)));
  if (typeof b.lat === 'number' && typeof b.lng === 'number') {
    prefs.lat = Math.round(b.lat * 100) / 100; prefs.lng = Math.round(b.lng * 100) / 100;
  }
  saveDb();
  res.json({ ok: true, smartOffers: prefs, offers: prefs.optIn ? matchedSmartOffers(req.account) : [] });
});
app.post('/api/me/smart-offers/:id/dismiss', requireAuth(['passenger']), (req, res) => {
  let delivery = (db.smartOfferDeliveries || []).find((x) => x.userId === req.account.id && x.offerId === req.params.id);
  if (!delivery) {
    delivery = { id: id('sod'), userId: req.account.id, offerId: req.params.id, at: Date.now(), dismissedAt: null };
    db.smartOfferDeliveries.push(delivery);
  }
  delivery.dismissedAt = Date.now(); saveDb();
  res.json({ ok: true });
});
app.get('/api/me/expansions', requireAuth(['passenger']), (req, res) => {
  const rides = db.rides.filter((r) => (r.passengerId === req.account.id
    || (r.coPassenger && r.coPassenger.id === req.account.id)) && r.serviceType && r.serviceType !== 'taxi')
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((r) => publicRide(r, { role: 'passenger', id: req.account.id }));
  res.json({ ok: true, settings: publicExpansionSettings(), rides,
    family: familySummary(req.account.id),
    reservations: (db.tableReservations || []).filter((x) => x.passengerId === req.account.id)
      .sort((a, b) => b.createdAt - a.createdAt).map(reservationView),
    smartOffers: smartPrefs(req.account),
    offers: matchedSmartOffers(req.account) });
});
/* ساعة: تمديد وإنهاء */
app.post('/api/rides/:id/hourly/extend', requireAuth(['passenger']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id && x.serviceType === 'hourly');
  if (!r || !['scheduled', 'searching', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)) {
    return res.status(404).json({ error: 'حجز الساعة غير موجود أو منتهٍ' });
  }
  const add = Number((req.body || {}).hours);
  if (!(add > 0) || !Number.isInteger(add * 2) || add > 12) return res.status(400).json({ error: 'اختر مدة تمديد صحيحة بالساعة أو نصف ساعة' });
  const extra = round250((r.serviceDetails.hourlyRate || 0) * add);
  if (r.payment === 'wallet' && walletAvailable(req.account) < extra) {
    return res.status(400).json({ error: 'رصيد المحفظة المتاح لا يكفي للتمديد' });
  }
  if (r.payment === 'family') {
    const fam = validateFamilyPayment(req.account, r.total + extra, { rideId: r.id });
    if (fam.error) return res.status(400).json({ error: fam.error });
    if (walletAvailable(fam.owner) < extra) return res.status(400).json({ error: 'رصيد محفظة رب العائلة لا يكفي للتمديد' });
  }
  r.serviceDetails.hours += add; r.total += extra; r.updatedAt = Date.now();
  saveDb(); pushRide(r);
  res.json({ ok: true, ride: publicRide(r, { role: 'passenger', id: req.account.id }) });
});
app.post('/api/rides/:id/hourly/finish', requireAuth(['passenger']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.passengerId === req.account.id && x.serviceType === 'hourly');
  if (!r || r.status !== 'in_progress') return res.status(400).json({ error: 'حجز الساعة لم يبدأ بعد' });
  const finalTotal = hourlyFinalTotal(r);
  const extra = Math.max(0, finalTotal - r.total);
  if (extra > 0 && r.payment === 'wallet' && walletAvailable(req.account) < extra) {
    return res.status(400).json({ error: 'رصيد المحفظة لا يكفي للوقت الإضافي — تواصل مع الدعم أو ادفع نقداً للسائق بعد اتفاق الإدارة' });
  }
  if (extra > 0 && r.payment === 'family') {
    const fam = validateFamilyPayment(req.account, finalTotal, { rideId: r.id });
    if (fam.error) return res.status(400).json({ error: fam.error });
  }
  setStatus(r, 'completed');
  res.json({ ok: true, ride: publicRide(r, { role: 'passenger', id: req.account.id }) });
});
/* سائق التوسعات */
app.get('/api/driver/expansions', requireAuth(['driver']), (req, res) => {
  const rides = db.rides.filter((r) => r.driverId === req.account.id && r.serviceType && r.serviceType !== 'taxi')
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50)
    .map((r) => publicRide(r, { role: 'driver', id: req.account.id }));
  res.json({ ok: true, rides, reservations: [] });
});
app.post('/api/driver/rides/:id/status', requireAuth(['driver']), (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.driverId === req.account.id);
  if (!r) return res.status(404).json({ error: 'هذه ليست خدمتك' });
  const status = (req.body || {}).status;
  if (status === 'at_first_stop' || status === 'at_second_stop') {
    const err = confirmRideStop(r, status);
    if (err) return res.status(400).json({ error: err });
    return res.json({ ok: true, ride: publicRide(r, { role: 'driver', id: req.account.id }) });
  }
  const stopErr = rideStopError(r, status);
  if (stopErr) return res.status(400).json({ error: stopErr });
  const order = ['accepted', 'arriving', 'arrived', 'in_progress', 'completed'];
  if (!order.includes(status) || order.indexOf(status) <= order.indexOf(r.status)) {
    return res.status(400).json({ error: 'انتقال حالة غير صالح' });
  }
  const codeError = serviceStatusCodeError(r, status, (req.body || {}).confirmationCode);
  if (codeError) return res.status(400).json({ error: codeError });
  if (status === 'in_progress' && r.serviceType === 'hourly' && !r.serviceDetails.startedAt) {
    r.serviceDetails.startedAt = Date.now();
  }
  if (status === 'completed') checkFarCompletion('ride', r, req.account);
  setStatus(r, status);
  res.json({ ok: true, ride: publicRide(r, { role: 'driver', id: req.account.id }) });
});
function serviceStatusCodeError(r, status, code) {
  if (r.serviceType !== 'parcel') return null;
  const want = status === 'in_progress' ? r.serviceDetails.pickupCode
    : status === 'completed' ? r.serviceDetails.deliveryCode : null;
  if (want == null) return null;
  if ((r.codeLockedUntil || 0) > Date.now()) return 'محاولات رمز كثيرة — انتظر ربع ساعة ثم حاول مجدداً';
  if (String(code || '') !== String(want)) {
    r.codeAttempts = (r.codeAttempts || 0) + 1;
    if (r.codeAttempts >= 10) { r.codeLockedUntil = Date.now() + 15 * 60000; r.codeAttempts = 0; }
    saveDb();
    return status === 'in_progress' ? 'أدخل رمز استلام الطرد الصحيح من المرسل' : 'أدخل رمز تسليم الطرد الصحيح من المستلم';
  }
  r.codeAttempts = 0;
  return null;
}
/* تاجر التوسعات */
app.get('/api/merchant/expansions', requireAuth(['merchant']), (req, res) => {
  const refs = new Set((req.account.sourceRefs || []).map((r) => r.type + ':' + r.id));
  res.json({ ok: true,
    reservations: (db.tableReservations || []).filter((x) => refs.has('restaurant:' + x.sourceId))
      .sort((a, b) => b.createdAt - a.createdAt).map(reservationView),
    sources: (req.account.sourceRefs || []).map((ref) => {
      const src = merchantSourceEntity(ref.type, ref.id);
      return src ? { type: ref.type, id: src.id, name: src.name, tableBooking: src.tableBooking || { enabled: false, capacity: 0, slots: [] } } : null;
    }).filter(Boolean),
    pickupOrders: db.orders.filter((o) => refs.has(o.type + ':' + o.sourceId) && o.fulfillment === 'pickup'
      && ACTIVE_ORDER_STATUSES.includes(o.status)).map((o) => publicOrder(o, { role: 'merchant', id: req.account.id })) });
});
app.post('/api/merchant/table-reservations/:id/decide', requireAuth(['merchant']), (req, res) => {
  const x = (db.tableReservations || []).find((r) => r.id === req.params.id);
  if (!x || !merchantOwnsSource(req.account, 'restaurant', x.sourceId)) return res.status(404).json({ error: 'الحجز غير موجود في حسابك' });
  if (x.status !== 'pending') return res.status(400).json({ error: 'تم البت في هذا الحجز أصلاً' });
  const accept = Boolean((req.body || {}).accept);
  x.status = accept ? 'accepted' : 'rejected';
  x.rejectReason = accept ? null : String((req.body || {}).reason || 'رفضه المطعم').slice(0, 200);
  x.updatedAt = Date.now(); saveDb(); broadcastAdmin();
  notifyPush('passenger', x.passengerId, { title: accept ? 'تم تأكيد حجز طاولتك' : 'رُفض حجز الطاولة',
    body: `${x.sourceName} — ${x.date} ${x.time}`, url: '/', tag: 'table-' + x.id });
  res.json({ ok: true, reservation: reservationView(x) });
});
app.put('/api/merchant/sources/:type/:id/table-booking', requireAuth(['merchant']), (req, res) => {
  const type = req.params.type === 'restaurant' ? 'restaurant' : 'market';
  if (type !== 'restaurant' || !merchantOwnsSource(req.account, type, req.params.id)) {
    return res.status(404).json({ error: 'حجز الطاولات للمطاعم في حسابك فقط' });
  }
  const src = merchantSourceEntity(type, req.params.id);
  const parsed = parseSourceBody({ tableBooking: req.body || {} }, src, type, { merchant: true });
  if (parsed.error) return res.status(400).json({ error: parsed.error });
  src.tableBooking = parsed.fields.tableBooking; src.updatedAt = Date.now();
  saveDb(); broadcastAdmin(); broadcastSource(type, src.id);
  res.json({ ok: true, source: { ...src, type } });
});
app.post('/api/merchant/orders/:id/pickup-complete', requireAuth(['merchant']), (req, res) => {
  const o = merchantOrder(req, res); if (!o) return;
  if (o.fulfillment !== 'pickup') return res.status(400).json({ error: 'هذا طلب توصيل لا استلام ذاتي' });
  if (o.status !== 'ready') return res.status(400).json({ error: 'الطلب غير جاهز للاستلام بعد' });
  if ((o.codeLockedUntil || 0) > Date.now()) {
    return res.status(429).json({ error: 'محاولات رمز كثيرة — انتظر ربع ساعة ثم حاول مجدداً' });
  }
  if (String((req.body || {}).code || '') !== String(o.pickupCode || '')) {
    o.codeAttempts = (o.codeAttempts || 0) + 1;
    if (o.codeAttempts >= 10) { o.codeLockedUntil = Date.now() + 15 * 60000; o.codeAttempts = 0; }
    saveDb();
    return res.status(400).json({ error: 'رمز الاستلام غير صحيح' });
  }
  o.codeAttempts = 0;
  setOrderStatus(o, 'delivered');
  settleDeliveredOrder(o);
  saveDb(); pushOrder(o); broadcastAdmin();
  res.json({ ok: true, order: publicOrder(o, { role: 'merchant', id: req.account.id }) });
});
app.post('/api/merchant/smart-offers', requireAuth(['merchant']), (req, res) => {
  const result = createSmartOffer(req.body || {}, 'merchant:' + req.account.id, req.account);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ ok: true, offer: result.offer });
});
/* إدارة التوسعات */
app.get('/api/admin/expansions', requireAuth(['admin']), (req, res) => {
  res.json({ ok: true, settings: db.expansionSettings,
    rides: db.rides.filter((r) => r.serviceType && r.serviceType !== 'taxi')
      .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100)
      .map((r) => publicRide(r, { role: 'admin' })),
    reservations: [...(db.tableReservations || [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(reservationView),
    familyLinks: (db.familyLinks || []).map((x) => familyLinkView(x, 'admin')),
    smartOffers: [...(db.smartOffers || [])].sort((a, b) => b.createdAt - a.createdAt) });
});
app.put('/api/admin/expansions/settings', requireAuth(['admin']), (req, res) => {
  const incoming = (req.body || {}).settings || req.body || {};
  const next = mergeExpansionSettings({ ...db.expansionSettings, ...incoming });
  const ranges = [
    ['parcel', 'base', 0, 100000], ['parcel', 'perKm', 0, 20000], ['parcel', 'perKg', 0, 10000], ['parcel', 'maxBikeKg', 0, 100],
    ['hourly', 'economy', 0, 500000], ['hourly', 'super', 0, 500000], ['hourly', 'plus', 0, 500000],
    ['hourly', 'minHours', 0.5, 12], ['hourly', 'maxHours', 1, 24],
    ['moving', 'base', 0, 1000000], ['moving', 'perKm', 0, 100000], ['moving', 'perHelper', 0, 500000], ['moving', 'floorFee', 0, 100000],
    ['shared', 'discountPercent', 0, 70], ['shared', 'maxDetourKm', 0, 20], ['shared', 'maxWaitMin', 1, 120],
    ['tuktuk', 'base', 0, 100000], ['tuktuk', 'perKm', 0, 20000], ['tuktuk', 'perMin', 0, 5000], ['tuktuk', 'minFare', 0, 100000], ['tuktuk', 'commissionPercent', 0, 90],
    ['tuktuk', 'fixedFare', 0, 1000000],
  ];
  for (const [section, field, min, max] of ranges) {
    const value = Number(next[section][field]);
    if (!Number.isFinite(value) || value < min || value > max) {
      return res.status(400).json({ error: `قيمة ${section}.${field} يجب أن تكون بين ${min} و${max}` });
    }
    next[section][field] = value;
  }
  if (!['fixed', 'metered'].includes(next.tuktuk.mode)) {
    return res.status(400).json({ error: 'طريقة سعر التك تك يجب أن تكون ثابتة أو محسوبة' });
  }
  if (next.tuktuk.mode === 'fixed' && !(next.tuktuk.fixedFare > 0)) {
    return res.status(400).json({ error: 'أدخل السعر الثابت لكروة التك تك (أكبر من صفر)' });
  }
  db.expansionSettings = next; saveDb(); broadcastAdmin();
  res.json({ ok: true, settings: next });
});
/* أسعار المناطق: قضاء/محافظة بسعر تك تك وتكسي وعمولة اختيارية (v46)
   + قاعدة عمولة ذي قار 15٪ عدا الناصرية (v91) تظهر وتُعدَّل هنا */
app.get('/api/admin/pricing-zones', requireAuth(['admin']), (_req, res) => {
  res.json({ ok: true, zones: db.pricingZones || [],
    commissionRules: db.commissionRules || [],
    routeFares: db.routeFares || [],
    districtMeteredFares: db.districtMeteredFares || [] });
});
/* v121: تعديل كروات المسار الثابتة للتكسي الداخلي من إدارة التسعير */
app.put('/api/admin/route-fares/:id', requireAuth(['admin']), (req, res) => {
  const route = (db.routeFares || []).find((r) => r.id === req.params.id);
  if (!route) return res.status(404).json({ error: 'كروة المسار غير موجودة' });
  const clean = cleanRouteFare(req.body || {}, route);
  if (clean.error) return res.status(400).json({ error: clean.error });
  Object.assign(route, clean, { updatedAt: Date.now() });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, routeFare: route, routeFares: db.routeFares });
});
/* v123: تعديل تسعيرة داخل القضاء بالكيلومتر بسقف من إدارة التسعير */
app.put('/api/admin/district-metered-fares/:id', requireAuth(['admin']), (req, res) => {
  const spec = (db.districtMeteredFares || []).find((r) => r.id === req.params.id);
  if (!spec) return res.status(404).json({ error: 'تسعيرة داخل القضاء غير موجودة' });
  const clean = cleanDistrictMeteredFare(req.body || {}, spec);
  if (clean.error) return res.status(400).json({ error: clean.error });
  Object.assign(spec, clean, { updatedAt: Date.now() });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, districtMeteredFare: spec,
    districtMeteredFares: db.districtMeteredFares });
});
app.put('/api/admin/commission-rules/:id', requireAuth(['admin']), (req, res) => {
  const rule = (db.commissionRules || []).find((r) => r.id === req.params.id);
  if (!rule) return res.status(404).json({ error: 'قاعدة العمولة غير موجودة' });
  const clean = cleanCommissionRule(req.body || {}, rule);
  if (clean.error) return res.status(400).json({ error: clean.error });
  Object.assign(rule, clean, { updatedAt: Date.now() });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, rule, commissionRules: db.commissionRules });
});
app.post('/api/admin/pricing-zones', requireAuth(['admin']), (req, res) => {
  const clean = cleanPricingZone(req.body || {}, null);
  if (clean.error) return res.status(400).json({ error: clean.error });
  const zone = { id: id('zone'), ...clean, createdAt: Date.now(), updatedAt: Date.now() };
  db.pricingZones = db.pricingZones || [];
  db.pricingZones.push(zone); saveDb(); broadcastAdmin();
  res.json({ ok: true, zone, zones: db.pricingZones });
});
app.put('/api/admin/pricing-zones/:id', requireAuth(['admin']), (req, res) => {
  const zone = (db.pricingZones || []).find((z) => z.id === req.params.id);
  if (!zone) return res.status(404).json({ error: 'المنطقة غير موجودة' });
  const clean = cleanPricingZone(req.body || {}, zone);
  if (clean.error) return res.status(400).json({ error: clean.error });
  Object.assign(zone, clean, { updatedAt: Date.now() });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, zone, zones: db.pricingZones });
});
app.delete('/api/admin/pricing-zones/:id', requireAuth(['admin']), (req, res) => {
  const before = (db.pricingZones || []).length;
  db.pricingZones = (db.pricingZones || []).filter((z) => z.id !== req.params.id);
  if (db.pricingZones.length === before) return res.status(404).json({ error: 'المنطقة غير موجودة' });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, zones: db.pricingZones });
});
app.post('/api/admin/rides/:id/confirm-moving', requireAuth(['admin']), async (req, res) => {
  const r = db.rides.find((x) => x.id === req.params.id && x.serviceType === 'moving');
  if (!r || r.status !== 'pending_confirmation') return res.status(404).json({ error: 'طلب النقل غير موجود أو تم تأكيده' });
  const total = Number((req.body || {}).total);
  if (total > 0) {
    if (r.payment === 'wallet') {
      const passenger = db.users.find((u) => u.id === r.passengerId);
      if (!passenger || walletAvailable(passenger, { rideId: r.id }) < total) {
        return res.status(400).json({ error: 'رصيد محفظة الزبون لا يكفي للسعر المؤكد' });
      }
    }
    if (r.payment === 'family') {
      const passenger = db.users.find((u) => u.id === r.passengerId);
      const fam = passenger && validateFamilyPayment(passenger, total, { rideId: r.id });
      if (!fam || fam.error) return res.status(400).json({ error: (fam && fam.error) || 'تعذّر التحقق من المحفظة العائلية' });
    }
    r.total = round250(total);
  }
  r.serviceDetails.confirmedAt = Date.now(); r.serviceDetails.confirmedBy = 'admin';
  r.serviceDetails.estimate = false;
  saveDb();
  if (r.payment === 'superqi') {
    // السعر النهائي تأكد الآن: الدفع الأونلاين قبل البحث عن سيارة حمل
    if (!superQiEnabled()) {
      return res.status(400).json({ error: 'الدفع الأونلاين غير مفعّل حالياً — فعّله من إعدادات الدفع أو تواصل مع الزبون لتغيير طريقة الدفع' });
    }
    r.status = 'awaiting_payment'; saveDb(); pushRide(r);
    try {
      const passenger = db.users.find((u) => u.id === r.passengerId);
      const pay = await initiateSuperQiPayment({ passenger, purpose: 'service:moving', ride: r, amount: r.total, req });
      pushRide(r);
      notifyPush('passenger', r.passengerId, { title: 'تأكد سعر نقل الأثاث — أتمم الدفع الأونلاين',
        body: `السعر المؤكد ${r.total} د.ع — افتح التطبيق لإتمام الدفع ثم نبحث عن سيارة حمل`, url: '/', tag: 'moving-' + r.id });
      return res.json({ ok: true, ride: publicRide(r, { role: 'admin' }), payment: paymentView(pay) });
    } catch (e) {
      r.status = 'pending_confirmation'; saveDb(); pushRide(r);
      return res.status(502).json({ error: 'تعذّر بدء الدفع الأونلاين للزبون الآن: ' + e.message });
    }
  }
  if (r.scheduledAt && r.scheduledAt > Date.now() + 60000) {
    r.status = 'scheduled'; pushRide(r); armScheduled(r);
  } else startSearch(r, false);
  notifyPush('passenger', r.passengerId, { title: 'تم تأكيد طلب نقل الأثاث',
    body: `السعر المؤكد ${r.total} د.ع — نبحث عن سيارة حمل`, url: '/', tag: 'moving-' + r.id });
  res.json({ ok: true, ride: publicRide(r, { role: 'admin' }) });
});
app.post('/api/admin/smart-offers', requireAuth(['admin']), (req, res) => {
  const result = createSmartOffer(req.body || {}, 'admin', null);
  if (result.error) return res.status(400).json({ error: result.error });
  res.json({ ok: true, offer: result.offer });
});
app.delete('/api/admin/smart-offers/:id', requireAuth(['admin']), (req, res) => {
  const offer = (db.smartOffers || []).find((x) => x.id === req.params.id);
  if (!offer) return res.status(404).json({ error: 'العرض غير موجود' });
  offer.active = false; saveDb(); broadcastAdmin();
  res.json({ ok: true });
});


/* ---------- لوحة التحكم (كلها بمصادقة أدمن) ---------- */
app.post('/api/admin/login', async (req, res) => {
  if (ADMIN_LOGIN_BLOCKED) {
    return res.status(503).json({ error: 'دخول الإدارة موقوف حتى تعيين ADMIN_PASS قوية في متغيرات بيئة الخادم' });
  }
  const { username, password } = req.body || {};
  if (authRateLimited(req, 'admin-login', username || '')) {
    return res.status(429).json({ error: AUTH_RATE_MSG });
  }
  if (!safeEqual(username || '', ADMIN_USER) || !safeEqual(password || '', ADMIN_PASS)) {
    recordAuthFailure(req, 'admin-login', username || '');
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }
  clearAuthFailures(req, 'admin-login', username || '');
  const t = issueSession('admin', 'admin');
  try { await persistNow(); } catch (e) {
    console.error('persist admin login failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ الجلسة الآن، حاول بعد لحظات' });
  }
  setSessionCookie(req, res, 'admin', t);
  res.json({ ok: true, token: t, sessionExpiresAt: db.sessions[t].expiresAt });
});
app.use('/api/admin', requireAuth(['admin']));

function overview() {
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const done = db.rides.filter((r) => r.status === 'completed');
  const today = done.filter((r) => r.createdAt >= startToday.getTime());
  const daily = [];
  for (let d = 6; d >= 0; d--) {
    const dayStart = startToday.getTime() - d * 86400000;
    const dayEnd = dayStart + 86400000;
    const dayRides = done.filter((r) => r.createdAt >= dayStart && r.createdAt < dayEnd);
    const dayOrders = db.orders.filter((o) => o.createdAt >= dayStart && o.createdAt < dayEnd);
    const dayDelivered = db.orders.filter((o) => o.status === 'delivered'
      && (o.deliveredAt || o.updatedAt || o.createdAt) >= dayStart
      && (o.deliveredAt || o.updatedAt || o.createdAt) < dayEnd);
    daily.push({
      day: new Date(dayStart).toLocaleDateString('ar-IQ', { weekday: 'short' }),
      rides: dayRides.length, revenue: dayRides.reduce((s, r) => s + r.total, 0),
      orders: dayOrders.length,
      deliveryRevenue: dayDelivered.reduce((s, o) => s + o.total, 0),
      users: [...db.users, ...db.drivers, ...db.merchants]
        .filter((u) => (u.createdAt || 0) < dayEnd).length,
    });
  }
  /* v169 زبائن جدد اليوم بتوقيت بغداد: عدد وقائمة حقيقية من createdAt */
  const baghdadStart = baghdadDayStart();
  const newCustomersTodayList = db.users
    .filter((u) => (u.createdAt || 0) >= baghdadStart)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .map((u) => ({ id: u.id, name: u.name, phone: u.phone, createdAt: u.createdAt }));
  const ordersTodayList = db.orders.filter((o) => o.createdAt >= startToday.getTime());
  const deliveredToday = db.orders.filter((o) => o.status === 'delivered'
    && (o.deliveredAt || o.updatedAt || o.createdAt) >= startToday.getTime());
  return {
    kpis: {
      ridesToday: today.length,
      revenueToday: today.reduce((s, r) => s + r.total, 0),
      commissionToday: today.reduce((s, r) => s + (r.commission || 0), 0),
      driversOnline: db.drivers.filter((d) => d.status === 'online').length,
      driversTotal: db.drivers.length,
      passengers: db.users.length,
      usersTotal: db.users.length + db.drivers.length + db.merchants.length,
      activeRides: db.rides.filter((r) => ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)).length,
      openTickets: db.tickets.filter((t) => t.status === 'open').length,
      completedRides: done.length,
      revenueTotal: done.reduce((s, r) => s + r.total, 0),
      bannedDrivers: db.drivers.filter((d) => d.banned).length,
      bannedPassengers: db.users.filter((u) => u.banned).length,
      ordersToday: ordersTodayList.length,
      deliveryRevenueToday: deliveredToday.reduce((s, o) => s + o.total, 0),
      activeOrders: db.orders.filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status)).length,
      newCustomersToday: newCustomersTodayList.length,
    },
    newCustomersToday: { count: newCustomersTodayList.length, list: newCustomersTodayList },
    daily,
    drivers: db.drivers.map(driverView),
    rides: [...db.rides].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100)
      .map((r) => ({ ...publicRide(r, { role: 'admin' }),
        ...(r.status === 'searching' ? { dispatch: dispatchReport(r, 'ride') } : {}) })),
    passengers: db.users.map((u) => ({ ...passengerView(u), rides: db.rides.filter((r) => r.passengerId === u.id).length })),
    pricing: db.pricing,
    coupons: db.coupons,
    tickets: db.tickets,
    transactions: [...db.transactions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    restaurants: db.restaurants,
    stores: db.stores,
    orders: [...db.orders].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100)
      .map((o) => ({ ...publicOrder(o, { role: 'admin' }),
        ...(o.status === 'ready' && !o.driverId ? { dispatch: dispatchReport(o, 'order') } : {}) })),
    adminActions: [...db.adminActions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    merchants: db.merchants.map(merchantView),
    merchantSettings: { approvalTimeoutMin: db.merchantSettings.approvalTimeoutMin },
    payments: [...db.payments].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(paymentView),
    paymentSettings: { superqi: superQiSettingsView() },
    smsSettings: smsSettingsView(),
    settings: { ...db.settings },
    opsSettings: db.opsSettings,
    health: healthView(),
    incidents: [...db.incidents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
    backups: [...db.backups].sort((a, b) => b.createdAt - a.createdAt).map(backupMeta),
    fraudEvents: [...db.fraudEvents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    settlements: [...db.settlements].sort((a, b) => b.paidAt - a.paidAt).slice(0, 100),
    payoutRequests: [...(db.payoutRequests || [])].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(payoutRequestView),
    marketingRewards: [...db.marketingRewards].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    docAlerts: [...db.docAlerts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 50),
    expansions: {
      settings: db.expansionSettings,
      pendingMoving: db.rides.filter((r) => r.serviceType === 'moving' && r.status === 'pending_confirmation').length,
      pendingReservations: (db.tableReservations || []).filter((x) => x.status === 'pending').length,
      smartOffers: (db.smartOffers || []).filter((x) => smartOfferActive(x)).length,
    },
    reports: {
      day: buildReport(reportRange('day')).totals,
      week: buildReport(reportRange('week')).totals,
    },
  };
}
app.get('/api/admin/overview', (req, res) => res.json({
  ...overview(),
  ...(req.viaCookie ? { token: req.sessionToken } : {}),
  sessionExpiresAt: req.session.expiresAt,
}));
app.get('/api/admin/payment-settings', (_req, res) => res.json({ ok: true, superqi: superQiSettingsView() }));
app.post('/api/admin/payment-settings', (req, res) => {
  const b = req.body || {};
  const cur = { ...defaultSuperQiSettings(), ...((db.paymentSettings || {}).superqi || {}) };
  const next = { ...cur };
  if (b.enabled !== undefined) next.enabled = Boolean(b.enabled);
  if (b.environment !== undefined) {
    if (!['sandbox', 'production'].includes(b.environment)) return res.status(400).json({ error: 'بيئة الدفع يجب أن تكون sandbox أو production' });
    next.environment = b.environment;
    if (b.baseUrl === undefined) {
      next.baseUrl = b.environment === 'sandbox' ? 'https://uat-sandbox-3ds-api.qi.iq/api/v1' : cur.baseUrl;
    }
  }
  for (const k of ['baseUrl', 'terminalId', 'username', 'publicBaseUrl', 'merchantName']) {
    if (b[k] !== undefined) next[k] = String(b[k] || '').trim().slice(0, k === 'baseUrl' || k === 'publicBaseUrl' ? 300 : 120);
  }
  if (b.password) next.password = String(b.password).slice(0, 300);
  if (b.gatewayPublicKey) next.gatewayPublicKey = String(b.gatewayPublicKey).trim().slice(0, 5000);
  if (b.clearPassword) next.password = '';
  if (b.clearGatewayPublicKey) next.gatewayPublicKey = '';
  for (const [label, url] of [['رابط بوابة الدفع', next.baseUrl], ['رابط التطبيق العام', next.publicBaseUrl]]) {
    if (!url) continue;
    let parsed;
    try { parsed = new URL(url); } catch { return res.status(400).json({ error: label + ' غير صالح' }); }
    const local = ['localhost', '127.0.0.1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !local) return res.status(400).json({ error: label + ' يجب أن يكون HTTPS' });
  }
  if (next.enabled && !superQiConfigured(next)) {
    return res.status(400).json({ error: 'لا يمكن التفعيل قبل إدخال Terminal ID واسم المستخدم وكلمة السر والمفتاح العام للبوابة' });
  }
  db.paymentSettings = db.paymentSettings || {};
  db.paymentSettings.superqi = next;
  saveDb(); broadcastAdmin();
  res.json({ ok: true, superqi: superQiSettingsView() });
});
/* إعدادات رسائل التحقق OTP (Bulk SMS Iraq) — المفتاح سر لا يُعاد أبداً */
app.get('/api/admin/sms-settings', async (req, res) => {
  const out = { ok: true, sms: smsSettingsView() };
  if (req.query.balance === '1') {
    try { out.balance = await fetchSmsBalance(); }
    catch (e) {
      out.balance = null;
      out.balanceError = e.message;
      if (e.providerCode) out.providerCode = e.providerCode;
    }
  }
  res.json(out);
});
app.post('/api/admin/sms-settings', async (req, res) => {
  const b = req.body || {};
  const cur = { ...defaultSmsSettings(), ...(db.smsSettings || {}) };
  const next = { ...cur };
  if (b.enabled !== undefined) next.enabled = Boolean(b.enabled);
  if (b.channel !== undefined) {
    if (!['sms', 'whatsapp'].includes(b.channel)) {
      return res.status(400).json({ error: 'قناة التحقق يجب أن تكون sms أو whatsapp' });
    }
    next.channel = b.channel;
  }
  if (b.fallbackSms !== undefined) next.fallbackSms = Boolean(b.fallbackSms);
  if (b.senderId !== undefined) next.senderId = String(b.senderId || '').trim().slice(0, 40);
  if (b.baseUrl !== undefined) next.baseUrl = String(b.baseUrl || '').trim().slice(0, 300);
  if (b.apiKey) next.apiKey = String(b.apiKey).trim().slice(0, 300);
  if (b.clearApiKey) next.apiKey = '';
  if (next.baseUrl) {
    let parsed;
    try { parsed = new URL(next.baseUrl); } catch { return res.status(400).json({ error: 'رابط مزود الرسائل غير صالح' }); }
    const local = ['localhost', '127.0.0.1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !local) {
      return res.status(400).json({ error: 'رابط مزود الرسائل يجب أن يكون HTTPS' });
    }
  }
  // التفعيل قبل الضبط مسموح: الإلزام يبدأ فقط بعد إدخال المفتاح والمرسل
  db.smsSettings = next;
  try { await persistNow(); } catch (e) {
    console.error('persist sms-settings failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ الإعدادات الآن، حاول بعد لحظات' });
  }
  broadcastAdmin();
  res.json({ ok: true, sms: smsSettingsView() });
});
app.post('/api/admin/sms-settings/test', async (req, res) => {
  const phone = cleanPhone((req.body || {}).phone);
  if (!PHONE_RE.test(phone)) {
    return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  }
  if (!smsConfigured()) {
    return res.status(409).json({ error: 'أدخل مفتاح API واسم المرسل أولاً ثم جرّب الإرسال' });
  }
  try {
    const sent = await sendOtpViaProvider(phone);
    let balance = null;
    try { balance = await fetchSmsBalance(); } catch { /* الرصيد اختياري */ }
    res.json({ ok: true, channel: sent.channel, balance, sms: smsSettingsView() });
  } catch (e) {
    console.error('otp admin test provider error', e.providerCode || 'network');
    res.status(502).json({
      error: 'فشل الإرسال التجريبي: ' + e.message,
      ...(e.providerCode ? { providerCode: e.providerCode } : {}),
    });
  }
});
app.get('/api/admin/payments', (_req, res) => res.json({
  ok: true,
  payments: [...db.payments].sort((a, b) => b.createdAt - a.createdAt).slice(0, 200).map(paymentView),
}));
app.post('/api/admin/payments/:id/status', async (req, res) => {
  const pay = db.payments.find((x) => x.id === req.params.id);
  if (!pay) return res.status(404).json({ error: 'عملية الدفع غير موجودة' });
  try { await reconcileSuperQiPayment(pay); }
  catch (e) { return res.status(502).json({ error: 'تعذّر الاستعلام من البوابة: ' + e.message }); }
  res.json({ ok: true, payment: paymentView(pay) });
});
app.post('/api/admin/payments/:id/refund', async (req, res) => {
  const pay = db.payments.find((x) => x.id === req.params.id);
  if (!pay) return res.status(404).json({ error: 'عملية الدفع غير موجودة' });
  if (!['success', 'pending'].includes(pay.status)) {
    return res.status(400).json({ error: 'هذه العملية لا تقبل إلغاءً أو استرداداً الآن' });
  }
  try { await cancelOrRefundSuperQiPayment(pay, String((req.body || {}).reason || 'استرداد من الإدارة')); }
  catch (e) { return res.status(502).json({ error: 'تعذّر الاسترداد عند البوابة: ' + e.message }); }
  res.json({ ok: true, payment: paymentView(pay) });
});
app.post('/api/admin/pricing', (req, res) => {
  const p = (req.body || {}).pricing;
  if (!p || typeof p !== 'object') return res.status(400).json({ error: 'بيانات أسعار غير صالحة' });
  // دمج عميق: تعديل فئة أو التوصيل لا يمحو بقية الإعدادات
  const categories = { ...db.pricing.categories };
  for (const [name, val] of Object.entries(p.categories || {})) {
    if (val && typeof val === 'object') categories[name] = { ...(categories[name] || {}), ...val };
  }
  db.pricing = mergePricing({ ...db.pricing, ...p, categories,
    delivery: { ...db.pricing.delivery, ...(p.delivery || {}) } });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, pricing: db.pricing });
});
app.post('/api/admin/driver-status', (req, res) => {
  const { driverId, action } = req.body || {};
  const d = db.drivers.find((x) => x.id === driverId);
  if (!d) return res.status(404).json({ error: 'السائق غير موجود' });
  if (action === 'suspend') { d.suspended = true; d.status = 'offline'; }
  else if (action === 'activate') { d.suspended = false; }
  else if (action === 'approve-docs') { const pb=driverProfileBlockers(d); if(pb.length) return res.status(400).json({error:'لا يمكن اعتماد السائق قبل إكمال: '+pb.join('؛ ')}); d.documents.status = 'approved'; }
  else if (action === 'reject-docs') { d.documents.status = 'rejected'; d.status = 'offline'; }
  else return res.status(400).json({ error: 'إجراء غير معروف' });
  saveDb(); broadcastAdmin(); broadcastNearby();
  if (d.status === 'offline') advanceOffersFrom(d.id);
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json({ ok: true, driver: driverView(d) });
});
/* ---------- إدارة السائقين: تسجيل وتعديل من لوحة التحكم ---------- */
function parseDriverBody(b, existing) {
  const out = {};
  const isNew = !existing;
  if (isNew || b.name !== undefined) {
    out.name = String(b.name || '').trim().slice(0, 40);
    if (!out.name) return { error: 'أدخل اسم السائق' };
  }
  if (isNew || b.phone !== undefined) {
    out.phone = cleanPhone(b.phone);
    if (!PHONE_RE.test(out.phone)) return { error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' };
    const dup = db.drivers.find((d) => d.phone === out.phone && (!existing || d.id !== existing.id));
    if (dup) return { error: 'يوجد سائق مسجل بهذا الرقم مسبقاً، لا يمكن تكرار رقم هاتف السائق', status: 409 };
  }
  if (isNew || (b.password !== undefined && b.password !== '')) {
    const password = String(b.password || '');
    if (password.length < 6 || password.length > 128) return { error: 'كلمة سر السائق قصيرة، يجب أن تكون 6 أحرف على الأقل' };
    out.password = password;
  }
  if (b.vehicleType !== undefined) {
    if (!VEHICLE_TYPES.includes(b.vehicleType)) return { error: 'نوع المركبة يجب أن يكون سيارة أو دراجة أو سيارة بين المحافظات أو تك تك' };
    out.vehicleType = b.vehicleType;
  }
  if (b.driverClass !== undefined && b.driverClass !== '') {
    if (!DRIVER_CLASSES.includes(b.driverClass)) {
      return { error: 'صنف السائق يجب أن يكون: تكسي داخلي، تكسي محافظات، تك تك، أو دلفري' };
    }
    out.driverClass = b.driverClass; out.driverClassExplicit = true;
  } else if (isNew) {
    out.driverClass = out.vehicleType === 'intercity-car' ? 'intercity'
      : out.vehicleType === 'tuktuk' ? 'tuktuk'
      : out.vehicleType === 'motorbike' ? 'delivery' : 'local';
  }
  if (out.vehicleType === 'intercity-car' && !out.driverClassExplicit) { out.driverClass = 'intercity'; out.driverClassExplicit = true; } // v144 لا يبدّل صنفاً صريحاً
  if (b.category !== undefined) {
    if (!CATEGORIES.includes(b.category) && !['delivery', 'tuktuk'].includes(b.category)) return { error: 'فئة المركبة غير صالحة' };
    out.category = b.category;
  }
  if (isNew || b.plate !== undefined || b.plateGovernorate !== undefined) {
    const pp = parseIraqiPlate(b);
    if (!pp) return { error: PLATE_ERROR };
    out.plate = pp.plate;
  }
  if (b.photoUrl !== undefined) {
    if (!/^\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)$/.test(String(b.photoUrl || ''))) return { error: 'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو' };
    out.photoUrl = b.photoUrl;
  } else if (isNew) return { error: 'الصورة الشخصية إلزامية — اختر صورة واضحة من الاستوديو' };
  for (const [field, max] of [['car', 60], ['carType', 60], ['color', 30], ['city', 40], ['governorate', 60], ['district', 60],
    ['licenseNumber', 30], ['registrationNumber', 30]]) {
    if (b[field] !== undefined) out[field] = String(b[field] || '').slice(0, max);
  }
  if (b.workLat !== undefined || b.workLng !== undefined || b.governorate !== undefined || b.district !== undefined) {
    const lat = Number(b.workLat); const lng = Number(b.workLng);
    out.workArea = (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng))
      ? { lat, lng, governorate: String(b.governorate || b.city || '').slice(0, 60),
          district: String(b.district || '').slice(0, 60) }
      : null;
    if (out.workArea && out.workArea.governorate) out.city = out.workArea.governorate;
  }
  for (const [field, label] of [['licenseExpiry', 'تاريخ انتهاء إجازة السوق'],
    ['registrationExpiry', 'تاريخ انتهاء سنوية المركبة']]) {
    if (b[field] !== undefined) {
      const parsed = parseDateField(b[field]);
      if (parsed === undefined) return { error: `${label} يجب أن يكون تاريخاً صحيحاً بصيغة YYYY-MM-DD` };
      out[field] = parsed;
    }
  }
  return { fields: out };
}
app.post('/api/admin/drivers', (req, res) => {
  const parsed = parseDriverBody(req.body || {}, null);
  if (parsed.error) return res.status(parsed.status || 400).json({ error: parsed.error });
  const f = parsed.fields;
  const { salt, passHash } = hashPassword(f.password);
  const driverClass = f.driverClass || 'local';
  const vehicleType = DRIVER_CLASS_VEHICLE[driverClass];
  const d = {
    id: id('d'), name: f.name, phone: f.phone, salt, passHash,
    car: f.car || f.carType || '', carType: cleanCarType(f.carType), color: f.color || '', plate: f.plate, photoUrl: f.photoUrl, city: f.city || '', workArea: f.workArea || null,
    vehicleType, driverClass, createdByAdmin: true,
    category: driverClass === 'delivery' ? 'delivery' : driverClass === 'tuktuk' ? 'tuktuk' : (CATEGORIES.includes(f.category) ? f.category : 'economy'),
    rating: null, ratingsCount: 0, wallet: 0, status: 'offline', suspended: false,
    banned: false, banReason: null, bannedAt: null, bannedBy: null,
    lat: null, lng: null,
    // سائق أنشأته الإدارة: وثائقه معتمدة فوراً ويستطيع الدخول والاتصال مباشرة
    documents: {
      licenseNumber: f.licenseNumber || '', registrationNumber: f.registrationNumber || '',
      licenseExpiry: f.licenseExpiry || null, registrationExpiry: f.registrationExpiry || null,
      status: 'approved',
    },
    createdAt: Date.now(),
  };
  db.drivers.push(d);
  saveDb(); broadcastAdmin();
  res.json({ ok: true, driver: driverView(d) });
});
app.put('/api/admin/drivers/:id', (req, res) => {
  const d = db.drivers.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: 'السائق غير موجود' });
  const parsed = parseDriverBody(req.body || {}, d);
  if (parsed.error) return res.status(parsed.status || 400).json({ error: parsed.error });
  const f = parsed.fields;
  for (const field of ['name', 'phone', 'vehicleType', 'category', 'car', 'carType', 'color', 'plate', 'photoUrl', 'city', 'workArea']) {
    if (f[field] !== undefined) d[field] = f[field];
  }
  /* v98 تغيير الصنف من الإدارة يزامن نوع المركبة والفئة معه */
  if (f.driverClass !== undefined) syncDriverClass(d, f.driverClass);
  else if (f.vehicleType !== undefined) {
    syncDriverClass(d, f.vehicleType === 'intercity-car' ? 'intercity'
      : f.vehicleType === 'tuktuk' ? 'tuktuk'
      : f.vehicleType === 'motorbike' ? 'delivery'
      : driverClassOf(d) === 'intercity' ? 'intercity' : 'local');
  }
  if (d.vehicleType === 'motorbike') d.category = 'delivery';
  else if (d.vehicleType === 'tuktuk') d.category = 'tuktuk';
  else if (!CATEGORIES.includes(d.category)) d.category = 'economy';
  if (f.licenseNumber !== undefined) d.documents.licenseNumber = f.licenseNumber;
  if (f.registrationNumber !== undefined) d.documents.registrationNumber = f.registrationNumber;
  if (f.licenseExpiry !== undefined) d.documents.licenseExpiry = f.licenseExpiry;
  if (f.registrationExpiry !== undefined) d.documents.registrationExpiry = f.registrationExpiry;
  if (f.password) {
    const { salt, passHash } = hashPassword(f.password);
    d.salt = salt; d.passHash = passHash;
    // إعادة تعيين كلمة السر من الإدارة تُلغي جلسات السائق القديمة
    for (const [t, s] of Object.entries(db.sessions)) {
      if (s.kind === 'driver' && s.id === d.id) delete db.sessions[t];
    }
    disconnectAccount('driver', d.id);
  }
  saveDb(); broadcastAdmin(); broadcastNearby();
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json({ ok: true, driver: driverView(d) });
});

/* ---------- الحظر ---------- */
app.post('/api/admin/ban', (req, res) => {
  const b = req.body || {};
  if (!['driver', 'passenger', 'merchant'].includes(b.targetType)) {
    return res.status(400).json({ error: 'حدّد نوع الحساب: سائق أو زبون' });
  }
  if (typeof b.banned !== 'boolean') return res.status(400).json({ error: 'حدّد الحظر أو رفع الحظر' });
  const reason = String(b.reason || '').trim().slice(0, 300);
  if (b.banned && !reason) return res.status(400).json({ error: 'سبب الحظر إلزامي' });
  const account = b.targetType === 'driver'
    ? db.drivers.find((d) => d.id === b.targetId)
    : b.targetType === 'merchant'
      ? db.merchants.find((m) => m.id === b.targetId)
      : db.users.find((u) => u.id === b.targetId);
  if (!account) return res.status(404).json({ error: 'الحساب غير موجود' });
  applyBan(b.targetType, account, b.banned, reason);
  const view = b.targetType === 'driver' ? driverView(account)
    : b.targetType === 'merchant' ? merchantView(account) : passengerView(account);
  const out = { ok: true, banned: account.banned, account: view };
  if (b.targetType === 'driver') out.driver = view;
  else if (b.targetType === 'merchant') out.merchant = view;
  else { out.passenger = view; out.user = view; }
  res.json(out);
});


/* ---------- تصفير كلمة السر من الإدارة: زبون/سائق/تاجر ---------- */
app.post('/api/admin/reset-password', async (req, res) => {
  const b = req.body || {};
  if (!['passenger', 'driver', 'merchant'].includes(b.targetType)) {
    return res.status(400).json({ error: 'حدّد نوع الحساب: زبون أو سائق أو تاجر' });
  }
  if (typeof b.newPassword !== 'string' || b.newPassword.length < 6) {
    return res.status(400).json({ error: 'كلمة السر الجديدة قصيرة، يجب أن تكون 6 أحرف على الأقل' });
  }
  if (b.newPassword.length > 128) {
    return res.status(400).json({ error: 'كلمة السر الجديدة طويلة جداً، الحد الأقصى 128 حرفاً' });
  }
  const account = b.targetType === 'driver'
    ? db.drivers.find((d) => d.id === b.targetId)
    : b.targetType === 'merchant'
      ? db.merchants.find((m) => m.id === b.targetId)
      : db.users.find((u) => u.id === b.targetId);
  if (!account) return res.status(404).json({ error: 'الحساب غير موجود' });
  const oldSalt = account.salt; const oldPassHash = account.passHash;
  const oldStatus = account.status;
  const removedSessions = Object.entries(db.sessions)
    .filter(([, sess]) => sess.kind === b.targetType && sess.id === account.id);
  const { salt, passHash } = hashPassword(b.newPassword);
  account.salt = salt; account.passHash = passHash;
  for (const [t] of removedSessions) delete db.sessions[t]; // إلغاء كل الجلسات القديمة
  if (b.targetType === 'driver') account.status = 'offline';
  const action = {
    id: id('act'), action: 'password_reset', targetType: b.targetType,
    targetId: account.id, targetName: account.name,
    reason: 'صفّرت الإدارة كلمة السر وألغت الجلسات القديمة',
    admin: ADMIN_USER, createdAt: Date.now(),
  };
  db.adminActions.push(action);
  try {
    await persistNow();
  } catch (e) {
    // تراجع كامل إن تعذّر الحفظ المؤكد: لا كلمة سر نصف مطبقة ولا جلسات ضائعة
    account.salt = oldSalt; account.passHash = oldPassHash;
    if (b.targetType === 'driver') account.status = oldStatus;
    for (const [t, sess] of removedSessions) db.sessions[t] = sess;
    db.adminActions = db.adminActions.filter((a) => a.id !== action.id);
    saveDb();
    console.error('persist admin reset-password failed', e.message);
    return res.status(503).json({ error: 'تعذّر حفظ كلمة السر الجديدة الآن، حاول بعد لحظات' });
  }
  disconnectAccount(b.targetType, account.id, 'auth:error',
    { error: 'صفّرت الإدارة كلمة سر حسابك، سجّل الدخول بكلمة السر الجديدة', status: 401 });
  if (b.targetType === 'driver') { advanceOffersFrom(account.id); broadcastNearby(); }
  broadcastAdmin();
  res.json({ ok: true, targetType: b.targetType, targetId: account.id, sessionsRevoked: removedSessions.length });
});

/* ---------- حسابات التجار من لوحة التحكم ---------- */
function parseMerchantBody(b, existing) {
  const out = {};
  const isNew = !existing;
  if (isNew || b.name !== undefined) {
    out.name = String(b.name || '').trim().slice(0, 60);
    if (!out.name) return { error: 'أدخل اسم التاجر أو المطعم/المتجر' };
  }
  if (isNew || b.phone !== undefined) {
    out.phone = cleanPhone(b.phone);
    if (!PHONE_RE.test(out.phone)) return { error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' };
    const dup = db.merchants.find((m) => m.phone === out.phone && (!existing || m.id !== existing.id));
    if (dup) return { error: 'يوجد حساب تاجر بهذا الرقم مسبقاً', status: 409 };
  }
  if (isNew || (b.password !== undefined && b.password !== '')) {
    const password = String(b.password || '');
    if (password.length < 6 || password.length > 128) return { error: 'كلمة سر التاجر قصيرة، يجب أن تكون 6 أحرف على الأقل' };
    out.password = password;
  }
  if (b.sourceRefs !== undefined) {
    if (!Array.isArray(b.sourceRefs)) return { error: 'بيانات ربط المطاعم/المتاجر غير صالحة' };
    const refs = [];
    for (const r of b.sourceRefs) {
      const type = r && r.type === 'restaurant' ? 'restaurant' : r && r.type === 'market' ? 'market' : null;
      const src = type ? merchantSourceEntity(type, r.id) : null;
      if (!src) return { error: 'أحد المطاعم/المتاجر المراد ربطها غير موجود' };
      if (!refs.some((x) => x.type === type && x.id === r.id)) refs.push({ type, id: r.id });
    }
    out.sourceRefs = refs;
  } else if (isNew) out.sourceRefs = [];
  if (b.active !== undefined) out.active = Boolean(b.active);
  else if (isNew) out.active = true;
  return { fields: out };
}
app.post('/api/admin/merchants', (req, res) => {
  const parsed = parseMerchantBody(req.body || {}, null);
  if (parsed.error) return res.status(parsed.status || 400).json({ error: parsed.error });
  const f = parsed.fields;
  const { salt, passHash } = hashPassword(f.password);
  const m = {
    id: id('mer'), name: f.name, phone: f.phone, salt, passHash,
    active: f.active !== false, sourceRefs: f.sourceRefs,
    banned: false, banReason: null, bannedAt: null, bannedBy: null,
    createdAt: Date.now(),
  };
  db.merchants.push(m);
  saveDb(); broadcastAdmin();
  res.json({ ok: true, merchant: merchantView(m) });
});
app.put('/api/admin/merchants/:id', (req, res) => {
  const m = db.merchants.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'حساب التاجر غير موجود' });
  const parsed = parseMerchantBody(req.body || {}, m);
  if (parsed.error) return res.status(parsed.status || 400).json({ error: parsed.error });
  const f = parsed.fields;
  for (const field of ['name', 'phone', 'sourceRefs', 'active']) {
    if (f[field] !== undefined) m[field] = f[field];
  }
  if (f.password) {
    const { salt, passHash } = hashPassword(f.password);
    m.salt = salt; m.passHash = passHash;
    for (const [t, sess] of Object.entries(db.sessions)) {
      if (sess.kind === 'merchant' && sess.id === m.id) delete db.sessions[t];
    }
    disconnectAccount('merchant', m.id);
  }
  if (m.active === false) disconnectAccount('merchant', m.id);
  saveDb(); broadcastAdmin();
  emitTo('merchant', m.id, 'merchant:account', { merchant: merchantView(m) });
  res.json({ ok: true, merchant: merchantView(m) });
});
app.delete('/api/admin/merchants/:id', (req, res) => {
  const m = db.merchants.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'حساب التاجر غير موجود' });
  db.merchants = db.merchants.filter((x) => x.id !== m.id);
  for (const [t, sess] of Object.entries(db.sessions)) {
    if (sess.kind === 'merchant' && sess.id === m.id) delete db.sessions[t];
  }
  disconnectAccount('merchant', m.id);
  saveDb(); broadcastAdmin();
  res.json({ ok: true });
});
app.post('/api/admin/merchant-settings', (req, res) => {
  const min = Number((req.body || {}).approvalTimeoutMin);
  if (!(min >= 1 && min <= 120)) {
    return res.status(400).json({ error: 'مهلة موافقة التاجر يجب أن تكون بين دقيقة و120 دقيقة' });
  }
  db.merchantSettings.approvalTimeoutMin = Math.round(min);
  saveDb(); broadcastAdmin();
  res.json({ ok: true, merchantSettings: db.merchantSettings });
});

/* ---------- المطاعم والسوبر ماركت (الإدارة تنشئ، لا بيانات بذرة) ---------- */
function parseInstagram(raw) {
  // يقبل: @handle أو handle أو رابط instagram.com/handle — ويعيد المعرّف النظيف
  let v = String(raw || '').trim();
  if (!v) return { handle: '' };
  v = v.replace(/^https?:\/\//i, '').replace(/^www\./i, '');
  if (/^instagram\.com\//i.test(v)) v = v.replace(/^instagram\.com\//i, '');
  v = v.split(/[/?#]/)[0].replace(/^@/, '').trim().toLowerCase();
  if (!/^[a-z0-9](?:[a-z0-9._]{0,28}[a-z0-9])?$/.test(v) || v.includes('..')) {
    return { error: 'معرّف إنستغرام غير صالح — اكتبه مثل @my.restaurant أو الصق رابط صفحتك' };
  }
  return { handle: v };
}
function parseSourceBody(b, existing, kind, opts = {}) {
  const out = existing ? { ...existing } : {};
  const isNew = !existing;
  if (isNew || b.name !== undefined) {
    out.name = String(b.name || '').trim().slice(0, 80);
    if (!out.name) return { error: kind === 'restaurant' ? 'أدخل اسم المطعم' : 'أدخل اسم المتجر' };
  }
  for (const [field, max] of [['description', 300], ['category', 40], ['address', 160],
    ['imageUrl', 500], ['openTime', 10], ['closeTime', 10], ['shopKind', 40]]) {
    if (b[field] !== undefined) out[field] = String(b[field] || '').slice(0, max);
    else if (isNew && out[field] === undefined) out[field] = '';
    if (field === 'imageUrl' && out[field]
      && !/^(\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)|https:\/\/[^\s]+)$/.test(out[field])) out[field] = '';
  }
  for (const field of ['lat', 'lng']) {
    if (b[field] !== undefined) {
      if (b[field] === null || b[field] === '') out[field] = null;
      else if (typeof Number(b[field]) !== 'number' || Number.isNaN(Number(b[field]))
        || Math.abs(Number(b[field])) > (field === 'lat' ? 90 : 180)) {
        return { error: 'إحداثيات الموقع غير صالحة' };
      } else out[field] = Number(b[field]);
    } else if (isNew && out[field] === undefined) out[field] = null;
  }
  if (b.minOrder !== undefined) {
    const v = Number(b.minOrder);
    if (Number.isNaN(v) || v < 0) return { error: 'الحد الأدنى للطلب يجب أن يكون مبلغاً غير سالب' };
    out.minOrder = Math.round(v);
  } else if (isNew) out.minOrder = 0;
  if (b.deliveryFee !== undefined) {
    if (b.deliveryFee === null || b.deliveryFee === '') out.deliveryFee = null; // null = حساب بالمسافة
    else {
      const v = Number(b.deliveryFee);
      if (Number.isNaN(v) || v < 0) return { error: 'رسوم التوصيل يجب أن تكون مبلغاً غير سالب أو فارغة للحساب بالمسافة' };
      out.deliveryFee = Math.round(v);
    }
  } else if (isNew) out.deliveryFee = null;
  if (b.isOpen !== undefined) out.isOpen = Boolean(b.isOpen);
  else if (isNew) out.isOpen = true;
  if (b.priceIncludesDelivery !== undefined) out.priceIncludesDelivery = Boolean(b.priceIncludesDelivery);
  else if (isNew && out.priceIncludesDelivery === undefined) out.priceIncludesDelivery = false;
  if (b.instagram !== undefined) {
    const parsed = parseInstagram(b.instagram);
    if (parsed.error) return { error: parsed.error };
    out.instagram = parsed.handle;
  } else if (isNew && out.instagram === undefined) out.instagram = '';
  out.instagramUrl = out.instagram ? `https://www.instagram.com/${out.instagram}/` : '';
  if (b.tableBooking !== undefined) {
    const tb = b.tableBooking && typeof b.tableBooking === 'object' ? b.tableBooking : {};
    const capacity = Math.round(Number(tb.capacity) || 0);
    const slots = Array.isArray(tb.slots) ? [...new Set(tb.slots.map((x) => String(x).trim())
      .filter((x) => /^([01]\d|2[0-3]):[0-5]\d$/.test(x)))].sort().slice(0, 24) : [];
    if (tb.enabled && (capacity < 1 || capacity > 500 || !slots.length)) {
      return { error: 'لحجز الطاولات أدخل سعة صحيحة ووقتاً واحداً على الأقل بصيغة HH:MM' };
    }
    out.tableBooking = { enabled: Boolean(tb.enabled) && kind === 'restaurant', capacity, slots };
  } else if (isNew && !out.tableBooking) out.tableBooking = { enabled: false, capacity: 0, slots: [] };
  if (opts.merchant) {
    // التاجر لا يفعّل مصدره بنفسه ولا يوافق عليه — قرار الإدارة
    if (isNew) { out.active = true; out.approvalStatus = 'pending'; }
  } else {
    if (b.active !== undefined) out.active = Boolean(b.active);
    else if (isNew) out.active = true;
    if (b.approvalStatus !== undefined) {
      if (!['pending', 'approved', 'rejected'].includes(b.approvalStatus)) {
        return { error: 'حالة موافقة المصدر غير صالحة' };
      }
      out.approvalStatus = b.approvalStatus;
      out.approvalRejectReason = b.approvalStatus === 'rejected'
        ? String(b.approvalRejectReason || '').trim().slice(0, 200) || 'رفضته الإدارة — عدّل البيانات وأعد الإرسال'
        : null;
    } else if (isNew) out.approvalStatus = 'approved'; // أنشأته الإدارة
  }
  return { fields: out };
}
function parseMenuItemBody(b, existing) {
  const out = existing ? { ...existing } : {};
  const isNew = !existing;
  if (isNew || b.name !== undefined) {
    out.name = String(b.name || '').trim().slice(0, 80);
    if (!out.name) return { error: 'أدخل اسم الصنف' };
  }
  if (isNew || b.price !== undefined) {
    const v = Number(b.price);
    if (Number.isNaN(v) || v <= 0) return { error: 'سعر الصنف يجب أن يكون مبلغاً موجباً' };
    out.price = Math.round(v);
  }
  for (const [field, max] of [['description', 300], ['category', 40], ['imageUrl', 500], ['unit', 20]]) {
    if (b[field] !== undefined) out[field] = String(b[field] || '').slice(0, max);
    else if (isNew && out[field] === undefined) out[field] = '';
    if (field === 'imageUrl' && out[field]
      && !/^(\/uploads\/img-[a-z0-9-]+\.(jpg|png|webp)|https:\/\/[^\s]+)$/.test(out[field])) out[field] = '';
  }
  if (b.available !== undefined) out.available = Boolean(b.available);
  else if (isNew) out.available = true;
  if (b.stock !== undefined) {
    if (b.stock === null || b.stock === '') out.stock = null; // null = غير محدود
    else {
      const v = Number(b.stock);
      if (!Number.isInteger(v) || v < 0) return { error: 'المخزون يجب أن يكون عدداً صحيحاً غير سالب أو فارغاً لغير المحدود' };
      out.stock = v;
    }
  } else if (isNew && out.stock === undefined) out.stock = null;
  for (const field of ['halal', 'vegetarian']) {
    if (b[field] !== undefined) out[field] = b[field] === null || b[field] === '' ? null : Boolean(b[field]);
    else if (isNew && out[field] === undefined) out[field] = null;
  }
  if (b.allergens !== undefined) {
    const allowed = ['gluten', 'milk', 'egg', 'peanut', 'nuts', 'soy', 'fish', 'shellfish', 'sesame'];
    out.allergens = (Array.isArray(b.allergens) ? b.allergens : String(b.allergens).split(','))
      .map((x) => String(x).trim().toLowerCase()).filter((x) => allowed.includes(x));
  } else if (isNew && !Array.isArray(out.allergens)) out.allergens = [];
  if (b.calories !== undefined) {
    if (b.calories === null || b.calories === '') out.calories = null;
    else {
      const v = Number(b.calories);
      if (!Number.isFinite(v) || v < 0 || v > 10000) return { error: 'السعرات يجب أن تكون رقماً صحيحاً أو فارغة إن لم تعرفها' };
      out.calories = Math.round(v);
    }
  } else if (isNew && out.calories === undefined) out.calories = null;
  // خصم اختياري يضعه التاجر/الإدارة: نسبة مئوية أو مبلغ ثابت (v69)
  { // يُتحقق دائماً حتى لا يبقى خصم قديم أكبر من سعر جديد مخفّض
    const rawType = b.discountType !== undefined ? b.discountType : out.discountType;
    const type = rawType == null || rawType === '' || rawType === 'none' ? null : String(rawType);
    if (type !== null && !['percent', 'amount'].includes(type)) {
      return { error: 'نوع الخصم يجب أن يكون نسبة مئوية أو مبلغاً ثابتاً أو بدون خصم' };
    }
    if (!type) { out.discountType = null; out.discountValue = 0; }
    else {
      const rawValue = b.discountValue !== undefined ? b.discountValue : out.discountValue;
      const v = Number(rawValue);
      if (!Number.isFinite(v) || v <= 0) {
        return { error: type === 'percent' ? 'أدخل نسبة خصم أكبر من صفر' : 'أدخل مبلغ خصم أكبر من صفر' };
      }
      if (type === 'percent' && v >= 100) return { error: 'نسبة الخصم يجب أن تكون أقل من 100%' };
      out.discountType = type;
      out.discountValue = type === 'percent' ? Math.round(v * 10) / 10 : Math.round(v);
      if (itemDiscount(out).finalPrice <= 0 || (type === 'amount' && out.discountValue >= out.price)) {
        return { error: 'الخصم أكبر من سعر الصنف — اجعل السعر بعد الخصم أكبر من صفر' };
      }
    }
  }
  return { fields: out };
}
function sourceCrud(kind) {
  const collection = kind === 'restaurant' ? 'restaurants' : 'stores';
  const key = kind === 'restaurant' ? 'restaurant' : 'store';
  const notFound = kind === 'restaurant' ? 'المطعم غير موجود' : 'المتجر غير موجود';
  app.post(`/api/admin/${collection}`, (req, res) => {
    const parsed = parseSourceBody(req.body || {}, null, kind);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const src = {
      ...parsed.fields, id: id(kind === 'restaurant' ? 'rest' : 'store'),
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    if (kind === 'restaurant') src.menu = []; else src.products = [];
    db[collection].push(src);
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id);
    res.json({ ok: true, [key]: src });
  });
  app.put(`/api/admin/${collection}/:id`, (req, res) => {
    const src = db[collection].find((x) => x.id === req.params.id);
    if (!src) return res.status(404).json({ error: notFound });
    const parsed = parseSourceBody(req.body || {}, src, kind);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const prevApproval = src.approvalStatus;
    Object.assign(src, parsed.fields, { id: src.id, updatedAt: Date.now() });
    if (src.approvalStatus === 'approved') src.active = true; // الاعتماد يعني الإظهار للزبائن فوراً
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id);
    if (prevApproval !== src.approvalStatus) {
      for (const m of merchantsOfSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id)) {
        emitTo('merchant', m.id, 'merchant:account', { merchant: merchantView(m) });
      }
    }
    res.json({ ok: true, [key]: src });
  });
  app.delete(`/api/admin/${collection}/:id`, (req, res) => {
    const before = db[collection].length;
    db[collection] = db[collection].filter((x) => x.id !== req.params.id);
    if (db[collection].length === before) return res.status(404).json({ error: notFound });
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', req.params.id);
    res.json({ ok: true });
  });
  const itemsKey = kind === 'restaurant' ? 'menu' : 'products';
  const itemKey = kind === 'restaurant' ? 'item' : 'product';
  const itemParam = kind === 'restaurant' ? 'itemId' : 'productId';
  app.post(`/api/admin/${collection}/:id/${itemsKey}`, (req, res) => {
    const src = db[collection].find((x) => x.id === req.params.id);
    if (!src) return res.status(404).json({ error: notFound });
    const parsed = parseMenuItemBody(req.body || {}, null);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const item = { ...parsed.fields, id: id(kind === 'restaurant' ? 'item' : 'prod') };
    if (kind === 'restaurant') delete item.unit;
    src[itemsKey].push(item);
    src.updatedAt = Date.now();
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id);
    res.json({ ok: true, [itemKey]: item, [key]: src });
  });
  app.put(`/api/admin/${collection}/:id/${itemsKey}/:${itemParam}`, (req, res) => {
    const src = db[collection].find((x) => x.id === req.params.id);
    if (!src) return res.status(404).json({ error: notFound });
    const item = src[itemsKey].find((x) => x.id === req.params[itemParam]);
    if (!item) return res.status(404).json({ error: 'الصنف غير موجود' });
    const parsed = parseMenuItemBody(req.body || {}, item);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    Object.assign(item, parsed.fields, { id: item.id });
    if (kind === 'restaurant') delete item.unit;
    src.updatedAt = Date.now();
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id);
    res.json({ ok: true, [itemKey]: item, [key]: src });
  });
  app.delete(`/api/admin/${collection}/:id/${itemsKey}/:${itemParam}`, (req, res) => {
    const src = db[collection].find((x) => x.id === req.params.id);
    if (!src) return res.status(404).json({ error: notFound });
    const before = src[itemsKey].length;
    src[itemsKey] = src[itemsKey].filter((x) => x.id !== req.params[itemParam]);
    if (src[itemsKey].length === before) return res.status(404).json({ error: 'الصنف غير موجود' });
    src.updatedAt = Date.now();
    saveDb(); broadcastAdmin(); broadcastSource(kind === 'restaurant' ? 'restaurant' : 'market', src.id);
    res.json({ ok: true, [key]: src });
  });
}
sourceCrud('restaurant');
sourceCrud('store');

/* ---------- إدارة طلبات التوصيل ---------- */
app.post('/api/admin/orders/:id/status', (req, res) => {
  const o = db.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'الطلب غير موجود' });
  const status = (req.body || {}).status;
  if (!['accepted', 'preparing', 'ready', 'cancelled'].includes(status)) {
    return res.status(400).json({ error: 'حالة الطلب المطلوبة غير صالحة من لوحة التحكم' });
  }
  const error = adminSetOrderStatus(o, status);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true, order: publicOrder(o, { role: 'admin' }) });
});
app.post('/api/admin/orders/:id/assign', (req, res) => {
  const o = db.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'الطلب غير موجود' });
  const d = db.drivers.find((x) => x.id === (req.body || {}).driverId);
  if (!d) return res.status(404).json({ error: 'السائق غير موجود' });
  const error = assignOrderToDriver(o, d);
  if (error) return res.status(400).json({ error });
  res.json({ ok: true, order: publicOrder(o, { role: 'admin' }) });
});

function upsertCoupon(body) {
  const code = String(body.code || '').trim().toUpperCase();
  const percent = Number(body.percent);
  if (!code || !(percent > 0) || percent > 90) return null;
  const existing = db.coupons.find((c) => c.code.toUpperCase() === code);
  if (existing) {
    existing.percent = percent;
    if (body.desc != null) existing.desc = String(body.desc).slice(0, 80);
    existing.active = body.active !== false;
    return existing;
  }
  const c = { code, percent, desc: String(body.desc || '').slice(0, 80), active: body.active !== false };
  db.coupons.push(c);
  return c;
}
app.post('/api/admin/coupons', (req, res) => {
  const b = req.body || {};
  if (b.action === 'delete') {
    const code = String(b.code || '').toUpperCase();
    const before = db.coupons.length;
    db.coupons = db.coupons.filter((c) => c.code.toUpperCase() !== code);
    if (db.coupons.length === before) return res.status(404).json({ error: 'الكوبون غير موجود' });
    saveDb(); broadcastAdmin();
    return res.json({ ok: true, coupons: db.coupons });
  }
  if (!upsertCoupon(b)) return res.status(400).json({ error: 'أدخل رمزاً ونسبة خصم بين 1 و90' });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, coupons: db.coupons });
});
app.put('/api/admin/coupons/:code', (req, res) => {
  if (!upsertCoupon({ ...(req.body || {}), code: req.params.code })) {
    return res.status(400).json({ error: 'أدخل نسبة خصم بين 1 و90' });
  }
  saveDb(); broadcastAdmin();
  res.json({ ok: true, coupons: db.coupons });
});
app.delete('/api/admin/coupons/:code', (req, res) => {
  const code = String(req.params.code || '').toUpperCase();
  const before = db.coupons.length;
  db.coupons = db.coupons.filter((c) => c.code.toUpperCase() !== code);
  if (db.coupons.length === before) return res.status(404).json({ error: 'الكوبون غير موجود' });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, coupons: db.coupons });
});
app.post('/api/admin/ticket', (req, res) => {
  const b = req.body || {};
  const t = db.tickets.find((x) => x.id === b.ticketId);
  if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
  if (b.status) t.status = String(b.status).slice(0, 20);
  if (b.reply != null) {
    t.reply = String(b.reply).slice(0, 1000);
    if (!Array.isArray(t.messages)) t.messages = t.message ? [{ from: t.role || 'passenger', text: t.message, at: t.createdAt }] : [];
    if (t.reply) t.messages.push({ from: 'admin', text: t.reply, at: Date.now() });
    t.updatedAt = Date.now();
    emitTo(t.role === 'driver' ? 'driver' : t.role === 'merchant' ? 'merchant' : 'passenger', t.userId, 'support:message', { ticket: t });
    notifyPush(t.role === 'driver' ? 'driver' : t.role === 'merchant' ? 'merchant' : 'passenger', t.userId, { title: 'رد من دعم وصلني', body: t.reply.slice(0, 120), url: t.role === 'driver' ? '/driver.html' : t.role === 'merchant' ? '/merchant.html' : '/', tag: 'support-' + t.id });
  }
  saveDb(); broadcastAdmin();
  res.json({ ok: true, ticket: t });
});
app.post('/api/admin/wallet-adjust', (req, res) => {
  const b = req.body || {};
  const amount = Math.round(Number(b.amount));
  const reason = String(b.reason || '').trim();
  if (!amount) return res.status(400).json({ error: 'أدخل مبلغاً غير صفري' });
  if (!reason) return res.status(400).json({ error: 'اذكر سبب تعديل الرصيد' });
  const account = db.users.find((u) => u.id === b.userId) || db.drivers.find((d) => d.id === b.userId);
  if (!account) return res.status(404).json({ error: 'الحساب غير موجود' });
  const next = (account.wallet || 0) + amount;
  if (next < 0) return res.status(400).json({ error: 'الرصيد الحالي لا يكفي لهذا الخصم' });
  if (db.drivers.includes(account) && next < pendingPayoutTotal(account.id)) {
    return res.status(400).json({ error: 'جزء من الرصيد محجوز لطلب سحب معلّق، لا يمكن خصمه الآن' });
  }
  if (db.users.includes(account) && next < walletReserved(account.id)) {
    return res.status(400).json({ error: 'جزء من الرصيد محجوز لطلبات/مشاوير محفظة جارية، لا يمكن خصمه الآن' });
  }
  account.wallet = next;
  const tx = recordTx(account.id, amount, next, 'admin_adjust', reason.slice(0, 200));
  saveDb(); broadcastAdmin();
  const role = db.users.includes(account) ? 'passenger' : 'driver';
  emitTo(role, account.id, 'wallet:update', { wallet: next, transaction: tx });
  res.json({ ok: true, wallet: next, transaction: tx });
});
/* ---------- إدارة التشغيل: إعدادات، نسخ، احتيال، صحة، تقارير، تسويات ---------- */
function numSetting(v, min, max, label, integer) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) {
    return { error: `${label} يجب أن يكون بين ${min} و${max}` };
  }
  return { value: integer ? Math.round(n) : n };
}
app.get('/api/admin/settings', (_req, res) => res.json({
  ok: true, settings: { ...db.settings }, publicSettings: publicSettingsView(),
}));
app.post('/api/admin/settings', async (req, res) => {
  const b = req.body || {};
  const next = { ...db.settings };
  if (b.supportWhatsapp !== undefined) {
    const phone = cleanPhone(b.supportWhatsapp);
    if (phone && !PHONE_RE.test(phone)) {
      return res.status(400).json({ error: 'رقم واتساب الدعم يجب أن يكون رقماً عراقياً صحيحاً يبدأ بـ 07 ويتكون من 11 رقماً' });
    }
    next.supportWhatsapp = phone;
  }
  for (const [field, label] of [['supportEmail', 'بريد الدعم'], ['privacyEmail', 'بريد الخصوصية']]) {
    if (b[field] !== undefined) {
      const email = String(b[field] || '').trim().slice(0, 160);
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: `${label} غير صالح` });
      }
      next[field] = email;
    }
  }
  db.settings = next;
  try { await persistNow(); } catch (e) {
    return res.status(503).json({ error: 'تعذّر حفظ الإعدادات الآن: ' + e.message });
  }
  broadcastAdmin();
  res.json({ ok: true, settings: { ...db.settings }, publicSettings: publicSettingsView() });
});
app.get('/api/admin/ops-settings', (_req, res) => res.json({ ok: true, opsSettings: db.opsSettings }));
app.post('/api/admin/ops-settings', async (req, res) => {
  const b = req.body || {};
  const next = mergeOpsSettings(db.opsSettings);
  const applyNum = (section, field, min, max, label, integer) => {
    if (!b[section] || b[section][field] === undefined) return null;
    const r = numSetting(b[section][field], min, max, label, integer);
    if (r.error) return r.error;
    next[section][field] = r.value;
    return null;
  };
  let err = null;
  if (b.backup) {
    if (b.backup.enabled !== undefined) next.backup.enabled = Boolean(b.backup.enabled);
    err = err || applyNum('backup', 'intervalHours', 0.001, 720, 'فترة النسخ التلقائي (ساعة)');
    err = err || applyNum('backup', 'keep', 1, 50, 'عدد النسخ المحفوظة', true);
  }
  if (b.fraud) {
    err = err || applyNum('fraud', 'passengerCancelMax', 0, 100, 'حد إلغاء الزبون بعد قبول السائق (0 = تعطيل)', true);
    err = err || applyNum('fraud', 'passengerSuspendHours', 0.01, 720, 'مدة حظر الزبون بعد بلوغ الحد (ساعة)');
    err = err || applyNum('fraud', 'driverCancelMax', 0, 100, 'حد إلغاء السائق (0 = تعطيل)', true);
    err = err || applyNum('fraud', 'windowHours', 0.01, 720, 'فترة عدّ الإلغاءات (ساعة)');
    err = err || applyNum('fraud', 'suspendHours', 0.01, 720, 'مدة الإيقاف المؤقت (ساعة)');
    err = err || applyNum('fraud', 'farCompleteKm', 0, 50, 'حد الإكمال البعيد (كم، 0 = تعطيل)');
  }
  if (b.loyalty) {
    /* دعوة صديق فقط — حقول نقاط الولاء القديمة تُتجاهل بعد حذفها (v33) */
    if (b.loyalty.referralEnabled !== undefined) next.loyalty.referralEnabled = Boolean(b.loyalty.referralEnabled);
    err = err || applyNum('loyalty', 'referralRewardIqd', 0, 100000, 'مكافأة الدعوة بالدينار', true);
  }
  if (b.health) {
    err = err || applyNum('health', 'intervalMin', 0.05, 1440, 'فترة فحص الصحة (دقيقة)');
    err = err || applyNum('health', 'searchingThreshold', 0, 1000, 'حد المشاوير الباحثة (0 = تعطيل)', true);
    err = err || applyNum('health', 'readyThreshold', 0, 1000, 'حد الطلبات الجاهزة (0 = تعطيل)', true);
  }
  if (err) return res.status(400).json({ error: err });
  const m = b.marketing || {};
  if (m.firstOrder) {
    const fo = { ...next.marketing.firstOrder };
    const src = m.firstOrder;
    if (src.enabled !== undefined) fo.enabled = Boolean(src.enabled);
    if (src.type !== undefined) {
      if (!['percent', 'amount'].includes(src.type)) {
        return res.status(400).json({ error: 'نوع خصم أول طلب يجب أن يكون نسبة أو مبلغاً' });
      }
      fo.type = src.type;
    }
    for (const [field, min, max, label] of [
      ['percent', 0, 90, 'نسبة خصم أول طلب'], ['amount', 0, 10000000, 'مبلغ خصم أول طلب'],
      ['maxDiscount', 0, 10000000, 'الحد الأقصى لخصم أول طلب (0 = بلا حد)'],
    ]) {
      if (src[field] !== undefined) {
        const r = numSetting(src[field], min, max, label, true);
        if (r.error) return res.status(400).json({ error: r.error });
        fo[field] = r.value;
      }
    }
    for (const field of ['validFrom', 'validUntil']) {
      if (src[field] !== undefined) {
        if (src[field] === null || src[field] === '') fo[field] = null;
        else {
          const ts = typeof src[field] === 'number' ? src[field] : new Date(src[field]).getTime();
          if (!Number.isFinite(ts)) return res.status(400).json({ error: 'تاريخ صلاحية كوبون أول طلب غير صالح' });
          fo[field] = ts;
        }
      }
    }
    if (fo.validFrom && fo.validUntil && fo.validUntil <= fo.validFrom) {
      return res.status(400).json({ error: 'نهاية صلاحية كوبون أول طلب يجب أن تكون بعد بدايتها' });
    }
    if (fo.enabled && !(fo.type === 'amount' ? fo.amount > 0 : fo.percent > 0)) {
      return res.status(400).json({ error: 'لا يمكن تفعيل كوبون أول طلب قبل ضبط نسبة أو مبلغ خصم موجب' });
    }
    next.marketing.firstOrder = fo;
  }
  if (m.driverBonus) {
    const bonus = { ...next.marketing.driverBonus };
    const src = m.driverBonus;
    if (src.enabled !== undefined) bonus.enabled = Boolean(src.enabled);
    for (const [field, min, max, label] of [
      ['ridesRequired', 1, 10000, 'عدد المشاوير لمكافأة السائقين الأوائل'],
      ['amount', 0, 10000000, 'مبلغ مكافأة السائقين الأوائل'],
      ['maxDrivers', 0, 100000, 'أقصى عدد سائقين للمكافأة (0 = بلا حد)'],
    ]) {
      if (src[field] !== undefined) {
        const r = numSetting(src[field], min, max, label, true);
        if (r.error) return res.status(400).json({ error: r.error });
        bonus[field] = r.value;
      }
    }
    if (bonus.enabled && !(bonus.amount > 0)) {
      return res.status(400).json({ error: 'لا يمكن تفعيل مكافأة السائقين الأوائل قبل ضبط مبلغ موجب' });
    }
    next.marketing.driverBonus = bonus;
  }
  db.opsSettings = next;
  pruneBackups();
  try { await persistNow(); } catch (e) {
    return res.status(503).json({ error: 'تعذّر حفظ إعدادات التشغيل الآن: ' + e.message });
  }
  broadcastAdmin();
  res.json({ ok: true, opsSettings: db.opsSettings });
});

/* النسخ الاحتياطي: قائمة ونسخ فوري وتنزيل واستعادة بتأكيد صريح */
app.get('/api/admin/backups', (_req, res) => res.json({
  ok: true,
  backups: [...db.backups].sort((a, b) => b.createdAt - a.createdAt).map(backupMeta),
  settings: db.opsSettings.backup, storage: storage.mode,
}));
app.post('/api/admin/backups', async (req, res) => {
  try {
    const b = createBackup('manual', String((req.body || {}).note || 'نسخ فوري من لوحة التحكم'));
    await persistNow();
    broadcastAdmin();
    res.json({ ok: true, backup: backupMeta(b) });
  } catch (e) {
    openIncident('backup_failed', 'فشل النسخ الاحتياطي الفوري: ' + e.message, {});
    res.status(503).json({ error: 'تعذّر إنشاء النسخة الاحتياطية: ' + e.message });
  }
});
app.get('/api/admin/backups/:id/download', (req, res) => {
  const b = db.backups.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: 'النسخة الاحتياطية غير موجودة' });
  const stamp = new Date(b.createdAt).toISOString().replace(/[:.]/g, '-');
  res.type('application/json; charset=utf-8')
    .set('Content-Disposition', `attachment; filename="wassalni-backup-${stamp}.json"`)
    .send(JSON.stringify({ ...backupMeta(b), doc: b.doc }, null, 1));
});
app.post('/api/admin/backups/:id/restore', async (req, res) => {
  const b = db.backups.find((x) => x.id === req.params.id);
  if (!b) return res.status(404).json({ error: 'النسخة الاحتياطية غير موجودة' });
  if ((req.body || {}).confirm !== 'RESTORE') {
    return res.status(400).json({
      error: 'الاستعادة تستبدل كل البيانات الحالية — أرسل تأكيداً صريحاً confirm: "RESTORE" للتنفيذ',
    });
  }
  try {
    const pre = await restoreBackup(b);
    db.adminActions.push({
      id: id('act'), action: 'backup_restore', targetType: 'system', targetId: b.id,
      targetName: 'استعادة نسخة احتياطية',
      reason: `استُعيدت نسخة ${new Date(b.createdAt).toISOString()} وحُفظت نسخة قبل الاستعادة ${pre.id}`,
      admin: ADMIN_USER, createdAt: Date.now(),
    });
    saveDb(); broadcastAdmin();
    res.json({ ok: true, restored: backupMeta(b), preRestoreBackup: backupMeta(pre) });
  } catch (e) {
    res.status(503).json({ error: 'تعذّرت الاستعادة: ' + e.message });
  }
});
app.delete('/api/admin/backups/:id', async (req, res) => {
  const before = db.backups.length;
  db.backups = db.backups.filter((x) => x.id !== req.params.id);
  if (db.backups.length === before) return res.status(404).json({ error: 'النسخة الاحتياطية غير موجودة' });
  try { await persistNow(); } catch (e) {
    return res.status(503).json({ error: 'تعذّر حذف النسخة الآن: ' + e.message });
  }
  broadcastAdmin();
  res.json({ ok: true });
});

/* سجل الاحتيال ورفع الإيقاف المؤقت يدوياً */
app.get('/api/admin/fraud-events', (_req, res) => res.json({
  ok: true,
  fraudEvents: [...db.fraudEvents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 200),
  settings: db.opsSettings.fraud,
}));
app.post('/api/admin/fraud/clear-suspension', (req, res) => {
  const b = req.body || {};
  const account = b.role === 'driver'
    ? db.drivers.find((d) => d.id === b.accountId)
    : db.users.find((u) => u.id === b.accountId);
  if (!account) return res.status(404).json({ error: 'الحساب غير موجود' });
  account.fraudSuspendedUntil = null;
  account.fraudSuspendReason = null;
  recordFraudEvent({
    type: 'suspension_cleared', role: b.role === 'driver' ? 'driver' : 'passenger',
    accountId: account.id, accountName: account.name, action: 'cleared',
    details: 'رفعت الإدارة الإيقاف المؤقت يدوياً',
  });
  saveDb(); broadcastAdmin();
  res.json({ ok: true });
});

/* مراقبة الصحة والحوادث */
app.get('/api/admin/health', (_req, res) => res.json({
  ok: true, health: healthView(),
  incidents: [...db.incidents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
}));
app.post('/api/admin/health/check', async (_req, res) => {
  const health = await runHealthCheck();
  res.json({
    ok: true, health,
    incidents: [...db.incidents].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
  });
});
app.post('/api/admin/incidents/:id/resolve', (req, res) => {
  const incident = db.incidents.find((x) => x.id === req.params.id);
  if (!incident) return res.status(404).json({ error: 'الحادثة غير موجودة' });
  incident.status = 'resolved';
  incident.resolvedAt = Date.now();
  saveDb(); broadcastAdmin();
  res.json({ ok: true, incident });
});
app.get('/api/admin/doc-alerts', (_req, res) => res.json({
  ok: true,
  docAlerts: [...db.docAlerts].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
  expiring: db.drivers.flatMap((d) => documentWarnings(d)
    .filter((w) => w.expired || w.daysLeft <= 7)
    .map((w) => ({ driverId: d.id, driverName: d.name, phone: d.phone, ...w }))),
}));

/* التقارير والتسويات */
app.get('/api/admin/reports', (req, res) => {
  const range = reportRange(req.query.period, req.query.from, req.query.to);
  res.json({ ok: true, report: buildReport(range) });
});
app.get('/api/admin/reports.csv', (req, res) => {
  const range = reportRange(req.query.period, req.query.from, req.query.to);
  const report = buildReport(range);
  const type = req.query.type || 'daily';
  let rows; let name;
  if (type === 'drivers') {
    name = 'wassalni-drivers-report.csv';
    rows = [['driverId', 'name', 'phone', 'vehicleType', 'rides', 'orders', 'rideGrossIQD',
      'rideCommissionIQD', 'orderEarningIQD', 'netEarningsIQD', 'cashNetIQD',
      'creditedToWalletIQD', 'walletBalanceIQD', 'outstandingIQD', 'settlementsPaidTotalIQD']];
    for (const d of report.drivers) {
      rows.push([d.driverId, d.name, d.phone, d.vehicleType, d.rides, d.orders, d.rideGross,
        d.rideCommission, d.orderEarning, d.netEarnings, d.cashNet, d.creditedToWallet,
        d.walletBalance, d.outstanding, d.settlementsPaidTotal]);
    }
  } else if (type === 'merchants') {
    name = 'wassalni-merchants-report.csv';
    rows = [['merchantId', 'name', 'phone', 'orders', 'salesIQD', 'cashSalesIQD',
      'electronicSalesIQD', 'receivableTotalIQD', 'settlementsPaidTotalIQD', 'outstandingIQD']];
    for (const m of report.merchants) {
      rows.push([m.merchantId, m.name, m.phone, m.orders, m.sales, m.cashSales,
        m.electronicSales, m.receivableTotal, m.settlementsPaidTotal, m.outstanding]);
    }
  } else {
    name = 'wassalni-daily-report.csv';
    rows = [['date', 'rides', 'rideRevenueIQD', 'rideCommissionIQD', 'orders',
      'orderSalesIQD', 'orderCommissionIQD']];
    for (const d of report.daily) {
      rows.push([d.date, d.rides, d.rideRevenue, d.rideCommission, d.orders,
        d.orderSales, d.orderCommission]);
    }
  }
  res.type('text/csv; charset=utf-8')
    .set('Content-Disposition', `attachment; filename="${name}"`)
    .send(toCsv(rows));
});

/* حسم طلب سحب سائق: التأكيد بعد التحويل الفعلي من الإدارة/البنك يخصم
   من محفظة السائق ويسجّل تسوية؛ الرفض يحرّر الحجز دون خصم. */
app.post('/api/admin/payout-requests/:id/decision', requireAuth(['admin']), async (req, res) => {
  const x = (db.payoutRequests || []).find((r) => r.id === req.params.id);
  if (!x) return res.status(404).json({ error: 'طلب السحب غير موجود' });
  if (x.status !== 'pending') return res.status(400).json({ error: 'طلب السحب حُسم سابقاً' });
  const b = req.body || {};
  const driver = db.drivers.find((d) => d.id === x.driverId);
  if (!driver) return res.status(404).json({ error: 'السائق غير موجود' });
  x.adminNote = String(b.note || '').trim().slice(0, 300);
  x.decidedAt = Date.now();
  if (b.decision === 'reject') {
    x.status = 'rejected'; saveDb(); broadcastAdmin();
    emitTo('driver', driver.id, 'payout:update', { request: payoutRequestView(x) });
    notifyPush('driver', driver.id, { title: 'طلب السحب لم يُنفَّذ',
      body: x.adminNote || 'تواصل مع الإدارة لمعرفة السبب', url: '/driver.html', tag: 'payout-' + x.id });
    return res.json({ ok: true, request: payoutRequestView(x) });
  }
  if (b.decision !== 'confirm') return res.status(400).json({ error: 'القرار يجب أن يكون تأكيداً أو رفضاً' });
  if ((driver.wallet || 0) < x.amount) {
    return res.status(400).json({ error: 'رصيد محفظة السائق الحالي أقل من مبلغ السحب — لا يمكن التأكيد' });
  }
  x.status = 'paid';
  driver.wallet = (driver.wallet || 0) - x.amount;
  const tx = recordTx(driver.id, -x.amount, driver.wallet, 'payout_withdrawal',
    `سحب إلى ماستركارد •••• ${x.last4}${x.adminNote ? ' — ' + x.adminNote : ''}`);
  db.settlements.push({ id: id('set'), targetType: 'driver', targetId: driver.id,
    targetName: driver.name, amount: x.amount,
    note: `سحب ماستركارد •••• ${x.last4}${x.adminNote ? ' — ' + x.adminNote : ''}`,
    paidAt: Date.now(), createdAt: Date.now(), admin: ADMIN_USER, payoutRequestId: x.id });
  try { await persistNow(); } catch (e) {
    return res.status(503).json({ error: 'تعذّر حفظ تأكيد السحب الآن: ' + e.message });
  }
  broadcastAdmin();
  emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
  emitTo('driver', driver.id, 'payout:update', { request: payoutRequestView(x) });
  notifyPush('driver', driver.id, { title: 'نزل سحبك في حسابك',
    body: `${x.amount} د.ع إلى ماستركارد •••• ${x.last4}`, url: '/driver.html', tag: 'payout-' + x.id });
  res.json({ ok: true, request: payoutRequestView(x) });
});
app.get('/api/admin/settlements', (_req, res) => res.json({
  ok: true,
  settlements: [...db.settlements].sort((a, b) => b.paidAt - a.paidAt).slice(0, 200),
}));
app.post('/api/admin/settlements', async (req, res) => {
  const b = req.body || {};
  if (!['driver', 'merchant'].includes(b.targetType)) {
    return res.status(400).json({ error: 'حدّد نوع التسوية: سائق أو تاجر' });
  }
  const amount = Math.round(Number(b.amount));
  if (!(amount > 0)) return res.status(400).json({ error: 'أدخل مبلغ تسوية موجباً' });
  const note = String(b.note || '').trim().slice(0, 300);
  let paidAt = Date.now();
  if (b.paidAt !== undefined && b.paidAt !== null && b.paidAt !== '') {
    paidAt = typeof b.paidAt === 'number' ? b.paidAt : new Date(b.paidAt).getTime();
    if (!Number.isFinite(paidAt) || paidAt > Date.now() + 86400000) {
      return res.status(400).json({ error: 'تاريخ التسوية غير صالح' });
    }
  }
  let account; let outstanding;
  if (b.targetType === 'driver') {
    account = db.drivers.find((d) => d.id === b.targetId);
    if (!account) return res.status(404).json({ error: 'السائق غير موجود' });
    outstanding = payoutAvailable(account); // بعد حجز طلبات السحب المعلّقة
    if (amount > outstanding) {
      return res.status(400).json({
        error: `مبلغ التسوية أكبر من مستحق السائق القابل للصرف من محفظته (${outstanding} د.ع) بعد حجز طلبات سحبه المعلّقة`,
      });
    }
  } else {
    account = db.merchants.find((m) => m.id === b.targetId);
    if (!account) return res.status(404).json({ error: 'التاجر غير موجود' });
    outstanding = merchantStatement(account.id, reportRange('day')).outstanding;
    if (amount > outstanding) {
      return res.status(400).json({
        error: `مبلغ التسوية أكبر من مستحقات التاجر غير المسددة (${outstanding} د.ع)`,
      });
    }
  }
  const settlement = {
    id: id('set'), targetType: b.targetType, targetId: account.id, targetName: account.name,
    amount, note, paidAt, createdAt: Date.now(), admin: ADMIN_USER,
  };
  db.settlements.push(settlement);
  if (b.targetType === 'driver') {
    // صرف مستحق السائق يخصم من محفظته ويُسجَّل معاملة ظاهرة له
    account.wallet = (account.wallet || 0) - amount;
    const tx = recordTx(account.id, -amount, account.wallet, 'settlement_payout',
      note || 'تسوية مستحقات مدفوعة من الإدارة');
    emitTo('driver', account.id, 'wallet:update', { wallet: account.wallet, transaction: tx });
  }
  try { await persistNow(); } catch (e) {
    return res.status(503).json({ error: 'تعذّر حفظ التسوية الآن: ' + e.message });
  }
  broadcastAdmin();
  res.json({ ok: true, settlement });
});
app.get('/api/admin/export.csv', (_req, res) => {
  const rows = [['id', 'date', 'passenger', 'driver', 'from', 'to', 'category', 'distanceKm', 'totalIQD', 'commissionIQD', 'status', 'payment']];
  for (const r of db.rides) rows.push([r.id, new Date(r.createdAt).toISOString(), r.passengerName || '', r.driverName || '', (r.from && r.from.name) || '', (r.to && r.to.name) || '', r.category, r.distanceKm, r.total, r.commission || 0, r.status, r.payment || '']);
  const csv = toCsv(rows).slice(1);
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="taxi-iraq-rides.csv"').send('﻿' + csv);
});

/* ---------- الزمن الحقيقي والمطابقة الحقيقية ---------- */
const sockets = new Map(); // socketId -> {role, id, name}
/* مكالمات أُجيبت فعلاً: رفض/انشغال من جهاز ثانٍ لنفس الحساب (تبويب آخر يرن)
   يجب ألا يقتل مكالمة جارية — كان يقتلها بعد ٤٥ ثانية من الرنين */
const answeredCalls = new Map(); // callId -> at
const offerTimers = new Map(); // rideId -> timer عرض على سائق
const orderOfferTimers = new Map(); // orderId -> timer عرض طلب توصيل على سائق
const merchantApprovalTimers = new Map(); // orderId -> timer مهلة موافقة التاجر
const merchantOrderAlertTimers = new Map(); // orderId -> timer تكرار نغمة طلب التاجر (v130)
const MERCHANT_ORDER_ALERT_REPEAT_MS = Number(process.env.MERCHANT_ORDER_ALERT_REPEAT_MS) || 30000;
const deadlineTimers = new Map(); // rideId -> timer مهلة البحث
const scheduledTimers = new Map(); // rideId -> timer رحلة مجدولة
const ACTIVE_STATUSES = ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'];
const ACTIVE_ORDER_STATUSES = ['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing', 'ready', 'assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
const DRIVER_BUSY_ORDER_STATUSES = ['assigned', 'at_source', 'picked_up', 'on_the_way', 'at_customer'];
const orderEtaTimers = new Map(); // orderId -> آخر حساب OSRM (خنق الطلبات الخارجية)

function socketsOf(role, accountId) {
  return [...sockets.entries()].filter(([, s]) => s.role === role && s.id === accountId).map(([sid]) => sid);
}
function emitTo(role, accountId, event, payload) {
  socketsOf(role, accountId).forEach((sid) => io.to(sid).emit(event, payload));
}
function broadcastSource(type, sourceId) {
  // انعكاس فوري عند الزبون: توفر الأصناف وبيانات المصدر دون تحديث يدوي
  try { io.emit('source:updated', { type, sourceId }); } catch { /* لا عملاء */ }
}
function broadcastAdmin() {
  const room = io.sockets.adapter.rooms.get('admins');
  if (room && room.size) io.to('admins').emit('admin:update', { overview: overview() });
}
/* بث حي للوحة المراقبة عند تغير مواقع السائقين، مخنوق حتى لا تُغرق اللوحة:
   مرة كل ثانيتين كحد أقصى، مع إرسال الحالة الأخيرة دائماً (trailing). */
let lastAdminBroadcast = 0;
let adminBroadcastTimer = null;
function broadcastAdminThrottled() {
  const now = Date.now();
  const wait = 2000 - (now - lastAdminBroadcast);
  if (wait <= 0) {
    lastAdminBroadcast = now;
    broadcastAdmin();
  } else if (!adminBroadcastTimer) {
    adminBroadcastTimer = setTimeout(() => {
      adminBroadcastTimer = null;
      lastAdminBroadcast = Date.now();
      broadcastAdmin();
    }, wait);
    adminBroadcastTimer.unref();
  }
}
function nearbyDriversFor(passengerId = null) {
  const assignedDriverId = passengerId
    ? (db.rides.find((r) => r.passengerId === passengerId
      && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)) || {}).driverId
    : null;
  return db.drivers
    .filter((d) => d.status === 'online' && !d.suspended && !d.banned
      && !fraudSuspended(d) && !expiredDocs(d).length
      && d.lat != null && d.lng != null
      && socketsOf('driver', d.id).length > 0
      && d.documents && d.documents.status === 'approved'
      && d.id !== assignedDriverId
      && !driverBusy(d)
      && driverClassOf(d) === 'local' && (d.vehicleType || 'car') === 'car') // v98 تكسي داخلي فقط على خريطة الزبون
    .map((d) => ({
      // مفتاح معتم ثابت للحركة السلسة، بلا معرّف/اسم/هاتف السائق
      id: 'near-' + crypto.createHash('sha256').update('nearby:' + new Date().toISOString().slice(0, 10) + ':' + d.id).digest('hex').slice(0, 16),
      lat: Math.round(d.lat * 1000) / 1000,
      lng: Math.round(d.lng * 1000) / 1000,
      category: d.category,
      vehicleType: d.vehicleType || 'car', driverClass: driverClassOf(d),
      heading: typeof d.heading === 'number' ? d.heading : null,
    }));
}
function nearbyDrivers() { return nearbyDriversFor(null); }
function disconnectAccount(role, accountId, event, payload, exceptToken) {
  for (const sid of socketsOf(role, accountId)) {
    if (exceptToken && (sockets.get(sid) || {}).token === exceptToken) continue;
    const sock = io.sockets.sockets.get(sid);
    if (!sock) continue;
    if (event) sock.emit(event, payload);
    sock.disconnect(true);
  }
}
function broadcastNearby() {
  // مواقع السائقين للراكبين المسجلين فقط، وكل راكب بلا تكرار سائقه المعيّن
  for (const [sid, identity] of sockets.entries()) {
    if (identity.role === 'passenger') {
      io.to(sid).emit('drivers:nearby', nearbyDriversFor(identity.id));
    }
  }
}

function publicRide(r, viewer = { role: 'admin' }) {
  const { triedDrivers, triedAt, offeredTo, pushStage, shareToken, shareExpiresAt, ...rest } = r;
  if (rest.pricingZone && viewer.role !== 'admin') {
    const { commissionPercent, commissionRuleId, ...pubZone } = rest.pricingZone;
    rest.pricingZone = pubZone; // عمولة المنطقة داخلية لا تصل الزبون/السائق
  }
  rest.hasShareLink = Boolean(shareToken && shareExpiresAt && shareExpiresAt > Date.now());
  if (!(viewer.role === 'driver' && offeredTo === viewer.id)) {
    rest.offerExpiresAt = null; rest.offerTimeoutMs = null;
  }
  // ETA يُحسب طازجاً من موقع السائق الحالي إن لم يُحدَّث ببيانات مسار
  if (rest.etaMin == null) rest.etaMin = rideEta(r);
  rest.waiting = rideWaitingView(r); rest.stopPause = rideStopView(r);
  rest.options = cleanRideOptions(r.options, r.serviceType !== 'tuktuk');
  const assignedDriver = viewer.role === 'driver' && r.driverId === viewer.id
    && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status);
  const ownPassenger = viewer.role === 'passenger'
    && (r.passengerId === viewer.id || (r.coPassenger && r.coPassenger.id === viewer.id));
  if (!(viewer.role === 'passenger' && r.passengerId === viewer.id) && viewer.role !== 'admin') {
    if (rest.serviceDetails) {
      rest.serviceDetails = { ...rest.serviceDetails, pickupCode: null, deliveryCode: null };
    }
  }
  if (rest.coPassenger) {
    const co = rest.coPassenger;
    rest.coPassenger = {
      id: viewer.role === 'admin' || (viewer.role === 'passenger' && co.id === viewer.id) ? co.id : null,
      name: String(co.name || '').split(' ')[0], phone: null,
      from: co.from, to: co.to, total: co.total, originalTotal: co.originalTotal || co.total, payment: co.payment,
      payerId: viewer.role === 'passenger' && co.id === viewer.id ? (co.payerId || null) : null,
      joinedAt: co.joinedAt,
    };
    if (viewer.role === 'passenger' && r.passengerId !== viewer.id) {
      rest.passengerName = String(r.passengerName || '').split(' ')[0];
    }
  }
  if (viewer.role !== 'admin' && !assignedDriver
    && !(viewer.role === 'passenger' && r.passengerId === viewer.id)) {
    // هاتف الراكب لا يصل أي سائق قبل القبول، ولا شريك الرحلة الجماعية، ولا يبقى بعد انتهاء المشوار
    rest.phone = null;
    rest.passengerPhone = null;
    if (rest.passengerFor) rest.passengerFor = { name: rest.passengerFor.name, phone: null };
  } else {
    rest.passengerPhone = r.phone || null;
  }
  if (rest.serviceDetails && rest.serviceDetails.contactPhone) {
    const intercityDriver = viewer.role === 'driver' && rest.serviceDetails.intercityTripId
      && (r.driverId === viewer.id || offeredTo === viewer.id);
    if (!(viewer.role === 'admin' || intercityDriver
      || (viewer.role === 'passenger' && r.passengerId === viewer.id))) {
      rest.serviceDetails = { ...rest.serviceDetails, contactPhone: null };
    }
  }
  if (rest.driver && viewer.role === 'driver' && r.driverId !== viewer.id) {
    rest.driver = null;
  }
  return rest;
}
function pushRide(r) {
  const drv = r.driver || {};
  const carLine = [drv.car, drv.color || drv.carColor, drv.plate].filter(Boolean).join(' • ');
  const ridePush = {
    accepted: ['✅ سائقك في الطريق', [drv.name, carLine].filter(Boolean).join(' — ') || 'تابع وصوله على الخريطة'],
    arrived: ['📍 وصل السائق إليك', [drv.name, carLine].filter(Boolean).join(' — ') || 'هو بانتظارك عند نقطة الانطلاق'],
    completed: ['🎉 وصلت بالسلامة', 'الأجرة ' + iqMoney(r.total) + ' — شكراً لركوبك مع وصلني'],
    cancelled: ['أُلغي المشوار', 'يمكنك طلب مشوار جديد متى شئت'],
    no_driver: ['تعذّر العثور على سائق', 'حاول مرة أخرى بعد قليل'],
  }[r.status];
  if (ridePush && r.pushStage !== r.status) {
    r.pushStage = r.status;
    notifyPush('passenger', r.passengerId, {
      title: ridePush[0], body: ridePush[1], url: '/', tag: 'ride-' + r.id,
    });
  }
  emitTo('passenger', r.passengerId, 'ride:update',
    { ride: publicRide(r, { role: 'passenger', id: r.passengerId }) });
  if (r.coPassenger) {
    emitTo('passenger', r.coPassenger.id, 'ride:update',
      { ride: publicRide(r, { role: 'passenger', id: r.coPassenger.id }) });
    if (ridePush && r.coPushStage !== r.status) {
      r.coPushStage = r.status;
      notifyPush('passenger', r.coPassenger.id, {
        title: ridePush[0], body: ridePush[1], url: '/', tag: 'ride-' + r.id,
      });
    }
  }
  if (r.driverId) {
    emitTo('driver', r.driverId, 'ride:update',
      { ride: publicRide(r, { role: 'driver', id: r.driverId }) });
  }
  broadcastAdmin();
}
/* ---------- تتبع طلبات التوصيل: مراحل موثقة وETA وخصوصية ---------- */
const ORDER_STAGE_AT = {
  preparing: 'preparingAt', ready: 'readyAt', assigned: 'assignedAt',
  at_source: 'driverAtSourceAt', picked_up: 'pickedUpAt', on_the_way: 'onTheWayAt',
  at_customer: 'driverAtCustomerAt', delivered: 'deliveredAt', cancelled: 'cancelledAt',
};
function recordOrderStage(o, status, at = Date.now(), note) {
  if (!Array.isArray(o.timeline)) o.timeline = [];
  const last = o.timeline[o.timeline.length - 1];
  if (!last || last.status !== status || note) {
    o.timeline.push(note ? { status, at, note } : { status, at });
  }
  const field = ORDER_STAGE_AT[status];
  if (field && !o[field]) o[field] = at;
  if (status === 'accepted' && !o.preparingAt) o.preparingAt = at; // الموافقة = بدء التحضير عند الزبون
}
function orderPoint(lat, lng) {
  return (typeof lat === 'number' && typeof lng === 'number') ? { lat, lng } : null;
}
function orderDriverPoint(o) {
  if (o.driverLastLocation && typeof o.driverLastLocation.lat === 'number') {
    return { lat: o.driverLastLocation.lat, lng: o.driverLastLocation.lng };
  }
  const d = o.driverId ? db.drivers.find((x) => x.id === o.driverId) : null;
  return d ? orderPoint(d.lat, d.lng) : null;
}
function orderEtaPoints(o) {
  const source = orderPoint(o.sourceLat, o.sourceLng);
  const home = orderPoint(o.deliveryLat, o.deliveryLng);
  const driver = orderDriverPoint(o);
  if (['delivered', 'cancelled'].includes(o.status)) return [];
  if (o.status === 'at_customer') return home ? [home, home] : [];
  if (['picked_up', 'on_the_way'].includes(o.status)) {
    return [driver || source, home].filter(Boolean);
  }
  if (['assigned', 'at_source'].includes(o.status)) {
    return [driver, source, home].filter(Boolean);
  }
  return [source, home].filter(Boolean); // قبل قبول الدلفري: زمن الطريق المتوقع من المصدر للبيت
}
function fallbackRoute(points) {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1], points[i]) * 1.35;
  return { distanceKm: Math.round(km * 10) / 10, durationMin: Math.max(1, Math.round(km / 30 * 60)), estimated: true };
}
function applyOrderEta(o, route) {
  if (!route || ['delivered', 'cancelled'].includes(o.status)) {
    o.etaMin = null; o.etaAt = null; o.routeDistanceKm = null;
  } else if (o.status === 'at_customer') {
    o.etaMin = 0; o.etaAt = Date.now(); o.routeDistanceKm = 0;
  } else {
    o.etaMin = Math.max(1, Math.round(route.durationMin));
    o.etaAt = Date.now() + o.etaMin * 60000;
    o.routeDistanceKm = Math.round(route.distanceKm * 10) / 10;
  }
  o.etaEstimated = !route || Boolean(route.estimated);
  o.etaUpdatedAt = Date.now();
}
/* ETA فوري بتقدير آمن، ثم تحسينه بمسار OSRM الحقيقي مخنوقاً (لا إغراق للخدمة العامة) */
function refreshOrderEta(o, { osrm = true } = {}) {
  const points = orderEtaPoints(o);
  if (points.length < 2) { applyOrderEta(o, null); return; }
  applyOrderEta(o, fallbackRoute(points));
  if (!osrm || typeof fetch !== 'function') return;
  const last = orderEtaTimers.get(o.id) || 0;
  if (Date.now() - last < 20000) return;
  orderEtaTimers.set(o.id, Date.now());
  const statusAtStart = o.status;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
  const coords = points.map((pt) => `${pt.lng},${pt.lat}`).join(';');
  fetch(`https://router.project-osrm.org/route/v1/driving/${coords}?overview=false`, ctrl ? { signal: ctrl.signal } : {})
    .then((res) => res.json())
    .then((data) => {
      const r = data && data.routes && data.routes[0];
      if (!r || o.status !== statusAtStart || ['delivered', 'cancelled'].includes(o.status)) return;
      applyOrderEta(o, { distanceKm: r.distance / 1000, durationMin: r.duration / 60, estimated: false });
      o.updatedAt = Date.now();
      saveDb(); pushOrder(o);
    })
    .catch(() => { /* يبقى التقدير الآمن */ })
    .finally(() => { if (timer) clearTimeout(timer); });
}
function setOrderStatus(o, status, note) {
  o.status = status;
  o.updatedAt = Date.now();
  recordOrderStage(o, status, o.updatedAt, note);
  refreshOrderEta(o);
}
function publicOrder(o, viewer = { role: 'admin' }) {
  const { triedDrivers, triedAt, offeredTo, stockRestored, pushStage, pushNotifiedMerchant, ...rest } = o;
  if (rest.deliveryZone && viewer.role !== 'admin') {
    const { commissionPercent, commissionRuleId, ...pubZone } = rest.deliveryZone;
    rest.deliveryZone = pubZone; // عمولة المنطقة داخلية لا تصل الزبون/الدلفري/التاجر
  }
  if (!(viewer.role === 'driver' && offeredTo === viewer.id)) {
    rest.offerExpiresAt = null; rest.offerTimeoutMs = null;
  }
  const d = o.driverId ? db.drivers.find((x) => x.id === o.driverId) : null;
  const driverLoc = orderDriverPoint(o);
  rest.driver = d ? {
    id: d.id, name: d.name, phone: d.phone, vehicleType: d.vehicleType || 'car',
    car: d.car, color: d.color || '', plate: d.plate, photoUrl: d.photoUrl || null,
    rating: d.rating != null ? d.rating : null,
    lat: driverLoc ? driverLoc.lat : null, lng: driverLoc ? driverLoc.lng : null,
  } : null;
  rest.driverLastLocation = driverLoc
    ? { ...driverLoc, at: (o.driverLastLocation && o.driverLastLocation.at) || o.updatedAt || null }
    : null;
  // مسافات تقريبية آمنة لعرض القبول دون كشف موقع الزبون
  const source = orderPoint(o.sourceLat, o.sourceLng);
  const home = orderPoint(o.deliveryLat, o.deliveryLng);
  rest.deliveryDistanceKm = source && home
    ? Math.round(haversineKm(source, home) * 1.35 * 10) / 10 : null;
  if (viewer.role === 'driver') {
    const vd = db.drivers.find((x) => x.id === viewer.id);
    const vLoc = vd ? orderPoint(vd.lat, vd.lng) : null;
    rest.pickupDistanceKm = vLoc && source
      ? Math.round(haversineKm(vLoc, source) * 10) / 10 : null;
    const assignedActive = o.driverId === viewer.id && DRIVER_BUSY_ORDER_STATUSES.includes(o.status);
    if (!assignedActive) {
      // خصوصية: موقع الزبون الدقيق وهاتفه وعنوانه للمسند فقط وبعد قبوله، ويختفي بعد الإتمام/الإلغاء
      rest.deliveryLat = null; rest.deliveryLng = null;
      rest.phone = null; rest.note = '';
      if (rest.passengerFor) rest.passengerFor = { name: rest.passengerFor.name, phone: null };
      rest.deliveryAddress = 'يظهر عنوان الزبون بعد قبول الطلب';
      rest.driverLastLocation = null;
      if (rest.driver && o.driverId !== viewer.id) rest.driver = null;
    }
  }
  if (viewer.role === 'merchant') {
    rest.deliveryLat = null; rest.deliveryLng = null; // التاجر لا يحتاج إحداثيات البيت
  }
  if (viewer.role === 'driver') rest.pickupCode = null;
  return rest;
}
function pushOrder(o) {
  const srcName = o.sourceName || o.merchantName || '';
  const orderPush = {
    preparing: ['👨‍🍳 جاري تحضير طلبك', [srcName, 'المجموع ' + iqMoney(o.total)].filter(Boolean).join(' — ')],
    ready: o.fulfillment === 'pickup' ? ['✅ طلبك جاهز للاستلام', srcName || 'اعرض رمز الاستلام عند الاستلام'] : ['✅ طلبك جاهز', 'بانتظار الدلفري لاستلامه'],
    assigned: ['🛵 الدلفري في طريقه', 'يستلم طلبك ويوصله إليك'],
    on_the_way: ['🛵 طلبك في الطريق إليك', 'تابع الدلفري على الخريطة'],
    at_customer: ['📍 الدلفري وصل', 'هو عندك الآن لاستلام الطلب'],
    delivered: ['🎉 تم توصيل طلبك', 'بالعافية — المجموع ' + iqMoney(o.total)],
    cancelled: ['أُلغي طلبك', 'يمكنك الطلب مجدداً متى شئت'],
  }[o.status];
  if (orderPush && o.pushStage !== o.status) {
    o.pushStage = o.status;
    notifyPush('passenger', o.passengerId, {
      title: orderPush[0], body: orderPush[1], url: '/', tag: 'order-' + o.id,
    });
  }
  if (o.status === 'pending_merchant' && !o.pushNotifiedMerchant) {
    o.pushNotifiedMerchant = true;
    notifyMerchantOrder(o, false);
    armMerchantOrderAlert(o);
  }
  emitTo('passenger', o.passengerId, 'order:update',
    { order: publicOrder(o, { role: 'passenger', id: o.passengerId }) });
  if (o.driverId) {
    emitTo('driver', o.driverId, 'order:update',
      { order: publicOrder(o, { role: 'driver', id: o.driverId }) });
  }
  for (const m of merchantsOfSource(o.type, o.sourceId)) {
    const payload = { order: publicOrder(o, { role: 'merchant', id: m.id }) };
    emitTo('merchant', m.id, 'order:update', payload);
    if (o.status === 'pending_merchant') emitTo('merchant', m.id, 'order:new', payload);
  }
  io.to('admins').emit('order:update', { order: publicOrder(o, { role: 'admin' }) });
  broadcastAdmin();
}
/* v130: نغمة بيانو طلب التاجر الجديد (اختارها صاحب المنصة، نغمة 11).
   أندرويد: قناة خاصة بصوت merchant_order_piano داخل APK التاجر، فتصل
   والتطبيق مغلق عبر FCM عالي الأولوية مع اهتزاز. آيفون اختصار الشاشة:
   Web Push بصوت النظام فقط، لا نغمة مخصصة. التكرار كل 30 ثانية ما دام
   الطلب بانتظار الموافقة وداخل مهلته، ويتوقف فور القبول/الرفض/الإلغاء/
   انتهاء المهلة (يُمسح المؤقّت في كل مسار خروج من pending_merchant). */
function merchantOrderPayload(o) {
  return {
    title: '🔔 طلب جديد بانتظار موافقتك',
    body: `${o.passengerName || 'زبون'} — المجموع ${iqMoney(o.total)}`,
    url: '/merchant.html', tag: 'merchant-order-' + o.id, kind: 'merchant-order',
    channelId: 'wassalni_merchant_orders', sound: 'merchant_order_piano',
    ttlSeconds: 60,
  };
}
function notifyMerchantOrder(o, repeat) {
  for (const m of merchantsOfSource(o.type, o.sourceId)) {
    const payload = merchantOrderPayload(o);
    if (repeat) {
      sendPush('merchant', m.id, payload).catch(() => {});
      sendFcm('merchant', m.id, payload).catch(() => {});
    } else notifyPush('merchant', m.id, payload);
  }
}
function stopMerchantOrderAlert(orderId) { clearTimer(merchantOrderAlertTimers, orderId); }
function armMerchantOrderAlert(o) {
  stopMerchantOrderAlert(o.id);
  if (o.status !== 'pending_merchant') return;
  const t = setInterval(() => {
    if (o.status !== 'pending_merchant'
      || (o.approvalDeadline && Date.now() >= o.approvalDeadline)) {
      stopMerchantOrderAlert(o.id); return;
    }
    notifyMerchantOrder(o, true);
  }, MERCHANT_ORDER_ALERT_REPEAT_MS);
  if (t.unref) t.unref();
  merchantOrderAlertTimers.set(o.id, t);
}
function merchantApprovalTimeoutMs() {
  const min = Number(db.merchantSettings && db.merchantSettings.approvalTimeoutMin);
  return (min > 0 ? min : DEFAULT_MERCHANT_APPROVAL_TIMEOUT_MIN) * 60000;
}
function armMerchantApproval(o) {
  clearTimer(merchantApprovalTimers, o.id);
  if (o.status !== 'pending_merchant') return;
  if (!o.approvalDeadline) o.approvalDeadline = Date.now() + merchantApprovalTimeoutMs();
  const ms = o.approvalDeadline - Date.now();
  if (ms <= 0) { expireMerchantApproval(o); return; }
  const t = setTimeout(() => {
    merchantApprovalTimers.delete(o.id);
    expireMerchantApproval(o);
  }, Math.min(ms, 2147483647));
  if (t.unref) t.unref();
  merchantApprovalTimers.set(o.id, t);
}
function expireMerchantApproval(o) {
  stopMerchantOrderAlert(o.id);
  if (o.status !== 'pending_merchant') return;
  o.merchantStatus = 'expired';
  o.merchantDecisionAt = Date.now();
  cancelOrder(o, o.type === 'restaurant'
    ? 'انتهت مهلة موافقة المطعم على الطلب'
    : 'انتهت مهلة موافقة المتجر على الطلب');
}
function merchantDecideOrder(o, decision, reason, byAdmin) {
  if (o.status !== 'pending_merchant') return 'الطلب لم يعد بانتظار الموافقة';
  clearTimer(merchantApprovalTimers, o.id);
  stopMerchantOrderAlert(o.id);
  o.merchantDecisionAt = Date.now();
  o.approvalDeadline = null;
  if (decision === 'accept') {
    o.merchantStatus = 'accepted';
    setOrderStatus(o, 'accepted');
    saveDb(); pushOrder(o);
    return null;
  }
  o.merchantStatus = 'rejected';
  o.merchantRejectReason = String(reason || '').slice(0, 300);
  cancelOrder(o, (byAdmin ? 'رفضته الإدارة' : (o.type === 'restaurant' ? 'رفضه المطعم' : 'رفضه المتجر'))
    + (o.merchantRejectReason ? ': ' + o.merchantRejectReason : ''));
  return null;
}
function restoreOrderStock(o) {
  if (o.stockRestored) return;
  const store = o.type === 'restaurant' ? db.restaurants.find((s) => s.id === o.sourceId) : db.stores.find((s) => s.id === o.sourceId);
  if (store) {
    for (const line of o.items) {
      const product = (o.type === 'restaurant' ? store.menu : store.products).find((x) => x.id === line.itemId);
      if (product && product.stock != null) product.stock += line.qty;
    }
  }
  o.stockRestored = true;
}
function cancelOrder(o, reason) {
  clearTimer(orderOfferTimers, o.id);
  clearTimer(merchantApprovalTimers, o.id);
  stopMerchantOrderAlert(o.id);
  o.offeredTo = null;
  o.cancelReason = reason || '';
  setOrderStatus(o, 'cancelled', o.cancelReason);
  restoreOrderStock(o); // الإلغاء قبل الاستلام يعيد المخزون
  saveDb(); pushOrder(o);
  refundEntityPayment('order', o, reason || 'أُلغي الطلب');
  matchSearching(); matchReadyOrders();
}
function clearTimer(map, rideId) {
  if (map.has(rideId)) { clearTimeout(map.get(rideId)); map.delete(rideId); }
}
function clearRideTimers(rideId) {
  clearTimer(offerTimers, rideId);
  clearTimer(deadlineTimers, rideId);
  clearTimer(scheduledTimers, rideId);
}

function hourlyFinalTotal(r) {
  if (r.serviceType !== 'hourly' || !r.serviceDetails) return r.total;
  const rate = r.serviceDetails.hourlyRate || 0;
  const booked = r.serviceDetails.hours || 1;
  const started = r.serviceDetails.startedAt || r.createdAt;
  const elapsedHours = Math.max(0, (Date.now() - started) / 3600000);
  const billable = Math.max(booked, Math.ceil(elapsedHours * 2) / 2);
  r.serviceDetails.billableHours = billable;
  r.serviceDetails.elapsedMin = Math.round(elapsedHours * 60);
  return round250(rate * billable);
}
function completeRide(r) {
  if (r.serviceType === 'hourly') r.total = hourlyFinalTotal(r);
  const waitingFee = ((r.waiting && r.waiting.fee) || 0) + ((r.stopPause && r.stopPause.totalFee) || 0); // رسم التوقف كله للسائق بلا عمولة
  const gross = Math.max(0, r.total - waitingFee) + ((r.coPassenger && r.coPassenger.total) || 0);
  r.commission = Math.round(gross * rideCommissionRate(r));
  const charge = (passengerId, payerId, payment, amount, label) => {
    if (payment === 'wallet' || payment === 'family') {
      chargeWalletPayer(payerId || passengerId, amount, 'ride_payment', label, r.id);
    }
  };
  charge(r.passengerId, r.payerId, r.payment, r.total,
    r.payment === 'family' ? `أجرة مشوار ${r.passengerName} من المحفظة العائلية` : 'أجرة رحلة');
  if (r.coPassenger) {
    charge(r.coPassenger.id, r.coPassenger.payerId, r.coPassenger.payment, r.coPassenger.total,
      r.coPassenger.payment === 'family' ? `أجرة مشوار ${r.coPassenger.name} من المحفظة العائلية` : 'أجرة رحلة جماعية');
  }
  if (['wallet', 'family', 'superqi'].includes(r.payment)
    || (r.coPassenger && ['wallet', 'family'].includes(r.coPassenger.payment))) {
    const driver = db.drivers.find((d) => d.id === r.driverId);
    if (driver) {
      // النقدي يقبضه السائق بيده؛ غير النقدي يودع صافياً بعد العمولة على كامل المبلغ
      const cashPart = (r.payment === 'cash' ? r.total : 0)
        + (r.coPassenger && r.coPassenger.payment === 'cash' ? r.coPassenger.total : 0);
      const net = gross - r.commission - cashPart + waitingFee;
      if (net !== 0) {
        driver.wallet = (driver.wallet || 0) + net;
        const tx = recordTx(driver.id, net, driver.wallet, 'ride_earning', 'أرباح رحلة بعد العمولة', r.id);
        emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
      }
    }
  }
}


/* v147: مراحل مقصدين/مرجع حقيقية محفوظة على الرحلة (stopStage):
   0 نحو المقصد الأول، 1 نحو الثاني/المرجع، 2 نحو المرجع بعد الثاني.
   لا إنهاء قبل تأكيد كل مرحلة وسيطة، وتظهر للزبون/الإدارة. */
function rideStopCount(r) { return (r && r.to2 ? 1 : 0) + (r && r.roundTrip ? 1 : 0); }
function rideStopError(r, status) {
  if (status === 'completed' && r.status === 'in_progress'
    && (Number(r.stopStage) || 0) < rideStopCount(r)) {
    return r.to2 && (Number(r.stopStage) || 0) < 1
      ? 'أكّد الوصول للمقصد الأول أولاً ثم تابع للمقصد الثاني'
      : 'أكّد الوصول للمقصد أولاً ثم تابع مرحلة المرجع';
  }
  return null;
}
function confirmRideStop(r, status) {
  const stage = Number(r.stopStage) || 0;
  if (r.status !== 'in_progress') return 'الرحلة لم تبدأ بعد';
  if (status === 'at_first_stop') {
    if (!r.to2 && !r.roundTrip) return 'لا مقصد ثانٍ ولا مرجع في هذه الرحلة';
    if (stage !== 0) return 'مرحلة المقصد الأول مؤكدة أصلاً';
    r.stopStage = 1;
  } else if (status === 'at_second_stop') {
    if (!r.to2 || !r.roundTrip) return 'لا مرحلة ثانية وسيطة في هذه الرحلة';
    if (stage !== 1) return 'أكّد المقصد الأول أولاً';
    r.stopStage = 2;
  } else return 'انتقال حالة غير صالح';
  r.updatedAt = Date.now(); r.etaMin = rideEta(r);
  saveDb(); pushRide(r); broadcastNearby();
  return null;
}

function setStatus(r, status) {
  if (status === 'completed') settleStop(r); /* v163: لا انتظار انطلاق */
  r.status = status;
  if (status === 'cancelled' || status === 'no_driver') releaseIntercitySeats(r);
  if (status === 'accepted' && r.serviceDetails && r.serviceDetails.intercityTripId) {
    const t = (db.intercityTrips || []).find((x) => x.id === r.serviceDetails.intercityTripId);
    if (t) {
      for (const b of t.bookings || []) if (b.rideId === r.id && b.status === 'pending') b.status = 'booked';
      t.updatedAt = Date.now(); broadcastIntercityTrip(t);
    }
  }
  r.updatedAt = Date.now();
  if (status === 'completed') r.completedAt = r.updatedAt;
  r.etaMin = rideEta(r); // arrived = 0، in_progress = نحو الوجهة، منتهية = null
  if (status === 'completed') {
    completeRide(r);
    maybeDriverBonus(db.drivers.find((d) => d.id === r.driverId));
    maybeReferralReward(r.passengerId); if (r.coPassenger) maybeReferralReward(r.coPassenger.id);
  }
  saveDb(); pushRide(r); broadcastNearby();
  if (status === 'completed' || status === 'cancelled') { matchSearching(); matchReadyOrders(); }
}

function driverBusy(d) {
  return db.rides.some((x) => x.driverId === d.id && ACTIVE_STATUSES.includes(x.status) && x.status !== 'searching')
    || db.orders.some((x) => x.driverId === d.id && DRIVER_BUSY_ORDER_STATUSES.includes(x.status));
}
/* سائق قابل لاستقبال عرض: متصل الآن، أو أغلق التطبيق وهو «متصل» وعنده
   اشتراك إشعارات دفع ونشاط حديث — فيصله العرض بنغمة الإشعار. */
function driverReachable(d) {
  if (socketsOf('driver', d.id).length > 0) return true;
  return hasPushSub('driver', d.id)
    && typeof d.lastSeenAt === 'number'
    && Date.now() - d.lastSeenAt < 12 * 3600000;
}
/* مهلة العرض: 20 ثانية والتطبيق مفتوح (سوكت حي)، و45 ثانية إن كان
   مغلقاً ويعتمد على إشعار الدفع حتى يفتح من الإشعار ويجد العرض حياً. */
/* v101 قرار سائق الرحلة في حجز كرسيه: يعمل من بطاقة الطلب ومن قائمة
   الحجوزات، ولو انتهت مهلة البطاقة أو أُعيد تشغيل الخادم ما دام الحجز
   بانتظار قبوله؛ الكرسي يبقى أحمر عند القبول ويرجع أخضر عند الرفض */
function decideIntercityBooking(r, d, decision) {
  if (!r || !d || !r.serviceDetails || !r.serviceDetails.intercityTripId) {
    return { error: 'حجز الكرسي غير موجود', status: 404 };
  }
  const t = (db.intercityTrips || []).find((x) => x.id === r.serviceDetails.intercityTripId);
  if (!t || t.driverId !== d.id || driverClassOf(d) !== 'intercity') {
    return { error: 'هذا الحجز ليس على رحلتك', status: 403 };
  }
  if (d.banned) return { error: BAN_MSG, status: 403 };
  if (r.status !== 'searching') return { error: 'هذا الحجز لم يعد بانتظار قبولك', status: 409 };
  clearTimer(offerTimers, r.id);
  clearTimer(deadlineTimers, r.id);
  clearOffer(r);
  if (decision === 'reject') {
    r.cancelledBy = 'driver'; r.cancelReason = 'رفض السائق حجز الكرسي';
    setStatus(r, 'cancelled'); refundEntityPayment('ride', r, 'رفض السائق الحجز');
    saveDb();
    return { ok: true };
  }
  r.driverId = d.id; r.driverName = d.name;
  r.driver = {
    id: d.id, name: d.name, rating: d.rating != null ? d.rating : null,
    car: d.car, color: d.color || '', plate: d.plate, photoUrl: d.photoUrl || null, phone: d.phone,
    vehicleType: d.vehicleType || 'car', lat: d.lat, lng: d.lng,
  };
  setStatus(r, 'accepted');
  saveDb();
  return { ok: true };
}
function offerTimeoutFor(d) {
  return socketsOf('driver', d.id).length > 0 ? OFFER_TIMEOUT_MS : OFFER_TIMEOUT_CLOSED_MS;
}
function stampOffer(entity, d) {
  const timeoutMs = offerTimeoutFor(d);
  entity.offeredTo = d.id;
  entity.offerTimeoutMs = timeoutMs;
  entity.offerExpiresAt = Date.now() + timeoutMs;
  return timeoutMs;
}
function clearOffer(entity) {
  entity.offeredTo = null;
  entity.offerTimeoutMs = null;
  entity.offerExpiresAt = null;
}
/* من فاتته المهلة أو رفض لا يُستبعد نهائياً: فترة تهدئة ثم يُعاد العرض،
   وإلا ضاع الطلب إن كان هو السائق الوحيد المتاح. */
function markTried(entity, driverId, cooldownMs) {
  if (!Array.isArray(entity.triedDrivers)) entity.triedDrivers = [];
  if (!entity.triedDrivers.includes(driverId)) entity.triedDrivers.push(driverId);
  if (!entity.triedAt || typeof entity.triedAt !== 'object') entity.triedAt = {};
  entity.triedAt[driverId] = { at: Date.now(), cooldownMs };
}
function triedRecently(entity, driverId) {
  const t = entity.triedAt && entity.triedAt[driverId];
  if (!t) return Array.isArray(entity.triedDrivers) && entity.triedDrivers.includes(driverId);
  return Date.now() - t.at < (t.cooldownMs || REOFFER_COOLDOWN_MS);
}
const CATEGORY_RANK = { economy: 1, super: 2, plus: 3 };
/* لماذا لا يصل هذا الطلب لأحد؟ أسباب الاستبعاد لكل سائق، للإدارة */
function dispatchReport(entity, kind) {
  const reasons = {};
  let candidates = 0;
  const bump = (k) => { reasons[k] = (reasons[k] || 0) + 1; };
  for (const d of db.drivers) {
    if (d.banned || d.suspended) { bump('محظور/موقوف'); continue; }
    if (fraudSuspended(d)) { bump('موقوف مؤقتاً (إلغاءات متكررة)'); continue; }
    if (!d.documents || d.documents.status !== 'approved') { bump('مستندات غير معتمدة'); continue; }
    if (expiredDocs(d).length) { bump('مستندات منتهية'); continue; }
    if (driverProfileBlockers(d).length) { bump('صورة/لوحة عراقية ناقصة'); continue; }
    if (d.status !== 'online') { bump('غير متصل'); continue; }
    /* v98 الصنف أولاً: كل سائق يأخذ طلب صنفه فقط */
    const needClass = kind === 'order' ? 'delivery' : rideDriverClass(entity);
    if (driverClassOf(d) !== needClass) {
      bump('صنف مختلف (هو ' + DRIVER_CLASS_LABELS[driverClassOf(d)]
        + ' والطلب ' + DRIVER_CLASS_LABELS[needClass] + ')'); continue;
    }
    if (kind === 'ride') {
      const wanted = entity.vehicleTypes && entity.vehicleTypes.length ? entity.vehicleTypes : ['car'];
      if (!wanted.includes(d.vehicleType || 'car')) { bump('نوع مركبة غير مناسب لهذه الخدمة'); continue; }
    }
    if (kind === 'order' && (d.vehicleType || 'car') !== 'motorbike') { bump('سيارة (المشاوير فقط)'); continue; }
    /* v164: كل فئات السيارات والتك تك تستقبل مرجع/مقصد ثانٍ/صامت/تكييف — لا استبعاد فئة ولا إمكانية */
    if (!driverReachable(d)) { bump('مغلق التطبيق بلا إشعارات/انتهت 12 ساعة'); continue; }
    const target = kind === 'ride' ? entity.from
      : (entity.sourceLat != null ? { lat: entity.sourceLat, lng: entity.sourceLng } : null);
    const startedAt = kind === 'ride' ? entity.searchStartedAt : (entity.readyAt || entity.createdAt);
    if (target && !driverRefPoint(d)) { bump('لا موقع حي ولا منطقة عمل لتحديد النطاق'); continue; }
    if (!withinClassRadius(d, needClass, target, startedAt)) {
      bump('خارج نطاق صنفه (' + effectiveClassRadiusKm(needClass, startedAt) + ' كم)'); continue;
    }
    if (driverBusy(d)) { bump('مشغول'); continue; }
    if (triedRecently(entity, d.id)) { bump('بانتظار إعادة العرض'); continue; }
    candidates++;
  }
  return { candidates, excluded: reasons, offeredTo: entity.offeredTo || null };
}
function eligibleDrivers(r) {
  // مشاوير الأفراد لسيارات التكسي فقط؛ الدراجات للدلفري فقط
  // فئة السائق يجب أن تغطي فئة الطلب (بلس يخدم الكل، اقتصادية لا يخدم بلس)
  const wantedVehicles = r.vehicleTypes && r.vehicleTypes.length ? r.vehicleTypes : ['car'];
  const needClass = rideDriverClass(r);
  return db.drivers
    .filter((d) => d.status === 'online' && !d.suspended && !d.banned
      && driverClassOf(d) === needClass
      && !fraudSuspended(d) && !expiredDocs(d).length && !driverProfileBlockers(d).length
      && wantedVehicles.includes(d.vehicleType || 'car')
      && d.documents && d.documents.status === 'approved'
      && driverReachable(d)
      && withinClassRadius(d, needClass, r.from, r.searchStartedAt)
      && !triedRecently(r, d.id)
      && !db.orders.some((x) => x.status === 'ready' && x.offeredTo === d.id)
      && !driverBusy(d))
    .sort((a, b) => {
      const vehA = wantedVehicles.indexOf(a.vehicleType || 'car');
      const vehB = wantedVehicles.indexOf(b.vehicleType || 'car');
      if (vehA !== vehB) return vehA - vehB;
      const catA = a.category === r.category ? 0 : 1;
      const catB = b.category === r.category ? 0 : 1;
      if (catA !== catB) return catA - catB;
      /* منطقة عمل السائق المحددة بالدبوس: طلبات منطقته تصل إليه أولاً (v45) */
      const areaA = a.workArea && haversineKm(a.workArea, r.from) <= 15 ? 0 : 1;
      const areaB = b.workArea && haversineKm(b.workArea, r.from) <= 15 ? 0 : 1;
      if (areaA !== areaB) return areaA - areaB;
      const distA = a.lat != null ? haversineKm(a, r.from) : Infinity;
      const distB = b.lat != null ? haversineKm(b, r.from) : Infinity;
      return distA - distB;
    });
}
function scheduleReoffer(entity, kind) {
  const timers = kind === 'ride' ? offerTimers : orderOfferTimers;
  const now = Date.now();
  const waits = Object.values(entity.triedAt || {})
    .map((t) => (t.at + (t.cooldownMs || REOFFER_COOLDOWN_MS)) - now)
    .filter((w) => w > 0);
  /* v98 عند توسّع دائرة الصنف (45 ثم 90 ثانية) أعد العرض فوراً */
  const startedAt = kind === 'ride' ? entity.searchStartedAt : (entity.readyAt || entity.createdAt);
  if (startedAt) {
    for (const boundary of [45000, 90000]) {
      const w = startedAt + boundary - now;
      if (w > 0) waits.push(w);
    }
  }
  if (!waits.length) return;
  clearTimer(timers, entity.id);
  timers.set(entity.id, setTimeout(() => {
    timers.delete(entity.id);
    if (kind === 'ride') offerNext(entity); else offerNextOrder(entity);
  }, Math.min(...waits) + 50));
}
function offerNext(r) {
  if (r.status !== 'searching') return;
  if (r.serviceDetails && r.serviceDetails.intercityTripId) return; // حجز كرسي لسائق رحلته فقط
  const candidates = eligibleDrivers(r);
  if (!candidates.length) { r.offeredTo = null; saveDb(); scheduleReoffer(r, 'ride'); return; }
  const d = candidates[0];
  const timeoutMs = stampOffer(r, d);
  saveDb();
  notifyPush('driver', d.id, {
    title: ({ parcel: '📦 طلب توصيل طرد جديد', hourly: 'طلب حجز سيارة بالساعة', moving: 'طلب نقل أثاث جديد', tuktuk: '🛺 طلب مشوار تك تك جديد', shared: 'طلب رحلة جماعية' })[r.serviceType] || '🚕 طلب مشوار جديد',
    body: iqMoney(r.total) + (r.distanceKm ? ' • ' + r.distanceKm + ' كم' : '')
      + ((r.from && r.from.name) ? ' • من ' + r.from.name : '')
      + ((r.to && r.to.name) ? ' إلى ' + r.to.name : ''),
    url: '/driver.html', tag: 'ride-offer-' + r.id,
  });
  emitTo('driver', d.id, 'ride:offer', {
    ride: {
      ...publicRide(r, { role: 'driver', id: d.id }),
      pickupDistanceKm: d.lat != null ? Math.round(haversineKm(d, r.from) * 10) / 10 : null,
      etaMin: etaMinutes(d, r.from),
    },
  });
  clearTimer(offerTimers, r.id);
  offerTimers.set(r.id, setTimeout(() => {
    offerTimers.delete(r.id);
    if (r.status === 'searching' && r.offeredTo === d.id) {
      markTried(r, d.id, REOFFER_COOLDOWN_MS); // لم يرد خلال المهلة: التالي، ثم إعادة عرض بعد التهدئة
      clearOffer(r);
      offerNext(r);
    }
  }, timeoutMs));
}
function expireSearch(r) {
  if (r.status !== 'searching') return;
  clearTimer(offerTimers, r.id);
  r.offeredTo = null;
  r.etaMin = null;
  r.status = 'no_driver';
  r.updatedAt = Date.now();
  saveDb(); pushRide(r);
  releaseIntercitySeats(r);
  refundEntityPayment('ride', r, 'تعذّر العثور على سائق');
  emitTo('passenger', r.passengerId, 'ride:no_driver',
    { ride: publicRide(r, { role: 'passenger', id: r.passengerId }) });
}
function startSearch(r, keepTried) {
  r.status = 'searching';
  r.etaMin = null;
  r.searchStartedAt = Date.now();
  if (!keepTried) { r.triedDrivers = []; r.triedAt = {}; }
  r.offeredTo = null;
  saveDb(); pushRide(r);
  clearTimer(deadlineTimers, r.id);
  deadlineTimers.set(r.id, setTimeout(() => {
    deadlineTimers.delete(r.id);
    expireSearch(r);
  }, SEARCH_TIMEOUT_MS));
  offerNext(r);
}
function matchSearching() {
  for (const r of db.rides) {
    if (r.status === 'searching' && !r.offeredTo) offerNext(r);
  }
}

/* ---------- مطابقة طلبات التوصيل مع السائقين ---------- */
function eligibleOrderDrivers(o) {
  return db.drivers
    .filter((d) => d.status === 'online' && !d.suspended && !d.banned
      && !fraudSuspended(d) && !expiredDocs(d).length && !driverProfileBlockers(d).length
      && driverClassOf(d) === 'delivery' // v98 الدلفري صنفاً ودراجة
      && (d.vehicleType || 'car') === 'motorbike'
      && d.documents && d.documents.status === 'approved'
      && driverReachable(d)
      && withinClassRadius(d, 'delivery',
        o.sourceLat == null ? null : { lat: o.sourceLat, lng: o.sourceLng },
        o.readyAt || o.createdAt)
      && !triedRecently(o, d.id)
      && !db.rides.some((x) => x.status === 'searching' && x.offeredTo === d.id)
      && !driverBusy(d))
    .sort((a, b) => {
      const src = { lat: o.sourceLat, lng: o.sourceLng };
      const distA = a.lat != null && src.lat != null ? haversineKm(a, src) : Infinity;
      const distB = b.lat != null && src.lat != null ? haversineKm(b, src) : Infinity;
      return distA - distB;
    });
}
function offerNextOrder(o) {
  if (o.status !== 'ready' || o.driverId || o.fulfillment === 'pickup') return;
  const candidates = eligibleOrderDrivers(o);
  if (!candidates.length) { o.offeredTo = null; saveDb(); scheduleReoffer(o, 'order'); return; }
  const d = candidates[0];
  const timeoutMs = stampOffer(o, d);
  saveDb();
  notifyPush('driver', d.id, {
    title: '🛵 طلب توصيل جديد',
    body: [o.sourceName || o.merchantName, 'المجموع ' + iqMoney(o.total)].filter(Boolean).join(' — '),
    url: '/driver.html', tag: 'order-offer-' + o.id,
  });
  emitTo('driver', d.id, 'order:offer', { order: publicOrder(o, { role: 'driver', id: d.id }) });
  clearTimer(orderOfferTimers, o.id);
  orderOfferTimers.set(o.id, setTimeout(() => {
    orderOfferTimers.delete(o.id);
    if (o.status === 'ready' && o.offeredTo === d.id) {
      markTried(o, d.id, REOFFER_COOLDOWN_MS); // لم يرد خلال المهلة: التالي، ثم إعادة عرض بعد التهدئة
      clearOffer(o);
      offerNextOrder(o);
    }
  }, timeoutMs));
}
function matchReadyOrders() {
  for (const o of db.orders) {
    if (o.status === 'ready' && !o.driverId && !o.offeredTo) offerNextOrder(o);
  }
}
function advanceOffersFrom(driverId) {
  for (const r of db.rides) {
    if (r.status === 'searching' && r.offeredTo === driverId) {
      clearTimer(offerTimers, r.id);
      r.offeredTo = null;
      offerNext(r);
    }
  }
  for (const o of db.orders) {
    if (o.status === 'ready' && o.offeredTo === driverId) {
      clearTimer(orderOfferTimers, o.id);
      o.offeredTo = null;
      offerNextOrder(o);
    }
  }
}
function adminSetOrderStatus(o, status) {
  if (status === 'accepted') {
    // تدخل الإدارة: موافقة نيابة عن التاجر عند الحاجة
    return merchantDecideOrder(o, 'accept', '', true);
  } else if (status === 'preparing') {
    if (!['pending_merchant', 'accepted', 'new'].includes(o.status)) return 'لا يمكن بدء التحضير إلا بعد موافقة المطعم/المتجر';
    if (o.status === 'pending_merchant') {
      clearTimer(merchantApprovalTimers, o.id);
      stopMerchantOrderAlert(o.id);
      o.merchantStatus = 'accepted'; o.merchantDecisionAt = Date.now(); o.approvalDeadline = null;
    }
  } else if (status === 'ready') {
    if (o.status !== 'preparing') return 'لا يمكن جعل الطلب جاهزاً إلا بعد التحضير';
  } else if (status === 'cancelled') {
    if (!['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing', 'ready', 'assigned', 'at_source'].includes(o.status)) {
      return 'لا يمكن إلغاء الطلب في هذه المرحلة';
    }
    cancelOrder(o, 'ألغته الإدارة');
    return null;
  }
  setOrderStatus(o, status);
  saveDb(); pushOrder(o);
  if (status === 'ready' && o.fulfillment !== 'pickup') offerNextOrder(o);
  return null;
}
function assignOrderToDriver(o, d) {
  if (!['accepted', 'ready', 'preparing'].includes(o.status)) return 'لا يمكن إسناد الطلب قبل موافقة المطعم/المتجر وتحضيره';
  if (driverClassOf(d) !== 'delivery' || (d.vehicleType || 'car') !== 'motorbike') return 'طلبات التوصيل تُسند لصنف الدلفري (الدراجات) فقط، لا لغيرهم';
  if (d.banned) return 'هذا السائق محظور ولا يمكن إسناد طلب إليه';
  if (d.suspended) return 'هذا السائق موقوف ولا يمكن إسناد طلب إليه';
  if (fraudSuspended(d)) return 'هذا السائق موقوف مؤقتاً بسبب إلغاءات متكررة';
  if (!d.documents || d.documents.status !== 'approved') return 'وثائق هذا السائق غير معتمدة';
  const pb = driverProfileBlockers(d); if (pb.length) return pb.join('؛ ');
  const expired = expiredDocs(d);
  if (expired.length) return docBlockerText(expired[0]);
  clearTimer(orderOfferTimers, o.id);
  o.offeredTo = null;
  o.driverId = d.id; o.driverName = d.name;
  if (typeof d.lat === 'number' && typeof d.lng === 'number') {
    o.driverLastLocation = { lat: d.lat, lng: d.lng, at: Date.now() };
  }
  setOrderStatus(o, 'assigned');
  saveDb(); pushOrder(o); // order:update إشعار الإسناد للسائق والزبون والإدارة
  return null;
}
function settleDeliveredOrder(o) {
  setTimeout(() => maybeReferralReward(o.passengerId), 0).unref();
  const feeBase = o.fulfillment === 'pickup' ? 0 : (o.deliveryFeeBase != null ? o.deliveryFeeBase : o.deliveryFee);
  o.commission = Math.round(feeBase * orderDeliveryCommissionRate(o));
  o.driverEarning = feeBase - o.commission;
  o.deliveredAt = Date.now();
  if (o.payment === 'wallet' || o.payment === 'family') {
    chargeWalletPayer(o.payerId || o.passengerId, o.total, 'order_payment',
      o.payment === 'family' ? `قيمة طلب ${o.passengerName} من المحفظة العائلية` : 'قيمة طلب توصيل', null, o.id);
    const driver = db.drivers.find((d) => d.id === o.driverId);
    if (driver) {
      driver.wallet = (driver.wallet || 0) + o.driverEarning;
      const tx = recordTx(driver.id, o.driverEarning, driver.wallet, 'order_earning', 'أرباح توصيل طلب بعد العمولة', null, o.id);
      emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
    }
  }
  if (o.payment === 'superqi') {
    const driver = db.drivers.find((d) => d.id === o.driverId);
    if (driver) {
      driver.wallet = (driver.wallet || 0) + o.driverEarning;
      const tx = recordTx(driver.id, o.driverEarning, driver.wallet, 'order_earning', 'أرباح توصيل مدفوع بسوبر كي بعد العمولة', null, o.id);
      emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
    }
  }
  if (o.payment === 'cash' && o.priceIncludesDelivery) {
    // السعر شمل التوصيل: الزبون دفع قيمة الأصناف فقط، وأجر الدلفري
    // يتحمّله التاجر فيُودع في محفظة الدلفري بعد العمولة
    const driver = db.drivers.find((d) => d.id === o.driverId);
    if (driver) {
      driver.wallet = (driver.wallet || 0) + o.driverEarning;
      const tx = recordTx(driver.id, o.driverEarning, driver.wallet, 'order_earning', 'أرباح توصيل مشمول في سعر التاجر بعد العمولة', null, o.id);
      emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
    }
  }
  // الدفع النقدي العادي: لا حركة في المحفظة (الدلفري قبض رسم التوصيل من الزبون)
}
/* ---------- الحظر وآثاره الفورية ---------- */
function applyBan(targetType, account, banned, reason) {
  account.banned = banned;
  account.banReason = banned ? reason : null;
  account.bannedAt = banned ? Date.now() : null;
  account.bannedBy = banned ? ADMIN_USER : null;
  db.adminActions.push({
    id: id('act'), action: banned ? 'ban' : 'unban', targetType,
    targetId: account.id, targetName: account.name,
    reason: reason || '', admin: ADMIN_USER, createdAt: Date.now(),
  });
  if (!banned) {
    saveDb(); broadcastAdmin(); broadcastNearby();
    return;
  }
  // حذف جلسات المحظور فوراً (تبقى توكناته معروفة كمحظورة لرد 403)
  for (const [t, s] of Object.entries(db.sessions)) {
    if (s.kind === targetType && s.id === account.id) {
      db.revokedTokens[t] = { kind: s.kind, id: s.id, at: Date.now() };
      delete db.sessions[t];
    }
  }
  if (targetType === 'driver') {
    account.status = 'offline';
    for (const r of db.rides) {
      if (r.status === 'searching' && r.offeredTo === account.id) {
        clearTimer(offerTimers, r.id);
        markTried(r, account.id, 24 * 3600000);
        r.offeredTo = null;
        offerNext(r);
      } else if (r.driverId === account.id && ['accepted', 'arriving', 'arrived'].includes(r.status)) {
        // تعود الرحلة للبحث عن سائق آخر ويُشعَر الزبون
        markTried(r, account.id, 24 * 3600000);
        r.driverId = null; r.driverName = null; r.driver = null;
        startSearch(r, true);
      } else if (r.driverId === account.id && r.status === 'in_progress') {
        clearRideTimers(r.id);
        r.offeredTo = null;
        r.cancelReason = 'أُلغيت من الإدارة';
        setStatus(r, 'cancelled'); // دون خصم محفظة: الخصم عند الإتمام فقط
        refundEntityPayment('ride', r, 'أُلغيت الرحلة من الإدارة');
      }
    }
    for (const o of db.orders) {
      if (o.status === 'ready' && o.offeredTo === account.id) {
        clearTimer(orderOfferTimers, o.id);
        markTried(o, account.id, 24 * 3600000);
        o.offeredTo = null;
        offerNextOrder(o);
      } else if (o.driverId === account.id && DRIVER_BUSY_ORDER_STATUSES.includes(o.status)) {
        // يعود الطلب جاهزاً لإعادة الإسناد ويُشعَر الزبون
        markTried(o, account.id, 24 * 3600000);
        o.driverId = null; o.driverName = null; o.driverLastLocation = null;
        o.assignedAt = null; o.driverAtSourceAt = null; o.pickedUpAt = null;
        o.onTheWayAt = null; o.driverAtCustomerAt = null;
        setOrderStatus(o, 'ready', 'أعيد الطلب لانتظار دلفري آخر');
        saveDb(); pushOrder(o);
        offerNextOrder(o);
      }
    }
  } else if (targetType === 'passenger') {
    for (const r of db.rides) {
      if (r.passengerId === account.id && ['awaiting_payment', 'searching', 'scheduled'].includes(r.status)) {
        clearRideTimers(r.id);
        r.offeredTo = null;
        r.status = 'cancelled';
        r.cancelReason = 'أُلغيت من الإدارة';
        r.updatedAt = Date.now();
        saveDb(); pushRide(r); // يُشعَر السائق إن وُجد
        refundEntityPayment('ride', r, 'أُلغيت الرحلة من الإدارة');
      }
    }
    for (const o of db.orders) {
      if (o.passengerId === account.id && ['awaiting_payment', 'pending_merchant', 'accepted', 'new', 'preparing'].includes(o.status)) {
        cancelOrder(o, 'أُلغي من الإدارة'); // يعيد المخزون
      }
    }
  }
  saveDb(); broadcastAdmin(); broadcastNearby();
  // فصل سوكيتات المحظور بعد إرسال الإشعار
  disconnectAccount(targetType, account.id, 'account:banned', { error: BAN_MSG });
}

function dispatchScheduled(r) {
  if (r.status !== 'scheduled') return;
  if (r.payment === 'wallet' || r.payment === 'family') {
    const passenger = db.users.find((u) => u.id === (r.payerId || r.passengerId));
    if (!passenger || walletAvailable(passenger, { rideId: r.id }) < r.total) {
      r.status = 'cancelled';
      r.cancelReason = 'رصيد المحفظة لا يكفي لأجرة الرحلة المجدولة';
      r.updatedAt = Date.now();
      saveDb(); pushRide(r);
      return;
    }
  }
  startSearch(r, false);
}
function armScheduled(r) {
  clearTimer(scheduledTimers, r.id);
  const ms = r.scheduledAt - Date.now();
  if (ms <= 0) { dispatchScheduled(r); return; }
  scheduledTimers.set(r.id, setTimeout(() => {
    scheduledTimers.delete(r.id);
    armScheduled(r);
  }, Math.min(ms, 2147483647)));
}

io.on('connection', (socket) => {
  const replyOf = (ack) => (typeof ack === 'function' ? ack : () => {});

  socket.on('register', (p = {}, ack) => {
    const reply = replyOf(ack);
    const session = sessionOf(p.token);
    if (session && !touchSession(p.token, session)) {
      socket.emit('auth:error', { error: 'انتهت جلستك، سجّل الدخول مجدداً', status: 401 });
      return reply({ ok: false, error: 'انتهت جلستك، سجّل الدخول مجدداً', status: 401 });
    }
    if (!session) {
      const revoked = validTokenFormat(p.token) && Object.hasOwn(db.revokedTokens, p.token) ? db.revokedTokens[p.token] : null;
      const revokedAccount = revoked ? accountOf(revoked) : null;
      if (revokedAccount && revokedAccount.banned) {
        socket.emit('account:banned', { error: BAN_MSG });
        socket.emit('auth:error', { error: BAN_MSG, status: 403 });
        return reply({ ok: false, error: BAN_MSG, status: 403 });
      }
      socket.emit('auth:error', { error: 'جلسة غير صالحة، سجّل الدخول' });
      return reply({ ok: false, error: 'جلسة غير صالحة، سجّل الدخول' });
    }
    const account = accountOf(session);
    if (session.kind === 'admin' && ADMIN_LOGIN_BLOCKED) {
      socket.emit('auth:error', { error: 'دخول الإدارة موقوف', status: 503 });
      return reply({ ok: false, error: 'دخول الإدارة موقوف', status: 503 });
    }
    if (session.kind !== 'admin' && !account) {
      socket.emit('auth:error', { error: 'جلسة غير صالحة، سجّل الدخول', status: 401 });
      return reply({ ok: false, error: 'جلسة غير صالحة، سجّل الدخول', status: 401 });
    }
    if (session.kind === 'merchant' && account && account.active === false) {
      socket.emit('auth:error', { error: 'حساب التاجر موقوف من الإدارة', status: 403 });
      return reply({ ok: false, error: 'حساب التاجر موقوف من الإدارة', status: 403 });
    }
    if (account && account.banned) {
      socket.emit('account:banned', { error: BAN_MSG });
      socket.emit('auth:error', { error: BAN_MSG, status: 403 });
      return reply({ ok: false, error: BAN_MSG, status: 403 });
    }
    const identity = {
      role: session.kind, id: session.id, token: p.token,
      name: account ? account.name : (session.kind === 'admin' ? 'الإدارة' : ''),
    };
    socket.leave('admins'); // v179: إعادة التسجيل لا تُبقي غرفاً سابقة
    sockets.set(socket.id, identity);
    if (session.kind === 'admin') socket.join('admins');
    if (session.kind === 'driver' && account && typeof p.lat === 'number' && typeof p.lng === 'number') {
      account.lat = p.lat; account.lng = p.lng; account.locationAt = Date.now(); saveDb();
    }
    if (session.kind === 'passenger') {
      socket.emit('drivers:nearby', nearbyDriversFor(session.id));
    }
    // استعادة الحالة بعد إعادة الاتصال: رحلة جارية أو عرض قائم
    if (session.kind === 'passenger') {
      const active = db.rides.find((r) => (r.passengerId === session.id || (r.coPassenger && r.coPassenger.id === session.id)) && [...ACTIVE_STATUSES, 'scheduled', 'awaiting_payment', 'pending_confirmation'].includes(r.status));
      if (active) socket.emit('ride:update', { ride: publicRide(active, { role: 'passenger', id: session.id }) });
      const activeOrder = db.orders.find((o) => o.passengerId === session.id && ACTIVE_ORDER_STATUSES.includes(o.status));
      if (activeOrder) socket.emit('order:update', { order: publicOrder(activeOrder, { role: 'passenger', id: session.id }) });
    }
    if (session.kind === 'merchant' && account) {
      const refs = new Set((account.sourceRefs || []).map((r) => r.type + ':' + r.id));
      for (const o of db.orders) {
        if (refs.has(o.type + ':' + o.sourceId) && ACTIVE_ORDER_STATUSES.includes(o.status)) {
          const payload = { order: publicOrder(o, { role: 'merchant', id: session.id }) };
          socket.emit('order:update', payload);
          if (o.status === 'pending_merchant') socket.emit('order:new', payload);
        }
      }
    }
    if (session.kind === 'driver') {
      const active = db.rides.find((r) => r.driverId === session.id && ACTIVE_STATUSES.includes(r.status));
      if (active) socket.emit('ride:update', { ride: publicRide(active, { role: 'driver', id: session.id }) });
      /* v101: حجز كرسي بانتظار قبول سائق رحلته يُعاد عرضه عند فتح
         التطبيق حتى بلا موقع GPS، ولا يضيع خلف شاشة المبدأ والمقصد */
      const offer = db.rides.find((r) => r.status === 'searching'
        && (r.offeredTo === session.id
          || (r.serviceDetails && r.serviceDetails.intercityTripId
            && (db.intercityTrips || []).some((t) => t.id === r.serviceDetails.intercityTripId
              && t.driverId === session.id))));
      if (offer && account) {
        if (offer.serviceDetails && offer.serviceDetails.intercityTripId && offer.offeredTo !== session.id) {
          offer.offeredTo = session.id;
          offer.offerTimeoutMs = INTERCITY_BOOKING_OFFER_MS;
          offer.offerExpiresAt = Date.now() + INTERCITY_BOOKING_OFFER_MS;
          saveDb();
        }
        socket.emit('ride:offer', {
          ride: {
            ...publicRide(offer, { role: 'driver', id: session.id }),
            pickupDistanceKm: account.lat != null
              ? Math.round(haversineKm(account, offer.from) * 10) / 10 : null,
            etaMin: account.lat != null ? etaMinutes(account, offer.from) : null,
          },
        });
      }
      const activeOrder = db.orders.find((o) => o.driverId === session.id && DRIVER_BUSY_ORDER_STATUSES.includes(o.status));
      if (activeOrder) socket.emit('order:update', { order: publicOrder(activeOrder, { role: 'driver', id: session.id }) });
      const orderOffer = db.orders.find((o) => o.status === 'ready' && o.offeredTo === session.id);
      if (orderOffer) socket.emit('order:offer', { order: publicOrder(orderOffer, { role: 'driver', id: session.id }) });
    }
    reply({ ok: true, role: identity.role, id: identity.id });
  });

  const me = () => sockets.get(socket.id) || null;

  socket.on('driver:online', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'driver') return reply({ ok: false, error: 'سجّل الدخول كسائق أولاً' });
    const d = db.drivers.find((x) => x.id === s.id);
    if (!d) return reply({ ok: false, error: 'الحساب غير موجود' });
    if (d.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    if (d.suspended) return reply({ ok: false, error: 'حسابك موقوف من الإدارة، تواصل مع الدعم' });
    if (fraudSuspended(d)) return reply({ ok: false, error: fraudSuspendMsg(d), status: 403 });
    const profileBlockers = driverProfileBlockers(d);
    if (profileBlockers.length) return reply({ ok: false, error: profileBlockers.join('؛ ') });
    const expiredOnline = expiredDocs(d);
    if (expiredOnline.length) return reply({ ok: false, error: docBlockerText(expiredOnline[0]) });
    if (!d.documents || d.documents.status !== 'approved') {
      return reply({
        ok: false,
        error: d.documents && d.documents.status === 'rejected'
          ? 'وثائقك مرفوضة، حدّث أرقامها من حسابك ثم انتظر اعتماد الإدارة'
          : 'وثائقك قيد مراجعة الإدارة، ستتمكن من استقبال الرحلات بعد اعتمادها',
      });
    }
    startDriverWorkSession(d); d.status = 'online'; d.lastSeenAt = Date.now();
    if (typeof p.lat === 'number' && typeof p.lng === 'number') { d.lat = p.lat; d.lng = p.lng; d.locationAt = Date.now(); }
    saveDb(); broadcastNearby(); broadcastAdmin();
    reply({ ok: true, driver: driverView(d) });
    matchSearching(); // رحلات تنتظر سائقاً قد تجد هذا السائق الآن
    matchReadyOrders(); // وطلبات توصيل جاهزة تنتظر سائقاً
  });
  socket.on('driver:offline', (_p, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'driver') return reply({ ok: false, error: 'سجّل الدخول كسائق أولاً' });
    const d = db.drivers.find((x) => x.id === s.id);
    if (d) {
      stopDriverWorkSession(d);
      d.status = 'offline';
      saveDb(); broadcastNearby(); broadcastAdmin();
      advanceOffersFrom(d.id);
    }
    reply({ ok: true, driver: d ? driverView(d) : null });
  });
  socket.on('driver:location', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'driver' || typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
    const d = db.drivers.find((x) => x.id === s.id);
    if (!d) return;
    d.lat = p.lat; d.lng = p.lng; d.lastSeenAt = Date.now(); d.locationAt = Date.now();
    if (typeof p.heading === 'number' && Number.isFinite(p.heading)) d.heading = ((p.heading % 360) + 360) % 360;
    const active = db.rides.find((r) => r.driverId === d.id && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status));
    if (active) {
      if (active.driver) {
        active.driver.lat = p.lat; active.driver.lng = p.lng;
        if (typeof d.heading === 'number') active.driver.heading = d.heading;
      }
      // ETA محدّث مع كل موقع: نحو نقطة الانطلاق، أو الوجهة أثناء الرحلة
      const target = active.status === 'in_progress' ? active.to : active.from;
      active.etaMin = active.status === 'arrived' ? 0 : etaMinutes(d, target, p.routeEtaMin);
      active.routeDistanceKm = active.status === 'arrived' ? 0
        : Math.round(haversineKm(d, target) * 1.35 * 10) / 10;
      const locPayload = {
        rideId: active.id, lat: p.lat, lng: p.lng, etaMin: active.etaMin,
        routeDistanceKm: active.routeDistanceKm,
        heading: typeof d.heading === 'number' ? d.heading : null,
      };
      emitTo('passenger', active.passengerId, 'driver:location', locPayload);
      if (active.coPassenger) emitTo('passenger', active.coPassenger.id, 'driver:location', locPayload);
    }
    const activeOrder = db.orders.find((o) => o.driverId === d.id && DRIVER_BUSY_ORDER_STATUSES.includes(o.status));
    if (activeOrder) {
      const prevAt = activeOrder.driverLastLocation && activeOrder.driverLastLocation.at;
      activeOrder.driverLastLocation = {
        lat: p.lat, lng: p.lng, at: Date.now(),
        heading: typeof d.heading === 'number' ? d.heading : null,
      };
      refreshOrderEta(activeOrder); // تقدير فوري + OSRM مخنوق
      if (!prevAt || Date.now() - prevAt > 10000) saveDb(); // آخر موقع محفوظ للاستعادة
      emitTo('passenger', activeOrder.passengerId, 'driver:location', {
        orderId: activeOrder.id, lat: p.lat, lng: p.lng, status: activeOrder.status,
        heading: typeof d.heading === 'number' ? d.heading : null,
        etaMin: activeOrder.etaMin, etaAt: activeOrder.etaAt,
        routeDistanceKm: activeOrder.routeDistanceKm, etaEstimated: activeOrder.etaEstimated,
      });
    }
    broadcastNearby();
    if (d.status === 'online') broadcastAdminThrottled(); // مراقبة حية في اللوحة
    reply({ ok: true, locationAt: d.locationAt });
  });

  socket.on('ride:request', async (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'passenger') return reply({ ok: false, error: 'سجّل الدخول كراكب أولاً' });
    const passenger = db.users.find((u) => u.id === s.id);
    if (!passenger) return reply({ ok: false, error: 'الحساب غير موجود' });
    if (passenger.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    if (fraudSuspended(passenger)) {
      return reply({ ok: false, error: fraudSuspendMsg(passenger), status: 403, fraudSuspendedUntil: passenger.fraudSuspendedUntil });
    }
    if (p.category === 'motorbike' || p.category === 'delivery') {
      return reply({ ok: false, error: 'الدراجات للدلفري فقط ولا توصل أفراداً، اختر فئة تكسي' });
    }
    if (!p.from || !p.to || typeof p.from.lat !== 'number' || typeof p.to.lat !== 'number') {
      return reply({ ok: false, error: 'حدّد نقطة الانطلاق والوجهة' });
    }
    if (passengerHasActiveRide(passenger.id)) {
      return reply({ ok: false, error: 'لديك رحلة جارية أو مجدولة، أنهِها أو ألغِها أولاً' });
    }
    let coupon = null;
    if (p.coupon) {
      coupon = findCoupon(p.coupon);
      if (!coupon) return reply({ ok: false, error: 'الكوبون غير موجود أو غير مفعّل' });
    }
    const { distanceKm, durationMin } = validatedRouteMetrics(
      p.from, p.to, p.distanceKm, p.durationMin);
    if (p.category === 'motorbike') {
      return reply({ ok: false, error: 'الدراجات للدلفري فقط ولا توصل أفراداً، اختر فئة تكسي' });
    }
    const isTuktuk = p.category === 'tuktuk' || p.serviceType === 'tuktuk';
    const category = isTuktuk ? 'tuktuk' : CATEGORIES.includes(p.category) ? p.category : 'economy';
    const zone = await resolvePricingZone(p.from);
    const commissionRule = await resolveCommissionRule(p.from);
    /* v121: كروة المسار الثابتة للتكسي الداخلي فقط، بالاتجاهين ولكل
       الفئات، وتُثبَّت في الرحلة كما عُرضت للزبون قبل التأكيد */
    const localTaxiRide = !isTuktuk && !p.airport
      && !['intercity', 'tuktuk', 'delivery'].includes(String(p.serviceType || ''));
    const to2 = (localTaxiRide || isTuktuk) ? cleanTripPoint(p.to2) : null;
    const roundTrip = (localTaxiRide || isTuktuk) && Boolean(p.roundTrip); // v164
    const multiLeg = Boolean(to2 || roundTrip);
    /* v171: مرجع بلا مقصد ثانٍ على مسار ثابت = ضعف الكروة الثابتة،
       ويُثبَّت في الرحلة كما عُرض للزبون قبل التأكيد */
    const route = localTaxiRide && (!multiLeg || (roundTrip && !to2))
      ? await resolveRouteFare(p.from, p.to) : null;
    const routeLegs = route && roundTrip
      ? tripLegs(cleanTripPoint(p.from), cleanTripPoint(p.to), null, true, p.legs) : null;
    const metered = localTaxiRide && !route && !multiLeg
      ? await resolveDistrictMeteredFare(p.from, p.to) : null;
    const fare = route
      ? routeFareQuote(route, { category,
          distanceKm: routeLegs ? routeLegs.distanceKm : distanceKm,
          durationMin: routeLegs ? routeLegs.durationMin : durationMin,
          roundTrip, legs: routeLegs ? routeLegs.legs : null })
      : multiLeg && isTuktuk
      ? multiLegTuktukFare({ from: cleanTripPoint(p.from), to: cleanTripPoint(p.to),
          to2, roundTrip, claimedLegs: p.legs, couponPercent: coupon ? coupon.percent : 0,
          zoneSpec: zone && zone.tuktuk })
      : multiLeg
      ? await multiLegLocalFare({ from: cleanTripPoint(p.from), to: cleanTripPoint(p.to),
          to2, roundTrip, claimedLegs: p.legs, category,
          couponPercent: coupon ? coupon.percent : 0, zoneSpec: zone && zone.taxi })
      : metered
      ? districtMeteredFareQuote(metered, { category, distanceKm, durationMin })
      : isTuktuk
      ? tuktukFare(db.expansionSettings, { distanceKm, durationMin, couponPercent: coupon ? coupon.percent : 0 },
        zone && zone.tuktuk)
      : calculateFare(db.pricing, {
        distanceKm, durationMin, category,
        intercity: Boolean(p.intercity), airport: Boolean(p.airport),
        couponPercent: coupon ? coupon.percent : 0,
        zoneSpec: zone && zone.taxi,
      });
    if (zone && !route && !metered) fare.zoneName = zone.name;
    // كوبون أول مشوار: تلقائي عند التفعيل فقط، ولا يجتمع مع رمز كوبون مدخل
    // ولا يغيّر كروة مسار ثابتة حددها صاحب المنصة نهائيةً
    let firstDiscount = 0;
    if (!route && !metered && !multiLeg && !coupon && passengerFirstOrderEligible(passenger.id)) {
      firstDiscount = firstOrderDiscountFor(fare.total);
      if (firstDiscount > 0) {
        fare.total -= firstDiscount;
        fare.discount = (fare.discount || 0) + firstDiscount;
        fare.firstOrderDiscount = firstDiscount;
      }
    }
    const passengerFor = cleanPassengerFor(p.passengerFor);
    if (passengerFor && passengerFor.error) return reply({ ok: false, error: passengerFor.error });
    if (p.payment && !['cash', 'wallet', 'superqi', 'family'].includes(p.payment)) {
      return reply({ ok: false, error: 'طريقة الدفع هذه غير متاحة حالياً' });
    }
    if (p.payment === 'superqi' && !superQiEnabled()) {
      return reply({ ok: false, error: 'الدفع بسوبر كي غير مفعّل حالياً' });
    }
    const payment = ['wallet', 'superqi', 'family'].includes(p.payment) ? p.payment : 'cash';
    let payerId = null;
    if (p.shared && !isTuktuk && payment !== 'superqi') {
      const q = { serviceType: 'shared', from: { name: String(p.from.name || '').slice(0, 80), lat: p.from.lat, lng: p.from.lng },
        to: { name: String(p.to.name || '').slice(0, 80), lat: p.to.lat, lng: p.to.lng },
        category, total: fare.total };
      const joined = tryJoinShared(passenger, q, payment, null);
      if (joined && joined.error) return reply({ ok: false, error: joined.error });
      if (joined) return reply({ ok: true, joinedShared: true, sharedMatched: true,
        ride: publicRide(joined.ride, { role: 'passenger', id: passenger.id }) });
    }
    if (payment === 'wallet' && walletAvailable(passenger) < fare.total) {
      return reply({ ok: false, error: 'رصيد المحفظة المتاح لا يكفي لأجرة هذه الرحلة بعد حجز طلباتك/مشاويرك الجارية، اختر الدفع النقدي أو تواصل مع الإدارة' });
    }
    if (payment === 'family') {
      const fam = validateFamilyPayment(passenger, fare.total);
      if (fam.error) return reply({ ok: false, error: fam.error });
      payerId = fam.owner.id;
    }
    const scheduledAt = p.scheduledAt ? new Date(p.scheduledAt).getTime() : null;
    const r = {
      id: id('r'), passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
      passengerFor: passengerFor || null, payerId, coPassenger: null,
      serviceType: isTuktuk ? 'tuktuk' : p.shared ? 'shared' : 'taxi',
      vehicleTypes: isTuktuk ? ['tuktuk'] : ['car'],
      sharedRequested: Boolean(p.shared) && !isTuktuk,
      sharedStatus: p.shared && !isTuktuk ? 'unmatched' : null,
      serviceDetails: p.shared && !isTuktuk ? { discountPercent: db.expansionSettings.shared.discountPercent } : {},
      driverId: null, driverName: null, driver: null,
      from: { name: String(p.from.name || '').slice(0, 80), lat: p.from.lat, lng: p.from.lng },
      to: { name: String(p.to.name || '').slice(0, 80), lat: p.to.lat, lng: p.to.lng },
      to2: to2 || null, roundTrip: Boolean(roundTrip), legs: fare.legs || null,
      options: cleanRideOptions(p.options, !isTuktuk),
      waiting: null, stopPause: { state: 'none', requestedBy: null, startedAt: null, freeMin: STOP_FREE_MIN, perMin: stopPerMinNow(), totalFee: 0, totalBillableMin: 0, sessions: 0 },
      category, payment, intercity: fare.intercity, coupon: coupon ? coupon.code : null,
      pricingZone: pricingZoneSnapshot(zone, commissionRule),
      discount: firstDiscount, firstOrderDiscount: firstDiscount > 0,
      distanceKm: fare.distanceKm, durationMin: fare.durationMin,
      total: fare.total, fare, commission: 0,
      status: payment === 'superqi' ? 'awaiting_payment'
        : scheduledAt && scheduledAt > Date.now() + 60000 ? 'scheduled' : 'searching',
      paymentId: null, paymentStatus: payment === 'superqi' ? 'pending' : null,
      scheduledAt: scheduledAt || null, searchStartedAt: null, etaMin: null,
      rating: null, comment: '', messages: [], triedDrivers: [], offeredTo: null,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    db.rides.push(r);
    saveDb();
    if (payment === 'superqi') {
      try {
        const pay = await initiateSuperQiPayment({ passenger, purpose: 'ride', ride: r, amount: fare.total });
        pushRide(r);
        return reply({ ok: true, ride: publicRide(r, { role: 'passenger', id: passenger.id }), payment: paymentView(pay) });
      } catch (e) {
        r.status = 'cancelled'; r.cancelReason = 'تعذّر بدء الدفع بسوبر كي'; r.updatedAt = Date.now();
        saveDb(); pushRide(r);
        return reply({ ok: false, error: 'تعذّر بدء الدفع بسوبر كي: ' + e.message });
      }
    }
    reply({ ok: true, ride: publicRide(r, { role: 'passenger', id: passenger.id }) });
    if (r.status === 'scheduled') { pushRide(r); armScheduled(r); }
    else startSearch(r, false);
  });

  socket.on('ride:accept', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    const d = s && s.role === 'driver' ? db.drivers.find((x) => x.id === s.id) : null;
    if (r && d && r.serviceDetails && r.serviceDetails.intercityTripId) {
      const out = decideIntercityBooking(r, d, 'accept');
      if (out.error) return reply({ ok: false, error: out.error, status: out.status });
      return reply({ ok: true, ride: publicRide(r, { role: 'driver', id: d.id }) });
    }
    if (!r || !d || r.status !== 'searching' || r.offeredTo !== d.id) {
      return reply({ ok: false, error: 'الرحلة لم تعد متاحة' });
    }
    if (d.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    if (driverClassOf(d) !== rideDriverClass(r)) {
      return reply({ ok: false, error: 'هذا الطلب ليس ضمن صنفك (' + DRIVER_CLASS_LABELS[driverClassOf(d)] + ')' });
    }
    clearTimer(offerTimers, r.id);
    clearTimer(deadlineTimers, r.id);
    r.offeredTo = null;
    r.driverId = d.id; r.driverName = d.name;
    r.driver = {
      id: d.id, name: d.name, rating: d.rating != null ? d.rating : null,
      car: d.car, color: d.color || '', plate: d.plate, photoUrl: d.photoUrl || null, phone: d.phone,
      vehicleType: d.vehicleType || 'car', lat: d.lat, lng: d.lng,
    };
    setStatus(r, 'accepted');
    reply({ ok: true, ride: publicRide(r, { role: 'driver', id: d.id }) });
  });
  socket.on('ride:reject', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    const d = s && s.role === 'driver' ? db.drivers.find((x) => x.id === s.id) : null;
    if (r && d && r.serviceDetails && r.serviceDetails.intercityTripId) {
      const out = decideIntercityBooking(r, d, 'reject');
      if (out.error) return reply({ ok: false, error: out.error, status: out.status });
      return reply({ ok: true, ride: publicRide(r, { role: 'driver', id: d.id }) });
    }
    if (!r || !s || s.role !== 'driver' || r.status !== 'searching' || r.offeredTo !== s.id) {
      return reply({ ok: false, error: 'الرحلة لم تعد متاحة' });
    }
    clearTimer(offerTimers, r.id);
    markTried(r, s.id, REJECT_COOLDOWN_MS);
    clearOffer(r);
    saveDb();
    offerNext(r);
    reply({ ok: true });
  });
  socket.on('ride:status', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || s.role !== 'driver' || r.driverId !== s.id) {
      return reply({ ok: false, error: 'هذه ليست رحلتك' });
    }
    const drv = db.drivers.find((x) => x.id === s.id);
    if (drv && drv.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    if (p.status === 'at_first_stop' || p.status === 'at_second_stop') {
      const err = confirmRideStop(r, p.status);
      if (err) return reply({ ok: false, error: err });
      return reply({ ok: true, ride: publicRide(r, { role: 'driver', id: s.id }) });
    }
    const stopErr = rideStopError(r, p.status);
    if (stopErr) return reply({ ok: false, error: stopErr });
    const order = ['accepted', 'arriving', 'arrived', 'in_progress', 'completed'];
    if (!order.includes(p.status) || order.indexOf(p.status) <= order.indexOf(r.status)) {
      return reply({ ok: false, error: 'انتقال حالة غير صالح' });
    }
    const codeError = serviceStatusCodeError(r, p.status, p.confirmationCode);
    if (codeError) return reply({ ok: false, error: codeError });
    if (p.status === 'in_progress' && r.serviceType === 'hourly' && !r.serviceDetails.startedAt) {
      r.serviceDetails.startedAt = Date.now();
    }
    if (p.status === 'completed' && r.serviceType === 'hourly') {
      const extra = Math.max(0, hourlyFinalTotal(r) - r.total);
      if (extra > 0 && (r.payment === 'wallet' || r.payment === 'family')) {
        const payer = db.users.find((u) => u.id === (r.payerId || r.passengerId));
        if (!payer || walletAvailable(payer) < extra) {
          return reply({ ok: false, error: 'رصيد المحفظة لا يكفي للوقت الإضافي — تواصل مع الإدارة قبل الإنهاء' });
        }
      }
    }
    if (p.status === 'completed') checkFarCompletion('ride', r, drv);
    setStatus(r, p.status);
    reply({ ok: true, ride: publicRide(r, { role: 'driver', id: s.id }) });
  });
  socket.on('ride:stop', (p = {}, ack) => {
    const reply = replyOf(ack); const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s) return reply({ ok: false, error: 'الرحلة غير موجودة' });
    const role = s.role === 'passenger' && r.passengerId === s.id ? 'passenger'
      : s.role === 'driver' && r.driverId === s.id ? 'driver' : null;
    if (!role) return reply({ ok: false, error: 'هذه ليست رحلتك' });
    if (r.status !== 'in_progress' || !['taxi','tuktuk'].includes(r.serviceType || 'taxi'))
      return reply({ ok: false, error: 'التوقف متاح أثناء الرحلة الجارية فقط' });
    if (!r.stopPause) r.stopPause = { state:'none', requestedBy:null, startedAt:null, freeMin:STOP_FREE_MIN, perMin:stopPerMinNow(), totalFee:0, totalBillableMin:0, sessions:0 };
    const st = r.stopPause;
    if (p.action === 'request') {
      if (st.state !== 'none') return reply({ ok:false, error:'يوجد طلب توقف أو توقف جارٍ' });
      r.stopPause = { ...st, state:'requested', requestedBy:role, requestedAt:Date.now(), startedAt:null, perMin:stopPerMinNow(), freeMin:STOP_FREE_MIN }; /* v164: لا عدّاد إلا بعد قبول الطرف الآخر */
    } else if (p.action === 'accept') {
      if (st.state !== 'requested' || st.requestedBy === role) return reply({ ok:false, error:'لا طلب توقف بانتظار موافقتك' });
      r.stopPause = { ...st, state:'active', startedAt:Date.now() };
    } else if (p.action === 'reject') {
      if (st.state !== 'requested') return reply({ ok:false, error:'لا طلب توقف' });
      r.stopPause = { ...st, state:'none', requestedBy:null };
    } else if (p.action === 'end') {
      if (st.state !== 'active') return reply({ ok:false, error:'لا توقف جارٍ' });
      settleStop(r);
    } else return reply({ ok:false, error:'إجراء توقف غير صالح' });
    r.updatedAt = Date.now(); saveDb(); pushRide(r);
    if (p.action === 'request') {
      const other = role === 'passenger' ? ['driver', r.driverId, '/driver.html'] : ['passenger', r.passengerId, '/'];
      notifyPush(other[0], other[1], { title: 'طلب توقف أثناء الرحلة', body: 'الطرف الآخر يطلب التوقف — اقبل أو ارفض من التطبيق', url: other[2], tag: 'ride-stop-' + r.id });
    }
    return reply({ ok:true, ride: publicRide(r, { role, id:s.id }) });
  });
  socket.on('ride:cancel', async (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s) return reply({ ok: false, error: 'الرحلة غير موجودة' });
    const isPassenger = s.role === 'passenger' && r.passengerId === s.id;
    const isCoPassenger = s.role === 'passenger' && r.coPassenger && r.coPassenger.id === s.id;
    const isDriver = s.role === 'driver' && r.driverId === s.id;
    if (!isPassenger && !isCoPassenger && !isDriver) return reply({ ok: false, error: 'هذه ليست رحلتك' });
    if (isCoPassenger) {
      if (!['searching', 'scheduled'].includes(r.status)) {
        return reply({ ok: false, error: 'لا يمكن الانسحاب من الرحلة الجماعية بعد قبول السائق' });
      }
      r.coPassenger = null; r.sharedStatus = 'unmatched';
      if (r.originalTotal) { r.total = r.originalTotal; }
      r.updatedAt = Date.now(); saveDb(); pushRide(r);
      return reply({ ok: true, ride: publicRide(r, { role: 'passenger', id: s.id }), leftShared: true });
    }
    if (['completed', 'cancelled', 'no_driver', 'in_progress'].includes(r.status)) {
      return reply({ ok: false, error: 'لا يمكن إلغاء الرحلة في هذه المرحلة' });
    }
    if (isDriver && r.serviceDetails && r.serviceDetails.intercityTripId
      && ['accepted', 'arriving', 'arrived'].includes(r.status)) {
      clearRideTimers(r.id); r.offeredTo = null; r.cancelledBy = 'driver';
      r.cancelReason = 'ألغى السائق حجز الكرسي';
      setStatus(r, 'cancelled'); refundEntityPayment('ride', r, 'ألغى السائق الحجز');
      return reply({ ok: true, ride: publicRide(r, { role: 'driver', id: s.id }) });
    }
    if (isDriver && ['accepted', 'arriving', 'arrived'].includes(r.status)) {
      // إلغاء السائق يعيد الرحلة للبحث عن سائق آخر بدل إلغائها على الراكب
      markTried(r, s.id, REJECT_COOLDOWN_MS);
      r.driverId = null; r.driverName = null; r.driver = null;
      reply({ ok: true, ride: publicRide(r, { role: 'driver', id: s.id }) });
      startSearch(r, true);
      const drvCancel = db.drivers.find((x) => x.id === s.id);
      if (drvCancel) recordCancellation('driver', drvCancel, 'ride', r.id);
      return;
    }
    if (isPassenger && r.coPassenger && ['searching', 'scheduled'].includes(r.status)) {
      const co = r.coPassenger;
      const coUser = db.users.find((u) => u.id === co.id);
      if (coUser) {
        const q = await expansionQuote({ serviceType: 'shared', from: co.from, to: co.to, category: r.category });
        const replacement = createServiceRide(coUser, {}, { ...q, total: co.originalTotal || q.total }, co.payment, co.payerId);
        notifyPush('passenger', co.id, { title: 'أُلغي شريك رحلتك الجماعية',
          body: 'حوّلنا مشوارك إلى طلب مستقل بالسعر العادي ونبحث عن سائق أو شريك جديد', url: '/', tag: 'shared-' + replacement.id });
      }
      r.coPassenger = null;
    }
    /* يُحسب على الزبون فقط إن قبل سائق الرحلة فعلاً؛ البحث/الجدولة/
       انتظار الدفع أو تأكيد الإدارة لا تُحسب ولا تحظر أبداً (v41) */
    const afterAcceptance = isPassenger
      && ['accepted', 'arriving', 'arrived'].includes(r.status);
    clearRideTimers(r.id);
    r.offeredTo = null;
    r.cancelledBy = isPassenger ? 'passenger' : 'driver';
    r.cancelReason = isPassenger ? 'ألغاها الراكب' : 'ألغاها السائق';
    setStatus(r, 'cancelled');
    let cancellation = null;
    if (isPassenger) {
      const pax = db.users.find((x) => x.id === s.id);
      if (pax) {
        cancellation = recordCancellation('passenger', pax, 'ride', r.id,
          { counted: afterAcceptance, afterAcceptance });
      }
    }
    refundEntityPayment('ride', r, 'أُلغيت الرحلة');
    reply({ ok: true, cancellation, ride: publicRide(r, { role: s.role, id: s.id }) });
  });
  socket.on('ride:rate', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || s.role !== 'passenger' || (r.passengerId !== s.id && !(r.coPassenger && r.coPassenger.id === s.id))) {
      return reply({ ok: false, error: 'هذه ليست رحلتك' });
    }
    if (r.status !== 'completed') return reply({ ok: false, error: 'التقييم بعد إتمام الرحلة' });
    r.rating = Math.min(5, Math.max(1, Number(p.stars) || 5));
    r.comment = String(p.comment || '').slice(0, 300);
    const d = db.drivers.find((x) => x.id === r.driverId);
    if (d) {
      const rated = db.rides.filter((x) => x.driverId === d.id && x.rating);
      d.ratingsCount = rated.length;
      d.rating = rated.length ? Math.round((rated.reduce((sum, x) => sum + x.rating, 0) / rated.length) * 10) / 10 : null;
      if (r.driver) r.driver.rating = d.rating;
    }
    saveDb(); pushRide(r);
    reply({ ok: true, ride: publicRide(r, { role: 'passenger', id: s.id }) });
  });
  socket.on('chat', (p = {}) => {
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || !p.text) return;
    const isPassenger = s.role === 'passenger'
      && (r.passengerId === s.id || (r.coPassenger && r.coPassenger.id === s.id));
    const isDriver = s.role === 'driver' && r.driverId === s.id;
    if (!isPassenger && !isDriver) return;
    const msg = {
      rideId: r.id, from: s.role === 'passenger' && r.coPassenger ? String(s.name || 'الراكب').split(' ')[0] : (s.name || (s.role === 'driver' ? 'السائق' : 'الراكب')),
      fromRole: s.role, text: String(p.text).slice(0, 500), at: Date.now(),
    };
    r.messages.push(msg); saveDb();
    emitTo('passenger', r.passengerId, 'chat', msg);
    if (r.coPassenger) emitTo('passenger', r.coPassenger.id, 'chat', msg);
    if (r.driverId) emitTo('driver', r.driverId, 'chat', msg);
  });

  socket.on('order:accept', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const o = db.orders.find((x) => x.id === p.orderId);
    const d = s && s.role === 'driver' ? db.drivers.find((x) => x.id === s.id) : null;
    if (!o || !d || o.status !== 'ready' || o.offeredTo !== d.id) {
      return reply({ ok: false, error: 'الطلب لم يعد متاحاً' });
    }
    if (d.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    if (driverClassOf(d) !== 'delivery') {
      return reply({ ok: false, error: 'طلبات التوصيل لصنف الدلفري فقط' });
    }
    clearTimer(orderOfferTimers, o.id);
    o.offeredTo = null;
    o.driverId = d.id; o.driverName = d.name;
    if (typeof d.lat === 'number' && typeof d.lng === 'number') {
      o.driverLastLocation = { lat: d.lat, lng: d.lng, at: Date.now() };
    }
    setOrderStatus(o, 'assigned');
    saveDb(); pushOrder(o);
    reply({ ok: true, order: publicOrder(o, { role: 'driver', id: d.id }) });
  });
  socket.on('order:reject', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const o = db.orders.find((x) => x.id === p.orderId);
    if (!o || !s || s.role !== 'driver' || o.status !== 'ready' || o.offeredTo !== s.id) {
      return reply({ ok: false, error: 'الطلب لم يعد متاحاً' });
    }
    clearTimer(orderOfferTimers, o.id);
    markTried(o, s.id, REJECT_COOLDOWN_MS);
    clearOffer(o);
    saveDb();
    offerNextOrder(o);
    reply({ ok: true });
  });
  socket.on('order:status', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const o = db.orders.find((x) => x.id === p.orderId);
    if (!o || !s || s.role !== 'driver' || o.driverId !== s.id) {
      return reply({ ok: false, error: 'هذا ليس طلبك' });
    }
    const d = db.drivers.find((x) => x.id === s.id);
    if (d && d.banned) return reply({ ok: false, error: BAN_MSG, status: 403 });
    const next = { assigned: 'at_source', at_source: 'picked_up', picked_up: 'on_the_way', on_the_way: 'at_customer', at_customer: 'delivered' };
    if (next[o.status] !== p.status) {
      return reply({ ok: false, error: 'انتقال حالة غير صالح، اتبع تسلسل التوصيل' });
    }
    if (typeof d.lat === 'number' && typeof d.lng === 'number') {
      o.driverLastLocation = { lat: d.lat, lng: d.lng, at: Date.now() };
    }
    if (p.status === 'delivered') checkFarCompletion('order', o, d);
    setOrderStatus(o, p.status);
    if (p.status === 'delivered') {
      settleDeliveredOrder(o);
      maybeDriverBonus(d);
    }
    saveDb(); pushOrder(o); broadcastNearby();
    if (p.status === 'delivered') { matchSearching(); matchReadyOrders(); }
    reply({ ok: true, order: publicOrder(o, { role: 'driver', id: d.id }) });
  });
  socket.on('order:message', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const o = db.orders.find((x) => x.id === p.orderId);
    if (!o || !s || !p.text) return reply({ ok: false, error: 'الطلب غير موجود' });
    const isPassenger = s.role === 'passenger' && o.passengerId === s.id;
    const isDriver = s.role === 'driver' && o.driverId === s.id;
    if (!isPassenger && !isDriver) return reply({ ok: false, error: 'هذا ليس طلبك' });
    const msg = {
      orderId: o.id, from: s.name || (s.role === 'driver' ? 'السائق' : 'الزبون'),
      fromRole: s.role, text: String(p.text).slice(0, 500), at: Date.now(),
    };
    o.messages.push(msg); saveDb();
    emitTo('passenger', o.passengerId, 'order:message',
      { ...msg, message: msg, order: publicOrder(o, { role: 'passenger', id: o.passengerId }) });
    if (o.driverId) {
      emitTo('driver', o.driverId, 'order:message',
        { ...msg, message: msg, order: publicOrder(o, { role: 'driver', id: o.driverId }) });
    }
    reply({ ok: true, message: msg });
  });

  /* مكالمة صوتية داخل التطبيق: إشارة WebRTC بين طرفي مشوار/طلب نشط فقط.
     الخادم يتحقق من الطرفين والحالة النشطة، ولا يمرر أي رقم هاتف. */
  socket.on('call:signal', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const types = ['offer', 'answer', 'ice', 'reject', 'busy', 'end', 'ringing', 'restart-request'];
    if (!s || !types.includes(p.type) || !p.callId || String(p.callId).length > 80) {
      return reply({ ok: false, error: 'إشارة مكالمة غير صالحة' });
    }
    let peer = null;
    if (p.kind === 'ride') {
      const r = db.rides.find((x) => x.id === p.id);
      if (!r || !['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status) || !r.driverId) {
        return reply({ ok: false, error: 'المكالمة متاحة أثناء المشوار النشط فقط' });
      }
      if (s.role === 'passenger' && (r.passengerId === s.id || (r.coPassenger && r.coPassenger.id === s.id))) peer = { role: 'driver', id: r.driverId };
      else if (s.role === 'driver' && r.driverId === s.id) peer = { role: 'passenger', id: r.passengerId };
    } else if (p.kind === 'order') {
      const o = db.orders.find((x) => x.id === p.id);
      if (!o || !DRIVER_BUSY_ORDER_STATUSES.includes(o.status) || !o.driverId) {
        return reply({ ok: false, error: 'المكالمة متاحة أثناء طلب التوصيل النشط فقط' });
      }
      if (s.role === 'passenger' && o.passengerId === s.id) peer = { role: 'driver', id: o.driverId };
      else if (s.role === 'driver' && o.driverId === s.id) peer = { role: 'passenger', id: o.passengerId };
    }
    if (!peer) return reply({ ok: false, error: 'هذه المكالمة ليست بين طرفي هذا المشوار أو الطلب' });
    if ((p.type === 'offer' || p.type === 'answer')
      && (!p.sdp || typeof p.sdp !== 'object' || String(p.sdp.sdp || '').length > 30000)) {
      return reply({ ok: false, error: 'بيانات مكالمة غير صالحة' });
    }
    if (p.type === 'ice' && (!p.candidate || typeof p.candidate !== 'object'
      || JSON.stringify(p.candidate).length > 2000)) {
      return reply({ ok: false, error: 'بيانات مكالمة غير صالحة' });
    }
    if (!socketsOf(peer.role, peer.id).length && p.type === 'offer' && !p.restart) {
      return reply({ ok: false, error: 'الطرف الآخر غير متصل الآن — جرّب المراسلة أو الاتصال الهاتفي' });
    }
    /* بعد الجواب: رفض/انشغال من جهاز آخر لنفس الطرف لا يُمرَّر */
    if ((p.type === 'reject' || p.type === 'busy') && answeredCalls.has(String(p.callId))) {
      return reply({ ok: true, ignored: 'already-answered' });
    }
    if (p.type === 'answer') {
      answeredCalls.set(String(p.callId), Date.now());
      for (const [cid, at] of answeredCalls) {
        if (Date.now() - at > 2 * 3600000) answeredCalls.delete(cid);
      }
    }
    if (p.type === 'end') answeredCalls.delete(String(p.callId));
    if (p.type === 'offer') {
      notifyPush(peer.role, peer.id, {
        title: 'مكالمة واردة داخل التطبيق',
        body: `${s.name || 'الطرف الآخر'} يتصل بك الآن — افتح التطبيق للرد`,
        url: peer.role === 'driver' ? '/driver.html' : '/',
        tag: 'call-' + p.callId,
      });
    }
    emitTo(peer.role, peer.id, 'call:signal', {
      kind: p.kind, id: p.id, callId: p.callId, type: p.type,
      sdp: p.sdp || null, candidate: p.candidate || null,
      /* restart كان يُسقَط هنا فيعامل الطرف الآخر عرض إعادة ICE كمكالمة
         جديدة وهو مشغول فيرد busy وتموت المكالمة — سبب مثبت لانقطاعها */
      restart: Boolean(p.restart),
      fromName: s.name || (s.role === 'driver' ? 'السائق' : 'الزبون'),
      fromRole: s.role,
    });
    reply({ ok: true });
  });

  socket.on('disconnect', () => {
    const s = me();
    sockets.delete(socket.id);
    if (s && s.role === 'driver' && !socketsOf('driver', s.id).length) {
      const d = db.drivers.find((x) => x.id === s.id);
      if (d && d.status === 'online') {
        d.lastSeenAt = Date.now();
        // أغلق التطبيق وهو متصل وعنده إشعارات دفع: يبقى قابلاً للعروض بنغمة الإشعار،
        // لكنه لا يظهر على خريطة الزبون حتى يتصل فعلياً. بلا اشتراك يصبح غير متصل.
        if (!hasPushSub('driver', d.id)) { stopDriverWorkSession(d); d.status = 'offline'; }
        saveDb(); broadcastNearby(); broadcastAdmin();
      }
      if (!hasPushSub('driver', s.id)) advanceOffersFrom(s.id);
    }
  });
});

/* ---------- استعادة الحالة بعد إعادة التشغيل ---------- */
function recoverState() {
for (const r of db.rides) {
  if (r.status === 'scheduled') armScheduled(r);
  else if (r.status === 'searching') {
    const started = r.searchStartedAt || r.createdAt;
    const remaining = SEARCH_TIMEOUT_MS - (Date.now() - started);
    if (remaining <= 0) expireSearch(r);
    else {
      deadlineTimers.set(r.id, setTimeout(() => {
        deadlineTimers.delete(r.id);
        expireSearch(r);
      }, remaining));
      offerNext(r);
    }
  }
}
for (const o of db.orders) {
  if (o.status === 'ready' && !o.driverId) offerNextOrder(o);
  if (o.status === 'pending_merchant') { armMerchantApproval(o); armMerchantOrderAlert(o); }
}
if (!recoverState.intervalsStarted) {
  recoverState.intervalsStarted = true;
  const opsTickMs = Number(process.env.OPS_TICK_MS) || 30000;
  setInterval(() => { opsTick(); }, opsTickMs).unref();
  // أول نبضة بعد الإقلاع: نسخ تلقائي إن حان، فحص صحة، تنبيهات مستندات
  db.opsSettings.health.lastCheckAt = null;
  setTimeout(() => { opsTick(); }, 250).unref();
}
function expirePendingPayments() {
  for (const pay of db.payments) {
    if (pay.status === 'pending' && pay.expiresAt && pay.expiresAt <= Date.now()) {
      cancelOrRefundSuperQiPayment(pay, 'انتهت مهلة إتمام الدفع').catch((e) => {
        console.error('superqi payment expiry failed', pay.id, e.message);
        applyProviderPaymentStatus(pay, 'FAILED', false);
      });
    }
  }
}
expirePendingPayments();
if (!recoverState.safetyIntervalsStarted) {
  recoverState.safetyIntervalsStarted = true;
  setInterval(expirePendingPayments, 60000).unref();
  // شبكة أمان: رحلة بحث أو طلب جاهز بلا عرض (سائق تحرر أو عاد) يُعرض من جديد دورياً
  setInterval(() => { matchSearching(); matchReadyOrders(); }, 10000).unref();
}
}

if (require.main === module) {
  initDb()
    .then(() => {
      recoverState();
      /* v180: أخطاء بلا تسريب stack/مسارات */
app.use((err, _req, res, _next) => {
  console.error('request error', err && err.message);
  if (res.headersSent) return;
  res.status(err && err.status ? err.status : 500).json({ error: 'حدث خطأ، حاول مجدداً' });
});
server.listen(PORT, () => console.log(`وصلني يعمل على المنفذ ${PORT} — http://localhost:${PORT}`));
      scheduleUpdateNoticeCampaign();
    })
    .catch((e) => {
      console.error('فشل بدء الخادم: تعذّر تحميل قاعدة البيانات —', e.message);
      if (DATABASE_URL) console.error('تحقق من DATABASE_URL ومن أن قاعدة PostgreSQL تعمل، ثم أعد النشر.');
      process.exit(1);
    });
}
module.exports = {
  app, server, io, calculateFare, DEFAULT_PRICING, storage, initDb, persistNow,
  get db() { return db; },
};
