'use strict';
/**
 * تكسي العراق — خادم تطبيق الراكب والسائق ولوحة التحكم
 * Express + Socket.io، مطابقة حقيقية بين الأجهزة، تتبع حي،
 * وحفظ دائم في ملف JSON محلي (data/db.json) يبقى بعد إعادة التشغيل.
 * نقاط ربط خارجية جاهزة وغير مفعّلة: SMS (OTP_PROVIDER) والدفع (PAYMENT_PROVIDER).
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

/* ---------- محرك الأسعار (دينار عراقي، على نمط تطبيقات العراق) ---------- */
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

/* ---------- قاعدة بيانات ملفية دائمة ---------- */
function seedDb() {
  const now = Date.now();
  const rides = [];
  const names = ['أحمد محمد', 'سارة علي', 'حسين كريم', 'زينب حسن', 'عمر فاروق', 'نور الهدى'];
  const areas = [['الكرادة', 'المنصور'], ['الجادرية', 'باب الشرقي'], ['الأعظمية', 'الكاظمية'], ['الدورة', 'البياع'], ['زيونة', 'مدينة الصدر'], ['اليرموك', 'الحارثية']];
  for (let d = 6; d >= 0; d--) {
    const count = 6 + ((6 - d) * 3) % 9;
    for (let i = 0; i < count; i++) {
      const total = round250(2500 + ((d * 37 + i * 613) % 9000));
      rides.push({
        id: 'seed-' + d + '-' + i, passengerId: 'seed-p' + (i % 6), passengerName: names[i % 6],
        driverId: 'sim-' + (i % 8), driverName: SIM_DRIVERS[i % 8].name,
        from: { name: areas[i % 6][0], lat: 33.31, lng: 44.36 }, to: { name: areas[i % 6][1], lat: 33.33, lng: 44.34 },
        category: ['economy', 'super', 'plus'][i % 3], total, commission: Math.round(total * 0.15),
        distanceKm: 4 + (i % 9), durationMin: 10 + (i % 20), status: 'completed', payment: i % 3 ? 'cash' : 'wallet',
        rating: 4 + (i % 2), createdAt: now - d * 86400000 - i * 3600000, messages: [], demo: true,
      });
    }
  }
  return {
    users: names.map((name, i) => ({ id: 'seed-p' + i, name, phone: '0770000000' + i, wallet: 15000 + i * 5000, createdAt: now - 86400000 * (i + 2), demo: true })),
    drivers: [],
    rides,
    pricing: JSON.parse(JSON.stringify(DEFAULT_PRICING)),
    coupons: [
      { code: 'AHLAN', percent: 20, desc: 'خصم 20% على أول رحلة', active: true },
      { code: 'BAGHDAD', percent: 10, desc: 'خصم 10% داخل بغداد', active: true },
      { code: 'WEEKEND', percent: 15, desc: 'خصم 15% نهاية الأسبوع', active: true },
    ],
    tickets: [
      { id: 't-seed-1', name: 'أحمد محمد', phone: '07700000000', message: 'كيف أغيّر رقم هاتفي؟', status: 'open', createdAt: now - 7200000 },
    ],
    sessions: {},
    otps: {},
  };
}

const SIM_DRIVERS = [
  { id: 'sim-1', name: 'مصطفى جاسم', car: 'هيونداي إلنترا بيضاء', plate: 'بغداد 48213', category: 'economy', rating: 4.9, lat: 33.312, lng: 44.385 },
  { id: 'sim-2', name: 'علي حسين', car: 'كيا سيراتو فضية', plate: 'بغداد 73190', category: 'economy', rating: 4.8, lat: 33.298, lng: 44.340 },
  { id: 'sim-3', name: 'محمد رضا', car: 'تويوتا كورولا بيضاء', plate: 'بغداد 20984', category: 'super', rating: 5.0, lat: 33.335, lng: 44.360 },
  { id: 'sim-4', name: 'حيدر سامي', car: 'هيونداي سوناتا سوداء', plate: 'بغداد 55672', category: 'super', rating: 4.7, lat: 33.280, lng: 44.380 },
  { id: 'sim-5', name: 'يوسف ناصر', car: 'كيا K5 رمادية', plate: 'بغداد 91345', category: 'plus', rating: 4.9, lat: 33.320, lng: 44.320 },
  { id: 'sim-6', name: 'كرار وليد', car: 'نيسان صني بيضاء', plate: 'بغداد 66418', category: 'economy', rating: 4.6, lat: 33.360, lng: 44.400 },
  { id: 'sim-7', name: 'سجاد عمار', car: 'تويوتا كامري بيضاء', plate: 'بغداد 33751', category: 'plus', rating: 5.0, lat: 33.270, lng: 44.330 },
  { id: 'sim-8', name: 'منتظر فلاح', car: 'هيونداي أكسنت حمراء', plate: 'بغداد 80529', category: 'economy', rating: 4.8, lat: 33.345, lng: 44.305 },
].map((d) => ({ ...d, simulated: true, status: 'online', phone: '07800000000', wallet: 0, earningsToday: 0 }));

let db;
function loadDb() {
  try {
    db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
    if (!db.pricing || !Array.isArray(db.rides)) throw new Error('bad db');
  } catch {
    db = seedDb();
    saveDb();
  }
}
let saveTimer = null;
function saveDb() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
      const tmp = DB_PATH + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
      fs.renameSync(tmp, DB_PATH);
    } catch (e) { console.error('db save failed', e.message); }
  }, 60);
}
loadDb();

const id = (p) => p + '-' + crypto.randomBytes(5).toString('hex');
const token = () => crypto.randomBytes(24).toString('hex');
const haversineKm = (a, b) => {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
};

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

app.get('/healthz', (_req, res) => res.json({ ok: true, uptime: Math.round(process.uptime()), rides: db.rides.length }));

const CITIES = [
  { name: 'بغداد', lat: 33.3152, lng: 44.3661 }, { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
  { name: 'الموصل', lat: 36.335, lng: 43.1189 }, { name: 'أربيل', lat: 36.1911, lng: 44.0094 },
  { name: 'النجف', lat: 32.0259, lng: 44.3463 }, { name: 'كربلاء', lat: 32.616, lng: 44.0249 },
  { name: 'كركوك', lat: 35.4681, lng: 44.3922 }, { name: 'الحلة', lat: 32.4637, lng: 44.42 },
];
app.get('/api/config', (_req, res) => res.json({
  pricing: db.pricing,
  coupons: db.coupons.filter((c) => c.active !== false),
  cities: CITIES,
}));

function couponPercent(code) {
  if (!code) return 0;
  const c = db.coupons.find((x) => x.code.toUpperCase() === String(code).trim().toUpperCase() && x.active !== false);
  return c ? c.percent : 0;
}
app.post('/api/quote', (req, res) => {
  const { distanceKm, durationMin, category, intercity, airport, coupon } = req.body || {};
  res.json(calculateFare(db.pricing, {
    distanceKm: Number(distanceKm) || 0, durationMin: Number(durationMin) || 0,
    category, intercity: Boolean(intercity), airport: Boolean((req.body||{}).airport), couponPercent: couponPercent(coupon),
  }));
});

/* دخول الراكب: رمز تحقق — تجريبي الآن، نقطة ربط SMS في الإنتاج */
app.post('/api/auth/request-otp', (req, res) => {
  const phone = String((req.body || {}).phone || '').replace(/\s/g, '');
  if (!/^07\d{9}$/.test(phone)) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح يبدأ بـ 07' });
  const code = String(Math.floor(1000 + Math.random() * 9000));
  db.otps[phone] = { code, expires: Date.now() + 5 * 60000 };
  saveDb();
  // TODO إنتاج: إرسال عبر مزود SMS (OTP_PROVIDER) بدل إرجاع الرمز
  res.json({ ok: true, demoCode: process.env.OTP_PROVIDER ? undefined : code });
});
app.post('/api/auth/verify', (req, res) => {
  const { phone, code, name } = req.body || {};
  const rec = db.otps[String(phone || '').replace(/\s/g, '')];
  if (!rec || rec.code !== String(code) || rec.expires < Date.now()) {
    return res.status(400).json({ error: 'رمز التحقق غير صحيح أو منتهٍ' });
  }
  delete db.otps[phone];
  let user = db.users.find((u) => u.phone === phone);
  if (!user) {
    user = { id: id('u'), name: String(name || 'راكب').slice(0, 40), phone, wallet: 25000, createdAt: Date.now() };
    db.users.push(user);
  } else if (name) user.name = String(name).slice(0, 40);
  const t = token();
  db.sessions[t] = { kind: 'passenger', id: user.id, createdAt: Date.now() };
  saveDb();
  res.json({ ok: true, user, token: t });
});
app.post('/api/wallet/topup', (req, res) => {
  const { userId, amount } = req.body || {};
  const user = db.users.find((u) => u.id === userId);
  if (!user) return res.status(404).json({ error: 'المستخدم غير موجود' });
  user.wallet += Math.min(500000, Math.max(0, Number(amount) || 0)); // شحن تجريبي — نقطة ربط دفع إلكتروني
  saveDb();
  res.json({ ok: true, wallet: user.wallet });
});
app.get('/api/me/history', (req, res) => {
  const rides = db.rides.filter((r) => r.passengerId === req.query.userId)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  res.json({ rides });
});
app.post('/api/support', (req, res) => {
  const { name, phone, message } = req.body || {};
  if (!message) return res.status(400).json({ error: 'اكتب رسالتك' });
  const t = { id: id('t'), name: String(name || 'زائر').slice(0, 40), phone: String(phone || ''), message: String(message).slice(0, 1000), status: 'open', createdAt: Date.now() };
  db.tickets.unshift(t); saveDb(); broadcastAdmin();
  res.json({ ok: true, ticket: t });
});

/* السائق */
app.post('/api/driver/login', (req, res) => {
  const { phone, name, car, plate, category } = req.body || {};
  if (!/^07\d{9}$/.test(String(phone || '').replace(/\s/g, ''))) return res.status(400).json({ error: 'أدخل رقم هاتف عراقي صحيح' });
  let driver = db.drivers.find((d) => d.phone === phone);
  if (!driver) {
    driver = {
      id: id('d'), name: String(name || 'سائق').slice(0, 40), phone,
      car: String(car || 'سيارة').slice(0, 60), plate: String(plate || '').slice(0, 20),
      category: ['economy', 'super', 'plus'].includes(category) ? category : 'economy',
      rating: 5.0, wallet: 0, status: 'offline', simulated: false, lat: 33.3152, lng: 44.3661,
      documents: { license: 'pending', registration: 'pending', insurance: 'pending' },
      createdAt: Date.now(),
    };
    db.drivers.push(driver);
  } else {
    if (name) driver.name = String(name).slice(0, 40);
    if (car) driver.car = String(car).slice(0, 60);
    if (plate) driver.plate = String(plate).slice(0, 20);
    if (category) driver.category = category;
  }
  const t = token();
  db.sessions[t] = { kind: 'driver', id: driver.id, createdAt: Date.now() };
  saveDb();
  res.json({ ok: true, driver: driverView(driver), token: t });
});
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
    daily,
  };
}
function driverView(d) {
  const e = driverEarnings(d.id);
  return { ...d, earningsToday: e.today, earningsWeek: e.week };
}
app.get('/api/driver/history', (req, res) => {
  const driverId = req.query.driverId;
  const rides = db.rides.filter((r) => r.driverId === driverId).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50);
  const e = driverEarnings(driverId);
  res.json({ rides, earnings: { today: e.today, week: e.week, total: e.total }, daily: e.daily });
});

/* لوحة التحكم */
app.post('/api/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username !== ADMIN_USER || password !== ADMIN_PASS) return res.status(401).json({ error: 'بيانات الدخول غير صحيحة' });
  const t = token();
  db.sessions[t] = { kind: 'admin', id: 'admin', createdAt: Date.now() };
  saveDb();
  res.json({ ok: true, token: t });
});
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
  const onlineReal = db.drivers.filter((d) => d.status === 'online').length;
  return {
    kpis: {
      ridesToday: today.length,
      revenueToday: today.reduce((s, r) => s + r.total, 0),
      commissionToday: today.reduce((s, r) => s + (r.commission || 0), 0),
      driversOnline: onlineReal + SIM_DRIVERS.filter((d) => d.status === 'online').length,
      passengers: db.users.length,
      activeRides: db.rides.filter((r) => ['searching', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status)).length,
    },
    daily,
    drivers: [...db.drivers.map(driverView), ...SIM_DRIVERS.map((d) => ({ ...d, documents: { license: 'approved', registration: 'approved', insurance: 'approved' } }))],
    rides: [...db.rides].sort((a, b) => b.createdAt - a.createdAt).slice(0, 100),
    passengers: db.users.map((u) => ({ ...u, rides: db.rides.filter((r) => r.passengerId === u.id).length })),
    pricing: db.pricing, coupons: db.coupons, tickets: db.tickets,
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
  const { driverId, status } = req.body || {};
  const d = db.drivers.find((x) => x.id === driverId);
  if (!d) return res.status(404).json({ error: 'السائق غير موجود أو تجريبي' });
  d.status = status;
  if (status === 'online') d.documents = { license: 'approved', registration: 'approved', insurance: 'approved' };
  saveDb(); broadcastAdmin();
  res.json({ ok: true });
});
app.post('/api/admin/coupons', (req, res) => {
  const { code, percent, desc } = req.body || {};
  if (!code || !(Number(percent) > 0)) return res.status(400).json({ error: 'أدخل رمزاً ونسبة خصم' });
  const existing = db.coupons.find((c) => c.code.toUpperCase() === String(code).toUpperCase());
  if (existing) Object.assign(existing, { percent: Number(percent), desc: desc || existing.desc, active: true });
  else db.coupons.push({ code: String(code).toUpperCase(), percent: Number(percent), desc: String(desc || ''), active: true });
  saveDb(); broadcastAdmin();
  res.json({ ok: true, coupons: db.coupons });
});
app.post('/api/admin/ticket', (req, res) => {
  const t = db.tickets.find((x) => x.id === (req.body || {}).ticketId);
  if (!t) return res.status(404).json({ error: 'التذكرة غير موجودة' });
  t.status = (req.body || {}).status || 'closed';
  saveDb(); broadcastAdmin();
  res.json({ ok: true });
});
app.get('/api/admin/export.csv', (_req, res) => {
  const rows = [['id', 'date', 'passenger', 'driver', 'from', 'to', 'category', 'distanceKm', 'totalIQD', 'commissionIQD', 'status', 'payment']];
  for (const r of db.rides) rows.push([r.id, new Date(r.createdAt).toISOString(), r.passengerName || '', r.driverName || '', r.from?.name || '', r.to?.name || '', r.category, r.distanceKm, r.total, r.commission || 0, r.status, r.payment || '']);
  const csv = rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  res.type('text/csv; charset=utf-8').set('Content-Disposition', 'attachment; filename="taxi-iraq-rides.csv"').send('﻿' + csv);
});

/* ---------- الزمن الحقيقي والمطابقة ---------- */
const sockets = new Map(); // socketId -> {role, id, name}
const rideTimers = new Map(); // rideId -> [timer]
function later(rideId, ms, fn) {
  const t = setTimeout(fn, ms);
  if (!rideTimers.has(rideId)) rideTimers.set(rideId, []);
  rideTimers.get(rideId).push(t);
  return t;
}
function clearRideTimers(rideId) {
  (rideTimers.get(rideId) || []).forEach(clearTimeout);
  rideTimers.delete(rideId);
}
function socketsOf(role, id) {
  return [...sockets.entries()].filter(([, s]) => s.role === role && s.id === id).map(([sid]) => sid);
}
function emitTo(role, id, event, payload) { socketsOf(role, id).forEach((sid) => io.to(sid).emit(event, payload)); }
function broadcastAdmin() { io.to('admins').emit('admin:update', { overview: overview() }); }
function nearbyDrivers() {
  const real = db.drivers.filter((d) => d.status === 'online')
    .map((d) => ({ id: d.id, name: d.name, lat: d.lat, lng: d.lng, category: d.category, status: d.status, simulated: false }));
  const sim = SIM_DRIVERS.filter((d) => d.status === 'online')
    .map((d) => ({ id: d.id, name: d.name, lat: d.lat, lng: d.lng, category: d.category, status: d.status, simulated: true }));
  return [...real, ...sim];
}
function broadcastNearby() { io.emit('drivers:nearby', nearbyDrivers()); }

function publicRide(r) { return r; }
function pushRide(r) {
  emitTo('passenger', r.passengerId, 'ride:update', { ride: publicRide(r) });
  if (r.driverId) emitTo('driver', r.driverId, 'ride:update', { ride: publicRide(r) });
  broadcastAdmin();
}
function setStatus(r, status) {
  r.status = status;
  r.updatedAt = Date.now();
  if (status === 'completed') completeRide(r);
  saveDb(); pushRide(r); broadcastNearby();
}
function completeRide(r) {
  r.commission = Math.round(r.total * db.pricing.commission);
  const passenger = db.users.find((u) => u.id === r.passengerId);
  if (r.payment === 'wallet' && passenger) passenger.wallet = Math.max(0, passenger.wallet - r.total);
  const driver = db.drivers.find((d) => d.id === r.driverId);
  if (driver) driver.wallet = (driver.wallet || 0) + (r.total - r.commission);
  clearRideTimers(r.id);
}

/* سائق تجريبي: حركة على مراحل حتى يستطيع المستخدم التجربة وحده */
function simulateRide(r, driver) {
  r.driverId = driver.id; r.driverName = driver.name;
  r.driver = { id: driver.id, name: driver.name, rating: driver.rating, car: driver.car, plate: driver.plate, lat: driver.lat, lng: driver.lng, simulated: true };
  setStatus(r, 'accepted');
  const move = (from, to, steps, done) => {
    let i = 0;
    const tick = () => {
      if (r.status === 'cancelled') return;
      i++;
      const f = Math.min(1, i / steps);
      driver.lat = from.lat + (to.lat - from.lat) * f;
      driver.lng = from.lng + (to.lng - from.lng) * f;
      r.driver.lat = driver.lat; r.driver.lng = driver.lng;
      emitTo('passenger', r.passengerId, 'driver:location', { rideId: r.id, lat: driver.lat, lng: driver.lng });
      broadcastNearby();
      if (f < 1) later(r.id, 1200, tick); else done();
    };
    later(r.id, 600, tick);
  };
  later(r.id, 1500, () => {
    if (r.status === 'cancelled') return;
    setStatus(r, 'arriving');
    move({ lat: driver.lat, lng: driver.lng }, r.from, 6, () => {
      setStatus(r, 'arrived');
      later(r.id, 3500, () => {
        if (r.status === 'cancelled') return;
        setStatus(r, 'in_progress');
        move(r.from, r.to, 9, () => setStatus(r, 'completed'));
      });
    });
  });
}

function matchRide(r) {
  if (r.status !== 'searching') return;
  const realOnline = db.drivers
    .filter((d) => d.status === 'online' && socketsOf('driver', d.id).length)
    .sort((a, b) => haversineKm(a, r.from) - haversineKm(b, r.from));
  const tryDriver = (idx) => {
    if (r.status !== 'searching') return;
    if (idx >= realOnline.length) {
      // لا سائق حقيقي: محاكاة بأقرب سائق تجريبي من نفس الفئة أو أي فئة
      const sims = [...SIM_DRIVERS].sort((a, b) => haversineKm(a, r.from) - haversineKm(b, r.from));
      const sim = sims.find((d) => d.category === r.category) || sims[0];
      later(r.id, 2500, () => { if (r.status === 'searching') simulateRide(r, sim); });
      return;
    }
    const d = realOnline[idx];
    r.offeredTo = d.id;
    emitTo('driver', d.id, 'ride:offer', {
      ride: { ...r, pickupDistanceKm: Math.round(haversineKm(d, r.from) * 10) / 10 },
    });
    later(r.id, 20000, () => { if (r.status === 'searching' && r.offeredTo === d.id) tryDriver(idx + 1); });
  };
  tryDriver(0);
}

io.on('connection', (socket) => {
  socket.on('register', (p = {}) => {
    sockets.set(socket.id, { role: p.role, id: p.id, name: p.name });
    if (p.role === 'admin') socket.join('admins');
    if (p.role === 'driver' && p.id) {
      const d = db.drivers.find((x) => x.id === p.id);
      if (d && typeof p.lat === 'number') { d.lat = p.lat; d.lng = p.lng; }
    }
    socket.emit('drivers:nearby', nearbyDrivers());
  });

  socket.on('driver:online', (p = {}) => {
    const s = sockets.get(socket.id); if (!s) return;
    const d = db.drivers.find((x) => x.id === s.id); if (!d) return;
    d.status = 'online';
    if (typeof p.lat === 'number') { d.lat = p.lat; d.lng = p.lng; }
    saveDb(); broadcastNearby(); broadcastAdmin();
  });
  socket.on('driver:offline', () => {
    const s = sockets.get(socket.id); if (!s) return;
    const d = db.drivers.find((x) => x.id === s.id); if (!d) return;
    d.status = 'offline'; saveDb(); broadcastNearby(); broadcastAdmin();
  });
  socket.on('driver:location', (p = {}) => {
    const s = sockets.get(socket.id); if (!s || typeof p.lat !== 'number') return;
    const d = db.drivers.find((x) => x.id === s.id); if (!d) return;
    d.lat = p.lat; d.lng = p.lng;
    const active = db.rides.find((r) => r.driverId === d.id && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status));
    if (active) {
      if (active.driver) { active.driver.lat = p.lat; active.driver.lng = p.lng; }
      emitTo('passenger', active.passengerId, 'driver:location', { rideId: active.id, lat: p.lat, lng: p.lng });
    }
    broadcastNearby();
  });

  socket.on('ride:request', (p = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    if (!p.from || !p.to || typeof p.from.lat !== 'number' || typeof p.to.lat !== 'number') {
      return reply({ ok: false, error: 'حدّد نقطة الانطلاق والوجهة' });
    }
    const distanceKm = Number(p.distanceKm) || haversineKm(p.from, p.to) * 1.35;
    const durationMin = Number(p.durationMin) || Math.max(2, distanceKm / 32 * 60);
    const fare = calculateFare(db.pricing, {
      distanceKm, durationMin, category: p.category,
      intercity: Boolean(p.intercity), airport: Boolean(p.airport), couponPercent: couponPercent(p.coupon),
    });
    const scheduledAt = p.scheduledAt ? new Date(p.scheduledAt).getTime() : null;
    const r = {
      id: id('r'), passengerId: p.passengerId, passengerName: p.passengerName || 'راكب', phone: p.phone || '',
      driverId: null, driverName: null, driver: null,
      from: p.from, to: p.to, category: p.category || 'economy',
      payment: p.payment === 'wallet' ? 'wallet' : 'cash', coupon: p.coupon || null,
      distanceKm: fare.distanceKm, durationMin: fare.durationMin,
      total: fare.total, fare, commission: 0,
      status: scheduledAt && scheduledAt > Date.now() + 60000 ? 'scheduled' : 'searching',
      scheduledAt, rating: null, comment: '', messages: [], createdAt: Date.now(),
    };
    db.rides.push(r); saveDb(); pushRide(r);
    reply({ ok: true, ride: r });
    if (r.status === 'scheduled') {
      later(r.id, Math.min(scheduledAt - Date.now(), 86400000), () => {
        if (r.status === 'scheduled') { r.status = 'searching'; saveDb(); pushRide(r); matchRide(r); }
      });
    } else {
      matchRide(r);
    }
  });

  socket.on('ride:accept', (p = {}, ack) => {
    const reply = typeof ack === 'function' ? ack : () => {};
    const s = sockets.get(socket.id);
    const r = db.rides.find((x) => x.id === p.rideId);
    const d = s && db.drivers.find((x) => x.id === s.id);
    if (!r || !d || r.status !== 'searching') return reply({ ok: false, error: 'الرحلة لم تعد متاحة' });
    clearRideTimers(r.id);
    r.driverId = d.id; r.driverName = d.name;
    r.driver = { id: d.id, name: d.name, rating: d.rating, car: d.car, plate: d.plate, lat: d.lat, lng: d.lng, simulated: false };
    setStatus(r, 'accepted');
    reply({ ok: true, ride: r });
  });
  socket.on('ride:reject', (p = {}) => {
    const r = db.rides.find((x) => x.id === p.rideId);
    if (r && r.status === 'searching') { clearRideTimers(r.id); matchRide(r); }
  });
  socket.on('ride:status', (p = {}) => {
    const s = sockets.get(socket.id);
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || r.driverId !== s.id) return;
    if (['arriving', 'arrived', 'in_progress', 'completed'].includes(p.status)) setStatus(r, p.status);
  });
  socket.on('ride:cancel', (p = {}) => {
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || ['completed', 'cancelled'].includes(r.status)) return;
    clearRideTimers(r.id);
    setStatus(r, 'cancelled');
  });
  socket.on('ride:rate', (p = {}) => {
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r) return;
    r.rating = Math.min(5, Math.max(1, Number(p.stars) || 5));
    r.comment = String(p.comment || '').slice(0, 300);
    const d = db.drivers.find((x) => x.id === r.driverId);
    if (d) {
      const rated = db.rides.filter((x) => x.driverId === d.id && x.rating);
      d.rating = Math.round((rated.reduce((s, x) => s + x.rating, 0) / rated.length) * 10) / 10;
    }
    saveDb(); pushRide(r);
  });
  socket.on('chat', (p = {}) => {
    const s = sockets.get(socket.id);
    const r = db.rides.find((x) => x.id === p.rideId);
    if (!r || !s || !p.text) return;
    const msg = { rideId: r.id, from: s.name || (s.role === 'driver' ? 'السائق' : 'الراكب'), fromRole: s.role, text: String(p.text).slice(0, 500), at: Date.now() };
    r.messages.push(msg); saveDb();
    emitTo('passenger', r.passengerId, 'chat', msg);
    if (r.driverId) emitTo('driver', r.driverId, 'chat', msg);
  });

  socket.on('disconnect', () => {
    const s = sockets.get(socket.id);
    sockets.delete(socket.id);
    if (s && s.role === 'driver' && !socketsOf('driver', s.id).length) {
      const d = db.drivers.find((x) => x.id === s.id);
      if (d && d.status === 'online') { d.status = 'offline'; saveDb(); broadcastNearby(); broadcastAdmin(); }
    }
  });
});

/* حركة خفيفة للسائقين التجريبيين حتى لا تبدو المدينة فارغة */
setInterval(() => {
  for (const d of SIM_DRIVERS) {
    const busy = db.rides.some((r) => r.driverId === d.id && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(r.status));
    if (!busy) {
      d.lat += (Math.random() - 0.5) * 0.0016;
      d.lng += (Math.random() - 0.5) * 0.0016;
      d.lat = Math.min(33.45, Math.max(33.20, d.lat));
      d.lng = Math.min(44.50, Math.max(44.25, d.lng));
    }
  }
  broadcastNearby();
}, 6000);

if (require.main === module) {
  server.listen(PORT, () => console.log(`تكسي العراق يعمل على المنفذ ${PORT} — http://localhost:${PORT}`));
}
module.exports = { app, server, io, db, calculateFare, DEFAULT_PRICING, SIM_DRIVERS };
