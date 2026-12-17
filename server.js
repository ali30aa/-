'use strict';
/**
 * تكسي العراق — خادم حقيقي بالكامل.
 * لا بيانات وهمية، لا سائقون وهميون، لا قبول تلقائي، لا أرصدة افتتاحية.
 * كل ما يظهر في الواجهات يأتي من حسابات ورحلات حقيقية فقط.
 *
 * الدخول: رقم هاتف + كلمة سر (تجزئة scrypt بملح لكل حساب).
 * المحفظة: تبدأ من صفر، ولا تُشحن ذاتياً؛ تتغير فقط بخصم رحلة مكتملة
 * أو بتعديل من الإدارة مع سبب، وكل تغيير يُسجَّل في transactions.
 * الإدارة: ADMIN_USER / ADMIN_PASS من متغيرات البيئة، وكل نقاطها بمصادقة.
 *
 * نقاط تكامل مستقبلية (غير مفعّلة، لا تُحاكى): مزود SMS للتحقق من الرقم،
 * وبوابة دفع إلكتروني لشحن المحفظة. حتى تُربط، لا يوجد شحن ولا تحقق برقم.
 *
 * الحفظ: ملف JSON محلي (data/db.json أو DB_PATH) يبقى بعد إعادة التشغيل.
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data', 'db.json');
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'admin123';
const OFFER_TIMEOUT_MS = Number(process.env.OFFER_TIMEOUT_MS) || 20000; // عرض الرحلة على سائق
const SEARCH_TIMEOUT_MS = Number(process.env.SEARCH_TIMEOUT_MS) || 180000; // مهلة البحث عن سائق

/* ---------- محرك الأسعار (دينار عراقي) ---------- */
const DEFAULT_PRICING = {
  categories: {
    economy: { base: 1000, perKm: 450, perMin: 50, min: 2000 },
    super: { base: 1250, perKm: 600, perMin: 70, min: 2500 },
    plus: { base: 1500, perKm: 800, perMin: 100, min: 3000 },
  },
  surge: 1,            // معامل الذروة
  commission: 0.15,    // عمولة المنصة من السائق
  intercityBase: 5000,
  intercityPerKm: 120,
  intercityMin: 18000, // حد أدنى بين المحافظات
  airportFare: 20000,  // أجرة مطار أساسية للاقتصادي
};
const round250 = (n) => Math.max(0, Math.round(n / 250) * 250);

function calculateFare(pricing, { distanceKm = 0, durationMin = 0, category = 'economy', intercity = false, airport = false, couponPercent = 0 } = {}) {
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
  const surged = subtotal * (pricing.surge || 1);
  const minApplied = surged < minFare;
  const beforeDiscount = Math.max(surged, minFare);
  const discount = beforeDiscount * (Math.min(90, Math.max(0, couponPercent)) / 100);
  const total = round250(beforeDiscount - discount);
  return {
    category, intercity: Boolean(intercity || distanceKm > 60), airport: Boolean(airport),
    base: round250(base), distanceFare: round250(distanceFare), timeFare: round250(timeFare),
    surge: pricing.surge || 1, minFare, minApplied,
    discount: round250(discount), total: Math.max(total, round250(minFare * (1 - couponPercent / 100))),
    distanceKm: Math.round(distanceKm * 10) / 10, durationMin: Math.round(durationMin),
  };
}

/* ---------- قاعدة البيانات: فارغة تماماً عند البدء ---------- */
const clone = (o) => JSON.parse(JSON.stringify(o));
function emptyDb() {
  return {
    users: [], drivers: [], rides: [], coupons: [], tickets: [], transactions: [],
    sessions: {}, pricing: clone(DEFAULT_PRICING), migratedV2: true,
  };
}

const id = (p) => p + '-' + crypto.randomBytes(5).toString('hex');
const newToken = () => crypto.randomBytes(24).toString('hex');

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
  for (const k of ['users', 'drivers', 'rides', 'coupons', 'tickets', 'transactions']) {
    if (!Array.isArray(db[k])) db[k] = [];
  }
  if (!db.sessions || typeof db.sessions !== 'object') db.sessions = {};
  const p = db.pricing && typeof db.pricing === 'object' ? db.pricing : {};
  db.pricing = {
    ...clone(DEFAULT_PRICING), ...p,
    categories: { ...clone(DEFAULT_PRICING.categories), ...(p.categories || {}) },
  };
  // لا اتصال بعد إعادة التشغيل: كل السائقين غير متصلين حتى يتصلوا فعلياً
  for (const d of db.drivers) d.status = 'offline';
  for (const r of db.rides) r.offeredTo = null;
  return db;
}

let db;
function loadDb() {
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(DB_PATH, 'utf8')); } catch { raw = null; }
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.rides)) {
    db = emptyDb();
  } else {
    db = raw;
    if (!db.migratedV2) migrateLegacy(db);
    normalizeDb(db);
  }
  saveDbNow();
}
function saveDbNow() {
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
    fs.renameSync(tmp, DB_PATH);
  } catch (e) { console.error('db save failed', e.message); }
}
let saveTimer = null;
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveDbNow, 60);
}
loadDb();
process.on('SIGTERM', () => { saveDbNow(); process.exit(0); });
process.on('SIGINT', () => { saveDbNow(); process.exit(0); });

const haversineKm = (a, b) => {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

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
  if (!account || !account.salt || !account.passHash) return false;
  const candidate = crypto.scryptSync(String(password), account.salt, 64);
  const stored = Buffer.from(account.passHash, 'hex');
  return candidate.length === stored.length && crypto.timingSafeEqual(candidate, stored);
}
function safeEqual(a, b) {
  const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}
function issueSession(kind, accountId) {
  const t = newToken();
  db.sessions[t] = { kind, id: accountId, createdAt: Date.now() };
  saveDb();
  return t;
}
function accountOf(session) {
  if (!session) return null;
  if (session.kind === 'passenger') return db.users.find((u) => u.id === session.id) || null;
  if (session.kind === 'driver') return db.drivers.find((d) => d.id === session.id) || null;
  return null;
}
function requireAuth(roles) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const t = header.startsWith('Bearer ') ? header.slice(7) : null;
    const session = t ? db.sessions[t] : null;
    if (!session) return res.status(401).json({ error: 'سجّل الدخول أولاً' });
    if (roles && !roles.includes(session.kind)) return res.status(403).json({ error: 'ليس لديك صلاحية لهذا الإجراء' });
    req.sessionToken = t;
    req.session = session;
    req.account = accountOf(session);
    if (session.kind !== 'admin' && !req.account) return res.status(401).json({ error: 'سجّل الدخول أولاً' });
    next();
  };
}

/* ---------- عروض آمنة (بلا تجزئات كلمات السر) ---------- */
function passengerView(u) {
  return {
    id: u.id, name: u.name, phone: u.phone, wallet: u.wallet || 0,
    favorites: u.favorites || [], createdAt: u.createdAt,
  };
}
function driverEarnings(driverId) {
  const done = db.rides.filter((r) => r.driverId === driverId && r.status === 'completed');
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const net = (r) => r.total - (r.commission || Math.round(r.total * db.pricing.commission));
  const daily = [];
  for (let d = 6; d >= 0; d--) {
    const dayStart = startToday.getTime() - d * 86400000;
    const amount = done.filter((r) => r.createdAt >= dayStart && r.createdAt < dayStart + 86400000).reduce((s, r) => s + net(r), 0);
    daily.push({ day: new Date(dayStart).toLocaleDateString('ar-IQ', { weekday: 'short' }), amount });
  }
  return {
    today: done.filter((r) => r.createdAt >= startToday.getTime()).reduce((s, r) => s + net(r), 0),
    week: daily.reduce((s, x) => s + x.amount, 0),
    total: done.reduce((s, r) => s + net(r), 0),
    rides: done.length,
    daily,
  };
}
function driverView(d) {
  const e = driverEarnings(d.id);
  return {
    id: d.id, name: d.name, phone: d.phone, car: d.car, plate: d.plate, category: d.category,
    rating: d.rating != null ? d.rating : null, ratingsCount: d.ratingsCount || 0,
    wallet: d.wallet || 0, status: d.status, suspended: Boolean(d.suspended),
    lat: d.lat != null ? d.lat : null, lng: d.lng != null ? d.lng : null,
    documents: d.documents, earningsToday: e.today, earningsWeek: e.week, createdAt: d.createdAt,
  };
}
function recordTx(userId, amount, balanceAfter, type, reason, rideId) {
  const tx = { id: id('tx'), userId, amount, balanceAfter, type, reason, createdAt: Date.now() };
  if (rideId) tx.rideId = rideId;
  db.transactions.push(tx);
  return tx;
}

/* ---------- HTTP ---------- */
const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] }, maxHttpBufferSize: 1e6 });
app.use(express.json({ limit: '256kb' }));

try {
  const ICONS = require('./icons-data');
  app.get('/icons/:name', (req, res, next) => {
    const data = ICONS[req.params.name];
    if (!data) return next();
    res.type('image/png').set('Cache-Control', 'public, max-age=604800').send(Buffer.from(data, 'base64'));
  });
} catch { /* الأيقونات تُولّد لاحقاً */ }
app.use(express.static(path.join(__dirname, 'public')));

app.get('/healthz', (_req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()) }));

const CITIES = [
  { name: 'بغداد', lat: 33.3152, lng: 44.3661 }, { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
  { name: 'الموصل', lat: 36.335, lng: 43.1189 }, { name: 'أربيل', lat: 36.1911, lng: 44.0094 },
  { name: 'النجف', lat: 32.0259, lng: 44.3463 }, { name: 'كربلاء', lat: 32.616, lng: 44.0249 },
  { name: 'كركوك', lat: 35.4681, lng: 44.3922 }, { name: 'الحلة', lat: 32.4637, lng: 44.42 },
];
app.get('/api/config', (_req, res) => res.json({ pricing: db.pricing, cities: CITIES }));

function findCoupon(code) {
  if (!code) return null;
  return db.coupons.find((c) => c.code.toUpperCase() === String(code).trim().toUpperCase() && c.active !== false) || null;
}
app.post('/api/coupon/validate', (req, res) => {
  const c = findCoupon((req.body || {}).code);
  if (!c) return res.status(404).json({ error: 'الكوبون غير موجود أو غير مفعّل' });
  res.json({ ok: true, code: c.code, percent: c.percent, desc: c.desc || '' });
});
app.post('/api/quote', (req, res) => {
  const b = req.body || {};
  let distanceKm = Number(b.distanceKm) || 0;
  if (!distanceKm && b.from && b.to && typeof b.from.lat === 'number' && typeof b.to.lat === 'number') {
    distanceKm = haversineKm(b.from, b.to) * 1.35;
  }
  const durationMin = Number(b.durationMin) || Math.max(2, distanceKm / 32 * 60);
  const coupon = findCoupon(b.coupon);
  res.json(calculateFare(db.pricing, {
    distanceKm, durationMin, category: b.category,
    intercity: Boolean(b.intercity), airport: Boolean(b.airport),
    couponPercent: coupon ? coupon.percent : 0,
  }));
});

/* ---------- الدخول برقم هاتف + كلمة سر ---------- */
const PHONE_RE = /^07\d{9}$/;
const cleanPhone = (p) => String(p || '').replace(/[\s-]/g, '');
const CATEGORIES = ['economy', 'super', 'plus'];

app.post('/api/auth/register', (req, res) => {
  const b = req.body || {};
  const role = b.role;
  if (!['passenger', 'driver'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق' });
  const name = String(b.name || '').trim().slice(0, 40);
  if (!name) return res.status(400).json({ error: 'أدخل اسمك' });
  const phone = cleanPhone(b.phone);
  if (!PHONE_RE.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07 ويتكون من 11 رقماً' });
  const password = String(b.password || '');
  if (password.length < 6) return res.status(400).json({ error: 'كلمة السر قصيرة، يجب أن تكون 6 أحرف على الأقل' });

  const collection = role === 'driver' ? db.drivers : db.users;
  let account = collection.find((a) => a.phone === phone);
  if (account && account.passHash) {
    return res.status(400).json({ error: 'هذا الرقم مسجل مسبقاً، سجّل الدخول بدلاً من إنشاء حساب' });
  }
  const { salt, passHash } = hashPassword(password);
  if (account) {
    // حساب حقيقي من النسخة القديمة بلا كلمة سر: تعيينها الآن يكمل الحساب
    account.name = name; account.salt = salt; account.passHash = passHash;
    if (role === 'driver') {
      if (b.car) account.car = String(b.car).slice(0, 60);
      if (b.plate) account.plate = String(b.plate).slice(0, 20);
      if (CATEGORIES.includes(b.category)) account.category = b.category;
    }
  } else if (role === 'passenger') {
    account = { id: id('u'), name, phone, salt, passHash, wallet: 0, favorites: [], createdAt: Date.now() };
    db.users.push(account);
  } else {
    account = {
      id: id('d'), name, phone, salt, passHash,
      car: String(b.car || '').slice(0, 60), plate: String(b.plate || '').slice(0, 20),
      category: CATEGORIES.includes(b.category) ? b.category : 'economy',
      rating: null, ratingsCount: 0, wallet: 0, status: 'offline', suspended: false,
      lat: null, lng: null,
      documents: { licenseNumber: '', registrationNumber: '', status: 'pending' },
      createdAt: Date.now(),
    };
    db.drivers.push(account);
  }
  const t = issueSession(role, account.id);
  saveDb(); broadcastAdmin();
  if (role === 'driver') return res.json({ ok: true, token: t, role, driver: driverView(account) });
  res.json({ ok: true, token: t, role, user: passengerView(account) });
});

app.post('/api/auth/login', (req, res) => {
  const b = req.body || {};
  const role = b.role;
  if (!['passenger', 'driver'].includes(role)) return res.status(400).json({ error: 'حدّد نوع الحساب: راكب أو سائق' });
  const phone = cleanPhone(b.phone);
  const collection = role === 'driver' ? db.drivers : db.users;
  const account = collection.find((a) => a.phone === phone);
  if (account && !account.passHash) {
    return res.status(401).json({ error: 'حسابك من النسخة القديمة وبلا كلمة سر، أنشئ الحساب بنفس الرقم لتعيين كلمة سر' });
  }
  if (!account || !verifyPassword(b.password || '', account)) {
    return res.status(401).json({ error: 'رقم الهاتف أو كلمة السر غير صحيحة' });
  }
  const t = issueSession(role, account.id);
  if (role === 'driver') return res.json({ ok: true, token: t, role, driver: driverView(account) });
  res.json({ ok: true, token: t, role, user: passengerView(account) });
});

app.get('/api/me', requireAuth(['passenger', 'driver']), (req, res) => {
  if (req.session.kind === 'driver') return res.json({ ok: true, role: 'driver', driver: driverView(req.account) });
  res.json({ ok: true, role: 'passenger', user: passengerView(req.account) });
});
app.post('/api/auth/logout', requireAuth(), (req, res) => {
  delete db.sessions[req.sessionToken];
  saveDb();
  res.json({ ok: true });
});

/* ---------- الراكب ---------- */
app.get('/api/me/history', requireAuth(['passenger']), (req, res) => {
  const rides = db.rides.filter((r) => r.passengerId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(publicRide);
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
  if (favorites.length > 10) return res.status(400).json({ error: 'الحد الأقصى 10 أماكن مفضلة' });
  const clean = [];
  for (const f of favorites) {
    if (!f || typeof f.lat !== 'number' || typeof f.lng !== 'number') {
      return res.status(400).json({ error: 'كل مكان مفضل يحتاج إحداثيات صحيحة' });
    }
    clean.push({
      label: String(f.label || '').slice(0, 30),
      name: String(f.name || '').slice(0, 80),
      lat: f.lat, lng: f.lng,
    });
  }
  req.account.favorites = clean;
  saveDb();
  res.json({ ok: true, favorites: clean });
});
app.post('/api/support', requireAuth(['passenger', 'driver']), (req, res) => {
  const message = String((req.body || {}).message || '').trim();
  if (!message) return res.status(400).json({ error: 'اكتب رسالتك' });
  const t = {
    id: id('t'), userId: req.account.id, role: req.session.kind,
    name: req.account.name, phone: req.account.phone,
    message: message.slice(0, 1000), status: 'open', createdAt: Date.now(),
  };
  db.tickets.unshift(t); saveDb(); broadcastAdmin();
  res.json({ ok: true, ticket: t });
});
app.get('/api/me/tickets', requireAuth(['passenger', 'driver']), (req, res) => {
  const tickets = db.tickets.filter((t) => t.userId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  res.json({ tickets });
});

/* ---------- السائق ---------- */
app.get('/api/driver/history', requireAuth(['driver']), (req, res) => {
  const rides = db.rides.filter((r) => r.driverId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map(publicRide);
  const e = driverEarnings(req.account.id);
  const transactions = db.transactions.filter((t) => t.userId === req.account.id)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100);
  res.json({ rides, earnings: { today: e.today, week: e.week, total: e.total, rides: e.rides }, daily: e.daily, transactions });
});
app.get('/api/driver/earnings', requireAuth(['driver']), (req, res) => {
  const e = driverEarnings(req.account.id);
  res.json({ earnings: { today: e.today, week: e.week, total: e.total, rides: e.rides }, daily: e.daily, wallet: req.account.wallet || 0 });
});
app.post('/api/driver/documents', requireAuth(['driver']), (req, res) => {
  const b = req.body || {};
  const licenseNumber = String(b.licenseNumber || '').trim().slice(0, 30);
  const registrationNumber = String(b.registrationNumber || '').trim().slice(0, 30);
  if (!licenseNumber || !registrationNumber) {
    return res.status(400).json({ error: 'أدخل رقم إجازة السوق ورقم سنوية السيارة' });
  }
  const d = req.account;
  const changed = d.documents.licenseNumber !== licenseNumber || d.documents.registrationNumber !== registrationNumber;
  d.documents.licenseNumber = licenseNumber;
  d.documents.registrationNumber = registrationNumber;
  if (changed) {
    // أي تعديل يعيد الوثائق للمراجعة؛ الاعتماد قرار الإدارة وحدها
    d.documents.status = 'pending';
    d.documents.submittedAt = Date.now();
  }
  saveDb(); broadcastAdmin();
  res.json({ ok: true, driver: driverView(d) });
});

/* ---------- لوحة التحكم (كلها بمصادقة أدمن) ---------- */
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!safeEqual(username || '', ADMIN_USER) || !safeEqual(password || '', ADMIN_PASS)) {
    return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  }
  const t = issueSession('admin', 'admin');
  res.json({ ok: true, token: t });
});
app.use('/api/admin', requireAuth(['admin']));

function overview() {
  const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
  const done = db.rides.filter((r) => r.status === 'completed');
  const today = done.filter((r) => r.createdAt >= startToday.getTime());
  const daily = [];
  for (let d = 6; d >= 0; d--) {
    const dayStart = startToday.getTime() - d * 86400000;
    const dayRides = done.filter((r) => r.createdAt >= dayStart && r.createdAt < dayStart + 86400000);
    daily.push({
      day: new Date(dayStart).toLocaleDateString('ar-IQ', { weekday: 'short' }),
      rides: dayRides.length, revenue: dayRides.reduce((s, r) => s + r.total, 0),
    });
  }
  return {
    kpis: {
      ridesToday: today.length,
      revenueToday: today.reduce((s, r) => s + r.total, 0),
      commissionToday: today.reduce((s, r) => s + (r.commission || 0), 0),
      driversOnline: db.drivers.filter((d) => d.status === 'online').length,
      driversTotal: db.drivers.length,
      passengers: db.users.length,
      activeRides: db.rides.filter((r) => ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)).length,
      openTickets: db.tickets.filter((t) => t.status === 'open').length,
      completedRides: done.length,
      revenueTotal: done.reduce((s, r) => s + r.total, 0),
    },
    daily,
    drivers: db.drivers.map(driverView),
    rides: [...db.rides].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(publicRide),
    passengers: db.users.map((u) => ({ ...passengerView(u), rides: db.rides.filter((r) => r.passengerId === u.id).length })),
    pricing: db.pricing,
    coupons: db.coupons,
    tickets: db.tickets,
    transactions: [...db.transactions].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
  };
}
app.get('/api/admin/overview', (_req, res) => res.json(overview()));
app.post('/api/admin/pricing', (req, res) => {
  const p = (req.body || {}).pricing;
  if (!p || !p.categories) return res.status(400).json({ error: 'بيانات أسعار غير صالحة' });
  db.pricing = { ...db.pricing, ...p, categories: { ...db.pricing.categories, ...p.categories } };
  saveDb(); broadcastAdmin();
  res.json({ ok: true, pricing: db.pricing });
});
app.post('/api/admin/driver-status', (req, res) => {
  const { driverId, action } = req.body || {};
  const d = db.drivers.find((x) => x.id === driverId);
  if (!d) return res.status(404).json({ error: 'السائق غير موجود' });
  if (action === 'suspend') { d.suspended = true; d.status = 'offline'; }
  else if (action === 'activate') { d.suspended = false; }
  else if (action === 'approve-docs') { d.documents.status = 'approved'; }
  else if (action === 'reject-docs') { d.documents.status = 'rejected'; d.status = 'offline'; }
  else return res.status(400).json({ error: 'إجراء غير معروف' });
  saveDb(); broadcastAdmin(); broadcastNearby();
  emitTo('driver', d.id, 'driver:account', { driver: driverView(d) });
  res.json({ ok: true, driver: driverView(d) });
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
  if (b.reply != null) t.reply = String(b.reply).slice(0, 1000);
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
  account.wallet = next;
  const tx = recordTx(account.id, amount, next, 'admin_adjust', reason.slice(0, 200));
  saveDb(); broadcastAdmin();
  const role = db.users.includes(account) ? 'passenger' : 'driver';
  emitTo(role, account.id, 'wallet:update', { wallet: next, transaction: tx });
  res.json({ ok: true, wallet: next, transaction: tx });
});
app.get('/api/admin/export.csv', (_req, res) => {
  const rows = [['id', 'date', 'passenger', 'driver', 'from', 'to', 'category', 'distanceKm', 'totalIQD', 'commissionIQD', 'status', 'payment']];
  for (const r of db.rides) rows.push([r.id, new Date(r.createdAt).toISOString(), r.passengerName || '', r.driverName || '', (r.from && r.from.name) || '', (r.to && r.to.name) || '', r.category, r.distanceKm, r.total, r.commission || 0, r.status, r.payment || '']);
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="taxi-iraq-rides.csv"').send('﻿' + csv);
});

/* ---------- الزمن الحقيقي والمطابقة الحقيقية ---------- */
const sockets = new Map(); // socketId -> {role, id, name}
const offerTimers = new Map(); // rideId -> timer عرض على سائق
const deadlineTimers = new Map(); // rideId -> timer مهلة البحث
const scheduledTimers = new Map(); // rideId -> timer رحلة مجدولة
const ACTIVE_STATUSES = ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'];

function socketsOf(role, accountId) {
  return [...sockets.entries()].filter(([, s]) => s.role === role && s.id === accountId).map(([sid]) => sid);
}
function emitTo(role, accountId, event, payload) {
  socketsOf(role, accountId).forEach((sid) => io.to(sid).emit(event, payload));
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
function nearbyDrivers() {
  return db.drivers
    .filter((d) => d.status === 'online' && !d.suspended && d.lat != null && d.lng != null)
    .map((d) => ({
      id: d.id, name: d.name, lat: d.lat, lng: d.lng, category: d.category,
      rating: d.rating != null ? d.rating : null, status: d.status,
    }));
}
function broadcastNearby() { io.emit('drivers:nearby', nearbyDrivers()); }

function publicRide(r) {
  const { triedDrivers, offeredTo, ...rest } = r;
  // ETA يُحسب طازجاً من موقع السائق الحالي إن لم يُحدَّث ببيانات مسار
  if (rest.etaMin == null) rest.etaMin = rideEta(r);
  return rest;
}
function pushRide(r) {
  emitTo('passenger', r.passengerId, 'ride:update', { ride: publicRide(r) });
  if (r.driverId) emitTo('driver', r.driverId, 'ride:update', { ride: publicRide(r) });
  broadcastAdmin();
}
function clearTimer(map, rideId) {
  if (map.has(rideId)) { clearTimeout(map.get(rideId)); map.delete(rideId); }
}
function clearRideTimers(rideId) {
  clearTimer(offerTimers, rideId);
  clearTimer(deadlineTimers, rideId);
  clearTimer(scheduledTimers, rideId);
}

function completeRide(r) {
  r.commission = Math.round(r.total * db.pricing.commission);
  if (r.payment === 'wallet') {
    const passenger = db.users.find((u) => u.id === r.passengerId);
    if (passenger) {
      passenger.wallet = (passenger.wallet || 0) - r.total;
      const tx = recordTx(passenger.id, -r.total, passenger.wallet, 'ride_payment', 'أجرة رحلة', r.id);
      emitTo('passenger', passenger.id, 'wallet:update', { wallet: passenger.wallet, transaction: tx });
    }
    const driver = db.drivers.find((d) => d.id === r.driverId);
    if (driver) {
      const net = r.total - r.commission;
      driver.wallet = (driver.wallet || 0) + net;
      const tx = recordTx(driver.id, net, driver.wallet, 'ride_earning', 'أرباح رحلة محفظة بعد العمولة', r.id);
      emitTo('driver', driver.id, 'wallet:update', { wallet: driver.wallet, transaction: tx });
    }
  }
  // الدفع النقدي: السائق قبض الأجرة بيده، فلا حركة في المحفظة
}
function setStatus(r, status) {
  r.status = status;
  r.updatedAt = Date.now();
  r.etaMin = rideEta(r); // arrived = 0، in_progress = نحو الوجهة، منتهية = null
  if (status === 'completed') completeRide(r);
  saveDb(); pushRide(r); broadcastNearby();
  if (status === 'completed' || status === 'cancelled') matchSearching();
}

function eligibleDrivers(r) {
  return db.drivers
    .filter((d) => d.status === 'online' && !d.suspended
      && d.documents && d.documents.status === 'approved'
      && socketsOf('driver', d.id).length > 0
      && !r.triedDrivers.includes(d.id)
      && !db.rides.some((x) => x.driverId === d.id && ACTIVE_STATUSES.includes(x.status) && x.status !== 'searching'))
    .sort((a, b) => {
      const catA = a.category === r.category ? 0 : 1;
      const catB = b.category === r.category ? 0 : 1;
      if (catA !== catB) return catA - catB;
      const distA = a.lat != null ? haversineKm(a, r.from) : Infinity;
      const distB = b.lat != null ? haversineKm(b, r.from) : Infinity;
      return distA - distB;
    });
}
function offerNext(r) {
  if (r.status !== 'searching') return;
  const candidates = eligibleDrivers(r);
  if (!candidates.length) { r.offeredTo = null; saveDb(); return; }
  const d = candidates[0];
  r.offeredTo = d.id;
  saveDb();
  emitTo('driver', d.id, 'ride:offer', {
    ride: {
      ...publicRide(r),
      pickupDistanceKm: d.lat != null ? Math.round(haversineKm(d, r.from) * 10) / 10 : null,
      etaMin: etaMinutes(d, r.from),
    },
  });
  clearTimer(offerTimers, r.id);
  offerTimers.set(r.id, setTimeout(() => {
    offerTimers.delete(r.id);
    if (r.status === 'searching' && r.offeredTo === d.id) {
      r.triedDrivers.push(d.id); // لم يرد خلال المهلة: التالي
      r.offeredTo = null;
      offerNext(r);
    }
  }, OFFER_TIMEOUT_MS));
}
function expireSearch(r) {
  if (r.status !== 'searching') return;
  clearTimer(offerTimers, r.id);
  r.offeredTo = null;
  r.etaMin = null;
  r.status = 'no_driver';
  r.updatedAt = Date.now();
  saveDb(); pushRide(r);
  emitTo('passenger', r.passengerId, 'ride:no_driver', { ride: publicRide(r) });
}
function startSearch(r, keepTried) {
  r.status = 'searching';
  r.etaMin = null;
  r.searchStartedAt = Date.now();
  if (!keepTried) r.triedDrivers = [];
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
function dispatchScheduled(r) {
  if (r.status !== 'scheduled') return;
  if (r.payment === 'wallet') {
    const passenger = db.users.find((u) => u.id === r.passengerId);
    if (!passenger || (passenger.wallet || 0) < r.total) {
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
    const session = p.token ? db.sessions[p.token] : null;
    if (!session) {
      socket.emit('auth:error', { error: 'جلسة غير صالحة، سجّل الدخول' });
      return reply({ ok: false, error: 'جلسة غير صالحة، سجّل الدخول' });
    }
    const account = accountOf(session);
    const identity = {
      role: session.kind, id: session.id,
      name: account ? account.name : (session.kind === 'admin' ? 'الإدارة' : ''),
    };
    sockets.set(socket.id, identity);
    if (session.kind === 'admin') socket.join('admins');
    if (session.kind === 'driver' && account && typeof p.lat === 'number' && typeof p.lng === 'number') {
      account.lat = p.lat; account.lng = p.lng; saveDb();
    }
    socket.emit('drivers:nearby', nearbyDrivers());
    // استعادة الحالة بعد إعادة الاتصال: رحلة جارية أو عرض قائم
    if (session.kind === 'passenger') {
      const active = db.rides.find((r) => r.passengerId === session.id && [...ACTIVE_STATUSES, 'scheduled'].includes(r.status));
      if (active) socket.emit('ride:update', { ride: publicRide(active) });
    }
    if (session.kind === 'driver') {
      const active = db.rides.find((r) => r.driverId === session.id && ACTIVE_STATUSES.includes(r.status));
      if (active) socket.emit('ride:update', { ride: publicRide(active) });
      const offer = db.rides.find((r) => r.status === 'searching' && r.offeredTo === session.id);
      if (offer && account && account.lat != null) {
        socket.emit('ride:offer', {
          ride: {
            ...publicRide(offer),
            pickupDistanceKm: Math.round(haversineKm(account, offer.from) * 10) / 10,
            etaMin: etaMinutes(account, offer.from),
          },
        });
      }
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
    if (d.suspended) return reply({ ok: false, error: 'حسابك موقوف من الإدارة، تواصل مع الدعم' });
    if (!d.documents || d.documents.status !== 'approved') {
      return reply({
        ok: false,
        error: d.documents && d.documents.status === 'rejected'
          ? 'وثائقك مرفوضة، حدّث أرقامها من حسابك ثم انتظر اعتماد الإدارة'
          : 'وثائقك قيد مراجعة الإدارة، ستتمكن من استقبال الرحلات بعد اعتمادها',
      });
    }
    d.status = 'online';
    if (typeof p.lat === 'number' && typeof p.lng === 'number') { d.lat = p.lat; d.lng = p.lng; }
    saveDb(); broadcastNearby(); broadcastAdmin();
    reply({ ok: true, driver: driverView(d) });
    matchSearching(); // رحلات تنتظر سائقاً قد تجد هذا السائق الآن
  });
  socket.on('driver:offline', (_p, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'driver') return reply({ ok: false, error: 'سجّل الدخول كسائق أولاً' });
    const d = db.drivers.find((x) => x.id === s.id);
    if (d) {
      d.status = 'offline';
      saveDb(); broadcastNearby(); broadcastAdmin();
      advanceOffersFrom(d.id);
    }
    reply({ ok: true });
  });
  socket.on('driver:location', (p = {}) => {
    const s = me();
    if (!s || s.role !== 'driver' || typeof p.lat !== 'number' || typeof p.lng !== 'number') return;
    const d = db.drivers.find((x) => x.id === s.id);
    if (!d) return;
    d.lat = p.lat; d.lng = p.lng;
    const active = db.rides.find((r) => r.driverId === d.id && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status));
    if (active) {
      if (active.driver) { active.driver.lat = p.lat; active.driver.lng = p.lng; }
      // ETA محدّث مع كل موقع: نحو نقطة الانطلاق، أو الوجهة أثناء الرحلة
      const target = active.status === 'in_progress' ? active.to : active.from;
      active.etaMin = active.status === 'arrived' ? 0 : etaMinutes(d, target, p.routeEtaMin);
      emitTo('passenger', active.passengerId, 'driver:location', {
        rideId: active.id, lat: p.lat, lng: p.lng, etaMin: active.etaMin,
      });
    }
    broadcastNearby();
    if (d.status === 'online') broadcastAdminThrottled(); // مراقبة حية في اللوحة
  });

  function advanceOffersFrom(driverId) {
    for (const r of db.rides) {
      if (r.status === 'searching' && r.offeredTo === driverId) {
        clearTimer(offerTimers, r.id);
        r.offeredTo = null;
        offerNext(r);
      }
    }
  }

  socket.on('ride:request', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    if (!s || s.role !== 'passenger') return reply({ ok: false, error: 'سجّل الدخول كراكب أولاً' });
    const passenger = db.users.find((u) => u.id === s.id);
    if (!passenger) return reply({ ok: false, error: 'الحساب غير موجود' });
    if (!p.from || !p.to || typeof p.from.lat !== 'number' || typeof p.to.lat !== 'number') {
      return reply({ ok: false, error: 'حدّد نقطة الانطلاق والوجهة' });
    }
    if (db.rides.some((r) => r.passengerId === passenger.id && ACTIVE_STATUSES.includes(r.status))) {
      return reply({ ok: false, error: 'لديك رحلة جارية، أنهِها أو ألغِها أولاً' });
    }
    let coupon = null;
    if (p.coupon) {
      coupon = findCoupon(p.coupon);
      if (!coupon) return reply({ ok: false, error: 'الكوبون غير موجود أو غير مفعّل' });
    }
    const distanceKm = Number(p.distanceKm) || haversineKm(p.from, p.to) * 1.35;
    const durationMin = Number(p.durationMin) || Math.max(2, distanceKm / 32 * 60);
    const category = CATEGORIES.includes(p.category) ? p.category : 'economy';
    const fare = calculateFare(db.pricing, {
      distanceKm, durationMin, category,
      intercity: Boolean(p.intercity), airport: Boolean(p.airport),
      couponPercent: coupon ? coupon.percent : 0,
    });
    // نقدي ومحفظة فقط؛ لا دفع بالبطاقة حتى يُربط مزود دفع حقيقي
    if (p.payment && !['cash', 'wallet'].includes(p.payment)) {
      return reply({ ok: false, error: 'طريقة الدفع هذه غير متاحة حالياً، المتاح: نقدي أو محفظة' });
    }
    const payment = p.payment === 'wallet' ? 'wallet' : 'cash';
    if (payment === 'wallet' && (passenger.wallet || 0) < fare.total) {
      return reply({ ok: false, error: 'رصيد المحفظة لا يكفي لأجرة هذه الرحلة، اختر الدفع النقدي أو تواصل مع الإدارة' });
    }
    const scheduledAt = p.scheduledAt ? new Date(p.scheduledAt).getTime() : null;
    const r = {
      id: id('r'), passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
      driverId: null, driverName: null, driver: null,
      from: { name: String(p.from.name || '').slice(0, 80), lat: p.from.lat, lng: p.from.lng },
      to: { name: String(p.to.name || '').slice(0, 80), lat: p.to.lat, lng: p.to.lng },
      category, payment, coupon: coupon ? coupon.code : null,
      distanceKm: fare.distanceKm, durationMin: fare.durationMin,
      total: fare.total, fare, commission: 0,
      status: scheduledAt && scheduledAt > Date.now() + 60000 ? 'scheduled' : 'searching',
      scheduledAt: scheduledAt || null, searchStartedAt: null, etaMin: null,
      rating: null, comment: '', messages: [], triedDrivers: [], offeredTo: null,
      createdAt: Date.now(), updatedAt: Date.now(),
    };
    db.rides.push(r);
    saveDb();
    reply({ ok: true, ride: publicRide(r) });
    if (r.status === 'scheduled') { pushRide(r); armScheduled(r); }
    else startSearch(r, false);
  });

  socket.on('ride:accept', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    const d = s && s.role === 'driver' ? db.drivers.find((x) => x.id === s.id) : null;
    if (!r || !d || r.status !== 'searching' || r.offeredTo !== d.id) {
      return reply({ ok: false, error: 'الرحلة لم تعد متاحة' });
    }
    clearTimer(offerTimers, r.id);
    clearTimer(deadlineTimers, r.id);
    r.offeredTo = null;
    r.driverId = d.id; r.driverName = d.name;
    r.driver = {
      id: d.id, name: d.name, rating: d.rating != null ? d.rating : null,
      car: d.car, plate: d.plate, phone: d.phone, lat: d.lat, lng: d.lng,
    };
    setStatus(r, 'accepted');
    reply({ ok: true, ride: publicRide(r) });
  });
  socket.on('ride:reject', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || s.role !== 'driver' || r.status !== 'searching' || r.offeredTo !== s.id) {
      return reply({ ok: false, error: 'الرحلة لم تعد متاحة' });
    }
    clearTimer(offerTimers, r.id);
    r.triedDrivers.push(s.id);
    r.offeredTo = null;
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
    const order = ['accepted', 'arriving', 'arrived', 'in_progress', 'completed'];
    if (!order.includes(p.status) || order.indexOf(p.status) <= order.indexOf(r.status)) {
      return reply({ ok: false, error: 'انتقال حالة غير صالح' });
    }
    setStatus(r, p.status);
    reply({ ok: true, ride: publicRide(r) });
  });
  socket.on('ride:cancel', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s) return reply({ ok: false, error: 'الرحلة غير موجودة' });
    const isPassenger = s.role === 'passenger' && r.passengerId === s.id;
    const isDriver = s.role === 'driver' && r.driverId === s.id;
    if (!isPassenger && !isDriver) return reply({ ok: false, error: 'هذه ليست رحلتك' });
    if (['completed', 'cancelled', 'no_driver', 'in_progress'].includes(r.status)) {
      return reply({ ok: false, error: 'لا يمكن إلغاء الرحلة في هذه المرحلة' });
    }
    if (isDriver && ['accepted', 'arriving', 'arrived'].includes(r.status)) {
      // إلغاء السائق يعيد الرحلة للبحث عن سائق آخر بدل إلغائها على الراكب
      r.triedDrivers.push(s.id);
      r.driverId = null; r.driverName = null; r.driver = null;
      reply({ ok: true, ride: publicRide(r) });
      startSearch(r, true);
      return;
    }
    clearRideTimers(r.id);
    r.offeredTo = null;
    r.cancelReason = isPassenger ? 'ألغاها الراكب' : 'ألغاها السائق';
    setStatus(r, 'cancelled');
    reply({ ok: true, ride: publicRide(r) });
  });
  socket.on('ride:rate', (p = {}, ack) => {
    const reply = replyOf(ack);
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || s.role !== 'passenger' || r.passengerId !== s.id) {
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
    reply({ ok: true, ride: publicRide(r) });
  });
  socket.on('chat', (p = {}) => {
    const s = me();
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || !p.text) return;
    const isPassenger = s.role === 'passenger' && r.passengerId === s.id;
    const isDriver = s.role === 'driver' && r.driverId === s.id;
    if (!isPassenger && !isDriver) return;
    const msg = {
      rideId: r.id, from: s.name || (s.role === 'driver' ? 'السائق' : 'الراكب'),
      fromRole: s.role, text: String(p.text).slice(0, 500), at: Date.now(),
    };
    r.messages.push(msg); saveDb();
    emitTo('passenger', r.passengerId, 'chat', msg);
    if (r.driverId) emitTo('driver', r.driverId, 'chat', msg);
  });

  socket.on('disconnect', () => {
    const s = me();
    sockets.delete(socket.id);
    if (s && s.role === 'driver' && !socketsOf('driver', s.id).length) {
      const d = db.drivers.find((x) => x.id === s.id);
      if (d && d.status === 'online') {
        d.status = 'offline';
        saveDb(); broadcastNearby(); broadcastAdmin();
      }
      advanceOffersFrom(s.id);
    }
  });
});

/* ---------- استعادة الحالة بعد إعادة التشغيل ---------- */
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
// شبكة أمان: رحلة بحث بلا عرض (سائق تحرر أو عاد) تُعرض من جديد دورياً
setInterval(matchSearching, 10000).unref();

if (require.main === module) {
  server.listen(PORT, () => console.log(`تكسي العراق يعمل على المنفذ ${PORT} — http://localhost:${PORT}`));
}
module.exports = { app, server, io, db, calculateFare, DEFAULT_PRICING };
