'use strict';
/* اختبارات واقعية: أسعار + تدفق راكب/سائق حقيقيين + لوحة تحكم + بقاء البيانات بعد إعادة التشغيل */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');

const PORT = 3217;
const BASE = `http://localhost:${PORT}`;
const DB = path.join(os.tmpdir(), 'taxi-iraq-test-' + Date.now() + '.json');
let passed = 0, failed = 0;
function check(name, cond) {
  if (cond) { passed++; console.log('✓', name); }
  else { failed++; console.log('✗', name); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(p, opts = {}) {
  const res = await fetch(BASE + p, { headers: { 'Content-Type': 'application/json' }, ...opts });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
function startServer() {
  const proc = spawn('node', ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), DB_PATH: DB },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return proc;
}
async function waitHealth() {
  for (let i = 0; i < 40; i++) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch {}
    await sleep(300);
  }
  return false;
}
const waitEvent = (socket, event, pred = () => true, ms = 15000) => new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error('timeout ' + event)), ms);
  const h = (data) => { if (pred(data)) { clearTimeout(t); socket.off(event, h); resolve(data); } };
  socket.on(event, h);
});

async function main() {
  /* أسعار */
  const { calculateFare, DEFAULT_PRICING } = require('../server.js');
  const short = calculateFare(DEFAULT_PRICING, { distanceKm: 1, durationMin: 3, category: 'economy' });
  check('الحد الأدنى اقتصادي 2000', short.total >= 2000 && short.minApplied);
  check('الحد الأدنى سوبر 2500', calculateFare(DEFAULT_PRICING, { distanceKm: 1, durationMin: 3, category: 'super' }).total >= 2500);
  check('الحد الأدنى بلس 3000', calculateFare(DEFAULT_PRICING, { distanceKm: 1, durationMin: 3, category: 'plus' }).total >= 3000);
  const mid = calculateFare(DEFAULT_PRICING, { distanceKm: 10, durationMin: 25, category: 'economy' });
  check('رحلة 10كم سعر معقول ومقرّب 250', mid.total % 250 === 0 && mid.total >= 5000 && mid.total <= 9000);
  const inter = calculateFare(DEFAULT_PRICING, { distanceKm: 100, durationMin: 90, category: 'economy', intercity: true });
  check('بين المحافظات حد أدنى 18000', inter.total >= 18000);
  const airport = calculateFare(DEFAULT_PRICING, { distanceKm: 22, durationMin: 35, category: 'economy', airport: true });
  check('أجرة مطار 20000 تقريباً', airport.total >= 20000 && airport.total <= 22000);
  const coupon = calculateFare(DEFAULT_PRICING, { distanceKm: 10, durationMin: 25, category: 'economy', couponPercent: 20 });
  check('كوبون 20% يخفّض السعر', coupon.total < mid.total && coupon.discount > 0);
  check('بلس أغلى من اقتصادي', calculateFare(DEFAULT_PRICING, { distanceKm: 10, durationMin: 25, category: 'plus' }).total > mid.total);

  let proc = startServer();
  try {
    check('الخادم يعمل و/healthz يرد', await waitHealth());
    for (const p of ['/', '/driver.html', '/admin.html', '/manifest.webmanifest', '/sw.js', '/common.js', '/icons/icon-512.png']) {
      const r = await fetch(BASE + p);
      check('يُخدَم ' + p, r.status === 200);
    }
    const cfg = await api('/api/config');
    check('إعدادات الأسعار والكوبونات', cfg.data.pricing.categories.economy.min === 2000 && cfg.data.coupons.length >= 3);

    /* تسجيل راكب وسائق */
    const otp = await api('/api/auth/request-otp', { method: 'POST', body: JSON.stringify({ phone: '07701234567' }) });
    check('رمز تحقق تجريبي يصل', Boolean(otp.data.demoCode));
    const ver = await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ phone: '07701234567', code: otp.data.demoCode, name: 'علي الراكب' }) });
    check('تسجيل راكب وجلسة', ver.data.ok && ver.data.token && ver.data.user.wallet > 0);
    const passenger = ver.data.user;
    const drv = await api('/api/driver/login', { method: 'POST', body: JSON.stringify({ phone: '07807654321', name: 'سائق الاختبار', car: 'كيا سيراتو', plate: 'بغداد 12345', category: 'economy' }) });
    check('تسجيل سائق', drv.data.ok && drv.data.driver.id);
    const driver = drv.data.driver;

    /* اتصال عميلين منفصلين */
    const pSock = io(BASE, { transports: ['websocket'] });
    const dSock = io(BASE, { transports: ['websocket'] });
    const aSock = io(BASE, { transports: ['websocket'] });
    await Promise.all([pSock, dSock, aSock].map((s) => waitEvent(s, 'connect')));
    pSock.emit('register', { role: 'passenger', id: passenger.id, name: passenger.name });
    dSock.emit('register', { role: 'driver', id: driver.id, name: driver.name, lat: 33.315, lng: 44.370, category: 'economy' });
    aSock.emit('register', { role: 'admin', id: 'admin', name: 'الإدارة' });
    dSock.emit('driver:online', { lat: 33.315, lng: 44.370 });
    await sleep(400);

    const quote = await api('/api/quote', { method: 'POST', body: JSON.stringify({ distanceKm: 6.5, durationMin: 16, category: 'economy', coupon: 'AHLAN' }) });
    check('سعر ثابت من الخادم مع كوبون', quote.data.total > 0 && quote.data.discount > 0);

    const offerP = waitEvent(dSock, 'ride:offer');
    const ack = await new Promise((resolve) => pSock.emit('ride:request', {
      passengerId: passenger.id, passengerName: passenger.name, phone: passenger.phone,
      from: { lat: 33.313, lng: 44.385, name: 'الكرادة' }, to: { lat: 33.325, lng: 44.340, name: 'المنصور' },
      category: 'economy', payment: 'wallet', coupon: 'AHLAN', distanceKm: 6.5, durationMin: 16,
    }, resolve));
    check('طلب الرحلة قُبل من الخادم', ack.ok && ack.ride.status === 'searching' && ack.ride.total === quote.data.total);
    const rideId = ack.ride.id;

    const offer = await offerP;
    check('السائق الحقيقي استلم العرض أولاً', offer.ride.id === rideId && offer.ride.pickupDistanceKm >= 0);

    const acceptedP = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === 'accepted');
    const accAck = await new Promise((resolve) => dSock.emit('ride:accept', { rideId }, resolve));
    const accepted = await acceptedP;
    check('السائق قبل والراكب رأى بطاقته', accAck.ok && accepted.ride.driver.name === 'سائق الاختبار');

    /* تتبع حي + دردشة */
    const locP = waitEvent(pSock, 'driver:location', (d) => d.rideId === rideId);
    dSock.emit('driver:location', { lat: 33.314, lng: 44.380 });
    const loc = await locP;
    check('تتبع موقع السائق حياً عند الراكب', Math.abs(loc.lat - 33.314) < 0.001);

    const chatP = waitEvent(dSock, 'chat', (d) => d.rideId === rideId);
    pSock.emit('chat', { rideId, text: 'أنا بانتظارك عند المدخل' });
    check('دردشة راكب ← سائق', (await chatP).text.includes('بانتظارك'));
    const chat2P = waitEvent(pSock, 'chat', (d) => d.rideId === rideId && d.fromRole === 'driver');
    dSock.emit('chat', { rideId, text: 'واصل خلال دقائق' });
    check('دردشة سائق ← راكب', (await chat2P).text.includes('واصل'));

    /* مراحل الرحلة */
    for (const status of ['arriving', 'arrived', 'in_progress']) {
      const p = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === status);
      dSock.emit('ride:status', { rideId, status });
      await p;
      check('مرحلة ' + status + ' وصلت الراكب', true);
    }
    const walletBefore = passenger.wallet;
    const doneP = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === 'completed');
    dSock.emit('ride:status', { rideId, status: 'completed' });
    const done = await doneP;
    check('إتمام الرحلة وحساب العمولة', done.ride.commission === Math.round(done.ride.total * 0.15));

    pSock.emit('ride:rate', { rideId, stars: 5, comment: 'سائق محترم' });
    await sleep(400);

    const hist = await api('/api/me/history?userId=' + passenger.id);
    check('سجل الراكب فيه الرحلة والتقييم', hist.data.rides.some((r) => r.id === rideId && r.rating === 5));
    const dhist = await api('/api/driver/history?driverId=' + driver.id);
    check('أرباح السائق اليوم > 0', dhist.data.earnings.today > 0);

    const adminLogin = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: 'admin', password: 'admin123' }) });
    check('دخول لوحة التحكم', adminLogin.data.ok);
    const ov = await api('/api/admin/overview');
    check('لوحة التحكم ترى الرحلة والسائق الحقيقي', ov.data.rides.some((r) => r.id === rideId) && ov.data.drivers.some((d) => d.id === driver.id && !d.simulated));
    check('السائقون التجريبيون موسومون', ov.data.drivers.some((d) => d.simulated));

    /* ضبط سعر من الإدارة ينعكس فوراً */
    const newPricing = JSON.parse(JSON.stringify(ov.data.pricing));
    newPricing.surge = 1.5;
    await api('/api/admin/pricing', { method: 'POST', body: JSON.stringify({ pricing: newPricing }) });
    const q2 = await api('/api/quote', { method: 'POST', body: JSON.stringify({ distanceKm: 6.5, durationMin: 16, category: 'economy' }) });
    check('معامل الذروة من الإدارة ينعكس على السعر', q2.data.surge === 1.5 && q2.data.total > quote.data.total);
    newPricing.surge = 1;
    await api('/api/admin/pricing', { method: 'POST', body: JSON.stringify({ pricing: newPricing }) });

    const csv = await fetch(BASE + '/api/admin/export.csv');
    check('تصدير CSV', csv.status === 200 && (await csv.text()).includes(rideId));

    pSock.close(); dSock.close(); aSock.close();
    await sleep(700); // حفظ قاعدة البيانات

    /* إعادة تشغيل: البيانات تبقى */
    proc.kill('SIGTERM');
    await sleep(800);
    proc = startServer();
    check('الخادم عاد بعد إعادة التشغيل', await waitHealth());
    const hist2 = await api('/api/me/history?userId=' + passenger.id);
    check('الرحلات والحسابات بقيت بعد إعادة التشغيل', hist2.data.rides.some((r) => r.id === rideId && r.status === 'completed'));
    const ov2 = await api('/api/admin/overview');
    check('السائق والأسعار بقيا بعد إعادة التشغيل', ov2.data.drivers.some((d) => d.id === driver.id) && ov2.data.pricing.categories.economy.min === 2000);
    void walletBefore;
  } finally {
    proc.kill('SIGTERM');
    try { fs.unlinkSync(DB); } catch {}
  }
  console.log(`\n${passed} ناجح، ${failed} فاشل`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error('خطأ اختبار:', e); process.exit(1); });
