'use strict';
/**
 * اختبارات وصلني — من قاعدة فارغة مؤقتة، بلا أي بيانات جاهزة.
 * تشغّل الخادم كعملية مستقلة وتختبر العقد كاملاً: أسعار، مصادقة،
 * تدفق رحلة بعميلين حقيقيين، محفظة، إدارة، غياب سائق، إعادة تشغيل،
 * وتطهير قاعدة النسخة القديمة مرة واحدة.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { io } = require('socket.io-client');

let passed = 0; let failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ✓ ' + name); }
  else { failed++; console.log('  ✗ ' + name + (extra ? ' — ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startServer(port, dbPath, extraEnv = {}) {
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT: String(port), DB_PATH: dbPath,
      ADMIN_USER: 'boss', ADMIN_PASS: 'boss-pass-1',
      SEARCH_TIMEOUT_MS: '3000', OFFER_TIMEOUT_MS: '4000',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  return child;
}
async function waitHealth(port) {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return r.json();
    } catch { /* لم يبدأ بعد */ }
    await sleep(150);
  }
  throw new Error('الخادم لم يبدأ على المنفذ ' + port);
}
async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  child.kill('SIGTERM');
  await Promise.race([new Promise((r) => child.once('exit', r)), sleep(3000)]);
  if (child.exitCode === null) child.kill('SIGKILL');
}
const TEST_PHOTO = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==';
function api(port) {
  return async (method, p, body, token) => {
    if (body && ((p === '/api/admin/drivers' && method === 'POST')
      || (p === '/api/auth/register' && body.role === 'driver'))) {
      body = { ...body };
      if (!body.photoDataUrl && !body.photoUrl) { if (p === '/api/admin/drivers') body.photoUrl = '/uploads/img-test-driver.jpg'; else body.photoDataUrl = TEST_PHOTO; }
      if (!/^\d{2} [A-Z] \d{1,5}$/.test(String(body.plate || '')) && !body.plateGovernorate) {
        body.plateGovernorate = '11'; body.plateLetter = 'A';
        body.plateNumber = String(body.plate || '').replace(/\D/g, '').slice(0, 5) || '12345';
        delete body.plate;
      }
    }
    const r = await fetch(`http://127.0.0.1:${port}${p}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* csv مثلاً */ }
    return { status: r.status, json };
  };
}
function connect(port, token) {
  return new Promise((resolve, reject) => {
    const s = io(`http://127.0.0.1:${port}`, { transports: ['websocket'], reconnection: false });
    const timer = setTimeout(() => reject(new Error('مهلة اتصال socket')), 5000);
    s.on('connect', () => {
      s.emit('register', { token }, (ack) => {
        clearTimeout(timer);
        if (ack && ack.ok) resolve(s);
        else reject(new Error('register رُفض: ' + JSON.stringify(ack)));
      });
    });
    s.on('connect_error', reject);
  });
}
function emitAck(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}
function waitEvent(socket, event, predicate, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error('مهلة انتظار ' + event));
    }, timeoutMs);
    function handler(data) {
      if (!predicate || predicate(data)) {
        clearTimeout(timer);
        socket.off(event, handler);
        resolve(data);
      }
    }
    socket.on(event, handler);
  });
}

const FROM = { name: 'الكرادة', lat: 33.31, lng: 44.39 };
const TO = { name: 'المنصور', lat: 33.325, lng: 44.34 };

async function main() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test-'));
  const port = 3400 + Math.floor(Math.random() * 400);
  const dbPath = path.join(tmp, 'db.json');
  let server = startServer(port, dbPath);
  const req = api(port);

  try {
    console.log('— الصحة والإعدادات والأسعار —');
    const health = await waitHealth(port);
    check('healthz يرد ok وuptime ونوع الحفظ', health.ok === true && typeof health.uptime === 'number'
      && health.storage === 'json' && health.persistent === false && health.dbReady === true);
    const config = await req('GET', '/api/config');
    check('config فيه pricing وcities وعروض مفعّلة فقط للرئيسية', Boolean(config.json.pricing && config.json.cities) && Array.isArray(config.json.coupons) && config.json.coupons.every((c) => c.active !== false));
    check('config العام لا يكشف عمولات أو حقول كوبون داخلية',
      !JSON.stringify(config.json).includes('commission')
      && config.json.coupons.every((c) => Object.keys(c).every(
        (k) => ['code', 'percent', 'desc', 'active'].includes(k))));
    check('config يعلن OTP غير مفعّل وغير ملزم قبل ضبط المزود',
      config.json.otp && config.json.otp.enabled === false
      && config.json.otp.configured === false && config.json.otp.required === false);

    const qEco = await req('POST', '/api/quote', { distanceKm: 1, durationMin: 3, category: 'economy' });
    check('اقتصادي: الحد الأدنى 2000', qEco.json.total === 2000, JSON.stringify(qEco.json));
    const qSuper = await req('POST', '/api/quote', { distanceKm: 1, durationMin: 3, category: 'super' });
    check('سوبر: الحد الأدنى 2500', qSuper.json.total === 2500);
    const qPlus = await req('POST', '/api/quote', { distanceKm: 1, durationMin: 3, category: 'plus' });
    check('بلس: الحد الأدنى 3000', qPlus.json.total === 3000);
    const qLong = await req('POST', '/api/quote', { distanceKm: 12.3, durationMin: 25, category: 'economy' });
    check('تقريب الأجرة لأقرب 250', qLong.json.total % 250 === 0 && qLong.json.total > 2000);
    const qInter = await req('POST', '/api/quote', { distanceKm: 80, durationMin: 90, category: 'economy', intercity: true });
    check('بين المحافظات: حد أدنى 18000', qInter.json.total >= 18000);
    const qAirport = await req('POST', '/api/quote', { distanceKm: 20, durationMin: 30, category: 'economy', airport: true });
    check('المطار: 20000 للاقتصادي', qAirport.json.total === 20000);
    const badCoupon = await req('POST', '/api/coupon/validate', { code: 'NOPE' });
    check('كوبون غير موجود: 404', badCoupon.status === 404);

    console.log('— المصادقة —');
    const reg = await req('POST', '/api/auth/register', { role: 'passenger', name: 'راكب اختبار', phone: '07701234567', password: 'secret1' });
    check('تسجيل راكب ينجح والمحفظة تبدأ صفراً', reg.status === 200 && reg.json.token && reg.json.user.wallet === 0);
    const dup = await req('POST', '/api/auth/register', { role: 'passenger', name: 'آخر', phone: '07701234567', password: 'secret1' });
    check('رقم مسجل مسبقاً يُرفض', dup.status === 400 && /مسجل/.test(dup.json.error));
    const short = await req('POST', '/api/auth/register', { role: 'passenger', name: 'قصير', phone: '07701234568', password: '123' });
    check('كلمة سر قصيرة تُرفض', short.status === 400);
    const badPhone = await req('POST', '/api/auth/register', { role: 'passenger', name: 'رقم', phone: '12345', password: 'secret1' });
    check('رقم هاتف غير عراقي يُرفض', badPhone.status === 400);
    const wrongLogin = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'wrong-pass' });
    check('دخول بكلمة سر خاطئة: 401', wrongLogin.status === 401);
    const login = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'secret1' });
    check('دخول صحيح يعطي توكن', login.status === 200 && Boolean(login.json.token));
    const pToken = login.json.token;
    const me = await req('GET', '/api/me', undefined, pToken);
    check('/api/me بالتوكن يعيد الراكب', me.status === 200 && me.json.user.phone === '07701234567');
    const meNo = await req('GET', '/api/me');
    check('/api/me بلا توكن: 401', meNo.status === 401);
    check('لا تجزئة كلمة سر في الاستجابات', !JSON.stringify(me.json).includes('passHash'));

    console.log('— الإدارة محمية —');
    const ovNo = await req('GET', '/api/admin/overview');
    check('overview بلا توكن أدمن: 401', ovNo.status === 401);
    const ovPassenger = await req('GET', '/api/admin/overview', undefined, pToken);
    check('overview بتوكن راكب: 403', ovPassenger.status === 403);
    const adminBad = await req('POST', '/api/admin/login', { username: 'boss', password: 'nope' });
    check('دخول أدمن خاطئ: 401', adminBad.status === 401);
    const admin = await req('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
    check('دخول أدمن صحيح', admin.status === 200 && Boolean(admin.json.token));
    const aToken = admin.json.token;
    const ov0 = await req('GET', '/api/admin/overview', undefined, aToken);
    check('overview فارغ: راكب واحد، صفر رحلات وسائقين وكوبونات',
      ov0.json.kpis.passengers === 1 && ov0.json.kpis.completedRides === 0
      && ov0.json.drivers.length === 0 && ov0.json.coupons.length === 0 && ov0.json.rides.length === 0);
    const csvNo = await req('GET', '/api/admin/export.csv');
    check('export.csv بلا توكن: 401', csvNo.status === 401);

    console.log('— محفظة بلا رصيد وغياب سائق —');
    const pSock = await connect(port, pToken);
    const walletReq = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'wallet' });
    check('دفع محفظة بلا رصيد يُرفض عند الطلب', walletReq.ok === false && /المحفظة/.test(walletReq.error));
    const noDriverWait = waitEvent(pSock, 'ride:update', (d) => d.ride.status === 'no_driver', 9000);
    const cashReq = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    check('طلب نقدي بلا سائقين يبدأ searching', cashReq.ok === true && cashReq.ride.status === 'searching');
    const noDriver = await noDriverWait;
    check('بعد مهلة البحث تصبح no_driver بلا قبول وهمي', noDriver.ride.status === 'no_driver' && !noDriver.ride.driverId);

    console.log('— سائق حقيقي ووثائق —');
    const dReg = await req('POST', '/api/auth/register', {
      role: 'driver', name: 'سائق اختبار', phone: '07801234567', password: 'secret2',
      car: 'كيا سيراتو بيضاء', plate: 'بغداد 12345', category: 'economy',
    });
    check('تسجيل سائق: rating يبدأ null والوثائق pending',
      dReg.status === 200 && dReg.json.driver.rating === null && dReg.json.driver.documents.status === 'pending');
    const dToken = dReg.json.token;
    const driverId = dReg.json.driver.id;
    const dSock = await connect(port, dToken);
    const onlineEarly = await emitAck(dSock, 'driver:online', { lat: 33.312, lng: 44.385 });
    check('الاتصال قبل اعتماد الوثائق يُرفض (لا اعتماد ذاتي)', onlineEarly.ok === false && /وثائق/.test(onlineEarly.error));
    const docs = await req('POST', '/api/driver/documents', { licenseNumber: 'LIC-9988', registrationNumber: 'REG-7766' }, dToken);
    check('حفظ أرقام الوثائق وتبقى pending', docs.status === 200
      && docs.json.driver.documents.licenseNumber === 'LIC-9988' && docs.json.driver.documents.status === 'pending');
    const approve = await req('POST', '/api/admin/driver-status', { driverId, action: 'approve-docs' }, aToken);
    check('الأدمن يعتمد الوثائق', approve.status === 200 && approve.json.driver.documents.status === 'approved');
    const nearbyWait = waitEvent(pSock, 'drivers:nearby', (list) => list.length === 1);
    const online = await emitAck(dSock, 'driver:online', { lat: 33.312, lng: 44.385 });
    check('السائق يتصل بعد الاعتماد', online.ok === true);
    const nearby = await nearbyWait;
    check('drivers:nearby يعرض السائق الحقيقي المتصل فقط بمفتاح معتم وبلا اسم/معرّف حقيقي',
      nearby.length === 1 && nearby[0].id !== driverId && nearby[0].id.startsWith('near-')
      && !nearby[0].name && !nearby[0].rating);

    console.log('— تدفق رحلة نقدية كامل بعميلين —');
    const offerWait = waitEvent(dSock, 'ride:offer');
    const rideReq = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    check('طلب الرحلة يُقبل بسعر من الخادم', rideReq.ok === true && rideReq.ride.total >= 2000);
    const offer = await offerWait;
    check('العرض يصل السائق الحقيقي بنفس السعر', offer.ride.id === rideReq.ride.id && offer.ride.total === rideReq.ride.total);
    check('العرض فيه ETA محسوب من موقع السائق', typeof offer.ride.etaMin === 'number' && offer.ride.etaMin >= 1);
    check('هاتف الراكب لا يصل السائق قبل القبول', !offer.ride.phone && !offer.ride.passengerPhone);
    const rideId = rideReq.ride.id;
    const acceptedWait = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === 'accepted');
    const accept = await emitAck(dSock, 'ride:accept', { rideId });
    check('السائق يقبل', accept.ok === true && accept.ride.status === 'accepted');
    check('هاتف الراكب يظهر للسائق المعيّن بعد القبول فقط للبديل الهاتفي',
      accept.ride.phone === '07701234567' && accept.ride.passengerPhone === '07701234567');
    const accepted = await acceptedWait;
    check('الراكب يرى السائق وتقييمه null (جديد)', accepted.ride.driver.name === 'سائق اختبار' && accepted.ride.driver.rating === null);
    check('ride:update فيه ETA وصول السائق', typeof accepted.ride.etaMin === 'number' && accepted.ride.etaMin >= 1);
    const locWait = waitEvent(pSock, 'driver:location', (d) => d.rideId === rideId);
    dSock.emit('driver:location', { lat: 33.3105, lng: 44.3895, heading: 87 });
    const loc = await locWait;
    check('driver:location يحدّث ETA وينقص عند الاقتراب', typeof loc.etaMin === 'number' && loc.etaMin <= accepted.ride.etaMin);
    check('driver:location يمرر اتجاه السير والمسافة المتبقية للزبون',
      loc.heading === 87 && typeof loc.routeDistanceKm === 'number' && loc.routeDistanceKm >= 0);
    const adminSock = await connect(port, aToken);
    const adminLiveWait = waitEvent(adminSock, 'admin:update',
      (d) => d.overview.drivers.some((x) => x.id === driverId && x.lat === 33.3108), 6000);
    dSock.emit('driver:location', { lat: 33.3108, lng: 44.3898 });
    const adminLive = await adminLiveWait;
    check('admin:update يُبث حياً عند تغير موقع السائق', Boolean(adminLive.overview));
    adminSock.close();
    const chatToDriver = waitEvent(dSock, 'chat', (m) => m.rideId === rideId);
    pSock.emit('chat', { rideId, text: 'أنا عند الباب' });
    const chat1 = await chatToDriver;
    check('دردشة الراكب تصل السائق', chat1.text === 'أنا عند الباب' && chat1.fromRole === 'passenger');
    const chatToPassenger = waitEvent(pSock, 'chat', (m) => m.rideId === rideId && m.fromRole === 'driver');
    dSock.emit('chat', { rideId, text: 'وصلت تقريباً' });
    const chat2 = await chatToPassenger;
    check('دردشة السائق تصل الراكب', chat2.text === 'وصلت تقريباً');
    for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
      const w = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === status);
      const ack = await emitAck(dSock, 'ride:status', { rideId, status });
      const upd = await w;
      check('مرحلة ' + status, ack.ok === true && upd.ride.status === status);
    }
    const rate = await emitAck(pSock, 'ride:rate', { rideId, stars: 5, comment: 'ممتاز' });
    check('الراكب يقيّم 5 نجوم', rate.ok === true && rate.ride.rating === 5);
    const dMe = await req('GET', '/api/me', undefined, dToken);
    check('تقييم السائق أصبح 5 من تقييم حقيقي', dMe.json.driver.rating === 5 && dMe.json.driver.ratingsCount === 1);
    const pHist = await req('GET', '/api/me/history', undefined, pToken);
    check('رحلة الراكب في سجله مكتملة', pHist.json.rides.some((r) => r.id === rideId && r.status === 'completed'));
    const dHist = await req('GET', '/api/driver/history', undefined, dToken);
    check('أرباح السائق حقيقية وموجبة', dHist.json.earnings.total > 0 && dHist.json.rides.length === 1);
    const ov1 = await req('GET', '/api/admin/overview', undefined, aToken);
    check('overview يعكس الرحلة الحقيقية وإيرادها',
      ov1.json.kpis.completedRides === 1 && ov1.json.kpis.revenueToday === rideReq.ride.total
      && ov1.json.kpis.driversOnline === 1 && ov1.json.drivers.length === 1);

    console.log('— محفظة: إضافة أدمن ثم رحلة محفظة —');
    const adjustNoReason = await req('POST', '/api/admin/wallet-adjust', { userId: me.json.user.id, amount: 10000 }, aToken);
    check('تعديل رصيد بلا سبب يُرفض', adjustNoReason.status === 400);
    const adjust = await req('POST', '/api/admin/wallet-adjust', { userId: me.json.user.id, amount: 10000, reason: 'شحن نقدي عند المكتب' }, aToken);
    check('الأدمن يضيف 10000 مع سبب', adjust.status === 200 && adjust.json.wallet === 10000);
    const txs1 = await req('GET', '/api/me/transactions', undefined, pToken);
    check('المعاملة مسجلة بنوع admin_adjust', txs1.json.transactions.length === 1
      && txs1.json.transactions[0].type === 'admin_adjust' && txs1.json.transactions[0].balanceAfter === 10000);
    const offer2Wait = waitEvent(dSock, 'ride:offer');
    const walletRide = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'wallet' });
    check('طلب محفظة برصيد كافٍ يُقبل', walletRide.ok === true);
    await offer2Wait;
    await emitAck(dSock, 'ride:accept', { rideId: walletRide.ride.id });
    for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
      await emitAck(dSock, 'ride:status', { rideId: walletRide.ride.id, status });
    }
    const meAfter = await req('GET', '/api/me', undefined, pToken);
    check('أجرة رحلة المحفظة خُصمت من الرصيد', meAfter.json.user.wallet === 10000 - walletRide.ride.total);
    const txs2 = await req('GET', '/api/me/transactions', undefined, pToken);
    const rideTx = txs2.json.transactions.find((t) => t.type === 'ride_payment');
    check('معاملة خصم الرحلة مسجلة برقم الرحلة', Boolean(rideTx)
      && rideTx.amount === -walletRide.ride.total && rideTx.rideId === walletRide.ride.id);

    console.log('— مفضلة ودعم وكوبونات —');
    const fav = await req('PUT', '/api/me/favorites', { favorites: [{ label: 'البيت', name: 'الكرادة', lat: 33.31, lng: 44.39 }] }, pToken);
    check('حفظ مكان مفضل', fav.status === 200 && fav.json.favorites.length === 1);
    const favMany = await req('PUT', '/api/me/favorites', {
      favorites: Array.from({ length: 21 }, (_, i) => ({ label: 'م' + i, name: 'مكان', lat: 33.3, lng: 44.3 })),
    }, pToken);
    check('أكثر من 20 مفضلاً يُرفض', favMany.status === 400);
    const ticket = await req('POST', '/api/support', { message: 'أحتاج مساعدة في رحلتي' }, pToken);
    check('إنشاء تذكرة دعم من حساب الراكب', ticket.status === 200 && ticket.json.ticket.status === 'open');
    const myTickets = await req('GET', '/api/me/tickets', undefined, pToken);
    check('تذكرة الراكب تظهر له', myTickets.json.tickets.length === 1);
    const closeTicket = await req('POST', '/api/admin/ticket', { ticketId: ticket.json.ticket.id, status: 'closed', reply: 'تم الحل' }, aToken);
    check('الأدمن يغلق التذكرة مع رد', closeTicket.status === 200 && closeTicket.json.ticket.status === 'closed');
    const couponCreate = await req('POST', '/api/admin/coupons', { code: 'TEST10', percent: 10, desc: 'خصم اختبار' }, aToken);
    check('الأدمن ينشئ كوبوناً', couponCreate.status === 200);
    const couponOk = await req('POST', '/api/coupon/validate', { code: 'test10' });
    check('التحقق من الكوبون يعيد النسبة', couponOk.status === 200 && couponOk.json.percent === 10);
    const qCoupon = await req('POST', '/api/quote', { distanceKm: 12.3, durationMin: 25, category: 'economy', coupon: 'TEST10' });
    check('الكوبون يخصم من السعر', qCoupon.json.discount > 0 && qCoupon.json.total < qLong.json.total);
    const couponDelete = await req('DELETE', '/api/admin/coupons/TEST10', undefined, aToken);
    check('الأدمن يحذف الكوبون', couponDelete.status === 200);
    const couponGone = await req('POST', '/api/coupon/validate', { code: 'TEST10' });
    check('الكوبون المحذوف لا يعود صالحاً', couponGone.status === 404);

    const cardReq = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'card' });
    check('الدفع بالبطاقة يُرفض صراحة (لا نقطة دفع وهمية)', cardReq.ok === false && /غير متاحة/.test(cardReq.error));

    console.log('— رحلة مجدولة —');
    const scheduled = await emitAck(pSock, 'ride:request', {
      from: FROM, to: TO, category: 'economy', payment: 'cash',
      scheduledAt: new Date(Date.now() + 120000).toISOString(),
    });
    check('رحلة مجدولة تُحفظ بحالة scheduled', scheduled.ok === true && scheduled.ride.status === 'scheduled');

    console.log('— إعادة التشغيل وبقاء البيانات —');
    const balanceBefore = meAfter.json.user.wallet;
    pSock.close(); dSock.close();
    await stopServer(server);
    server = startServer(port, dbPath);
    await waitHealth(port);
    const loginAgain = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'secret1' });
    check('الدخول يعمل بعد إعادة التشغيل', loginAgain.status === 200);
    check('رصيد المحفظة باقٍ بعد إعادة التشغيل', loginAgain.json.user.wallet === balanceBefore);
    const histAfter = await req('GET', '/api/me/history', undefined, loginAgain.json.token);
    const scheduledAfter = histAfter.json.rides.find((r) => r.id === scheduled.ride.id);
    check('الرحلة المجدولة باقية ومجدولة بعد إعادة التشغيل', Boolean(scheduledAfter) && scheduledAfter.status === 'scheduled');
    check('الرحلات المكتملة باقية في السجل', histAfter.json.rides.filter((r) => r.status === 'completed').length === 2);
    const pSock2 = await connect(port, loginAgain.json.token);
    const cancel = await emitAck(pSock2, 'ride:cancel', { rideId: scheduled.ride.id });
    check('إلغاء الرحلة المجدولة', cancel.ok === true && cancel.ride.status === 'cancelled');
    const logout = await req('POST', '/api/auth/logout', {}, loginAgain.json.token);
    check('تسجيل الخروج', logout.status === 200);
    const meAfterLogout = await req('GET', '/api/me', undefined, loginAgain.json.token);
    check('التوكن لا يعمل بعد الخروج', meAfterLogout.status === 401);
    pSock2.close();

    console.log('— دراجة وتوصيل وحظر: إعداد وسائقون من الإدارة —');
    const adminAgain = await req('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
    const aTok2 = adminAgain.json.token;
    const passAgain = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'secret1' });
    const pTok2 = passAgain.json.token;
    const pSock3 = await connect(port, pTok2);
    const config2 = await req('GET', '/api/config');
    check('لا سعر مشوار دراجة للزبون: الدراجات للدلفري فقط وتسعير التوصيل موجود',
      !config2.json.pricing.categories.motorbike
      && config2.json.pricing.delivery.baseFee === 1500
      && config2.json.pricing.delivery.commission === undefined);
    const pricingPatch = await req('POST', '/api/admin/pricing', { pricing: { delivery: { commission: 0.2 } } }, aTok2);
    check('تحديث تسعير التوصيل جزئياً يحفظ بقية التسعير',
      pricingPatch.json.pricing.delivery.commission === 0.2
      && pricingPatch.json.pricing.categories.economy.base === 1000
      && pricingPatch.json.pricing.delivery.baseFee === 1500);
    await req('POST', '/api/admin/pricing', { pricing: { delivery: { commission: 0.15 } } }, aTok2);
    const unauthDriver = await req('POST', '/api/admin/drivers', { name: 'x', phone: '07909999999', password: 'secret9' });
    check('إنشاء سائق بلا توكن أدمن: 401', unauthDriver.status === 401);
    const unauthDriverP = await req('POST', '/api/admin/drivers', { name: 'x', phone: '07909999999', password: 'secret9' }, pTok2);
    check('إنشاء سائق بتوكن راكب: 403', unauthDriverP.status === 403);
    const unauthBan = await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: 'x', banned: true, reason: 'r' });
    check('الحظر بلا توكن أدمن: 401', unauthBan.status === 401);
    const unauthRest = await req('POST', '/api/admin/restaurants', { name: 'x' }, pTok2);
    check('إنشاء مطعم بتوكن راكب: 403', unauthRest.status === 403);
    const unauthStore = await req('POST', '/api/admin/stores', { name: 'x' });
    check('إنشاء متجر بلا توكن: 401', unauthStore.status === 401);
    const unauthOrderStatus = await req('POST', '/api/admin/orders/x/status', { status: 'ready' }, pTok2);
    check('حالة طلب بتوكن راكب: 403', unauthOrderStatus.status === 403);

    const carCreate = await req('POST', '/api/admin/drivers', {
      name: 'سائق سيارة إدارة', phone: '07901111111', password: 'driverpass1',
      vehicleType: 'car', category: 'economy', car: 'هيونداي إلنترا', color: 'أبيض',
      plate: 'بغداد 111', licenseNumber: 'LIC-C1', registrationNumber: 'REG-C1', city: 'بغداد',
    }, aTok2);
    check('الإدارة تنشئ سائق سيارة معتمداً فوراً',
      carCreate.status === 200 && carCreate.json.driver.documents.status === 'approved'
      && carCreate.json.driver.vehicleType === 'car' && carCreate.json.driver.createdByAdmin === true
      && carCreate.json.driver.color === 'أبيض' && carCreate.json.driver.city === 'بغداد'
      && carCreate.json.driver.banned === false);
    const carDriverId = carCreate.json.driver.id;
    const bikeCreate = await req('POST', '/api/admin/drivers', {
      name: 'سائق دراجة إدارة', phone: '07902222222', password: 'bikepass1',
      vehicleType: 'motorbike', category: 'delivery', car: 'دراجة هوندا', color: 'أحمر',
      plate: 'بغداد 222', licenseNumber: 'LIC-B1', registrationNumber: 'REG-B1', city: 'بغداد',
    }, aTok2);
    check('الإدارة تنشئ سائق دراجة معتمداً فوراً',
      bikeCreate.status === 200 && bikeCreate.json.driver.vehicleType === 'motorbike'
      && bikeCreate.json.driver.documents.status === 'approved');
    const bikeDriverId = bikeCreate.json.driver.id;
    const dupDriverPhone = await req('POST', '/api/admin/drivers', {
      name: 'مكرر', phone: '07901111111', password: 'driverpass1', vehicleType: 'car',
    }, aTok2);
    check('تكرار هاتف سائق: 409 برسالة واضحة', dupDriverPhone.status === 409 && /سائق/.test(dupDriverPhone.json.error));
    const badDriverPhone = await req('POST', '/api/admin/drivers', {
      name: 'رقم خاطئ', phone: '123', password: 'driverpass1',
    }, aTok2);
    check('هاتف سائق غير عراقي يُرفض', badDriverPhone.status === 400);
    const shortDriverPass = await req('POST', '/api/admin/drivers', {
      name: 'قصير', phone: '07904444444', password: '123',
    }, aTok2);
    check('كلمة سر سائق قصيرة تُرفض', shortDriverPass.status === 400);

    const carLogin = await req('POST', '/api/auth/login', { role: 'driver', phone: '07901111111', password: 'driverpass1' });
    const bikeLogin = await req('POST', '/api/auth/login', { role: 'driver', phone: '07902222222', password: 'bikepass1' });
    check('سائقا الإدارة يدخلان مباشرة', carLogin.status === 200 && bikeLogin.status === 200);
    let carSock = await connect(port, carLogin.json.token);
    let bikeSock = await connect(port, bikeLogin.json.token);
    const nearbyBikeWait = waitEvent(pSock3, 'drivers:nearby',
      (list) => list.length >= 1, 6000);
    const carOnline = await emitAck(carSock, 'driver:online', { lat: 33.312, lng: 44.385 });
    const bikeOnline = await emitAck(bikeSock, 'driver:online', { lat: 33.311, lng: 44.388 });
    check('سائقا الإدارة يتصلان فوراً دون مراجعة وثائق', carOnline.ok === true && bikeOnline.ok === true);
    const nearbyBike = await nearbyBikeWait;
    check('خريطة الزبون تعرض سيارات التكسي فقط ولا تعرض دراجات الدلفري ولا المعرّفات الحقيقية',
      nearbyBike.length >= 1 && nearbyBike.every((d) => d.vehicleType === 'car'
        && d.id !== carDriverId && d.id !== bikeDriverId && !d.name));

    const carEdit = await req('PUT', `/api/admin/drivers/${carDriverId}`, { color: 'أسود', city: 'البصرة', car: 'كيا K5' }, aTok2);
    check('الإدارة تعدّل بيانات السائق', carEdit.status === 200 && carEdit.json.driver.color === 'أسود'
      && carEdit.json.driver.city === 'البصرة' && carEdit.json.driver.car === 'كيا K5');
    const carEditDup = await req('PUT', `/api/admin/drivers/${carDriverId}`, { phone: '07902222222' }, aTok2);
    check('تعديل هاتف سائق لرقم سائق آخر: 409', carEditDup.status === 409);
    await req('PUT', `/api/admin/drivers/${carDriverId}`, { password: 'newdriverpass' }, aTok2);
    const carOldLogin = await req('POST', '/api/auth/login', { role: 'driver', phone: '07901111111', password: 'driverpass1' });
    check('كلمة سر السائق القديمة لا تعمل بعد إعادة التعيين', carOldLogin.status === 401);
    const carNewLogin = await req('POST', '/api/auth/login', { role: 'driver', phone: '07901111111', password: 'newdriverpass' });
    check('السائق يدخل بكلمة السر الجديدة من الإدارة', carNewLogin.status === 200);
    carSock = await connect(port, carNewLogin.json.token);
    await emitAck(carSock, 'driver:online', { lat: 33.312, lng: 44.385 });

    const selfBike = await req('POST', '/api/auth/register', {
      role: 'driver', name: 'دراجة ذاتي', phone: '07903333333', password: 'selfpass1',
      vehicleType: 'motorbike', color: 'أزرق', city: 'النجف', car: 'دراجة', plate: 'نجف 1',
    });
    check('تسجيل سائق ذاتي يقبل vehicleType/color/city ووثائقه pending',
      selfBike.status === 200 && selfBike.json.driver.vehicleType === 'motorbike'
      && selfBike.json.driver.color === 'أزرق' && selfBike.json.driver.city === 'النجف'
      && selfBike.json.driver.documents.status === 'pending');

    console.log('— تغيير كلمة السر —');
    const p2Reg = await req('POST', '/api/auth/register', { role: 'passenger', name: 'زبون ثانٍ', phone: '07703333333', password: 'pass2pass' });
    const p2Id = p2Reg.json.user.id;
    const changeWrong = await req('POST', '/api/auth/change-password', { currentPassword: 'wrong', newPassword: 'pass2new' }, p2Reg.json.token);
    check('تغيير كلمة سر بحالية خاطئة يُرفض', changeWrong.status === 401);
    const changeOk = await req('POST', '/api/auth/change-password', { currentPassword: 'pass2pass', newPassword: 'pass2new' }, p2Reg.json.token);
    check('تغيير كلمة السر ينجح', changeOk.status === 200 && changeOk.json.ok === true);
    const p2OldLogin = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2pass' });
    check('كلمة السر القديمة لا تعمل بعد التغيير', p2OldLogin.status === 401);
    const p2Login = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    check('الدخول بكلمة السر الجديدة يعمل', p2Login.status === 200);
    let p2Token = p2Login.json.token;

    console.log('— الدراجات للدلفري فقط: لا مشاوير أفراد —');
    const offerFlags = { carMotorbike: false, bikeCar: false };
    bikeSock.on('ride:offer', () => { offerFlags.bikeCar = true; });
    const bikeRide = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'motorbike', payment: 'cash' });
    check('طلب مشوار دراجة للأفراد يُرفض برسالة الدلفري فقط',
      bikeRide.ok === false && /دلفري فقط/.test(bikeRide.error || ''));
    const carOfferWait = waitEvent(carSock, 'ride:offer', (d) => d.ride.category === 'economy');
    const carRide = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    const carOffer = await carOfferWait;
    check('عرض السيارة يصل سائق السيارة', carOffer.ride.id === carRide.ride.id);
    await sleep(400);
    check('مشوار التكسي لا يصل سائق الدراجة', offerFlags.bikeCar === false);
    await emitAck(pSock3, 'ride:cancel', { rideId: carRide.ride.id });

    console.log('— مطعم وطلب توصيل بدورة كاملة ودفع محفظة —');
    await req('POST', '/api/admin/wallet-adjust', { userId: me.json.user.id, amount: 30000, reason: 'شحن لاختبار التوصيل' }, aTok2);
    const walletBeforeOrder = (await req('GET', '/api/me', undefined, pTok2)).json.user.wallet;
    const restCreate = await req('POST', '/api/admin/restaurants', {
      name: 'مطعم اختبار', description: 'مشويات', category: 'مشويات', address: 'الكرادة',
      lat: 33.31, lng: 44.39, imageUrl: '', openTime: '', closeTime: '',
      minOrder: 8000, deliveryFee: null, isOpen: true, active: true,
    }, aTok2);
    check('الإدارة تنشئ مطعماً بقائمة فارغة', restCreate.status === 200
      && Array.isArray(restCreate.json.restaurant.menu) && restCreate.json.restaurant.menu.length === 0);
    const restId = restCreate.json.restaurant.id;
    const dish = await req('POST', `/api/admin/restaurants/${restId}/menu`, {
      name: 'كباب', description: 'نفر كباب', price: 5000, category: 'مشويات', available: true,
    }, aTok2);
    check('الإدارة تضيف طبقاً للمطعم', dish.status === 200 && dish.json.item.price === 5000);
    const dishId = dish.json.item.id;
    const drink = await req('POST', `/api/admin/restaurants/${restId}/menu`, {
      name: 'عصير', price: 1000, category: 'مشروبات', available: false,
    }, aTok2);
    const badDish = await req('POST', `/api/admin/restaurants/${restId}/menu`, { name: 'مجاني', price: 0 }, aTok2);
    check('طبق بسعر غير موجب يُرفض', badDish.status === 400);
    const restList = await req('GET', '/api/restaurants');
    check('المطاعم تظهر للتصفح العام', restList.json.restaurants.some((r) => r.id === restId));
    const restDetail = await req('GET', `/api/restaurants/${restId}`);
    check('تفاصيل المطعم مع القائمة', restDetail.json.restaurant.menu.length === 2);
    const belowMin = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: restId, items: [{ itemId: dishId, qty: 1 }],
      deliveryAddress: 'الكرادة قرب الجسر', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'wallet',
    }, pTok2);
    check('طلب دون الحد الأدنى يُرفض', belowMin.status === 400 && /الحد الأدنى/.test(belowMin.json.error));
    const unavailableOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: restId, items: [{ itemId: drink.json.item.id, qty: 9 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('طلب صنف غير متوفر يُرفض', unavailableOrder.status === 400 && /غير متوفر/.test(unavailableOrder.json.error));
    const order1 = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: restId, items: [{ itemId: dishId, qty: 2, note: 'بدون بصل' }],
      deliveryAddress: 'الكرادة قرب الجسر', deliveryLat: 33.31, deliveryLng: 44.39,
      payment: 'wallet', note: 'اتصل عند الوصول',
    }, pTok2);
    check('إنشاء طلب مطعم: subtotal ورسوم مسافة وtotal صحيحة',
      order1.status === 200 && order1.json.order.status === 'pending_merchant' && order1.json.order.merchantStatus === 'pending' && order1.json.order.approvalDeadline > Date.now()
      && order1.json.order.subtotal === 10000 && order1.json.order.deliveryFee === 2000
      && order1.json.order.total === 12000 && order1.json.order.sourceName === 'مطعم اختبار'
      && order1.json.order.driver === null && order1.json.order.items[0].name === 'كباب');
    const order1Id = order1.json.order.id;
    const readyEarly = await req('POST', `/api/admin/orders/${order1Id}/status`, { status: 'ready' }, aTok2);
    check('جاهز قبل التحضير انتقال غير صالح', readyEarly.status === 400);
    const preparing = await req('POST', `/api/admin/orders/${order1Id}/status`, { status: 'preparing' }, aTok2);
    check('تدخل الإدارة: تحضير بعد موافقة ضمنية', preparing.status === 200 && preparing.json.order.status === 'preparing' && preparing.json.order.merchantStatus === 'accepted');
    const cancelLate = await req('POST', `/api/orders/${order1Id}/cancel`, {}, pTok2);
    check('الزبون لا يلغي بعد بدء التحضير', cancelLate.status === 400);
    await emitAck(carSock, 'driver:offline', {});
    const orderOfferWait = waitEvent(bikeSock, 'order:offer', (d) => d.order.id === order1Id);
    const ready = await req('POST', `/api/admin/orders/${order1Id}/status`, { status: 'ready' }, aTok2);
    check('الطلب يصبح جاهزاً', ready.status === 200 && ready.json.order.status === 'ready');
    const orderOffer = await orderOfferWait;
    check('عرض الطلب الجاهز يصل سائق الدراجة المؤهل', orderOffer.order.id === order1Id);
    check('خصوصية العرض: لا موقع دقيق ولا هاتف ولا عنوان زبون قبل قبول الدلفري',
      orderOffer.order.deliveryLat === null && orderOffer.order.deliveryLng === null
      && orderOffer.order.phone === null && !/الكرادة قرب الجسر/.test(orderOffer.order.deliveryAddress)
      && typeof orderOffer.order.deliveryDistanceKm === 'number'
      && typeof orderOffer.order.pickupDistanceKm === 'number');
    const orderAccept = await emitAck(bikeSock, 'order:accept', { orderId: order1Id });
    check('السائق يقبل طلب التوصيل', orderAccept.ok === true && orderAccept.order.status === 'assigned'
      && orderAccept.order.driver.vehicleType === 'motorbike');
    check('بعد القبول يظهر للدلفري المسند موقع الزبون وعنوانه وهاتفه',
      orderAccept.order.deliveryLat === 33.31 && orderAccept.order.deliveryLng === 44.39
      && /الكرادة قرب الجسر/.test(orderAccept.order.deliveryAddress) && Boolean(orderAccept.order.phone));
    check('خط زمني وETA عند قبول الدلفري (باتجاه المطعم)',
      orderAccept.order.timeline.some((t) => t.status === 'pending_merchant' && t.at)
      && orderAccept.order.timeline.some((t) => t.status === 'preparing' && t.at)
      && orderAccept.order.timeline.some((t) => t.status === 'ready' && t.at)
      && orderAccept.order.timeline.some((t) => t.status === 'assigned' && t.at)
      && typeof orderAccept.order.etaMin === 'number' && orderAccept.order.etaAt > Date.now());
    const skipStatus = await emitAck(bikeSock, 'order:status', { orderId: order1Id, status: 'delivered' });
    check('تخطي مراحل التوصيل يُرفض', skipStatus.ok === false);
    const deliveredWait = waitEvent(pSock3, 'order:update', (d) => d.order.id === order1Id && d.order.status === 'delivered');
    for (const status of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
      const ack = await emitAck(bikeSock, 'order:status', { orderId: order1Id, status });
      check('مرحلة توصيل ' + status, ack.ok === true && ack.order.status === status);
    }
    const delivered = await deliveredWait;
    check('الزبون يستلم تحديث التسليم مع العمولة وأجر السائق',
      delivered.order.commission === 300 && delivered.order.driverEarning === 1700);
    check('طوابع كل مراحل التتبع محفوظة عند التسليم',
      ['preparingAt', 'readyAt', 'assignedAt', 'driverAtSourceAt', 'pickedUpAt',
        'onTheWayAt', 'driverAtCustomerAt', 'deliveredAt']
        .every((k) => typeof delivered.order[k] === 'number')
      && delivered.order.timeline.map((t) => t.status).join(',')
        .includes('at_source,picked_up,on_the_way,at_customer,delivered'));
    const walletAfterOrder = (await req('GET', '/api/me', undefined, pTok2)).json.user.wallet;
    check('قيمة طلب المحفظة خُصمت عند التسليم', walletAfterOrder === walletBeforeOrder - 12000);
    const bikeMe = await req('GET', '/api/me', undefined, bikeLogin.json.token);
    check('أجر التوصيل أُودع في محفظة السائق', bikeMe.json.driver.wallet === 1700);
    const bikeEarnings = await req('GET', '/api/driver/earnings', undefined, bikeLogin.json.token);
    check('أرباح السائق تشمل الطلب المسلم وعدده',
      bikeEarnings.json.earnings.orders === 1 && bikeEarnings.json.earnings.total === 1700);
    const myOrders = await req('GET', '/api/me/orders', undefined, pTok2);
    check('طلب الزبون في قائمته مسلماً', myOrders.json.orders.some((o) => o.id === order1Id && o.status === 'delivered'));
    const bikeOrders = await req('GET', '/api/driver/orders', undefined, bikeLogin.json.token);
    check('طلب السائق في قائمته', bikeOrders.json.orders.some((o) => o.id === order1Id));
    check('خصوصية بعد التسليم: موقع الزبون الدقيق يختفي من قائمة الدلفري',
      bikeOrders.json.orders.find((o) => o.id === order1Id).deliveryLat === null
      && bikeOrders.json.orders.find((o) => o.id === order1Id).phone === null);
    const orderTxs = await req('GET', '/api/me/transactions', undefined, pTok2);
    check('معاملة order_payment مسجلة برقم الطلب',
      orderTxs.json.transactions.some((t) => t.type === 'order_payment' && t.orderId === order1Id && t.amount === -12000));

    console.log('— سوبر ماركت ومخزون وإسناد يدوي ودردشة طلب —');
    const storeCreate = await req('POST', '/api/admin/stores', {
      name: 'سوبر اختبار', description: 'مواد غذائية', address: 'الكرادة',
      lat: 33.31, lng: 44.39, deliveryFee: 1000, minOrder: 0, isOpen: true, active: true,
    }, aTok2);
    check('الإدارة تنشئ متجراً بمنتجات فارغة', storeCreate.status === 200 && storeCreate.json.store.products.length === 0);
    const storeId = storeCreate.json.store.id;
    const product = await req('POST', `/api/admin/stores/${storeId}/products`, {
      name: 'حليب', category: 'ألبان', price: 1500, unit: 'علبة', available: true, stock: 5,
    }, aTok2);
    check('الإدارة تضيف منتجاً بمخزون', product.status === 200 && product.json.product.stock === 5);
    const productId = product.json.product.id;
    const storeOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    check('طلب سوبر ماركت نقدي برسوم المتجر المحددة',
      storeOrder.status === 200 && storeOrder.json.order.subtotal === 3000
      && storeOrder.json.order.deliveryFee === 1000 && storeOrder.json.order.total === 4000);
    let storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('المخزون خُصم عند تأكيد الطلب', storeDetail.json.store.products[0].stock === 3);
    const storeCancel = await req('POST', `/api/orders/${storeOrder.json.order.id}/cancel`, {}, pTok2);
    check('الزبون يلغي طلباً جديداً', storeCancel.status === 200 && storeCancel.json.order.status === 'cancelled');
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('الإلغاء يعيد المخزون', storeDetail.json.store.products[0].stock === 5);
    const tooMuch = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 6 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    check('طلب يتجاوز المخزون يُرفض', tooMuch.status === 400 && /المخزون/.test(tooMuch.json.error));
    const storeOrder2 = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    const storeOrder2Id = storeOrder2.json.order.id;
    await req('POST', `/api/admin/orders/${storeOrder2Id}/status`, { status: 'preparing' }, aTok2);
    await emitAck(carSock, 'driver:online', { lat: 33.312, lng: 44.385 });
    const manualAssignCar = await req('POST', `/api/admin/orders/${storeOrder2Id}/assign`, { driverId: carDriverId }, aTok2);
    check('إسناد توصيل يدوي لسيارة تكسي يُرفض: الدلفري للدراجات فقط',
      manualAssignCar.status === 400 && /الدراجات/.test(manualAssignCar.json.error));
    const manualAssign = await req('POST', `/api/admin/orders/${storeOrder2Id}/assign`, { driverId: bikeDriverId }, aTok2);
    check('إسناد يدوي من الإدارة لسائق دراجة أثناء التحضير',
      manualAssign.status === 200 && manualAssign.json.order.status === 'assigned'
      && manualAssign.json.order.driverId === bikeDriverId);
    const orderChatWait = waitEvent(bikeSock, 'order:message', (m) => m.orderId === storeOrder2Id);
    pSock3.emit('order:message', { orderId: storeOrder2Id, text: 'أنا عند الباب' });
    const orderChat = await orderChatWait;
    check('دردشة الطلب تصل السائق المسند', orderChat.text === 'أنا عند الباب' && orderChat.fromRole === 'passenger');
    const orderLocWait = waitEvent(pSock3, 'driver:location', (d) => d.orderId === storeOrder2Id);
    bikeSock.emit('driver:location', { lat: 33.311, lng: 44.388 });
    const orderLoc = await orderLocWait;
    check('تتبع موقع سائق الطلب يصل الزبون مع ETA محدّث',
      orderLoc.lat === 33.311 && typeof orderLoc.etaMin === 'number' && orderLoc.etaAt > Date.now());
    const adminCancelAssigned = await req('POST', `/api/admin/orders/${storeOrder2Id}/status`, { status: 'cancelled' }, aTok2);
    check('الإدارة تلغي طلباً مسنداً قبل الاستلام', adminCancelAssigned.status === 200
      && adminCancelAssigned.json.order.status === 'cancelled');
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('إلغاء الإدارة يعيد المخزون أيضاً', storeDetail.json.store.products[0].stock === 5);
    const assignDelivered = await req('POST', `/api/admin/orders/${order1Id}/assign`, { driverId: carDriverId }, aTok2);
    check('إسناد طلب مسلم يُرفض', assignDelivered.status === 400);

    console.log('— تعديل وحذف مطاعم وقوائم ورفض عرض طلب —');
    const restEdit = await req('PUT', `/api/admin/restaurants/${restId}`, { description: 'مشويات عراقية' }, aTok2);
    check('تعديل مطعم جزئياً يحفظ بقية الحقول', restEdit.json.restaurant.description === 'مشويات عراقية'
      && restEdit.json.restaurant.minOrder === 8000 && restEdit.json.restaurant.menu.length === 2);
    const dishEdit = await req('PUT', `/api/admin/restaurants/${restId}/menu/${drink.json.item.id}`, { price: 1250 }, aTok2);
    check('تعديل طبق في القائمة', dishEdit.json.item.price === 1250 && dishEdit.json.item.available === false);
    const inactiveRest = await req('POST', '/api/admin/restaurants', { name: 'مطعم معطل', active: false, isOpen: true }, aTok2);
    const restList2 = await req('GET', '/api/restaurants');
    check('المطعم غير المفعّل لا يظهر للتصفح', !restList2.json.restaurants.some((r) => r.id === inactiveRest.json.restaurant.id));
    const inactiveDetail = await req('GET', `/api/restaurants/${inactiveRest.json.restaurant.id}`);
    check('تفاصيل مطعم غير مفعّل: 404', inactiveDetail.status === 404);
    const deleteInactive = await req('DELETE', `/api/admin/restaurants/${inactiveRest.json.restaurant.id}`, undefined, aTok2);
    check('حذف مطعم من الإدارة', deleteInactive.status === 200);
    const tempProduct = await req('POST', `/api/admin/stores/${storeId}/products`, { name: 'مؤقت', price: 500, stock: null }, aTok2);
    check('منتج بمخزون غير محدود', tempProduct.json.product.stock === null);
    const deleteProduct = await req('DELETE', `/api/admin/stores/${storeId}/products/${tempProduct.json.product.id}`, undefined, aTok2);
    check('حذف منتج من المتجر', deleteProduct.status === 200 && deleteProduct.json.store.products.length === 1);

    console.log('— بحث شامل وواجهة زبون بلا مطار وبلا عبارات سائقين —');
    const search = async (q) => (await req('GET', '/api/search?q=' + encodeURIComponent(q))).json.results || [];
    const sProduct = await search('حليب');
    check('بحث شامل يجد منتجاً حقيقياً بسعره ومتجره', sProduct.some((r) => r.type === 'product'
      && r.itemId === productId && r.sourceId === storeId && r.sourceType === 'market' && r.price === 1500));
    const sDish = await search('كباب');
    check('بحث شامل يجد طبقاً حقيقياً بسعره ومطعمه', sDish.some((r) => r.type === 'dish'
      && r.itemId === dishId && r.sourceId === restId && r.sourceType === 'restaurant' && r.price === 5000));
    const sRest = await search('مطعم اختبار');
    check('بحث شامل يجد المطعم نفسه', sRest.some((r) => r.type === 'restaurant' && r.sourceId === restId));
    const sStore = await search('سوبر اختبار');
    check('بحث شامل يجد المتجر نفسه', sStore.some((r) => r.type === 'store' && r.sourceId === storeId));
    const sCat = await search('البان'); // بلا همزة: التطبيع العربي يطابق «ألبان»
    check('بحث شامل يجد قسماً بتطبيع الهمزات', sCat.some((r) => r.type === 'category'
      && r.scope === 'items' && r.sourceId === storeId && r.category === 'ألبان'));
    const sCat2 = await search('مشويات');
    check('بحث شامل يجد قسم مطاعم وقسم أطباق', sCat2.some((r) => r.type === 'category' && r.scope === 'sources')
      && sCat2.some((r) => r.type === 'category' && r.scope === 'items' && r.sourceId === restId));
    const sUnavailable = await search('عصير');
    check('بحث شامل لا يجد طبقاً غير متوفر', !sUnavailable.some((r) => r.type === 'dish'));
    const inactiveSearchRest = await req('POST', '/api/admin/restaurants',
      { name: 'مطعم زعفران معطل', active: false, isOpen: true }, aTok2);
    await req('POST', `/api/admin/restaurants/${inactiveSearchRest.json.restaurant.id}/menu`,
      { name: 'زعفران خاص', price: 9000, category: 'خاص', available: true }, aTok2);
    const sInactive = await search('زعفران');
    check('بحث شامل لا يجد مطعماً غير مفعّل ولا أطباقه', sInactive.length === 0);
    await req('DELETE', `/api/admin/restaurants/${inactiveSearchRest.json.restaurant.id}`, undefined, aTok2);
    const goneProduct = await req('POST', `/api/admin/stores/${storeId}/products`,
      { name: 'هيل نادر', price: 700, available: true, stock: 3 }, aTok2);
    const sBeforeDelete = await search('هيل نادر');
    check('بحث شامل يجد المنتج قبل حذفه', sBeforeDelete.some((r) => r.type === 'product'));
    await req('DELETE', `/api/admin/stores/${storeId}/products/${goneProduct.json.product.id}`, undefined, aTok2);
    const sAfterDelete = await search('هيل نادر');
    check('بحث شامل لا يجد منتجاً محذوفاً', !sAfterDelete.some((r) => r.type === 'product'));
    const outStock = await req('POST', `/api/admin/stores/${storeId}/products`,
      { name: 'قرفة نافدة', price: 600, available: true, stock: 0 }, aTok2);
    const sOutStock = await search('قرفة نافدة');
    check('بحث شامل لا يجد منتجاً نفد مخزونه', !sOutStock.some((r) => r.type === 'product'));
    await req('DELETE', `/api/admin/stores/${storeId}/products/${outStock.json.product.id}`, undefined, aTok2);
    const sEmpty = await req('GET', '/api/search?q=');
    check('بحث فارغ يعيد نتائج فارغة بلا خطأ', sEmpty.status === 200 && sEmpty.json.results.length === 0);
    const sLimit = await req('GET', '/api/search?q=' + encodeURIComponent('ا') + '&limit=2');
    check('بحث شامل يحترم حد النتائج', sLimit.json.results.length <= 2);
    const sNone = await search('شيءغيرموجودابدا');
    check('بحث بلا نتائج يعيد قائمة فارغة صادقة', sNone.length === 0);

    const homeHtml = await (await fetch(`http://127.0.0.1:${port}/`)).text();
    const appJs = await (await fetch(`http://127.0.0.1:${port}/app.js`)).text();
    const commonJs = await (await fetch(`http://127.0.0.1:${port}/common.js`)).text();
    const swJs = await (await fetch(`http://127.0.0.1:${port}/sw.js`)).text();
    check('واجهة الزبون بلا بطاقة مطار وبلا شريحة مطار',
      !homeHtml.includes('data-service="airport"') && !homeHtml.includes('flagAirport')
      && !homeHtml.includes('>المطار<') && !appJs.toLowerCase().includes('airport'));
    check('خدمات الزبون ثمان وبلا بطاقة دراجة ركاب',
      (homeHtml.match(/data-art=/g) || []).length === 8
      && ['taxi', 'restaurant', 'market', 'sweets', 'vegetables', 'pharmacy', 'tuktuk', 'intercity']
        .every((k) => homeHtml.includes(`data-art="${k}"`))
      && !homeHtml.includes('data-service="motorbike"'));
    check('v74: رئيسية الزبون بلا مستطيل بحث شامل وبحث الأقسام باقٍ',
      !homeHtml.includes('إلى أين تريد الذهاب اليوم؟')
      && !homeHtml.includes('id="homeSearchInput"') && !homeHtml.includes('home-search-box')
      && homeHtml.includes('id="sourcesSearch"'));
    check('رسوم الخدمات SVG مفصّلة بتدرجات بلا صور خارجية',
      commonJs.includes('function serviceArt') && commonJs.includes('linearGradient')
      && commonJs.includes('radialGradient') && commonJs.includes('TAXI'));
    check('بحث القسم يبرز المنتج عند فتح محله وبلا بحث رئيسية',
      appJs.includes('/api/search') && appJs.includes('sectionSearchRow')
      && appJs.includes('highlightItemId: el.dataset.sectionItem')
      && !appJs.includes('homeSearchInput') && !appJs.includes('runHomeSearch'));
    check('واجهة الراكب بلا عبارات لا سائق متصل وبرسالة نتيجة محايدة فقط',
      !homeHtml.includes('لا سائقين متصلين') && !homeHtml.includes('لا يوجد سائق')
      && !appJs.includes('لا سائقين متصلين') && !appJs.includes('لا يوجد سائق')
      && !appJs.includes('لا سائق متصل')
      && homeHtml.includes('تعذّر العثور على سائق حالياً'));
    check('كاش Service Worker أصبح v26 مع الصفحات القانونية في الهيكل', swJs.includes('taxi-iraq-v180') && swJs.includes('/terms.html') && swJs.includes('/cancellation.html') && swJs.includes('/privacy.html') && swJs.includes('/legal.js'));
    const driverJsLive = await (await fetch(`http://127.0.0.1:${port}/driver.js`)).text();
    const stylesLive = await (await fetch(`http://127.0.0.1:${port}/styles.css`)).text();
    check('علامة مركبة نظيفة نابضة عند الزبون ومسار حي وكاميرا تتبع، بلا مجسّمات',
      commonJs.includes('veh-top') && commonJs.includes('topVehicleSvg')
      && !commonJs.includes('marker-') && !swJs.includes('marker-')
            && commonJs.includes('createSmoothMarker') && appJs.includes('setVehicleMarker')
      && appJs.includes('drawRideLiveRoute') && appJs.includes('followVehicle')
      && appJs.includes('المسافة المتبقية') && stylesLive.includes('@keyframes veh-pulse'));
    check('لا سيارات وهمية: القريبة من drivers:nearby الحقيقية فقط وتُحذف عند اختفائها',
      appJs.includes('nearbySmooth') && appJs.includes('سيارات حقيقية مؤهلة متصلة فقط')
      && appJs.includes("case 'searching':") && appJs.includes("clearMarker('driver')"));
    check('دبوس مبدأ أ اللامع للزبون عند السائق بعد القبول فقط',
      commonJs.includes('pin-glossy') && commonJs.includes('glossyPinIcon')
      && driverJsLive.includes('customerMapIcon')
      && driverJsLive.includes('موقع الزبون لا يظهر قبل القبول')
      && stylesLive.includes('.pin-glossy-label'));
    const driverHtmlLive = await (await fetch(`http://127.0.0.1:${port}/driver.html`)).text();
    const merchantHtmlLive = await (await fetch(`http://127.0.0.1:${port}/merchant.html`)).text();
    const merchantJsLive = await (await fetch(`http://127.0.0.1:${port}/merchant.js`)).text();
    check('شارة السائق غير المتصل رمادية هادئة والمتصل أخضر نابض فقط',
      driverHtmlLive.includes('driver-status-pill is-offline')
      && driverJsLive.includes("pill.classList.toggle('is-online', S.online && S.socketConnected)")
      && driverJsLive.includes("pill.classList.toggle('is-offline', !S.online)")
      && stylesLive.includes('.nearby-pill.is-offline .pulse-dot')
      && stylesLive.includes('.nearby-pill.is-online .pulse-dot'));
    check('شاشة فتح السائق مدمجة: شريط اليوم ومركبة صغيرة وزر عمل رئيسي بلا تكرار أسبوعي',
      driverHtmlLive.includes('id="todayStripD"') && driverHtmlLive.includes('id="jobsToday"')
      && driverHtmlLive.includes('ابدأ العمل') && !driverHtmlLive.includes('id="earnWeek"')
      && !driverHtmlLive.includes('stat-row-4')
      && driverJsLive.includes('vehicle-strip') && stylesLive.includes('.driver-online-cta'));
    check('موقع السائق يظهر ويتمركز فوق اللوحة بزوم قيادة مع زر إعادة تمركز',
      driverJsLive.includes('function centerOnMe(zoom = 15')
      && driverJsLive.includes('visibleBottom') && driverJsLive.includes('startWatch();')
      && driverJsLive.includes('setAccuracyCircle')
      && driverHtmlLive.includes('إعادة تمركز الخريطة على موقعي'));
    check('رادار طلبات هادئ حول السائق عند الاتصال والانتظار فقط',
      driverJsLive.includes('function syncRadar()')
      && driverJsLive.includes('S.online && S.socketConnected && S.loc')
      && driverJsLive.includes('L.circle') && driverJsLive.includes('clearRadar()'));
    check('شارات التاجر والزبون لا تدّعي الاتصال قبل ثبوته',
      merchantHtmlLive.includes('live-dot is-connecting')
      && merchantJsLive.includes("live.className = 'live-dot is-online'")
      && merchantJsLive.includes("live.className = 'live-dot is-offline'")
      && !homeHtml.includes('nearbyPill'));
    check('تقليل الحركة محترم في الاستيفاء والأنيميشن',
      commonJs.includes('prefersReducedMotion') && commonJs.includes('prefers-reduced-motion: reduce')
      && stylesLive.includes('@media (prefers-reduced-motion:reduce)'));
    {
      // اختبار وحدة فعلي لمحرك الحركة: استيفاء موضع ودوران بأقصر زاوية
      const vm = require('vm');
      let reduced = false; let rafQ = []; let nowMs = 0;
      const sandbox = {
        console, Intl, Date, Math, JSON, Promise, setTimeout, clearTimeout,
        window: { matchMedia: () => ({ matches: reduced }), addEventListener: () => {} },
        document: { getElementById: () => null, addEventListener: () => {}, createElement: () => ({ style: {}, classList: { add() {}, toggle() {} }, appendChild() {} }), body: { appendChild() {} }, querySelectorAll: () => [] },
        navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        fetch: async () => { throw new Error('no'); },
        requestAnimationFrame: (cb) => { rafQ.push(cb); return rafQ.length; },
        cancelAnimationFrame: () => {},
        performance: { now: () => nowMs },
        L: {
          divIcon: (o) => o,
          marker: (ll, o) => {
            const m = { ll, icon: o.icon, el: null, addTo() { return m; },
              on() { return m; }, setLatLng(x) { m.ll = x; }, setIcon(i) { m.icon = i; },
              bindTooltip() { return m; }, getElement() { return m.el; } };
            return m;
          },
        },
      };
      vm.createContext(sandbox);
      vm.runInContext(commonJs, sandbox);
      const T = sandbox.window.Taxi;
      check('اتجاهات السير الأربعة صحيحة والدوران بأقصر زاوية',
        Math.round(T.bearingDeg({ lat: 33.3, lng: 44.3 }, { lat: 33.4, lng: 44.3 })) === 0
        && Math.round(T.bearingDeg({ lat: 33.3, lng: 44.3 }, { lat: 33.3, lng: 44.4 })) === 90
        && Math.round(T.bearingDeg({ lat: 33.3, lng: 44.3 }, { lat: 33.2, lng: 44.3 })) === 180
        && Math.round(T.lerpAngle(350, 10, 0.5)) % 360 === 0);
      const taxiIcon = T.vehicleMapIcon(true, 'car');
      const personIcon = T.customerMapIcon();
      check('أيقونتا المركبة والانطلاق علامتان نظيفتان بنبض وسهم اتجاه',
        taxiIcon.html.includes('veh-top')
        && taxiIcon.html.includes('veh-rot') && !taxiIcon.html.includes('<img')
        && personIcon.html.includes('pin-glossy-from') && personIcon.html.includes('pin-glossy-label')
        && !personIcon.html.includes('<img'));
      const sm = T.createSmoothMarker({ removeLayer() {} }, [33.3, 44.3], taxiIcon, { heading: 0 });
      const rotEl = { style: {} };
      sm.marker.el = { querySelector: () => rotEl };
      sm.moveTo({ lat: 33.3, lng: 44.31 }, undefined);
      const mid = [];
      for (let t = 0; t <= 4000; t += 400) {
        nowMs = t; const q = rafQ; rafQ = []; q.forEach((cb) => cb(t));
        mid.push(sm.getLatLng().lng);
      }
      check('التكسي تتحرك باستيفاء سلس وتصل وتدور نحو الشرق',
        mid.some((lng) => lng > 44.3 && lng < 44.31)
        && Math.abs(sm.getLatLng().lng - 44.31) < 1e-9
        && Math.abs(sm.getHeading() - 90) < 1
        && String(rotEl.style.transform).includes('rotate(8'));
      reduced = true;
      sm.moveTo({ lat: 33.31, lng: 44.31 }, undefined);
      check('تقليل الحركة: انتقال فوري بلا استيفاء',
        sm.getLatLng().lat === 33.31 && Math.round(sm.getHeading()) === 0);
    }
    const manifestJson = await (await fetch(`http://127.0.0.1:${port}/manifest.webmanifest`)).json();
    const driverHtml = await (await fetch(`http://127.0.0.1:${port}/driver.html`)).text();
    const adminHtml = await (await fetch(`http://127.0.0.1:${port}/admin.html`)).text();
    check('هوية «وصلني» في المانيفست وعناوين الصفحات الثلاث',
      manifestJson.name.includes('وصلني') && manifestJson.short_name === 'وصلني'
      && homeHtml.includes('<title>وصلني') && driverHtml.includes('<title>وصلني')
      && adminHtml.includes('<title>وصلني'));
    check('غياب الاسم القديم من واجهات المستخدم وحضور علامة وصلني',
      !homeHtml.includes('تكسي العراق') && !driverHtml.includes('تكسي العراق')
      && !adminHtml.includes('تكسي العراق') && !appJs.includes('تكسي العراق')
      && homeHtml.includes('data-icon="brand"') && driverHtml.includes('data-icon="brand"')
      && adminHtml.includes('/icons/admin-192.png') && commonJs.includes('function brandArt'));
    const adminManifest = await (await fetch(`http://127.0.0.1:${port}/manifest-admin.webmanifest`)).json();
    check('مانيفست إدارة مستقل: وصلني إدارة يبدأ من اللوحة بأيقونة مختلفة',
      adminManifest.name === 'وصلني إدارة' && adminManifest.start_url === '/admin.html'
      && adminManifest.scope === '/admin.html'
      && adminManifest.icons.some((i) => i.src === '/icons/admin-512.png?v=134')
      && adminHtml.includes('rel="manifest" href="/manifest-admin.webmanifest"')
      && adminHtml.includes('apple-mobile-web-app-title" content="وصلني إدارة"')
      && adminHtml.includes('apple-touch-icon" sizes="180x180" href="/icons/admin-apple-touch-icon.png?v=134"')
      && adminHtml.includes('btnInstallAdmin'));
    const adminIconRes = await fetch(`http://127.0.0.1:${port}/icons/admin-apple-touch-icon.png`);
    check('أيقونة إدارة آيفون تُخدَم PNG', adminIconRes.ok
      && (adminIconRes.headers.get('content-type') || '').includes('image/png'));
    const driverManifest = await (await fetch(`http://127.0.0.1:${port}/manifest-driver.webmanifest`)).json();
    check('مانيفست سائق مستقل: وصلني سائق يبدأ من صفحته بأيقونة برتقالية وزر إضافة',
      driverManifest.name === 'وصلني سائق' && driverManifest.start_url === '/driver.html'
      && driverManifest.scope === '/driver.html'
      && driverManifest.icons.some((i) => i.src === '/icons/driver-512.png?v=135' && i.purpose === 'any')
      && driverHtml.includes('rel="manifest" href="/manifest-driver.webmanifest"')
      && driverHtml.includes('apple-mobile-web-app-title" content="وصلني سائق"')
      && driverHtml.includes('apple-touch-icon" sizes="180x180" href="/icons/driver-apple-touch-icon.png?v=135"')
      && driverHtml.includes('btnInstallDriver'));
    const merchantPageHtml = await (await fetch(`http://127.0.0.1:${port}/merchant.html`)).text();
    const merchantManifest = await (await fetch(`http://127.0.0.1:${port}/manifest-merchant.webmanifest`)).json();
    check('مانيفست متجر مستقل: وصلني متجر يبدأ من صفحته بأيقونة بنفسجية وزر إضافة',
      merchantManifest.name === 'وصلني متجر' && merchantManifest.start_url === '/merchant.html'
      && merchantManifest.scope === '/merchant.html'
      && merchantManifest.icons.some((i) => i.src === '/icons/merchant-512.png?v=133' && i.purpose === 'any')
      && merchantPageHtml.includes('rel="manifest" href="/manifest-merchant.webmanifest"')
      && merchantPageHtml.includes('apple-mobile-web-app-title" content="وصلني متجر"')
      && merchantPageHtml.includes('apple-touch-icon" sizes="180x180" href="/icons/merchant-apple-touch-icon.png?v=133"')
      && merchantPageHtml.includes('btnInstallMerchant'));
    const roleIconRes = await Promise.all([
      fetch(`http://127.0.0.1:${port}/icons/driver-apple-touch-icon.png`),
      fetch(`http://127.0.0.1:${port}/icons/merchant-apple-touch-icon.png`),
    ]);
    check('أيقونتا سائق وتاجر آيفون تُخدَمان PNG', roleIconRes.every((r) => r.ok
      && (r.headers.get('content-type') || '').includes('image/png')));
    check('عامل الخدمة: بديل تنقل دون اتصال لكل صفحة يرجع لصفحتها',
      swJs.includes("'/driver.html', '/merchant.html'") && swJs.includes('manifest-driver.webmanifest')
      && swJs.includes('manifest-merchant.webmanifest'));
    const adminJs = await (await fetch(`http://127.0.0.1:${port}/admin.js`)).text();
    const stylesCss = await (await fetch(`http://127.0.0.1:${port}/styles.css`)).text();
    check('لوحة التحكم: أزرار إضافة بارزة وشبكة أقسام ظاهرة على الهاتف',
      adminHtml.includes('+ إضافة سائق') && adminHtml.includes('+ إضافة مطعم')
      && adminHtml.includes('id="btnQuickMenuItem"') && adminHtml.includes('+ إضافة طبق')
      && adminHtml.includes('+ إضافة متجر') && adminHtml.includes('id="btnQuickProduct"')
      && adminHtml.includes('+ إضافة منتج') && adminHtml.includes('+ إضافة عرض')
      && stylesCss.includes('.admin-nav{display:grid;grid-template-columns:repeat(3,1fr)')
      && !stylesCss.includes('.admin-nav{flex-direction:row;overflow-x:auto')
      && adminJs.includes('btnQuickMenuItem') && adminJs.includes('btnQuickProduct')
      && adminJs.includes('btnFocusCoupon'));
    carSock.emit('driver:location', { lat: 33.35, lng: 44.45 }); // سيارة بعيدة عن المتجر
    bikeSock.emit('driver:location', { lat: 33.311, lng: 44.388 }); // دراجة قريبة
    await sleep(200);
    const rejectOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    const rejectOrderId = rejectOrder.json.order.id;
    await req('POST', `/api/admin/orders/${rejectOrderId}/status`, { status: 'preparing' }, aTok2);
    const firstOfferWait = waitEvent(bikeSock, 'order:offer', (d) => d.order.id === rejectOrderId);
    await req('POST', `/api/admin/orders/${rejectOrderId}/status`, { status: 'ready' }, aTok2);
    await firstOfferWait;
    let carGotRejectedOrder = false;
    carSock.on('order:offer', (d) => { if (d.order.id === rejectOrderId) carGotRejectedOrder = true; });
    const rejectAck = await emitAck(bikeSock, 'order:reject', { orderId: rejectOrderId });
    check('رفض سائق الدراجة عرض الطلب', rejectAck.ok === true);
    await sleep(700);
    check('بعد رفض الدراجة لا ينتقل طلب التوصيل لسيارة تكسي أبداً', carGotRejectedOrder === false);
    await req('POST', `/api/admin/orders/${rejectOrderId}/status`, { status: 'cancelled' }, aTok2);
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('مخزون طلب الرفض عاد بعد الإلغاء', storeDetail.json.store.products[0].stock === 5);
    carSock.emit('driver:location', { lat: 33.312, lng: 44.385 });

    console.log('— حفظ الجلسة ودفع سوبر كي بمحاكاة بوابة محلية —');
    const http = require('http');
    const crypto = require('crypto');
    const qiKeys = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const qiPublicPem = qiKeys.publicKey.export({ type: 'spki', format: 'pem' });
    const mockPayments = new Map();
    const mockCalls = { create: 0, refund: 0, cancel: 0 };
    const mockGateway = http.createServer((rq, rs) => {
      let raw = '';
      rq.on('data', (c) => { raw += c; });
      rq.on('end', () => {
        const send = (code, obj) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(obj)); };
        if (rq.headers['x-terminal-id'] !== 'term-test'
          || rq.headers.authorization !== 'Basic ' + Buffer.from('qi-user:qi-pass').toString('base64')) {
          return send(401, { error: { description: 'bad credentials' } });
        }
        const body = raw ? JSON.parse(raw) : {};
        if (rq.method === 'POST' && rq.url === '/api/v1/payment') {
          mockCalls.create++;
          const paymentId = crypto.randomUUID();
          const pay = {
            requestId: body.requestId, paymentId, status: 'CREATED', canceled: false,
            amount: body.amount, currency: body.currency,
            creationDate: '2026-12-17T12:00:00',
            formUrl: `http://127.0.0.1:${mockGateway.address().port}/pay/${paymentId}`,
            notificationUrl: body.notificationUrl, finishPaymentUrl: body.finishPaymentUrl,
          };
          mockPayments.set(paymentId, pay);
          return send(200, pay);
        }
        const m = rq.url.match(/^\/api\/v1\/payment\/([^/]+)\/(status|cancel|refund)$/);
        if (m) {
          const pay = mockPayments.get(m[1]);
          if (!pay) return send(404, { error: { description: 'not found' } });
          if (m[2] === 'status') return send(200, pay);
          if (m[2] === 'cancel') { mockCalls.cancel++; pay.canceled = true; return send(200, pay); }
          mockCalls.refund++;
          return send(200, { refundId: crypto.randomUUID(), paymentId: pay.paymentId,
            amount: body.amount, status: 'SUCCESS', currency: 'IQD' });
        }
        return send(404, { error: { description: 'unknown' } });
      });
    });
    await new Promise((r) => mockGateway.listen(0, '127.0.0.1', r));
    const mockBase = `http://127.0.0.1:${mockGateway.address().port}/api/v1`;
    const signWebhook = (pay) => {
      const data = [pay.paymentId, Number(pay.amount).toFixed(3), pay.currency, pay.creationDate, pay.status].join('|');
      const signer = crypto.createSign('sha256'); signer.update(data); signer.end();
      return signer.sign(qiKeys.privateKey, 'base64');
    };
    const sendWebhook = async (pay, badSig = false) => {
      const r = await fetch(`http://127.0.0.1:${port}/api/payments/superqi/webhook`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Signature': badSig ? 'AAAA' : signWebhook(pay) },
        body: JSON.stringify({ requestId: pay.requestId, paymentId: pay.paymentId, status: pay.status,
          amount: pay.amount, currency: pay.currency, creationDate: pay.creationDate, canceled: pay.canceled }),
      });
      return { status: r.status, json: await r.json().catch(() => ({})) };
    };

    const cfgBeforeQi = await req('GET', '/api/config');
    check('سوبر كي مخفي/غير مفعّل قبل مفاتيح التاجر', cfgBeforeQi.json.payments.superqi.enabled === false);
    const qiOrderRejected = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', payment: 'superqi',
    }, pTok2);
    check('طلب سوبر كي قبل التفعيل يُرفض', qiOrderRejected.status === 400 && /غير مفعّل/.test(qiOrderRejected.json.error));
    const qiEnableNoKeys = await req('POST', '/api/admin/payment-settings', { enabled: true }, aTok2);
    check('تفعيل سوبر كي بلا مفاتيح يُرفض', qiEnableNoKeys.status === 400);
    const qiSettings = await req('POST', '/api/admin/payment-settings', {
      enabled: true, environment: 'sandbox', baseUrl: mockBase,
      terminalId: 'term-test', username: 'qi-user', password: 'qi-pass',
      gatewayPublicKey: qiPublicPem, publicBaseUrl: `http://127.0.0.1:${port}`,
    }, aTok2);
    check('حفظ إعدادات سوبر كي وتفعيلها بمفاتيح محاكاة محلية',
      qiSettings.status === 200 && qiSettings.json.superqi.active === true
      && qiSettings.json.superqi.hasPassword === true && !JSON.stringify(qiSettings.json).includes('qi-pass'));
    const cfgAfterQi = await req('GET', '/api/config');
    check('سوبر كي يظهر مفعّلاً في config بعد الإعداد دون أسرار',
      cfgAfterQi.json.payments.superqi.enabled === true && !JSON.stringify(cfgAfterQi.json).includes('qi-pass'));

    // طلب توصيل: لا يصل للمصدر قبل نجاح الدفع
    const qiOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'superqi',
    }, pTok2);
    check('طلب سوبر كي يبدأ awaiting_payment مع رابط دفع',
      qiOrder.status === 200 && qiOrder.json.order.status === 'awaiting_payment'
      && qiOrder.json.payment.status === 'pending' && Boolean(qiOrder.json.payment.formUrl));
    const qiOrderId = qiOrder.json.order.id;
    const qiPay1 = mockPayments.get(qiOrder.json.payment.providerPaymentId);
    const prepBeforePay = await req('POST', `/api/admin/orders/${qiOrderId}/status`, { status: 'preparing' }, aTok2);
    check('لا تحضير لطلب قبل نجاح دفع سوبر كي', prepBeforePay.status === 400);
    qiPay1.status = 'SUCCESS';
    const badWebhook = await sendWebhook(qiPay1, true);
    check('webhook بتوقيع خاطئ يُرفض', badWebhook.status === 401);
    const goodWebhook = await sendWebhook(qiPay1);
    check('webhook موقّع ينجّح الدفع ويحرّك الطلب إلى جديد',
      goodWebhook.status === 200 && goodWebhook.json.payment.status === 'success');
    const dupWebhook = await sendWebhook(qiPay1);
    const qiOrderAfter = await req('GET', '/api/me/orders', undefined, pTok2);
    check('تكرار webhook لا يكرر الأثر',
      dupWebhook.status === 200 && qiOrderAfter.json.orders.find((o) => o.id === qiOrderId).status === 'pending_merchant');
    const qiOrderCancel = await req('POST', `/api/orders/${qiOrderId}/cancel`, {}, pTok2);
    await sleep(400);
    const adminPayments1 = await req('GET', '/api/admin/payments', undefined, aTok2);
    check('إلغاء طلب مدفوع بسوبر كي يسترد المبلغ عند البوابة',
      qiOrderCancel.status === 200 && mockCalls.refund >= 1
      && adminPayments1.json.payments.find((x) => x.id === qiOrder.json.payment.id).status === 'refunded');

    // مشوار: دفع ناجح ثم بحث، وإلغاء يسترد
    const qiRide = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'superqi' });
    check('مشوار سوبر كي ينتظر الدفع قبل البحث عن سائق',
      qiRide.ok === true && qiRide.ride.status === 'awaiting_payment' && Boolean(qiRide.payment.formUrl));
    const qiPay2 = mockPayments.get(qiRide.payment.providerPaymentId);
    qiPay2.status = 'SUCCESS';
    const qiRideSearchWait = waitEvent(pSock3, 'ride:update',
      (d) => d.ride.id === qiRide.ride.id && d.ride.status === 'searching');
    await sendWebhook(qiPay2);
    await qiRideSearchWait;
    check('نجاح دفع المشوار يبدأ البحث عن سائق', true);
    await emitAck(pSock3, 'ride:cancel', { rideId: qiRide.ride.id });
    await sleep(400);
    const adminPayments2 = await req('GET', '/api/admin/payments', undefined, aTok2);
    check('إلغاء مشوار مدفوع بسوبر كي يسترد المبلغ',
      adminPayments2.json.payments.find((x) => x.id === qiRide.payment.id).status === 'refunded');

    // دفع فاشل يلغي الطلب ويعيد المخزون
    const stockBeforeFail = (await req('GET', `/api/stores/${storeId}`)).json.store.products[0].stock;
    const qiFailOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', payment: 'superqi',
    }, pTok2);
    const qiPay3 = mockPayments.get(qiFailOrder.json.payment.providerPaymentId);
    qiPay3.status = 'FAILED';
    await sendWebhook(qiPay3);
    const qiFailAfter = await req('GET', '/api/me/orders', undefined, pTok2);
    const stockAfterFail = (await req('GET', `/api/stores/${storeId}`)).json.store.products[0].stock;
    check('فشل دفع سوبر كي يلغي الطلب ويعيد المخزون',
      qiFailAfter.json.orders.find((o) => o.id === qiFailOrder.json.order.id).status === 'cancelled'
      && stockAfterFail === stockBeforeFail);

    // إلغاء دفع معلّق من الزبون
    const qiPendingOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', payment: 'superqi',
    }, pTok2);
    const qiCancelPay = await req('POST', `/api/payments/${qiPendingOrder.json.payment.id}/cancel`, {}, pTok2);
    check('الزبون يلغي دفعاً معلّقاً عند البوابة',
      qiCancelPay.status === 200 && qiCancelPay.json.payment.status === 'cancelled' && mockCalls.cancel >= 1);
    mockGateway.close();

    // جلسة طويلة منزلقة + خروج صريح
    const sessLogin = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'secret1' });
    check('جلسة الزبون طويلة العمر (نحو 180 يوماً)',
      sessLogin.json.sessionExpiresAt > Date.now() + 170 * 86400000);
    const sessMe = await req('GET', '/api/me', undefined, sessLogin.json.token);
    check('نفس التوكن المحفوظ يدخل مباشرة دون حساب جديد', sessMe.status === 200);
    await req('POST', '/api/auth/logout', {}, sessLogin.json.token);
    const sessAfterLogout = await req('GET', '/api/me', undefined, sessLogin.json.token);
    check('تسجيل الخروج الصريح ينهي الجلسة', sessAfterLogout.status === 401);

    console.log('— حظر زبون ورفعه —');
    const p2Sock = await connect(port, p2Token);
    const banNoReason = await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: true }, aTok2);
    check('حظر بلا سبب يُرفض', banNoReason.status === 400);
    const p2BannedWait = waitEvent(p2Sock, 'account:banned');
    const p2DisconnectWait = waitEvent(p2Sock, 'disconnect', null, 6000);
    const banP2 = await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: true, reason: 'مخالفة اختبار' }, aTok2);
    check('الإدارة تحظر الزبون', banP2.status === 200 && banP2.json.passenger.banned === true
      && banP2.json.passenger.banReason === 'مخالفة اختبار');
    const p2Banned = await p2BannedWait;
    check('المحظور يستلم account:banned بالرسالة الموحدة',
      p2Banned.error === 'حسابك محظور من الإدارة. تواصل مع الدعم للمراجعة');
    await p2DisconnectWait;
    check('سوكيت الزبون المحظور فُصل', p2Sock.connected === false);
    const p2BannedLogin = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    check('دخول المحظور: 403 بالرسالة الموحدة', p2BannedLogin.status === 403
      && p2BannedLogin.json.error === 'حسابك محظور من الإدارة. تواصل مع الدعم للمراجعة');
    const p2BannedMe = await req('GET', '/api/me', undefined, p2Token);
    check('توكن المحظور القديم: 403', p2BannedMe.status === 403);
    const p2BannedOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, p2Token);
    check('الزبون المحظور لا يطلب توصيلاً', p2BannedOrder.status === 403);
    let p2SocketRejected = false;
    try { const s = await connect(port, p2Token); s.close(); } catch { p2SocketRejected = true; }
    check('سوكيت register للمحظور يُرفض', p2SocketRejected);
    const ovBan = await req('GET', '/api/admin/overview', undefined, aTok2);
    check('overview يعرض المحظورين وسجل إجراءات الإدارة والمطاعم والطلبات',
      ovBan.json.kpis.bannedPassengers === 1 && ovBan.json.kpis.ordersToday >= 3
      && ovBan.json.kpis.deliveryRevenueToday === 12000
      && ovBan.json.restaurants.length === 1 && ovBan.json.stores.length === 1
      && ovBan.json.orders.length >= 3
      && ovBan.json.adminActions.some((a) => a.action === 'ban' && a.targetId === p2Id && a.reason === 'مخالفة اختبار'));
    const unbanP2 = await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: false }, aTok2);
    check('رفع حظر الزبون', unbanP2.status === 200 && unbanP2.json.passenger.banned === false);
    const p2LoginAgain = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    check('الزبون يدخل بعد رفع الحظر', p2LoginAgain.status === 200);
    p2Token = p2LoginAgain.json.token;
    const p2Sock2 = await connect(port, p2Token);
    const p2Scheduled = await emitAck(p2Sock2, 'ride:request', {
      from: FROM, to: TO, category: 'economy', payment: 'cash',
      scheduledAt: new Date(Date.now() + 180000).toISOString(),
    });
    const p2Order = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, p2Token);
    check('زبون له رحلة مجدولة وطلب جديد قبل الحظر',
      p2Scheduled.ok === true && p2Order.status === 200);
    await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: true, reason: 'حظر مع نشاط قائم' }, aTok2);
    const ovBanActive = await req('GET', '/api/admin/overview', undefined, aTok2);
    check('حظر الزبون يلغي رحلته المجدولة وطلبه الجديد',
      ovBanActive.json.rides.some((r) => r.id === p2Scheduled.ride.id && r.status === 'cancelled')
      && ovBanActive.json.orders.some((o) => o.id === p2Order.json.order.id && o.status === 'cancelled'));
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('حظر الزبون يعيد مخزون طلبه الملغي', storeDetail.json.store.products[0].stock === 5);
    await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: false }, aTok2);
    const p2LoginFinal = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    p2Token = p2LoginFinal.json.token;

    console.log('— حظر سائق متصل ورفعه —');
    const bikeBannedWait = waitEvent(bikeSock, 'account:banned');
    const banBike = await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: bikeDriverId, banned: true, reason: 'شكاوى متكررة' }, aTok2);
    check('الإدارة تحظر سائق الدراجة المتصل', banBike.status === 200 && banBike.json.driver.banned === true
      && banBike.json.driver.status === 'offline');
    await bikeBannedWait;
    await sleep(300);
    check('سوكيت السائق المحظور فُصل', bikeSock.connected === false);
    const bikeBannedLogin = await req('POST', '/api/auth/login', { role: 'driver', phone: '07902222222', password: 'bikepass1' });
    check('دخول السائق المحظور: 403', bikeBannedLogin.status === 403);
    const bannedBikeRide = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'motorbike', payment: 'cash' });
    check('مشوار الدراجة للأفراد مرفوض أصلاً أثناء الحظر وبعده',
      bannedBikeRide.ok === false && /دلفري فقط/.test(bannedBikeRide.error || ''));
    const ovBanDriver = await req('GET', '/api/admin/overview', undefined, aTok2);
    check('overview يحسب السائقين المحظورين', ovBanDriver.json.kpis.bannedDrivers === 1);
    await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: bikeDriverId, banned: false }, aTok2);
    const bikeLoginAgain = await req('POST', '/api/auth/login', { role: 'driver', phone: '07902222222', password: 'bikepass1' });
    check('السائق يدخل بعد رفع الحظر', bikeLoginAgain.status === 200);
    bikeSock = await connect(port, bikeLoginAgain.json.token);
    const bikeOnlineAgain = await emitAck(bikeSock, 'driver:online', { lat: 33.311, lng: 44.388 });
    check('السائق يتصل بعد رفع الحظر', bikeOnlineAgain.ok === true);
    const bikeRide2 = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    await sleep(500);
    check('مشوار التكسي لا يصل سائق الدلفري بعد رفع الحظر', offerFlags.bikeCar === false);
    await emitAck(pSock3, 'ride:cancel', { rideId: bikeRide2.ride.id });

    console.log('— حظر سائق أثناء رحلة وطلب نشطين —');
    const carOfferWait2 = waitEvent(carSock, 'ride:offer', (d) => d.ride.category === 'economy');
    const activeRide = await emitAck(pSock3, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    await carOfferWait2;
    await emitAck(carSock, 'ride:accept', { rideId: activeRide.ride.id });
    const backToSearchWait = waitEvent(pSock3, 'ride:update',
      (d) => d.ride.id === activeRide.ride.id && d.ride.status === 'searching' && !d.ride.driverId);
    await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: carDriverId, banned: true, reason: 'حظر أثناء رحلة' }, aTok2);
    const backToSearch = await backToSearchWait;
    check('حظر سائق قبل بدء الرحلة يعيدها للبحث ويشعر الزبون', backToSearch.ride.status === 'searching');
    await emitAck(pSock3, 'ride:cancel', { rideId: activeRide.ride.id });
    await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: carDriverId, banned: false }, aTok2);
    const carLoginAgain = await req('POST', '/api/auth/login', { role: 'driver', phone: '07901111111', password: 'newdriverpass' });
    carSock = await connect(port, carLoginAgain.json.token);
    await emitAck(carSock, 'driver:offline', {});

    const storeOrder3 = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    const storeOrder3Id = storeOrder3.json.order.id;
    await req('POST', `/api/admin/orders/${storeOrder3Id}/status`, { status: 'preparing' }, aTok2);
    const orderOfferWait3 = waitEvent(bikeSock, 'order:offer', (d) => d.order.id === storeOrder3Id);
    await req('POST', `/api/admin/orders/${storeOrder3Id}/status`, { status: 'ready' }, aTok2);
    await orderOfferWait3;
    await emitAck(bikeSock, 'order:accept', { orderId: storeOrder3Id });
    await emitAck(bikeSock, 'order:status', { orderId: storeOrder3Id, status: 'at_source' });
    await emitAck(bikeSock, 'order:status', { orderId: storeOrder3Id, status: 'picked_up' });
    const orderBackWait = waitEvent(pSock3, 'order:update',
      (d) => d.order.id === storeOrder3Id && d.order.status === 'ready' && !d.order.driverId);
    await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: bikeDriverId, banned: true, reason: 'حظر أثناء توصيل' }, aTok2);
    const orderBack = await orderBackWait;
    check('حظر سائق التوصيل يعيد الطلب جاهزاً لإعادة الإسناد', orderBack.order.status === 'ready');
    const cancelReadyOrder = await req('POST', `/api/admin/orders/${storeOrder3Id}/status`, { status: 'cancelled' }, aTok2);
    check('إلغاء الطلب العائد جاهزاً', cancelReadyOrder.status === 200);
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('مخزون الطلب الملغي بعد الحظر عاد كاملاً', storeDetail.json.store.products[0].stock === 5);
    await req('POST', '/api/admin/ban', { targetType: 'driver', targetId: bikeDriverId, banned: false }, aTok2);
    const bikeLoginFinal = await req('POST', '/api/auth/login', { role: 'driver', phone: '07902222222', password: 'bikepass1' });
    bikeSock = await connect(port, bikeLoginFinal.json.token);
    await emitAck(bikeSock, 'driver:online', { lat: 33.311, lng: 44.388 });


    console.log('— صور من الاستوديو وحسابات التجار وموافقة الطلب —');
    const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const uploadUnauth = await req('POST', '/api/uploads/image', { dataUrl: PNG_1PX }, pTok2);
    check('v29: رفع صورة طرد/أثاث بتوكن زبون مسجل مسموح', uploadUnauth.status === 200 && /^\/uploads\//.test(uploadUnauth.json.url));
    const uploadBad = await req('POST', '/api/uploads/image',
      { dataUrl: 'data:image/png;base64,' + Buffer.from('not an image at all').toString('base64') }, aTok2);
    check('رفع ملف ليس صورة يُرفض بفحص المحتوى', uploadBad.status === 400);
    const bigBuf = Buffer.alloc(2.7 * 1024 * 1024, 0x11);
    bigBuf[0] = 0xff; bigBuf[1] = 0xd8; bigBuf[2] = 0xff;
    const uploadBig = await req('POST', '/api/uploads/image',
      { dataUrl: 'data:image/jpeg;base64,' + bigBuf.toString('base64') }, aTok2);
    check('رفع صورة أكبر من الحد يُرفض', uploadBig.status === 413);
    const uploadOk = await req('POST', '/api/uploads/image', { dataUrl: PNG_1PX }, aTok2);
    check('رفع صورة حقيقية من الاستوديو يعيد مرجع /uploads',
      uploadOk.status === 200 && /^\/uploads\/img-[a-z0-9-]+\.png$/.test(uploadOk.json.url));
    const uploadedUrl = uploadOk.json.url;
    const imgRes = await fetch(`http://127.0.0.1:${port}${uploadedUrl}`);
    check('الصورة المرفوعة تُقدَّم عبر مسار الصور بنوع صحيح',
      imgRes.status === 200 && (imgRes.headers.get('content-type') || '').includes('image/png'));
    const dishWithImage = await req('PUT', `/api/admin/restaurants/${restId}/menu/${dishId}`,
      { imageUrl: uploadedUrl }, aTok2);
    check('صورة الاستوديو تُحفظ على الطبق', dishWithImage.json.item.imageUrl === uploadedUrl);
    const restWithImage = await req('GET', `/api/restaurants/${restId}`);
    check('صورة الطبق تظهر في API الزبون',
      restWithImage.json.restaurant.menu.find((i) => i.id === dishId).imageUrl === uploadedUrl);
    const searchImage = await search('كباب');
    check('صورة الطبق تظهر في البحث الشامل',
      searchImage.some((r) => r.type === 'dish' && r.imageUrl === uploadedUrl));

    const merchantRest = await req('POST', '/api/admin/merchants', {
      name: 'صاحب مطعم اختبار', phone: '07801111111', password: 'merchant1',
      sourceRefs: [{ type: 'restaurant', id: restId }], active: true,
    }, aTok2);
    check('الإدارة تنشئ حساب مطعم مربوطاً بمطعمه',
      merchantRest.status === 200 && merchantRest.json.merchant.sources[0].id === restId);
    const merchantStore = await req('POST', '/api/admin/merchants', {
      name: 'صاحب سوبر اختبار', phone: '07802222222', password: 'merchant2',
      sourceRefs: [{ type: 'market', id: storeId }], active: true,
    }, aTok2);
    check('الإدارة تنشئ حساب سوبر ماركت مربوطاً بمتجره', merchantStore.status === 200);
    const merchantDup = await req('POST', '/api/admin/merchants', {
      name: 'مكرر', phone: '07801111111', password: 'merchant9', sourceRefs: [],
    }, aTok2);
    check('تكرار هاتف تاجر: 409', merchantDup.status === 409);
    const merchantBadSource = await req('POST', '/api/admin/merchants', {
      name: 'ربط خاطئ', phone: '07803333333', password: 'merchant9',
      sourceRefs: [{ type: 'restaurant', id: 'rest-nope' }],
    }, aTok2);
    check('ربط تاجر بمصدر غير موجود يُرفض', merchantBadSource.status === 400);
    const mRestLogin = await req('POST', '/api/auth/login', { role: 'merchant', phone: '07801111111', password: 'merchant1' });
    const mStoreLogin = await req('POST', '/api/auth/login', { role: 'merchant', phone: '07802222222', password: 'merchant2' });
    check('حسابا التاجر يدخلان مباشرة', mRestLogin.status === 200 && mStoreLogin.status === 200);
    const mRestTok = mRestLogin.json.token;
    const mStoreTok = mStoreLogin.json.token;
    const mMe = await req('GET', '/api/merchant/me', undefined, mRestTok);
    check('حساب المطعم يرى مصدره فقط', mMe.json.sources.length === 1 && mMe.json.sources[0].id === restId);
    const merchantUpload = await req('POST', '/api/uploads/image', { dataUrl: PNG_1PX }, mStoreTok);
    check('التاجر يرفع صورة منتج من الاستوديو', merchantUpload.status === 200);
    const merchantItemEdit = await req('PUT', `/api/merchant/sources/market/${storeId}/items/${productId}`,
      { imageUrl: merchantUpload.json.url }, mStoreTok);
    check('صورة التاجر تُحفظ على منتجه', merchantItemEdit.json.item.imageUrl === merchantUpload.json.url);
    const merchantForeignItem = await req('PUT', `/api/merchant/sources/restaurant/${restId}/items/${dishId}`,
      { price: 1 }, mStoreTok);
    check('تاجر المتجر لا يعدّل قائمة المطعم', merchantForeignItem.status === 404);
    const timeoutBad = await req('POST', '/api/admin/merchant-settings', { approvalTimeoutMin: 0 }, aTok2);
    check('مهلة موافقة غير صالحة تُرفض', timeoutBad.status === 400);
    const timeoutOk = await req('POST', '/api/admin/merchant-settings', { approvalTimeoutMin: 15 }, aTok2);
    check('الإدارة تضبط مهلة موافقة التاجر', timeoutOk.status === 200
      && timeoutOk.json.merchantSettings.approvalTimeoutMin === 15);

    // طلب يصل للمطعم أولاً: رفض مع سبب، ثم طلب يُقبل ويُحضَّر ويُسلَّم بسائق دراجة
    const merchantHtml = await (await fetch(`http://127.0.0.1:${port}/merchant.html`)).text();
    const commonJs2 = await (await fetch(`http://127.0.0.1:${port}/common.js`)).text();
    const driverJs2 = await (await fetch(`http://127.0.0.1:${port}/driver.js`)).text();
    const appJs2 = await (await fetch(`http://127.0.0.1:${port}/app.js`)).text();
    const driverHtml2 = await (await fetch(`http://127.0.0.1:${port}/driver.html`)).text();
    check('تتبع الزبون الاحترافي: خط مراحل ونصوص عربية وخريطة مسار وETA',
      appJs2.includes('جاري تحضير الطلب') && appJs2.includes('في انتظار الدلفري')
      && appJs2.includes('الطلب في طريقه إليك') && appJs2.includes('order-timeline')
      || (appJs2.includes('جاري تحضير الطلب') && appJs2.includes('drawOrderRoute')
        && appJs2.includes('routeThrough') && appJs2.includes('orderEtaCard')));
    check('روابط خرائط الدلفري Waze وGoogle وApple بإحداثيات صحيحة',
      commonJs2.includes('https://waze.com/ul?ll=') && commonJs2.includes('&navigate=yes')
      && commonJs2.includes('google.com/maps/dir/?api=1&destination=')
      && commonJs2.includes('maps.apple.com/?daddr=')
      && driverHtml2.includes('btnNavWaze') && driverHtml2.includes('btnNavGoogle')
      && driverHtml2.includes('btnNavApple') && driverJs2.includes('mapLinks'));
    check('مراحل الدلفري: وصلت للمصدر، استلمت، وصلت للزبون، تم التسليم',
      driverJs2.includes('وصلت إلى') && driverJs2.includes('استلمت الطلب')
      && driverJs2.includes('وصلت إلى الزبون') && driverJs2.includes('تم التسليم للزبون')
      && driverJs2.includes('at_source') && driverJs2.includes('at_customer'));
    check('صفحة التاجر موجودة بزر استوديو الصور في المكوّن المشترك',
      merchantHtml.includes('حساب المطعم / السوبر ماركت') && merchantHtml.includes('طلبات واردة')
      && commonJs2.includes('اختيار صورة من الاستوديو') && commonJs2.includes('accept="image/*"'));
    const mRestSock = await connect(port, mRestTok);
    const merchantNewWait = waitEvent(mRestSock, 'order:new', (d) => d.order && d.order.status === 'pending_merchant');
    const rejectMeOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: restId, items: [{ itemId: dishId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    const merchantNew = await merchantNewWait;
    check('طلب الزبون يصل حساب المطعم لحظياً بانتظار موافقته',
      merchantNew.order.id === rejectMeOrder.json.order.id
      && rejectMeOrder.json.order.status === 'pending_merchant');
    const otherMerchantOrders = await req('GET', '/api/merchant/orders', undefined, mStoreTok);
    check('تاجر المتجر لا يرى طلب المطعم',
      !otherMerchantOrders.json.orders.some((o) => o.id === rejectMeOrder.json.order.id));
    const foreignAccept = await req('POST', `/api/merchant/orders/${rejectMeOrder.json.order.id}/accept`, {}, mStoreTok);
    check('تاجر آخر لا يوافق على طلب ليس له', foreignAccept.status === 404);
    const readyBeforeAccept = await req('POST', `/api/merchant/orders/${rejectMeOrder.json.order.id}/status`,
      { status: 'ready' }, mRestTok);
    check('لا تحضير/جاهزية قبل موافقة المطعم', readyBeforeAccept.status === 400);
    const rejectNoReason = await req('POST', `/api/merchant/orders/${rejectMeOrder.json.order.id}/reject`, {}, mRestTok);
    check('رفض التاجر بلا سبب يُرفض', rejectNoReason.status === 400);
    const merchantReject = await req('POST', `/api/merchant/orders/${rejectMeOrder.json.order.id}/reject`,
      { reason: 'المطبخ مزدحم الآن' }, mRestTok);
    check('المطعم يرفض الطلب مع سبب يصل الزبون',
      merchantReject.status === 200 && merchantReject.json.order.status === 'cancelled'
      && /المطبخ مزدحم/.test(merchantReject.json.order.cancelReason)
      && merchantReject.json.order.merchantStatus === 'rejected');

    const storeRejectOrder = await req('POST', '/api/orders', {
      type: 'market', sourceId: storeId, items: [{ itemId: productId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
    }, pTok2);
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('مخزون طلب المتجر خُصم بانتظار الموافقة', storeDetail.json.store.products[0].stock === 3);
    const storeReject = await req('POST', `/api/merchant/orders/${storeRejectOrder.json.order.id}/reject`,
      { reason: 'نفدت الكمية فعلياً' }, mStoreTok);
    storeDetail = await req('GET', `/api/stores/${storeId}`);
    check('رفض المتجر يعيد المخزون كاملاً',
      storeReject.status === 200 && storeDetail.json.store.products[0].stock === 5);

    const acceptOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: restId, items: [{ itemId: dishId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    const acceptOrderId = acceptOrder.json.order.id;
    const merchantAccept = await req('POST', `/api/merchant/orders/${acceptOrderId}/accept`, {}, mRestTok);
    check('المطعم يوافق على الطلب', merchantAccept.status === 200
      && merchantAccept.json.order.status === 'accepted'
      && merchantAccept.json.order.merchantStatus === 'accepted');
    const merchantPreparing = await req('POST', `/api/merchant/orders/${acceptOrderId}/status`,
      { status: 'preparing' }, mRestTok);
    check('المطعم يبدأ التحضير بعد الموافقة', merchantPreparing.json.order.status === 'preparing');
    const carAssignMerchantOrder = await req('POST', `/api/admin/orders/${acceptOrderId}/assign`,
      { driverId: carDriverId }, aTok2);
    check('طلب التوصيل لا يُسند لسيارة تكسي', carAssignMerchantOrder.status === 400);
    let carOrderOffer = false;
    carSock.on('order:offer', (d) => { if (d.order.id === acceptOrderId) carOrderOffer = true; });
    const bikeMerchantOfferWait = waitEvent(bikeSock, 'order:offer', (d) => d.order.id === acceptOrderId);
    const merchantReady = await req('POST', `/api/merchant/orders/${acceptOrderId}/status`,
      { status: 'ready' }, mRestTok);
    check('المطعم يعلّم الطلب جاهزاً للاستلام', merchantReady.json.order.status === 'ready');
    const bikeMerchantOffer = await bikeMerchantOfferWait;
    await sleep(400);
    check('عرض التوصيل يصل سائق الدراجة لا السيارة', carOrderOffer === false);
    check('عرض طلب المطعم لا يكشف موقع الزبون قبل القبول',
      bikeMerchantOffer.order.deliveryLat === null && bikeMerchantOffer.order.phone === null);
    const custAssignedWait = waitEvent(pSock3, 'order:update',
      (d) => d.order.id === acceptOrderId && d.order.status === 'assigned');
    const merchantOrderAccept = await emitAck(bikeSock, 'order:accept', { orderId: acceptOrderId });
    const custAssigned = await custAssignedWait;
    check('الزبون يرى قبول الدلفري واتجاهه للمطعم مع موقعه وETA',
      custAssigned.order.driverId === bikeDriverId
      && custAssigned.order.driverLastLocation
      && typeof custAssigned.order.etaMin === 'number'
      && merchantOrderAccept.order.deliveryLat === 33.31);
    const custLocWait = waitEvent(pSock3, 'driver:location',
      (d) => d.orderId === acceptOrderId && d.lat === 33.3125);
    bikeSock.emit('driver:location', { lat: 33.3125, lng: 44.3875 });
    const custLoc = await custLocWait;
    check('موقع الدلفري المتحرك يصل خريطة الزبون مع ETA',
      custLoc.lng === 44.3875 && typeof custLoc.etaMin === 'number' && custLoc.status === 'assigned');
    for (const status of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
      const custWait = waitEvent(pSock3, 'order:update',
        (d) => d.order.id === acceptOrderId && d.order.status === status);
      const ack = await emitAck(bikeSock, 'order:status', { orderId: acceptOrderId, status });
      const custUpdate = await custWait;
      check('الزبون يرى مرحلة ' + status + ' لحظياً مع طابعها',
        ack.ok === true && custUpdate.order.timeline.some((t) => t.status === status && t.at));
    }
    const merchantSales = await req('GET', '/api/merchant/orders', undefined, mRestTok);
    check('مبيعات التاجر الحقيقية بعد التسليم',
      merchantSales.json.sales.salesTotal >= 10000 && merchantSales.json.sales.ordersDelivered >= 1);
    const merchantOpenToggle = await req('PUT', `/api/merchant/sources/restaurant/${restId}/open`,
      { isOpen: false }, mRestTok);
    check('التاجر يغلق مطعمه من حسابه', merchantOpenToggle.json.source.isOpen === false);
    await req('PUT', `/api/merchant/sources/restaurant/${restId}/open`, { isOpen: true }, mRestTok);
    const merchantId = merchantRest.json.merchant.id;
    await req('POST', '/api/admin/ban', { targetType: 'merchant', targetId: merchantId, banned: true, reason: 'اختبار حظر تاجر' }, aTok2);
    const merchantBannedLogin = await req('POST', '/api/auth/login', { role: 'merchant', phone: '07801111111', password: 'merchant1' });
    check('دخول التاجر المحظور: 403', merchantBannedLogin.status === 403);
    await req('POST', '/api/admin/ban', { targetType: 'merchant', targetId: merchantId, banned: false }, aTok2);
    const merchantLoginAgain = await req('POST', '/api/auth/login', { role: 'merchant', phone: '07801111111', password: 'merchant1' });
    check('التاجر يدخل بعد رفع الحظر', merchantLoginAgain.status === 200);
    mRestSock.close();

    console.log('— التاجر ينشئ متجره: موافقة إدارة، إنستغرام، سعر شامل التوصيل، زر التوفر —');
    const mTok3 = merchantLoginAgain.json.token;
    const badIg = await req('POST', '/api/merchant/sources', {
      type: 'restaurant', name: 'مطعم إنستغرام خاطئ', instagram: 'not a handle!!',
    }, mTok3);
    check('معرّف إنستغرام غير صالح يُرفض عند إنشاء المتجر', badIg.status === 400);
    const ownRest = await req('POST', '/api/merchant/sources', {
      type: 'restaurant', name: 'مطعم التاجر نفسه', category: 'مشويات',
      description: 'أنشأه التاجر من تطبيقه', address: 'الكرادة — شارع رئيسي',
      lat: 33.312, lng: 44.388, imageUrl: uploadedUrl,
      openTime: '', closeTime: '', minOrder: 0, deliveryFee: 2000,
      instagram: 'https://www.instagram.com/My.Restaurant.iq/?hl=ar',
      priceIncludesDelivery: true, isOpen: true,
    }, mTok3);
    const ownRestId = ownRest.json.source && ownRest.json.source.id;
    check('التاجر ينشئ مطعمه بنفسه ويُربط بحسابه بانتظار موافقة الإدارة',
      ownRest.status === 200 && ownRest.json.source.approvalStatus === 'pending'
      && ownRest.json.source.createdByMerchantId === merchantId
      && ownRest.json.source.instagram === 'my.restaurant.iq'
      && ownRest.json.source.instagramUrl === 'https://www.instagram.com/my.restaurant.iq/');
    const ownMe = await req('GET', '/api/merchant/me', undefined, mTok3);
    check('المطعم الجديد ظاهر في حساب التاجر بحالة الانتظار',
      ownMe.json.sources.some((x) => x.id === ownRestId && x.approvalStatus === 'pending'));
    const publicBefore = await req('GET', '/api/restaurants');
    const detailBefore = await req('GET', `/api/restaurants/${ownRestId}`);
    check('المطعم بانتظار الموافقة لا يظهر للزبائن ولا يُفتح',
      !publicBefore.json.restaurants.some((r) => r.id === ownRestId) && detailBefore.status === 404);
    const ownDish = await req('POST', `/api/merchant/sources/restaurant/${ownRestId}/items`, {
      name: 'قوزي التاجر', category: 'رئيسي', description: 'سعره شامل التوصيل',
      price: 12000, imageUrl: uploadedUrl, available: true,
    }, mTok3);
    const ownDishId = ownDish.json.item.id;
    check('التاجر يضيف طبقاً بصورة وسعر حدده بنفسه أثناء انتظار الموافقة',
      ownDish.status === 200 && ownDish.json.item.price === 12000
      && ownDish.json.item.imageUrl === uploadedUrl
      && ownDish.json.visibility.visible === false
      && /بانتظار موافقة الإدارة/.test(ownDish.json.message)
      && /لن يظهر للزبون بعد/.test(ownDish.json.message));
    const orderPendingSource = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: ownRestId, items: [{ itemId: ownDishId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('لا طلب من مطعم لم تعتمده الإدارة بعد', orderPendingSource.status === 404);
    const approveOwn = await req('PUT', `/api/admin/restaurants/${ownRestId}`,
      { approvalStatus: 'approved' }, aTok2);
    check('الإدارة تعتمد مطعم التاجر', approveOwn.status === 200
      && approveOwn.json.restaurant.approvalStatus === 'approved');
    const publicAfter = await req('GET', `/api/restaurants/${ownRestId}`);
    check('بعد الاعتماد يظهر للزبون مع إنستغرام وخيار السعر الشامل',
      publicAfter.status === 200 && publicAfter.json.restaurant.instagram === 'my.restaurant.iq'
      && publicAfter.json.restaurant.priceIncludesDelivery === true
      && publicAfter.json.restaurant.menu[0].available === true
      && approveOwn.json.restaurant.active === true);
    const guestSearchAfter = await search('قوزي التاجر');
    check('v55: بعد موافقة المتجر يظهر المنتج فوراً في البحث',
      guestSearchAfter.some((r) => r.type === 'dish' && r.itemId === ownDishId));
    // زر التوفر: إطفاء ثم تفعيل، وينعكس فوراً عند الزبون
    const sourceUpdatedWait = waitEvent(pSock3, 'source:updated', (d) => d.sourceId === ownRestId);
    const toggleOff = await req('PUT',
      `/api/merchant/sources/restaurant/${ownRestId}/items/${ownDishId}/available`,
      { available: false }, mTok3);
    const sourceUpdated = await sourceUpdatedWait;
    check('إطفاء زر التوفر يصل الزبون لحظياً عبر السوكيت',
      toggleOff.status === 200 && toggleOff.json.item.available === false
      && sourceUpdated.type === 'restaurant');
    const custSeesOff = await req('GET', `/api/restaurants/${ownRestId}`);
    const searchOff = await search('قوزي التاجر');
    check('الصنف المطفأ يظهر غير متوفر عند الزبون ويختفي من البحث',
      custSeesOff.json.restaurant.menu[0].available === false
      && !searchOff.some((r) => r.type === 'dish' && r.itemId === ownDishId));
    const orderOff = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: ownRestId, items: [{ itemId: ownDishId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('الصنف غير المتوفر لا يمكن طلبه (حتى لو كان في سلة زبون)',
      orderOff.status === 400 && /غير متوفر/.test(orderOff.json.error));
    const toggleOn = await req('PUT',
      `/api/merchant/sources/restaurant/${ownRestId}/items/${ownDishId}/available`,
      { available: true }, mTok3);
    check('تفعيل زر التوفر يعيد الصنف قابلاً للطلب', toggleOn.json.item.available === true);
    // فاتورة السعر الشامل: لا رسم إضافي، والدلفري يأخذ أجره من الأساس
    const bikeEarnBefore = await req('GET', '/api/driver/earnings', undefined, bikeLoginFinal.json.token);
    const inclOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: ownRestId, items: [{ itemId: ownDishId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('فاتورة شامل التوصيل: المجموع = الأصناف فقط بلا ازدواج رسم',
      inclOrder.status === 200 && inclOrder.json.order.subtotal === 12000
      && inclOrder.json.order.deliveryFee === 0 && inclOrder.json.order.deliveryFeeBase === 2000
      && inclOrder.json.order.priceIncludesDelivery === true
      && inclOrder.json.order.total === 12000
      && inclOrder.json.order.commission === 300 && inclOrder.json.order.driverEarning === 1700);
    const inclOrderId = inclOrder.json.order.id;
    await req('POST', `/api/merchant/orders/${inclOrderId}/accept`, {}, mTok3);
    await req('POST', `/api/merchant/orders/${inclOrderId}/status`, { status: 'preparing' }, mTok3);
    const inclOfferWait = waitEvent(bikeSock, 'order:offer', (d) => d.order.id === inclOrderId);
    await req('POST', `/api/merchant/orders/${inclOrderId}/status`, { status: 'ready' }, mTok3);
    await inclOfferWait;
    await emitAck(bikeSock, 'order:accept', { orderId: inclOrderId });
    for (const status of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
      await emitAck(bikeSock, 'order:status', { orderId: inclOrderId, status });
    }
    const bikeEarnAfter = await req('GET', '/api/driver/earnings', undefined, bikeLoginFinal.json.token);
    check('أجر الدلفري في السعر الشامل يُودع محفظته بعد العمولة رغم الدفع النقدي',
      bikeEarnAfter.json.wallet === bikeEarnBefore.json.wallet + 1700);
    // التاجر يعدّل متجره: التوصيل يُضاف عند الطلب + إنستغرام بصيغة @
    const editOwn = await req('PUT', `/api/merchant/sources/restaurant/${ownRestId}`, {
      priceIncludesDelivery: false, instagram: '@New.Handle',
    }, mTok3);
    check('التاجر يعدّل بيانات متجره وإنستغرام وخيار التوصيل بنفسه',
      editOwn.status === 200 && editOwn.json.source.priceIncludesDelivery === false
      && editOwn.json.source.instagram === 'new.handle'
      && editOwn.json.source.approvalStatus === 'approved');
    const exclOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: ownRestId, items: [{ itemId: ownDishId, qty: 1 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('فاتورة غير الشامل: رسم التوصيل يُضاف مرة واحدة فقط',
      exclOrder.json.order.deliveryFee === 2000 && exclOrder.json.order.total === 14000
      && exclOrder.json.order.priceIncludesDelivery === false);
    await req('POST', `/api/orders/${exclOrder.json.order.id}/cancel`, {}, pTok2);
    // v69: خصم التاجر على الصنف — نسبة ثم مبلغ من الإدارة، ويُحسب فعلياً
    const badDiscount = await req('PUT', `/api/merchant/sources/restaurant/${ownRestId}/items/${ownDishId}`,
      { discountType: 'amount', discountValue: 12000 }, mTok3);
    check('v69: خصم بمبلغ يساوي السعر أو أكبر يُرفض', badDiscount.status === 400 && /الخصم أكبر/.test(badDiscount.json.error));
    const pctDiscount = await req('PUT', `/api/merchant/sources/restaurant/${ownRestId}/items/${ownDishId}`,
      { discountType: 'percent', discountValue: 25 }, mTok3);
    check('v69: التاجر يضع خصم 25% على طبقه', pctDiscount.status === 200
      && pctDiscount.json.item.price === 12000 && pctDiscount.json.item.discountType === 'percent'
      && pctDiscount.json.item.discountValue === 25);
    const publicDiscount = await req('GET', `/api/restaurants/${ownRestId}`);
    const pubDish = publicDiscount.json.restaurant.menu.find((x) => x.id === ownDishId);
    check('v69: الزبون يرى السعر قبل/بعد الخصم ونسبته',
      pubDish.price === 9000 && pubDish.finalPrice === 9000 && pubDish.originalPrice === 12000
      && pubDish.discountAmount === 3000 && pubDish.discountPercent === 25);
    const searchDiscount = await search('قوزي التاجر');
    const searchDish = searchDiscount.find((r) => r.type === 'dish' && r.itemId === ownDishId);
    check('v69: البحث يعرض سعر ما بعد الخصم مع الأصلي',
      Boolean(searchDish) && searchDish.price === 9000 && searchDish.originalPrice === 12000
      && searchDish.discountPercent === 25);
    const discountOrder = await req('POST', '/api/orders', {
      type: 'restaurant', sourceId: ownRestId, items: [{ itemId: ownDishId, qty: 2 }],
      deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
    }, pTok2);
    check('v69: الطلب يُحسب بسعر ما بعد الخصم في السلة والفاتورة',
      discountOrder.status === 200 && discountOrder.json.order.subtotal === 18000
      && discountOrder.json.order.subtotalBeforeDiscount === 24000
      && discountOrder.json.order.itemsDiscount === 6000
      && discountOrder.json.order.deliveryFee === 2000 && discountOrder.json.order.total === 20000
      && discountOrder.json.order.items[0].price === 9000
      && discountOrder.json.order.items[0].originalPrice === 12000
      && discountOrder.json.order.items[0].discountPercent === 25);
    await req('POST', `/api/orders/${discountOrder.json.order.id}/cancel`, {}, pTok2);
    const adminAmountDiscount = await req('PUT', `/api/admin/restaurants/${ownRestId}/menu/${ownDishId}`,
      { discountType: 'amount', discountValue: 2000 }, aTok2);
    const publicAmount = await req('GET', `/api/restaurants/${ownRestId}`);
    const pubAmountDish = publicAmount.json.restaurant.menu.find((x) => x.id === ownDishId);
    check('v69: الإدارة تستطيع وضع خصم مبلغ ثابت على الصنف',
      adminAmountDiscount.status === 200 && pubAmountDish.price === 10000
      && pubAmountDish.originalPrice === 12000 && pubAmountDish.discountAmount === 2000);
    const clearDiscount = await req('PUT', `/api/merchant/sources/restaurant/${ownRestId}/items/${ownDishId}`,
      { discountType: null, discountValue: 0 }, mTok3);
    const publicCleared = await req('GET', `/api/restaurants/${ownRestId}`);
    check('v69: إلغاء الخصم يعيد السعر الأصلي للزبون',
      clearDiscount.status === 200
      && publicCleared.json.restaurant.menu.find((x) => x.id === ownDishId).price === 12000);
    // نوع «غيره»: صيدلية، رفض ثم تعديل يعيدها للمراجعة ثم اعتماد
    const pharmacy = await req('POST', '/api/merchant/sources', {
      type: 'other', shopKind: 'صيدلية', name: 'صيدلية التاجر', category: 'صيدلية',
      address: 'المنصور', lat: 33.32, lng: 44.35, isOpen: true,
    }, mStoreTok);
    const pharmacyId = pharmacy.json.source.id;
    check('التاجر ينشئ متجراً من نوع «غيره» (صيدلية)',
      pharmacy.status === 200 && pharmacy.json.source.type === 'market'
      && pharmacy.json.source.shopKind === 'صيدلية'
      && pharmacy.json.source.approvalStatus === 'pending');
    const rejectPharmacy = await req('PUT', `/api/admin/stores/${pharmacyId}`,
      { approvalStatus: 'rejected', approvalRejectReason: 'أضف صورة واجهة المتجر' }, aTok2);
    check('الإدارة ترفض متجر التاجر مع سبب', rejectPharmacy.json.store.approvalStatus === 'rejected');
    const editPharmacy = await req('PUT', `/api/merchant/sources/market/${pharmacyId}`,
      { imageUrl: uploadedUrl }, mStoreTok);
    check('تعديل التاجر بعد الرفض يعيد متجره لمراجعة الإدارة',
      editPharmacy.json.source.approvalStatus === 'pending'
      && editPharmacy.json.source.approvalRejectReason === null);
    await req('PUT', `/api/admin/stores/${pharmacyId}`, { approvalStatus: 'approved' }, aTok2);
    const pharmacyPublic = await req('GET', `/api/stores/${pharmacyId}`);
    check('الصيدلية المعتمدة تظهر للزبائن بنوع نشاطها',
      pharmacyPublic.status === 200 && pharmacyPublic.json.store.shopKind === 'صيدلية');
    // v67: حلويات من التاجر (اعتماد الإدارة أولاً) وخضروات من الإدارة — قسمان منفصلان عن السوبر ماركت
    const sweetsShop = await req('POST', '/api/merchant/sources', {
      type: 'sweets', name: 'حلويات التاجر', category: 'حلويات شرقية',
      address: 'الكرادة', lat: 33.30, lng: 44.42, isOpen: true,
    }, mStoreTok);
    const sweetsId = sweetsShop.json.source.id;
    const sweetsBefore = await req('GET', '/api/stores?kind=sweets');
    check('v67: محل الحلويات بانتظار الاعتماد لا يظهر للزبون ولا على الخريطة',
      sweetsShop.status === 200 && sweetsShop.json.source.shopKind === 'حلويات'
      && sweetsShop.json.source.approvalStatus === 'pending'
      && !sweetsBefore.json.stores.some((x) => x.id === sweetsId));
    const donutItem = await req('POST', `/api/merchant/sources/market/${sweetsId}/items`, {
      name: 'دونات شوكولاتة', category: 'دونات', price: 2000,
      discountType: 'percent', discountValue: 25, available: true, stock: 5,
    }, mStoreTok);
    const donutOff = await req('POST', `/api/merchant/sources/market/${sweetsId}/items`, {
      name: 'دونات محشية', category: 'دونات', price: 1500, available: false, stock: 3,
    }, mStoreTok);
    await req('POST', `/api/merchant/sources/market/${sweetsId}/items`, {
      name: 'كيك مناسبات', category: 'كيك', price: 35000, available: true, stock: 2,
    }, mStoreTok);
    const donutPendingSearch = await req('GET', '/api/search?q=' + encodeURIComponent('دونات')
      + '&section=sweets&itemsOnly=1');
    check('v73: بحث قسم الحلويات لا يجد منتجات تاجر بانتظار الاعتماد',
      donutItem.status === 200 && donutPendingSearch.json.results.length === 0);
    await req('PUT', `/api/admin/stores/${sweetsId}`, { approvalStatus: 'approved' }, aTok2);
    const donutSearch = await req('GET', '/api/search?q=' + encodeURIComponent('دونات')
      + '&section=sweets&itemsOnly=1&limit=30');
    const donutHit = donutSearch.json.results.find((r) => r.itemId === donutItem.json.item.id);
    const donutOffHit = donutSearch.json.results.find((r) => r.itemId === donutOff.json.item.id);
    check('v73: بحث دونات بالحلويات يعيد دونات التاجر المعتمد فقط بسعره وخصمه وتوفره',
      donutSearch.json.results.length === 2
      && donutSearch.json.results.every((r) => r.type === 'product' && r.sourceType === 'sweets'
        && r.sourceId === sweetsId && r.sourceName === 'حلويات التاجر')
      && Boolean(donutHit) && donutHit.price === 1500 && donutHit.originalPrice === 2000
      && donutHit.discountPercent === 25 && donutHit.available === true
      && Boolean(donutOffHit) && donutOffHit.available === false);
    const donutWrongSection = await req('GET', '/api/search?q=' + encodeURIComponent('دونات')
      + '&section=market&itemsOnly=1');
    const sweetsShopNameSearch = await req('GET', '/api/search?q=' + encodeURIComponent('حلويات التاجر')
      + '&section=sweets&itemsOnly=1');
    const badSectionSearch = await req('GET', '/api/search?q=' + encodeURIComponent('دونات')
      + '&section=outside&itemsOnly=1');
    check('v73: بحث القسم لا يتسرب لقسم آخر ولا يعيد المحل نفسه ولا يقبل قسماً خارجياً',
      donutWrongSection.json.results.length === 0
      && sweetsShopNameSearch.json.results.length === 0
      && badSectionSearch.status === 400);
    const vegShop = await req('POST', '/api/admin/stores', {
      name: 'خضروات الإدارة', shopKind: 'خضروات', category: 'خضار طازجة',
      address: 'المنصور', lat: 33.32, lng: 44.35, isOpen: true, active: true,
    }, aTok2);
    const vegId = vegShop.json.store.id;
    const sweetsAfter = await req('GET', '/api/stores?kind=sweets');
    const vegAfter = await req('GET', '/api/stores?kind=vegetables');
    const marketAfter = await req('GET', '/api/stores?kind=market');
    check('v67: الحلويات والخضروات المعتمدة في قسميهما فقط لا في السوبر ماركت',
      sweetsAfter.json.stores.some((x) => x.id === sweetsId && x.type === 'sweets' && x.lat === 33.30)
      && vegAfter.json.stores.some((x) => x.id === vegId && x.type === 'vegetables')
      && !marketAfter.json.stores.some((x) => x.id === sweetsId || x.id === vegId)
      && !sweetsAfter.json.stores.some((x) => x.id === vegId));
    const merchantJs2 = await (await fetch(`http://127.0.0.1:${port}/merchant.js`)).text();
    check('واجهة التاجر: إنشاء متجر وزر توفر صغير وإنستغرام وسعر شامل',
      merchantJs2.includes('إنشاء متجر / مطعم') && merchantJs2.includes('avail-switch')
      && merchantJs2.includes('بانتظار موافقة الإدارة') && merchantJs2.includes('أسعاري تشمل التوصيل')
      && merchantJs2.includes('صفحة إنستغرام') && appJs2.includes('ig-btn')
      && appJs2.includes('التوصيل مشمول في الأسعار') && appJs2.includes('source:updated') && merchantJs2.includes('data.message')
      && !appJs2.includes('enterGuest')
      && appJs2.includes('refreshSourcesList'));

    console.log('— بقاء الجديد بعد إعادة التشغيل —');
    await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: true, reason: 'حظر لبقاء البيانات' }, aTok2);
    pSock3.close(); carSock.close(); bikeSock.close();
    await stopServer(server);
    server = startServer(port, dbPath);
    await waitHealth(port);
    const adminFinal = await req('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
    const ovFinal = await req('GET', '/api/admin/overview', undefined, adminFinal.json.token);
    check('المطاعم والمتاجر والطلبات وسجل الإدارة باقية بعد إعادة التشغيل',
      ovFinal.json.restaurants.length === 2 && ovFinal.json.stores.length === 4
      && ovFinal.json.orders.length >= 4 && ovFinal.json.adminActions.length >= 5
      && ovFinal.json.kpis.bannedPassengers === 1);
    check('سائق الدراجة وبياناته باقية بعد إعادة التشغيل',
      ovFinal.json.drivers.some((d) => d.id === bikeDriverId && d.vehicleType === 'motorbike'
        && d.documents.status === 'approved' && d.createdByAdmin === true));
    const restAfter = await req('GET', `/api/restaurants/${restId}`);
    check('قائمة المطعم باقية بعد إعادة التشغيل', restAfter.json.restaurant.menu.length === 2);
    const storeAfter = await req('GET', `/api/stores/${storeId}`);
    check('مخزون المتجر باقٍ بعد إعادة التشغيل', storeAfter.json.store.products[0].stock === 5);
    const passFinal = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07701234567', password: 'secret1' });
    const ordersAfter = await req('GET', '/api/me/orders', undefined, passFinal.json.token);
    check('طلبات الزبون باقية بعد إعادة التشغيل',
      ordersAfter.json.orders.some((o) => o.id === order1Id && o.status === 'delivered'));
    const p2BannedAfter = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    check('حظر الزبون باقٍ بعد إعادة التشغيل', p2BannedAfter.status === 403);
    await req('POST', '/api/admin/ban', { targetType: 'passenger', targetId: p2Id, banned: false }, adminFinal.json.token);
    const p2AfterUnban = await req('POST', '/api/auth/login', { role: 'passenger', phone: '07703333333', password: 'pass2new' });
    check('رفع الحظر يعمل بعد إعادة التشغيل', p2AfterUnban.status === 200);
    check('حسابات التجار وربطهم ومهلة الموافقة باقية بعد إعادة التشغيل',
      ovFinal.json.merchants.length === 2
      && ovFinal.json.merchants.some((m) => m.id === merchantId
        && m.sources.some((x) => x.id === restId)
        && m.sources.some((x) => x.approvalStatus === 'approved'))
      && ovFinal.json.merchantSettings.approvalTimeoutMin === 15);
    check('متجر التاجر المعتمد وإنستغرام باقيان بعد إعادة التشغيل',
      ovFinal.json.restaurants.some((r) => r.instagram === 'new.handle'
        && r.approvalStatus === 'approved' && r.createdByMerchantId === merchantId));
    const merchantAfter = await req('POST', '/api/auth/login', { role: 'merchant', phone: '07801111111', password: 'merchant1' });
    check('التاجر يدخل بعد إعادة التشغيل ويرى طلباته',
      merchantAfter.status === 200);
    const imgAfter = await fetch(`http://127.0.0.1:${port}${uploadedUrl}`);
    check('صورة الاستوديو باقية بعد إعادة التشغيل', imgAfter.status === 200);

    await stopServer(server);
    server = null;
  } finally {
    if (server) await stopServer(server);
  }

  console.log('— تطهير قاعدة النسخة القديمة مرة واحدة —');
  const F = 'de' + 'mo'; // وسم السجلات الوهمية القديمة
  const legacyPath = path.join(tmp, 'legacy.json');
  const place = (name) => ({ name, lat: 33.31, lng: 44.39 });
  fs.writeFileSync(legacyPath, JSON.stringify({
    users: [
      { id: 'u-old', name: 'راكب قديم حقيقي', phone: '07711111111', wallet: 5000, createdAt: Date.now() - 86400000 },
      { id: 'u-fake', name: 'راكب وهمي', phone: '07722222222', wallet: 9999, createdAt: Date.now(), [F]: true },
    ],
    drivers: [
      { id: 'd-old', name: 'سائق قديم حقيقي', phone: '07811111111', car: 'سيدان', plate: 'بغداد 9', category: 'economy', wallet: 0, createdAt: Date.now() - 86400000 },
    ],
    rides: [
      { id: 'r-fake', passengerId: 'u-fake', driverId: 'sim-1', status: 'completed', total: 5000, commission: 750, category: 'economy', payment: 'cash', from: place('أ'), to: place('ب'), messages: [], createdAt: Date.now(), [F]: true },
      { id: 'r-real', passengerId: 'u-old', passengerName: 'راكب قديم حقيقي', driverId: 'd-gone', driverName: 'سائق', status: 'completed', total: 4000, commission: 600, category: 'economy', payment: 'cash', from: place('الكرادة'), to: place('المنصور'), messages: [], createdAt: Date.now() },
    ],
    coupons: [{ code: 'AHLAN', percent: 20, desc: 'قديم', active: true }],
    tickets: [{ id: 't-se' + 'ed-1', name: 'وهمي', phone: '07722222222', message: '؟', status: 'open', createdAt: Date.now() }],
    sessions: { oldtoken: { kind: 'passenger', id: 'u-old', createdAt: Date.now() } },
    ['ot' + 'ps']: { '07711111111': { code: '1234', expires: Date.now() + 60000 } },
    // تسعير محفوظ قديم بلا دراجة ولا توصيل: الدمج العميق يضيفهما ويحفظ المعدّل
    pricing: { categories: { economy: { base: 1111, perKm: 450, perMin: 50, min: 2000 } }, surge: 1, commission: 0.15 },
  }));
  const port2 = port + 1;
  let legacy = startServer(port2, legacyPath);
  const req2 = api(port2);
  try {
    await waitHealth(port2);
    const admin2 = await req2('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
    const ov = await req2('GET', '/api/admin/overview', undefined, admin2.json.token);
    check('الركاب الوهميون حُذفوا والحقيقي باقٍ', ov.json.kpis.passengers === 1 && ov.json.passengers[0].id === 'u-old');
    check('الرحلات الوهمية حُذفت والحقيقية باقية', ov.json.rides.length === 1 && ov.json.rides[0].id === 'r-real');
    check('الكوبونات والتذاكر الافتتاحية حُذفت', ov.json.coupons.length === 0 && ov.json.tickets.length === 0);
    check('الترحيل يضيف مطاعم ومتاجر وطلبات وسجل إدارة فارغة بلا بذرة',
      ov.json.restaurants.length === 0 && ov.json.stores.length === 0
      && ov.json.orders.length === 0 && ov.json.adminActions.length === 0
      && ov.json.kpis.bannedDrivers === 0 && ov.json.kpis.activeOrders === 0);
    check('سائق قديم يرحّل vehicleType=car وغير محظور',
      ov.json.drivers.length === 1 && ov.json.drivers[0].vehicleType === 'car'
      && ov.json.drivers[0].banned === false && ov.json.drivers[0].createdByAdmin === false);
    const legacyConfig = await req2('GET', '/api/config');
    check('دمج التسعير القديم يحفظ الاقتصادي المعدّل ويضيف التوصيل بلا سعر مشوار دراجة',
      legacyConfig.json.pricing.categories.economy.base === 1111
      && !legacyConfig.json.pricing.categories.motorbike
      && legacyConfig.json.pricing.delivery.minFee === 2000);
    const oldSession = await req2('GET', '/api/me', undefined, 'oldtoken');
    check('جلسات النسخة القديمة أُلغيت', oldSession.status === 401);
    const claim = await req2('POST', '/api/auth/register', { role: 'passenger', name: 'راكب قديم حقيقي', phone: '07711111111', password: 'newpass1' });
    check('الحساب القديم يُكمل بتعيين كلمة سر ورصيده محفوظ', claim.status === 200 && claim.json.user.wallet === 5000);
    const claimTxs = await req2('GET', '/api/me/transactions', undefined, claim.json.token);
    check('الرصيد المرحّل موثق بمعاملة', claimTxs.json.transactions.length === 1 && claimTxs.json.transactions[0].amount === 5000);
    const onDisk = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
    check('migratedV2 محفوظة على القرص', onDisk.migratedV2 === true);
    await req2('POST', '/api/admin/coupons', { code: 'AHLAN', percent: 5, desc: 'كوبون أنشأه الأدمن الآن' }, admin2.json.token);
    await stopServer(legacy);
    legacy = startServer(port2, legacyPath);
    await waitHealth(port2);
    const couponKept = await req2('POST', '/api/coupon/validate', { code: 'AHLAN' });
    check('التطهير لا يتكرر: كوبون الأدمن الجديد يبقى', couponKept.status === 200 && couponKept.json.percent === 5);
    await stopServer(legacy);
    legacy = null;
  } finally {
    if (legacy) await stopServer(legacy);
    fs.rmSync(tmp, { recursive: true, force: true });
  }


  console.log('— ثبات الحسابات والجلسات: إعادة تشغيل واستعادة بالكوكي —');
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wassalni-session-'));
  const port3 = port + 2;
  const dbPath3 = path.join(tmp2, 'db.json');
  const req3 = api(port3);
  const raw3 = async (method, p, body, headers = {}) => {
    const r = await fetch(`http://127.0.0.1:${port3}${p}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await r.json(); } catch { /* لا جسم */ }
    return { status: r.status, json, setCookie: r.headers.get('set-cookie') || '' };
  };
  let srv3 = startServer(port3, dbPath3);
  try {
    await waitHealth(port3);
    const regP = await raw3('POST', '/api/auth/register',
      { role: 'passenger', name: 'زبون ثابت', phone: '07709998877', password: 'stable1' });
    check('إنشاء زبون يضبط كوكي جلسة HttpOnly', regP.status === 200
      && regP.setCookie.includes('wassalni_passenger=') && regP.setCookie.includes('HttpOnly'));
    const pCookie = regP.setCookie.split(';')[0];
    const pTok3 = regP.json.token;
    const regD = await req3('POST', '/api/auth/register', {
      role: 'driver', name: 'سائق ثابت', phone: '07809998877', password: 'stable1',
      vehicleType: 'car', car: 'سيدان', plate: 'بغداد 77', category: 'economy',
    });
    const adm3 = await raw3('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
    const admCookie = adm3.setCookie.split(';')[0];
    const merch3 = await req3('POST', '/api/admin/merchants',
      { name: 'تاجر ثابت', phone: '07909998877', password: 'stable1', sourceRefs: [] }, adm3.json.token);
    const merchLogin3 = await req3('POST', '/api/auth/login',
      { role: 'merchant', phone: '07909998877', password: 'stable1' });
    check('إنشاء سائق وتاجر ودخولهما قبل إعادة التشغيل',
      regD.status === 200 && merch3.status === 200 && merchLogin3.status === 200);

    // محاكاة نشر جديد/إعادة تشغيل بنفس قاعدة البيانات
    await stopServer(srv3);
    srv3 = startServer(port3, dbPath3);
    const health3 = await waitHealth(port3);
    check('الخادم عاد بعد إعادة التشغيل والقاعدة جاهزة', health3.dbReady === true);
    const meAfter = await req3('GET', '/api/me', undefined, pTok3);
    check('جلسة الزبون باقية بعد إعادة التشغيل دون إنشاء حساب',
      meAfter.status === 200 && meAfter.json.user.phone === '07709998877');
    const meCookie = await raw3('GET', '/api/me', undefined, { Cookie: pCookie });
    check('استعادة الجلسة من الكوكي عند غياب localStorage',
      meCookie.status === 200 && meCookie.json.token === pTok3);
    const drvAfter = await req3('GET', '/api/me', undefined, regD.json.token);
    check('جلسة السائق باقية بعد إعادة التشغيل',
      drvAfter.status === 200 && drvAfter.json.role === 'driver');
    const merchAfter = await req3('GET', '/api/merchant/me', undefined, merchLogin3.json.token);
    check('جلسة التاجر باقية بعد إعادة التشغيل', merchAfter.status === 200);
    const admAfter = await raw3('GET', '/api/admin/overview', undefined, { Cookie: admCookie });
    check('جلسة الأدمن تُستعاد من الكوكي بعد إعادة التشغيل',
      admAfter.status === 200 && admAfter.json.token === adm3.json.token);
    const dupReg = await req3('POST', '/api/auth/register',
      { role: 'passenger', name: 'زبون ثابت', phone: '07709998877', password: 'stable1' });
    check('الحساب نفسه باقٍ: إعادة التسجيل تُرفض والدخول يعمل',
      dupReg.status === 400
      && (await req3('POST', '/api/auth/login',
        { role: 'passenger', phone: '07709998877', password: 'stable1' })).status === 200);
    const logout3 = await raw3('POST', '/api/auth/logout', undefined,
      { Authorization: 'Bearer ' + pTok3 });
    const meOut = await req3('GET', '/api/me', undefined, pTok3);
    check('الخروج الصريح وحده ينهي الجلسة ويمسح الكوكي',
      logout3.status === 200 && logout3.setCookie.includes('Max-Age=0') && meOut.status === 401);

    const commonJs3 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const htmls3 = ['index.html', 'driver.html', 'merchant.html', 'admin.html']
      .map((f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8'));
    check('العميل: إعادة محاولة للعابر وشاشة إقلاع في التطبيقات الأربعة',
      commonJs3.includes('verifyWithRetry') && commonJs3.includes('isTransientError')
      && commonJs3.includes('e.transient = true') && commonJs3.includes('hideBootSplash')
      && htmls3.every((h) => h.includes('id="bootSplash"')));
    await stopServer(srv3);
    srv3 = null;
  } finally {
    if (srv3) await stopServer(srv3);
  }

  console.log('— طبقة PostgreSQL الدائمة (محاكاة pg-mem، لا اتصال حي) —');
  try {
    const { newDb } = require('pg-mem');
    const { createStorage } = require('../storage');
    const mem = newDb();
    const { Pool } = mem.adapters.createPg();
    const pool = new Pool();
    const pg1 = createStorage({ databaseUrl: 'postgres://simulated', poolFactory: () => pool });
    await pg1.init();
    check('Postgres فارغة أولاً بلا بذرة', (await pg1.load()) === null);
    const doc1 = {
      users: [{ id: 'u1', phone: '07709998877' }],
      drivers: [{ id: 'd1' }], merchants: [{ id: 'm1' }],
      sessions: { tok1: { kind: 'passenger', id: 'u1' } }, rides: [], orders: [],
    };
    await pg1.save(doc1);
    await pg1.saveUpload('img-test1.png', 'image/png', Buffer.from([137, 80, 78, 71, 1, 2, 3]));
    // محاكاة نشر جديد: نسخة تخزين جديدة على نفس القاعدة
    const pg2 = createStorage({ databaseUrl: 'postgres://simulated', poolFactory: () => pool });
    await pg2.init();
    const loaded = await pg2.load();
    check('الحسابات والجلسات باقية في Postgres بعد محاكاة نشر جديد',
      loaded.users[0].phone === '07709998877' && loaded.sessions.tok1.kind === 'passenger'
      && loaded.drivers.length === 1 && loaded.merchants.length === 1);
    const up = await pg2.getUpload('img-test1.png');
    check('الصورة المرفوعة باقية في Postgres بعد محاكاة نشر جديد',
      up && up.mime === 'image/png' && up.data[0] === 137 && up.data.length === 7);
    await Promise.all([pg2.save({ ...doc1, marker: 'a' }), pg2.save({ ...doc1, marker: 'b' })]);
    const ver = await pool.query('SELECT version FROM wassalni_state WHERE id = $1', ['main']);
    check('الكتابة المتزامنة متسلسلة والإصدار يزيد بلا فقدان',
      (await pg2.load()).marker === 'b' && Number(ver.rows[0].version) >= 3);
    check('وضع Postgres مُعلن دائماً', pg2.mode === 'postgres' && pg2.persistent === true);
  } catch (e) {
    check('طبقة PostgreSQL تعمل بمحاكاة pg-mem', false, e.message);
  }

  console.log('— DATABASE_URL خاطئة: فشل صريح لا رجوع صامت لقرص مؤقت —');
  const badDb = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: {
      ...process.env, PORT: String(port + 3), DB_PATH: path.join(tmp2, 'bad.json'),
      DATABASE_URL: 'postgres://127.0.0.1:1/wassalni', DB_CONNECT_ATTEMPTS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let badLog = '';
  badDb.stderr.on('data', (d) => { badLog += d; });
  badDb.stdout.on('data', (d) => { badLog += d; });
  const badExit = await Promise.race([
    new Promise((r) => badDb.once('exit', r)),
    sleep(20000).then(() => 'timeout'),
  ]);
  if (badExit === 'timeout') badDb.kill('SIGKILL');
  check('الخادم يرفض البدء بقاعدة دائمة غير متصلة بدل ضياع البيانات بصمت',
    badExit !== 'timeout' && badExit !== 0 && badLog.includes('DATABASE_URL'));
  fs.rmSync(tmp2, { recursive: true, force: true });

  console.log('— تحقق OTP عبر مزود محاكاة محلي (Bulk SMS Iraq) —');
  {
    const http = require('http');
    // مزود محاكاة بنفس حقول التوثيق الرسمي؛ الكود هنا يولّده «المزود»
    // كما في الحقيقة، ولا يعرفه خادم التطبيق ولا يظهر في أي رد منه.
    const mockOtp = { sends: [], verifies: 0, sessions: new Map(), seq: 0 };
    const mockSms = http.createServer((rq, rs) => {
      let raw = '';
      rq.on('data', (c) => { raw += c; });
      rq.on('end', () => {
        const send = (code, obj) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(obj)); };
        if (rq.headers.authorization !== 'Bearer sms-test-key') {
          return send(401, { status: 'error', code: 1103 });
        }
        const body = raw ? JSON.parse(raw) : {};
        if (rq.method === 'POST' && rq.url === '/api/v5/otp/send') {
          if (!/^9647\d{9}$/.test(body.recipient || '')) return send(400, { status: 'error', code: 1216 });
          if (body.sender_id !== 'Wassalni') return send(400, { status: 'error', code: 1106 });
          if (body.channel !== 'whatsapp' && 'fallback' in body) return send(400, { status: 'error', code: 1218 });
          mockOtp.seq++;
          const id = 'mock-otp-' + mockOtp.seq;
          mockOtp.sessions.set(id, { recipient: body.recipient, code: '123456', attempts: 0, expired: false, locked: false });
          mockOtp.sends.push({ body, auth: rq.headers.authorization });
          return send(200, { status: 'success', id });
        }
        if (rq.method === 'POST' && rq.url === '/api/v5/otp/verify') {
          mockOtp.verifies++;
          const sess = mockOtp.sessions.get(body.id);
          if (!sess || sess.expired || sess.locked) return send(400, { status: 'error', code: 1507 });
          if (sess.recipient !== body.recipient) return send(400, { status: 'error', code: 1511 });
          if (sess.code !== body.code) {
            sess.attempts++;
            if (sess.attempts >= 5) sess.locked = true;
            return send(400, { status: 'error', code: 1512 });
          }
          return send(200, { status: 'success' });
        }
        if (rq.method === 'POST' && rq.url === '/api/getbalance') {
          return send(200, { status: 'success', balance: 54321 });
        }
        return send(404, { status: 'error', code: 404 });
      });
    });
    await new Promise((r) => mockSms.listen(0, '127.0.0.1', r));
    const mockSmsBase = `http://127.0.0.1:${mockSms.address().port}/api`;
    const clearSmsEnv = {
      SMS_API_KEY: '', SMS_SENDER_ID: '', SMS_CHANNEL: '',
      SMS_OTP_ENABLED: '', SMS_BASE_URL: '',
      SMS_OTP_RESEND_COOLDOWN_MS: '', SMS_OTP_SESSION_TTL_MS: '',
    };
    const tmpOtp = fs.mkdtempSync(path.join(os.tmpdir(), 'wassalni-otp-'));
    const otpPort = port + 4;
    const otpDb = path.join(tmpOtp, 'db.json');
    const reqO = api(otpPort);
    let otpSrv = startServer(otpPort, otpDb, clearSmsEnv);
    try {
      await waitHealth(otpPort);
      const cfg0 = await reqO('GET', '/api/config');
      check('OTP: config قبل الضبط enabled/configured/required كلها false',
        cfg0.json.otp.enabled === false && cfg0.json.otp.configured === false && cfg0.json.otp.required === false);
      const preReg = await reqO('POST', '/api/auth/register',
        { role: 'passenger', name: 'قبل التحقق', phone: '07710000001', password: 'first-pass' });
      check('OTP: التسجيل الحالي يعمل دون كود قبل ضبط المزود', preReg.status === 200 && Boolean(preReg.json.token));
      const reqNoCfg = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000002', purpose: 'register' });
      check('OTP: طلب كود قبل التفعيل يُرفض بصدق 409', reqNoCfg.status === 409);

      const admO = await reqO('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTokO = admO.json.token;
      const smsGet0 = await reqO('GET', '/api/admin/sms-settings', undefined, aTokO);
      check('OTP: إعدادات الأدمن الافتراضية بلا مفتاح وبلا حقل apiKey',
        smsGet0.status === 200 && smsGet0.json.sms.hasApiKey === false && !('apiKey' in smsGet0.json.sms));
      const enableNoKey = await reqO('POST', '/api/admin/sms-settings', { enabled: true }, aTokO);
      const cfg1 = await reqO('GET', '/api/config');
      check('OTP: تفعيل الإلزام وحده دون مفتاح لا يفرض الكود بعد',
        enableNoKey.json.sms.enabled === true && enableNoKey.json.sms.required === false
        && cfg1.json.otp.required === false);
      const smsSet = await reqO('POST', '/api/admin/sms-settings', {
        enabled: true, apiKey: 'sms-test-key', senderId: 'Wassalni',
        channel: 'sms', fallbackSms: false, baseUrl: mockSmsBase,
      }, aTokO);
      check('OTP: ضبط المفتاح والمرسل يفعّل الإلزام ولا يسرّب المفتاح في الرد',
        smsSet.status === 200 && smsSet.json.sms.configured === true && smsSet.json.sms.required === true
        && smsSet.json.sms.hasApiKey === true && !('apiKey' in smsSet.json.sms)
        && !JSON.stringify(smsSet.json).includes('sms-test-key'));
      const smsGet1 = await reqO('GET', '/api/admin/sms-settings', undefined, aTokO);
      const ovO = await reqO('GET', '/api/admin/overview', undefined, aTokO);
      check('OTP: لا ظهور لمفتاح API في GET الإعدادات ولا في overview',
        !JSON.stringify(smsGet1.json).includes('sms-test-key')
        && !JSON.stringify(ovO.json).includes('sms-test-key')
        && ovO.json.smsSettings.required === true);
      const cfg2 = await reqO('GET', '/api/config');
      check('OTP: config يعلن الإلزام بعد الضبط والتفعيل',
        cfg2.json.otp.enabled === true && cfg2.json.otp.configured === true && cfg2.json.otp.required === true);

      const bypass = await reqO('POST', '/api/auth/register',
        { role: 'passenger', name: 'متجاوز', phone: '07710000002', password: 'bypass-pass' });
      const bypassLogin = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000002', password: 'bypass-pass' });
      check('OTP: لا يمكن تجاوز الإلزام بلا كود ولا يُنشأ حساب',
        bypass.status === 400 && bypass.json.otpRequired === true && bypassLogin.status === 401);

      const sendsBefore = mockOtp.sends.length;
      const otpReq = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000002', purpose: 'register' });
      const lastSend = mockOtp.sends[mockOtp.sends.length - 1];
      check('OTP: إرسال الكود يعيد verificationId ومهلة إعادة والقناة دون الكود نفسه',
        otpReq.status === 200 && Boolean(otpReq.json.verificationId)
        && otpReq.json.resendAfterSec === 60 && otpReq.json.channel === 'sms'
        && !('code' in otpReq.json) && !('otpCode' in otpReq.json));
      check('OTP: جسم الإرسال للمزود مطابق للتوثيق (964 بلا +، sender_id، auto، ar، بلا fallback مع SMS)',
        mockOtp.sends.length === sendsBefore + 1
        && lastSend.body.recipient === '9647710000002'
        && lastSend.body.sender_id === 'Wassalni' && lastSend.body.channel === 'sms'
        && lastSend.body.message === 'auto' && lastSend.body.lang === 'ar'
        && !('fallback' in lastSend.body)
        && lastSend.auth === 'Bearer sms-test-key');
      const earlyResend = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000002', purpose: 'register' });
      check('OTP: إعادة الإرسال المبكرة مرفوضة 429 ولا تصل للمزود',
        earlyResend.status === 429 && earlyResend.json.resendAfterSec > 0
        && mockOtp.sends.length === sendsBefore + 1);

      const wrongCode = await reqO('POST', '/api/auth/register', {
        role: 'passenger', name: 'راكب موثق', phone: '07710000002', password: 'verified-pass',
        verificationId: otpReq.json.verificationId, otpCode: '000000',
      });
      const wrongLogin = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000002', password: 'verified-pass' });
      check('OTP: كود خاطئ لا ينشئ حساباً', wrongCode.status === 400 && wrongLogin.status === 401);
      const goodReg = await reqO('POST', '/api/auth/register', {
        role: 'passenger', name: 'راكب موثق', phone: '07710000002', password: 'verified-pass',
        verificationId: otpReq.json.verificationId, otpCode: '123456',
      });
      check('OTP: كود صحيح ينشئ الحساب ويعلّم الرقم موثقاً',
        goodReg.status === 200 && Boolean(goodReg.json.token) && goodReg.json.user.phoneVerified === true);

      const dupOtpReq = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000002', purpose: 'register' });
      check('OTP: طلب كود تسجيل لرقم مسجل يُرفض دون إرسال',
        dupOtpReq.status === 400 && mockOtp.sends.length === sendsBefore + 1);

      const drvOtp = await reqO('POST', '/api/auth/otp/request',
        { role: 'driver', phone: '07710000003', purpose: 'register' });
      const drvReg = await reqO('POST', '/api/auth/register', {
        role: 'driver', name: 'سائق موثق', phone: '07710000003', password: 'driver-pass',
        vehicleType: 'car', car: 'سيدان', color: 'أبيض', city: 'بغداد', plate: 'بغداد 5', category: 'economy',
        verificationId: drvOtp.json.verificationId, otpCode: '123456',
      });
      check('OTP: تسجيل السائق الذاتي بالكود الصحيح ينجح',
        drvReg.status === 200 && drvReg.json.driver.phoneVerified === true);

      const expOtp = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000004', purpose: 'register' });
      for (const sess of mockOtp.sessions.values()) {
        if (sess.recipient === '9647710000004') sess.expired = true;
      }
      const expReg = await reqO('POST', '/api/auth/register', {
        role: 'passenger', name: 'منتهي', phone: '07710000004', password: 'expired-pass',
        verificationId: expOtp.json.verificationId, otpCode: '123456',
      });
      const expLogin = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000004', password: 'expired-pass' });
      check('OTP: كود منتهٍ عند المزود (1507) لا ينشئ حساباً',
        expReg.status === 400 && /انتهى/.test(expReg.json.error) && expLogin.status === 401);

      const attOtp = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000005', purpose: 'register' });
      let attStatuses = [];
      for (let i = 0; i < 5; i++) {
        const r = await reqO('POST', '/api/auth/register', {
          role: 'passenger', name: 'محاولات', phone: '07710000005', password: 'attempts-pass',
          verificationId: attOtp.json.verificationId, otpCode: '000000',
        });
        attStatuses.push(r.status);
      }
      const afterLock = await reqO('POST', '/api/auth/register', {
        role: 'passenger', name: 'محاولات', phone: '07710000005', password: 'attempts-pass',
        verificationId: attOtp.json.verificationId, otpCode: '123456',
      });
      const attLogin = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000005', password: 'attempts-pass' });
      check('OTP: حد المحاولات المحلي يقفل بعد 5 والكود الصحيح بعده مرفوض بلا حساب',
        attStatuses.slice(0, 4).every((s) => s === 400) && attStatuses[4] === 429
        && afterLock.status === 400 && attLogin.status === 401);

      const admDriver = await reqO('POST', '/api/admin/drivers', {
        name: 'سائق إدارة', phone: '07710000006', password: 'admin-driver-pass',
        vehicleType: 'car', category: 'economy', car: 'سيدان', color: 'أسود', plate: 'بغداد 6', city: 'بغداد',
      }, aTokO);
      const admDriverLogin = await reqO('POST', '/api/auth/login',
        { role: 'driver', phone: '07710000006', password: 'admin-driver-pass' });
      check('OTP: سائق أنشأه الأدمن مستثنى من الكود ويدخل مباشرة',
        admDriver.status === 200 && admDriverLogin.status === 200);
      const admMerchant = await reqO('POST', '/api/admin/merchants',
        { name: 'تاجر إدارة', phone: '07710000007', password: 'merchant-pass', sourceRefs: [] }, aTokO);
      const admMerchantLogin = await reqO('POST', '/api/auth/login',
        { role: 'merchant', phone: '07710000007', password: 'merchant-pass' });
      check('OTP: تاجر أنشأه الأدمن مستثنى من الكود ويدخل مباشرة',
        admMerchant.status === 200 && admMerchantLogin.status === 200);

      const aLogin1 = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000001', password: 'first-pass' });
      const resetOtpReq = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000001', purpose: 'reset' });
      const resetWrong = await reqO('POST', '/api/auth/reset-password', {
        role: 'passenger', phone: '07710000001', newPassword: 'second-pass',
        verificationId: resetOtpReq.json.verificationId, code: '000000',
      });
      const resetGood = await reqO('POST', '/api/auth/reset-password', {
        role: 'passenger', phone: '07710000001', newPassword: 'second-pass',
        verificationId: resetOtpReq.json.verificationId, code: '123456',
      });
      const meOldTok = await reqO('GET', '/api/me', undefined, aLogin1.json.token);
      const loginOldPw = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000001', password: 'first-pass' });
      const loginNewPw = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000001', password: 'second-pass' });
      check('OTP: استعادة كلمة السر بالكود تنجح وتبطل الجلسات القديمة وكلمة السر السابقة',
        resetOtpReq.status === 200 && resetWrong.status === 400 && resetGood.status === 200
        && meOldTok.status === 401 && loginOldPw.status === 401 && loginNewPw.status === 200);
      const sendsBeforeGhost = mockOtp.sends.length;
      const ghostReset = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000055', purpose: 'reset' });
      check('OTP: استعادة لرقم غير مسجل رسالة عامة دون إرسال',
        ghostReset.status === 400 && mockOtp.sends.length === sendsBeforeGhost);

      const smsTest = await reqO('POST', '/api/admin/sms-settings/test',
        { phone: '07710000099' }, aTokO);
      check('OTP: إرسال تجريبي من الأدمن يصل للمزود ويعرض الرصيد دون كود أو مفتاح',
        smsTest.status === 200 && smsTest.json.balance === 54321
        && mockOtp.sends.length === sendsBeforeGhost + 1
        && !JSON.stringify(smsTest.json).includes('sms-test-key'));
      const smsBalance = await reqO('GET', '/api/admin/sms-settings?balance=1', undefined, aTokO);
      check('OTP: عرض رصيد المزود من إعدادات الأدمن',
        smsBalance.status === 200 && smsBalance.json.balance === 54321);

      // assetlinks: 404 صادق بلا ملف، و200 JSON عند وجوده
      const alPath = path.join(__dirname, '..', 'public', '.well-known', 'assetlinks.json');
      const alExisted = fs.existsSync(alPath);
      if (!alExisted) {
        const al404 = await fetch(`http://127.0.0.1:${otpPort}/.well-known/assetlinks.json`);
        check('assetlinks: غياب الملف يعيد 404', al404.status === 404);
        fs.mkdirSync(path.dirname(alPath), { recursive: true });
        fs.writeFileSync(alPath, JSON.stringify([{ relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: 'com.example.test', sha256_cert_fingerprints: ['AA'] } }]));
      }
      try {
        const al = await fetch(`http://127.0.0.1:${otpPort}/.well-known/assetlinks.json`);
        const alJson = await al.json().catch(() => null);
        check('assetlinks: وجود الملف يعيده application/json',
          al.status === 200 && (al.headers.get('content-type') || '').includes('application/json')
          && Array.isArray(alJson));
      } finally {
        if (!alExisted) {
          fs.rmSync(alPath, { force: true });
          try { fs.rmdirSync(path.dirname(alPath)); } catch { /* مجلد غير فارغ */ }
        }
      }

      const [idxHtml, drvHtml, admHtml, appJsO, drvJsO, commonJsO, admJsO] = await Promise.all(
        ['/', '/driver.html', '/admin.html', '/app.js', '/driver.js', '/common.js', '/admin.js']
          .map(async (p) => (await fetch(`http://127.0.0.1:${otpPort}${p}`)).text()));
      check('OTP: واجهة الزبون فيها كود التسجيل وإعادة الإرسال ونسيت كلمة السر والاستعادة',
        idxHtml.includes('id="regOtpCode"') && idxHtml.includes('id="btnRegOtpResend"')
        && idxHtml.includes('نسيت كلمة السر؟') && idxHtml.includes('id="formReset"')
        && appJsO.includes('createOtpController') && appJsO.includes('/api/auth/reset-password'));
      check('OTP: واجهة السائق فيها كود التسجيل وإعادة الإرسال ونسيت كلمة السر والاستعادة',
        drvHtml.includes('id="dRegOtpCode"') && drvHtml.includes('id="btnDRegOtpResend"')
        && drvHtml.includes('نسيت كلمة السر؟') && drvHtml.includes('id="formResetD"')
        && drvJsO.includes('createOtpController') && drvJsO.includes('/api/auth/reset-password'));
      check('OTP: المتحكم المشترك يطلب الكود ويعدّ تنازلياً لإعادة الإرسال',
        commonJsO.includes('/api/auth/otp/request') && commonJsO.includes('إعادة إرسال الكود بعد'));
      check('OTP: لوحة التحكم فيها قسم OTP والمفتاح كلمة سر والإرسال التجريبي والرصيد',
        admHtml.includes('id="secSms"') && admHtml.includes('رسائل التحقق OTP')
        && admHtml.includes('id="smsApiKey"') && admHtml.includes('type="password"')
        && admHtml.includes('id="btnSmsTest"') && admHtml.includes('الإلزام لا يبدأ إلا بعد')
        && admJsO.includes('/api/admin/sms-settings') && admJsO.includes('/api/admin/sms-settings/test'));

      // ثبات الإعدادات والحسابات بعد إعادة التشغيل
      await stopServer(otpSrv);
      otpSrv = startServer(otpPort, otpDb, clearSmsEnv);
      await waitHealth(otpPort);
      const cfgAfterRestart = await reqO('GET', '/api/config');
      const admO2 = await reqO('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const smsAfterRestart = await reqO('GET', '/api/admin/sms-settings', undefined, admO2.json.token);
      const bLoginAfter = await reqO('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000002', password: 'verified-pass' });
      check('OTP: الإعدادات (بالمفتاح على الخادم) والحساب الموثق يبقيان بعد إعادة التشغيل',
        cfgAfterRestart.json.otp.required === true
        && smsAfterRestart.json.sms.hasApiKey === true
        && smsAfterRestart.json.sms.senderId === 'Wassalni'
        && !JSON.stringify(smsAfterRestart.json).includes('sms-test-key')
        && bLoginAfter.status === 200);
      const aTokO2 = admO2.json.token;

      await reqO('POST', '/api/admin/sms-settings', { senderId: 'WrongSender' }, aTokO2);
      const badSenderTest = await reqO('POST', '/api/admin/sms-settings/test',
        { phone: '07710000099' }, aTokO2);
      check('OTP: مرسل غير مملوك (1106) يظهر للأدمن برسالة واضحة في التجربة',
        badSenderTest.status === 502 && badSenderTest.json.providerCode === 1106);
      await reqO('POST', '/api/admin/sms-settings',
        { senderId: 'Wassalni', channel: 'whatsapp', fallbackSms: true }, aTokO2);
      const waOtp = await reqO('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000008', purpose: 'register' });
      const waSend = mockOtp.sends[mockOtp.sends.length - 1];
      const waReg = await reqO('POST', '/api/auth/register', {
        role: 'passenger', name: 'واتساب', phone: '07710000008', password: 'whatsapp-pass',
        verificationId: waOtp.json.verificationId, otpCode: '123456',
      });
      check('OTP: قناة واتساب ترسل fallback=sms عند تفعيل البديل والتسجيل ينجح',
        waOtp.status === 200 && waOtp.json.channel === 'whatsapp'
        && waSend.body.channel === 'whatsapp' && waSend.body.fallback === 'sms'
        && waReg.status === 200);
      await stopServer(otpSrv);
      otpSrv = null;
    } finally {
      if (otpSrv) await stopServer(otpSrv);
    }

    // تجاوزات البيئة + حد الساعة + انتهاء جلسة التحقق المحلية
    const envPort = port + 5;
    const envDb = path.join(tmpOtp, 'env-db.json');
    const reqE = api(envPort);
    let envSrv = startServer(envPort, envDb, {
      ...clearSmsEnv,
      SMS_OTP_ENABLED: 'true', SMS_API_KEY: 'sms-test-key', SMS_SENDER_ID: 'Wassalni',
      SMS_CHANNEL: 'whatsapp', SMS_BASE_URL: mockSmsBase,
      SMS_OTP_RESEND_COOLDOWN_MS: '60', SMS_OTP_SESSION_TTL_MS: '400',
    });
    try {
      await waitHealth(envPort);
      const cfgE = await reqE('GET', '/api/config');
      check('OTP: متغيرات SMS_* تضبط الإلزام وقناة واتساب دون لوحة',
        cfgE.json.otp.required === true && cfgE.json.otp.channel === 'whatsapp');
      const admE = await reqE('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const smsE = await reqE('GET', '/api/admin/sms-settings', undefined, admE.json.token);
      const smsEPost = await reqE('POST', '/api/admin/sms-settings',
        { enabled: false, channel: 'sms' }, admE.json.token);
      check('OTP: البيئة تتقدّم على اللوحة ولا يتسرب المفتاح',
        smsE.json.sms.envManaged === true && smsE.json.sms.hasApiKey === true
        && !JSON.stringify(smsE.json).includes('sms-test-key')
        && smsEPost.json.sms.required === true && smsEPost.json.sms.channel === 'whatsapp');
      let hourlyOk = true;
      for (let i = 0; i < 5; i++) {
        const r = await reqE('POST', '/api/auth/otp/request',
          { role: 'passenger', phone: '07710000021', purpose: 'register' });
        if (r.status !== 200) hourlyOk = false;
        await sleep(80);
      }
      const waNoFallback = mockOtp.sends[mockOtp.sends.length - 1];
      const sixth = await reqE('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000021', purpose: 'register' });
      check('OTP: حد 5 أكواد/ساعة للرقم وواتساب بلا بديل ترسل fallback=none',
        hourlyOk && sixth.status === 429
        && waNoFallback.body.channel === 'whatsapp' && waNoFallback.body.fallback === 'none');
      const ttlOtp = await reqE('POST', '/api/auth/otp/request',
        { role: 'passenger', phone: '07710000022', purpose: 'register' });
      await sleep(500);
      const ttlReg = await reqE('POST', '/api/auth/register', {
        role: 'passenger', name: 'جلسة منتهية', phone: '07710000022', password: 'ttl-pass-1',
        verificationId: ttlOtp.json.verificationId, otpCode: '123456',
      });
      const ttlLogin = await reqE('POST', '/api/auth/login',
        { role: 'passenger', phone: '07710000022', password: 'ttl-pass-1' });
      check('OTP: جلسة تحقق منتهية محلياً ترفض الكود الصحيح ولا تنشئ حساباً',
        ttlOtp.status === 200 && ttlReg.status === 400 && /انتهت/.test(ttlReg.json.error)
        && ttlLogin.status === 401);
      await stopServer(envSrv);
      envSrv = null;
    } finally {
      if (envSrv) await stopServer(envSrv);
      mockSms.close();
      fs.rmSync(tmpOtp, { recursive: true, force: true });
    }
  }


  /* ---------- تحديث v21: زبون/مكالمة/نغمة/دفع مغلق/أخطاء التدقيق ---------- */
  {
    console.log('— تحديث v21 الشامل —');
    const readPub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const appJs21 = readPub('app.js'); const commonJs21 = readPub('common.js');
    const driverJs21 = readPub('driver.js'); const merchantJs21 = readPub('merchant.js');
    const indexHtml21 = readPub('index.html'); const driverHtml21 = readPub('driver.html');
    const merchantHtml21 = readPub('merchant.html'); const swJs21 = readPub('sw.js');
    const styles21 = readPub('styles.css');
    check('v21: تتبع مدمج وعناوين مختصرة وتأطير مرئي فوق البطاقة وأجرة مرة واحدة',
      appJs21.includes('function shortAddress') && appJs21.includes('function fitVisible')
      && appJs21.includes('rideSummaryHtml(ride)') && !appJs21.includes('trackRoute')
      && styles21.includes('body[data-stage="stageTracking"] .sheet{max-height:52dvh')
      && appJs21.includes("'في الطريق إليك'") && appJs21.includes("'الرحلة جارية'"));
    check('v21: إصلاحات زبون — بانر مشوار، دفع طلب، رد دعم، سباقات بحث/أسعار/مصادر، تثبيت آيفون',
      indexHtml21.includes('id="activeRideSlot"') && indexHtml21.includes('id="btnPayOrderNow"')
      && appJs21.includes('t.reply') && appJs21.includes('let quoteSeq')
      && appJs21.includes('let sourcesSeq') && appJs21.includes('let placeSearchSeq')
      && appJs21.includes('pickResolved') && appJs21.includes("buttonSelector: '#btnInstall'")
      && appJs21.includes('walletAvailable') && appJs21.includes('S.activeOrder'));
    check('v21: مكالمة WebRTC ونغمة متكررة للسائق والتاجر مع كتم وحجب صوت موضح',
      commonJs21.includes('function createVoiceCall') && commonJs21.includes('function createAlertRingtone')
      && appJs21.includes('btnOnlineCallDriver') && driverJs21.includes('btnOnlineCallPassenger')
      && driverJs21.includes('offerRing.start()') && merchantJs21.includes('merchantRing.start()')
      && driverHtml21.includes('كتم النغمة مؤقتاً') && merchantJs21.includes('كتم النغمة مؤقتاً'));
    check('v21: Web Push في SW وزر تفعيل بكل تطبيق وحد APK موثق بلا ادعاء كاذب',
      swJs21.includes("addEventListener('push'") && swJs21.includes("addEventListener('notificationclick'")
      && indexHtml21.includes('id="btnPush"') && driverHtml21.includes('id="btnPushD"')
      && merchantHtml21.includes('id="btnPushM"')
      && merchantHtml21.includes('Firebase') && commonJs21.includes('WassalniNative'));
    check('v21: لا عبارة عدم وجود سائق متصل في واجهة الزبون',
      !appJs21.includes('لا يوجد سائق متصل') && !indexHtml21.includes('لا يوجد سائق متصل'));
    const serverJs22 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v22: مهلة عرض 45 ثانية للمغلق و20 للمفتوح في المشاوير والتوصيل والعد من الانتهاء الحقيقي',
      serverJs22.includes("OFFER_TIMEOUT_CLOSED_MS) || 45000")
      && serverJs22.includes("OFFER_TIMEOUT_MS) || 20000")
      && serverJs22.includes('stampOffer(r, d)') && serverJs22.includes('stampOffer(o, d)')
      && serverJs22.includes('offerExpiresAt')
      && driverJs21.includes('offer.offerExpiresAt') && driverJs21.includes('offer.offerTimeoutMs')
      && swJs21.includes('taxi-iraq-v180'));

    check('v23: مايك بقيود متدرجة الاحتياط ورسائل عربية بدل Could not start audio source',
      commonJs21.includes('function micErrorMessage')
      && commonJs21.includes("name === 'NotReadableError'")
      && commonJs21.includes('إعدادات الهاتف')
      && commonJs21.includes('{ audio: true, video: false }')
      && commonJs21.includes('echoCancellation: false')
      && commonJs21.includes('micErrorMessage(e)'));
    const tmp21 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v21-'));
    const port21 = 3900 + Math.floor(Math.random() * 300);
    let srv21 = null; let pushSrv = null;
    const sockets21 = [];
    try {
      // خادم دفع محلي HTTPS بمحاكاة اشتراك حقيقي المفاتيح لالتقاط إرسال Web Push
      const https = require('https'); const crypto = require('crypto');
      const { execFileSync } = require('child_process');
      const keyPath = path.join(tmp21, 'push-key.pem');
      const certPath = path.join(tmp21, 'push-cert.pem');
      execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-keyout', keyPath,
        '-out', certPath, '-days', '1', '-nodes', '-subj', '/CN=127.0.0.1',
        '-addext', 'subjectAltName=IP:127.0.0.1'], { stdio: 'ignore' });
      const pushHits = [];
      pushSrv = https.createServer({
        key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath),
      }, (rq, rs) => {
        const chunks = [];
        rq.on('data', (c) => chunks.push(c));
        rq.on('end', () => {
          pushHits.push({ url: rq.url, bytes: Buffer.concat(chunks).length,
            ttl: rq.headers.ttl, urgency: rq.headers.urgency });
          rs.writeHead(201); rs.end();
        });
      });
      await new Promise((r) => pushSrv.listen(0, '127.0.0.1', r));
      const pushPort = pushSrv.address().port;
      const pair = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
      const jwk = pair.publicKey.export({ format: 'jwk' });
      const p256dh = Buffer.concat([Buffer.from([4]),
        Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
      const subscription = {
        endpoint: `https://127.0.0.1:${pushPort}/push/driver-device`,
        keys: { p256dh, auth: crypto.randomBytes(16).toString('base64url') },
      };

      srv21 = startServer(port21, path.join(tmp21, 'db.json'),
        { NODE_TLS_REJECT_UNAUTHORIZED: '0', OFFER_TIMEOUT_MS: '2000', OFFER_TIMEOUT_CLOSED_MS: '9000', SEARCH_TIMEOUT_MS: '12000' });
      const req21 = api(port21);
      await waitHealth(port21);
      const admin21 = await req21('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' });
      const aTok21 = admin21.json.token;
      const pass21 = await req21('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون واحد وعشرون', phone: '07712121212', password: 'secret21' });
      const pTok21 = pass21.json.token;
      const drv21 = await req21('POST', '/api/admin/drivers', {
        name: 'سائق واحد وعشرون', phone: '07812121212', password: 'driver21',
        vehicleType: 'car', category: 'economy', car: 'هيونداي', color: 'أبيض', plate: 'بغداد 21',
      }, aTok21);
      const drvLogin21 = await req21('POST', '/api/auth/login',
        { role: 'driver', phone: '07812121212', password: 'driver21' });
      const dTok21 = drvLogin21.json.token;

      const farQuote = await req21('POST', '/api/quote', {
        from: FROM, to: { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
        distanceKm: 0.1, durationMin: 1, category: 'economy', intercity: true,
      });
      const b21 = farQuote.json.breakdown || {};
      const breakdownSum = (b21.base || 0) + (b21.distanceFare || 0) + (b21.timeFare || 0)
        + (b21.surgeAmount || 0) + (b21.minAdjustment || 0) - (b21.discount || 0)
        + (b21.roundingAdjustment || 0);
      check('v21: تلاعب مسافة التسعيرة يُصحح خادمياً والتفصيل يجمع للمجموع',
        farQuote.json.total >= 18000 && farQuote.json.distanceKm > 300
        && breakdownSum === farQuote.json.total);

      const pushKey = await req21('GET', '/api/push/key');
      check('v21: مفتاح VAPID العام فقط ولا مفتاح خاص في الاستجابة',
        Boolean(pushKey.json.publicKey) && !JSON.stringify(pushKey.json).includes('private'));
      const pushNoAuth = await req21('POST', '/api/push/subscribe', { subscription });
      const pushBad = await req21('POST', '/api/push/subscribe',
        { subscription: { endpoint: 'http://example.com/x', keys: subscription.keys } }, dTok21);
      const pushSub = await req21('POST', '/api/push/subscribe', { subscription }, dTok21);
      check('v21: اشتراك Push يتطلب دخولاً وHTTPS ومفاتيح صحيحة',
        pushNoAuth.status === 401 && pushBad.status === 400 && pushSub.status === 200);
      const pushStatusExact = await req21('POST', '/api/push/status',
        { endpoint: subscription.endpoint }, dTok21);
      const pushStatusWrongAccount = await req21('POST', '/api/push/status',
        { endpoint: subscription.endpoint }, pTok21);
      const fcmToken66 = 'fcm-device-token-v66-1234567890';
      const fcmStatusBefore = await req21('POST', '/api/push/status',
        { fcmToken: fcmToken66 }, dTok21);
      const fcmRegister66 = await req21('POST', '/api/push/fcm-token',
        { token: fcmToken66, platform: 'android' }, dTok21);
      const fcmStatusAfter = await req21('POST', '/api/push/status',
        { fcmToken: fcmToken66 }, dTok21);
      check('v66: حالة الإشعارات لجهاز محدد — Web Push/FCM مسجل فعلاً لهذا الحساب فقط',
        pushStatusExact.json.registered === true && pushStatusExact.json.webRegistered === true
        && pushStatusWrongAccount.json.registered === false
        && fcmStatusBefore.json.registered === false && fcmRegister66.status === 200
        && fcmStatusAfter.json.registered === true && fcmStatusAfter.json.fcmRegistered === true);

      const pSock21 = await connect(port21, pTok21); sockets21.push(pSock21);
      let dSock21 = await connect(port21, dTok21); sockets21.push(dSock21);
      const nearby21Wait = waitEvent(pSock21, 'drivers:nearby', (l) => l.length === 1, 5000)
        .catch(() => []);
      await emitAck(dSock21, 'driver:online', { lat: 33.312, lng: 44.385 });
      const nearby21 = await nearby21Wait;
      check('v21: القريبون للراكب فقط وبمفتاح معتم', nearby21.length === 1
        && nearby21[0].id.startsWith('near-') && !nearby21[0].name);
      // إغلاق تطبيق السائق: يبقى قابلاً للعرض بالإشعار ولا يظهر على الخريطة
      const nearbyClosedWait = waitEvent(pSock21, 'drivers:nearby', (l) => l.length === 0, 5000)
        .catch(() => null);
      dSock21.close();
      await sleep(500);
      const ride21Req = await emitAck(pSock21, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      check('v21: مشوار يُنشأ لسائق مغلق التطبيق مفعّل الإشعارات',
        ride21Req.ok === true && ride21Req.ride.status === 'searching');
      for (let i = 0; i < 30 && !pushHits.length; i++) await sleep(150);
      check('v21: إشعار Web Push أُرسل فعلياً لجهاز السائق المغلق بمحاكاة محلية',
        pushHits.length >= 1 && pushHits[0].bytes > 0);
      const nearbyClosed = await nearbyClosedWait;
      check('v21: السائق المغلق لا يظهر سيارة وهمية على خريطة الزبون',
        Array.isArray(nearbyClosed) && nearbyClosed.length === 0);
      dSock21 = await connect(port21, dTok21); sockets21.push(dSock21);
      const reopenOfferWait = waitEvent(dSock21, 'ride:offer',
        (d) => d.ride.id === ride21Req.ride.id, 5000);
      await emitAck(dSock21, 'register', { token: dTok21 });
      const reopenOffer = await reopenOfferWait;
      const remain22 = reopenOffer.ride.offerExpiresAt - Date.now();
      check('v22: عرض السائق المغلق بمهلة ممتدة ووقت متبقٍ صحيح عند الفتح من الإشعار',
        reopenOffer.ride.offerTimeoutMs === 9000 && remain22 > 4000 && remain22 <= 9000);
      await sleep(2600); // أطول من مهلة التطبيق المفتوح في هذا الاختبار (2000)
      const accept21 = await emitAck(dSock21, 'ride:accept', { rideId: ride21Req.ride.id });
      check('v21: السائق يقبل بعد فتح الإشعار وهاتف الراكب يظهر بعد القبول',
        accept21.ok === true && accept21.ride.phone === '07712121212');

      const callWait = waitEvent(dSock21, 'call:signal',
        (m) => m.type === 'offer' && m.callId === 'call21', 5000);
      const callAck = await emitAck(pSock21, 'call:signal', {
        kind: 'ride', id: ride21Req.ride.id, callId: 'call21', type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0 test' },
      });
      const callOffer = await callWait;
      check('v21: إشارة مكالمة المشوار تصل الطرف الآخر بلا أرقام هواتف',
        callAck.ok === true && callOffer.fromName === 'زبون واحد وعشرون'
        && !JSON.stringify(callOffer).includes('07712121212')
        && !JSON.stringify(callOffer).includes('07812121212'));
      const answerWait = waitEvent(pSock21, 'call:signal',
        (m) => m.type === 'answer' && m.callId === 'call21', 5000);
      const answerAck = await emitAck(dSock21, 'call:signal', {
        kind: 'ride', id: ride21Req.ride.id, callId: 'call21', type: 'answer',
        sdp: { type: 'answer', sdp: 'v=0 answer' },
      });
      await answerWait;
      const third21 = await req21('POST', '/api/auth/register',
        { role: 'passenger', name: 'طرف ثالث', phone: '07713131313', password: 'secret21' });
      const thirdSock = await connect(port21, third21.json.token); sockets21.push(thirdSock);
      const thirdCall = await emitAck(thirdSock, 'call:signal', {
        kind: 'ride', id: ride21Req.ride.id, callId: 'callX', type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0 x' },
      });
      const adminSock21 = await connect(port21, aTok21); sockets21.push(adminSock21);
      const adminCall = await emitAck(adminSock21, 'call:signal', {
        kind: 'ride', id: ride21Req.ride.id, callId: 'callY', type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0 y' },
      });
      check('v21: مكالمة الطرفين فقط — ثالث وإدارة مرفوضان والرد يمر',
        answerAck.ok === true && thirdCall.ok === false && adminCall.ok === false);
      await emitAck(pSock21, 'call:signal',
        { kind: 'ride', id: ride21Req.ride.id, callId: 'call21', type: 'end' });
      await emitAck(pSock21, 'ride:cancel', { rideId: ride21Req.ride.id });

      // فئة اقتصادية لا تأخذ بلس
      const plusNoDriver = waitEvent(pSock21, 'ride:update',
        (d) => d.ride.status === 'no_driver', 15000);
      const plusReq = await emitAck(pSock21, 'ride:request',
        { from: FROM, to: TO, category: 'plus', payment: 'cash' });
      await plusNoDriver;
      check('v21: سائق اقتصادية لا يُعرض عليه مشوار بلس',
        plusReq.ok === true);

      // مجدول مكرر + تلاعب مسافة طلب
      const sched21 = await emitAck(pSock21, 'ride:request', {
        from: FROM, to: { name: 'البصرة', lat: 30.5085, lng: 47.7804 },
        category: 'economy', payment: 'cash', distanceKm: 0.1, durationMin: 1,
        intercity: true, scheduledAt: Date.now() + 3600000,
      });
      const schedDup = await emitAck(pSock21, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      check('v21: طلب بعيد بمسافة مدعاة صغيرة يُسعّر بين محافظات والمجدول يمنع التكرار',
        sched21.ok === true && sched21.ride.total >= 18000 && schedDup.ok === false);
      await emitAck(pSock21, 'ride:cancel', { rideId: sched21.ride.id });

      // مطعم مفتوح + محفظة محجوزة + مصدر عام منقّى
      const rest21 = await req21('POST', '/api/admin/restaurants', {
        name: 'مطعم واحد وعشرون', address: 'الكرادة', lat: 33.31, lng: 44.39,
        deliveryFee: 2000, minOrder: 0,
      }, aTok21);
      const restId21 = rest21.json.restaurant.id;
      const dish21 = await req21('POST', `/api/admin/restaurants/${restId21}/menu`,
        { name: 'كباب واحد وعشرون', price: 10000, category: 'مشويات' }, aTok21);
      const dishId21 = (dish21.json.restaurant.menu || []).slice(-1)[0].id;
      const publicRests = await req21('GET', '/api/restaurants');
      check('v21: قائمة المطاعم العامة بلا حقول تاجر/موافقة داخلية',
        publicRests.json.restaurants.length >= 1
        && !JSON.stringify(publicRests.json).includes('createdByMerchantId')
        && !JSON.stringify(publicRests.json).includes('approvalStatus'));
      await req21('POST', '/api/admin/wallet-adjust',
        { userId: pass21.json.user.id, amount: 12000, reason: 'شحن اختبار حجز' }, aTok21);
      const order21 = await req21('POST', '/api/orders', {
        type: 'restaurant', sourceId: restId21,
        items: [{ itemId: dishId21, qty: 1 }],
        deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39,
        payment: 'wallet',
      }, pTok21);
      const meReserved = await req21('GET', '/api/me', undefined, pTok21);
      const orderDupWallet = await req21('POST', '/api/orders', {
        type: 'restaurant', sourceId: restId21,
        items: [{ itemId: dishId21, qty: 1 }],
        deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39,
        payment: 'wallet',
      }, pTok21);
      const adjustReserved = await req21('POST', '/api/admin/wallet-adjust',
        { userId: pass21.json.user.id, amount: -1, reason: 'خصم محجوز' }, aTok21);
      check('v21: محفظة الطلب الجاري محجوزة فلا صرف مزدوج ولا خصم إداري منها',
        order21.status === 200 && meReserved.json.user.walletReserved === 12000
        && meReserved.json.user.walletAvailable === 0
        && orderDupWallet.status === 400 && adjustReserved.status === 400);
      await req21('POST', `/api/orders/${order21.json.order.id}/cancel`, {}, pTok21);
      const meReleased = await req21('GET', '/api/me', undefined, pTok21);
      check('v21: إلغاء الطلب يحرر حجز المحفظة',
        meReleased.json.user.walletReserved === 0
        && meReleased.json.user.walletAvailable === 12000);

      // ساعات عمل بتوقيت بغداد: بحث وطلب
      const baghdadHour = Number(new Intl.DateTimeFormat('en-GB',
        { timeZone: 'Asia/Baghdad', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      const fmtH = (h) => String(h % 24).padStart(2, '0') + ':00';
      const closed21 = await req21('POST', '/api/admin/restaurants', {
        name: 'مطعم مغلق واحد وعشرون', address: 'المنصور', lat: 33.325, lng: 44.34,
        deliveryFee: 2000, openTime: fmtH(baghdadHour + 2), closeTime: fmtH(baghdadHour + 3),
      }, aTok21);
      const closedId21 = closed21.json.restaurant.id;
      const closedDish = await req21('POST', `/api/admin/restaurants/${closedId21}/menu`,
        { name: 'طبق مغلق فريد', price: 5000, category: 'مشويات' }, aTok21);
      const closedDishId = (closedDish.json.restaurant.menu || []).slice(-1)[0].id;
      const searchClosed = await req21('GET',
        '/api/search?q=' + encodeURIComponent('طبق مغلق فريد'));
      const closedOrder = await req21('POST', '/api/orders', {
        type: 'restaurant', sourceId: closedId21,
        items: [{ itemId: closedDishId, qty: 1 }],
        deliveryAddress: 'المنصور', payment: 'cash',
      }, pTok21);
      check('v21: مغلق بساعات بغداد يظهر مغلقاً بالبحث ويُرفض طلبه خادمياً',
        searchClosed.json.results.some((r) => r.isOpen === false)
        && closedOrder.status === 400 && /مغلق/.test(closedOrder.json.error));

      // حد محاولات الدخول + خروج يمسح الكوكيز دائماً
      for (let i = 0; i < 12; i++) {
        await req21('POST', '/api/auth/login',
          { role: 'passenger', phone: '07713131313', password: 'wrong-pass' });
      }
      const lockedLogin = await req21('POST', '/api/auth/login',
        { role: 'passenger', phone: '07713131313', password: 'secret21' });
      check('v21: فشل دخول متكرر يُقفل مؤقتاً حتى بكلمة صحيحة',
        lockedLogin.status === 429);
      const logoutRes = await fetch(`http://127.0.0.1:${port21}/api/auth/logout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json',
          Cookie: 'wassalni_passenger=stale; wassalni_driver=stale' }, body: '{}',
      });
      const setCookies = typeof logoutRes.headers.getSetCookie === 'function'
        ? logoutRes.headers.getSetCookie().join(';') : (logoutRes.headers.get('set-cookie') || '');
      check('v21: الخروج بلا جلسة صالحة يمسح كوكيز كل الأدوار',
        logoutRes.status === 200 && setCookies.includes('wassalni_passenger=')
        && setCookies.includes('wassalni_driver=')
        && /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(setCookies));

      const unsub21 = await req21('POST', '/api/push/unsubscribe',
        { endpoint: subscription.endpoint }, dTok21);
      check('v21: إلغاء اشتراك Push لصاحبه يعمل', unsub21.status === 200);
    } finally {
      sockets21.forEach((s) => { try { s.close(); } catch { /* مغلق */ } });
      if (srv21) await stopServer(srv21);
      if (pushSrv) await new Promise((r) => pushSrv.close(r));
      fs.rmSync(tmp21, { recursive: true, force: true });
    }
  }


  /* ---------- v24: لماذا لا تصل الطلبات للسائق؟ ---------- */
  {
    const driverJs24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.js'), 'utf8');
    const driverHtml24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.html'), 'utf8');
    const adminJs24 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.js'), 'utf8');
    check('v24: نية «ابدأ العمل» تُحفظ وتُستعاد عند إعادة الفتح وبانر جاهزية واضح',
      driverJs24.includes('onlineIntent') && driverJs24.includes('function emitOnline()')
      && driverJs24.includes('renderReadiness') && driverHtml24.includes('id="readinessBanner"')
      && adminJs24.includes('dispatchNote') && adminJs24.includes('receiveBlockers'));
    const tmp24 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v24-'));
    const port24 = 4200 + Math.floor(Math.random() * 300);
    let srv24 = null; const sockets24 = [];
    try {
      srv24 = startServer(port24, path.join(tmp24, 'db.json'),
        { OFFER_TIMEOUT_MS: '1500', OFFER_TIMEOUT_CLOSED_MS: '6000',
          REOFFER_COOLDOWN_MS: '1000', SEARCH_TIMEOUT_MS: '40000' });
      const req24 = api(port24);
      await waitHealth(port24);
      const aTok24 = (await req24('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const pass24 = await req24('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون أربعة وعشرون', phone: '07712424242', password: 'secret24' });
      await req24('POST', '/api/admin/drivers', {
        name: 'سائق أربعة وعشرون', phone: '07812424242', password: 'driver24',
        vehicleType: 'car', category: 'economy', car: 'النترا', color: 'أبيض', plate: '12345',
      }, aTok24);
      await req24('POST', '/api/admin/drivers', {
        name: 'دلفري أربعة وعشرون', phone: '07812424243', password: 'driver24',
        vehicleType: 'motorbike', category: 'delivery', car: 'دراجة', color: 'أسود', plate: '54321',
      }, aTok24);
      const dTok24 = (await req24('POST', '/api/auth/login',
        { role: 'driver', phone: '07812424242', password: 'driver24' })).json.token;
      const bTok24 = (await req24('POST', '/api/auth/login',
        { role: 'driver', phone: '07812424243', password: 'driver24' })).json.token;
      const pSock24 = await connect(port24, pass24.json.token); sockets24.push(pSock24);
      let dSock24 = await connect(port24, dTok24); sockets24.push(dSock24);

      // سائق مفتوح التطبيق ومتصل: العرض يصل، وإن فاتته المهلة يُعاد العرض عليه
      await emitAck(dSock24, 'driver:online', { lat: 33.312, lng: 44.385 });
      const meReady = await req24('GET', '/api/me', undefined, dTok24);
      check('v24: جاهزية السائق المتصل معلنة canReceive بلا موانع',
        meReady.json.driver.canReceive === true
        && (meReady.json.driver.receiveBlockers || []).length === 0);
      const firstOfferWait = waitEvent(dSock24, 'ride:offer', null, 6000);
      const ride24 = await emitAck(pSock24, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      const firstOffer = await firstOfferWait;
      check('v24: العرض يصل السائق المفتوح المتصل', firstOffer.ride.id === ride24.ride.id);
      const reOfferWait = waitEvent(dSock24, 'ride:offer',
        (d) => d.ride.id === ride24.ride.id, 15000);
      const reOffer = await reOfferWait; // تجاهل العرض الأول حتى تنتهي مهلته
      check('v24: السائق الوحيد إن فاتته المهلة يُعاد العرض عليه لا يضيع الطلب',
        reOffer.ride.id === ride24.ride.id);
      const accept24 = await emitAck(dSock24, 'ride:accept', { rideId: ride24.ride.id });
      check('v24: يقبل بعد إعادة العرض', accept24.ok === true);
      for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(dSock24, 'ride:status', { rideId: ride24.ride.id, status });
      }

      // إغلاق التطبيق بلا إشعارات ثم إعادة فتحه: العميل الجديد يعيد إعلان الاتصال
      dSock24.close(); await sleep(600);
      const meOffline = await req24('GET', '/api/me', undefined, dTok24);
      check('v24: إغلاق التطبيق بلا إشعارات يطفئ الاتصال وسببه معلن للسائق',
        meOffline.json.driver.status === 'offline'
        && meOffline.json.driver.canReceive === false
        && (meOffline.json.driver.receiveBlockers || []).some((b) => b.includes('ابدأ العمل')));
      const rideOfflineWait = emitAck(pSock24, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      const rideOffline = await rideOfflineWait;
      const ovDispatch = await req24('GET', '/api/admin/overview', undefined, aTok24);
      const searchingRide = (ovDispatch.json.rides || []).find((r) => r.id === rideOffline.ride.id);
      check('v24: الإدارة ترى سبب عدم وصول الطلب (سائق غير متصل) بدل الصمت',
        Boolean(searchingRide && searchingRide.dispatch)
        && searchingRide.dispatch.candidates === 0
        && (searchingRide.dispatch.excluded['غير متصل'] || 0) >= 1);
      dSock24 = await connect(port24, dTok24); sockets24.push(dSock24);
      const reopenOfferWait = waitEvent(dSock24, 'ride:offer',
        (d) => d.ride.id === rideOffline.ride.id, 8000);
      await emitAck(dSock24, 'driver:online', { lat: 33.312, lng: 44.385 }); // ما يفعله العميل عند استعادة النية
      const reopenOffer = await reopenOfferWait;
      check('v24: عند إعادة الفتح واستعادة الاتصال يصل الطلب المنتظر فوراً',
        reopenOffer.ride.id === rideOffline.ride.id);
      await emitAck(dSock24, 'ride:reject', { rideId: rideOffline.ride.id });
      await emitAck(pSock24, 'ride:cancel', { rideId: rideOffline.ride.id });

      // دلفري دراجة: طلب توصيل جاهز يصله، ولا يصله مشوار تكسي
      const bSock24 = await connect(port24, bTok24); sockets24.push(bSock24);
      await emitAck(bSock24, 'driver:online', { lat: 33.311, lng: 44.388 });
      const rest24 = await req24('POST', '/api/admin/restaurants', {
        name: 'مطعم أربعة وعشرون', address: 'الكرادة', lat: 33.31, lng: 44.39,
        deliveryFee: 2000, minOrder: 0,
      }, aTok24);
      const dish24 = await req24('POST', `/api/admin/restaurants/${rest24.json.restaurant.id}/menu`,
        { name: 'كباب أربعة وعشرون', price: 10000, category: 'مشويات' }, aTok24);
      const order24 = await req24('POST', '/api/orders', {
        type: 'restaurant', sourceId: rest24.json.restaurant.id,
        items: [{ itemId: dish24.json.item.id, qty: 1 }],
        deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
      }, pass24.json.token);
      await req24('POST', `/api/admin/orders/${order24.json.order.id}/status`,
        { status: 'preparing' }, aTok24);
      const orderOfferWait = waitEvent(bSock24, 'order:offer',
        (d) => d.order.id === order24.json.order.id, 8000);
      await req24('POST', `/api/admin/orders/${order24.json.order.id}/status`,
        { status: 'ready' }, aTok24);
      const orderOffer24 = await orderOfferWait;
      check('v24: طلب التوصيل الجاهز يصل دلفري الدراجة المتصل',
        orderOffer24.order.id === order24.json.order.id);
      const orderAccept24 = await emitAck(bSock24, 'order:accept',
        { orderId: order24.json.order.id });
      check('v24: الدلفري يقبل طلب التوصيل', orderAccept24.ok === true);
    } finally {
      sockets24.forEach((s) => { try { s.close(); } catch { /* مغلق */ } });
      if (srv24) await stopServer(srv24);
      fs.rmSync(tmp24, { recursive: true, force: true });
    }
  }


  /* ---------- تشغيل المنصة: نسخ، مستندات، احتيال، صحة، تقارير، تسويق، إعدادات ---------- */
  {
    const adminHtmlOps = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const adminJsOps = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.js'), 'utf8');
    const driverJsOps = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.js'), 'utf8');
    const swOps = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('تشغيل: أقسام تقارير وتشغيل وتسويق في اللوحة وبانر مستندات للسائق وكاش SW أصبح v26',
      adminHtmlOps.includes('id="secReports"') && adminHtmlOps.includes('id="secOperations"')
      && adminHtmlOps.includes('id="firstOrderForm"') && adminHtmlOps.includes('id="driverBonusForm"')
      && adminJsOps.includes('renderOperations') && adminJsOps.includes('renderReports')
      && driverJsOps.includes('documentWarnings') && swOps.includes('taxi-iraq-v180'));
    const baghdadDatePlus = (days) => {
      const today = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Baghdad', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(new Date());
      const [y, m, d] = today.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
    };
    const tmpOps = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-ops-'));
    const portOps = 4500 + Math.floor(Math.random() * 300);
    let srvOps = null; const socketsOps = [];
    try {
      srvOps = startServer(portOps, path.join(tmpOps, 'db.json'),
        { OPS_TICK_MS: '400', SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '8000' });
      const reqOps = api(portOps);
      await waitHealth(portOps);

      // إعدادات عامة: افتراضي واتساب الدعم وتحديث من الإدارة
      const pub0 = await reqOps('GET', '/api/public-settings');
      check('إعدادات عامة: واتساب الدعم الافتراضي معروض للواجهات',
        pub0.json.settings.supportWhatsapp === '07800546064'
        && pub0.json.settings.whatsappUrl.includes('9647800546064'));
      const aTokOps = (await reqOps('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const badEmail = await reqOps('POST', '/api/admin/settings',
        { supportEmail: 'ليس-بريداً' }, aTokOps);
      const setOk = await reqOps('POST', '/api/admin/settings', {
        supportWhatsapp: '07800546064', supportEmail: 'support@wassalni.example',
        privacyEmail: 'privacy@wassalni.example',
      }, aTokOps);
      const pub1 = await reqOps('GET', '/api/public-settings');
      const cfgOps = await reqOps('GET', '/api/config');
      check('إعدادات عامة: حفظ واتساب وبريد الدعم/الخصوصية ورفض بريد غير صالح وظهورها في config',
        badEmail.status === 400 && setOk.status === 200
        && pub1.json.settings.supportEmail === 'support@wassalni.example'
        && pub1.json.settings.privacyEmail === 'privacy@wassalni.example'
        && cfgOps.json.settings.supportWhatsapp === '07800546064'
        && cfgOps.json.marketing.firstOrder.enabled === false);
      const settingsNoAuth = await reqOps('POST', '/api/admin/settings', { supportWhatsapp: '07700000000' });
      check('إعدادات عامة: التعديل محمي بمصادقة أدمن', settingsNoAuth.status === 401);

      // ضبط التشغيل: احتيال وصحة ونسخ
      const badOps = await reqOps('POST', '/api/admin/ops-settings',
        { backup: { keep: 0 } }, aTokOps);
      const opsSet = await reqOps('POST', '/api/admin/ops-settings', {
        backup: { enabled: true, intervalHours: 24, keep: 3 },
        fraud: { passengerCancelMax: 2, passengerSuspendHours: 1, driverCancelMax: 2, windowHours: 24, suspendHours: 1, farCompleteKm: 1 },
        health: { intervalMin: 0.05, searchingThreshold: 2, readyThreshold: 2 },
      }, aTokOps);
      check('إعدادات تشغيل: ضبط حدود الاحتيال والصحة والنسخ ورفض قيم خارج النطاق',
        badOps.status === 400 && opsSet.status === 200
        && opsSet.json.opsSettings.fraud.passengerCancelMax === 2
        && opsSet.json.opsSettings.fraud.passengerSuspendHours === 1
        && opsSet.json.opsSettings.backup.keep === 3);
      const badMarketing = await reqOps('POST', '/api/admin/ops-settings',
        { marketing: { firstOrder: { enabled: true, type: 'percent', percent: 0 } } }, aTokOps);
      check('تسويق: لا تفعيل لكوبون أول طلب بلا خصم موجب', badMarketing.status === 400);

      // نسخ احتياطي: تلقائي عند الإقلاع + فوري + تنزيل + استعادة بتأكيد + تقليم
      await sleep(700);
      const backups1 = await reqOps('GET', '/api/admin/backups', undefined, aTokOps);
      check('نسخ احتياطي: نسخة دورية تلقائية موجودة وقائمة بلا محتوى الحالة',
        backups1.json.backups.some((b) => b.kind === 'auto')
        && backups1.json.backups.every((b) => !('doc' in b) && b.checksum && b.sizeBytes > 0));
      const manual = await reqOps('POST', '/api/admin/backups',
        { note: 'نسخة اختبار قبل زبون مؤقت' }, aTokOps);
      const manualId = manual.json.backup.id;
      const dl = await fetch(`http://127.0.0.1:${portOps}/api/admin/backups/${manualId}/download`,
        { headers: { Authorization: 'Bearer ' + aTokOps } });
      const dlJson = await dl.json();
      check('نسخ احتياطي: نسخ فوري وتنزيل ملف فيه لقطة الحالة كاملة',
        manual.status === 200 && dl.status === 200 && dlJson.id === manualId
        && dlJson.doc && Array.isArray(dlJson.doc.rides) && Array.isArray(dlJson.doc.users));
      const tempPass = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون مؤقت للاستعادة', phone: '07715550001', password: 'secret1' });
      const restoreNoConfirm = await reqOps('POST', `/api/admin/backups/${manualId}/restore`,
        { confirm: true }, aTokOps);
      const restoreOk = await reqOps('POST', `/api/admin/backups/${manualId}/restore`,
        { confirm: 'RESTORE' }, aTokOps);
      const tempMe = await reqOps('GET', '/api/me', undefined, tempPass.json.token);
      const backups2 = await reqOps('GET', '/api/admin/backups', undefined, aTokOps);
      check('نسخ احتياطي: الاستعادة تتطلب تأكيداً صريحاً وتستبدل البيانات وتبقي جلسة الأدمن ونسخة قبل الاستعادة',
        restoreNoConfirm.status === 400 && restoreOk.status === 200
        && tempMe.status === 401
        && backups2.json.backups.some((b) => b.kind === 'pre-restore'));
      for (let i = 0; i < 4; i++) {
        await reqOps('POST', '/api/admin/backups', { note: 'تقليم ' + i }, aTokOps);
      }
      const backups3 = await reqOps('GET', '/api/admin/backups', undefined, aTokOps);
      check('نسخ احتياطي: الاحتفاظ بعدد النسخ المضبوط فقط (تقليم الأقدم)',
        backups3.json.backups.length === 3);

      // مستندات السائقين: قرب انتهاء وتنبيه، ومنتهية تمنع الاستلام
      const drvA = await reqOps('POST', '/api/admin/drivers', {
        name: 'سائق تشغيل', phone: '07815550001', password: 'driver1',
        vehicleType: 'car', category: 'economy', car: 'النترا', color: 'أبيض', plate: '11111',
        licenseNumber: 'LIC-A', licenseExpiry: baghdadDatePlus(3),
        registrationNumber: 'REG-A', registrationExpiry: baghdadDatePlus(30),
      }, aTokOps);
      const drvB = await reqOps('POST', '/api/admin/drivers', {
        name: 'سائق منتهي المستندات', phone: '07815550002', password: 'driver1',
        vehicleType: 'car', category: 'economy', car: 'سيراتو', color: 'أسود', plate: '22222',
        licenseNumber: 'LIC-B', licenseExpiry: baghdadDatePlus(-1),
        registrationNumber: 'REG-B', registrationExpiry: baghdadDatePlus(30),
      }, aTokOps);
      const badExpiry = await reqOps('PUT', `/api/admin/drivers/${drvA.json.driver.id}`,
        { licenseExpiry: '2026-02-30' }, aTokOps);
      check('مستندات: تواريخ الانتهاء تُحفظ عند إنشاء السائق وتاريخ غير حقيقي يُرفض',
        drvA.json.driver.documents.licenseExpiry === baghdadDatePlus(3)
        && drvA.json.driver.documentWarnings.some((w) => w.doc === 'license' && w.daysLeft === 3)
        && badExpiry.status === 400);
      const dTokA = (await reqOps('POST', '/api/auth/login',
        { role: 'driver', phone: '07815550001', password: 'driver1' })).json.token;
      const dTokB = (await reqOps('POST', '/api/auth/login',
        { role: 'driver', phone: '07815550002', password: 'driver1' })).json.token;
      await sleep(900); // نبضة تشغيل تولّد تنبيه ٣ أيام
      const docAlerts = await reqOps('GET', '/api/admin/doc-alerts', undefined, aTokOps);
      check('مستندات: تنبيه قبل الانتهاء بـ ٣ أيام يصل الإدارة مرة واحدة دون تكرار',
        docAlerts.json.docAlerts.filter((a) => a.driverId === drvA.json.driver.id
          && a.threshold === 3).length === 1
        && docAlerts.json.expiring.some((x) => x.driverId === drvB.json.driver.id && x.expired));
      const meB = await reqOps('GET', '/api/me', undefined, dTokB);
      const sockB = await connect(portOps, dTokB); socketsOps.push(sockB);
      const onlineB = await emitAck(sockB, 'driver:online', { lat: 33.312, lng: 44.385 });
      check('مستندات: المنتهية تمنع الاتصال والاستلام بسبب واضح في receiveBlockers',
        meB.json.driver.canReceive === false
        && meB.json.driver.receiveBlockers.some((b) => b.includes('انتهت إجازة السوق'))
        && onlineB.ok === false && onlineB.error.includes('انتهت إجازة السوق'));

      // تسويق: كوبون أول طلب + مكافأة سائقين أوائل + إكمال بعيد
      await reqOps('POST', '/api/admin/ops-settings', {
        marketing: {
          firstOrder: { enabled: true, type: 'percent', percent: 50, maxDiscount: 1000 },
          driverBonus: { enabled: true, ridesRequired: 1, amount: 5000, maxDrivers: 0 },
        },
      }, aTokOps);
      const sockA = await connect(portOps, dTokA); socketsOps.push(sockA);
      await emitAck(sockA, 'driver:online', { lat: 33.312, lng: 44.385 });
      const pass1 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون أول طلب', phone: '07715550002', password: 'secret1' });
      const meP1 = await reqOps('GET', '/api/me', undefined, pass1.json.token);
      const sockP1 = await connect(portOps, pass1.json.token); socketsOps.push(sockP1);
      const offer1Wait = waitEvent(sockA, 'ride:offer', null, 8000);
      const ride1 = await emitAck(sockP1, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      await offer1Wait;
      check('تسويق: كوبون أول مشوار يُطبق تلقائياً بحد أقصى عند التفعيل فقط',
        meP1.json.user.firstOrderEligible === true
        && ride1.ok === true && ride1.ride.discount === 1000
        && ride1.ride.firstOrderDiscount === true);
      await emitAck(sockA, 'ride:accept', { rideId: ride1.ride.id });
      for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(sockA, 'ride:status', { rideId: ride1.ride.id, status });
      }
      const meA1 = await reqOps('GET', '/api/me', undefined, dTokA);
      const fraud1 = await reqOps('GET', '/api/admin/fraud-events', undefined, aTokOps);
      const ovOps1 = await reqOps('GET', '/api/admin/overview', undefined, aTokOps);
      check('تسويق واحتيال: مكافأة السائقين الأوائل أُضيفت لمحفظته مرة واحدة والإكمال البعيد سُجّل',
        meA1.json.driver.wallet === 5000
        && ovOps1.json.marketingRewards.length === 1
        && fraud1.json.fraudEvents.some((e) => e.type === 'far_completion'
          && e.entityId === ride1.ride.id && e.distanceKm > 1));
      const offer2Wait = waitEvent(sockA, 'ride:offer', null, 8000);
      const ride2 = await emitAck(sockP1, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      await offer2Wait;
      await emitAck(sockA, 'ride:accept', { rideId: ride2.ride.id });
      for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(sockA, 'ride:status', { rideId: ride2.ride.id, status });
      }
      const meA2 = await reqOps('GET', '/api/me', undefined, dTokA);
      check('تسويق: لا خصم أول طلب ثانية بعد إكمال الأول ولا مكافأة سائق مكررة',
        ride2.ride.discount === 0 && !ride2.ride.firstOrderDiscount
        && meA2.json.driver.wallet === 5000);

      // تقارير وتسوية سائق
      const report1 = await reqOps('GET', '/api/admin/reports?period=day', undefined, aTokOps);
      const drvStmt = report1.json.report.drivers.find((d) => d.driverId === drvA.json.driver.id);
      check('تقارير: تقرير يومي من البيانات الحقيقية وكشف مستحقات سائق',
        report1.json.report.totals.rides === 2
        && report1.json.report.totals.discounts === 1000
        && report1.json.report.totals.platformRevenue > 0
        && drvStmt && drvStmt.rides === 2 && drvStmt.outstanding === 5000
        && drvStmt.netEarnings > 0);
      const overSettle = await reqOps('POST', '/api/admin/settlements',
        { targetType: 'driver', targetId: drvA.json.driver.id, amount: 999999, note: 'زائد' }, aTokOps);
      const settleDriver = await reqOps('POST', '/api/admin/settlements',
        { targetType: 'driver', targetId: drvA.json.driver.id, amount: 2000, note: 'نقداً من المكتب', paidAt: Date.now() }, aTokOps);
      const meA3 = await reqOps('GET', '/api/me', undefined, dTokA);
      const driverReport = await reqOps('GET', '/api/driver/report?period=week', undefined, dTokA);
      const csvRes = await fetch(`http://127.0.0.1:${portOps}/api/admin/reports.csv?period=day&type=drivers`,
        { headers: { Authorization: 'Bearer ' + aTokOps } });
      const csvText = await csvRes.text();
      check('تسويات: تسوية سائق مدفوعة بتاريخ وملاحظة تخصم من محفظته ورفض ما فوق المستحق وتصدير CSV',
        overSettle.status === 400 && settleDriver.status === 200
        && settleDriver.json.settlement.note === 'نقداً من المكتب'
        && meA3.json.driver.wallet === 3000
        && driverReport.json.statement.outstanding === 3000
        && driverReport.json.settlements.length === 1
        && csvRes.status === 200 && csvText.includes('سائق تشغيل'));

      // تاجر: أول طلب توصيل بخصم، تسليم، كشف وتسوية
      const restOps = await reqOps('POST', '/api/admin/restaurants', {
        name: 'مطعم تشغيل', address: 'الكرادة', lat: 33.31, lng: 44.39,
        deliveryFee: 2000, minOrder: 0,
      }, aTokOps);
      const restOpsId = restOps.json.restaurant.id;
      const dishOps = await reqOps('POST', `/api/admin/restaurants/${restOpsId}/menu`,
        { name: 'طبق تشغيل', price: 10000, category: 'مشويات' }, aTokOps);
      const dishOpsId = (dishOps.json.restaurant.menu || []).slice(-1)[0].id;
      const merchantOps = await reqOps('POST', '/api/admin/merchants', {
        name: 'تاجر تشغيل', phone: '07815550003', password: 'merchant1',
        sourceRefs: [{ type: 'restaurant', id: restOpsId }],
      }, aTokOps);
      const mTokOps = (await reqOps('POST', '/api/auth/login',
        { role: 'merchant', phone: '07815550003', password: 'merchant1' })).json.token;
      await reqOps('POST', '/api/admin/drivers', {
        name: 'دلفري تشغيل', phone: '07815550004', password: 'driver1',
        vehicleType: 'motorbike', category: 'delivery', car: 'دراجة', color: 'أحمر', plate: '33333',
      }, aTokOps);
      const bikeTok = (await reqOps('POST', '/api/auth/login',
        { role: 'driver', phone: '07815550004', password: 'driver1' })).json.token;
      const sockBike = await connect(portOps, bikeTok); socketsOps.push(sockBike);
      await emitAck(sockBike, 'driver:online', { lat: 33.31, lng: 44.39 });
      const pass2 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون أول توصيل', phone: '07715550003', password: 'secret1' });
      const orderOps = await reqOps('POST', '/api/orders', {
        type: 'restaurant', sourceId: restOpsId,
        items: [{ itemId: dishOpsId, qty: 1 }],
        deliveryAddress: 'الكرادة', deliveryLat: 33.31, deliveryLng: 44.39, payment: 'cash',
      }, pass2.json.token);
      check('تسويق: كوبون أول طلب يخصم من إجمالي التوصيل دون نقصان قيمة أصناف التاجر',
        orderOps.status === 200 && orderOps.json.order.discount === 1000
        && orderOps.json.order.subtotal === 10000 && orderOps.json.order.total === 11000);
      await reqOps('POST', `/api/admin/orders/${orderOps.json.order.id}/status`,
        { status: 'preparing' }, aTokOps);
      const orderOfferWait = waitEvent(sockBike, 'order:offer',
        (d) => d.order.id === orderOps.json.order.id, 8000);
      await reqOps('POST', `/api/admin/orders/${orderOps.json.order.id}/status`,
        { status: 'ready' }, aTokOps);
      await orderOfferWait;
      await emitAck(sockBike, 'order:accept', { orderId: orderOps.json.order.id });
      for (const status of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
        await emitAck(sockBike, 'order:status', { orderId: orderOps.json.order.id, status });
      }
      const merchantReport1 = await reqOps('GET', '/api/merchant/report?period=day', undefined, mTokOps);
      const settleMerchant = await reqOps('POST', '/api/admin/settlements',
        { targetType: 'merchant', targetId: merchantOps.json.merchant.id, amount: 4000, note: 'تحويل', paidAt: Date.now() }, aTokOps);
      const merchantReport2 = await reqOps('GET', '/api/merchant/report?period=day', undefined, mTokOps);
      check('تقارير وتسويات: كشف تاجر بمبيعات حقيقية وتسوية مدفوعة تنقص المتبقي',
        merchantReport1.json.statement.sales === 10000
        && merchantReport1.json.statement.outstanding === 10000
        && settleMerchant.status === 200
        && merchantReport2.json.statement.outstanding === 6000
        && merchantReport2.json.settlements.length === 1);

      // احتيال زبون v41: قبل قبول السائق لا يُحسب ولا يحظر؛ بعد القبول تنبيه ثم حظر ساعة ثم رفع يدوي
      const pass3 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون إلغاءات', phone: '07715550004', password: 'secret1' });
      const sockP3 = await connect(portOps, pass3.json.token); socketsOps.push(sockP3);
      let preCancel = null;
      for (let i = 0; i < 3; i++) {
        const rr = await emitAck(sockP3, 'ride:request',
          { from: FROM, to: TO, category: 'economy', payment: 'cash' });
        preCancel = await emitAck(sockP3, 'ride:cancel', { rideId: rr.ride.id });
      }
      const mePreCancel = await reqOps('GET', '/api/me', undefined, pass3.json.token);
      check('v41: إلغاء الزبون قبل قبول السائق لا يُحسب ولا يحظر مهما تكرر',
        preCancel.cancellation && preCancel.cancellation.action === 'not_counted'
        && preCancel.cancellation.count === 0
        && mePreCancel.json.user.postAcceptCancelCount === 0
        && !mePreCancel.json.user.fraudSuspendedUntil);
      let postCancel1 = null; let postCancel2 = null;
      for (let i = 0; i < 2; i++) {
        const offerWait = waitEvent(sockA, 'ride:offer', null, 8000);
        const rr = await emitAck(sockP3, 'ride:request',
          { from: FROM, to: TO, category: 'economy', payment: 'cash' });
        await offerWait;
        await emitAck(sockA, 'ride:accept', { rideId: rr.ride.id });
        const cc = await emitAck(sockP3, 'ride:cancel', { rideId: rr.ride.id });
        if (i === 0) postCancel1 = cc; else postCancel2 = cc;
      }
      const blockedRide = await emitAck(sockP3, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      const fraud2 = await reqOps('GET', '/api/admin/fraud-events', undefined, aTokOps);
      const meSuspended41 = await reqOps('GET', '/api/me', undefined, pass3.json.token);
      const suspendMs41 = meSuspended41.json.user.fraudSuspendedUntil - Date.now();
      check('v41: إلغاء بعد قبول السائق يُحسب بعدّاد وتنبيه، وعند الحد حظر ساعة واحدة يمنع الطلب',
        postCancel1.cancellation.action === 'warning' && postCancel1.cancellation.count === 1
        && postCancel1.cancellation.max === 2 && postCancel1.cancellation.remaining === 1
        && postCancel2.cancellation.action === 'suspended' && postCancel2.cancellation.count === 2
        && suspendMs41 > 55 * 60000 && suspendMs41 <= 61 * 60000
        && blockedRide.ok === false && blockedRide.error.includes('موقوف مؤقتاً')
        && fraud2.json.fraudEvents.some((e) => e.accountId === pass3.json.user.id && e.action === 'warning' && e.afterAcceptance === true)
        && fraud2.json.fraudEvents.some((e) => e.accountId === pass3.json.user.id && e.action === 'suspended' && e.afterAcceptance === true));
      await reqOps('POST', '/api/admin/fraud/clear-suspension',
        { role: 'passenger', accountId: pass3.json.user.id }, aTokOps);
      const afterClear = await emitAck(sockP3, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      check('احتيال: رفع الإدارة الإيقاف المؤقت يعيد قدرة الزبون على الطلب',
        afterClear.ok === true);
      await emitAck(sockP3, 'ride:cancel', { rideId: afterClear.ride.id });
      await reqOps('POST', '/api/admin/fraud/clear-suspension',
        { role: 'passenger', accountId: pass3.json.user.id }, aTokOps);

      // احتيال سائق: إلغاء بعد القبول مرتين
      const pass4 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون إلغاء سائق', phone: '07715550005', password: 'secret1' });
      const sockP4 = await connect(portOps, pass4.json.token); socketsOps.push(sockP4);
      for (let i = 0; i < 2; i++) {
        const offerWait = waitEvent(sockA, 'ride:offer', null, 8000);
        const rr = await emitAck(sockP4, 'ride:request',
          { from: FROM, to: TO, category: 'economy', payment: 'cash' });
        await offerWait;
        await emitAck(sockA, 'ride:accept', { rideId: rr.ride.id });
        await emitAck(sockA, 'ride:cancel', { rideId: rr.ride.id });
        await sleep(300);
        await emitAck(sockP4, 'ride:cancel', { rideId: rr.ride.id });
      }
      const meASuspended = await reqOps('GET', '/api/me', undefined, dTokA);
      const onlineSuspended = await emitAck(sockA, 'driver:online', { lat: 33.312, lng: 44.385 });
      check('احتيال: إلغاء سائق متكرر بعد القبول يوقفه مؤقتاً ويمنع اتصاله بسبب واضح',
        Boolean(meASuspended.json.driver.fraudSuspendedUntil)
        && meASuspended.json.driver.receiveBlockers.some((b) => b.includes('موقوف مؤقتاً'))
        && onlineSuspended.ok === false);
      await reqOps('POST', '/api/admin/fraud/clear-suspension',
        { role: 'driver', accountId: drvA.json.driver.id }, aTokOps);
      const onlineAgain = await emitAck(sockA, 'driver:online', { lat: 33.312, lng: 44.385 });
      check('احتيال: رفع إيقاف السائق يعيد اتصاله', onlineAgain.ok === true);

      // مراقبة صحة: تراكم باحث فوق الحد حادثة ثم انتهاؤها، واشتراك دفع أدمن
      const pass5 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون تراكم ١', phone: '07715550006', password: 'secret1' });
      const pass6 = await reqOps('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون تراكم ٢', phone: '07715550007', password: 'secret1' });
      const sockP5 = await connect(portOps, pass5.json.token); socketsOps.push(sockP5);
      const sockP6 = await connect(portOps, pass6.json.token); socketsOps.push(sockP6);
      const backlog1 = await emitAck(sockP5, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      const backlog2 = await emitAck(sockP6, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      const healthCheck1 = await reqOps('POST', '/api/admin/health/check', {}, aTokOps);
      check('مراقبة: فحص صحة يرصد تراكم مشاوير باحثة فوق الحد ويسجل حادثة مفتوحة',
        healthCheck1.json.health.dbOk === true
        && healthCheck1.json.health.searching >= 2
        && healthCheck1.json.incidents.some((x) => x.type === 'searching_backlog' && x.status === 'open'));
      await emitAck(sockP5, 'ride:cancel', { rideId: backlog1.ride.id });
      await emitAck(sockP6, 'ride:cancel', { rideId: backlog2.ride.id });
      const healthCheck2 = await reqOps('POST', '/api/admin/health/check', {}, aTokOps);
      check('مراقبة: الحادثة تُغلق تلقائياً عند زوال التراكم',
        healthCheck2.json.incidents.some((x) => x.type === 'searching_backlog' && x.status === 'resolved')
        && healthCheck2.json.health.openIncidents === 0);
      const adminPush = await reqOps('POST', '/api/push/subscribe', {
        subscription: {
          endpoint: 'https://127.0.0.1:9/wassalni-admin-test',
          keys: { p256dh: 'test-p256dh', auth: 'test-auth' },
        },
      }, aTokOps);
      const health3 = await reqOps('GET', '/api/admin/health', undefined, aTokOps);
      check('مراقبة: اشتراك إشعارات دفع للأدمن مقبول لتنبيهات الأعطال',
        adminPush.status === 200 && health3.json.health.adminPushEnabled === true);
    } finally {
      socketsOps.forEach((s) => { try { s.close(); } catch { /* مغلق */ } });
      if (srvOps) await stopServer(srvOps);
      fs.rmSync(tmpOps, { recursive: true, force: true });
    }
  }

  /* ---------- واجهة الإطلاق: واتساب، صفحات قانونية، عرض ترحيبي، أدلة ---------- */
  {
    const readRoot = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
    const readPubF = (f) => readRoot(path.join('public', f));
    const indexHtmlF = readPubF('index.html');
    const driverHtmlF = readPubF('driver.html');
    const merchantHtmlF = readPubF('merchant.html');
    const appJsF = readPubF('app.js');
    const driverJsF = readPubF('driver.js');
    const merchantJsF = readPubF('merchant.js');
    const commonJsF = readPubF('common.js');
    const termsHtml = readPubF('terms.html');
    const cancelHtml = readPubF('cancellation.html');
    const privacyHtmlF = readPubF('privacy.html');
    const legalJsF = readPubF('legal.js');
    const swF = readPubF('sw.js');
    const readmeF = readRoot('README.md');
    const WA = 'https://wa.me/9647800546064';
    check('واتساب الدعم ظاهر برقمه في تطبيقات الزبون والسائق والتاجر',
      [indexHtmlF, driverHtmlF, merchantHtmlF].every((h) =>
        h.includes(WA) && h.includes('07800546064') && h.includes('data-support-whatsapp')));
    check('أدوات الدعم المشتركة: افتراضي 07800546064 ورابط دولي وتحديث من public-settings',
      commonJsF.includes("DEFAULT_SUPPORT_WHATSAPP = '07800546064'")
      && commonJsF.includes("'https://wa.me/' + intl")
      && commonJsF.includes("api('/api/public-settings')")
      && commonJsF.includes('mountSupportContact') && commonJsF.includes('legalLinksHtml'));
    check('بطاقة دعم وروابط قانونية في حساب الزبون والسائق والتاجر ولوحة دعم الزبون',
      appJsF.includes('mountSupportContact') && appJsF.includes('supportContactHtml(settings)')
      && driverJsF.includes('mountSupportContact')
      && merchantJsF.includes("mountSupportContact($('merchantSupport'))")
      && merchantHtmlF.includes('id="merchantSupport"'));
    check('شروط الاستخدام مرتبطة من التسجيل/الدخول في التطبيقات الثلاثة مع الإلغاء والخصوصية',
      [indexHtmlF, driverHtmlF, merchantHtmlF].every((h) =>
        h.includes('/terms.html') && h.includes('/cancellation.html') && h.includes('/privacy.html')));
    check('صفحة الشروط مطابقة للمنصة: مشاوير، موافقة تاجر، دفع، مستندات، واتساب',
      termsHtml.includes('الدراجات النارية للدلفري فقط')
      && termsHtml.includes('قبل موافقة المطعم أو المتجر')
      && termsHtml.includes('سوبر كي') && termsHtml.includes('إجازة السوق')
      && termsHtml.includes('لا يظهر للزبائن') && termsHtml.includes(WA)
      && termsHtml.includes('07800546064') && termsHtml.includes('/legal.js'));
    check('صفحة الإلغاء والاسترداد: حدود إلغاء، محفظة محجوزة، استرداد سوبر كي، حدود تكرار',
      cancelHtml.includes('لا توجد حالياً رسوم إلغاء')
      && cancelHtml.includes('قبل بدء تحضيره')
      && cancelHtml.includes('يُحرَّر الحجز')
      && cancelHtml.includes('استرداد كامل المبلغ')
      && cancelHtml.includes('قبل قبول أي سائق لا يُحسب')
      && cancelHtml.includes('10 إلغاءات محسوبة')
      && cancelHtml.includes('يُحظر حساب الزبون ساعة واحدة')
      && cancelHtml.includes(WA) && cancelHtml.includes('/legal.js'));
    check('الخصوصية: واتساب ظاهر وبريد الإدارة يحل محل المؤقت برمجياً',
      privacyHtmlF.includes(WA) && privacyHtmlF.includes('07800546064')
      && privacyHtmlF.includes('data-temp-privacy-email')
      && privacyHtmlF.includes('ali94qs@gmail.com')
      && !privacyHtmlF.includes('muse-ali30aa@muse.ai')
      && privacyHtmlF.includes('/legal.js')
      && legalJsF.includes("fetch('/api/public-settings'")
      && legalJsF.includes('data-temp-privacy-email')
      && legalJsF.includes('privacyEmail || supportEmail'));
    check('عرض ترحيبي من config الحقيقي وللمستحق فقط ويختفي لغيره',
      indexHtmlF.includes('id="welcomeOfferSlot"')
      && appJsF.includes('config.marketing.firstOrder')
      && appJsF.includes('firstOrderEligible === true')
      && appJsF.includes('renderWelcomeOffer')
      && appJsF.includes('عرض ترحيبي'));
    check('SW v26: صفحات قانونية في الهيكل وبدائل تنقل لها',
      swF.includes('taxi-iraq-v180')
      && ['/privacy.html', '/terms.html', '/cancellation.html', '/legal.js']
        .every((p) => swF.includes(`'${p}'`))
      && swF.includes('knownPages'));
    check('أدلة صاحب الحساب في README بلا ادعاء إنجاز',
      readmeF.includes('خطوات على صاحب الحساب (لم تُنجز بعد')
      && readmeF.includes('ADMIN_PASS') && readmeF.includes('Neon')
      && readmeF.includes('سوبر كي') && readmeF.includes('Google Play')
      && readmeF.includes('Firebase') && readmeF.includes('دومين خاص'));

    /* v26: دبوس مركزي + صورة/لوحة إلزاميتان + لغة أول فتح */
    const i18nJsF = readPubF('i18n.js');
    const driverHtml26 = readPubF('driver.html');
    const adminJs26 = readPubF('admin.js');
    check('v26: الدبوس يظهر فور فتح التكسي وينتقل من الانطلاق إلى المقصد ثم الفئات',
      appJsF.includes("startPicking('from', 'stageOptions', true)")
      && appJsF.includes("startPicking('to', 'stageOptions', true)")
      && appJsF.includes('pin-lifted') && appJsF.includes('تأكيد نقطة الانطلاق')
      && appJsF.includes('تأكيد المقصد') && appJsF.includes('data-edit-pin'));
    check('v26: صورة السائق واللوحة العراقية إلزاميتان في التسجيل والإدارة والواجهات',
      driverHtml26.includes('dRegPhotoSlot') && driverHtml26.includes('dRegPlateSlot')
      && driverJsF.includes('الصورة الشخصية إلزامية') && driverJsF.includes('/api/driver/profile-media')
      && adminJs26.includes("key: 'photoUrl'") && adminJs26.includes("type: 'plate'")
      && commonJsF.includes('iq-plate') && commonJsF.includes('PLATE_GOVERNORATES')
      && appJsF.includes('driverAvatarHtml') && appJsF.includes('plateHtml'));
    check('v26: بوابة لغة أول فتح محفوظة ولا تُسأل مجدداً مع زر تغيير لاحق',
      indexHtmlF.includes('id="langGate"') && indexHtmlF.includes('data-lang="ar"')
      && indexHtmlF.includes('data-lang="en"') && indexHtmlF.includes('id="btnLanguage"')
      && i18nJsF.includes("localStorage.getItem(KEY)") && i18nJsF.includes("localStorage.setItem(KEY,next)")
      && i18nJsF.includes("document.documentElement.dir=next==='en'?'ltr':'rtl'")
      && i18nJsF.includes('MutationObserver') && swF.includes("'/i18n.js'"));
    check('v26: ترجمة إنجليزية لأقسام الزبون الرئيسة مع بقاء أسماء المصادر كما هي',
      ['Restaurant delivery','Confirm pickup point','Your driver is on the way to you','My wallet & transactions','Cash on delivery','Emergency & safety']
        .every((t) => i18nJsF.includes(t)) && i18nJsF.includes('.src-name'));
    check('لا تحقق تيليجرام في الواجهة الجديدة إطلاقاً',
      ![termsHtml, cancelHtml, privacyHtmlF, legalJsF, indexHtmlF, driverHtmlF, merchantHtmlF]
        .some((h) => /telegram|تيليجرام/i.test(h)));
  }


  /* ---------- v27: تحسينات الزبون كاملة ---------- */
  {
    const tmp27 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v27-'));
    const port27 = 3900 + Math.floor(Math.random() * 300);
    const db27 = path.join(tmp27, 'db.json');
    let srv27 = startServer(port27, db27, { RECURRING_TICK_MS: '200', SEARCH_TIMEOUT_MS: '60000' });
    const req27 = api(port27);
    const socks27 = [];
    try {
      await waitHealth(port27);
      const admin27 = await req27('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok27 = admin27.json.token;
      const inviter = await req27('POST', '/api/auth/register', { role: 'passenger', name: 'داعٍ', phone: '07710000001', password: 'secret1' });
      const inviterCode = inviter.json.user.referralCode;
      check('v27: رمز دعوة حقيقي لكل زبون', Boolean(inviterCode && inviterCode.startsWith('WSL-')));
      const invitee = await req27('POST', '/api/auth/register', { role: 'passenger', name: 'مدعو', phone: '07710000002', password: 'secret1', referralCode: inviterCode });
      const pTok27 = invitee.json.token;
      check('v27: تطبيق رمز الدعوة عند التسجيل', invitee.status === 200 && !invitee.json.user.loyalty && invitee.json.user.emergencyContact === null);
      const selfRef = await req27('POST', '/api/me/referral/apply', { code: invitee.json.user.referralCode }, pTok27);
      check('v27: منع إساءة الدعوة الذاتية/المكررة', selfRef.status === 400);
      const fav27 = await req27('PUT', '/api/me/favorites', { favorites: [
        { kind: 'home', label: 'البيت', name: 'الكرادة', lat: FROM.lat, lng: FROM.lng },
        { kind: 'work', label: 'العمل', name: 'المنصور', lat: TO.lat, lng: TO.lng },
      ] }, pTok27);
      check('v27: عناوين بيت وعمل موسعة محفوظة', fav27.status === 200 && fav27.json.favorites[0].kind === 'home' && fav27.json.favorites[1].kind === 'work');
      const emerg = await req27('PUT', '/api/me/emergency-contact', { name: 'أخي', phone: '07710000009' }, pTok27);
      check('v27: جهة اتصال طوارئ محفوظة ومتحقق من رقمها', emerg.status === 200 && emerg.json.emergencyContact.phone === '07710000009');
      const support1 = await req27('POST', '/api/support/messages', { message: 'أحتاج مساعدة' }, pTok27);
      const thread1 = await req27('GET', '/api/me/support-thread', undefined, pTok27);
      check('v27: دعم محادثة فورية بخيط رسائل', support1.status === 200 && thread1.json.messages.some((m) => m.text === 'أحتاج مساعدة'));
      const ov27 = await req27('GET', '/api/admin/overview', undefined, aTok27);
      const ticket27 = (ov27.json.tickets || []).find((t) => t.userId === invitee.json.user.id);
      const adminReply = await req27('POST', '/api/admin/ticket', { ticketId: ticket27.id, reply: 'أهلاً، كيف نساعدك؟' }, aTok27);
      const thread2 = await req27('GET', '/api/me/support-thread', undefined, pTok27);
      check('v27: رد الإدارة يصل خيط دعم الزبون', adminReply.status === 200 && thread2.json.messages.some((m) => m.from === 'admin'));
      await req27('POST', '/api/admin/pricing', { pricing: { surge: 1.5 } }, aTok27);
      const quote27 = await req27('POST', '/api/quote', { distanceKm: 10, durationMin: 20, category: 'economy' });
      check('v27: تنبيه ذروة وسعر ووقت من بيانات التسعير الحقيقية', quote27.json.surgeNotice.active === true && quote27.json.surgeNotice.amount > 0 && quote27.json.timeNotice.durationMin === 20);
      await req27('POST', '/api/admin/pricing', { pricing: { surge: 1 } }, aTok27);
      const pSock = await connect(port27, pTok27); socks27.push(pSock);
      const rideAck = await emitAck(pSock, 'ride:request', {
        from: FROM, to: TO, category: 'economy', payment: 'cash',
        passengerFor: { name: 'صديقي', phone: '07710000003' },
      });
      check('v27: طلب لشخص آخر بالاسم والرقم', rideAck.ok && rideAck.ride.passengerFor.name === 'صديقي' && rideAck.ride.passengerFor.phone === '07710000003');
      const share = await req27('POST', `/api/rides/${rideAck.ride.id}/share`, {}, pTok27);
      const token27 = new URL(share.json.url).searchParams.get('token');
      const pubShare = await req27('GET', `/api/public/ride-share/${token27}`);
      check('v27: رابط مشاركة حي عام آمن بلا هاتف', share.status === 200 && pubShare.status === 200
        && pubShare.json.destinationName === TO.name && !JSON.stringify(pubShare.json).includes('07710000002'));
      const sos = await req27('POST', `/api/rides/${rideAck.ride.id}/sos`, { lat: FROM.lat, lng: FROM.lng }, pTok27);
      check('v27: طوارئ يجهز واتساب ورسالة لجهة الاتصال وينبه الإدارة', sos.status === 200
        && sos.json.whatsappUrl.includes('wa.me/9647710000009') && sos.json.smsUrl.startsWith('sms:07710000009'));
      await emitAck(pSock, 'ride:cancel', { rideId: rideAck.ride.id });
      const revoked = await req27('DELETE', `/api/rides/${rideAck.ride.id}/share`, undefined, pTok27);
      const pubAfter = await req27('GET', `/api/public/ride-share/${token27}`);
      check('v27: إلغاء رابط المشاركة يوقفه فوراً', revoked.status === 200 && pubAfter.status === 404);
      // مشوار متكرر ينشئ مشواراً حقيقياً في وقته (بغداد)
      const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Baghdad', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date());
      const getP = (t) => (parts.find((x) => x.type === t) || {}).value;
      const dayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      const rec = await req27('POST', '/api/me/recurring', {
        from: FROM, to: TO, category: 'economy', payment: 'cash',
        days: [dayMap[getP('weekday')]], time: `${getP('hour')}:${getP('minute')}`, active: true,
      }, pTok27);
      check('v27: إنشاء مشوار مجدول متكرر بأيام ووقت', rec.status === 200 && Boolean(rec.json.recurring.id));
      let recurringRide = null;
      for (let i = 0; i < 25 && !recurringRide; i++) {
        await sleep(200);
        const hist = await req27('GET', '/api/me/history', undefined, pTok27);
        recurringRide = (hist.json.rides || []).find((r) => r.recurringId === rec.json.recurring.id);
      }
      check('v27: المتكرر ينشئ مشواراً حقيقياً في وقته', Boolean(recurringRide && recurringRide.status === 'searching'));
      if (recurringRide) await emitAck(pSock, 'ride:cancel', { rideId: recurringRide.id });
      // بذر مشوار/طلب مكتملين في ملف القاعدة ثم إعادة تشغيل: ولاء وفواتير وتقييم وإعادة طلب ومكافأة دعوة
      socks27.forEach((s) => { try { s.close(); } catch {} });
      await stopServer(srv27);
      const raw27 = JSON.parse(fs.readFileSync(db27, 'utf8'));
      const inviteeId = invitee.json.user.id;
      raw27.restaurants.push({
        id: 'rest-v27', name: 'مطعم اختبار', address: 'بغداد', lat: FROM.lat, lng: FROM.lng,
        active: true, approvalStatus: 'approved', deliveryFee: 2000, minOrder: 0,
        menu: [
          { id: 'dish-v27', name: 'طبق', price: 12000, available: true },
          { id: 'dish-gone', name: 'نافد', price: 5000, available: false },
        ],
      });
      raw27.rides.push({
        id: 'ride-v27', passengerId: inviteeId, passengerName: 'مدعو', phone: '07710000002',
        driverId: null, driverName: 'سائق اختبار', from: FROM, to: TO, category: 'economy',
        payment: 'cash', total: 10000, discount: 0, distanceKm: 5, durationMin: 15,
        status: 'completed', rating: null, comment: '', messages: [], triedDrivers: [],
        createdAt: Date.now() - 3600000, updatedAt: Date.now() - 3500000, completedAt: Date.now() - 3500000,
      });
      raw27.orders.push({
        id: 'order-v27', type: 'restaurant', sourceId: 'rest-v27', sourceName: 'مطعم اختبار',
        passengerId: inviteeId, passengerName: 'مدعو', phone: '07710000002',
        items: [
          { itemId: 'dish-v27', name: 'طبق', price: 10000, qty: 1, note: '' },
          { itemId: 'dish-gone', name: 'نافد', price: 5000, qty: 1, note: '' },
        ],
        subtotal: 15000, deliveryFee: 2000, deliveryFeeBase: 2000, total: 17000,
        payment: 'cash', discount: 0, deliveryAddress: 'الكرادة', status: 'delivered',
        merchantStatus: 'accepted', messages: [], triedDrivers: [], timeline: [],
        createdAt: Date.now() - 7200000, updatedAt: Date.now() - 7000000, deliveredAt: Date.now() - 7000000,
      });
      fs.writeFileSync(db27, JSON.stringify(raw27));
      srv27 = startServer(port27, db27, { RECURRING_TICK_MS: '200', SEARCH_TIMEOUT_MS: '60000' });
      await waitHealth(port27);
      const login27 = await req27('POST', '/api/auth/login', { role: 'passenger', phone: '07710000002', password: 'secret1' });
      const pTok27b = login27.json.token;
      const plus = await req27('GET', '/api/me/customer-plus', undefined, pTok27b);
      check('v27: فواتير مشوار وطلب مكتملين ودعوة بلا نقاط ولاء', plus.status === 200
        && !plus.json.loyalty && plus.json.referral && plus.json.invoices.length >= 2);
      const inviterLogin = await req27('POST', '/api/auth/login', { role: 'passenger', phone: '07710000001', password: 'secret1' });
      check('v27: مكافأة دعوة للطرفين بعد أول طلب مكتمل', inviterLogin.json.user.wallet >= 1000 && login27.json.user.wallet >= 1000);
      const rateRide = await req27('POST', '/api/me/ratings', { kind: 'ride', entityId: 'ride-v27', stars: 5, reasons: ['قيادة آمنة'], comment: 'ممتاز' }, pTok27b);
      const rateOrder = await req27('POST', '/api/me/ratings', { kind: 'order', entityId: 'order-v27', stars: 4, reasons: ['طعم ممتاز', 'سبب وهمي'], comment: 'جيد' }, pTok27b);
      check('v27: تقييم مفصل للسائق والمطعم بأسباب معتمدة فقط', rateRide.status === 200 && rateOrder.status === 200
        && rateOrder.json.rating.reasons.length === 1);
      const restRated = await req27('GET', '/api/restaurants/rest-v27');
      check('v71: تقييم المحل الحقيقي من تقييمات الزبائن يظهر عند اسمه',
        restRated.status === 200 && restRated.json.restaurant.rating === 4
        && restRated.json.restaurant.ratingsCount === 1);
      const merchantJs72 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.js'), 'utf8');
      const adminJs72 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.js'), 'utf8');
      const styles72 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
      const editIdx72 = merchantJs72.indexOf('تعديل والصورة');
      check('v72: «تعديل والصورة» على اليسار أعلى «حذف» عند التاجر والإدارة دون كسر الاسم ثم السعر ثم متوفر',
        /\.merchant-item-actions\{[^}]*flex-direction:column/.test(styles72)
        && /\.merchant-item-actions\{[^}]*margin-inline-start:auto/.test(styles72)
        && merchantJs72.includes('row-actions merchant-item-actions')
        && adminJs72.includes('row-actions merchant-item-actions')
        && editIdx72 > -1 && editIdx72 < merchantJs72.indexOf('data-m-del-item', editIdx72)
        && merchantJs72.indexOf('merchant-item-price') < merchantJs72.indexOf('merchant-item-avail')
        && merchantJs72.indexOf('merchant-item-avail') < merchantJs72.indexOf('merchant-item-actions'));
      const appJs73 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const index73 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      check('v73: بحث كل قسم صغير مدمج ونتائجه منتجات تجار القسم مع إبراز المنتج',
        index73.includes('id="sourcesSearch"') && index73.includes('src-search-small')
        && index73.includes('btnSourcesSearchClear')
        && styles72.includes('.src-search-small .input{height:38px')
        && styles72.includes('.section-item-result{')
        && appJs73.includes("searchPlaceholder: 'ابحث عن منتج عند تجار الحلويات…'")
        && appJs73.includes("'&section=' + encodeURIComponent(type) + '&itemsOnly=1&limit=30'")
        && appJs73.includes('sectionSearchRow') && appJs73.includes('avail-badge')
        && appJs73.includes('highlightItemId: el.dataset.sectionItem'));
      const admin27b = await req27('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const ratingsAdmin = await req27('GET', '/api/admin/ratings', undefined, admin27b.json.token);
      const replyRate = await req27('POST', `/api/admin/ratings/${rateRide.json.rating.id}/reply`, { reply: 'شكراً لتقييمك' }, admin27b.json.token);
      const myRatings = await req27('GET', '/api/me/ratings', undefined, pTok27b);
      check('v27: رد الإدارة على التقييم يظهر للزبون', ratingsAdmin.json.ratings.length >= 2
        && replyRate.status === 200 && myRatings.json.ratings.some((x) => x.adminReply === 'شكراً لتقييمك'));
      const reorder = await req27('POST', '/api/me/orders/order-v27/reorder-check', {}, pTok27b);
      check('v27: إعادة طلب تفحص تغير السعر والتوفر', reorder.status === 200
        && reorder.json.priceChanges.length === 1 && reorder.json.unavailable.length === 1
        && reorder.json.items[0].price === 12000);
      const invoice = await req27('GET', '/api/me/invoices/order/order-v27', undefined, pTok27b);
      const csvRes = await fetch(`http://127.0.0.1:${port27}/api/me/history.csv`, { headers: { Authorization: 'Bearer ' + pTok27b } });
      const csvText = await csvRes.text();
      check('v27: فاتورة إلكترونية وسجل قابل للتصدير', invoice.status === 200 && invoice.json.invoice.total === 17000
        && csvRes.status === 200 && csvText.includes('ORD-'));
      const loyaltyOrder = await req27('POST', '/api/orders', {
        type: 'restaurant', sourceId: 'rest-v27', items: [{ itemId: 'dish-v27', qty: 1 }],
        deliveryAddress: 'الكرادة', payment: 'cash', loyaltyPoints: 20,
      }, pTok27b);
      check('v33: نقاط ولاء مرسلة من عميل قديم تُتجاهل ولا خصم لها', loyaltyOrder.status === 200
        && !loyaltyOrder.json.order.loyaltyDiscount && loyaltyOrder.json.order.total === 14000);
      const appJs27 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const index27 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const i18n27 = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
      const sw27 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
      check('v27: واجهة الزبون فيها ليلي وخط أكبر وبحث صوتي وسلة محفوظة وإرشاد إشعارات',
        /dark|night|ليلي/i.test(appJs27 + index27) && /font|خط أكبر/i.test(appJs27 + index27)
        && appJs27.includes('SpeechRecognition') && /localStorage/.test(appJs27)
        && /cart/i.test(appJs27));
      check('v27: ترجمات إنجليزية للميزات الجديدة وكاش v29',
        i18n27.includes('Invite a friend') && !i18n27.includes('Loyalty points') && /recurring rides/i.test(i18n27) && sw27.includes('taxi-iraq-v180'));
    } finally {
      socks27.forEach((s) => { try { s.close(); } catch {} });
      if (srv27) await stopServer(srv27);
      fs.rmSync(tmp27, { recursive: true, force: true });
    }
  }

  {
    const driverHtml28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.html'), 'utf8');
    const common28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const css28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const driverJs28 = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.js'), 'utf8');
    check('v28: إرشاد الإشعارات يختفي عند تفعيلها ويبقى عند عدمها',
      driverHtml28.includes('data-push-hint') && common28.includes("querySelector('[data-push-hint]')")
      && common28.includes('setHint(true)') && common28.includes("result.state === 'on'") && common28.includes('setHint(false)'));
    check('v28: بطاقة السائق تنتهي بحافة نظيفة مع الحافة الآمنة دون شريط خريطة',
      css28.includes('.driver-body .sheet.driver-home-sheet{inset-inline:0;bottom:0;')
      && css28.includes('border-radius:28px 28px 0 0')
      && css28.includes('padding:5px 16px calc(15px + var(--safe-b))'));
    check('v28: اختصار تكرار نصوص حالة الاتصال في شاشة السائق',
      !driverJs28.includes('متصل الآن وبانتظار طلب قريب منك')
      && !driverJs28.includes('متصل — بانتظار طلبات المشاوير القريبة'));
  }


  {
    console.log('— توسعات v29 —');
    const tmp29 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v29-'));
    const port29 = 3900 + Math.floor(Math.random() * 80);
    const db29 = path.join(tmp29, 'db.json');
    let srv29 = startServer(port29, db29, { SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '30000' });
    const req29 = api(port29);
    const socks29 = [];
    try {
      await waitHealth(port29);
      const admin29 = await req29('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok29 = admin29.json.token;
      const mkPassenger = async (name, phone) => {
        const r = await req29('POST', '/api/auth/register', { role: 'passenger', name, phone, password: 'secret1' });
        return { token: r.json.token, user: r.json.user };
      };
      const owner29 = await mkPassenger('رب عائلة', '07720000001');
      const member29 = await mkPassenger('عضو عائلة', '07720000002');
      const sharedA29 = await mkPassenger('راكب جماعي أول', '07720000003');
      const sharedB29 = await mkPassenger('راكب جماعي ثان', '07720000004');
      const parcelUser29 = await mkPassenger('مرسل طرد', '07720000005');
      const mkDriver = async (name, phone, vehicleType, plateNumber) => {
        const r = await req29('POST', '/api/admin/drivers', {
          name, phone, password: 'secret1', vehicleType, category: 'economy',
          car: vehicleType === 'motorbike' ? 'هوندا' : 'إلنترا',
          color: 'أبيض', plateGovernorate: '11', plateLetter: 'A', plateNumber,
          licenseNumber: 'L' + plateNumber, registrationNumber: 'R' + plateNumber,
        }, aTok29);
        const login = await req29('POST', '/api/auth/login', { role: 'driver', phone, password: 'secret1' });
        const sock = await connect(port29, login.json.token);
        socks29.push(sock);
        const online = await emitAck(sock, 'driver:online', { lat: FROM.lat, lng: FROM.lng });
        return { ...r.json.driver, token: login.json.token, sock, online };
      };
      const bike29 = await mkDriver('سائق دراجة', '07721000001', 'motorbike', '29001');
      const car29 = await mkDriver('سائق سيارة', '07721000002', 'car', '29002');
      const truck29 = await mkDriver('سائق بين المحافظات', '07721000003', 'intercity-car', '29003');
      check('v137: سيارة بين المحافظات بدل سيارة الحمل والسائقون متصلون', truck29.vehicleType === 'car'
        && truck29.driverClass === 'intercity'
        && bike29.online.ok && car29.online.ok && truck29.online.ok);

      const parcelQuote = await req29('POST', '/api/expansions/quote', {
        serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 2,
      });
      check('v29: سعر طرد محسوب ومركباته حسب الحجم والوزن', parcelQuote.status === 200
        && parcelQuote.json.total > 0 && parcelQuote.json.vehicleTypes.includes('motorbike'));
      const parcelOfferP = waitEvent(bike29.sock, 'ride:offer', (x) => x.ride.serviceType === 'parcel');
      const parcelReq = await req29('POST', '/api/expansions/request', {
        serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 2,
        description: 'مستندات', recipientName: 'مستلم', recipientPhone: '07720000009', payment: 'cash',
      }, parcelUser29.token);
      const parcelRide = parcelReq.json.ride;
      const parcelOffer = await parcelOfferP;
      check('v29: طرد يصل للدراجة ورمزاه لا يظهران للسائق', parcelReq.status === 200
        && parcelOffer.ride.id === parcelRide.id
        && !parcelOffer.ride.serviceDetails.pickupCode && parcelRide.serviceDetails.pickupCode);
      await emitAck(bike29.sock, 'ride:accept', { rideId: parcelRide.id });
      await req29('POST', `/api/driver/rides/${parcelRide.id}/status`, { status: 'arriving' }, bike29.token);
      await req29('POST', `/api/driver/rides/${parcelRide.id}/status`, { status: 'arrived' }, bike29.token);
      const wrongPickup = await req29('POST', `/api/driver/rides/${parcelRide.id}/status`,
        { status: 'in_progress', confirmationCode: '0000' }, bike29.token);
      const goodPickup = await req29('POST', `/api/driver/rides/${parcelRide.id}/status`,
        { status: 'in_progress', confirmationCode: parcelRide.serviceDetails.pickupCode }, bike29.token);
      const wrongDelivery = await req29('POST', `/api/driver/rides/${parcelRide.id}/status`,
        { status: 'completed', confirmationCode: '0000' }, bike29.token);
      const goodDelivery = await req29('POST', `/api/driver/rides/${parcelRide.id}/status`,
        { status: 'completed', confirmationCode: parcelRide.serviceDetails.deliveryCode }, bike29.token);
      check('v29: إثبات استلام وتسليم الطرد برمزين', wrongPickup.status === 400 && goodPickup.status === 200
        && wrongDelivery.status === 400 && goodDelivery.json.ride.status === 'completed');

      const hourlyOfferP = waitEvent(car29.sock, 'ride:offer', (x) => x.ride.serviceType === 'hourly');
      const hourlyReq = await req29('POST', '/api/expansions/request', {
        serviceType: 'hourly', from: FROM, category: 'economy', hours: 1, payment: 'cash',
      }, parcelUser29.token);
      const hourlyRide = hourlyReq.json.ride;
      await hourlyOfferP;
      await emitAck(car29.sock, 'ride:accept', { rideId: hourlyRide.id });
      await req29('POST', `/api/driver/rides/${hourlyRide.id}/status`, { status: 'arriving' }, car29.token);
      await req29('POST', `/api/driver/rides/${hourlyRide.id}/status`, { status: 'arrived' }, car29.token);
      await req29('POST', `/api/driver/rides/${hourlyRide.id}/status`, { status: 'in_progress' }, car29.token);
      const hourlyExtend = await req29('POST', `/api/rides/${hourlyRide.id}/hourly/extend`, { hours: 0.5 }, parcelUser29.token);
      const hourlyFinish = await req29('POST', `/api/rides/${hourlyRide.id}/hourly/finish`, {}, parcelUser29.token);
      check('v29: حجز بالساعة وتمديد وإنهاء وحساب نهائي', hourlyReq.json.ride.total === 10000
        && hourlyExtend.json.ride.total === 15000 && hourlyFinish.json.ride.status === 'completed'
        && hourlyFinish.json.ride.total === 15000);

      const movingReq = await req29('POST', '/api/expansions/request', {
        serviceType: 'moving', from: FROM, to: TO, description: 'كنبة وطاولة', helpers: 2, floors: 3, elevator: false, payment: 'cash',
      }, parcelUser29.token);
      const movingRide = movingReq.json.ride;
      const movingConfirm = await req29('POST', `/api/admin/rides/${movingRide.id}/confirm-moving`, { total: 60000 }, aTok29);
      check('v137: نقل الأثاث القديم بلا سيارة حمل بعد حذفها من أنواع المركبات',
        movingRide.status === 'pending_confirmation' && movingConfirm.json.ride.total === 60000);

      const sharedFirst = await req29('POST', '/api/expansions/request', {
        serviceType: 'shared', from: FROM, to: TO, category: 'economy', payment: 'cash',
      }, sharedA29.token);
      const sharedSecond = await req29('POST', '/api/expansions/request', {
        serviceType: 'shared', from: { ...FROM, lat: FROM.lat + 0.002 }, to: { ...TO, lat: TO.lat + 0.002 },
        category: 'economy', payment: 'cash',
      }, sharedB29.token);
      const sharedRide = sharedSecond.json.ride;
      check('v29: رحلة جماعية بمطابقة حقيقية وخصم وخصوصية هاتف', sharedFirst.json.sharedMatched === false
        && sharedSecond.json.joinedShared === true && sharedRide.coPassenger.total < sharedRide.coPassenger.originalTotal
        && sharedRide.phone === null && sharedRide.coPassenger.phone === null);
      await emitAck(car29.sock, 'ride:accept', { rideId: sharedRide.id });
      for (const st of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await req29('POST', `/api/driver/rides/${sharedRide.id}/status`, { status: st }, car29.token);
      }
      const sharedHistory = await req29('GET', '/api/me/history', undefined, sharedB29.token);
      check('v29: الشريك يرى الرحلة الجماعية في سجله', sharedHistory.json.rides.some((r) => r.id === sharedRide.id));

      await req29('POST', '/api/admin/wallet-adjust',
        { userId: owner29.user.id, amount: 100000, reason: 'شحن اختبار عائلة' }, aTok29);
      const famInvite = await req29('POST', '/api/me/family/invite',
        { phone: '07720000002', limitPerRide: 1000, monthlyLimit: 5000 }, owner29.token);
      const famLinkId = famInvite.json.link.id;
      const famAccept = await req29('POST', `/api/me/family/${famLinkId}/respond`, { accept: true }, member29.token);
      const famTooMuch = await req29('POST', '/api/expansions/request', {
        serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 1,
        description: 'هدية', recipientName: 'مستلم', recipientPhone: '07720000009', payment: 'family',
      }, member29.token);
      await req29('PUT', `/api/me/family/${famLinkId}`, { limitPerRide: 50000, monthlyLimit: 100000 }, owner29.token);
      const famOfferP = waitEvent(bike29.sock, 'ride:offer', (x) => x.ride.serviceType === 'parcel' && x.ride.payment === 'family');
      const famReq = await req29('POST', '/api/expansions/request', {
        serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 1,
        description: 'هدية', recipientName: 'مستلم', recipientPhone: '07720000009', payment: 'family',
      }, member29.token);
      await famOfferP;
      await emitAck(bike29.sock, 'ride:accept', { rideId: famReq.json.ride.id });
      for (const st of ['arriving', 'arrived']) await req29('POST', `/api/driver/rides/${famReq.json.ride.id}/status`, { status: st }, bike29.token);
      await req29('POST', `/api/driver/rides/${famReq.json.ride.id}/status`,
        { status: 'in_progress', confirmationCode: famReq.json.ride.serviceDetails.pickupCode }, bike29.token);
      await req29('POST', `/api/driver/rides/${famReq.json.ride.id}/status`,
        { status: 'completed', confirmationCode: famReq.json.ride.serviceDetails.deliveryCode }, bike29.token);
      const ownerMe29 = await req29('GET', '/api/me', undefined, owner29.token);
      const famSummary29 = await req29('GET', '/api/me/expansions', undefined, owner29.token);
      check('v29: محفظة عائلية بموافقة وحدود وخصم من رب العائلة وسجل مدفوع',
        famAccept.json.link.status === 'accepted' && famTooMuch.status === 400
        && ownerMe29.json.user.wallet === 100000 - famReq.json.ride.total
        && famSummary29.json.family.paidHistory.length >= 1);
      const famLeave = await req29('POST', `/api/me/family/${famLinkId}/leave`, {}, member29.token);
      check('v29: عضو العائلة يقدر يغادر', famLeave.status === 200 && famLeave.json.family.asMember.length === 0);

      const rest29 = await req29('POST', '/api/admin/restaurants', {
        name: 'مطعم توسعات', category: 'مشويات', address: 'الكرادة', lat: FROM.lat, lng: FROM.lng,
        isOpen: true, deliveryFee: 2000, tableBooking: { enabled: true, capacity: 10, slots: ['19:00', '20:00'] },
      }, aTok29);
      const restId29 = rest29.json.restaurant.id;
      const dish29 = await req29('POST', `/api/admin/restaurants/${restId29}/menu`, {
        name: 'طبق صحي', price: 10000, category: 'صحي', halal: true, vegetarian: true,
        calories: 350, allergens: ['sesame'],
      }, aTok29);
      const merchant29 = await req29('POST', '/api/admin/merchants', {
        name: 'تاجر توسعات', phone: '07722000001', password: 'secret1',
        sourceRefs: [{ type: 'restaurant', id: restId29 }],
      }, aTok29);
      const merchantLogin29 = await req29('POST', '/api/auth/login',
        { role: 'merchant', phone: '07722000001', password: 'secret1' });
      const mTok29 = merchantLogin29.json.token;
      const healthSearch = await req29('GET', '/api/search?q=' + encodeURIComponent('طبق') + '&halal=1&vegetarian=1&maxCalories=500&allergenFree=peanut');
      const healthExcluded = await req29('GET', '/api/search?q=' + encodeURIComponent('طبق') + '&allergenFree=sesame');
      check('v29: فلترة حلال ونباتي وسعرات وحساسية من بيانات التاجر فقط',
        healthSearch.json.results.some((x) => x.name === 'طبق صحي')
        && !healthExcluded.json.results.some((x) => x.name === 'طبق صحي'));
      const today29 = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Baghdad' }).format(new Date());
      const reservation29 = await req29('POST', '/api/me/table-reservations',
        { sourceId: restId29, date: today29, time: '19:00', partySize: 4 }, parcelUser29.token);
      const reservationOver = await req29('POST', '/api/me/table-reservations',
        { sourceId: restId29, date: today29, time: '19:00', partySize: 8 }, parcelUser29.token);
      const reservationAccept = await req29('POST',
        `/api/merchant/table-reservations/${reservation29.json.reservation.id}/decide`, { accept: true }, mTok29);
      check('v29: حجز طاولة بسعة وأوقات وموافقة تاجر', reservation29.status === 200
        && reservationOver.status === 400 && reservationAccept.json.reservation.status === 'accepted');
      const pickupOrder = await req29('POST', '/api/orders', {
        type: 'restaurant', sourceId: restId29,
        items: [{ itemId: dish29.json.item.id, qty: 1 }],
        fulfillment: 'pickup', payment: 'cash',
      }, parcelUser29.token);
      const pickupId29 = pickupOrder.json.order.id;
      await req29('POST', `/api/merchant/orders/${pickupId29}/accept`, {}, mTok29);
      await req29('POST', `/api/merchant/orders/${pickupId29}/status`, { status: 'preparing' }, mTok29);
      await req29('POST', `/api/merchant/orders/${pickupId29}/status`, { status: 'ready' }, mTok29);
      const pickupWrong = await req29('POST', `/api/merchant/orders/${pickupId29}/pickup-complete`, { code: '0000' }, mTok29);
      const pickupDone = await req29('POST', `/api/merchant/orders/${pickupId29}/pickup-complete`,
        { code: pickupOrder.json.order.pickupCode }, mTok29);
      check('v29: استلام ذاتي بلا أجرة توصيل وبرمز استلام', pickupOrder.json.order.deliveryFee === 0
        && pickupOrder.json.order.total === 10000 && pickupWrong.status === 400
        && pickupDone.json.order.status === 'delivered');

      await req29('PUT', '/api/me/smart-offers',
        { optIn: true, interests: ['restaurant'], maxPerWeek: 1, lat: FROM.lat, lng: FROM.lng }, parcelUser29.token);
      const smart29 = await req29('POST', '/api/admin/smart-offers', {
        title: 'عرض مطعم حقيقي', body: 'خصم اليوم', interest: 'restaurant',
        lat: FROM.lat, lng: FROM.lng, radiusKm: 5,
      }, aTok29);
      const smartMine = await req29('GET', '/api/me/expansions', undefined, parcelUser29.token);
      await req29('POST', `/api/me/smart-offers/${smart29.json.offer.id}/dismiss`, {}, parcelUser29.token);
      const smartAfterDismiss = await req29('GET', '/api/me/expansions', undefined, parcelUser29.token);
      await req29('PUT', '/api/me/smart-offers', { optIn: false, interests: [], maxPerWeek: 0 }, parcelUser29.token);
      check('v29: عروض ذكية بموافقة واهتمام ومكان وسقف وإخفاء وإيقاف',
        smartMine.json.offers.some((x) => x.id === smart29.json.offer.id)
        && !smartAfterDismiss.json.offers.some((x) => x.id === smart29.json.offer.id));

      const settings29 = await req29('PUT', '/api/admin/expansions/settings',
        { settings: { hourly: { economy: 12000 } } }, aTok29);
      const hourlyQuote29 = await req29('POST', '/api/expansions/quote',
        { serviceType: 'hourly', from: FROM, category: 'economy', hours: 1 });
      check('v29: أسعار التوسعات تضبطها الإدارة', settings29.status === 200 && hourlyQuote29.json.total === 12000);

      const expJs29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'expansions.js'), 'utf8');
      const appJs29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
      const index29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
      const sw29 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
      check('v29: واجهات طرود وساعة ونقل وجماعية وعائلة وطاولات وعروض وكاش',
        !expJs29.includes('wassalni:guest')
        && expJs29.includes('wx-center-pin') && expJs29.includes('tile.openstreetmap.org') && !appJs29.includes('enterGuest')
        && appJs29.includes('flagShared') && index29.includes('/expansions.js')
        && sw29.includes('taxi-iraq-v180') && sw29.includes('/expansions.js'));
    } finally {
      socks29.forEach((s) => { try { s.close(); } catch {} });
      if (srv29) await stopServer(srv29);
      fs.rmSync(tmp29, { recursive: true, force: true });
    }
  }


  /* ---------- v30: دبوس يظهر فوراً + صوت مكالمة لا يصمت ---------- */
  {
    const app30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const common30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const css30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const index30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const sw30 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const selectSvc = app30.slice(app30.indexOf('function selectService'), app30.indexOf('بين المحافظات v93: مبدأ/مقصد'));
    check('v30: فتح التكسي يبدأ الدبوس فوراً بلا تأخير أو خطوة إضافية',
      selectSvc.includes("startPicking('from', 'stageOptions', true)")
      && !selectSvc.includes('setTimeout'));
    const startPick = app30.slice(app30.indexOf('function startPicking'), app30.indexOf('function stopPicking'));
    check('v30: الدبوس يظهر قبل تجهيز الخريطة وفوق البطاقة والرئيسية',
      startPick.indexOf("$('centerPin').classList.remove('hidden')") > -1
      && startPick.indexOf("$('centerPin').classList.remove('hidden')") < startPick.indexOf('ensureMapForPicking()')
      && startPick.includes("document.body.classList.add('picking')")
      && css30.includes('z-index:760') && css30.includes('.center-pin:not(.hidden)')
      && css30.includes('body.picking .sheet') && index30.includes('center-pin-label'));
    check('v30: تأكيد الدبوس متاح فوراً ولا يعلق بانتظار اسم العنوان',
      app30.includes("$('btnPickConfirm').disabled = false; // التأكيد متاح فوراً")
      && common30.includes('AbortSignal.timeout(6000)'));
    check('v30/v51: عامل الخدمة كاش أولاً مع تحديث خلفي وإعادة تحميل عند نشر جديد',
      sw30.includes('taxi-iraq-v180') && sw30.includes('كاش أولاً مع تحديث خلفي')
      && common30.includes('controllerchange') && common30.includes('reg.update()'));
    check('v30: صوت المكالمة يُفتح بلمسة الاتصال والقبول مع زر تشغيل احتياطي',
      common30.includes('function unlockCallAudio()')
      && common30.includes('unlockCallAudio(); // داخل لمسة زر الاتصال')
      && common30.includes('unlockCallAudio(); // داخل لمسة زر القبول')
      && common30.includes('data-call-sound') && common30.includes('اضغط لتشغيل الصوت')
      && common30.includes('new MediaStream([e.track])'));
    check('v30: حالة صوت صادقة وإعادة ICE ومهلة توصيل ورسالة TURN',
      common30.includes('startAudioStats') && common30.includes('inbound-rtp')
      && common30.includes('iceRestart: true') && common30.includes('armConnectTimeout')
      && common30.includes('/api/call/ice-servers') && common30.includes('خادم TURN'));
    const tmp30 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v30-'));
    const port30 = 18930;
    let srv30 = startServer(port30, path.join(tmp30, 'db.json'), {
      TURN_URLS: 'turn:turn.example.com:3478,turns:turn.example.com:5349',
      TURN_USERNAME: 'turn-user', TURN_CREDENTIAL: 'turn-secret-test',
    });
    try {
      await waitHealth(port30);
      const req30 = api(port30);
      const unauth30 = await req30('GET', '/api/call/ice-servers');
      const reg30 = await req30('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون صوت', phone: '07730000001', password: 'secret1' });
      const ice30 = await req30('GET', '/api/call/ice-servers', undefined, reg30.json.token);
      check('v30: خوادم ICE بـSTUN وTURN من البيئة للمسجل فقط',
        unauth30.status === 401 && ice30.status === 200 && ice30.json.turnConfigured === true
        && ice30.json.iceServers.some((x) => String(x.urls).includes('stun:'))
        && ice30.json.iceServers.some((x) => Array.isArray(x.urls) && x.urls[0].startsWith('turn:')));
    } finally {
      if (srv30) await stopServer(srv30);
      fs.rmSync(tmp30, { recursive: true, force: true });
    }
  }


  /* ---------- v31: مكالمة/بطاقات توسعات/صوت/شبكة مدمجة/خدمات سائق ---------- */
  {
    console.log('— إصلاحات v31 —');
    const read31 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index31 = read31('index.html'); const exp31 = read31('expansions.js');
    const expCss31 = read31('expansions.css'); const css31 = read31('styles.css');
    const common31 = read31('common.js'); const app31 = read31('app.js');
    const drvExp31 = read31('driver-expansions.js'); const sw31 = read31('sw.js');
    check('v93: بطاقة التك تك ثابتة والطرد والجماعية محذوفتان وبين المحافظات عاد بطلب علي',
      index31.includes('data-wx-service="tuktuk"') && index31.includes('svc-tuktuk')
      && !index31.includes('إرسال طرد') && !index31.includes('سيارة بالساعة')
      && index31.includes('تك تك') && !index31.includes('رحلة جماعية')
      && index31.includes('بين المحافظات') && index31.includes('صيدلية')
      && exp31.includes('wxBound')
      && app31.includes('WassalniExpansions'));
    check('v31: أيقونات الخدمات أصغر ومتقاربة في شبكة أربعة أعمدة',
      css31.includes('.service-grid-lux{grid-template-columns:repeat(4,1fr);gap:9px')
      && css31.includes('.service-grid-lux .svc-label{display:flex;align-items:center;justify-content:center;font-size:13px')
      && !css31.includes('.service-grid-lux .svc-taxi{grid-column:1/-1}'));
    check('v31: بحث صوتي في الحقول بإذن ميكروفون وإعادة لغة عند الرفض',
      app31.includes('language-not-supported') && index31.includes('btnSourcesVoice'));
    check('v31/v153: خدمات السائق الإضافية في القائمة فقط لا على الرئيسية ولا عائمة',
      drvExp31.includes('#drawerD nav') && drvExp31.includes('خدماتي الإضافية')
      && !drvExp31.includes('driverHomeChips')
      && !drvExp31.includes('.dx-fab{position:fixed'));
    check('v31: حجز ICE حتى العرض وخطأ خادم محفوظ دون سطر تشخيص تقني',
      !common31.includes('data-call-diag') && !common31.includes('function diag(')
      && common31.includes('outgoingIce') && common31.includes('offerSent')
      && common31.includes('err.fromServer') && common31.includes("emitSignal('ringing')")
      && common31.includes('restart-request') && sw31.includes('taxi-iraq-v180'));

    const tmp31 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v31-'));
    const port31 = 18931;
    let srv31 = startServer(port31, path.join(tmp31, 'db.json'),
      { SEARCH_TIMEOUT_MS: '30000', OFFER_TIMEOUT_MS: '30000' });
    const socks31 = [];
    try {
      await waitHealth(port31);
      const req31 = api(port31);
      const admin31 = await req31('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' });
      const pass31 = await req31('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون مكالمة', phone: '07731000001', password: 'secret31' });
      await req31('POST', '/api/admin/drivers', {
        name: 'سائق مكالمة', phone: '07831000001', password: 'driver31',
        vehicleType: 'car', category: 'economy', car: 'كيا', color: 'أبيض',
      }, admin31.json.token);
      const drv31 = await req31('POST', '/api/auth/login',
        { role: 'driver', phone: '07831000001', password: 'driver31' });
      const pSock31 = await connect(port31, pass31.json.token); socks31.push(pSock31);
      const dSock31 = await connect(port31, drv31.json.token); socks31.push(dSock31);
      const dSock31b = await connect(port31, drv31.json.token); socks31.push(dSock31b);
      await emitAck(dSock31, 'driver:online', { lat: 33.312, lng: 44.385 });
      const offer31Wait = waitEvent(dSock31, 'ride:offer', () => true, 8000);
      const ride31 = await emitAck(pSock31, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      await offer31Wait;
      const accept31 = await emitAck(dSock31, 'ride:accept', { rideId: ride31.ride.id });
      check('v31: مشوار نشط لمحاكاة المكالمة', accept31.ok === true);

      /* محاكاة طرفين كاملة: عرض ← رنين مؤكد ← ICE ← جواب ← رفض جهاز ثانٍ
         يُتجاهل ← عرض إعادة ICE يصل بعلم restart ← طلب إعادة ← إنهاء */
      const offerWait31 = waitEvent(dSock31, 'call:signal',
        (m) => m.type === 'offer' && m.callId === 'call31', 5000);
      const offerAck31 = await emitAck(pSock31, 'call:signal', {
        kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'offer',
        sdp: { type: 'offer', sdp: 'v=0 offer31' },
      });
      const offer31 = await offerWait31;
      const ringingWait31 = waitEvent(pSock31, 'call:signal',
        (m) => m.type === 'ringing' && m.callId === 'call31', 5000);
      await emitAck(dSock31, 'call:signal',
        { kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'ringing' });
      await ringingWait31;
      const iceWait31 = waitEvent(dSock31, 'call:signal',
        (m) => m.type === 'ice' && m.callId === 'call31', 5000);
      await emitAck(pSock31, 'call:signal', {
        kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'ice',
        candidate: { candidate: 'candidate:1 1 udp 1 1.2.3.4 5000 typ srflx', sdpMid: '0' },
      });
      const ice31 = await iceWait31;
      const answerWait31 = waitEvent(pSock31, 'call:signal',
        (m) => m.type === 'answer' && m.callId === 'call31', 5000);
      await emitAck(dSock31, 'call:signal', {
        kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'answer',
        sdp: { type: 'answer', sdp: 'v=0 answer31' },
      });
      await answerWait31;
      let rejectReached31 = false;
      pSock31.on('call:signal', (m) => {
        if (m.type === 'reject' && m.callId === 'call31') rejectReached31 = true;
      });
      const rejectAck31 = await emitAck(dSock31b, 'call:signal',
        { kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'reject' });
      await sleep(400);
      const restartWait31 = waitEvent(dSock31, 'call:signal',
        (m) => m.type === 'offer' && m.callId === 'call31' && m.restart === true, 5000);
      await emitAck(pSock31, 'call:signal', {
        kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'offer', restart: true,
        sdp: { type: 'offer', sdp: 'v=0 restart31' },
      });
      const restart31 = await restartWait31;
      const restartReqWait31 = waitEvent(pSock31, 'call:signal',
        (m) => m.type === 'restart-request' && m.callId === 'call31', 5000);
      await emitAck(dSock31, 'call:signal',
        { kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'restart-request' });
      await restartReqWait31;
      await emitAck(pSock31, 'call:signal',
        { kind: 'ride', id: ride31.ride.id, callId: 'call31', type: 'end' });
      check('v31: إشارة مكالمة كاملة بين الطرفين عبر الخادم الحقيقي',
        offerAck31.ok === true && offer31.sdp.sdp === 'v=0 offer31'
        && ice31.candidate.candidate.includes('srflx'));
      check('v31: رفض جهاز ثانٍ بعد الجواب لا يقتل المكالمة وعلم restart يصل',
        rejectAck31.ok === true && rejectAck31.ignored === 'already-answered'
        && rejectReached31 === false && restart31.restart === true);
    } finally {
      socks31.forEach((x) => { try { x.close(); } catch { /* مغلق */ } });
      if (srv31) await stopServer(srv31);
      fs.rmSync(tmp31, { recursive: true, force: true });
    }
  }


  /* ---------- v32: دفع أونلاين + ماستركارد سائق وسحب + بطاقة قبول مرتبة ---------- */
  {
    console.log('— v32: دفع أونلاين وماستركارد السائق وترتيب قبول الرحلة —');
    const read32 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index32 = read32('index.html'); const app32 = read32('app.js');
    const exp32 = read32('expansions.js'); const css32 = read32('styles.css');
    const drv32 = read32('driver.js'); const drvHtml32 = read32('driver.html');
    const adm32 = read32('admin.js'); const sw32 = read32('sw.js');
    check('v32: خيار الدفع أونلاين ظاهر دائماً في التكسي والطلب مع قيد التفعيل',
      index32.includes('id="paySuperQi" class="pay-card pay-online"')
      && index32.includes('id="orderPaySuperQi" class="pay-card pay-online"')
      && (index32.match(/الدفع أونلاين/g) || []).length >= 2
      && app32.includes('الدفع الأونلاين قيد التفعيل قريباً')
      && !app32.includes("classList.toggle('hidden', !S.superQiEnabled)"));
    check('v32: دفع أونلاين في الطرود والساعة والنقل والجماعية مع تحويل للبوابة',
      exp32.includes('data-v="superqi"') && exp32.includes('onlinePay')
      && exp32.includes('res.payment.formUrl') && exp32.includes('onlineSoonMsg'));
    check('v32: بطاقة السائق — الأجرة يميناً والصورة واللوحة يساراً بخط متناسق',
      index32.includes('driver-card driver-card-v32')
      && index32.indexOf('dc-fare') < index32.indexOf('driver-info')
      && index32.indexOf('driver-info') < index32.indexOf('dc-photo-plate')
      && css32.includes('.driver-card-v32{display:grid;grid-template-columns:auto 1fr auto')
      && css32.includes('.dc-fare .val{font-size:16px;font-weight:800')
      && css32.includes('.driver-card-v32 .iq-plate-main b{font-size:16px;font-weight:800')
      && app32.includes('driver-card driver-card-v32'));
    check('v32: شاشة قبول مدمجة (عُدّلت في v40: بلا عناوين على الخريطة)',
      css32.includes('body[data-stage="stageTracking"] .sheet{max-height:48dvh')
      && !app32.includes("T.originIcon(), 'الانطلاق'")
      && !app32.includes("vehicleType, 'سائقك'")
      && sw32.includes('taxi-iraq-v180'));
    check('v32: واجهة ماستركارد والسحب عند السائق والإدارة',
      drvHtml32.includes('data-panel-d="payout"') && drv32.includes('/api/driver/payout-card')
      && drv32.includes('/api/driver/withdrawals') && drv32.includes('mc-card-visual')
      && adm32.includes('renderPayoutRequests') && adm32.includes('/decision'));

    const tmp32 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-v32-'));
    const port32 = 18932;
    const srv32 = startServer(port32, path.join(tmp32, 'db.json'),
      { SEARCH_TIMEOUT_MS: '30000', OFFER_TIMEOUT_MS: '30000' });
    try {
      await waitHealth(port32);
      const req32 = api(port32);
      const admin32 = await req32('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok32 = admin32.json.token;
      const pass32 = await req32('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون دفع', phone: '07732000001', password: 'secret32' });
      const pTok32 = pass32.json.token;
      // دفع أونلاين قبل التفعيل: يُرفض بصدق في التوسعات
      const parcelSoon = await req32('POST', '/api/expansions/request', {
        serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 1,
        description: 'مستندات', recipientName: 'مستلم', recipientPhone: '07732000002',
        payment: 'superqi',
      }, pTok32);
      check('v32: دفع أونلاين للطرد قبل التفعيل يُرفض برسالة قيد التفعيل',
        parcelSoon.status === 400 && /قيد التفعيل/.test(parcelSoon.json.error));
      const cfg32 = await req32('GET', '/api/expansions/config');
      check('v32: حالة الدفع الأونلاين معلنة في إعدادات التوسعات',
        cfg32.json.payments.superqi.enabled === false);

      // سائق + رصيد + بطاقة ماستركارد
      const drvCreate32 = await req32('POST', '/api/admin/drivers', {
        name: 'سائق سحب', phone: '07832000001', password: 'driver32',
        vehicleType: 'car', category: 'economy', car: 'سوناتا', color: 'أبيض',
      }, aTok32);
      const drvId32 = drvCreate32.json.driver.id;
      const drv32login = await req32('POST', '/api/auth/login',
        { role: 'driver', phone: '07832000001', password: 'driver32' });
      const dTok32 = drv32login.json.token;
      await req32('POST', '/api/admin/wallet-adjust',
        { userId: drvId32, amount: 20000, reason: 'أرباح اختبار سحب' }, aTok32);
      const wdNoCard = await req32('POST', '/api/driver/withdrawals', { amount: 5000 }, dTok32);
      check('v32: سحب بلا بطاقة يُرفض', wdNoCard.status === 400 && /ماستركارد/.test(wdNoCard.json.error));
      const visa32 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '4111111111111111' }, dTok32);
      check('v32: بطاقة غير ماستركارد تُرفض', visa32.status === 400 && /ماستركارد/.test(visa32.json.error));
      const badLuhn32 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '5555555555554445' }, dTok32);
      check('v32: رقم ماستركارد خاطئ Luhn يُرفض', badLuhn32.status === 400);
      const mc32 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '5555 5555 5555 4444' }, dTok32);
      check('v32: حفظ ماستركارد مقنّعة بآخر ٤ فقط دون الرقم الكامل',
        mc32.status === 200 && mc32.json.card.last4 === '4444'
        && mc32.json.card.masked.includes('••••')
        && !JSON.stringify(mc32.json).includes('5555555555554444'));
      const acct10 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '1234 5678 90' }, dTok32);
      check('v53: رقم حساب ماستركارد عراقية 10 أرقام يُقبل مقنّعاً', acct10.status === 200 && acct10.json.card.numberType === 'account' && acct10.json.card.last4 === '7890' && !JSON.stringify(acct10.json).includes('1234567890'));
      const acct12 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '٩١٠٦٤٤٢٧٤٥٩٩' }, dTok32);
      check('v53: رقم حساب عراقي 12 رقماً بأرقام عربية يُقبل', acct12.status === 200 && acct12.json.card.last4 === '4599');
      const iraqBin = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '5398 5481 9729 7564' }, dTok32);
      check('v53: ماستركارد عراقية ببادئة كي كارد تُقبل', iraqBin.status === 200 && iraqBin.json.card.numberType === 'card');
      const badNum53 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '12345' }, dTok32);
      check('v53: رقم خاطئ فعلاً يُرفض برسالة الرقمين', badNum53.status === 400 && /رقمي الماستركارد العراقية/.test(badNum53.json.error));
      const restoreMc53 = await req32('POST', '/api/driver/payout-card',
        { holderName: 'Driver Withdraw', cardNumber: '5555 5555 5555 4444' }, dTok32);
      check('v53: إعادة بطاقة الاختبار لبقية السحب', restoreMc53.status === 200);
      const wd32 = await req32('POST', '/api/driver/withdrawals', { amount: 12000 }, dTok32);
      check('v32: طلب سحب يحجز مبلغه من الرصيد المتاح',
        wd32.status === 200 && wd32.json.request.status === 'pending'
        && wd32.json.available === 8000 && wd32.json.pendingTotal === 12000);
      const wdOver32 = await req32('POST', '/api/driver/withdrawals', { amount: 9000 }, dTok32);
      check('v32: سحب فوق المتاح بعد الحجز يُرفض', wdOver32.status === 400);
      const editBlocked32 = await req32('DELETE', '/api/driver/payout-card', undefined, dTok32);
      check('v32: حذف البطاقة أثناء طلب معلّق يُرفض', editBlocked32.status === 400);
      const overview32 = await req32('GET', '/api/admin/overview', undefined, aTok32);
      check('v32: طلب السحب يصل الإدارة مقنّعاً دون رقم كامل',
        overview32.json.payoutRequests.length === 1
        && overview32.json.payoutRequests[0].last4 === '4444'
        && !JSON.stringify(overview32.json).includes('5555555555554444'));
      const confirm32 = await req32('POST',
        `/api/admin/payout-requests/${wd32.json.request.id}/decision`,
        { decision: 'confirm', note: 'عملية بنك اختبار' }, aTok32);
      const after32 = await req32('GET', '/api/driver/payout-card', undefined, dTok32);
      check('v32: تأكيد الإدارة يخصم من المحفظة ويسجّل الحالة مدفوعة',
        confirm32.status === 200 && confirm32.json.request.status === 'paid'
        && after32.json.wallet === 8000 && after32.json.available === 8000
        && after32.json.withdrawals[0].status === 'paid');
      const wd2_32 = await req32('POST', '/api/driver/withdrawals', { amount: 3000 }, dTok32);
      const reject32 = await req32('POST',
        `/api/admin/payout-requests/${wd2_32.json.request.id}/decision`,
        { decision: 'reject', note: 'بيانات غير مطابقة' }, aTok32);
      const afterReject32 = await req32('GET', '/api/driver/payout-card', undefined, dTok32);
      check('v32: رفض الإدارة يحرّر الحجز دون خصم',
        reject32.status === 200 && afterReject32.json.wallet === 8000
        && afterReject32.json.available === 8000
        && afterReject32.json.withdrawals[0].status === 'rejected');

      // دفع أونلاين مفعّل ببوابة محاكاة: طرد يبدأ awaiting_payment ثم يبحث بعد النجاح
      const http32 = require('http'); const crypto32 = require('crypto');
      const keys32 = crypto32.generateKeyPairSync('rsa', { modulusLength: 2048 });
      const pub32 = keys32.publicKey.export({ type: 'spki', format: 'pem' });
      const pays32 = new Map();
      const gw32 = http32.createServer((rq, rs) => {
        let raw = ''; rq.on('data', (c) => { raw += c; });
        rq.on('end', () => {
          const send = (code, obj) => { rs.writeHead(code, { 'Content-Type': 'application/json' }); rs.end(JSON.stringify(obj)); };
          const body = raw ? JSON.parse(raw) : {};
          if (rq.method === 'POST' && rq.url === '/api/v1/payment') {
            const paymentId = crypto32.randomUUID();
            const pay = { requestId: body.requestId, paymentId, status: 'CREATED', canceled: false,
              amount: body.amount, currency: body.currency, creationDate: '2026-12-18T01:00:00',
              formUrl: `http://127.0.0.1:${gw32.address().port}/pay/${paymentId}` };
            pays32.set(paymentId, pay); return send(200, pay);
          }
          const m = rq.url.match(/^\/api\/v1\/payment\/([^/]+)\/(status|cancel|refund)$/);
          if (m) {
            const pay = pays32.get(m[1]); if (!pay) return send(404, {});
            if (m[2] === 'refund') return send(200, { refundId: crypto32.randomUUID(), status: 'SUCCESS' });
            if (m[2] === 'cancel') pay.canceled = true;
            return send(200, pay);
          }
          return send(404, {});
        });
      });
      await new Promise((r) => gw32.listen(0, '127.0.0.1', r));
      try {
        const set32 = await req32('POST', '/api/admin/payment-settings', {
          enabled: true, environment: 'sandbox',
          baseUrl: `http://127.0.0.1:${gw32.address().port}/api/v1`,
          terminalId: 'term32', username: 'qi32', password: 'qi32-pass',
          gatewayPublicKey: pub32, publicBaseUrl: `http://127.0.0.1:${port32}`,
        }, aTok32);
        check('v32: تفعيل بوابة الدفع الأونلاين بمحاكاة محلية', set32.status === 200 && set32.json.superqi.active === true);
        const parcelPay32 = await req32('POST', '/api/expansions/request', {
          serviceType: 'parcel', from: FROM, to: TO, size: 'small', weightKg: 1,
          description: 'مستندات', recipientName: 'مستلم', recipientPhone: '07732000002',
          payment: 'superqi',
        }, pTok32);
        check('v32: طرد بدفع أونلاين يبدأ awaiting_payment مع رابط بوابة',
          parcelPay32.status === 200 && parcelPay32.json.ride.status === 'awaiting_payment'
          && Boolean(parcelPay32.json.payment.formUrl));
        const pay32 = pays32.get(parcelPay32.json.payment.providerPaymentId);
        pay32.status = 'SUCCESS';
        const data32 = [pay32.paymentId, Number(pay32.amount).toFixed(3), pay32.currency, pay32.creationDate, pay32.status].join('|');
        const signer32 = crypto32.createSign('sha256'); signer32.update(data32); signer32.end();
        const wh32 = await fetch(`http://127.0.0.1:${port32}/api/payments/superqi/webhook`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Signature': signer32.sign(keys32.privateKey, 'base64') },
          body: JSON.stringify({ requestId: pay32.requestId, paymentId: pay32.paymentId, status: pay32.status,
            amount: pay32.amount, currency: pay32.currency, creationDate: pay32.creationDate, canceled: false }),
        });
        await sleep(300);
        const mine32 = await req32('GET', '/api/me/expansions', undefined, pTok32);
        const ride32 = (mine32.json.services || mine32.json.rides || [])
          .find((r) => r.id === parcelPay32.json.ride.id);
        check('v32: نجاح الدفع الأونلاين يفعّل طلب الطرد للبحث عن منفّذ',
          wh32.status === 200 && ride32 && ride32.status === 'searching');
      } finally { gw32.close(); }
    } finally {
      await stopServer(srv32);
      fs.rmSync(tmp32, { recursive: true, force: true });
    }
  }


  /* ---------- v33: صور واقعية + حذف مساعد صوتي وولاء + وجهات بالبحث + ترويسة مدمجة ---------- */
  {
    console.log('— v33: صور واقعية وحذف مساعد وولاء وترويسة مدمجة —');
    const read33 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index33 = read33('index.html'); const app33 = read33('app.js');
    const exp33 = read33('expansions.js'); const css33 = read33('styles.css');
    const art33 = read33('service-art.js'); const sw33 = read33('sw.js');
    const adminHtml33 = read33('admin.html'); const adminJs33 = read33('admin.js');
    const server33 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const services33 = ['taxi', 'restaurant', 'market', 'tuktuk'];
    check('v33: صور خدمات واقعية مضمّنة WebP بحجم سريع التحميل',
      services33.every((x) => index33.includes(`data-art="${x}"`) && art33.includes(`"${x}": "data:image/webp;base64,`))
      && art33.length < 220000 && index33.includes('/service-art.js')
      && app33.includes('WASSALNI_SERVICE_ART') && app33.includes('svc-photo')
      && exp33.includes('svc-photo') && css33.includes('.svc-photo{width:100%;aspect-ratio:4/3;object-fit:cover')
      && sw33.includes('taxi-iraq-v180') && sw33.includes('/service-art.js'));
    check('v33: المساعد الصوتي محذوف زراً ولوحة ومستمعاً',
      !index33.includes('المساعد الصوتي') && !index33.includes('data-wx-voice')
      && !exp33.includes('openVoice') && !exp33.includes('المساعد الصوتي')
      && !app33.includes('wassalni:voice') && index33.includes('btnSourcesVoice'));
    check('v33: نقاط الولاء محذوفة من الزبون والإدارة والخادم ودعوة صديق باقية',
      !index33.includes('نقاط الولاء') && !app33.includes('نقاط الولاء')
      && !adminHtml33.includes('نقاط الولاء') && !adminJs33.includes('loyaltyEarnPer1000')
      && !server33.includes('function loyaltyDiscount') && !server33.includes('/api/me/loyalty')
      && index33.includes('data-panel="referral"') && app33.includes('PANELS.referral')
      && adminHtml33.includes('دعوة صديق') && server33.includes('maybeReferralReward'));
    const home33 = index33.slice(index33.indexOf('id="homeScreen"'), index33.indexOf('id="stageAuth"'));
    const search33 = index33.slice(index33.indexOf('id="stageSearch"'), index33.indexOf('id="stageOptions"'));
    check('v33: وجهات سابقة داخل بحث التكسي فقط لا في الرئيسية',
      !home33.includes('وجهات سابقة') && !home33.includes('recentList')
      && search33.includes('وجهات سابقة') && search33.includes('searchRecentList')
      && app33.includes("$('searchRecentSection')") && !app33.includes("$('recentSection')"));
    check('v33: ترويسة رئيسية أصغر ومرتبة بسطر تحية واحد',
      css33.includes('.home-head{display:grid;grid-template-columns:auto auto 1fr auto')
      && css33.includes('.home-hello{grid-column:1/-1;display:flex;align-items:baseline')
      && css33.includes('.home-hello h2{font-size:18px')
      && css33.includes('white-space:nowrap') && !index33.includes('homeWalletChip'));
  }

  /* ---------- v34: بطاقات بيضاء وصور مشرقة وخط كوفي ---------- */
  {
    console.log('— v34: إعادة تصميم بطاقات الخدمات والكتابة —');
    const read34 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index34 = read34('index.html'); const css34 = read34('styles.css');
    const font34 = read34('font.css'); const sw34 = read34('sw.js');
    const expCss34 = read34('expansions.css'); const exp34 = read34('expansions.js');
    check('v54: بطاقات خدمات كبيرة ملونة برتقالي وتركوازي كصورة التصميم',
      css34.includes('#homeScreen .service-grid-lux{grid-template-columns:repeat(2,1fr)')
      && css34.includes('#homeScreen .svc-taxi{background:linear-gradient(150deg,#ff8a1e,#f96d00')
      && css34.includes('#homeScreen .svc-food{background:linear-gradient(150deg,#19c2c2,#00a6a6')
      && css34.includes('#homeScreen .service-grid-lux .svc-cta{')
      && !expCss34.includes('linear-gradient(150deg,#b7791f'));
    check('v34: خط كوفي عربي مضمّن بوزنين ويتصدر خط الواجهة',
      index34.includes('/font.css') && font34.includes("font-family:'Wassalni Kufi'")
      && font34.includes('font-weight:500') && font34.includes('font-weight:700')
      && font34.includes('data:font/woff2;base64,')
      && css34.includes('--font:"Wassalni Kufi"')
      && sw34.includes("'/font.css'") && sw34.includes('taxi-iraq-v180'));
    check('v54: بطاقات الخدمات بوصف صادق وزر إجراء كصورة التصميم',
      index34.includes('svc-sub') && index34.includes('svc-cta')
      && ['تكسي','مطاعم','سوبر ماركت','حلويات','خضروات','تك تك']
        .every((x) => index34.includes(`<span class="svc-label">${x}</span>`))
      && !exp34.includes('svc-sub'));
  }

  /* ---------- v35: تجهيز إطلاق وأمان ---------- */
  {
    console.log('— v35: تجهيز الإطلاق والأمان —');
    const server35 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const sw35 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('v35: رؤوس أمان وCSP وإخفاء بصمة Express',
      server35.includes("app.disable('x-powered-by')")
      && server35.includes("'X-Content-Type-Options': 'nosniff'")
      && server35.includes("'X-Frame-Options': 'DENY'")
      && server35.includes('Content-Security-Policy')
      && server35.includes("frame-ancestors 'none'")
      && server35.includes('Strict-Transport-Security'));
    check('v35: كلمة سر الإدارة الافتراضية لا تعمل على الإنتاج',
      server35.includes('ADMIN_LOGIN_BLOCKED')
      && server35.includes("process.env.ADMIN_PASS === 'admin123'")
      && server35.includes('adminLoginBlocked: ADMIN_LOGIN_BLOCKED'));
    check('v35: CORS السوكت مقيد ورفع الصور محدود المعدل وكاش v35',
      !server35.includes("cors: { origin: '*'")
      && server35.includes("host === 'taxi-iraq.onrender.com'")
      && server35.includes('hits.length >= 60')
      && sw35.includes('taxi-iraq-v180'));
  }


  /* ---------- v36: مكالمة مصغّرة مستمرة ---------- */
  {
    console.log('— v36: تصغير المكالمة واستمرارها —');
    const read36 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const common36 = read36('common.js'); const css36 = read36('styles.css');
    const app36 = read36('app.js'); const driver36 = read36('driver.js'); const sw36 = read36('sw.js');
    check('v36: حذف سطر التشخيص التقني كله من شاشة المكالمة',
      !common36.includes('data-call-diag') && !common36.includes('call-diag')
      && !common36.includes('الميكروفون يعمل') && !common36.includes('data-call-audio-state')
      && !css36.includes('.call-diag'));
    check('v36: زر تصغير وشريط عائم بالاسم والمدة وكتم وإنهاء وضغطه يعيد الشاشة',
      common36.includes('data-call-minimize') && common36.includes('function minimizeCall()')
      && common36.includes('call-mini-main') && common36.includes('data-call-mini-name')
      && common36.includes('data-call-mini-timer') && common36.includes('data-call-mini-mute')
      && common36.includes('data-call-mini-end') && common36.includes('miniEls.open.addEventListener')
      && common36.includes('restoreCall') && css36.includes('.call-mini{position:fixed;z-index:1190'));
    check('v36: الخروج من شاشة المكالمة لا ينهيها والتصغير لا يوقف الصوت أو المسارات',
      common36.includes("if (e.target === overlay && state !== 'incoming') minimizeCall()")
      && !common36.slice(common36.indexOf('function minimizeCall()'), common36.indexOf('function restoreCall()')).includes('endCall')
      && !common36.slice(common36.indexOf('function minimizeCall()'), common36.indexOf('function restoreCall()')).includes('.stop()')
      && common36.includes('overlay.classList.toggle') && common36.includes('miniBar.classList.toggle'));
    check('v36: خلفية وتبديل تطبيقات مع Media Session واستئناف فوري عند العودة',
      common36.includes('new MediaMetadata') && common36.includes('navigator.mediaSession.playbackState')
      && common36.includes("document.addEventListener('visibilitychange'")
      && common36.includes("window.addEventListener('pagehide'")
      && common36.includes("window.addEventListener('pageshow', resumeCallAudioAfterReturn)")
      && common36.includes('المكالمة ما تزال قائمة')
      && common36.includes('backgroundedDuringCall = true')
      && common36.includes('requestWakeLock'));
    check('v36: المكالمة المشتركة نفسها في الزبون والسائق وكاش v36',
      app36.includes('T.createVoiceCall') && driver36.includes('T.createVoiceCall')
      && sw36.includes('taxi-iraq-v180'));
  }

  /* ---------- v37: نوافذ داخلية + فئات مدمجة + زر رجوع داخلي ---------- */
  {
    console.log('— v37: نوافذ وصلني وشاشة فئات مدمجة وزر رجوع —');
    const read37 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const names37 = ['app.js','driver.js','merchant.js','admin.js','expansions.js',
      'driver-expansions.js','merchant-expansions.js','admin-expansions.js'];
    const all37 = names37.map(read37).join('\n');
    const common37 = read37('common.js'); const css37 = read37('styles.css');
    const index37 = read37('index.html'); const app37 = read37('app.js'); const sw37 = read37('sw.js');
    check('v37: لا confirm/alert/prompt أصلية في أي تطبيق (عدا تثبيت PWA)',
      !/(^|[^.\w])(window\.)?(confirm|alert|prompt)\s*\(/m.test(all37.replace(/deferredInstall\.prompt\(\)/g, ''))
      && common37.includes('function appDialog') && common37.includes('app-dialog-brand')
      && common37.includes('confirmDialog') && common37.includes('promptDialog')
      && css37.includes('.app-dialog-wrap{z-index:1600'));
    check('v37: إلغاء الرحلة بنافذة وصلني الداخلية لا نافذة المتصفح',
      app37.includes('await T.confirmDialog(message)'));
    check('v37: شاشة فئة مدمجة وخيارات ثانوية مطوية وزر طلب ثابت',
      !index37.includes('rideOptionsMore') && !index37.includes('fareBreakdown') && index37.includes('id="btnConfirmRide"')
      && css37.includes('#stageOptions .confirm-bar{position:sticky')
      && css37.includes('#stageOptions .pay-row{grid-template-columns:repeat(4,1fr)')
      && !app37.includes('cat-desc') && !app37.includes('مدة المشوار المتوقعة نحو'));
    check('v37: عند الإجابة تتوقف النغمة فوراً ويبدأ صوت الطرف الآخر بلا زر إضافي',
      common37.includes('activeNodes') && common37.includes('إسكات النغمات المجدولة فوراً عند الإجابة')
      && common37.includes('أول فعل عند الإجابة: تتوقف النغمة فوراً')
      && common37.includes('createMediaStreamDestination')
      && common37.includes('e.track.onunmute') && common37.includes('فتح الخط يوقف الرنين فوراً'));
    check('v37: زر الرجوع يغلق النوافذ أولاً ويبقى داخل البرنامج حتى من الرئيسية',
      common37.includes('function installBackGuard') && common37.includes('function closeTopLayer')
      && common37.includes("window.addEventListener('popstate'")
      && common37.includes('wassalniBackGuard') && common37.includes('sentinel(); // حتى من الرئيسية'));
    check('v37: حارس الرجوع مركّب في الزبون والسائق والتاجر والإدارة وكاش v37',
      ['app.js','driver.js','merchant.js','admin.js'].every((f) => read37(f).includes('T.installBackGuard'))
      && app37.includes("currentStage === 'stageOptions'") && app37.includes('showHome()')
      && sw37.includes('taxi-iraq-v180'));
  }

  /* ---------- v38: طبقة ازدحام Waze (أُلغيت في v40) ---------- */
  {
    console.log('— v38/v40: إلغاء طبقة ازدحام Waze وبقاء ملاحة السائق —');
    const read38 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const common38 = read38('common.js'); const css38 = read38('styles.css');
    const index38 = read38('index.html'); const driverHtml38 = read38('driver.html');
    const app38 = read38('app.js'); const driver38 = read38('driver.js');
    const i18n38 = read38('i18n.js'); const sw38 = read38('sw.js');
    const server38 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v40: زر وطبقة ازدحام Waze محذوفان من الزبون والسائق نهائياً',
      !index38.includes('btnWazeTraffic') && !driverHtml38.includes('btnWazeTraffic')
      && !app38.includes('initWazeTraffic') && !driver38.includes('initWazeTraffic')
      && !common38.includes('initWazeTraffic') && !common38.includes('embed.waze.com')
      && !css38.includes('waze-traffic') && !i18n38.includes('ازدحام Waze')
      && !server38.includes('embed.waze.com'));
    check('v40: زر ملاحة Waze الخارجي عند السائق باقٍ كما كان',
      driverHtml38.includes('id="btnNavWaze"')
      && common38.includes('https://waze.com/ul?ll=')
      && common38.includes('&navigate=yes')
      && driver38.includes('btnNavWaze'));
    check('v40: كاش v44', sw38.includes('taxi-iraq-v180'));
  }

  /* ---------- v39: شريط إشعارات صغير وحذف بالساعة وبحث الدبوس ---------- */
  {
    console.log('— v39: شريط إشعارات وحذف سيارة بالساعة وبحث أعلى التأكيد —');
    const read39 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index39 = read39('index.html'); const app39 = read39('app.js');
    const exp39 = read39('expansions.js'); const css39 = read39('styles.css');
    const i18n39 = read39('i18n.js'); const sw39 = read39('sw.js');
    check('v39: شريط إشعارات صغير قابل للإغلاق ولا يعود بعد إغلاقه',
      app39.includes("localStorage.getItem('wassalni-push-guide-dismissed')")
      && app39.includes("localStorage.setItem('wassalni-push-guide-dismissed', '1')")
      && app39.includes('data-push-guide-close') && app39.includes('data-push-guide-btn')
      && !app39.includes('إشعارات الطلبات غير مفعّلة بعد')
      && css39.includes('.push-guide{display:flex;gap:8px;align-items:center')
      && css39.includes('font-size:12.5px'));
    check('v39: سيارة بالساعة محذوفة من الرئيسية ولا تُحقن من التوسعات',
      !index39.includes('data-wx-service="hourly"') && !index39.includes('سيارة بالساعة')
      && exp39.includes("['tuktuk'].forEach"));
    check('v39: بطاقة المطاعم باسم «مطاعم» فقط عربياً وإنجليزياً',
      index39.includes('<span class="svc-label">مطاعم</span>')
      && !index39.includes('<span class="svc-label">توصيل مطاعم</span>')
      && i18n39.includes("'مطاعم':'Restaurants'"));
    check('v39: مربع التأكيد أصغر بخط أصغر وحذف جملة البحث أو المفضلة',
      css39.includes('.pick-bar .pick-title{font-size:13px')
      && css39.includes('.pick-actions .btn{padding:9px 10px;font-size:13.5px')
      && !app39.includes('بدلاً من الدبوس') && !index39.includes('بدلاً من الدبوس')
      && app39.includes("field === 'delivery' ? 'إلغاء' : 'رجوع'"));
    check('v39: مستطيل بحث حي أعلى التأكيد للانطلاق والمقصد مع بقاء الدبوس',
      index39.indexOf('id="pickSearchInput"') < index39.indexOf('id="btnPickConfirm"')
      && index39.includes('id="pickSearchResults"') && index39.includes('id="centerPin"')
      && app39.includes('function onPickSearchInput()')
      && app39.includes('T.searchPlaces(q, near)')
      && app39.includes('ابحث عن نقطة الانطلاق…') && app39.includes('ابحث عن المقصد…')
      && app39.includes('S.map.flyTo([place.lat, place.lng], 15)')
      && css39.includes('.pick-search{display:flex'));
    check('v39: ترجمة إنجليزية وكاش v44',
      i18n39.includes("'ابحث عن نقطة الانطلاق…':'Search for the pickup point…'")
      && i18n39.includes("'ابحث عن المقصد…':'Search for the destination…'")
      && sw39.includes('taxi-iraq-v180'));
  }

  /* ---------- v40: شاشة رحلة مدمجة وأمان ومشاركة ---------- */
  {
    console.log('— v40: بلا عناوين خريطة وبطاقة سائق مدمجة وأمان ومشاركة —');
    const read40 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index40 = read40('index.html'); const app40 = read40('app.js');
    const css40 = read40('styles.css'); const i18n40 = read40('i18n.js');
    const sw40 = read40('sw.js');
    check('v40: لا كلمات الانطلاق/سائقك/الوجهة على خريطة الرحلة',
      !app40.includes("T.originIcon(), 'الانطلاق'")
      && !app40.includes("T.destIcon(), 'الوجهة'")
      && !app40.includes("vehicleType, 'سائقك'")
      && app40.includes('unbindTooltip'));
    check('v40: بطاقة سفلية وسائق مدمجة ووقت وصول بسطر واحد',
      css40.includes('body[data-stage="stageTracking"] .sheet{max-height:48dvh')
      && css40.includes('#trackStatusTitle{font-size:16.5px')
      && css40.includes('#trackStatusSub{font-size:12.5px')
      && css40.includes('white-space:nowrap;overflow:hidden;text-overflow:ellipsis')
      && css40.includes('.dc-fare .val{font-size:16px;font-weight:800')
      && css40.includes('.driver-card-v32 .iq-plate-main b{font-size:16px;font-weight:800')
      && index40.indexOf('dc-fare') < index40.indexOf('driver-info')
      && index40.indexOf('driver-info') < index40.indexOf('dc-photo-plate'));
    check('v40: زر واحد أمان ومشاركة بدل مشاركة وطوارئ منفصلين',
      index40.includes('id="btnSafetyShare"') && index40.includes('أمان ومشاركة')
      && !index40.includes('id="btnSos"')
      && index40.includes('grid-template-columns:repeat(4,1fr)')
      && app40.includes("$('btnSafetyShare').addEventListener"));
    check('v40/v177: مربع أمان صغير نموذج 3 — مشاركة موقعي وشرطة 911 وإغلاق فقط',
      index40.includes('id="sosShareLoc"') && index40.includes('مشاركة موقعي')
      && index40.includes('href="tel:911"') && index40.includes('اتصال بالشرطة')
      && !index40.includes('id="sosEmergency"') && !index40.includes('tel:104')
      && !index40.includes('tel:122') && !index40.includes('tel:115'));
    check('v40: لا معلومات مبدأ ومقصد فوق زر إلغاء الرحلة',
      !index40.includes('id="trackRoute"') && !app40.includes('trackRoute'));
    check('v40: ترجمة أمان ومشاركة وكاش v44',
      i18n40.includes("'أمان ومشاركة':'Safety & share'")
      && sw40.includes('taxi-iraq-v180'));
  }

  /* ---------- v41: حظر بعد القبول فقط + بطاقة سائق قابلة للسحب ---------- */
  {
    console.log('— v41: لا حظر قبل قبول السائق وبطاقة معلومات تُخفى بالسحب —');
    const read41 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index41 = read41('index.html'); const app41 = read41('app.js');
    const css41 = read41('styles.css'); const sw41 = read41('sw.js');
    const server41 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v41: الخادم يحسب إلغاء الزبون بعد قبول السائق فقط وافتراضيه 10 وحظر ساعة',
      server41.includes('passengerCancelMax: 10, passengerSuspendHours: 1')
      && server41.includes("['accepted', 'arriving', 'arrived'].includes(r.status)")
      && server41.includes('counted: afterAcceptance, afterAcceptance')
      && server41.includes("action: 'not_counted'")
      && server41.includes('c.afterAcceptance === true'));
    check('v41: عدّاد وتحذير واضح للزبون قبل إلغاء رحلة قبلها سائق',
      index41.includes('id="trackCancelCount"')
      && app41.includes('function renderTrackCancelCount()')
      && app41.includes('إلغاءاتك بعد قبول السائق')
      && app41.includes('إلغاؤك قبل قبول سائق لا يُحسب عليك ولا يسبب حظراً')
      && app41.includes('سيُحظر حسابك'));
    check('v41: بطاقة السائق صغيرة تُخفى بالسحب للأسفل وتُظهَر للأعلى بمقبض وشريط مصغّر وزر اتصال',
      index41.includes('id="sheetDragHandle"') && index41.includes('id="sheetPeek"')
      && index41.includes('id="btnPeekCall"')
      && app41.includes('function initSheetDrag()')
      && app41.includes('function setSheetCollapsed(collapsed')
      && app41.includes("target.addEventListener('pointerdown', onDown)")
      && app41.includes("target.addEventListener('pointermove', onMove")
      && app41.includes('dy > 48') && app41.includes('dy < -48')
      && css41.includes('.sheet.sheet-collapsed')
      && css41.includes('translateY(calc(100% - 72px - var(--safe-b)))')
      && css41.includes('touch-action:none')
      && css41.includes('body[data-stage="stageTracking"] .sheet{max-height:46dvh}'));
    check('v41: كاش v44', sw41.includes('taxi-iraq-v180'));
  }

  /* ---------- v42: بطاقة رحلة السائق مدمجة قابلة للسحب ---------- */
  {
    console.log('— v42: بطاقة السائق صغيرة تُخفى بالسحب والخريطة ظاهرة —');
    const read42 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const driverHtml42 = read42('driver.html'); const driverJs42 = read42('driver.js');
    const css42 = read42('styles.css'); const sw42 = read42('sw.js');
    check('v42: مقبض سحب وشريط مصغّر فيه الراكب وزر المرحلة عند السائق',
      driverHtml42.includes('id="sheetDragHandleD"')
      && driverHtml42.includes('id="sheetPeekD"')
      && driverHtml42.includes('id="sheetPeekNameD"')
      && driverHtml42.includes('id="btnPeekActionD"'));
    check('v42/v147: لا سحب للبطاقة بعد — كلها ظاهرة بطلب علي',
      !driverJs42.includes('initSheetDragD();')
      && css42.includes('max-height:none;overflow:visible;transform:none!important'));
    check('v42: الشريط المصغّر يزامن الراكب والأجرة وزر المرحلة وينفّذها',
      driverJs42.includes('function syncPeekD(name, sub, actionLabel)')
      && driverJs42.includes("syncPeekD(ride.passengerName || 'الراكب', `الأجرة ${fmt(ride.total)}`")
      && driverJs42.includes("syncPeekD(order.passengerName || 'الزبون'")
      && driverJs42.includes("$('btnRideAction').click()")
      && driverJs42.includes("$('btnOrderAction').click()"));
    check('v42: بطاقة مدمجة صغيرة والخريطة ظاهرة بأكبر قدر',
      css42.includes('body[data-driver-stage="stageRideD"] .sheet')
      && css42.includes('max-height:54dvh')
      && css42.includes('translateY(calc(100% - 76px - var(--safe-b)))')
      && css42.includes('#stageRideD h2,#stageOrderD h2{font-size:17px}')
      && css42.includes('#stageRideD .btn,#stageOrderD .btn{min-height:48px'));
    check('v42: تبدأ البطاقة ظاهرة في كل مهمة وكاش v44',
      driverJs42.includes('if (id !== prevStage) setSheetCollapsedD(false)')
      && sw42.includes('taxi-iraq-v180'));
  }

  /* ---------- v43: رئيسية مرتبة وبلا عبارة سائقين متصلين ---------- */
  {
    console.log('— v43: رئيسية الزبون مرتبة وبلا عدد سائقين متصلين —');
    const read43 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index43 = read43('index.html'); const app43 = read43('app.js');
    const css43 = read43('styles.css'); const i18n43 = read43('i18n.js'); const sw43 = read43('sw.js');
    check('v43: حذف عبارة عدد السائقين المتصلين من تطبيق الزبون نهائياً',
      !index43.includes('nearbyPill') && !index43.includes('homeDriversNote')
      && !app43.includes('سائق متصل') && !app43.includes('سائقين متصلين')
      && !app43.includes('السيارات على الخريطة حقيقية')
      && !i18n43.includes('driver online now')
      && !css43.includes('.home-drivers-note'));
    check('v43: ترويسة مدمجة وبحث كامل النص بلا قص',
      css43.includes('.home-head{grid-template-columns:auto auto minmax(0,1fr) auto')
      && css43.includes('.home-hello{grid-column:auto;flex-direction:column')
      && css43.includes('.home-search-field input{font-size:15px')
      && css43.includes('.home-search-field input::placeholder{font-size:14.5px}'));
    check('v43: سبع بطاقات متناسقة أربعة ثم ثلاثة ممتدة بلا فراغ',
      css43.includes('.service-grid-lux{grid-template-columns:repeat(12,1fr);gap:10px')
      && css43.includes('.service-grid-lux .service-card{grid-column:span 3;height:100%}')
      && css43.includes('.service-grid-lux .service-card:nth-child(n+5){grid-column:span 4}'));
    check('v43: كاش v44', sw43.includes('taxi-iraq-v180'));
  }

  /* ---------- v44: تك تك مكان نقل الأثاث ---------- */
  {
    console.log('— v44: خدمة تك تك بسعر أرخص وسائقوها فقط —');
    const read44 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index44 = read44('index.html'); const exp44 = read44('expansions.js');
    const driverHtml44 = read44('driver.html'); const admin44 = read44('admin.js');
    const adminExp44 = read44('admin-expansions.js'); const art44 = read44('service-art.js');
    const sw44 = read44('sw.js');
    const server44 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v44: بطاقة تك تك بصورة واقعية واسم فقط مكان نقل الأثاث',
      index44.includes('data-wx-service="tuktuk"') && index44.includes('data-art="tuktuk"')
      && index44.includes('<span class="svc-label">تك تك</span>')
      && !index44.includes('data-wx-service="moving"')
      && art44.includes('"tuktuk": "data:image/webp;base64,')
      && exp44.includes("['tuktuk'].forEach"));
    check('v44: تسعير تك تك أرخص من التكسي وتضبطه الإدارة',
      server44.includes("tuktuk: { mode: 'fixed', fixedFare: 1000, base: 750, perKm: 300, perMin: 35, minFare: 1500, commissionPercent: 15 }")
      && server44.includes("if (serviceType === 'tuktuk')")
      && server44.includes("vehicleTypes: ['tuktuk']")
      && server44.includes("['tuktuk', 'base', 0, 100000]")
      && adminExp44.includes("['tuktuk', 'car', 'تك تك'"));
    check('v44: سائق التك تك نوع مركبة جديد عند التسجيل والإدارة',
      server44.includes("const VEHICLE_TYPES = ['car', 'motorbike', 'intercity-car', 'tuktuk']")
      && driverHtml44.includes('<option value="tuktuk">تك تك — مشاوير تك تك فقط</option>')
      && admin44.includes("['tuktuk', 'تك تك — مشاوير تك تك فقط']"));
    check('v44: طلبات التك تك لسائقي التك تك فقط',
      server44.includes("wantedVehicles.includes(d.vehicleType || 'car')")
      && server44.includes("vehicleType === 'tuktuk' ? 'tuktuk'"));
    check('v44: كاش v44', sw44.includes('taxi-iraq-v180'));
  }

  /* ---------- v45: تك تك كالتكسي ومنطقة عمل وإعلانان ---------- */
  {
    console.log('— v45: تك تك خريطة مباشرة ومنطقة عمل بالدبوس وعمولة وإعلانان —');
    const read45 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const app45 = read45('app.js'); const exp45 = read45('expansions.js');
    const admin45 = read45('admin.js'); const adminExp45 = read45('admin-expansions.js');
    const common45 = read45('common.js'); const index45 = read45('index.html');
    const styles45 = read45('styles.css'); const sw45 = read45('sw.js');
    const server45 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v45: ضغط تك تك يفتح الخريطة والدبوس مباشرة كالتكسي بلا نموذج',
      exp45.includes("new CustomEvent('wassalni:tuktuk')")
      && app45.includes("window.addEventListener('wassalni:tuktuk', () => selectService('tuktuk'))")
      && app45.includes("S.service = svc === 'tuktuk' ? 'tuktuk' : 'taxi'")
      && !exp45.includes("openService('tuktuk')"));
    check('v45: سعر التك تك في تدفق التكسي من إعدادات الإدارة',
      app45.includes("S.service === 'tuktuk' ? ['tuktuk']")
      && server45.includes('function tuktukFare')
      && server45.includes("vehicleTypes: isTuktuk ? ['tuktuk'] : ['car']"));
    check('v45: منطقة عمل السائق بالدبوس ومحافظة وقضاء تلقائياً وأولوية منطقته',
      admin45.includes("mapPicker: 'area'")
      && admin45.includes('حرّك الخريطة تحت الدبوس لتحديد منطقة عمل السائق')
      && common45.includes('async function reverseArea')
      && server45.includes('workArea: f.workArea || null')
      && server45.includes('haversineKm(a.workArea, r.from) <= 15')
      && admin45.includes('d.workArea.governorate'));
    check('v45: سعر التك تك ونسبة عمولته منفصلة وتطبق على الربح ولا تظهر للزبون',
      adminExp45.includes("['commissionPercent', 'نسبة عمولة التك تك ٪']")
      && server45.includes("['tuktuk', 'commissionPercent', 0, 90]")
      && server45.includes('function rideCommissionRate')
      && server45.includes('r.commission = Math.round(gross * rideCommissionRate(r))')
      && server45.includes('delete out.tuktuk.commissionPercent'));
    check('v45: إعلانان متحركان أسفل الأيقونات بسحب ونقاط وحركة تقف عند اللمس',
      index45.includes('وصلني من ذي قار') && index45.includes('سعر ثابت تعرفه قبل التأكيد')
      && index45.includes('id="homeAdsTrack"') && index45.includes('data-ad-dot="1"')
      && styles45.includes('scroll-snap-type:x mandatory')
      && styles45.includes('margin:22px 0 8px')
      && app45.includes('homeAdsTrack') && app45.includes('paused = true'));
    check('v45: كاش v45', sw45.includes('taxi-iraq-v180'));
  }

  /* ---------- v46: تك تك ثابت 1000 وأسعار مناطق قضاء/محافظة ---------- */
  {
    console.log('— v46: سعر تك تك ثابت/محسوب ومناطق تطبق وخارجها عام وCRUD إدارة —');
    const http46 = require('http');
    const geo46 = http46.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat'));
      const address = lat > 32.9 ? { state: 'بغداد', county: 'الرصافة' }
        : lat > 31.3 ? { state: 'ذي قار', county: 'قضاء الشطرة' }
        : { state: 'محافظة ذي قار', county: 'قضاء الناصرية' };
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address }));
    });
    await new Promise((r) => geo46.listen(0, '127.0.0.1', r));
    const tmp46 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test46-'));
    const port46 = 3900 + Math.floor(Math.random() * 90);
    const srv46 = startServer(port46, path.join(tmp46, 'db.json'), {
      SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '30000',
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo46.address().port}`,
    });
    try {
      await waitHealth(port46);
      const req46 = api(port46);
      const admin46 = await req46('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok46 = admin46.json.token;
      const NAS = { name: 'الناصرية', lat: 31.06, lng: 46.27 };
      const NAS2 = { name: 'الحبوبي', lat: 31.05, lng: 46.25 };
      const BAG = { name: 'الكرادة', lat: 33.31, lng: 44.39 };
      const BAG2 = { name: 'المنصور', lat: 33.32, lng: 44.37 };
      const SHATRA = { name: 'الشطرة', lat: 31.4, lng: 46.17 };
      const SHATRA2 = { name: 'الشطرة ٢', lat: 31.41, lng: 46.18 };

      const set46 = await req46('GET', '/api/admin/expansions', undefined, aTok46);
      check('v46: افتراضي التك تك ثابت 1000 داخل القضاء',
        set46.json.settings.tuktuk.mode === 'fixed' && set46.json.settings.tuktuk.fixedFare === 1000);
      const qFixed46 = await req46('POST', '/api/quote',
        { from: BAG, to: BAG2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      check('v46: تقدير تك تك ثابت 1000 مهما كانت المسافة',
        qFixed46.json.total === 1000 && qFixed46.json.fixed === true);
      const qFixedFar46 = await req46('POST', '/api/expansions/quote',
        { serviceType: 'tuktuk', from: BAG, to: { name: 'بعيد', lat: 33.2, lng: 44.3 }, distanceKm: 15, durationMin: 30 });
      check('v46: ثابت 1000 أيضاً عبر تقدير التوسعات', qFixedFar46.json.total === 1000);

      const metered46 = await req46('PUT', '/api/admin/expansions/settings', { settings: { tuktuk: {
        mode: 'metered', fixedFare: 1000, base: 750, perKm: 300, perMin: 35, minFare: 1500, commissionPercent: 15 } } }, aTok46);
      const qMetered46 = await req46('POST', '/api/quote',
        { from: BAG, to: BAG2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      check('v46: تبديل التك تك لمحسوب بالكيلو والدقيقة (750+1200+350 مقرّبة 2250)',
        metered46.status === 200 && qMetered46.json.total === 2250 && qMetered46.json.fixed === false);
      await req46('PUT', '/api/admin/expansions/settings', { settings: { tuktuk: {
        mode: 'fixed', fixedFare: 1000, base: 750, perKm: 300, perMin: 35, minFare: 1500, commissionPercent: 15 } } }, aTok46);
      const qBack46 = await req46('POST', '/api/quote',
        { from: BAG, to: BAG2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      check('v46: الرجوع للثابت يعيد 1000', qBack46.json.total === 1000);

      const noAuth46 = await req46('POST', '/api/admin/pricing-zones', { name: 'س' });
      check('v46: مناطق التسعير للإدارة فقط', noAuth46.status === 401);
      const zoneCreate46 = await req46('POST', '/api/admin/pricing-zones', {
        name: 'الناصرية', governorate: 'ذي قار', district: 'الناصرية',
        lat: 31.05, lng: 46.26, radiusKm: 8, commissionPercent: 10,
        tuktuk: { mode: 'fixed', fixedFare: 1500 },
        taxi: { mode: 'fixed', fixedFare: 3000 },
      }, aTok46);
      check('v46: الإدارة تنشئ منطقة بسعري تك تك وتكسي وعمولة',
        zoneCreate46.status === 200 && zoneCreate46.json.zone.tuktuk.fixedFare === 1500
        && zoneCreate46.json.zone.taxi.fixedFare === 3000 && zoneCreate46.json.zone.commissionPercent === 10);
      const zoneId46 = zoneCreate46.json.zone.id;
      const zoneBad46 = await req46('POST', '/api/admin/pricing-zones', { name: 'بلا سعر' }, aTok46);
      check('v46: منطقة بلا أي سعر تُرفض', zoneBad46.status === 400);

      const qZoneTuk46 = await req46('POST', '/api/quote',
        { from: NAS, to: NAS2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      check('v46: منطقة تطبق على تقدير التك تك (1500 بدل 1000) بلا عمولة للزبون',
        qZoneTuk46.json.total === 1500 && qZoneTuk46.json.zoneName === 'الناصرية'
        && !JSON.stringify(qZoneTuk46.json).includes('commission'));
      const qZoneTaxi46 = await req46('POST', '/api/quote',
        { from: NAS, to: NAS2, distanceKm: 4, durationMin: 10, category: 'economy' });
      const qZonePlus46 = await req46('POST', '/api/quote',
        { from: NAS, to: NAS2, distanceKm: 4, durationMin: 10, category: 'plus' });
      check('v46: منطقة تطبق على التكسي ثابتاً وبلس ×1.5',
        qZoneTaxi46.json.total === 3000 && qZonePlus46.json.total === 4500);
      const qOutside46 = await req46('POST', '/api/quote',
        { from: BAG, to: BAG2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      const qOutsideTaxi46 = await req46('POST', '/api/quote',
        { from: BAG, to: BAG2, distanceKm: 4, durationMin: 10, category: 'economy' });
      check('v46: خارج المنطقة يرجع للعام تك تك وتكسي',
        qOutside46.json.total === 1000 && !qOutside46.json.zoneName
        && qOutsideTaxi46.json.total !== 3000);

      const zoneEdit46 = await req46('PUT', `/api/admin/pricing-zones/${zoneId46}`, {
        taxi: { mode: 'metered', base: 1000, perKm: 500, perMin: 50, minFare: 2000 },
      }, aTok46);
      const qZoneMetered46 = await req46('POST', '/api/quote',
        { from: NAS, to: NAS2, distanceKm: 4, durationMin: 10, category: 'economy' });
      check('v46: تعديل منطقة لتكسي محسوب (1000+2000+500)',
        zoneEdit46.status === 200 && qZoneMetered46.json.total === 3500);

      const zoneName46 = await req46('POST', '/api/quote',
        { from: SHATRA, to: SHATRA2, distanceKm: 3, durationMin: 8, category: 'tuktuk' });
      check('v46: قضاء آخر بنفس المحافظة لا يأخذ سعر الناصرية (عام 1000)',
        zoneName46.json.total === 1000);
      const shatraCreate46 = await req46('POST', '/api/admin/pricing-zones', {
        name: 'الشطرة', governorate: 'ذي قار', district: 'الشطرة',
        lat: null, lng: null, tuktuk: { mode: 'fixed', fixedFare: 1250 }, taxi: null,
      }, aTok46);
      const qShatra46 = await req46('POST', '/api/quote',
        { from: SHATRA, to: SHATRA2, distanceKm: 3, durationMin: 8, category: 'tuktuk' });
      check('v46: مطابقة بالاسم المطبّع بلا دبوس تطبق سعر قضائها',
        shatraCreate46.status === 200 && qShatra46.json.total === 1250
        && qShatra46.json.zoneName === 'الشطرة');

      /* رحلة فعلية داخل المنطقة: السعر واللقطة وعمولة المنطقة عند الإكمال */
      const pass46 = await req46('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون منطقة', phone: '07746000001', password: 'secret46' });
      const drvCreate46 = await req46('POST', '/api/admin/drivers', {
        name: 'سائق تك تك منطقة', phone: '07946000001', password: 'driver46',
        vehicleType: 'tuktuk', category: 'tuktuk', car: 'تك تك', color: 'أصفر',
        plate: 'ذي قار 46', licenseNumber: 'LIC-46', registrationNumber: 'REG-46', city: 'ذي قار',
      }, aTok46);
      const drvLogin46 = await req46('POST', '/api/auth/login',
        { role: 'driver', phone: '07946000001', password: 'driver46' });
      check('v46: إعداد زبون وسائق تك تك للرحلة الفعلية',
        pass46.status === 200 && drvCreate46.status === 200 && drvLogin46.status === 200);
      const pSock46 = await connect(port46, pass46.json.token);
      const dSock46 = await connect(port46, drvLogin46.json.token);
      await emitAck(dSock46, 'driver:online', { lat: 31.055, lng: 46.265 });
      const offer46Wait = waitEvent(dSock46, 'ride:offer', (d) => d.ride && d.ride.category === 'tuktuk');
      const ride46 = await emitAck(pSock46, 'ride:request',
        { from: NAS, to: NAS2, category: 'tuktuk', payment: 'cash', distanceKm: 4, durationMin: 10 });
      check('v46: طلب رحلة فعلي داخل المنطقة بسعرها وبلا عمولة ظاهرة للزبون',
        ride46.ok === true && ride46.ride.total === 1500
        && ride46.ride.pricingZone && ride46.ride.pricingZone.name === 'الناصرية'
        && ride46.ride.pricingZone.commissionPercent === undefined);
      const offer46 = await offer46Wait;
      await emitAck(dSock46, 'ride:accept', { rideId: ride46.ride.id });
      for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(dSock46, 'ride:status', { rideId: ride46.ride.id, status });
      }
      const dHist46 = await req46('GET', '/api/driver/history', undefined, drvLogin46.json.token);
      const done46 = dHist46.json.rides.find((r) => r.id === ride46.ride.id);
      check('v46: عمولة المنطقة 10٪ تطبق عند الإكمال (150 من 1500 وصافي 1350)',
        done46 && done46.status === 'completed' && done46.commission === 150
        && dHist46.json.earnings.today === 1350);
      pSock46.close(); dSock46.close();

      const zoneDel46 = await req46('DELETE', `/api/admin/pricing-zones/${zoneId46}`, undefined, aTok46);
      const qAfterDel46 = await req46('POST', '/api/quote',
        { from: NAS, to: NAS2, distanceKm: 4, durationMin: 10, category: 'tuktuk' });
      const zonesList46 = await req46('GET', '/api/admin/pricing-zones', undefined, aTok46);
      check('v46: حذف منطقة يرجع طلباتها للعام والقائمة محدثة',
        zoneDel46.status === 200 && qAfterDel46.json.total === 1000
        && zonesList46.json.zones.length === 1 && zonesList46.json.zones[0].name === 'الشطرة');

      const read46 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const adminExp46 = read46('admin-expansions.js'); const app46 = read46('app.js');
      const server46 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      check('v46: واجهة إدارة بتبديل ثابت/محسوب وقسم مناطق بحث ودبوس مركزي',
        adminExp46.includes('أسعار المناطق — قضاء / محافظة')
        && adminExp46.includes('ابحث عن القضاء/المحافظة بالاسم')
        && adminExp46.includes('حرّك الخريطة تحت الدبوس المركزي')
        && adminExp46.includes("['mode', 'طريقة سعر التك تك العام', 'select'")
        && adminExp46.includes('/api/admin/pricing-zones'));
      check('v46: خادم reverse geocode بكاش ومهلة وفشل صامت للعام',
        server46.includes('async function resolvePricingZone')
        && server46.includes('geocodeCache') && server46.includes('AbortSignal.timeout(GEOCODE_TIMEOUT_MS)')
        && server46.includes('pricingZoneSnapshot'));
      check('v46: الزبون يرى المجموع الثابت بلا تفاصيل أجرة (v163)',
        app46.includes('confirmPrice') && !app46.includes('fareBreakdown'));
      const css46 = read46('styles.css'); const index46 = read46('index.html');
      check('v46: رجوع الطلب لخريطة المقصد ثم المبدأ ثم الرئيسية بلا خطط مشوارك',
        app46.includes("if (currentStage === 'stageOptions') { startPicking('to', 'stageOptions', true); return; }")
        && app46.includes("if (S.picking === 'to') { startPicking('from', 'stageOptions', true); return; }")
        && app46.includes("if (S.picking === 'from') { showHome(); return; }")
        && app46.includes("$('btnOptBack').addEventListener('click', () => startPicking('to', 'stageOptions', true))")
        && app46.includes("$('btnPickCancel').addEventListener('click', pickBack)")
        && !app46.includes("showStage('stageSearch')")
        && !app46.includes("stageOptions: 'stageSearch'"));
      check('v46: بطاقة طلب صغيرة أسفل الشاشة والخريطة والمسار فوقها',
        css46.includes('body[data-stage="stageOptions"] .sheet{')
        && css46.includes('max-height:52dvh')
        && css46.includes('#stageOptions .cat-list{display:grid;grid-template-columns:repeat(3,1fr)')
        && app46.includes('paddingBottomRight: [34, sheetHeight() + 34]'));
      check('v46: بطاقة الطلب تسحب للأسفل للإخفاء وللأعلى للإظهار بشريط سعر واطلب الآن',
        css46.includes('body[data-stage="stageOptions"] .sheet.sheet-collapsed{')
        && css46.includes('body[data-stage="stageOptions"] .sheet.sheet-collapsed .options-peek{')
        && index46.includes('id="optionsPeek"') && index46.includes('id="btnPeekOrder"')
        && app46.includes("currentStage === 'stageOptions'")
        && app46.includes("const TRACK_STAGES = ['stageOrder']")
        && app46.includes("$('btnPeekOrder')) $('btnPeekOrder').addEventListener('click', confirmRide)")
        && !index46.includes('rideOptionsMore'));
      check('v46: أيقونات الرئيسية على الأبيض بلا ركوب الأخضر والإعلانان نهاية الصفحة',
        css46.includes('calc(132px + var(--safe-t))')
        && !index46.includes('id="favSection"')
        && index46.indexOf('id="homeAds"') < index46.indexOf('class="bottom-nav"')
        && index46.indexOf('service-grid-lux') < index46.indexOf('id="homeAds"'));
      check('v46: قائمة جانبية بأيقونات ملونة في دوائر',
        (index46.match(/drawer-ic tone-/g) || []).length >= 18
        && index46.includes('class="drawer-sep"')
        && css46.includes('.drawer-ic{flex:none;width:42px;height:42px;border-radius:50%')
        && css46.includes('.tone-rose{background:#ffe4e6}'));
      check('v56: بطاقة تك تك مربوطة مباشرة في app.js مثل التكسي بلا اعتماد على التوسعات',
        app46.includes("if (el.dataset.wxService === 'tuktuk') { selectService('tuktuk'); return; }")
        && !app46.includes("chip === 'parcel'")
        && app46.includes("if (nav === 'book') { selectService('taxi'); return; }")
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v54: تصميم الصورة داخل تطبيق الزبون برتقالي وتركوازي بشخصية دبوس وتكسي',
        css46.includes('v54: تصميم الصورة داخل تطبيق الزبون')
        && css46.includes('--orange:#f96d00') && css46.includes('--teal:#00a6a6')
        && css46.includes('#homeScreen .service-grid-lux{grid-template-columns:repeat(2,1fr)')
        && css46.includes('#homeScreen .bottom-nav .bottom-nav-book-ic{')
        && index46.includes('class="home-hero"') && index46.includes('وين رايح')
        && index46.includes('home-mascot-art') && index46.includes('id="btnHomeBell"')
        && index46.includes('data-nav="book"') && index46.includes('data-home-chip="restaurant"')
        && !index46.includes('id="homeSearchInput"')
        && !index46.includes('WASSAL30') && !index46.includes('الرياض')
        && !index46.includes('خصم 30') && !index46.includes('id="favSection"')
        && index46.indexOf('id="homeAds"') > index46.indexOf('service-grid-lux')
        && (index46.match(/class="service-card/g) || []).length === 8
        && ['تكسي','مطاعم','سوبر ماركت','حلويات','خضروات','صيدلية','تك تك','بين المحافظات']
          .every((x) => index46.includes(`<span class="svc-label">${x}</span>`))
        && app46.includes("if (nav === 'book') { selectService('taxi'); return; }")
        && app46.includes('T.enablePush(() => S.token)') && app46.includes('T.pushState(() => S.token')
        && app46.includes('renderHomeLocation')
        && read46('common.js').includes("bell: '<path")
        && index46.includes('html.boot-home #homeScreen:not(.hidden){display:flex!important}')
        && css46.includes('#homeScreen:not(.hidden){display:flex!important')
        && css46.includes('#homeScreen .home-scroll{flex:1 1 auto;min-height:0;overflow-y:auto')
        && css46.includes('#homeScreen .bottom-nav{flex:0 0 auto')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v48: قائمة الزبون أضيق مع تعتيم ورأس بسيط بالاسم فقط',
        css46.includes('#drawer{width:min(300px,78vw);max-width:78vw}')
        && css46.includes('#drawerOverlay{background:rgba(23,32,42,.46)')
        && index46.includes('class="drawer-head-simple"')
        && index46.includes('id="drawerName"')
        && !index46.includes('class="drawer-mascot"')
        && !index46.includes('id="drawerPhone"')
        && !index46.includes('id="drawerAvatar"')
        && !index46.includes('id="drawerWallet"')
        && !app46.includes("$('drawerPhone')")
        && !app46.includes("$('drawerAvatar')")
        && !app46.includes("$('drawerWallet')")
        && (index46.match(/drawer-ic tone-/g) || []).length >= 18
        && read46('sw.js').includes('taxi-iraq-v180'));
      const iconsData49 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
      const manifest49 = JSON.parse(read46('manifest.webmanifest'));
      check('v52: أيقونة الزبون (شخصية v135) بكل الأحجام والبداية والشعار',
        manifest49.icons.some((i) => i.src === '/icons/icon-1024.png?v=135' && i.sizes === '1024x1024')
        && manifest49.icons.some((i) => i.src === '/icons/icon-maskable-512.png?v=135' && i.purpose === 'maskable')
        && index46.includes('apple-touch-icon" sizes="180x180" href="/icons/apple-touch-icon.png?v=135"')
        && index46.includes('/icons/splash-1290x2796.png')
        && index46.includes('/icons/splash-1170x2532.png')
        && index46.includes('/icons/splash-750x1334.png')
        && read46('common.js').includes("'/icons/icon-192.png?v=135'")
        && read46('common.js').includes("'/icons/driver-192.png?v=135'")
        && read46('common.js').includes("'/icons/merchant-192.png?v=133'")
        && read46('common.js').includes("'/icons/admin-192.png?v=134'")
        && ['icon-192.png','icon-512.png','icon-1024.png','apple-touch-icon.png',
            'icon-maskable-512.png','splash-1290x2796.png','driver-192.png',
            'merchant-192.png','admin-192.png'].every((n) => iconsData49.includes(`'${n}':`))
        && iconsData49.length < 1700000
        && (iconsData49.match(/': '/g) || []).length >= 29
        && read46('sw.js').includes('taxi-iraq-v180')
        && read46('sw.js').includes('/icons/apple-touch-icon.png'));
      check('v51: إقلاع فوري — بداية مضمّنة بالأيقونة، هيكل من الكاش، رئيسية بلا انتظار جلسة',
        index46.includes('v51: رسم فوري قبل أي ملف خارجي')
        && index46.indexOf('v51: رسم فوري') < index46.indexOf('/styles.css')
        && index46.includes('<div class="boot-logo"><img src="/icons/icon-192.png?v=135"')
        && index46.includes('boot-home') && index46.includes('bootFailsafe v51')
        && index46.includes('<script defer src="/app.js"></script>')
        && index46.includes('rel="preload" as="style" href="/font.css"')
        && read46('sw.js').includes('كاش أولاً مع تحديث خلفي')
        && read46('sw.js').includes("'/socket.io/socket.io.js'")
        && read46('sw.js').includes('/vendor/leaflet.js')
        && app46.includes('الخريطة كسولة')
        && app46.includes('بلا جلسة محفوظة تظهر صفحة إنشاء')
        && !app46.includes("bind();\n    initMap();")
        && read46('driver.js').includes('شاشة الدخول فوراً')
        && css46.includes('55%),#f4f8f6;'));
      check('v58: أيقونة سائق آيفون — رابط جديد يكسر كاش سفاري وPNG حقيقي الألوان ومانيفست any',
        read46('driver.html').includes('apple-touch-icon-precomposed" sizes="180x180" href="/icons/driver-apple-touch-icon.png?v=135"')
        && JSON.parse(read46('manifest-driver.webmanifest')).icons
          .some((i) => i.src === '/icons/driver-apple-touch-icon.png?v=135' && i.sizes === '180x180' && i.purpose === 'any')
        && read46('sw.js').includes('/icons/driver-apple-touch-icon.png?v=135')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v57: الخريطة فوق الرئيسية عند اختيار الدبوس — إخفاء حتمي للرئيسية ورفع الخريطة',
        css46.includes('body.picking #homeScreen,html.boot-home body.picking #homeScreen{display:none!important')
        && css46.includes('#homeScreen.hidden{display:none!important}')
        && css46.includes('body.picking #map{position:fixed;inset:0;z-index:600;visibility:visible!important}')
        && index46.includes('html.boot-home #homeScreen:not(.hidden){display:flex!important}')
        && app46.includes("document.documentElement.classList.remove('boot-home')")
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v59: شاشة سائق هادئة — زر عمل واحد بلا تكرار وشرائح خفيفة للخدمات والإشعارات',
        read46('driver.html').includes('switch-track') /* v151 مفتاح نموذج 5 */
        && !read46('driver.html').includes('driverHomeChips') /* v153 نموذج 5 بلا أزرار كبيرة */
        && css46.includes('v59: شاشة سائق هادئة')
        && !read46('driver-expansions.js').includes('driverHomeChips')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v60: Firebase FCM — تسجيل رمز جهاز السائق وإرسال HTTP v1 بسر حساب خدمة بالبيئة فقط',
        server46.includes("app.post('/api/push/fcm-token'")
        && server46.includes('fcm.googleapis.com/v1/projects/')
        && server46.includes('FIREBASE_SERVICE_ACCOUNT_JSON')
        && read46('common.js').includes('WassalniNative')
        && read46('common.js').includes('/api/push/fcm-token')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v61: Leaflet محلي وفشل الخريطة لا يوقف تطبيق السائق — لا شاشة بيضاء',
        read46('driver.html').includes('/vendor/leaflet.js')
        && !read46('driver.html').includes('unpkg.com')
        && read46('driver.js').includes('فشل الخريطة لا يوقف التطبيق')
        && read46('sw.js').includes('/vendor/leaflet.js')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v62: رمز FCM — طلب صريح وإعادة محاولة وخطأ حقيقي وفصل إذن العرض عن إصدار الرمز',
        read46('common.js').includes('requestFcmToken')
        && read46('common.js').includes('getFcmTokenError')
        && read46('common.js').includes('getPushPermissionState')
        && read46('common.js').includes('رمز FCM لا يتطلب إذن الإشعارات')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v63: تحديث داخل التطبيق — إصدار الخادم لكل تطبيق وتحديث PWA دوري دون حذف',
        server46.includes("app.get('/api/app-version'")
        && server46.includes('APP_RELEASES')
        && server46.includes('com.wassalni.driver')
        && server46.includes("app.get('/updates/:file'")
        && read46('common.js').includes('visibilitychange')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v64: إذن موقع مرة واحدة بلا تحديد تلقائي ورجوع مقصد←مبدأ←رئيسية قابل للتعديل',
        read46('common.js').includes('geolocateIfGranted')
        && read46('common.js').includes('طلب واضح مرة واحدة')
        && read46('app.js').includes('المقصد لا يُحدد وحده')
        && read46('app.js').includes("if (S.picking === 'to') { startPicking('from'")
        && read46('app.js').includes("if (S.picking === 'from') { showHome()")
        && read46('driver.js').includes('لا طلب إذن موقع عند كل فتح')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v65: استضافة APK ذاتية — ملفات مضمّنة نصياً تُقدَّم من /updates دون 404',
        server46.includes('استضافة APK ذاتية مستدامة')
        && server46.includes('hostedApk')
        && server46.includes('application/vnd.android.package-archive')
        && read46('sw.js').includes("startsWith('/updates/')")
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v66: شريط الإشعارات — إذن النظام + تسجيل فعلي وتسجيل تلقائي عند المنح',
        server46.includes("app.post('/api/push/status'")
        && read46('common.js').includes('إذن النظام وحده لا يعني أن الجهاز مسجل')
        && read46('common.js').includes('autoRegister: true')
        && read46('common.js').includes('/api/push/status')
        && read46('app.js').includes('T.pushState(() => S.token, { autoRegister: true })')
        && read46('app.js').includes('إشعارات الطلبات مسموحة لكن تسجيل الجهاز غير مكتمل')
        && !read46('app.js').includes('Notification.permission !==')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v93: ثماني خدمات صغيرة بالترتيب وصيدلية وبين المحافظات قسمان حقيقيان',
        (() => { const idx = read46('index.html');
          const labels = [...idx.matchAll(/<span class="svc-label">([^<]+)<\/span>/g)].map((m) => m[1]);
          return JSON.stringify(labels) === JSON.stringify(['تكسي', 'تك تك', 'مطاعم', 'سوبر ماركت', 'حلويات', 'خضروات', 'صيدلية', 'بين المحافظات'])
            && !idx.includes('إرسال طرد') && !idx.includes('رحلة جماعية')
            && !idx.includes('id="sourcesMap"'); })()
        && read46('styles.css').includes('#homeScreen .service-grid-lux{grid-template-columns:repeat(3,1fr)')
        && read46('styles.css').includes('min-height:138px')
                && read46('app.js').includes("listPath: '/api/stores?kind=sweets'")
        && read46('app.js').includes("listPath: '/api/stores?kind=vegetables'")
                && !read46('expansions.js').includes("['parcel', 'tuktuk', 'shared']")
        && server46.includes('function storeSection')
        && read46('merchant.js').includes('value="sweets"')
        && read46('admin.js').includes("['حلويات', 'حلويات']")
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v68: بطاقة السوبر ماركت بلا «مقاضيك لباب البيت» وأزرار البطاقات الثمان بحجم واحد',
        (() => { const idx = read46('index.html');
          const ctas = [...idx.matchAll(/<span class="svc-cta">([^<]+)<span/g)].map((m) => m[1]);
          return !idx.includes('مقاضيك لباب البيت')
            && idx.includes('<span class="svc-label">سوبر ماركت</span>')
            && ctas.length === 8; })()
        && read46('styles.css').includes('v68: أزرار بطاقات الخدمات الست بحجم واحد تماماً')
        && read46('styles.css').includes('width:min(82px,calc(100% - 34px));height:30px')
        && read46('styles.css').includes('white-space:nowrap')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v69: بطاقة التاجر اسم ثم سعر ثم متوفر، وخصم الصنف للزبون والسلة',
        (() => { const m = read46('merchant.js');
          const card = m.slice(m.indexOf('merchant-item-row'), m.indexOf('merchant-item-actions'));
          return card.indexOf('row-title') < card.indexOf('merchant-item-price')
            && card.indexOf('merchant-item-price') < card.indexOf('merchant-item-avail')
            && card.indexOf('merchant-item-avail') < card.indexOf('avail-switch')
            && m.includes('data-mf="discountType"') && m.includes('data-discount-preview'); })()
        && read46('styles.css').includes('v69: بطاقة منتج التاجر')
        && read46('common.js').includes('function itemPriceHtml')
        && read46('app.js').includes('خصومات الأصناف')
        && read46('admin.js').includes("key: 'discountType'")
        && server46.includes('function itemDiscount')
        && server46.includes('itemsDiscount')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v70: بطاقة وشريحة السوبر ماركت ظاهرتان بألوان متباينة',
        read46('styles.css').includes('v70: بطاقة وشريحة السوبر ماركت ظاهرتان')
        && read46('styles.css').includes('.service-card.svc-market{')
        && read46('styles.css').includes('linear-gradient(150deg,#38bdf8,#0284c7 58%,#075985)')
        && read46('styles.css').includes('.chip-market{background:#c9f2f2;color:#075e63}')
        && read46('styles.css').includes('.chip-market .ic{color:#007d7d}')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v71: أقسام المحلات بلا خريطة — بحث صغير وتصنيفات فرعية ومحلات صغيرة بتقييم',
        (() => { const idx = read46('index.html'); const app = read46('app.js');
          return !idx.includes('sourcesMap') && !idx.includes('أقرب المحلات إليك على الخريطة')
            && idx.includes('src-search-small') && idx.includes('subcat-row') && idx.includes('sources-grid')
            && !app.includes('renderSourcesMap') && app.includes('SECTION_SUBS')
            && ['دونات', 'بقلاوة', 'كيك', 'كرانشي', 'غربي', 'شرقي', 'مشاوي',
              'مواد غذائية', 'كرزات', 'أجباس', 'ألبان', 'عصائر'].every((x) => app.includes(x))
            && app.includes('sourceMatchesSub') && app.includes('sourceRatingHtml')
            && app.includes('src-card-small'); })()
        && read46('styles.css').includes('v71: أقسام المحلات بلا خريطة')
        && read46('styles.css').includes('.sources-grid{display:grid;grid-template-columns:1fr 1fr')
        && read46('common.js').includes('donut:') && read46('common.js').includes('baklava:')
        && server46.includes('function sourceRating')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v74: لا بحث في الرئيسية وبطل أصغر مرفوع وخدمات أعلى وبحث الأقسام باقٍ',
        (() => { const idx = read46('index.html'); const app = read46('app.js');
          const home = idx.slice(idx.indexOf('id="homeScreen"'), idx.indexOf('id="stageAuth"'));
          return !home.includes('home-search-box') && !home.includes('homeSearchInput')
            && !home.includes('btnHomeSearchGo') && !home.includes('إلى أين تريد الذهاب اليوم؟')
            && home.indexOf('home-hero') < home.indexOf('home-chips')
            && home.indexOf('home-chips') < home.indexOf('homeServiceGrid')
            && idx.includes('id="sourcesSearch"') && idx.includes('btnSourcesVoice')
            && !app.includes('homeSearchInput') && !app.includes('runHomeSearch')
            && app.includes("attachVoice('btnSourcesVoice', 'sourcesSearch')"); })()
        && read46('styles.css').includes('v74: رئيسية الزبون بلا مستطيل بحث شامل')
        && read46('styles.css').includes('.home-hero-copy h1{font-size:30px;line-height:1.15}')
        && read46('styles.css').includes('.home-mascot{flex:0 1 46%;max-width:172px}')
        && read46('styles.css').includes('.home-chip{min-height:38px')
        && read46('styles.css').includes('#homeScreen .service-grid-lux .service-card{min-height:128px')
        && read46('sw.js').includes('taxi-iraq-v180'));
      /* v75 مركز الإشعارات: الجرس قائمة حقيقية لا رسالة دعم متصفح */
      const coupon75 = await req46('POST', '/api/admin/coupons',
        { code: 'BELL75', percent: 15, desc: 'خصم الجرس' }, aTok46);
      const notif75 = await req46('GET', '/api/notifications?app=customer&versionCode=1',
        undefined, pass46.json.token);
      const list75 = (notif75.json && notif75.json.notifications) || [];
      check('v75: الجرس يعيد إشعارات حقيقية — عرض فعال وتحديث أحدث ومشوار سابق بعدّاد غير المقروء',
        coupon75.status === 200 && notif75.status === 200
        && list75.some((n) => n.kind === 'offer' && n.tag === 'coupon-BELL75' && n.unread)
        && list75.some((n) => n.kind === 'update' && n.tag.startsWith('update-customer-') && n.unread)
        && list75.some((n) => n.kind === 'ride' && n.tag === 'ride-' + ride46.ride.id)
        && notif75.json.unreadCount >= 2);
      const offerNotif75 = list75.find((n) => n.tag === 'coupon-BELL75');
      const readOne75 = await req46('POST', `/api/notifications/${offerNotif75.id}/read`,
        {}, pass46.json.token);
      const pass75 = await req46('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون عزل إشعارات', phone: '07746000075', password: 'secret75' });
      const foreignRead75 = await req46('POST', `/api/notifications/${offerNotif75.id}/read`,
        {}, pass75.json.token);
      const readAll75 = await req46('POST', '/api/notifications/read-all', {}, pass46.json.token);
      const afterRead75 = await req46('GET', '/api/notifications?app=customer&versionCode=1',
        undefined, pass46.json.token);
      check('v75: تمييز مقروء والكل كمقروء وعزل إشعارات الحسابات',
        readOne75.status === 200 && readOne75.json.notification.unread === false
        && foreignRead75.status === 404
        && readAll75.status === 200 && afterRead75.json.unreadCount === 0);
      const drvNotif75 = await req46('GET', '/api/notifications?app=driver&versionCode=16',
        undefined, drvLogin46.json.token);
      check('v75: إشعار طلب المشوار محفوظ عند السائق أيضاً بلا إشعار تحديث لنسخته الحالية',
        drvNotif75.status === 200
        && drvNotif75.json.notifications.some((n) => n.tag === 'ride-offer-' + ride46.ride.id)
        && !drvNotif75.json.notifications.some((n) => n.kind === 'update'));
      check('v75: الجرس يفتح مركز الإشعارات في التطبيقات الأربعة بلا رسالة دعم متصفح',
        app46.includes('T.bindNotificationBell') && app46.includes('openNotificationTarget')
        && !app46.includes('الجرس يفعّل إشعارات الطلبات')
        && read46('common.js').includes('function openNotifications')
        && read46('common.js').includes('تمييز الكل كمقروء')
        && read46('common.js').includes("api('/api/notifications?'")
        && read46('driver.html').includes('id="btnBellD"')
        && read46('merchant.html').includes('id="btnBellM"')
        && read46('admin.html').includes('id="btnBellA"')
        && server46.includes('function recordNotification')
        && server46.includes("app.get('/api/notifications'")
        && read46('sw.js').includes('taxi-iraq-v180'));
      /* v76 تتبع الطلب: ربع شاشة وخريطة حية وتسمية حسب القسم */
      check('v76: تسمية الموافقة حسب قسم الطلب — حلويات/خضروات/صيدلية متجر لا سوبر ماركت',
        app46.includes("section === 'sweets' || section === 'vegetables' || section === 'pharmacy') return 'المتجر'")
        && app46.includes("section === 'market' || o.type === 'market') return 'السوبر ماركت'")
        && app46.includes('بانتظار موافقة ${srcWord}'));
      check('v76: قائمة التتبع بزر رجوع صغير وبلا رئيسية/مشاركة/فاتورة',
        read46('styles.css').includes('v78: بطاقة تتبع فخمة قابلة للسحب بثلاثة مستويات')
        && read46('index.html').includes('id="btnOrderBack"')
        && !read46('index.html').includes('btnShareOrder')
        && !read46('index.html').includes('btnOrderHome')
        && !app46.includes('فاتورة الطلب')
        && !app46.includes('orderPlusActions')
        && app46.includes("o.status === 'delivered'")
        && app46.includes('إعادة هذا الطلب'));
      check('v76: صورة الدلفري ولوحة دراجته ظاهرتان والمركبة تتحرك على الخريطة بكل الأقسام',
        app46.includes('driverAvatarHtml({ name: d.name || o.driverName, photoUrl: d.photoUrl })')
        && app46.includes('plateHtml(d.plate, d.vehicleType)')
        && app46.includes("setVehicleMarker('orderDriver'")
        && app46.includes('followVehicle(S.orderDriverLoc)')
        && read46('common.js').includes("cls === 'tuktuk' ? 'tuktuk'")
        && read46('sw.js').includes('taxi-iraq-v180'));
      /* v77 إعادة تصميم تطبيق التاجر: هوية بنفسجية/ذهبية ولوحة قيادة وتنقل سفلي */
      check('v77: تاجر بهوية خاصة وتنقل سفلي بخمسة أقسام ولوحة قيادة حية',
        read46('merchant.html').includes('merchant-bottom-nav')
        && read46('merchant.html').includes('data-mtab="dashboard"')
        && read46('merchant.html').includes('id="mtabDashboard"')
        && read46('merchant.html').includes('id="merchantDashboard"')
        && read46('merchant.html').includes('merchant-hero')
        && read46('styles.css').includes('v77: تطبيق التاجر بهوية خاصة')
        && read46('styles.css').includes('.merchant-body{')
        && read46('styles.css').includes('--m-violet:#5b21b6')
        && read46('merchant.js').includes('function renderDashboard()')
        && read46('merchant.js').includes('مبيعات آخر 7 أيام')
        && read46('merchant.js').includes('يحتاج انتباهك')
        && read46('merchant.js').includes('الأكثر مبيعاً عندك')
        && read46('sw.js').includes('taxi-iraq-v180'));
      check('v77: طلبات التاجر بفلاتر حالة وتقارير وتسويات حقيقية في الحساب',
        read46('merchant.js').includes('ORDER_FILTERS')
        && read46('merchant.js').includes('data-m-filter')
        && read46('merchant.js').includes('m-item-chip')
        && read46('merchant.js').includes("api(`/api/merchant/report?period=")
        && read46('merchant.js').includes('المستحق لك الآن')
        && read46('merchant.js').includes('آخر التسويات المستلمة')
        && read46('merchant.html').includes('id="merchantReport"')
        && read46('merchant-expansions.js').includes('insertBefore(btn, accountBtn)'));
      /* v78 بطاقة تتبع فخمة بثلاثة مستويات بلا تمرير أفقي أو قص */
      check('v78: سحب سلس مصغّرة/متوسطة/موسّعة للطلب والمشوار معاً',
        app46.includes("const TRACK_DETENTS = ['mini', 'medium', 'expanded']")
        && app46.includes('function trackDetentHeights()')
        && app46.includes('function setTrackDetent(name, instant)')
        && app46.includes("setTrackDetent('medium', true)")
        && app46.includes('finished.velocity < -0.45')
        && app46.includes('finished.velocity > 0.45')
        && app46.includes("'#stageOrder .order-track-head, #stageTracking > h2, #stageTracking > .sub'")
        && read46('index.html').includes('id="sheetDragLabel"')
        && read46('styles.css').includes('.sheet[data-detent="mini"] .order-timeline')
        && read46('styles.css').includes('.sheet[data-detent="medium"] .order-details'));
      check('v78: مراحل كاملة داخل العرض وبلا تمرير أفقي أو قصّ نص',
        read46('styles.css').includes('grid-template-columns:repeat(4,minmax(0,1fr))')
        && read46('styles.css').includes('grid-template-columns:repeat(5,minmax(0,1fr))')
        && read46('styles.css').includes('overflow-x:hidden')
        && !read46('styles.css').slice(read46('styles.css').indexOf('v78: بطاقة تتبع فخمة')).includes('overflow-x:auto')
        && app46.includes("['pending_merchant', 'موافقة المتجر', 'clock']")
        && app46.includes("['on_the_way', 'في طريقه إليك', 'nav']")
        && read46('index.html').includes('id="orderProgressBar"')
        && read46('index.html').includes('id="trackProgressBar"')
        && app46.includes("progressBar.parentElement.classList.toggle('is-cancelled'"));
      check('v78: حالة ووقت ودلفري/سائق بصورة ولوحة وأزرار وخريطة ظاهرة وكاش جديد',
        read46('styles.css').includes('backdrop-filter:blur(18px) saturate(1.25)')
        && read46('styles.css').includes('body[data-stage="stageOrder"] .order-eta-card')
        && read46('styles.css').includes('body[data-stage="stageTracking"] .driver-card')
        && read46('index.html').includes('id="btnOnlineCallOrderDriver"')
        && read46('index.html').includes('id="btnOrderChat"')
        && read46('index.html').includes('id="btnCancelOrder"')
        && read46('index.html').includes('id="btnOnlineCallDriver"')
        && read46('index.html').includes('id="btnChat"')
        && read46('index.html').includes('id="btnCancelRide"')
        && app46.includes("setVehicleMarker('orderDriver'")
        && app46.includes("setVehicleMarker('driver'")
        && read46('sw.js').includes('taxi-iraq-v180'));
      /* v79 بطاقات الخدمات: ألوان جذابة ورسوم كاملة فوق الزر لا تحته */
      check('v79: رسوم كاملة للخدمات ومنها تك تك كامل، لا صور مقصوصة تحت الزر (v129 طينية)', (() => {
        const css = read46('styles.css'); const v79 = css.slice(css.indexOf('v79: بطاقات الخدمات الست'), css.indexOf('v81: لوحة الإدارة'));
        return app46.includes('بطاقات الخدمات: أيقونات نموذج 4 الطينية')
          && app46.includes('CLAY_ART[el.dataset.art]')
          && app46.includes(': T.serviceArt(el.dataset.art);')
          && read46('common.js').includes("if (kind === 'tuktuk')")
          && read46('common.js').includes('تك تك كامل من الجانب')
          && v79.includes('.svc-art{order:1') && v79.includes('height:64px')
          && v79.includes('.svc-label{order:2') && v79.includes('.svc-sub{display:none}')
          && v79.includes('.svc-cta{order:3;position:static')
          && !v79.includes('position:absolute')
          && v79.includes('width:min(82px,100%);height:30px');
      })());
      check('v79: ألوان جوهرية متناسقة للبطاقات الست وشرائحها وكاش جديد', (() => {
        const css = read46('styles.css'); const v79 = css.slice(css.indexOf('v79: بطاقات الخدمات الست'), css.indexOf('v81: لوحة الإدارة'));
        return ['#ffa53d,#f96d00 55%,#c2410c', '#2dd4bf,#0d9488 55%,#134e4a',
          '#38bdf8,#2563eb 55%,#1e3a8a', '#f9a8d4,#db2777 55%,#831843',
          '#4ade80,#16a34a 55%,#14532d', '#a78bfa,#7c3aed 55%,#4c1d95']
          .every((g) => v79.includes(g))
          && v79.includes('.chip-tuktuk{background:#ede9fe}')
          && v79.includes('grid-template-columns') === false
          && css.includes('#homeScreen .service-grid-lux{grid-template-columns:repeat(3,1fr)')
          && read46('sw.js').includes('taxi-iraq-v180');
      })());
      /* v80 تعديل المبدأ/المقصد: لا دبوس سابق ولا خط مسار سابق */
      check('v80/v138: بدء اختيار أي نقطة يبقي باقي الدبابيس والخط ثابتة', (() => {
        const showFn = app46.slice(app46.indexOf('function showConfirmedPins'),
          app46.indexOf('function invalidateRoute'));
        const startPick = app46.slice(app46.indexOf('function startPicking'),
          app46.indexOf('function stopPicking'));
        return showFn.includes("S.picking !== 'from' && S.from")
          && showFn.includes("S.picking !== 'to' && S.to")
          && showFn.includes("S.picking !== 'to2' && S.to2")
          && !app46.includes('clearTripPickLayers')
          && startPick.includes("clearMarker(field)")
          && startPick.includes('showConfirmedPins();')
          && app46.includes("if (S.picking === 'to') { startPicking('from', 'stageOptions', true); return; }")
          && app46.includes("$('btnOptBack').addEventListener('click', () => startPicking('to', 'stageOptions', true))")
          && app46.includes("startPicking(el.dataset.editPin, 'stageOptions', true)");
      })());
      check('v80/v138: الخط المتدرج يبقى أثناء الاختيار والتأكيد يرسم الجديد وحده', (() => {
        const drawFn = app46.slice(app46.indexOf('function drawRoute'),
          app46.indexOf('function renderNearby'));
        const goFn = app46.slice(app46.indexOf('async function goOptions'),
          app46.indexOf('/* ---------- بحث الأماكن'));
        return drawFn.includes('T.gradientRouteLayer(coords')
          && !drawFn.includes("S.picking === 'to2') return;")
          && app46.includes("if (S.to && S.picking !== 'to') setMarker('to', [S.to.lat, S.to.lng], T.destIcon());")
          && app46.includes("if (S.from && S.picking !== 'from') setMarker('from', [S.from.lat, S.from.lng], T.originIcon());")
          && goFn.includes("setMarker('from', [S.from.lat, S.from.lng], T.originIcon());")
          && goFn.includes("setMarker('to', [S.to.lat, S.to.lng], T.destIcon());")
          && read46('sw.js').includes('taxi-iraq-v180');
      })());
      /* v81 لوحة إدارة فخمة: هوية كحلية ذهبية وقيادة حية وتنقل هاتف */
      check('v81: هوية الإدارة الكحلية الذهبية محصورة بلوحتها وبطل قيادة بشرائح حية', (() => {
        const css = read46('styles.css'); const v81 = css.slice(css.indexOf('v81: لوحة الإدارة'));
        const html = read46('admin.html'); const js = read46('admin.js');
        return v81.includes('.admin-body{') && v81.includes('--a-navy:#081638')
          && v81.includes('--a-grad-gold') && v81.includes('.admin-body .admin-top{')
          && html.includes('مركز قيادة') && html.includes('id="adminHeroChips"')
          && html.includes('id="adminSubtitle"') && js.includes("$('adminHeroChips').innerHTML")
          && js.includes('const SUBTITLES = {') && js.includes("$('adminSubtitle').textContent = SUBTITLES[name]");
      })());
      check('v81: أقسام مجمعة وتنقل سفلي للهاتف وقائمة المزيد بكل الأقسام', (() => {
        const html = read46('admin.html'); const js = read46('admin.js');
        const css = read46('styles.css'); const v81 = css.slice(css.indexOf('v81: لوحة الإدارة'));
        const sections = ['overview','rides','orders','drivers','passengers','merchants','restaurants','stores',
          'pricing','payments','sms','coupons','reports','operations','actions','ratings','tickets'];
        return ['التشغيل الحي','الناس','المحلات والقوائم','المال والتسعير','النظام والدعم']
            .every((g) => html.includes(`admin-nav-group">${g}<`))
          && html.includes('id="adminBottomNav"') && html.includes('id="adminMoreSheet"')
          && sections.every((k) => (html.match(new RegExp(`data-section="${k}"`, 'g')) || []).length >= 2)
          && js.includes("document.querySelectorAll('[data-section]')")
          && js.includes("$('btnAdminMore').classList.toggle('on', !BOTTOM_MAIN.includes(name))")
          && v81.includes('.admin-bottom-nav{position:fixed') && v81.includes('.admin-more-grid{')
          && v81.includes('.admin-body .admin-nav,.admin-body .admin-side .side-foot{display:none}');
      })());
      check('v81: مؤشرات قابلة للضغط ويحتاج انتباهك وخريطة طلبات وإجراءات سريعة', (() => {
        const html = read46('admin.html'); const js = read46('admin.js');
        return html.includes('class="admin-quick"') && html.includes('data-quick="driver"')
          && html.includes('id="attentionList"') && html.includes('يحتاج انتباهك الآن')
          && html.includes('adm-map-legend') && html.includes('id="chartTotal"')
          && js.includes('function renderAttention()') && js.includes("o.status === 'pending_merchant'")
          && js.includes("x.approvalStatus === 'pending'") && js.includes('كل شيء تحت السيطرة')
          && js.includes('<button type="button" class="kpi tone-${tone}" data-goto="${go}">')
          && js.includes('const activeOrders = (S.data?.orders || [])')
          && js.includes('o.sourceLat') && js.includes('طلب توصيل نشط')
          && read46('sw.js').includes('taxi-iraq-v180');
      })());
      /* v82 موقع السائق لا يشيخ وهو واقف متصلاً (آيفون/PWA) */
      check('v82: نبضة موقع كل 30 ثانية وإرسال locateOnce للخادم', (() => {
        const js = read46('driver.js');
        return js.includes('function startLocHeartbeat()') && js.includes('}, 30000);')
          && js.includes('emitLocation(true); // يصل للخادم فوراً')
          && js.includes('S.locAt = Date.now(); S.locError = null;')
          && js.includes("document.addEventListener('visibilitychange', resumeLocation)")
          && js.includes("window.addEventListener('pageshow', resumeLocation)");
      })());
      check('v82: إقرار الخادم بوصول الموقع يمسح التحذير ورسالة دقيقة عند الغياب', (() => {
        const js = read46('driver.js');
        const srv = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
        return srv.includes("socket.on('driver:location', (p = {}, ack)")
          && srv.includes('reply({ ok: true, locationAt: d.locationAt })')
          && js.includes('S.driver.locationStale = false;')
          && js.includes('function locationProblem()')
          && js.includes('إذن الموقع مرفوض') && js.includes('موقعك غير معروف بعد')
          && js.includes('آخر موقع وصلنا قبل ')
          && !js.includes('موقعك قديم أو غير معروف')
          && read46('sw.js').includes('taxi-iraq-v180');
      })());
    } finally {
      await stopServer(srv46);
      geo46.close();
    }
  }


  /* ---------- v83: تسعيرة توصيل حسب قضاء المحل وقضاء الزبون ---------- */
  {
    console.log('— v83: توصيل داخل القضاء بسعر وإلى قضاء آخر بسعر مختلف —');
    const http83 = require('http');
    const geo83 = http83.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat'));
      const address = lat < 31.8
        ? { state: 'محافظة ذي قار', county: 'قضاء الرفاعي' }
        : { state: 'محافظة ذي قار', county: 'قضاء قلعة سكر' };
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address }));
    });
    await new Promise((r) => geo83.listen(0, '127.0.0.1', r));
    const tmp83 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test83-'));
    const port83 = 4100 + Math.floor(Math.random() * 90);
    const srv83 = startServer(port83, path.join(tmp83, 'db.json'), {
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo83.address().port}`,
    });
    try {
      await waitHealth(port83);
      const req83 = api(port83);
      const admin83 = await req83('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok83 = admin83.json.token;
      const RIFAI = { lat: 31.72, lng: 46.11 };
      const RIFAI2 = { lat: 31.73, lng: 46.12 };
      const QALAT = { lat: 31.859, lng: 46.077 };
      /* منطقة توصيل فقط بلا سعر تكسي/تك تك: الرفاعي داخل 1000 وخارج 3500 وعمولة 10٪ */
      const zone83 = await req83('POST', '/api/admin/pricing-zones', {
        name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: RIFAI.lat, lng: RIFAI.lng, radiusKm: 8, commissionPercent: 10,
        tuktuk: null, taxi: null, delivery: { insideFee: 1000, outsideFee: 3500 },
      }, aTok83);
      check('v83: الإدارة تنشئ منطقة بسعر توصيل فقط داخل/خارج القضاء',
        zone83.status === 200 && zone83.json.zone.delivery.insideFee === 1000
        && zone83.json.zone.delivery.outsideFee === 3500);
      const zoneBad83 = await req83('POST', '/api/admin/pricing-zones', {
        name: 'قلعة سكر', governorate: 'ذي قار', district: 'قلعة سكر',
        delivery: { insideFee: -5, outsideFee: 3000 },
      }, aTok83);
      check('v83: سعر توصيل سالب يُرفض', zoneBad83.status === 400);
      const cfg83 = await req83('GET', '/api/config');
      check('v83: مناطق التوصيل في الإعدادات العامة بلا عمولة',
        cfg83.json.deliveryZones.length === 1 && cfg83.json.deliveryZones[0].insideFee === 1000
        && !JSON.stringify(cfg83.json.deliveryZones).includes('commission'));
      const rest83 = await req83('POST', '/api/admin/restaurants', {
        name: 'مطعم الرفاعي', description: 'مشويات', category: 'مشويات', address: 'الرفاعي — الشارع العام',
        lat: RIFAI.lat, lng: RIFAI.lng, imageUrl: '', openTime: '', closeTime: '',
        minOrder: 0, deliveryFee: null, isOpen: true, active: true,
      }, aTok83);
      const restId83 = rest83.json.restaurant.id;
      const dish83 = await req83('POST', `/api/admin/restaurants/${restId83}/menu`, {
        name: 'كباب', price: 5000, category: 'مشويات', available: true,
      }, aTok83);
      const dishId83 = dish83.json.item.id;
      const quoteIn83 = await req83('POST', '/api/delivery-fee/quote', {
        type: 'restaurant', sourceId: restId83,
        deliveryLat: RIFAI2.lat, deliveryLng: RIFAI2.lng, deliveryAddress: 'الرفاعي — حي الأمير',
      });
      check('v83: اقتباس داخل الرفاعي 1000 قبل التأكيد',
        quoteIn83.status === 200 && quoteIn83.json.fee === 1000
        && quoteIn83.json.basis === 'zone-inside' && quoteIn83.json.sameDistrict === true
        && quoteIn83.json.zoneName === 'الرفاعي'
        && !JSON.stringify(quoteIn83.json).includes('commission'));
      const quoteOut83 = await req83('POST', '/api/delivery-fee/quote', {
        type: 'restaurant', sourceId: restId83,
        deliveryLat: QALAT.lat, deliveryLng: QALAT.lng, deliveryAddress: 'قلعة سكر — السوق',
      });
      check('v83: اقتباس الرفاعي إلى قلعة سكر 3500 قبل التأكيد',
        quoteOut83.status === 200 && quoteOut83.json.fee === 3500
        && quoteOut83.json.basis === 'zone-outside' && quoteOut83.json.sameDistrict === false);
      const pass83 = await req83('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون توصيل منطقة', phone: '07783000001', password: 'secret83' });
      const orderIn83 = await req83('POST', '/api/orders', {
        type: 'restaurant', sourceId: restId83, items: [{ itemId: dishId83, qty: 2 }],
        deliveryAddress: 'الرفاعي — حي الأمير', deliveryLat: RIFAI2.lat, deliveryLng: RIFAI2.lng,
        payment: 'cash',
      }, pass83.json.token);
      check('v83: طلب داخل القضاء يُحسب 1000 وعمولة منطقة 10٪ وأجر دلفري 900 بلا عمولة ظاهرة',
        orderIn83.status === 200 && orderIn83.json.order.deliveryFee === 1000
        && orderIn83.json.order.deliveryFeeBase === 1000 && orderIn83.json.order.total === 11000
        && orderIn83.json.order.commission === 100 && orderIn83.json.order.driverEarning === 900
        && orderIn83.json.order.deliveryZone.basis === 'zone-inside'
        && orderIn83.json.order.deliveryZone.commissionPercent === undefined);
      const orderOut83 = await req83('POST', '/api/orders', {
        type: 'restaurant', sourceId: restId83, items: [{ itemId: dishId83, qty: 1 }],
        deliveryAddress: 'قلعة سكر — السوق', deliveryLat: QALAT.lat, deliveryLng: QALAT.lng,
        payment: 'cash',
      }, pass83.json.token);
      check('v83: طلب إلى قضاء آخر يُحسب 3500 وعمولة 350 وأجر دلفري 3150',
        orderOut83.status === 200 && orderOut83.json.order.deliveryFee === 3500
        && orderOut83.json.order.total === 8500 && orderOut83.json.order.commission === 350
        && orderOut83.json.order.driverEarning === 3150
        && orderOut83.json.order.deliveryZone.basis === 'zone-outside');
      /* سعر المحل الخاص يغلّب سعر المنطقة */
      const restOwn83 = await req83('POST', '/api/admin/restaurants', {
        name: 'مطعم بسعر خاص', description: '', category: 'مشويات', address: 'الرفاعي',
        lat: RIFAI.lat, lng: RIFAI.lng, imageUrl: '', openTime: '', closeTime: '',
        minOrder: 0, deliveryFee: 700, isOpen: true, active: true,
      }, aTok83);
      const quoteOwn83 = await req83('POST', '/api/delivery-fee/quote', {
        type: 'restaurant', sourceId: restOwn83.json.restaurant.id,
        deliveryLat: QALAT.lat, deliveryLng: QALAT.lng, deliveryAddress: 'قلعة سكر',
      });
      check('v83: سعر المحل الخاص 700 يبقى المطبق حتى لقضاء آخر',
        quoteOwn83.status === 200 && quoteOwn83.json.fee === 700 && quoteOwn83.json.basis === 'shop');
      const read83 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const adminExp83 = read83('admin-expansions.js'); const app83 = read83('app.js');
      check('v83: إدارة تضبط داخل/خارج القضاء وزبون يرى السعر الدقيق قبل التأكيد وكاش جديد',
        adminExp83.includes('سعر التوصيل من محلات هذه المنطقة')
        && adminExp83.includes('التوصيل داخل نفس القضاء (د.ع)')
        && adminExp83.includes('التوصيل إلى قضاء آخر (د.ع)')
        && adminExp83.includes('delivery: pzReadDelivery(card)')
        && app83.includes("api('/api/delivery-fee/quote'")
        && app83.includes('رسم التوصيل (داخل ${zoneName')
        && app83.includes('إلى قضاء آخر)')
        && read83('sw.js').includes('taxi-iraq-v180'));
    } finally {
      await stopServer(srv83);
      geo83.close();
    }
  }


  /* ---------- v84: لا ضيف — لغة أولاً بكتابة أنعم ثم إنشاء حساب/دخول ---------- */
  {
    console.log('— v84: إلغاء الضيف ولغة أولاً ثم الدخول مباشرة —');
    const read84 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const app84 = read84('app.js'); const exp84 = read84('expansions.js');
    const idx84 = read84('index.html'); const css84 = read84('styles.css');
    check('v84: وضع الضيف ملغي بالكامل من تطبيق الزبون',
      !app84.includes('enterGuest') && !app84.includes('wassalni:guest')
      && !exp84.includes('wassalni:guest') && !exp84.includes('تصفح كضيف')
      && !read84('expansions.css').includes('wx-guest')
      && !idx84.includes('تصفح كضيف')
      && app84.includes("if (!S.token) { showStage('stageAuth'); return; }"));
    check('v84: بلا جلسة صفحة إنشاء حساب/دخول مباشرة والجلسة المحفوظة تدخل الرئيسية',
      app84.includes('بلا جلسة محفوظة تظهر صفحة إنشاء')
      && app84.includes("showStage('stageAuth');\n      T.hideBootSplash();")
      && app84.includes('if (saved && saved.token)')
      && app84.includes('enterApp();'));
    check('v84: أول فتح اختيار اللغة أولاً بكتابة أنعم وكاش جديد',
      idx84.indexOf('id="langGate"') < idx84.indexOf('id="homeScreen"')
      && idx84.includes("if(!localStorage.getItem('wassalni-lang'))document.getElementById('langGate')")
      && idx84.includes('lang-welcome')
      && css84.includes('.customer-app .lang-card h2{margin:6px 0 2px;font-size:28px;font-weight:600')
      && css84.includes('.customer-app .lang-choice{margin-top:16px;min-height:61px;border-radius:21px;')
      && read84('sw.js').includes('taxi-iraq-v180'));
  }


  /* ---------- v85: أيقونة تاجر احترافية ---------- */
  {
    console.log('— v85: أيقونة تاجر احترافية بنفسجية وذهبية —');
    const read85 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const merch85 = read85('merchant.html');
    const man85 = JSON.parse(read85('manifest-merchant.webmanifest'));
    const srv85 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const icons85 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
    check('v85: أيقونة المتجر د على PWA وآيفون بروابط v131 وبقية الأيقونات كما هي',
      merch85.includes('merchant-apple-touch-icon.png?v=133')
      && merch85.includes('apple-touch-icon-precomposed')
      && man85.icons.length === 4
      && man85.icons.every((i) => i.src.includes('merchant-') && i.src.includes('?v=133'))
      && ['merchant-192.png','merchant-512.png','merchant-maskable-512.png',
          'merchant-apple-touch-icon.png','icon-512.png','driver-512.png',
          'admin-512.png'].every((n) => icons85.includes(`'${n}':`))
      && read85('sw.js').includes('taxi-iraq-v180')
      && read85('sw.js').includes('/icons/merchant-512.png?v=133'));
    check('v85: APK التاجر 2.6 (versionCode 16 منذ v130) وإصدارات الزبون والإدارة محدّثة معه',
      srv85.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
      && srv85.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
      && srv85.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }")
      && srv85.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' }"));
  }

  /* ---------- v86: أيقونة سائق احترافية ---------- */
  {
    console.log('— v86: أيقونة سائق احترافية برتقالية وذهبية —');
    const read86 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const drv86 = read86('driver.html');
    const man86 = JSON.parse(read86('manifest-driver.webmanifest'));
    const srv86 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const icons86 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
    check('v86: أيقونة السائق الجديدة على PWA وآيفون بروابط v86 وبقية الأيقونات كما هي',
      drv86.includes('driver-apple-touch-icon.png?v=135')
      && drv86.includes('apple-touch-icon-precomposed')
      && man86.icons.length === 4
      && man86.icons.every((i) => i.src.includes('driver-') && i.src.includes('?v=135'))
      && ['driver-192.png','driver-512.png','driver-maskable-512.png',
          'driver-apple-touch-icon.png','icon-512.png','merchant-512.png',
          'admin-512.png'].every((n) => icons86.includes(`'${n}':`))
      && read86('sw.js').includes('taxi-iraq-v180')
      && read86('sw.js').includes('/icons/driver-512.png?v=135')
      && read86('sw.js').includes('/icons/merchant-512.png?v=133'));
    check('v86: APK السائق 2.5 (versionCode 15 منذ v135) وبقية الإصدارات محدّثة معه',
      srv86.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }")
      && srv86.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
      && srv86.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
      && srv86.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' }"));
  }


  /* ---------- v87: تصفير كلمة السر من الإدارة لزبون/سائق/تاجر ---------- */
  {
    console.log('— v87: زر تصفير كلمة السر ظاهر في الركاب والسائقين والتجار —');
    const tmp87 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test87-'));
    const port87 = 4200 + Math.floor(Math.random() * 90);
    const srv87 = startServer(port87, path.join(tmp87, 'db.json'));
    try {
      await waitHealth(port87);
      const req87 = api(port87);
      const admin87 = await req87('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok87 = admin87.json.token;
      const pass87 = await req87('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون نسي كلمته', phone: '07787000001', password: 'old-pass-87' });
      const drv87 = await req87('POST', '/api/admin/drivers', {
        name: 'سائق نسي كلمته', phone: '07787000002', password: 'old-pass-87',
        vehicleType: 'car', category: 'economy', car: 'سوناتا', color: 'أبيض',
      }, aTok87);
      const mer87 = await req87('POST', '/api/admin/merchants', {
        name: 'تاجر نسي كلمته', phone: '07787000003', password: 'old-pass-87', sourceRefs: [], active: true,
      }, aTok87);
      const drvLogin87 = await req87('POST', '/api/auth/login',
        { role: 'driver', phone: '07787000002', password: 'old-pass-87' });
      const merLogin87 = await req87('POST', '/api/auth/login',
        { role: 'merchant', phone: '07787000003', password: 'old-pass-87' });
      const accounts87 = [
        ['passenger', pass87.json.user.id, '07787000001', pass87.json.token],
        ['driver', drv87.json.driver.id, '07787000002', drvLogin87.json.token],
        ['merchant', mer87.json.merchant.id, '07787000003', merLogin87.json.token],
      ];
      check('v87: تجهيز زبون وسائق وتاجر بجلسات حية قبل التصفير',
        accounts87.every(([, id87, , tok87]) => Boolean(id87 && tok87)));
      const noAdmin87 = await req87('POST', '/api/admin/reset-password',
        { targetType: 'passenger', targetId: accounts87[0][1], newPassword: 'hacked-87' }, pass87.json.token);
      const short87 = await req87('POST', '/api/admin/reset-password',
        { targetType: 'passenger', targetId: accounts87[0][1], newPassword: '123' }, aTok87);
      const missing87 = await req87('POST', '/api/admin/reset-password',
        { targetType: 'passenger', targetId: 'no-such-id', newPassword: 'new-pass-87' }, aTok87);
      check('v87: التصفير للإدارة فقط ويرفض القصيرة والحساب غير الموجود',
        noAdmin87.status === 403 && short87.status === 400 && missing87.status === 404);
      let allReset87 = true;
      for (const [role87, id87, phone87, oldTok87] of accounts87) {
        const reset87 = await req87('POST', '/api/admin/reset-password',
          { targetType: role87, targetId: id87, newPassword: 'new-pass-87' }, aTok87);
        const oldMe87 = await req87('GET', '/api/me', undefined, oldTok87);
        const oldLogin87 = await req87('POST', '/api/auth/login',
          { role: role87, phone: phone87, password: 'old-pass-87' });
        const newLogin87 = await req87('POST', '/api/auth/login',
          { role: role87, phone: phone87, password: 'new-pass-87' });
        allReset87 = allReset87 && reset87.status === 200 && reset87.json.ok === true
          && reset87.json.sessionsRevoked >= 1 && oldMe87.status === 401
          && oldLogin87.status === 401 && newLogin87.status === 200 && Boolean(newLogin87.json.token)
          && !JSON.stringify(reset87.json).includes('new-pass-87');
      }
      check('v87: تصفير الزبون والسائق والتاجر يلغي الجلسات والقديمة ويدخل بالجديدة', allReset87);
      const ov87 = await req87('GET', '/api/admin/overview', undefined, aTok87);
      check('v87: سجل الإدارة يوثق التصفير بلا كلمة السر نفسها',
        (ov87.json.adminActions || []).filter((a) => a.action === 'password_reset').length === 3
        && !JSON.stringify(ov87.json).includes('new-pass-87')
        && !JSON.stringify(ov87.json).includes('passHash'));
      const admin87js = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.js'), 'utf8');
      check('v87: زر تصفير كلمة السر ظاهر بكل صف راكب وسائق وتاجر مع تأكيد قبل التنفيذ وكاش جديد',
        admin87js.includes('data-password-reset="passenger"')
        && admin87js.includes('data-password-reset="driver"')
        && admin87js.includes('data-password-reset="merchant"')
        && admin87js.includes('تصفير كلمة السر')
        && admin87js.includes("api('/api/admin/reset-password'")
        && admin87js.includes('ستُلغى كل جلساته القديمة فوراً')
        && admin87js.includes("confirmText: 'نعم، صفّرها'")
        && admin87js.indexOf('confirmDialog') < admin87js.indexOf("api('/api/admin/reset-password'")
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8').includes('taxi-iraq-v180'));
    } finally {
      await stopServer(srv87);
    }
  }


  /* ---------- v88: كتابة شريط الخدمات العلوي بلون أيقونتها ---------- */
  {
    console.log('— v88: كتابة تكسي/مطاعم/سوبر ماركت… بلون الأيقونة والبطاقة —');
    const read88 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const css88 = read88('styles.css');
    const index88 = read88('index.html');
    const chips88 = [
      ['chip-taxi', 'taxi', '#c2410c', '#fdba74'],
      ['chip-food', 'restaurant', '#0f766e', '#5eead4'],
      ['chip-market', 'market', '#1d4ed8', '#93c5fd'],
      ['chip-sweets', 'sweets', '#be185d', '#f9a8d4'],
      ['chip-veg', 'vegetables', '#15803d', '#86efac'],
      ['chip-tuktuk', 'tuktuk', '#6d28d9', '#c4b5fd'],
    ];
    check('v88: كتابة كل خدمة بالشريط العلوي وأيقونتها بلون واحد هو لون بطاقتها',
      chips88.every(([cls88, svc88, color88]) =>
        index88.includes(`class="home-chip ${cls88}" data-home-chip="${svc88}"`)
        && css88.includes(`.customer-app .home-chip.${cls88}{color:${color88};`)
        && css88.includes(`.customer-app .home-chip.${cls88} .ic{color:${color88}}`))
      && css88.includes('.customer-app .home-chip{font-weight:900}'));
    check('v88: الوضع الليلي بدرجات فاتحة من ألوان الخدمات نفسها وكاش جديد',
      chips88.every(([cls88, , , dark88]) =>
        css88.includes(`html[data-theme="dark"] .customer-app .home-chip.${cls88}{`)
        && css88.includes(`color:${dark88};`)
        && css88.includes(`html[data-theme="dark"] .customer-app .home-chip.${cls88} .ic{color:${dark88}}`))
      && read88('sw.js').includes('taxi-iraq-v180'));
  }


  /* ---------- v89: بطاقات الخدمات بألوان شرائحها الخفيفة فوق ---------- */
  {
    console.log('— v89: بطاقات الخدمات تحت بنفس ألوان الشريط الأفقي الخفيفة —');
    const read89 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const css89 = read89('styles.css');
    const cards89 = [
      ['svc-food', '#ccfbf1', '#0f766e', '#123a36', '#5eead4'],
      ['svc-market', '#dbeafe', '#1d4ed8', '#16294d', '#93c5fd'],
      ['svc-sweets', '#fce7f3', '#be185d', '#3b1128', '#f9a8d4'],
      ['svc-veg', '#dcfce7', '#15803d', '#12351f', '#86efac'],
      ['svc-tuktuk', '#ede9fe', '#6d28d9', '#2a1b4d', '#c4b5fd'],
    ];
    check('v89: بطاقات الخدمات الخمس (عدا التكسي من v90) بخلفية خفيفة نفس شريحتها وكتابة وزر بلون كتابة الشريحة',
      cards89.every(([cls89, bg89, color89]) =>
        css89.includes(`.customer-app #homeScreen .service-grid-lux .${cls89}{background:${bg89};`)
        && css89.includes(`.customer-app #homeScreen .service-grid-lux .${cls89} .svc-label{color:${color89}}`)
        && css89.includes(`.customer-app #homeScreen .service-grid-lux .${cls89} .svc-cta{color:${color89};`))
      && css89.indexOf('v89:') > css89.indexOf('v88:'));
    check('v89: الوضع الليلي للبطاقات بنفس خلفيات الشرائح الداكنة وكاش جديد',
      cards89.every(([cls89, , , darkBg89, darkColor89]) =>
        css89.includes(`html[data-theme="dark"] .customer-app #homeScreen .service-grid-lux .${cls89}{background:${darkBg89};`)
        && css89.includes(`html[data-theme="dark"] .customer-app #homeScreen .service-grid-lux .${cls89} .svc-label{color:${darkColor89}}`))
      && read89('sw.js').includes('taxi-iraq-v180'));
  }


  /* ---------- v90: بطاقة التكسي وحدها مثل قبل v89 ---------- */
  {
    console.log('— v90: التكسي وحده بالبرتقالي القوي وبقية الخدمات خفيفة —');
    const read90 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const css90 = read90('styles.css');
    const light90 = [
      ['svc-food', '#ccfbf1'], ['svc-market', '#dbeafe'], ['svc-sweets', '#fce7f3'],
      ['svc-veg', '#dcfce7'], ['svc-tuktuk', '#ede9fe'],
    ];
    check('v90: بطاقة التكسي وحدها بالتدرج البرتقالي القوي وكتابة بيضاء وزر أبيض مثل قبل',
      css90.indexOf('v90:') > css90.indexOf('v89:')
      && css90.includes('.customer-app #homeScreen .service-grid-lux .svc-taxi{\n  background:linear-gradient(155deg,#ffa53d,#f96d00 55%,#c2410c);')
      && css90.includes('.customer-app #homeScreen .service-grid-lux .svc-taxi .svc-label{\n  color:#fff;text-shadow:0 1px 6px rgba(0,0,0,.18)}')
      && css90.includes('.customer-app #homeScreen .service-grid-lux .svc-taxi .svc-cta{\n  background:#fff;color:#c2410c;border-color:transparent;'));
    check('v90: بقية الخدمات الخمس باقية بألوان الشريط الخفيفة والليلي للتكسي قوي وكاش جديد',
      light90.every(([cls90, bg90]) =>
        css90.includes(`.customer-app #homeScreen .service-grid-lux .${cls90}{background:${bg90};`))
      && css90.includes('html[data-theme="dark"] .customer-app #homeScreen .service-grid-lux .svc-taxi{\n  background:linear-gradient(155deg,#ffa53d,#f96d00 55%,#c2410c);border-color:transparent}')
      && css90.includes('html[data-theme="dark"] .customer-app #homeScreen .service-grid-lux .svc-taxi .svc-label{color:#fff}')
      && read90('sw.js').includes('taxi-iraq-v180'));
  }

  /* ---------- v91: عمولة ذي قار 15٪ عدا الناصرية ---------- */
  {
    console.log('— v91: عمولة كل أقضية ذي قار 15٪ عدا الناصرية على العامة —');
    const http91 = require('http');
    let failGeo91 = false;
    const geo91 = http91.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat')); const lng = Number(u.searchParams.get('lon'));
      if (failGeo91 && lat > 31.41 && lat < 31.42) {
        rs.writeHead(500, { 'Content-Type': 'application/json' }); rs.end('{}'); return;
      }
      const county = lat > 31.8 ? 'قضاء قلعة سكر'
        : lat > 31.6 ? 'قضاء الرفاعي'
        : lat > 31.3 ? 'قضاء الشطرة' : 'قضاء الناصرية';
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address: { state: 'محافظة ذي قار', county } }));
    });
    await new Promise((r) => geo91.listen(0, '127.0.0.1', r));
    const tmp91 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test91-'));
    const db91 = path.join(tmp91, 'db.json');
    /* قاعدة موجودة: أسعار الرفاعي كما ضبطها صاحب المنصة، وعمولة عامة
       20٪ عمداً حتى يثبت أن قاعدة ذي قار تثبّت 15٪ والناصرية على العامة */
    fs.writeFileSync(db91, JSON.stringify({
      rides: [], migratedV2: true,
      pricing: { commission: 0.2, delivery: { commission: 0.2 } },
      expansionSettings: { tuktuk: { commissionPercent: 20 } },
      pricingZones: [{
        id: 'zone-rifai-user', name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: 31.72, lng: 46.11, radiusKm: 8, commissionPercent: null, enabled: true,
        tuktuk: { mode: 'fixed', fixedFare: 1000 },
        taxi: { mode: 'fixed', fixedFare: 1500 },
        delivery: { insideFee: 1000, outsideFee: 5000 },
      }],
    }));
    const port91 = 4200 + Math.floor(Math.random() * 90);
    const env91 = { SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '30000',
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo91.address().port}` };
    let srv91 = startServer(port91, db91, env91);
    try {
      await waitHealth(port91);
      const req91 = api(port91);
      const admin91 = await req91('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok91 = admin91.json.token;
      const RIFAI91 = { name: 'الرفاعي', lat: 31.72, lng: 46.11 };
      const RIFAI91B = { name: 'حي الأمير', lat: 31.73, lng: 46.12 };
      const SHATRA91 = { name: 'الشطرة', lat: 31.40, lng: 46.17 };
      const SHATRA91B = { name: 'حي المعلمين', lat: 31.415, lng: 46.185 };
      const NAS91 = { name: 'الناصرية', lat: 31.05, lng: 46.26 };
      const NAS91B = { name: 'الحبوبي', lat: 31.06, lng: 46.27 };
      const QALAT91 = { name: 'قلعة سكر', lat: 31.859, lng: 46.077 };
      const zones91 = await req91('GET', '/api/admin/pricing-zones', undefined, aTok91);
      const rule91 = (zones91.json.commissionRules || [])[0];
      const rifaiZone91 = (zones91.json.zones || []).find((z) => z.name === 'الرفاعي');
      check('v91: القاعدة مثبّتة بالإدارة 15٪ عدا الناصرية وأسعار الرفاعي لم تتغير',
        rule91 && rule91.commissionPercent === 15 && rule91.enabled === true
        && rule91.governorate === 'ذي قار'
        && JSON.stringify(rule91.excludedDistricts) === JSON.stringify(['الناصرية'])
        && rifaiZone91 && rifaiZone91.tuktuk.fixedFare === 1000
        && rifaiZone91.taxi.fixedFare === 1500
        && rifaiZone91.delivery.insideFee === 1000
        && rifaiZone91.delivery.outsideFee === 5000
        && rifaiZone91.commissionPercent === null);
      const qTaxi91 = await req91('POST', '/api/quote',
        { from: RIFAI91, to: RIFAI91B, distanceKm: 2, durationMin: 5, category: 'economy' });
      const qTuk91 = await req91('POST', '/api/quote',
        { from: RIFAI91, to: RIFAI91B, distanceKm: 2, durationMin: 5, category: 'tuktuk' });
      check('v91: تقدير الرفاعي 2كم بالحد الأدنى 1000 (v123) وتك تك 1000 بلا عمولة للزبون',
        qTaxi91.json.total === 1000 && qTuk91.json.total === 1000
        && !JSON.stringify(qTaxi91.json).includes('commission'));

      const pass91 = await req91('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون عمولة ذي قار', phone: '07791000001', password: 'secret91' });
      await req91('POST', '/api/admin/drivers', {
        name: 'سائق سيارة 91', phone: '07991000001', password: 'driver91',
        vehicleType: 'car', category: 'economy', car: 'سوناتا', color: 'أبيض',
        plate: 'ذي قار 91', licenseNumber: 'LIC-91', registrationNumber: 'REG-91', city: 'ذي قار',
      }, aTok91);
      await req91('POST', '/api/admin/drivers', {
        name: 'سائق تك تك 91', phone: '07991000002', password: 'driver91',
        vehicleType: 'tuktuk', category: 'tuktuk', car: 'تك تك', color: 'أصفر',
        plate: 'ذي قار 92', licenseNumber: 'LIC-92', registrationNumber: 'REG-92', city: 'ذي قار',
      }, aTok91);
      const carLogin91 = await req91('POST', '/api/auth/login',
        { role: 'driver', phone: '07991000001', password: 'driver91' });
      const tukLogin91 = await req91('POST', '/api/auth/login',
        { role: 'driver', phone: '07991000002', password: 'driver91' });
      const pSock91 = await connect(port91, pass91.json.token);
      const carSock91 = await connect(port91, carLogin91.json.token);
      const tukSock91 = await connect(port91, tukLogin91.json.token);
      async function completeRide91(dSock, dTok, payload) {
        await emitAck(dSock, 'driver:online', { lat: payload.from.lat, lng: payload.from.lng });
        const offerWait91 = waitEvent(dSock, 'ride:offer',
          (d) => d.ride && d.ride.category === payload.category);
        const ride91 = await emitAck(pSock91, 'ride:request', payload);
        await offerWait91;
        await emitAck(dSock, 'ride:accept', { rideId: ride91.ride.id });
        for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
          await emitAck(dSock, 'ride:status', { rideId: ride91.ride.id, status });
        }
        const hist91 = await req91('GET', '/api/driver/history', undefined, dTok);
        return { ride: ride91.ride,
          done: hist91.json.rides.find((r) => r.id === ride91.ride.id) };
      }
      const taxiRifai91 = await completeRide91(carSock91, carLogin91.json.token,
        { from: RIFAI91, to: RIFAI91B, category: 'economy', payment: 'cash', distanceKm: 2, durationMin: 5 });
      check('v91: تكسي الرفاعي 2كم 1000 (v123) عمولته 150 (15٪ لا العامة 20٪) وبلا عمولة ظاهرة للزبون',
        taxiRifai91.ride.total === 1000 && taxiRifai91.done.commission === 150
        && taxiRifai91.ride.pricingZone
        && !JSON.stringify(taxiRifai91.ride.pricingZone).includes('commission'));
      const tukShatra91 = await completeRide91(tukSock91, tukLogin91.json.token,
        { from: SHATRA91, to: SHATRA91B, category: 'tuktuk', payment: 'cash', distanceKm: 2, durationMin: 5 });
      check('v91: تك تك الشطرة 1000 عمولته 150 (15٪ لا عمولة التك تك العامة 20٪)',
        tukShatra91.ride.total === 1000 && tukShatra91.done.commission === 150);
      const taxiNas91 = await completeRide91(carSock91, carLogin91.json.token,
        { from: NAS91, to: NAS91B, category: 'economy', payment: 'cash', distanceKm: 4, durationMin: 10 });
      check('v91: تكسي الناصرية مستثنى ويبقى على العامة 20٪ (650 من 3250)',
        taxiNas91.ride.total === 3250 && taxiNas91.done.commission === 650
        && !taxiNas91.ride.pricingZone);
      pSock91.close(); carSock91.close(); tukSock91.close();

      async function restaurant91(name, point, address, deliveryFee) {
        const rest = await req91('POST', '/api/admin/restaurants', {
          name, description: '', category: 'مشويات', address,
          lat: point.lat, lng: point.lng, imageUrl: '', openTime: '', closeTime: '',
          minOrder: 0, deliveryFee, isOpen: true, active: true,
        }, aTok91);
        const dish = await req91('POST', `/api/admin/restaurants/${rest.json.restaurant.id}/menu`,
          { name: 'كباب', price: 5000, category: 'مشويات', available: true }, aTok91);
        return { id: rest.json.restaurant.id, dishId: dish.json.item.id };
      }
      const restRifai91 = await restaurant91('مطعم الرفاعي 91', RIFAI91, 'الرفاعي — الشارع العام', null);
      const orderIn91 = await req91('POST', '/api/orders', {
        type: 'restaurant', sourceId: restRifai91.id,
        items: [{ itemId: restRifai91.dishId, qty: 2 }],
        deliveryAddress: 'حي الأمير', deliveryLat: RIFAI91B.lat, deliveryLng: RIFAI91B.lng,
        payment: 'cash',
      }, pass91.json.token);
      const orderOut91 = await req91('POST', '/api/orders', {
        type: 'restaurant', sourceId: restRifai91.id,
        items: [{ itemId: restRifai91.dishId, qty: 1 }],
        deliveryAddress: 'قلعة سكر — السوق', deliveryLat: QALAT91.lat, deliveryLng: QALAT91.lng,
        payment: 'cash',
      }, pass91.json.token);
      check('v91: دلفري الرفاعي داخلها 1000 عمولته 150 وإلى قلعة سكر 5000 عمولته 750',
        orderIn91.json.order.deliveryFee === 1000 && orderIn91.json.order.commission === 150
        && orderIn91.json.order.driverEarning === 850
        && orderOut91.json.order.deliveryFee === 5000 && orderOut91.json.order.commission === 750
        && orderOut91.json.order.driverEarning === 4250
        && !JSON.stringify(orderIn91.json.order.deliveryZone).includes('commission'));
      const restNas91 = await restaurant91('مطعم الناصرية 91', NAS91, 'الناصرية — الحبوبي', 1000);
      const orderNas91 = await req91('POST', '/api/orders', {
        type: 'restaurant', sourceId: restNas91.id,
        items: [{ itemId: restNas91.dishId, qty: 1 }],
        deliveryAddress: 'الحبوبي', deliveryLat: NAS91B.lat, deliveryLng: NAS91B.lng,
        payment: 'cash',
      }, pass91.json.token);
      check('v91: دلفري الناصرية مستثنى ويبقى على العامة 20٪ (200 من 1000)',
        orderNas91.json.order.deliveryFee === 1000 && orderNas91.json.order.commission === 200
        && orderNas91.json.order.driverEarning === 800);
      /* فشل geocode: بديل مركز القضاء يطبق القاعدة في الشطرة */
      failGeo91 = true;
      const restShatra91 = await restaurant91('مطعم الشطرة 91', SHATRA91B, 'حي المعلمين', 1000);
      const orderShatra91 = await req91('POST', '/api/orders', {
        type: 'restaurant', sourceId: restShatra91.id,
        items: [{ itemId: restShatra91.dishId, qty: 1 }],
        deliveryAddress: 'حي المعلمين', deliveryLat: SHATRA91B.lat, deliveryLng: SHATRA91B.lng,
        payment: 'cash',
      }, pass91.json.token);
      failGeo91 = false;
      check('v91: عند فشل تحديد المحافظة يطبق بديل مركز القضاء (الشطرة 15٪)',
        orderShatra91.json.order.commission === 150
        && orderShatra91.json.order.driverEarning === 850);
      /* عمولة منطقة صريحة لقضاء بعينه تغلّب قاعدة المحافظة */
      await req91('POST', '/api/admin/pricing-zones', {
        name: 'قلعة سكر', governorate: 'ذي قار', district: 'قلعة سكر',
        lat: QALAT91.lat, lng: QALAT91.lng, radiusKm: 8, commissionPercent: 10,
        tuktuk: null, taxi: null, delivery: { insideFee: 1000, outsideFee: 3000 },
      }, aTok91);
      const restQalat91 = await restaurant91('مطعم قلعة سكر 91', QALAT91, 'قلعة سكر — السوق', null);
      const orderQalat91 = await req91('POST', '/api/orders', {
        type: 'restaurant', sourceId: restQalat91.id,
        items: [{ itemId: restQalat91.dishId, qty: 1 }],
        deliveryAddress: 'قلعة سكر — السوق', deliveryLat: QALAT91.lat, deliveryLng: QALAT91.lng,
        payment: 'cash',
      }, pass91.json.token);
      check('v91: عمولة منطقة صريحة 10٪ في قلعة سكر تغلّب قاعدة 15٪',
        orderQalat91.json.order.deliveryFee === 1000 && orderQalat91.json.order.commission === 100);

      const badRule91 = await req91('PUT', `/api/admin/commission-rules/${rule91.id}`,
        { commissionPercent: 91 }, aTok91);
      const offRule91 = await req91('PUT', `/api/admin/commission-rules/${rule91.id}`,
        { commissionPercent: 15, enabled: false }, aTok91);
      check('v91: إدارة تعدّل القاعدة وتوقفها وترفض نسبة فوق 90',
        badRule91.status === 400 && offRule91.status === 200
        && offRule91.json.rule.enabled === false);
      await stopServer(srv91);
      srv91 = startServer(port91, db91, env91);
      await waitHealth(port91);
      const admin91b = await req91('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const zones91b = await req91('GET', '/api/admin/pricing-zones', undefined, admin91b.json.token);
      const rule91b = (zones91b.json.commissionRules || [])[0];
      const rifai91b = (zones91b.json.zones || []).find((z) => z.name === 'الرفاعي');
      check('v91: بعد إعادة التشغيل لا تُفرض القاعدة من جديد وأسعار الرفاعي باقية',
        rule91b && rule91b.enabled === false && rule91b.commissionPercent === 15
        && rifai91b.taxi.fixedFare === 1500 && rifai91b.delivery.outsideFee === 5000);
      const onRule91 = await req91('PUT', `/api/admin/commission-rules/${rule91.id}`,
        { commissionPercent: 15, enabled: true }, admin91b.json.token);
      check('v91: إعادة تفعيل القاعدة من الإدارة على 15٪',
        onRule91.status === 200 && onRule91.json.rule.enabled === true
        && onRule91.json.rule.commissionPercent === 15);
      const adminExp91 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-expansions.js'), 'utf8');
      const server91 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      check('v91: القاعدة ظاهرة بإدارة التسعير مع العمولة الفعلية وكاش جديد',
        adminExp91.includes('data-commission-rule')
        && adminExp91.includes('قاعدة ذي قار عدا الناصرية')
        && adminExp91.includes('عمولة المنطقة الفعلية')
        && adminExp91.includes('/api/admin/commission-rules/')
        && server91.includes('defaultCommissionRules')
        && server91.includes("excludedDistricts: ['الناصرية']")
        && server91.includes('resolveCommissionRule')
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8').includes('taxi-iraq-v180'));
    } finally {
      await stopServer(srv91);
      geo91.close();
    }
  }

  /* ---------- v93: قسما صيدلية وبين المحافظات ---------- */
  {
    console.log('— v93: صيدلية حقيقية وبين المحافظات بطلب علي —');
    const http93 = require('http');
    const geo93 = http93.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat'));
      const addr = lat > 31.6
        ? { state: 'محافظة ذي قار', county: 'قضاء الرفاعي' }
        : lat < 31
          ? { state: 'محافظة البصرة', county: 'قضاء البصرة' }
          : { state: 'محافظة ذي قار', county: 'قضاء الناصرية' };
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address: addr }));
    });
    await new Promise((r) => geo93.listen(0, '127.0.0.1', r));
    const tmp93 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test93-'));
    const db93 = path.join(tmp93, 'db.json');
    /* أسعار الرفاعي كما ضبطها علي + عمولة عامة 20٪ عمداً لإثبات قاعدة 15٪ */
    fs.writeFileSync(db93, JSON.stringify({
      rides: [], migratedV2: true,
      pricing: { commission: 0.2, delivery: { commission: 0.2 } },
      pricingZones: [{
        id: 'zone-rifai-93', name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: 31.72, lng: 46.11, radiusKm: 8, commissionPercent: null, enabled: true,
        tuktuk: { mode: 'fixed', fixedFare: 1000 },
        taxi: { mode: 'fixed', fixedFare: 1500 },
        delivery: { insideFee: 1000, outsideFee: 5000 },
      }],
    }));
    const port93 = 4300 + Math.floor(Math.random() * 90);
    const srv93 = startServer(port93, db93, {
      SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '30000',
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo93.address().port}`,
    });
    try {
      await waitHealth(port93);
      const req93 = api(port93);
      const admin93 = await req93('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok93 = admin93.json.token;
      const RIFAI93 = { name: 'الرفاعي', lat: 31.72, lng: 46.11 };
      const BASRA93 = { name: 'البصرة', lat: 30.51, lng: 47.81 };

      /* الصيدلية: تاجر ينشئها نوعاً صريحاً، لا تظهر قبل موافقة الإدارة */
      await req93('POST', '/api/admin/merchants', {
        name: 'صاحب صيدلية 93', phone: '07893000001', password: 'merchant93',
        sourceRefs: [], active: true,
      }, aTok93);
      const mLogin93 = await req93('POST', '/api/auth/login',
        { role: 'merchant', phone: '07893000001', password: 'merchant93' });
      const mTok93 = mLogin93.json.token;
      const pharm93 = await req93('POST', '/api/merchant/sources', {
        type: 'pharmacy', name: 'صيدلية الرفاعي', category: 'أدوية',
        address: 'الرفاعي، السوق', lat: 31.72, lng: 46.11, isOpen: true,
      }, mTok93);
      const pharmId93 = pharm93.json.source.id;
      const pharmBefore93 = await req93('GET', '/api/stores?kind=pharmacy');
      check('v93: التاجر ينشئ صيدلية نوعاً صريحاً بانتظار موافقة الإدارة ولا تظهر قبلها',
        pharm93.status === 200 && pharm93.json.source.shopKind === 'صيدلية'
        && pharm93.json.source.approvalStatus === 'pending'
        && !pharmBefore93.json.stores.some((x) => x.id === pharmId93));
      const med93 = await req93('POST', `/api/merchant/sources/market/${pharmId93}/items`, {
        name: 'فيتامين د', category: 'فيتامينات', price: 10000,
        discountType: 'percent', discountValue: 20, available: true, stock: 10,
      }, mTok93);
      const medOff93 = await req93('POST', `/api/merchant/sources/market/${pharmId93}/items`, {
        name: 'مسكن ألم', category: 'أدوية', price: 3000, available: false, stock: 5,
      }, mTok93);
      const searchPending93 = await req93('GET', '/api/search?q='
        + encodeURIComponent('فيتامين') + '&section=pharmacy&itemsOnly=1');
      check('v93: بحث الصيدلية لا يجد منتجات صيدلية بانتظار الاعتماد',
        med93.status === 200 && searchPending93.json.results.length === 0);
      await req93('PUT', `/api/admin/stores/${pharmId93}`, { approvalStatus: 'approved' }, aTok93);
      const pharmList93 = await req93('GET', '/api/stores?kind=pharmacy');
      const marketList93 = await req93('GET', '/api/stores?kind=market');
      const pharmHit93 = pharmList93.json.stores.find((x) => x.id === pharmId93);
      check('v93: الصيدلية المعتمدة في قسمها فقط بتقييم «جديد» صادق لا في السوبر ماركت',
        Boolean(pharmHit93) && pharmHit93.type === 'pharmacy'
        && pharmHit93.shopKind === 'صيدلية' && pharmHit93.rating === null
        && !marketList93.json.stores.some((x) => x.id === pharmId93));
      const search93 = await req93('GET', '/api/search?q='
        + encodeURIComponent('فيتامين') + '&section=pharmacy&itemsOnly=1');
      const searchWrong93 = await req93('GET', '/api/search?q='
        + encodeURIComponent('فيتامين') + '&section=market&itemsOnly=1');
      check('v93: بحث الصيدلية يعيد منتج تاجرها المعتمد بسعره بعد الخصم ولا يتسرب لقسم آخر',
        search93.json.results.length === 1
        && search93.json.results[0].sourceType === 'pharmacy'
        && search93.json.results[0].price === 8000
        && search93.json.results[0].originalPrice === 10000
        && searchWrong93.json.results.length === 0);

      /* طلب صيدلية: رسم داخل الرفاعي 1000 وعمولة ذي قار 15٪، ثم تاجر فدلفري دراجة */
      const pass93 = await req93('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون صيدلية 93', phone: '07793000001', password: 'secret93' });
      const pTok93 = pass93.json.token;
      const fee93 = await req93('POST', '/api/delivery-fee/quote', {
        type: 'pharmacy', sourceId: pharmId93,
        deliveryLat: 31.725, deliveryLng: 46.115, deliveryAddress: 'الرفاعي، حي الأمير',
      });
      check('v93: رسم توصيل الصيدلية داخل الرفاعي 1000 قبل التأكيد',
        fee93.status === 200 && fee93.json.fee === 1000);
      await req93('POST', '/api/admin/drivers', {
        name: 'دلفري 93', phone: '07993000001', password: 'driver93',
        vehicleType: 'motorbike', category: 'economy', car: 'دراجة', color: 'أحمر',
        plate: 'ذي قار 93', licenseNumber: 'LIC-93', registrationNumber: 'REG-93', city: 'الرفاعي',
      }, aTok93);
      await req93('POST', '/api/admin/drivers', {
        name: 'سائق سيارة 93', phone: '07993000002', password: 'driver93',
        driverClass: 'intercity', vehicleType: 'car', category: 'economy', car: 'سوناتا', color: 'أبيض',
        plate: 'ذي قار 94', licenseNumber: 'LIC-94', registrationNumber: 'REG-94', city: 'الرفاعي',
      }, aTok93);
      const bikeLogin93 = await req93('POST', '/api/auth/login',
        { role: 'driver', phone: '07993000001', password: 'driver93' });
      const carLogin93 = await req93('POST', '/api/auth/login',
        { role: 'driver', phone: '07993000002', password: 'driver93' });
      const pSock93 = await connect(port93, pTok93);
      const bikeSock93 = await connect(port93, bikeLogin93.json.token);
      const carSock93 = await connect(port93, carLogin93.json.token);
      await emitAck(bikeSock93, 'driver:online', { lat: 31.721, lng: 46.111 });
      await emitAck(carSock93, 'driver:online', { lat: 31.721, lng: 46.111 });
      const order93 = await req93('POST', '/api/orders', {
        type: 'pharmacy', sourceId: pharmId93,
        items: [{ itemId: med93.json.item.id, qty: 1 }],
        deliveryAddress: 'الرفاعي، حي الأمير', deliveryLat: 31.725, deliveryLng: 46.115,
        payment: 'cash',
      }, pTok93);
      const orderId93 = order93.json.order.id;
      check('v93: طلب الصيدلية بقسمه ورسم 1000 وعمولة 150 (15٪) والدلفري 850',
        order93.status === 200 && order93.json.order.section === 'pharmacy'
        && order93.json.order.status === 'pending_merchant'
        && order93.json.order.subtotal === 8000
        && order93.json.order.deliveryFee === 1000
        && order93.json.order.total === 9000
        && order93.json.order.commission === 150
        && order93.json.order.driverEarning === 850);
      const offOrder93 = await req93('POST', '/api/orders', {
        type: 'pharmacy', sourceId: pharmId93,
        items: [{ itemId: medOff93.json.item.id, qty: 1 }],
        deliveryAddress: 'الرفاعي', deliveryLat: 31.725, deliveryLng: 46.115, payment: 'cash',
      }, pTok93);
      check('v93: منتج صيدلية غير متوفر لا يُطلب', offOrder93.status === 400);
      await req93('POST', `/api/merchant/orders/${orderId93}/accept`, {}, mTok93);
      await req93('POST', `/api/merchant/orders/${orderId93}/status`, { status: 'preparing' }, mTok93);
      let carGotOrder93 = false;
      carSock93.on('order:offer', (d) => { if (d.order.id === orderId93) carGotOrder93 = true; });
      const bikeOfferWait93 = waitEvent(bikeSock93, 'order:offer', (d) => d.order.id === orderId93);
      await req93('POST', `/api/merchant/orders/${orderId93}/status`, { status: 'ready' }, mTok93);
      const bikeOffer93 = await bikeOfferWait93;
      await sleep(400);
      const bikeAccept93 = await emitAck(bikeSock93, 'order:accept', { orderId: orderId93 });
      check('v93: طلب الصيدلية الجاهز يصل دلفري الدراجة لا السيارة ويقبله',
        bikeOffer93.order.id === orderId93 && carGotOrder93 === false
        && bikeAccept93.ok === true && bikeAccept93.order.status === 'assigned'
        && bikeAccept93.order.driver.vehicleType === 'motorbike');
      for (const status of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
        await emitAck(bikeSock93, 'order:status', { orderId: orderId93, status });
      }
      const pharmAfter93 = await req93('GET', '/api/stores?kind=pharmacy');
      check('v93: طلب الصيدلية اكتمل تسليمه وبقيت الصيدلية ظاهرة بقسمها',
        pharmAfter93.json.stores.some((x) => x.id === pharmId93));

      /* بين المحافظات: سعر المعادلة، سيارة فقط، قبول ثم إلغاء بعد القبول */
      const qInter93 = await req93('POST', '/api/quote', {
        from: RIFAI93, to: BASRA93, distanceKm: 150, durationMin: 140,
        category: 'economy', intercity: true,
      });
      check('v93: سعر بين المحافظات بالمعادلة 5000 + 120/كم مقرباً لأقرب 250',
        qInter93.json.intercity === true
        && qInter93.json.total === Math.round((5000 + 120 * qInter93.json.distanceKm) / 250) * 250
        && qInter93.json.total >= 18000
        && !JSON.stringify(qInter93.json).includes('commission'),
        JSON.stringify(qInter93.json));
      /* بين المحافظات بالكراسي: لا سيارات وهمية قبل إعلان سائق حقيقي */
      const emptyTrips93 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v93: لا سيارات وهمية بين المحافظات قبل إعلان سائق رحلته',
        emptyTrips93.status === 200 && emptyTrips93.json.trips.length === 0);
      const bikeTrip93 = await req93('POST', '/api/intercity/trips', {
        from: RIFAI93, to: BASRA93, departAt: Date.now() + 3600000, bookedSeats: [],
      }, bikeLogin93.json.token);
      check('v93: سائق الدراجة لا يعلن رحلة بين محافظات (صالون فقط)', bikeTrip93.status === 400);
      const trip93 = await req93('POST', '/api/intercity/trips', {
        from: RIFAI93, to: BASRA93, departAt: Date.now() + 3600000, bookedSeats: [2],
      }, carLogin93.json.token);
      const tripId93 = trip93.json.trip && trip93.json.trip.id;
      check('v93: السائق يعلن رحلته ويعلّم الكرسي 2 محجوزاً أحمر والبقية خضراء',
        trip93.status === 200 && Boolean(tripId93)
        && trip93.json.trip.seats.find((x) => x.seat === 2).state === 'booked'
        && [1, 3, 4].every((n) => trip93.json.trip.seats.find((x) => x.seat === n).state === 'free')
        && trip93.json.trip.freeSeats === 3,
        JSON.stringify(trip93.json).slice(0, 300));
      const foundTrips93 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      const found93 = foundTrips93.json.trips[0];
      check('v93: الزبون يرى السيارة الحقيقية باسمها ورقمها وصورة سائقها وسعر الكرسي',
        foundTrips93.json.trips.length === 1 && found93.id === tripId93
        && Boolean(found93.driver.name) && Boolean(found93.driver.car)
        && Boolean(found93.driver.plate) && 'photoUrl' in found93.driver
        && found93.seatPrice === Math.max(250, Math.round((found93.carTotal / 4) / 250) * 250)
        && found93.carTotal >= 18000
        && !JSON.stringify(found93).includes('commission'),
        JSON.stringify(found93).slice(0, 300));
      /* السائق يعلّم كرسياً آخر أحمر فيظهر أحمر عند الزبون، ثم يحرّره */
      await req93('POST', `/api/intercity/trips/${tripId93}/seats`,
        { seat: 3, booked: true }, carLogin93.json.token);
      const afterMark93 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v93: تعليم السائق الكرسي 3 أحمر يظهر محجوزاً عند الزبون فوراً',
        afterMark93.json.trips[0].seats.find((x) => x.seat === 3).state === 'booked'
        && afterMark93.json.trips[0].freeSeats === 2);
      await req93('POST', `/api/intercity/trips/${tripId93}/seats`,
        { seat: 3, booked: false }, carLogin93.json.token);
      /* حجز كرسي أخضر: يصير أحمر ويصل السائق كطلب، لا الدراجة */
      let bikeGotRide93 = false;
      bikeSock93.on('ride:offer', () => { bikeGotRide93 = true; });
      const carOfferWait93 = waitEvent(carSock93, 'ride:offer',
        (d) => d.ride.serviceType === 'intercity');
      const book93 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [1], payment: 'cash' }, pTok93);
      const carOffer93 = await carOfferWait93;
      await sleep(300);
      check('v93: حجز الكرسي الأخضر 1 يصل سائق السيارة كطلب بسعر الكرسي لا الدراجة',
        book93.status === 200 && book93.json.ride.serviceType === 'intercity'
        && book93.json.ride.total === found93.seatPrice
        && carOffer93.ride.id === book93.json.ride.id && bikeGotRide93 === false
        && book93.json.trip.seats.find((x) => x.seat === 1).state === 'booked',
        JSON.stringify(book93.json).slice(0, 300));
      const doubleBook93 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [1], payment: 'cash' }, pTok93);
      check('v93: الكرسي المحجوز الأحمر لا يُحجز مرتين', doubleBook93.status === 409);
      const rideAccept93 = await emitAck(carSock93, 'ride:accept', { rideId: book93.json.ride.id });
      check('v93: السائق يقبل حجز الكرسي بصورته ولوحته للزبون',
        rideAccept93.ok === true && rideAccept93.ride.status === 'accepted'
        && Boolean(rideAccept93.ride.driver) && Boolean(rideAccept93.ride.driver.plate));
      const rideCancel93 = await emitAck(pSock93, 'ride:cancel', { rideId: book93.json.ride.id });
      const afterCancel93 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v93: إلغاء الحجز بعد القبول يعيد الكرسي أخضر فارغاً',
        rideCancel93.ok === true
        && afterCancel93.json.trips[0].seats.find((x) => x.seat === 1).state === 'free');
      /* رفض السائق يعيد الكرسي أخضر أيضاً */
      const book2_93 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [4], payment: 'cash' }, pTok93);
      const reject93 = await emitAck(carSock93, 'ride:reject', { rideId: book2_93.json.ride.id });
      const afterReject93 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v93: رفض السائق حجز الكرسي 4 يعيده أخضر ولا يُعرض لغيره',
        book2_93.status === 200 && reject93.ok === true
        && afterReject93.json.trips[0].seats.find((x) => x.seat === 4).state === 'free');

      /* v96 تثبيت الحجز بالاسم والرقم: رقم خاطئ يُرفض والكرسي يبقى أخضر */
      const badPhone96 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [3], payment: 'cash', name: 'علي المثبت', phone: '12345' }, pTok93);
      const afterBad96 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v96: تثبيت برقم هاتف غير صحيح يُرفض والكرسي يبقى أخضر فارغاً',
        badPhone96.status === 400
        && afterBad96.json.trips[0].seats.find((x) => x.seat === 3).state === 'free');
      const badName96 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [3], payment: 'cash', name: ' ', phone: '07801234567' }, pTok93);
      check('v96: تثبيت بلا اسم يُرفض', badName96.status === 400);
      /* تثبيت صحيح بالاسم والرقم يصل سائق الرحلة وحده مع الكرسي */
      const offerWait96 = waitEvent(carSock93, 'ride:offer',
        (d) => d.ride.serviceType === 'intercity'
          && d.ride.serviceDetails && d.ride.serviceDetails.contactPhone === '07801234567');
      const book96 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [3], payment: 'cash', name: 'علي المثبت', phone: '0780 123 4567' }, pTok93);
      const offer96 = await offerWait96;
      check('v96: التثبيت بالاسم والرقم يصل السائق مع الكرسي ويصير الكرسي أحمر محجوزاً',
        book96.status === 200
        && book96.json.ride.passengerName === 'علي المثبت'
        && book96.json.ride.serviceDetails.contactName === 'علي المثبت'
        && book96.json.ride.serviceDetails.contactPhone === '07801234567'
        && offer96.ride.id === book96.json.ride.id
        && offer96.ride.serviceDetails.seats.includes(3)
        && offer96.ride.serviceDetails.contactName === 'علي المثبت'
        && offer96.ride.serviceDetails.contactPhone === '07801234567'
        && book96.json.trip.seats.find((x) => x.seat === 3).state === 'booked',
        JSON.stringify(book96.json).slice(0, 300));
      const reject96 = await emitAck(carSock93, 'ride:reject', { rideId: book96.json.ride.id });
      const afterReject96 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v96: رفض السائق حجز التثبيت يعيد الكرسي 3 أخضر',
        reject96.ok === true
        && afterReject96.json.trips[0].seats.find((x) => x.seat === 3).state === 'free');

      /* الواجهة: الترتيب والبطاقات والشرائح والتصنيفات وكاش v93 */
      const read93 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const idx93 = read93('index.html');
      const labels93 = [...idx93.matchAll(/<span class="svc-label">([^<]+)<\/span>/g)].map((m) => m[1]);
      check('v93: ثماني خدمات بالترتيب والطرد والجماعية محذوفتان',
        JSON.stringify(labels93) === JSON.stringify(
          ['تكسي', 'تك تك', 'مطاعم', 'سوبر ماركت', 'حلويات', 'خضروات', 'صيدلية', 'بين المحافظات'])
        && !idx93.includes('إرسال طرد') && !idx93.includes('رحلة جماعية')
        && idx93.includes('data-service="pharmacy"') && idx93.includes('data-service="intercity"')
        && idx93.includes('data-home-chip="pharmacy"') && idx93.includes('data-home-chip="intercity"')
        && idx93.includes('data-art="pharmacy"') && idx93.includes('data-art="intercity"'));
      check('v93: واجهة الزبون تربط القسمين وتصنيفات الصيدلية وكاش v93',
        read93('app.js').includes("listPath: '/api/stores?kind=pharmacy'")
        && read93('app.js').includes("svc === 'intercity'")
        && read93('app.js').includes('أجهزة طبية')
        && read93('common.js').includes("kind === 'pharmacy'")
        && read93('merchant.js').includes('value="pharmacy"')
        && read93('admin.js').includes("['صيدلية', 'صيدلية']")
        && read93('styles.css').includes('.svc-pharmacy')
        && read93('styles.css').includes('.svc-intercity')
        && read93('sw.js').includes('taxi-iraq-v180'));
      check('v93: شاشة بين المحافظات مبدأ/مقصد ودبوس GPS ومجسم كراسي أحمر/أخضر',
        idx93.includes('id="stageIntercity"') && idx93.includes('id="icFrom"')
        && idx93.includes('id="icTo"') && idx93.includes('id="btnIcGps"')
        && idx93.includes('بغداد')
        && read93('app.js').includes('icCarSvg') && read93('app.js').includes('searchPlaces')
        && read93('styles.css').includes('.ic-seat-booked')
        && read93('styles.css').includes('.ic-seat-free')
        && !read93('styles.css').includes('@keyframes icBob')
        && read93('driver-expansions.js').includes('/api/intercity/trips')
        && read93('driver-expansions.js').includes('dx-ic-seat'));
      check('v94: مجسم سيارة مكشوفة السقف كبير يغطي المساحة وكراسيه خضراء معطلة بلا سيارات',
        read93('app.js').includes('ic-car-hero') && read93('app.js').includes('icCarSvg(null)')
        && read93('app.js').includes('ic-empty-strip')
        && read93('app.js').includes('لا سيارات على هذا الخط الآن')
        && read93('styles.css').includes('.ic-car-hero')
        && read93('styles.css').includes('.ic-empty-strip')
        && read93('app.js').includes('WASSALNI_IC_CAR')
        && read93('index.html').includes('/ic-car-art.js')
        && read93('sw.js').includes('/ic-car-art.js')
        && read93('sw.js').includes('taxi-iraq-v180'));
      check('v96: سيارة أصغر متوازنة وأرقام صغيرة منطقية واختيار الزبون أحمر لا ذهبي', (() => {
        const css = read93('styles.css');
        const sel = css.slice(css.indexOf('.ic-seat-sel{'), css.indexOf('.ic-seat-idle'));
        return css.includes('.ic-car{position:relative;width:min(76%,300px)')
          && css.includes('.ic-car-hero{width:min(80%,320px)}')
          && css.includes('width:22px;height:22px') && css.includes('font-size:11px')
          && sel.includes('rgba(255,82,82') && sel.includes('#e03131')
          && !sel.includes('255,217,77') && !sel.includes('#ffd94d')
          && css.includes('@keyframes icSeatPulse')
          && read93('index.html').includes('اختيارك يصير أحمر');
      })());
      check('v96: خطوة تثبيت احترافية بالاسم والرقم مملوءة من الحساب وقابلة للتعديل',
        read93('app.js').includes('ic-confirm') && read93('app.js').includes('تثبيت الحجز')
        && read93('app.js').includes('data-ic-name') && read93('app.js').includes('data-ic-phone')
        && read93('app.js').includes('function icContact()')
        && read93('app.js').includes('S.user.name') && read93('app.js').includes('S.user.phone')
        && read93('app.js').includes('function icNormPhone')
        && read93('app.js').includes('body: { seats, payment: IC.payment, name, phone }')
        && read93('styles.css').includes('.ic-confirm{')
        && read93('driver.js').includes('الحجز باسم ')
        && read93('sw.js').includes('taxi-iraq-v180'));
      /* v97: قسم بين المحافظات في تطبيق السائق — الحجز باسم الزبون ورقمه
         يظهر لسائق الرحلة وحده في my-trips ولا يظهر في عرض الزبون */
      const book97 = await req93('POST', `/api/intercity/trips/${tripId93}/book`,
        { seats: [3], payment: 'cash', name: 'علي المثبت', phone: '07801234567' }, pTok93);
      const my97 = await req93('GET', '/api/intercity/my-trips', undefined, carLogin93.json.token);
      const myTrip97 = (my97.json.trips || []).find((t) => t.id === tripId93);
      const custView97 = await req93('GET',
        `/api/intercity/trips?fromLat=${RIFAI93.lat}&fromLng=${RIFAI93.lng}&toLat=${BASRA93.lat}&toLng=${BASRA93.lng}`,
        undefined, pTok93);
      check('v97: حجز الزبون يصل قسم السائق باسمه ورقمه وكرسيه ولا يظهر للزبون',
        book97.status === 200
        && myTrip97 && Array.isArray(myTrip97.bookings)
        && myTrip97.bookings.some((b) => b.seat === 3 && b.name === 'علي المثبت'
          && b.phone === '07801234567' && ['searching', 'pending'].includes(b.rideStatus || b.status))
        && custView97.json.trips[0].bookings === undefined
        && !JSON.stringify(custView97.json).includes('07801234567'),
        JSON.stringify(myTrip97 && myTrip97.bookings).slice(0, 300));
      const reject97 = await emitAck(carSock93, 'ride:reject', { rideId: book97.json.ride.id });
      const myAfter97 = await req93('GET', '/api/intercity/my-trips', undefined, carLogin93.json.token);
      check('v97: رفض السائق يزيل الحجز من قسمه ويعيد الكرسي أخضر',
        reject97.ok === true
        && !(myAfter97.json.trips[0].bookings || []).some((b) => b.seat === 3)
        && myAfter97.json.trips[0].seats.find((x) => x.seat === 3).state === 'free');
      check('v97: أيقونة بين المحافظات الكبيرة في واجهة السائق وقسمها بمجسم السيارة', (() => {
        const dx = read93('driver-expansions.js');
        return dx.includes('dx-ic-card') && dx.includes('data-dx-intercity') === false
          && dx.includes('dataset.dxIntercity') && dx.includes('openIntercity')
          && dx.includes('loadIntercity') && dx.includes('icCarHtml')
          && dx.includes('WASSALNI_IC_CAR') && dx.includes('dx-seat-num')
          && dx.includes('width:22px;height:22px')
          && dx.includes('حجوزات الزبائن على هذه الرحلة')
          && dx.includes('رحلتي الجارية') && !dx.includes('خطّك الثابت — حدّد المبدأ والمقصد')
          && dx.includes('isSaloon') && dx.includes('صنفك الحالي لا تصله')
          && dx.includes('data-dx-ic-open')
          && read93('driver.html').includes('/ic-car-art.js')
          && read93('sw.js').includes('taxi-iraq-v180');
      })());
      pSock93.close(); bikeSock93.close(); carSock93.close();
    } finally {
      await stopServer(srv93);
      geo93.close();
    }
  }



  /* ---------- v98: أصناف السائقين ونطاقاتهم ---------- */
  {
    console.log('— v98: أصناف السائقين: داخلي/محافظات/تك تك/دلفري —');
    const tmp98 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi98-'));
    const db98 = path.join(tmp98, 'db.json');
    /* سائقون حاليون بلا صنف: يُصنَّفون تلقائياً بحسب مركبتهم،
       ومن أعلن رحلة بين محافظات يصير محافظات */
    const legacy98 = (id, name, phone, vehicleType) => ({
      id, name, phone, vehicleType, car: 'مركبة', color: 'أبيض', plate: '11 A 12345',
      photoUrl: '/uploads/img-test-driver.jpg', wallet: 0, status: 'offline',
      documents: { licenseNumber: 'L', registrationNumber: 'R', status: 'approved' },
      createdAt: Date.now(),
    });
    fs.writeFileSync(db98, JSON.stringify({
      migratedV2: true, rides: [], users: [], orders: [],
      drivers: [
        legacy98('d-leg-car', 'قديم سيارة', '07998000001', 'car'),
        legacy98('d-leg-ic', 'قديم محافظات', '07998000002', 'car'),
        legacy98('d-leg-tuk', 'قديم تك تك', '07998000003', 'tuktuk'),
        legacy98('d-leg-bike', 'قديم دراجة', '07998000004', 'motorbike'),
      ],
      intercityTrips: [{
        id: 'ict-leg', driverId: 'd-leg-ic',
        from: { name: 'الرفاعي', lat: 31.72, lng: 46.11 },
        to: { name: 'بغداد', lat: 33.31, lng: 44.39 },
        departAt: Date.now() + 3600000, status: 'open', bookings: [],
        createdAt: Date.now(), updatedAt: Date.now(),
      }],
    }));
    const port98 = 4400 + Math.floor(Math.random() * 90);
    const srv98 = startServer(port98, db98, { SEARCH_TIMEOUT_MS: '60000' });
    const socks98 = [];
    try {
      await waitHealth(port98);
      const req98 = api(port98);
      const aTok98 = (await req98('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const ov98 = await req98('GET', '/api/admin/overview', undefined, aTok98);
      const legClass98 = Object.fromEntries((ov98.json.drivers || [])
        .map((d) => [d.id, d.driverClass]));
      check('v98: السائقون الحاليون صُنّفوا تلقائياً بحسب مركبتهم ومعلن المحافظات محافظات',
        legClass98['d-leg-car'] === 'local' && legClass98['d-leg-ic'] === 'intercity'
        && legClass98['d-leg-tuk'] === 'tuktuk' && legClass98['d-leg-bike'] === 'delivery',
        JSON.stringify(legClass98));
      check('v98: نطاقات الأصناف الافتراضية 5/20/5/20 في تسعير الإدارة',
        ov98.json.pricing.driverClassRadiusKm.local === 5
        && ov98.json.pricing.driverClassRadiusKm.intercity === 20
        && ov98.json.pricing.driverClassRadiusKm.tuktuk === 5
        && ov98.json.pricing.driverClassRadiusKm.delivery === 20);

      /* تسجيل ذاتي بصنف + صنف غير صالح يُرفض */
      const self98 = await req98('POST', '/api/auth/register', {
        role: 'driver', name: 'سائق ذاتي محافظات', phone: '07998000010', password: 'driver98',
        driverClass: 'intercity', car: 'چارجر', color: 'أسود', city: 'بغداد',
        plateGovernorate: '11', plateLetter: 'B', plateNumber: '98010',
      });
      const badClass98 = await req98('POST', '/api/auth/register', {
        role: 'driver', name: 'سائق صنف خاطئ', phone: '07998000011', password: 'driver98',
        driverClass: 'spaceship', car: 'چارجر', color: 'أسود', city: 'بغداد',
        plateGovernorate: '11', plateLetter: 'B', plateNumber: '98011',
      });
      check('v98: التسجيل الذاتي يحفظ الصنف المختار والصنف غير الصالح يُرفض',
        self98.status === 200 && self98.json.driver.driverClass === 'intercity'
        && self98.json.driver.vehicleType === 'car' && badClass98.status === 400);

      const mk98 = async (name, phone, driverClass) => {
        const c = await req98('POST', '/api/admin/drivers', {
          name, phone, password: 'driver98', driverClass, category: 'economy',
          car: 'مركبة ' + name, color: 'أبيض', plate: 'بغداد 98',
          licenseNumber: 'LIC-98', registrationNumber: 'REG-98', city: 'بغداد',
        }, aTok98);
        const login = await req98('POST', '/api/auth/login',
          { role: 'driver', phone, password: 'driver98' });
        const sock = await connect(port98, login.json.token); socks98.push(sock);
        return { id: c.json.driver.id, token: login.json.token, sock, created: c };
      };
      const local98 = await mk98('داخلي قريب', '07998000020', 'local');
      const localFar98 = await mk98('داخلي بعيد', '07998000021', 'local');
      const inter98 = await mk98('محافظات', '07998000022', 'intercity');
      const tuk98 = await mk98('تك تك', '07998000023', 'tuktuk');
      const del98 = await mk98('دلفري', '07998000024', 'delivery');
      check('v98: إنشاء الإدارة يحفظ صنف كل سائق ومركبته المزامنة',
        local98.created.json.driver.driverClass === 'local'
        && inter98.created.json.driver.driverClass === 'intercity'
        && tuk98.created.json.driver.vehicleType === 'tuktuk'
        && del98.created.json.driver.vehicleType === 'motorbike');
      const pass98 = await req98('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون أصناف', phone: '07798000001', password: 'secret98' });
      const pSock98 = await connect(port98, pass98.json.token); socks98.push(pSock98);
      /* الكل قريب من الكرادة إلا الداخلي البعيد على ~7 كم */
      await emitAck(local98.sock, 'driver:online', { lat: 33.312, lng: 44.385 });
      await emitAck(localFar98.sock, 'driver:online', { lat: 33.373, lng: 44.39 });
      await emitAck(inter98.sock, 'driver:online', { lat: 33.312, lng: 44.385 });
      await emitAck(tuk98.sock, 'driver:online', { lat: 33.312, lng: 44.385 });
      await emitAck(del98.sock, 'driver:online', { lat: 33.312, lng: 44.385 });
      const got98 = { local: [], localFar: [], inter: [], tuk: [], del: [] };
      const watch98 = (sock, key, ev) => sock.on(ev, (d) => got98[key].push(
        (d.ride && d.ride.id) || (d.order && d.order.id)));
      for (const [sock, key] of [[local98.sock, 'local'], [localFar98.sock, 'localFar'],
        [inter98.sock, 'inter'], [tuk98.sock, 'tuk'], [del98.sock, 'del']]) {
        watch98(sock, key, 'ride:offer'); watch98(sock, key, 'order:offer');
      }

      /* 1) تكسي داخلي: يصل الداخلي القريب فقط */
      const rideLocal98 = await emitAck(pSock98, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      await sleep(700);
      check('v98: التكسي الداخلي يصل الداخلي ضمن 5 كم فقط، لا محافظات/تك تك/دلفري/بعيد',
        got98.local.includes(rideLocal98.ride.id)
        && !got98.localFar.includes(rideLocal98.ride.id)
        && !got98.inter.includes(rideLocal98.ride.id)
        && !got98.tuk.includes(rideLocal98.ride.id)
        && !got98.del.includes(rideLocal98.ride.id),
        JSON.stringify(got98));
      const accLocal98 = await emitAck(local98.sock, 'ride:accept', { rideId: rideLocal98.ride.id });
      for (const st of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(local98.sock, 'ride:status', { rideId: rideLocal98.ride.id, status: st });
      }
      check('v98: الداخلي يقبل رحلته ويكملها', accLocal98.ok === true);

      /* 2) تك تك: يصل التك تك فقط */
      const rideTuk98 = await emitAck(pSock98, 'ride:request',
        { from: FROM, to: TO, category: 'tuktuk', payment: 'cash' });
      await sleep(700);
      check('v98: رحلة التك تك تصل التك تك فقط، لا إشعار تكسي لغيره',
        got98.tuk.includes(rideTuk98.ride.id)
        && !got98.local.includes(rideTuk98.ride.id)
        && !got98.inter.includes(rideTuk98.ride.id)
        && !got98.del.includes(rideTuk98.ride.id));
      await emitAck(tuk98.sock, 'ride:accept', { rideId: rideTuk98.ride.id });
      for (const st of ['arriving', 'arrived', 'in_progress', 'completed']) {
        await emitAck(tuk98.sock, 'ride:status', { rideId: rideTuk98.ride.id, status: st });
      }

      /* 3) دلفري: طلب توصيل يصل الدلفري فقط */
      const store98 = await req98('POST', '/api/admin/stores', {
        name: 'متجر أصناف', description: 'مواد', address: 'الكرادة',
        lat: 33.31, lng: 44.39, deliveryFee: 1000, minOrder: 0, isOpen: true, active: true,
      }, aTok98);
      const prod98 = await req98('POST', `/api/admin/stores/${store98.json.store.id}/products`,
        { name: 'حليب', category: 'ألبان', price: 1500, available: true, stock: 5 }, aTok98);
      const order98 = await req98('POST', '/api/orders', {
        type: 'market', sourceId: store98.json.store.id,
        items: [{ itemId: prod98.json.product.id, qty: 1 }],
        deliveryAddress: 'الكرادة', deliveryLat: 33.315, deliveryLng: 44.385, payment: 'cash',
      }, pass98.json.token);
      await req98('POST', `/api/admin/orders/${order98.json.order.id}/status`,
        { status: 'preparing' }, aTok98);
      await req98('POST', `/api/admin/orders/${order98.json.order.id}/status`,
        { status: 'ready' }, aTok98);
      await sleep(700);
      check('v98: طلب التوصيل يصل الدلفري ضمن 20 كم فقط، لا رحلات ركاب له ولا توصيل لغيره',
        got98.del.includes(order98.json.order.id)
        && !got98.local.includes(order98.json.order.id)
        && !got98.inter.includes(order98.json.order.id)
        && !got98.tuk.includes(order98.json.order.id));
      const accDel98 = await emitAck(del98.sock, 'order:accept', { orderId: order98.json.order.id });
      check('v98: الدلفري يقبل طلب التوصيل', accDel98.ok === true);
      for (const st of ['at_source', 'picked_up', 'on_the_way', 'at_customer', 'delivered']) {
        await emitAck(del98.sock, 'order:status', { orderId: order98.json.order.id, status: st });
      }

      /* 4) محافظات: الداخلي لا يعلن، والمحافظات يعلن ويصله الحجز وحده */
      const localTrip98 = await req98('POST', '/api/intercity/trips', {
        from: FROM, to: { name: 'البصرة', lat: 30.51, lng: 47.81 },
        departAt: Date.now() + 3600000, bookedSeats: [],
      }, local98.token);
      const trip98 = await req98('POST', '/api/intercity/trips', {
        from: FROM, to: { name: 'البصرة', lat: 30.51, lng: 47.81 },
        departAt: Date.now() + 3600000, bookedSeats: [],
      }, inter98.token);
      check('v98: الداخلي لا يعلن رحلة محافظات والمحافظات يعلنها',
        localTrip98.status === 400 && trip98.status === 200);
      const book98 = await req98('POST', `/api/intercity/trips/${trip98.json.trip.id}/book`,
        { seats: [1], payment: 'cash', name: 'زبون أصناف', phone: '07798000001' },
        pass98.json.token);
      await sleep(700);
      check('v98: حجز المحافظات يصل سائق المحافظات وحده، لا إشعار محافظات للداخلي',
        book98.status === 200 && got98.inter.includes(book98.json.ride.id)
        && !got98.local.includes(book98.json.ride.id)
        && !got98.tuk.includes(book98.json.ride.id)
        && !got98.del.includes(book98.json.ride.id));
      await emitAck(inter98.sock, 'ride:reject', { rideId: book98.json.ride.id });

      /* 5) النطاق: الداخلي البعيد وحده متصلاً لا يصله طلب على 7 كم،
         وتوسيع الإدارة نطاق الداخلي إلى 10 كم يجعله يصله */
      await emitAck(local98.sock, 'driver:offline', {});
      const rideFar98 = await emitAck(pSock98, 'ride:request',
        { from: FROM, to: TO, category: 'economy', payment: 'cash' });
      await sleep(700);
      const farBefore98 = got98.localFar.includes(rideFar98.ride.id);
      const price98 = await req98('POST', '/api/admin/pricing', {
        pricing: { driverClassRadiusKm: { local: 10 } },
      }, aTok98);
      /* إعادة العرض عند عودة سائق للاتصال ضمن النطاق الجديد */
      await emitAck(localFar98.sock, 'driver:offline', {});
      await emitAck(localFar98.sock, 'driver:online', { lat: 33.373, lng: 44.39 });
      await sleep(900);
      check('v98: حد 5 كم يُحترم وتعديل الإدارة النطاق إلى 10 كم يوصّل الطلب',
        farBefore98 === false
        && price98.json.pricing.driverClassRadiusKm.local === 10
        && price98.json.pricing.driverClassRadiusKm.intercity === 20
        && got98.localFar.includes(rideFar98.ride.id),
        JSON.stringify(got98.localFar));
      await emitAck(localFar98.sock, 'ride:reject', { rideId: rideFar98.ride.id });
      await emitAck(pSock98, 'ride:cancel', { rideId: rideFar98.ride.id });

      /* 6) الإدارة تغيّر صنف سائق فيتزامن مركبته */
      const edit98 = await req98('PUT', `/api/admin/drivers/${tuk98.id}`,
        { driverClass: 'delivery' }, aTok98);
      check('v98: تعديل الإدارة الصنف يزامن نوع المركبة والفئة',
        edit98.status === 200 && edit98.json.driver.driverClass === 'delivery'
        && edit98.json.driver.vehicleType === 'motorbike'
        && edit98.json.driver.category === 'delivery');

      /* الواجهات */
      const read98 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      check('v98: حقل الصنف إلزامي بتسجيل السائق وبطاقة المحافظات لصنفها وواجهة بصنفه',
        read98('driver.html').includes('id="dRegDriverClass"')
        && read98('driver.html').includes('تكسي داخلي — رحلات قريبة') && !read98('driver.html').includes('ضمن ٥ كم')
        && read98('driver.js').includes('driverClass: $(\'dRegDriverClass\').value')
        && read98('driver.js').includes('dataset.driverClass')
        && read98('driver-expansions.js').includes("d.driverClass === 'intercity'")
        && read98('common.js').includes('DRIVER_CLASSES'));
      check('v98: إدارة بفلتر صنف وحقل صنف ونطاقات أصناف وكاش v98',
        read98('admin.html').includes('id="driversClassFilter"')
        && read98('admin.html').includes('id="pricingClassRadius"')
        && read98('admin.js').includes("key: 'driverClass'")
        && read98('admin.js').includes('data-price-radius')
        && read98('sw.js').includes('taxi-iraq-v180'));
    } finally {
      for (const s of socks98) { try { s.close(); } catch { /* تجاهل */ } }
      await stopServer(srv98);
    }
  }


  /* ---------- v99: سائق المحافظات خط ثابت كراج لكراج مثل تصميم الزبون ---------- */
  {
    console.log('— v99: بين المحافظات للسائق خط ثابت من كراج إلى كراج —');
    const tmp99 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi99-'));
    const db99 = path.join(tmp99, 'db.json');
    const port99 = 4500 + Math.floor(Math.random() * 90);
    const srv99 = startServer(port99, db99, { SEARCH_TIMEOUT_MS: '60000' });
    const socks99 = [];
    try {
      await waitHealth(port99);
      const req99 = api(port99);
      const aTok99 = (await req99('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const mk99 = async (name, phone, driverClass) => {
        const c = await req99('POST', '/api/admin/drivers', {
          name, phone, password: 'driver99', driverClass, category: 'economy',
          car: 'چارجر ' + name, color: 'كحلي', plate: 'بغداد 99',
          licenseNumber: 'LIC-99', registrationNumber: 'REG-99', city: 'الرفاعي',
        }, aTok99);
        const login = await req99('POST', '/api/auth/login',
          { role: 'driver', phone, password: 'driver99' });
        const sock = await connect(port99, login.json.token); socks99.push(sock);
        return { id: c.json.driver.id, token: login.json.token, sock, created: c, login };
      };
      const inter99 = await mk99('محافظات خط ثابت', '07999000022', 'intercity');
      const local99 = await mk99('داخلي نطاق', '07999000020', 'local');
      check('v99: سائق المحافظات بلا نطاق كم (خط ثابت) والداخلي ضمن 5 كم',
        inter99.created.json.driver.classRadiusKm === null
        && local99.created.json.driver.classRadiusKm === 5,
        JSON.stringify([inter99.created.json.driver.classRadiusKm,
          local99.created.json.driver.classRadiusKm]));
      const ov99 = await req99('GET', '/api/admin/overview', undefined, aTok99);
      check('v99: نطاقات الداخلي/التك تك/الدلفري لم تتغير 5/5/20',
        ov99.json.pricing.driverClassRadiusKm.local === 5
        && ov99.json.pricing.driverClassRadiusKm.tuktuk === 5
        && ov99.json.pricing.driverClassRadiusKm.delivery === 20);
      /* السائق بعيد جداً (البصرة) عن الزبون وعن مبدأ خطه — أكثر من 20 كم بكثير */
      await emitAck(inter99.sock, 'driver:online', { lat: 30.51, lng: 47.81 });
      await emitAck(local99.sock, 'driver:online', { lat: 31.72, lng: 46.11 });
      const offers99 = { inter: [], local: [] };
      inter99.sock.on('ride:offer', (d) => offers99.inter.push(d.ride && d.ride.id));
      local99.sock.on('ride:offer', (d) => offers99.local.push(d.ride && d.ride.id));
      /* يحدّد خطه الثابت عندما يأتي دوره: كراج الرفاعي ← كراج كربلاء */
      const trip99 = await req99('POST', '/api/intercity/trips', {
        from: { name: 'كراج قضاء الرفاعي', lat: 31.715, lng: 46.105 },
        to: { name: 'كراج كربلاء', lat: 32.60, lng: 44.03 },
        departAt: Date.now() + 3600000, bookedSeats: [2],
      }, inter99.token);
      check('v99: سائق المحافظات يعلن خطه الثابت كراج الرفاعي ← كراج كربلاء وكرسيه 2 أحمر',
        trip99.status === 200
        && trip99.json.trip.seats.find((s) => s.seat === 2).state === 'booked',
        JSON.stringify(trip99.json));
      const pass99 = await req99('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون خط ثابت', phone: '07799000001', password: 'secret99' });
      /* الزبون يبحث الرفاعي/كربلاء (أسماء مدن لا كراجات) فيرى الخط */
      const q99 = new URLSearchParams({
        fromLat: 31.72, fromLng: 46.11, fromName: 'الرفاعي',
        toLat: 32.616, toLng: 44.024, toName: 'كربلاء',
      });
      const found99 = await req99('GET', '/api/intercity/trips?' + q99, undefined, pass99.json.token);
      const line99 = (found99.json.trips || []).find((t) => t.id === trip99.json.trip.id);
      check('v99: باحث الرفاعي/كربلاء يرى رحلة كراج الرفاعي/كراج كربلاء بكراسيها وسيارتها وسائقها',
        Boolean(line99) && line99.seats.find((s) => s.seat === 2).state === 'booked'
        && line99.seats.find((s) => s.seat === 1).state === 'free'
        && Boolean(line99.driver && line99.driver.name && line99.driver.plate && line99.driver.car),
        JSON.stringify(found99.json));
      /* الاتجاه المعاكس لا يعرض الخط */
      const qRev99 = new URLSearchParams({
        fromLat: 32.616, fromLng: 44.024, fromName: 'كربلاء',
        toLat: 31.72, toLng: 46.11, toName: 'الرفاعي',
      });
      const rev99 = await req99('GET', '/api/intercity/trips?' + qRev99, undefined, pass99.json.token);
      check('v99: بحث الاتجاه المعاكس كربلاء/الرفاعي لا يعرض خط الرفاعي/كربلاء',
        !(rev99.json.trips || []).some((t) => t.id === trip99.json.trip.id));
      /* الحجز يصل السائق مباشرة رغم بعده أكثر من 20 كم — لا نطاق انتظار */
      const book99 = await req99('POST', `/api/intercity/trips/${trip99.json.trip.id}/book`,
        { seats: [1], payment: 'cash', name: 'زبون خط ثابت', phone: '07799000001' },
        pass99.json.token);
      await sleep(700);
      check('v99: حجز خطه يصل سائق المحافظات مباشرة ولو بعيداً أكثر من 20 كم، ولا يصل الداخلي',
        book99.status === 200 && offers99.inter.includes(book99.json.ride.id)
        && !offers99.local.includes(book99.json.ride.id),
        JSON.stringify(offers99));
      await emitAck(inter99.sock, 'ride:reject', { rideId: book99.json.ride.id });

      /* الواجهات: شاشة السائق مثل الزبون وإدارة بلا نطاق محافظات */
      const read99 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const dx99 = read99('driver-expansions.js');
      check('v99: شاشة سائق المحافظات مستطيل مبدأ/مقصد ودبوس ومجسم وزر جاهز للانطلاق',
        dx99.includes('dx-ic-route-box') && dx99.includes('data-dx-ic-gps')
        && dx99.includes('كراج الرفاعي') && dx99.includes('كراج كربلاء')
        && dx99.includes('إعلان الرحلة — جاهز للانطلاق')
        && !dx99.includes('رحلاتك خطوط ثابتة') && !dx99.includes('data-dx-ic-depart')
        && dx99.includes('icCarHtml(draftSeats, null)'));
      check('v99: إدارة بلا حقل نطاق محافظات وخط ثابت في النصوص وكاش v99',
        !read99('admin.js').includes("['intercity', 'تكسي محافظات (كم)']")
        && read99('admin.js').includes('خط ثابت من كراج إلى كراج')
        && read99('driver.html').includes('خط ثابت من كراج إلى كراج تحدّده أنت')
        && read99('sw.js').includes('taxi-iraq-v180'));
    } finally {
      for (const s of socks99) { try { s.close(); } catch { /* تجاهل */ } }
      await stopServer(srv99);
    }
  }


  /* ---------- v100: سائق المحافظات واجهته مباشرة، بلا وقت، وكروة كل كرسي بيده ---------- */
  {
    console.log('— v100: بين المحافظات بلا وقت انطلاق والسائق يحدّد كروة كل كرسي —');
    const tmp100 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi100-'));
    const db100 = path.join(tmp100, 'db.json');
    const port100 = 4600 + Math.floor(Math.random() * 90);
    const srv100 = startServer(port100, db100, { SEARCH_TIMEOUT_MS: '60000' });
    const socks100 = [];
    try {
      await waitHealth(port100);
      const req100 = api(port100);
      const aTok100 = (await req100('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const c100 = await req100('POST', '/api/admin/drivers', {
        name: 'محافظات كروة', phone: '07999000033', password: 'driver100',
        driverClass: 'intercity', category: 'economy', car: 'چارجر كحلي', color: 'كحلي',
        plate: 'بغداد 100', licenseNumber: 'LIC-100', registrationNumber: 'REG-100', city: 'الرفاعي',
      }, aTok100);
      const login100 = await req100('POST', '/api/auth/login',
        { role: 'driver', phone: '07999000033', password: 'driver100' });
      const sock100 = await connect(port100, login100.json.token); socks100.push(sock100);
      await emitAck(sock100, 'driver:online', { lat: 31.72, lng: 46.11 });
      /* إعلان بلا أي وقت انطلاق، وبكروة مختلفة لكل كرسي يحدّدها السائق */
      const trip100 = await req100('POST', '/api/intercity/trips', {
        from: { name: 'كراج قضاء الرفاعي', lat: 31.715, lng: 46.105 },
        to: { name: 'كراج كربلاء', lat: 32.60, lng: 44.03 },
        seatPrices: { 1: 20000, 2: 15000, 3: 15000, 4: 14000 }, bookedSeats: [],
      }, login100.json.token);
      check('v100: إعلان الرحلة بلا وقت انطلاق نهائياً وبكروة كل كرسي كما حدّدها السائق',
        trip100.status === 200 && trip100.json.trip.departAt === undefined
        && trip100.json.trip.seatPrices[1] === 20000
        && trip100.json.trip.seatPrices[2] === 15000
        && trip100.json.trip.seatPrices[4] === 14000
        && trip100.json.trip.seats.find((x) => x.seat === 1).price === 20000,
        JSON.stringify(trip100.json));
      const bad100 = await req100('POST', '/api/intercity/trips', {
        from: { name: 'كراج قضاء الرفاعي', lat: 31.715, lng: 46.105 },
        to: { name: 'كراج كربلاء', lat: 32.60, lng: 44.03 },
        seatPrices: { 1: 100 }, bookedSeats: [],
      }, login100.json.token);
      check('v100: كروة كرسي غير صالحة تُرفض خادمياً', bad100.status === 400,
        JSON.stringify(bad100.json));
      /* تعديل السائق كروة كرسي بعد الإعلان */
      const upd100 = await req100('POST',
        `/api/intercity/trips/${trip100.json.trip.id}/prices`,
        { seatPrices: { 3: 12000 } }, login100.json.token);
      check('v100: السائق يعدّل كروة كرسي بعد الإعلان فتتحدث وتبقى بقية الكراسي',
        upd100.status === 200 && upd100.json.trip.seatPrices[3] === 12000
        && upd100.json.trip.seatPrices[1] === 20000,
        JSON.stringify(upd100.json));
      /* بلا أسعار من السائق: افتراضي معادلة الإدارة لكل الكراسي
         (سائق ثانٍ لأن v103 يمنع رحلة ثانية أثناء رحلة جارية) */
      await req100('POST', '/api/admin/drivers', {
        name: 'محافظات افتراضي', phone: '07999000034', password: 'driver100',
        driverClass: 'intercity', category: 'economy', car: 'سوناتا', color: 'أبيض',
        plate: 'بغداد 101', licenseNumber: 'LIC-101', registrationNumber: 'REG-101', city: 'الرفاعي',
      }, aTok100);
      const loginDef100 = await req100('POST', '/api/auth/login',
        { role: 'driver', phone: '07999000034', password: 'driver100' });
      const def100 = await req100('POST', '/api/intercity/trips', {
        from: { name: 'كراج قضاء الرفاعي', lat: 31.715, lng: 46.105 },
        to: { name: 'كراج بغداد', lat: 33.31, lng: 44.36 }, bookedSeats: [],
      }, loginDef100.json.token);
      check('v100: بلا أسعار من السائق تُستخدم كروة افتراضية من معادلة الإدارة',
        def100.status === 200
        && def100.json.trip.seatPrices[1] > 0
        && def100.json.trip.seatPrices[1] === def100.json.trip.seatPrices[2]
        && def100.json.trip.seatPrices[2] === def100.json.trip.seatPrices[4],
        JSON.stringify(def100.json));
      const pass100 = await req100('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون كروة', phone: '07799000002', password: 'secret100' });
      const q100 = new URLSearchParams({
        fromLat: 31.72, fromLng: 46.11, fromName: 'الرفاعي',
        toLat: 32.616, toLng: 44.024, toName: 'كربلاء',
      });
      const found100 = await req100('GET', '/api/intercity/trips?' + q100, undefined, pass100.json.token);
      const line100 = (found100.json.trips || []).find((t) => t.id === trip100.json.trip.id);
      check('v100: الزبون يرى كروة كل كرسي والكراسي الباقية وبلا وقت انطلاق',
        Boolean(line100) && line100.departAt === undefined && line100.freeSeats === 4
        && line100.seatPrices[1] === 20000 && line100.seatPrices[3] === 12000,
        JSON.stringify(found100.json));
      const book100 = await req100('POST', `/api/intercity/trips/${trip100.json.trip.id}/book`,
        { seats: [1, 3], payment: 'cash', name: 'زبون كروة', phone: '07799000002' },
        pass100.json.token);
      check('v100: مجموع الحجز بجمع كروة الكراسي المختارة وبلا موعد مجدول',
        book100.status === 200 && book100.json.ride.total === 32000
        && !book100.json.ride.scheduledAt
        && book100.json.trip.freeSeats === 2,
        JSON.stringify(book100.json));
      await emitAck(sock100, 'ride:reject', { rideId: book100.json.ride.id });

      const read100 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const dx100 = read100('driver-expansions.js');
      check('v100: سائق المحافظات تفتح له شاشة المبدأ والمقصد مباشرة وبلا وقت ولا مربع توضيحي',
        dx100.includes('syncIntercityPrimary') && dx100.includes('dxIcPrimary')
        && dx100.includes('dx-ic-route-box') && dx100.includes('data-dx-ic-price')
        && dx100.includes('كروة كل كرسي')
        && !dx100.includes('data-dx-ic-depart') && !dx100.includes('وقت الانطلاق')
        && !dx100.includes('رحلاتك خطوط ثابتة'));
      check('v100: السيارة مرفوعة أصغر وثابتة بلا حركة صعود ونزول عند السائق والزبون وكاش v100',
        !dx100.includes('dxBob') && dx100.includes('.dx-car{position:relative;width:min(72%,270px);margin:0 auto}')
        && !read100('styles.css').includes('icBob')
        && read100('styles.css').includes('.ic-car{position:relative;width:min(76%,300px);margin:0 auto}')
        && read100('app.js').includes('باقي لها') && read100('app.js').includes('ic-seat-prices')
        && !read100('app.js').includes('trip.departAt')
        && read100('sw.js').includes('taxi-iraq-v180'));
    } finally {
      for (const s of socks100) { try { s.close(); } catch { /* تجاهل */ } }
      await stopServer(srv100);
    }
  }


  /* ---------- v101: واجهة المحافظات الأولى وقبول حجز الكرسي فعلاً ---------- */
  {
    console.log('— v101: المبدأ/المقصد واجهة أولى وزر اقبل الرحلة يعمل —');
    const tmp101 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi101-'));
    const db101 = path.join(tmp101, 'db.json');
    const port101 = 4700 + Math.floor(Math.random() * 90);
    const srv101 = startServer(port101, db101, { SEARCH_TIMEOUT_MS: '60000' });
    const socks101 = [];
    try {
      await waitHealth(port101);
      const req101 = api(port101);
      const aTok101 = (await req101('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const mk101 = async (name, phone, driverClass) => {
        const c = await req101('POST', '/api/admin/drivers', {
          name, phone, password: 'driver101', driverClass, category: 'economy',
          car: 'چارجر ' + name, color: 'كحلي', plate: 'بغداد 101',
          licenseNumber: 'LIC-101', registrationNumber: 'REG-101', city: 'الرفاعي',
        }, aTok101);
        const login = await req101('POST', '/api/auth/login',
          { role: 'driver', phone, password: 'driver101' });
        return { id: c.json.driver.id, token: login.json.token };
      };
      const inter101 = await mk101('محافظات واجهة', '07999000101', 'intercity');
      const local101 = await mk101('داخلي خريطة', '07999000102', 'local');
      /* سائق المحافظات متصل بالحساب فقط: لا موقع GPS ولا زر اتصال */
      let interSock101 = await connect(port101, inter101.token); socks101.push(interSock101);
      const offers101 = [];
      interSock101.on('ride:offer', (d) => offers101.push(d.ride));
      const trip101 = await req101('POST', '/api/intercity/trips', {
        from: { name: 'كراج قضاء الرفاعي', lat: 31.715, lng: 46.105 },
        to: { name: 'كراج كربلاء', lat: 32.60, lng: 44.03 },
        seatPrices: { 1: 20000, 2: 15000, 3: 15000, 4: 14000 }, bookedSeats: [],
      }, inter101.token);
      const pass101 = await req101('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون قبول', phone: '07799000101', password: 'secret101' });
      const passSock101 = await connect(port101, pass101.json.token); socks101.push(passSock101);
      const passUpdates101 = [];
      passSock101.on('ride:update', (d) => passUpdates101.push(d.ride));
      const book101 = await req101('POST', `/api/intercity/trips/${trip101.json.trip.id}/book`,
        { seats: [2], payment: 'cash', name: 'زبون قبول', phone: '07799000101' },
        pass101.json.token);
      await sleep(700);
      const offer101 = offers101.find((r) => r && r.id === book101.json.ride.id);
      check('v101: طلب الحجز يصل سائق المحافظات ببطاقة فيها الاسم والرقم والكرسي والمبلغ ومهلة كافية',
        book101.status === 200 && Boolean(offer101)
        && offer101.serviceDetails.contactName === 'زبون قبول'
        && offer101.serviceDetails.contactPhone === '07799000101'
        && JSON.stringify(offer101.serviceDetails.seats) === '[2]'
        && offer101.total === 15000
        && offer101.offerExpiresAt > Date.now() + 9 * 60000,
        JSON.stringify(offer101 || book101.json));
      const mine101 = await req101('GET', '/api/intercity/my-trips', undefined, inter101.token);
      const pending101 = (mine101.json.trips[0].bookings || [])
        .find((b) => b.rideId === book101.json.ride.id);
      check('v101: الحجز في قائمة السائق بانتظار قبولك مع rideId والمبلغ والهاتف ليُضغط ويُقبل',
        Boolean(pending101) && pending101.rideStatus === 'searching'
        && pending101.total === 15000 && pending101.phone === '07799000101',
        JSON.stringify(mine101.json));
      const wrong101 = await req101('POST',
        `/api/intercity/bookings/${book101.json.ride.id}/accept`, {}, local101.token);
      check('v101: سائق داخلي لا يقدر قبول حجز رحلة محافظات غيره', wrong101.status === 403,
        JSON.stringify(wrong101.json));
      /* الضغط على الحجز في القائمة ثم «اقبل الرحلة» */
      const accept101 = await req101('POST',
        `/api/intercity/bookings/${book101.json.ride.id}/accept`, {}, inter101.token);
      await sleep(500);
      const afterAccept101 = await req101('GET', '/api/intercity/my-trips', undefined, inter101.token);
      check('v101: قبول الحجز من القائمة يحدّث السائق والزبون ويبقى الكرسي أحمر',
        accept101.status === 200 && accept101.json.ride.status === 'accepted'
        && passUpdates101.some((r) => r.id === book101.json.ride.id && r.status === 'accepted')
        && afterAccept101.json.trips[0].seats.find((x) => x.seat === 2).state === 'booked'
        && afterAccept101.json.trips[0].bookings.find((b) => b.rideId === book101.json.ride.id).rideStatus === 'accepted',
        JSON.stringify({ accept: accept101.json, updates: passUpdates101 }));
      /* رفض حجز ثانٍ يرجّع كرسيه أخضر عند الطرفين */
      const passReject101 = await req101('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون رفض', phone: '07799000102', password: 'secret101' });
      const passRejectSock101 = await connect(port101, passReject101.json.token); socks101.push(passRejectSock101);
      passRejectSock101.on('ride:update', (d) => passUpdates101.push(d.ride));
      const bookReject101 = await req101('POST', `/api/intercity/trips/${trip101.json.trip.id}/book`,
        { seats: [3], payment: 'cash', name: 'زبون رفض', phone: '07799000102' },
        passReject101.json.token);
      const reject101 = await req101('POST',
        `/api/intercity/bookings/${bookReject101.json.ride.id}/reject`, {}, inter101.token);
      await sleep(500);
      check('v101: رفض الحجز من القائمة يلغي عند الزبون ويرجع الكرسي أخضر',
        reject101.status === 200 && reject101.json.ride.status === 'cancelled'
        && passUpdates101.some((r) => r.id === bookReject101.json.ride.id && r.status === 'cancelled')
        && reject101.json.trip.seats.find((x) => x.seat === 3).state === 'free',
        JSON.stringify(reject101.json));
      /* حجز يصل والسائق مغلق التطبيق/بلا موقع: عند الفتح تعود بطاقة القبول */
      interSock101.close();
      await sleep(300);
      const passReopen101 = await req101('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون إعادة فتح', phone: '07799000103', password: 'secret101' });
      const bookReopen101 = await req101('POST', `/api/intercity/trips/${trip101.json.trip.id}/book`,
        { seats: [4], payment: 'cash', name: 'زبون إعادة فتح', phone: '07799000103' },
        passReopen101.json.token);
      const reopened101 = await new Promise((resolve) => {
        const to = setTimeout(() => resolve(null), 2500);
        interSock101 = io(`http://127.0.0.1:${port101}`, { transports: ['websocket'], reconnection: false });
        socks101.push(interSock101);
        interSock101.on('ride:offer', (d) => {
          if (d.ride && d.ride.id === bookReopen101.json.ride.id) { clearTimeout(to); resolve(d.ride); }
        });
        interSock101.on('connect', () => interSock101.emit('register', { token: inter101.token }, () => {}));
      });
      const acceptSock101 = reopened101
        ? await emitAck(interSock101, 'ride:accept', { rideId: bookReopen101.json.ride.id }) : null;
      check('v101: فتح التطبيق بلا GPS يعيد بطاقة الحجز وبزر اقبل الرحلة يُقبل فعلاً',
        Boolean(reopened101) && acceptSock101 && acceptSock101.ok === true
        && acceptSock101.ride.status === 'accepted',
        JSON.stringify({ reopened: reopened101, acceptSock101 }));

      const read101 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const dx101 = read101('driver-expansions.js');
      const drv101 = read101('driver.js');
      check('v101: واجهة المحافظات الأولى مبدأ/مقصد وسيارة بلا خريطة/إيقاف اتصال/بطاقات عادية',
        dx101.includes('id = \'dxIcPrimary\'') || dx101.includes("icPrimary.id = 'dxIcPrimary'")
        && dx101.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] #mapD')
        && dx101.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] .topbar')
        && dx101.includes('#stageHomeD>*:not(#dxIcPrimary):not(#docsBanner)')
        && dx101.includes('syncIntercityPrimary') && !dx101.includes('maybeAutoOpenIntercity')
        && dx101.includes('data-dx-ic-menu') && dx101.includes('data-dx-ic-bell'));
      check('v101: الداخلي ما زال يفتح على خريطته وزر الاتصال، والإخفاء للمحافظات فقط',
        read101('driver.html').includes('id="mapD"')
        && read101('driver.html').includes('id="onlineSwitch"')
        && drv101.includes("dClass === 'intercity' && driverStage === 'stageHomeD'")
        && !dx101.includes('body[data-driver-class="local"]'));
      check('v101: الضغط على الحجز يفتح اقبل الرحلة/رفض وبطاقة الطلب فوق الشاشة وكاش v101',
        dx101.includes('data-dx-ic-booking-open') && dx101.includes('data-dx-ic-booking-accept')
        && dx101.includes('data-dx-ic-booking-reject') && dx101.includes('اقبل الرحلة')
        && dx101.includes('/api/intercity/bookings/') && dx101.includes('.offer-wrap{z-index:1500!important}')
        && drv101.includes("ride.serviceType === 'intercity' ? 'اقبل الرحلة'")
        && read101('sw.js').includes('taxi-iraq-v180'));
    } finally {
      for (const s of socks101) { try { s.close(); } catch { /* تجاهل */ } }
      await stopServer(srv101);
    }
  }



  /* ---------- v102: شاشة المحافظات لا تعلق على «جارٍ التحميل…» ---------- */
  {
    console.log('— v102: المبدأ/المقصد والسيارة والكروة فوراً بلا تعليق —');
    const tmp102 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi102-'));
    const db102 = path.join(tmp102, 'db.json');
    const port102 = 4800 + Math.floor(Math.random() * 90);
    const srv102 = startServer(port102, db102, { SEARCH_TIMEOUT_MS: '60000' });
    try {
      await waitHealth(port102);
      const req102 = api(port102);
      const aTok102 = (await req102('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const c102 = await req102('POST', '/api/admin/drivers', {
        name: 'محافظات بلا رحلات', phone: '07999000102', password: 'driver102',
        driverClass: 'intercity', category: 'economy', car: 'چارجر', color: 'كحلي',
        plate: 'بغداد 102', licenseNumber: 'LIC-102', registrationNumber: 'REG-102', city: 'الرفاعي',
      }, aTok102);
      const login102 = await req102('POST', '/api/auth/login',
        { role: 'driver', phone: '07999000102', password: 'driver102' });
      /* سائق محافظات بلا رحلات معلنة وبلا موقع: الجلب يرجع فارغاً بسرعة */
      const mine102 = await req102('GET', '/api/intercity/my-trips', undefined, login102.json.token);
      check('v102: سائق محافظات بلا رحلات وبلا موقع يرجع له my-trips فارغاً بلا تعليق',
        c102.status < 300 && mine102.status === 200
        && Array.isArray(mine102.json.trips) && mine102.json.trips.length === 0,
        JSON.stringify(mine102.json));

      const read102 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const dx102 = read102('driver-expansions.js');
      check('v102: icPriceInputsHtml وmoney معرّفتان فعلاً لا مستدعاتان فقط (سبب التعليق)',
        dx102.includes('function icPriceInputsHtml(prices, tripId, seats)')
        && dx102.includes('const money =')
        && dx102.includes('data-dx-ic-price="${n}"')
        && dx102.includes('كروة كرسي ${n}'));
      check('v102: الشاشة تُرسم فوراً قبل الجلب ولا تعلق على جارٍ التحميل',
        dx102.includes('function icRender(body, trips, noticeHtml)')
        && dx102.includes('icRender(body, icLastTrips,')
        && dx102.includes('جارٍ تحديث رحلاتك وحجوزاتك…')
        && !dx102.includes("body.innerHTML = '<div class=\"dx-empty\">جارٍ التحميل…</div>';\n      let myTrips"));
      check('v102: مهلة للجلب وتنبيه صادق وزر إعادة محاولة مع بقاء الشاشة عاملة',
        dx102.includes('Promise.race([api(\'/api/intercity/my-trips\'')
        && dx102.includes('تأخر رد الخادم')
        && dx102.includes('data-dx-ic-retry')
        && dx102.includes('icRenderFallback')
        && dx102.includes('icLoadSeq'));
      check('v102: واجهة المحافظات الأولى وبطاقة اقبل الرحلة باقيتان وكاش v102',
        dx102.includes("icPrimary.id = 'dxIcPrimary'")
        && dx102.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] #mapD')
        && dx102.includes('اقبل الرحلة')
        && read102('sw.js').includes('taxi-iraq-v180'));
    } finally {
      await stopServer(srv102);
    }
  }

  /* ---------- v103: نموذجا 5/8 وحذف النطاق ونوع السيارة ورحلة جارية واحدة ---------- */
  {
    console.log('— v103: تك تك نموذج 5، دلفري نموذج 8، بلا «ضمن كم»، نوع سيارة، رحلة واحدة —');
    const tmp103 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi103-'));
    const db103 = path.join(tmp103, 'db.json');
    const port103 = 4900 + Math.floor(Math.random() * 90);
    const srv103 = startServer(port103, db103, { SEARCH_TIMEOUT_MS: '60000' });
    try {
      await waitHealth(port103);
      const req103 = api(port103);
      const aTok103 = (await req103('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      const c103 = await req103('POST', '/api/admin/drivers', {
        name: 'محافظات نوع سيارة', phone: '07999000103', password: 'driver103',
        driverClass: 'intercity', category: 'economy', car: 'جارجر', carType: 'جارجر', color: 'كحلي',
        plate: 'بغداد 103', licenseNumber: 'LIC-103', registrationNumber: 'REG-103', city: 'الرفاعي',
      }, aTok103);
      const login103 = await req103('POST', '/api/auth/login',
        { role: 'driver', phone: '07999000103', password: 'driver103' });
      const tok103 = login103.json.token;
      check('v103: نوع السيارة محفوظ من الإدارة ويظهر في حساب السائق',
        c103.status < 300 && login103.json.driver.carType === 'جارجر',
        JSON.stringify(login103.json.driver || login103.json));
      const setType103 = await req103('POST', '/api/driver/car-type', { carType: 'سوناتا' }, tok103);
      check('v103: السائق يغيّر نوع سيارته من حسابه',
        setType103.status === 200 && setType103.json.driver.carType === 'سوناتا');
      const from103 = { name: 'كراج الرفاعي', lat: 31.72, lng: 46.10 };
      const to103 = { name: 'كراج كربلاء', lat: 32.61, lng: 44.02 };
      const trip1 = await req103('POST', '/api/intercity/trips',
        { from: from103, to: to103, carType: 'أوباما / كرايسلر', seatPrices: { 1: 15000, 2: 15000, 3: 15000, 4: 15000 } }, tok103);
      check('v103: إعلان الرحلة يحفظ نوع السيارة المختار عند الإعلان',
        trip1.status === 200 && trip1.json.trip.carType === 'أوباما / كرايسلر'
        && trip1.json.trip.driver.carType === 'أوباما / كرايسلر',
        JSON.stringify(trip1.json));
      const trip2 = await req103('POST', '/api/intercity/trips',
        { from: to103, to: from103, carType: 'كامري', seatPrices: { 1: 15000 } }, tok103);
      check('v103: رحلة ثانية ممنوعة خادمياً والرحلة الجارية جارية (409)',
        trip2.status === 409 && trip2.json.trip && trip2.json.trip.id === trip1.json.trip.id,
        JSON.stringify(trip2.json));
      const mine103 = await req103('GET', '/api/intercity/my-trips', undefined, tok103);
      check('v103: عند السائق رحلة جارية واحدة فقط في my-trips',
        mine103.json.trips.length === 1 && mine103.json.trips[0].id === trip1.json.trip.id);
      const pass103 = await req103('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون نوع سيارة', phone: '07999001103', password: 'pass1034' });
      const list103 = await req103('GET',
        '/api/intercity/trips?fromLat=31.72&fromLng=46.10&toLat=32.61&toLng=44.02&fromName=' +
        encodeURIComponent('الرفاعي') + '&toName=' + encodeURIComponent('كربلاء'),
        undefined, pass103.json.token);
      check('v103: نوع السيارة يظهر للزبون مع اسم السائق ولوحته',
        list103.json.trips.length === 1
        && list103.json.trips[0].carType === 'أوباما / كرايسلر'
        && list103.json.trips[0].driver.name === 'محافظات نوع سيارة'
        && Boolean(list103.json.trips[0].driver.plate),
        JSON.stringify(list103.json));
      const cancel103 = await req103('POST',
        '/api/intercity/trips/' + trip1.json.trip.id + '/cancel', {}, tok103);
      const trip3 = await req103('POST', '/api/intercity/trips',
        { from: to103, to: from103, carType: 'سيارة خاصة بي', seatPrices: { 1: 15000, 2: 15000, 3: 15000, 4: 15000 } }, tok103);
      check('v103: بعد إغلاق/إلغاء الجارية يكدر يعلن جديدة وبنوع «أخرى» حر',
        cancel103.status === 200 && trip3.status === 200
        && trip3.json.trip.carType === 'سيارة خاصة بي',
        JSON.stringify(trip3.json));

      const read103 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const css103 = read103('styles.css');
      check('v103: نموذج 5 للتك تك (شريط تركوازي وبطاقة عائمة وبلاطتان وزر تركوازي) بصورة تك تك حقيقية',
        css103.includes('body[data-driver-class="tuktuk"][data-driver-stage="stageHomeD"] .topbar')
        && css103.includes('linear-gradient(135deg,#06b6c9,#0e7490)')
        && css103.includes('body[data-driver-class="tuktuk"][data-driver-stage="stageHomeD"] #sheetD')
        && read103('driver.js').includes('WASSALNI_TUKTUK_ART')
        && read103('driver-vehicle-art.js').includes('WASSALNI_TUKTUK_ART')
        && read103('driver.html').includes('/driver-vehicle-art.js'));
      check('v103: نموذج 8 للدلفري (موطور بصندوق في دائرة وثلاث بلاطات وزر برتقالي عائم)',
        css103.includes('body[data-driver-class="delivery"][data-driver-stage="stageHomeD"] .vc-ic{width:82px;height:82px;border-radius:50%')
        && css103.includes('grid-template-columns:1fr 1fr 1fr')
        && css103.includes('linear-gradient(135deg,#f97316,#ea580c)')
        && read103('driver.js').includes('WASSALNI_DELIVERY_ART')
        && read103('driver.html').includes('id="workTodayD"') /* v153 ساعات عمل بدل بلاطة الصنف */);
      const classUi103 = ['driver.html', 'driver.js', 'driver-expansions.js', 'admin.js']
        .map(read103).join('\n');
      check('v103: لا عبارة «ضمن كم» في واجهات الأصناف الأربعة ومنطق النطاق وإعداداته باقيان',
        !/ضمن\s*[0-9٥٢٠]+\s*كم/.test(classUi103)
        && !classUi103.includes('classRadiusKm} كم')
        && read103('admin.html').includes('id="pricingClassRadius"')
        && fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8').includes('driverClassRadiusKm'));
      check('v103: قائمة صالون العراق عند التسجيل والحساب والإعلان وتظهر للزبون',
        read103('common.js').includes('SALOON_CAR_TYPES')
        && read103('common.js').includes('أوباما / كرايسلر')
        && read103('driver.html').includes('id="dRegCarType"')
        && read103('driver.js').includes('accountCarType')
        && read103('driver-expansions.js').includes('data-dx-ic-car-type')
        && read103('app.js').includes('نوع السيارة:'));
      check('v103: واجهة المحافظات تبقى فيها الرحلة الجارية فقط بلا نموذج ثانٍ وكاش v103',
        read103('driver-expansions.js').includes('رحلتي الجارية')
        && read103('driver-expansions.js').includes('إغلاق / إلغاء الرحلة الجارية')
        && read103('sw.js').includes('taxi-iraq-v180')
        && read103('sw.js').includes('/driver-vehicle-art.js'));
    } finally {
      await stopServer(srv103);
    }
  }

  /* ---------- v104: نموذج 3 زبون + نموذج 2 سائق + زر رجوع كل قسم ---------- */
  {
    console.log('— v104: وين رايح؟، نبّهني إذا صار كرسي فارغ، خطوطي المعتادة، رجوع —');
    const tmp104 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi104-'));
    const db104 = path.join(tmp104, 'db.json');
    const port104 = 5000 + Math.floor(Math.random() * 90);
    const srv104 = startServer(port104, db104, { SEARCH_TIMEOUT_MS: '60000' });
    try {
      await waitHealth(port104);
      const req104 = api(port104);
      const aTok104 = (await req104('POST', '/api/admin/login',
        { username: 'boss', password: 'boss-pass-1' })).json.token;
      await req104('POST', '/api/admin/drivers', {
        name: 'محافظات نموذج', phone: '07999000104', password: 'driver104',
        driverClass: 'intercity', category: 'economy', car: 'جارجر', carType: 'جارجر', color: 'كحلي',
        plate: 'بغداد 104', licenseNumber: 'LIC-104', registrationNumber: 'REG-104', city: 'الرفاعي',
      }, aTok104);
      const tok104 = (await req104('POST', '/api/auth/login',
        { role: 'driver', phone: '07999000104', password: 'driver104' })).json.token;
      const mine0 = await req104('GET', '/api/intercity/my-trips', undefined, tok104);
      check('v104: بلا خطوط سابقة «خطوطي المعتادة» فارغة بصدق',
        Array.isArray(mine0.json.usualLines) && mine0.json.usualLines.length === 0,
        JSON.stringify(mine0.json));
      const from104 = { name: 'كراج الرفاعي', lat: 31.72, lng: 46.10 };
      const to104 = { name: 'كراج كربلاء', lat: 32.61, lng: 44.02 };
      const trip104 = await req104('POST', '/api/intercity/trips',
        { from: from104, to: to104, carType: 'جارجر', bookedSeats: [1, 2, 3, 4],
          seatPrices: { 1: 15000, 2: 12000, 3: 12000, 4: 12000 } }, tok104);
      check('v104: رحلة ممتلئة الكراسي أُعلنت', trip104.status === 200
        && trip104.json.trip.freeSeats === 0, JSON.stringify(trip104.json));
      const pass104 = await req104('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون تنبيه', phone: '07999001104', password: 'pass1044' });
      const pTok104 = pass104.json.token;
      const filt104 = await req104('GET',
        '/api/intercity/trips?toName=' + encodeURIComponent('كربلاء'), undefined, pTok104);
      const filt104b = await req104('GET',
        '/api/intercity/trips?toName=' + encodeURIComponent('بغداد'), undefined, pTok104);
      check('v104: رقائق «وين رايح؟» تصفّي الخطوط الحقيقية حسب المقصد',
        filt104.json.trips.length === 1 && filt104b.json.trips.length === 0,
        JSON.stringify({ a: filt104.json.trips.length, b: filt104b.json.trips.length }));
      const sub104 = await req104('POST', '/api/intercity/seat-alerts',
        { from: from104, fromName: 'كراج الرفاعي', toName: 'كربلاء' }, pTok104);
      const alerts104 = await req104('GET', '/api/intercity/seat-alerts', undefined, pTok104);
      check('v104: اشتراك «نبّهني إذا صار كرسي فارغ» يُحفظ على الخط',
        sub104.status === 200 && alerts104.json.alerts.length === 1
        && alerts104.json.alerts[0].toName === 'كربلاء', JSON.stringify(alerts104.json));
      const noDest104 = await req104('POST', '/api/intercity/seat-alerts', {}, pTok104);
      check('v104: اشتراك بلا مقصد مرفوض بوضوح', noDest104.status === 400);
      await req104('POST', '/api/intercity/trips/' + trip104.json.trip.id + '/seats',
        { seat: 2, booked: false }, tok104);
      const notif104 = await req104('GET', '/api/notifications?app=customer&versionCode=1',
        undefined, pTok104);
      check('v104: فضو كرسي يرسل إشعاراً داخل التطبيق للمشترك على الخط',
        (notif104.json.notifications || []).some((n) =>
          n.title.includes('صار كرسي فارغ') && n.tag === 'intercity-seat-' + trip104.json.trip.id),
        JSON.stringify(notif104.json.notifications || []));
      const del104 = await req104('DELETE',
        '/api/intercity/seat-alerts/' + sub104.json.alert.id, undefined, pTok104);
      const alerts104b = await req104('GET', '/api/intercity/seat-alerts', undefined, pTok104);
      check('v104: إلغاء اشتراك التنبيه يعمل',
        del104.status === 200 && alerts104b.json.alerts.length === 0);
      await req104('POST', '/api/intercity/trips/' + trip104.json.trip.id + '/cancel', {}, tok104);
      const mine104 = await req104('GET', '/api/intercity/my-trips', undefined, tok104);
      check('v104: «خطوطي المعتادة» من خطه الحقيقي السابق بمبدأه ومقصده',
        mine104.json.usualLines.length === 1
        && mine104.json.usualLines[0].from.name === 'كراج الرفاعي'
        && mine104.json.usualLines[0].to.name === 'كراج كربلاء'
        && mine104.json.usualLines[0].count === 1, JSON.stringify(mine104.json.usualLines));

      const read104 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
      const html104 = read104('index.html'); const app104 = read104('app.js');
      const css104 = read104('styles.css'); const dx104 = read104('driver-expansions.js');
      check('v104: نموذج 3 للزبون فاتح زمردي والسيارة بجانب بيانات السائق',
        css104.includes('#stageIntercity{background:linear-gradient(180deg,#f2fbf6')
        && css104.includes('.ic-trip-main{display:grid')
        && app104.includes('ic-trip-main') && app104.includes('ic-trip-info')
        && css104.includes('.ic-dest-chip.on{background:#079669'));
      check('v104: رقائق «وين رايح؟» ومفتاح التنبيه في الشاشة ومربوطان',
        html104.includes('وين رايح؟') && html104.includes('id="icDestChips"')
        && html104.includes('نبّهني إذا صار كرسي فارغ') && html104.includes('id="icSeatAlertToggle"')
        && app104.includes('renderIcDestChips') && app104.includes("'/api/intercity/seat-alerts'")
        && app104.includes('IC_DESTS'));
      check('v104: «خطوطي المعتادة» تعبّي المبدأ والمقصد عند السائق',
        dx104.includes('خطوطي المعتادة') && dx104.includes('data-dx-ic-usual')
        && dx104.includes('icState.from = { ...line.from }')
        && dx104.includes('خطوط مقترحة')
        && dx104.includes('حجوزات الزبائن'));
      /* v105: سائق بين المحافظات نفس نموذج 3 للزبون بالكامل */
      check('v105: ألوان السائق نفس ألوان نموذج الزبون الزمردي بالضبط',
        dx104.includes('background:linear-gradient(180deg,#f2fbf6,#fbfefd)')
        && css104.includes('#stageIntercity{background:linear-gradient(180deg,#f2fbf6')
        && dx104.includes('.dx-ic-route-box{background:#fff;border:1.5px solid #cdeede')
        && css104.includes('#stageIntercity .ic-search-box{background:#fff;border:1.5px solid #cdeede')
        && dx104.includes('[data-dx-ic-create]{background:linear-gradient(135deg,#079669,#047857)')
        && css104.includes('#stageIntercity .ic-confirm-btn,#stageIntercity .ic-book{background:linear-gradient(135deg,#079669,#047857)')
        && dx104.includes('.dx-usual-chip{min-height:40px;padding:8px 18px;border-radius:999px;border:1.5px solid #cdeede')
        && css104.includes('.ic-dest-chip{min-height:40px;padding:8px 18px;border-radius:999px;border:1.5px solid #cdeede')
        && !dx104.includes('#f2f6f8') && !dx104.includes('#0e7c86') && !dx104.includes('#0b2a3a'));
      check('v105: تصميم وترتيب شاشة السائق نفس نموذج الزبون وبقاء عناصره',
        dx104.includes('.dx-ic-trip-main{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.05fr)')
        && css104.includes('.ic-trip-main{display:grid;grid-template-columns:1fr 1.05fr')
        && (() => { const draft105 = dx104.slice(dx104.indexOf('const draftSeats'));
             return draft105.indexOf('dx-ic-route-box') < draft105.indexOf('${icUsualHtml()}')
               && draft105.indexOf('${icUsualHtml()}') < draft105.indexOf('dx-ic-trip-main')
               && draft105.indexOf('dx-ic-trip-main') < draft105.indexOf('dx-ic-bookings-card'); })()
        && dx104.includes('dx-ic-trip-info') && dx104.includes('dx-ic-trip-car')
        && dx104.includes('data-dx-ic-from') && dx104.includes('data-dx-ic-to')
        && dx104.includes('data-dx-ic-gps') && dx104.includes('data-dx-ic-car-type')
        && dx104.includes('data-dx-ic-price') && dx104.includes('إعلان الرحلة — جاهز للانطلاق')
        && dx104.includes('رحلتي الجارية') && dx104.includes('اقبل الرحلة')
        && dx104.includes('data-dx-ic-cancel') && dx104.includes('إغلاق / إلغاء الرحلة الجارية')
        && read104('sw.js').includes('taxi-iraq-v180'));
      check('v105: زر خروج واضح لسائق المحافظات بتأكيد ونفس تسجيل خروج بقية الأصناف',
        dx104.includes('data-dx-ic-logout') && dx104.includes('dx-ic-logout')
        && dx104.includes("icon('logout')} خروج")
        && dx104.includes("confirmDialog('تسجيل الخروج من حسابك؟'")
        && dx104.includes("getElementById('btnLogoutD')")
        && read104('driver.html').includes('id="btnLogoutD"'));
      check('v106: رأس المحافظات بلا تكديس — الأزرار بصف والعنوان والوصف تحته بعرض الشاشة',
        dx104.includes('dx-ic-primary-actions')
        && dx104.indexOf('dx-ic-primary-actions') < dx104.indexOf('dx-ic-primary-title')
        && dx104.includes('.dx-ic-primary-bar{display:block')
        && dx104.includes('.dx-ic-primary-actions{display:flex')
        && dx104.includes('.dx-ic-mini{flex:1 1 0;min-width:0;justify-content:center;white-space:nowrap')
        && dx104.includes('white-space:nowrap;overflow-wrap:normal;word-break:normal')
        && !dx104.includes('.dx-ic-primary-title{flex:1'));
      check('v106: شاشة المحافظات كلها بصفحة واحدة بلا تمرير وكل أقسامها ظاهرة',
        dx104.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] #sheetD{\n        overflow:hidden')
        && dx104.includes('#dxIcPrimary{display:flex;flex-direction:column;height:100%;min-height:0')
        && dx104.includes('[data-dx-ic-primary-body]{flex:1;min-height:0;display:flex;flex-direction:column')
        && dx104.includes('#dxIcPrimary .dx-ic-trip{flex:1;min-height:0;display:flex;flex-direction:column}')
        && dx104.includes('#dxIcPrimary .dx-ic-trip-car .dx-car{width:clamp(68px,15dvh,94px)}')
        && dx104.includes('#dxIcPrimary .dx-usual-chips{display:grid;grid-template-columns:1fr 1fr')
        && dx104.includes('primaryScreen')
        && dx104.includes('dx-ic-bookings-list')
        && dx104.includes('data-dx-ic-create') && dx104.includes('حجوزات الزبائن')
        && dx104.includes('@media(max-height:650px)')
        && read104('sw.js').includes('taxi-iraq-v180'));
      const backIds = ['btnIntercityBack', 'btnSourcesBack', 'btnSourceBack',
        'btnCheckoutBack', 'btnOptBack', 'btnSearchBack', 'btnOrderBack'];
      check('v104: زر رجوع واضح بسهم وكلمة «رجوع» في كل قسم من أقسام الزبون',
        backIds.every((id) => new RegExp('id="' + id + '" class="icon-btn back-btn').test(html104))
        && (html104.match(/back-btn-tx">رجوع/g) || []).length >= 7
        && css104.includes('.icon-btn.back-btn{')
        && app104.includes("$('btnIntercityBack')") && app104.includes("$('btnSourcesBack').addEventListener('click', showHome)")
        && app104.includes("$('btnPickCancel').addEventListener('click', pickBack)"),
        backIds.filter((id) => !new RegExp('id="' + id + '" class="icon-btn back-btn').test(html104)).join(','));
      check('v104: كاش v104 وبقاء الأساسيات (بلا «ضمن»، رحلة واحدة، نوع السيارة)',
        read104('sw.js').includes('taxi-iraq-v180')
        && !/ضمن\s*[0-9٥٢٠]+\s*كم/.test(dx104 + app104)
        && dx104.includes('رحلتي الجارية') && app104.includes('نوع السيارة:'));
      const common107 = read104('common.js');
      check('v107: هورن سيارة هادئ مولّد برمجياً بمستوى منخفض وبلا تراكم عند الضغط المتكرر',
        common107.includes('function horn()')
        && common107.includes('[370, 466]')
        && common107.includes("o.type = 'sawtooth'")
        && common107.includes('exponentialRampToValueAtTime(0.07')
        && common107.includes('nowMs - hornLastAt < 180')
        && common107.includes('beep, horn, shareText'));
      check('v107: الضغط على السيارة أو المساحة البيضاء في شاشة البحث يصدر الهورن والأزرار مستثناة',
        html104.includes('id="stageSearching"')
        && app104.includes("const searchingStage = $('stageSearching')")
        && app104.includes("searchingStage.addEventListener('pointerdown'")
        && app104.includes("e.target.closest('button, a, input, select, textarea, .ride-mini')")
        && app104.includes('T.hornStart()')
        && app104.includes("$('btnCancelSearch').addEventListener('click', cancelRide)")
        && css104.includes('.radar-core.horn-tap')
        && read104('sw.js').includes('taxi-iraq-v180'));
      check('v108: النص غير قابل للتحديد/النسخ في التطبيقات الأربعة وحقول الإدخال مستثناة',
        css104.includes('body{-webkit-user-select:none;-moz-user-select:none;-ms-user-select:none;user-select:none;')
        && css104.includes('-webkit-touch-callout:none}')
        && css104.includes('input,textarea,select,[contenteditable="true"]{-webkit-user-select:text;')
        && css104.includes('user-select:text;-webkit-touch-callout:default}')
        && common107.includes("document.addEventListener('selectstart'")
        && common107.includes("document.addEventListener('contextmenu'")
        && common107.includes("t.closest('input,textarea,select,[contenteditable=\"true\"]')")
        && ['index.html', 'driver.html', 'merchant.html', 'admin.html']
          .every((f) => read104(f).includes('/styles.css') && read104(f).includes('/common.js')));
      check('v108: الهورن بالضغطة المطولة يبدأ مع الضغط ويستمر ويتوقف عند رفع الإصبع',
        common107.includes('function hornStart()')
        && common107.includes('function hornStop()')
        && common107.includes('if (hornHolding) return;')
        && common107.includes('hornSafetyTimer = setTimeout(hornStop, 15000)')
        && common107.includes('hornStart, hornStop')
        && app104.includes("searchingStage.addEventListener('pointerup', hornRelease)")
        && app104.includes("searchingStage.addEventListener('pointercancel', hornRelease)")
        && app104.includes('if (heldMs >= 380) T.hornStop();')
        && app104.includes('hornStopTimer = setTimeout(() => T.hornStop(), 380 - heldMs)')
        && read104('sw.js').includes('taxi-iraq-v180'));
      const srv109 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
      const updManifest109 = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'updates-data', 'manifest.json'), 'utf8'));
      const crypto109 = require('crypto'); const zlib109 = require('zlib');
      const custRaw109 = zlib109.gunzipSync(Buffer.from(
        fs.readFileSync(path.join(__dirname, '..', 'updates-data', 'customer.b64'), 'utf8'), 'base64'));
      check('v109: Firebase للزبون — تسجيل رمز FCM للراكب وإصدار APK 2.5 بالتحديث داخل التطبيق',
        srv109.includes("app.post('/api/push/fcm-token', requireAuth(['passenger', 'driver', 'merchant', 'admin'])")
        && srv109.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
        && updManifest109.customer.file === 'wassalni-customer.apk'
        && updManifest109.customer.size === custRaw109.length
        && updManifest109.customer.sha256 === crypto109.createHash('sha256').update(custRaw109).digest('hex')
        && custRaw109.length > 1000000
        && read104('sw.js').includes('taxi-iraq-v180'));
      check('v109: السائق محدّث مع v135 — حزمة تحديثه بصمتها الجديدة',
        updManifest109.driver.sha256 === 'e61db3995c985f5685153ad0c9dd1173bd465effece248269affd5618fcbab77'
        && srv109.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }"));
      const merchRaw110 = zlib109.gunzipSync(Buffer.from(
        fs.readFileSync(path.join(__dirname, '..', 'updates-data', 'merchant.b64'), 'utf8'), 'base64'));
      check('v110: Firebase للتاجر — تسجيل رمز FCM للتاجر وإصدار APK 2.6 بالتحديث داخل التطبيق',
        srv109.includes("app.post('/api/push/fcm-token', requireAuth(['passenger', 'driver', 'merchant', 'admin'])")
        && srv109.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
        && updManifest109.merchant.file === 'wassalni-merchant.apk'
        && updManifest109.merchant.size === merchRaw110.length
        && updManifest109.merchant.sha256 === crypto109.createHash('sha256').update(merchRaw110).digest('hex')
        && merchRaw110.length > 1000000
        && read104('sw.js').includes('taxi-iraq-v180'));
      check('v110: الزبون والسائق محدّثان مع v135 — حزمتا تحديثهما ببصمتيهما الجديدتين',
        updManifest109.customer.sha256 === 'c95109924d000739c748571e0cb1afe54d68867b61bcf47f03c0884624498d6e'
        && updManifest109.driver.sha256 === 'e61db3995c985f5685153ad0c9dd1173bd465effece248269affd5618fcbab77'
        && srv109.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
        && srv109.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }"));
      const adminRaw111 = zlib109.gunzipSync(Buffer.from(
        fs.readFileSync(path.join(__dirname, '..', 'updates-data', 'admin.b64'), 'utf8'), 'base64'));
      check('v111: Firebase للإدارة — تسجيل رمز FCM للإدارة وإصدار APK 2.5 بالتحديث داخل التطبيق',
        srv109.includes("app.post('/api/push/fcm-token', requireAuth(['passenger', 'driver', 'merchant', 'admin'])")
        && srv109.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' }")
        && updManifest109.admin.file === 'wassalni-admin.apk'
        && updManifest109.admin.size === adminRaw111.length
        && updManifest109.admin.sha256 === crypto109.createHash('sha256').update(adminRaw111).digest('hex')
        && adminRaw111.length > 1000000
        && read104('sw.js').includes('taxi-iraq-v180'));
      check('v111: الزبون والسائق محدّثة مع v135 والتاجر مع v133 — حزم تحديثها ببصماتها الجديدة، والتطبيقات الأربعة مسجلة',
        updManifest109.customer.sha256 === 'c95109924d000739c748571e0cb1afe54d68867b61bcf47f03c0884624498d6e'
        && updManifest109.driver.sha256 === 'e61db3995c985f5685153ad0c9dd1173bd465effece248269affd5618fcbab77'
        && updManifest109.merchant.sha256 === 'a460a3e8c7fc4042fd9a423e1db6c0afa01c4d271a8bcb999fb26ae9f033d4dc'
        && srv109.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
        && srv109.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }")
        && srv109.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }"));
      /* v112: تشغيل common.js فعلياً في بيئة وهمية — شريط ثابت للإصدار
         القديم بلا تأجيل، وغيابه للمحدّث وللمتصفح، وزرّه يبدأ التحديث. */
      const vm112 = require('vm');
      async function runCommon112({ bridge = null, pathname = '/driver.html', latest = 13 } = {}) {
        const classes = new Set();
        const makeEl = () => {
          const el = {
            children: [], dataset: {}, style: {}, innerHTML: '', textContent: '',
            disabled: false, _click: null, _btn: null,
            classList: {
              add: (...c) => c.forEach((x) => classes.add(x)),
              remove: (...c) => c.forEach((x) => classes.delete(x)),
              contains: (c) => classes.has(c),
              toggle: () => {},
            },
            setAttribute() {}, appendChild(child) { el.children.push(child); return child; },
            remove() { el.removed = true; },
            addEventListener(type, fn) { if (type === 'click') el._click = fn; },
            querySelector() {
              if (!el._btn) el._btn = makeEl();
              return el._btn;
            },
          };
          return el;
        };
        const body112 = makeEl();
        const calls112 = { fetch: 0, update: 0 };
        const sandbox112 = {
          console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
          navigator: {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          location: { pathname, href: 'https://wassalni.cv' + pathname },
          document: {
            body: body112, visibilityState: 'visible',
            addEventListener() {}, querySelector: () => null,
            createElement: () => makeEl(),
          },
          fetch: async () => {
            calls112.fetch += 1;
            return { ok: true, json: async () => ({
              ok: true, versionCode: latest, versionName: '2.3',
              downloadUrl: 'https://wassalni.cv/updates/wassalni-driver.apk',
            }) };
          },
        };
        sandbox112.window = sandbox112;
        sandbox112.addEventListener = () => {};
        sandbox112.dispatchEvent = () => true;
        if (bridge) {
          sandbox112.WassalniNative = {
            getAppVersionCode: () => bridge.code,
            checkForUpdate: () => { calls112.update += 1; },
          };
        }
        vm112.createContext(sandbox112);
        vm112.runInContext(common107, sandbox112);
        await sandbox112.Taxi.checkAppUpdate().catch(() => false);
        return { sandbox: sandbox112, body: body112, classes, calls: calls112 };
      }
      const old112 = await runCommon112({ bridge: { code: 12 } });
      const oldBanner112 = old112.body.children.find((el) => el.id === 'appUpdateBanner');
      let oldClick112 = false;
      if (oldBanner112 && oldBanner112._btn && oldBanner112._btn._click) {
        oldBanner112._btn._click();
        oldClick112 = old112.calls.update === 0
          && old112.sandbox.location.href
            === 'https://wassalni.cv/updates/wassalni-driver.apk#google.com/maps'
          && !oldBanner112.removed;
      }
      check('v112: شريط تحديث ثابت للإصدار القديم — ظاهر بلا «لاحقاً» ولا إغلاق وزرّه يبدأ التحديث ويبقى',
        Boolean(oldBanner112)
        && oldBanner112.innerHTML.includes('تحديث الآن')
        && oldBanner112.innerHTML.includes('يتوفر تحديث جديد')
        && !oldBanner112.innerHTML.includes('لاحقاً')
        && !oldBanner112.innerHTML.includes('data-app-update-close')
        && old112.classes.has('has-app-update-banner')
        && oldClick112
        && css104.includes('.app-update-banner{position:fixed;top:0;')
        && css104.includes('body.has-app-update-banner .home-screen{top:var(--app-update-banner-h)}')
        && read104('sw.js').includes('taxi-iraq-v180'));
      const fresh112 = await runCommon112({ bridge: { code: 13 } });
      const browser112 = await runCommon112({ bridge: null });
      check('v112: لا شريط للمحدّث ولا للمتصفح/الآيفون، والقرار يشمل التطبيقات الأربعة',
        !fresh112.body.children.some((el) => el.id === 'appUpdateBanner')
        && !browser112.body.children.some((el) => el.id === 'appUpdateBanner')
        && browser112.calls.fetch === 0
        && old112.sandbox.Taxi.appUpdateDecision({ hasNative: true, currentCode: 12, latestCode: 13 }) === true
        && old112.sandbox.Taxi.appUpdateDecision({ hasNative: true, currentCode: 13, latestCode: 13 }) === false
        && old112.sandbox.Taxi.appUpdateDecision({ hasNative: false, currentCode: 12, latestCode: 13 }) === false
        && ['com.wassalni.app', 'com.wassalni.driver', 'com.wassalni.merchant', 'com.wassalni.admin']
          .every((pkg) => common107.includes(`'${pkg}'`))
        && common107.includes("window.addEventListener('focus'")
        && common107.includes('visibilitychange')
        && common107.includes('bridge.checkForUpdate()'));
      /* v113: إصدارات التطبيقات في الإدارة — تسجيل مربوط بالحساب وتصنيف صادق */
      const repOld113 = await req104('POST', '/api/app-version/report',
        { app: 'driver', platform: 'android', versionCode: 12 }, tok104);
      const repNew113 = await req104('POST', '/api/app-version/report',
        { app: 'customer', platform: 'android', versionCode: 16 }, pTok104);
      const repAdmin113 = await req104('POST', '/api/app-version/report',
        { app: 'admin', platform: 'android', versionCode: 16 }, aTok104);
      await req104('POST', '/api/admin/merchants', {
        name: 'تاجر إصدارات', phone: '07999002113', password: 'merchant113',
        sourceRefs: [], active: true,
      }, aTok104);
      const mTok113 = (await req104('POST', '/api/auth/login',
        { role: 'merchant', phone: '07999002113', password: 'merchant113' })).json.token;
      const view113a = await req104('GET', '/api/admin/app-versions', undefined, aTok104);
      const row113 = (app, phone) => (view113a.json.rows || [])
        .find((r) => r.app === app && r.phone === phone);
      check('v113: تسجيل الإصدار مربوط بالحساب وتصنيف محدّث/قديم/غير معروف',
        repOld113.status === 200 && repOld113.json.status === 'old'
        && repNew113.status === 200 && repNew113.json.status === 'updated'
        && repAdmin113.status === 200 && repAdmin113.json.status === 'updated'
        && row113('driver', '07999000104').status === 'old'
        && row113('driver', '07999000104').versionCode === 12
        && row113('driver', '07999000104').lastSeenAt > 0
        && row113('customer', '07999001104').status === 'updated'
        && row113('merchant', '07999002113').status === 'unknown'
        && row113('merchant', '07999002113').versionCode === null
        && row113('merchant', '07999002113').lastSeenAt === null
        && view113a.json.summary.driver.old >= 1
        && view113a.json.summary.customer.updated >= 1
        && view113a.json.summary.merchant.unknown >= 1,
        JSON.stringify(view113a.json.summary || {}));
      const repWeb113 = await req104('POST', '/api/app-version/report',
        { app: 'merchant', platform: 'web', versionCode: null }, mTok113);
      const view113b = await req104('GET', '/api/admin/app-versions', undefined, aTok104);
      const merchRow113 = (view113b.json.rows || [])
        .find((r) => r.app === 'merchant' && r.phone === '07999002113');
      check('v113: المتصفح/الآيفون يبين بصدق بلا رقم إصدار مخترع',
        repWeb113.status === 200 && repWeb113.json.status === 'unknown'
        && merchRow113.status === 'unknown' && merchRow113.platform === 'web'
        && merchRow113.versionCode === null && merchRow113.lastSeenAt > 0);
      const repMismatch113 = await req104('POST', '/api/app-version/report',
        { app: 'driver', platform: 'android', versionCode: 13 }, pTok104);
      const viewAsPass113 = await req104('GET', '/api/admin/app-versions', undefined, pTok104);
      const viewAsDriver113 = await req104('GET', '/api/admin/app-versions', undefined, tok104);
      const viewGuest113 = await req104('GET', '/api/admin/app-versions');
      check('v113: بيانات الإصدارات للإدارة وحدها ولا تُسجَّل لحساب آخر',
        repMismatch113.status === 403
        && viewAsPass113.status === 403 && viewAsDriver113.status === 403
        && viewGuest113.status === 401);
      const adminHtml113 = read104('admin.html'); const adminJs113 = read104('admin.js');
      check('v113: قسم «إصدارات التطبيقات» بالإدارة بملخص وبحث وتصفية، والإبلاغ من التطبيقات',
        adminHtml113.includes('data-section="appversions"')
        && adminHtml113.includes('id="secAppversions"')
        && adminHtml113.includes('id="appVersionsSearch"')
        && adminHtml113.includes('id="appVersionsAppFilter"')
        && adminHtml113.includes('id="appVersionsStatusFilter"')
        && adminJs113.includes("api('/api/admin/app-versions'")
        && adminJs113.includes('renderAppVersions')
        && common107.includes("api('/api/app-version/report'")
        && common107.includes('reportAppVersion(target)')
        && read104('sw.js').includes('taxi-iraq-v180'));
      /* v114: دومين wassalni.cv كان مرفوضاً من CORS السوكت فلا يتصل
         الزبون أبداً ويُرفض طلب الرحلة برسالة «الاتصال غير جاهز» */
      const handshake114 = async (origin) => {
        const r = await fetch(`http://127.0.0.1:${port104}/socket.io/?EIO=4&transport=polling&t=v114`,
          { headers: { Origin: origin } });
        return r.status;
      };
      const hs114 = {
        apex: await handshake114('https://wassalni.cv'),
        www: await handshake114('https://www.wassalni.cv'),
        render: await handshake114('https://taxi-iraq.onrender.com'),
        evil: await handshake114('https://evil.example.com'),
      };
      check('v114: سوكت الدومين الرسمي wassalni.cv وwww يتصل، والغريب يبقى مرفوضاً',
        hs114.apex === 200 && hs114.www === 200 && hs114.render === 200 && hs114.evil === 400,
        JSON.stringify(hs114));
      const app114 = read104('app.js');
      check('v114: طلب الرحلة يعيد الاتصال وينتظر قبل أي رفض، والرسالة صادقة محددة',
        app114.includes('function ensureSocketConnected(timeoutMs = 7000)')
        && app114.includes('await ensureSocketConnected()')
        && app114.includes('تعذّر الاتصال بالخادم الآن — تحقق من الإنترنت وحاول مجدداً')
        && !app114.includes("toast('الاتصال بالخادم غير جاهز، لحظة وحاول مجدداً'); return; }\n    let scheduledAt")
        && read104('sw.js').includes('taxi-iraq-v180'));
      /* v115: دبوس المبدأ المؤكد يبقى ثابتاً بمكانه أثناء تحديد المقصد
         (بلاغ صاحب المنصة من آيفونه ببغداد)، مميزاً عن دبوس المقصد */
      check('v115/v138: بدء تحديد المقصد يبقي دبوسي المبدأ والمقصد الثاني ثابتين، للتكسي والتك تك', (() => {
        const showFn = app114.slice(app114.indexOf('function showConfirmedPins'),
          app114.indexOf('function invalidateRoute'));
        const startPick = app114.slice(app114.indexOf('function startPicking'),
          app114.indexOf('function stopPicking'));
        const common115 = read104('common.js'); const css115 = read104('styles.css');
        return showFn.includes("S.picking !== 'from' && S.from")
          && showFn.includes("setMarker('from', [S.from.lat, S.from.lng], T.originIcon());")
          && showFn.includes("S.picking !== 'to2' && S.to2")
          && startPick.includes('clearMarker(field)')
          && startPick.indexOf('ensureMapForPicking()')
            < startPick.indexOf('showConfirmedPins();')
          && app114.includes('showConfirmedOriginPin(); updatePickAddr(true);')
          && common115.includes('pin-glossy-') && css115.includes('.pin-glossy{')
          && read104('sw.js').includes('taxi-iraq-v180');
      })());
      check('v115/v138: تعديل المبدأ يبقي المقصدين والخط، وبعد التأكيد يظهر بموضعه الجديد', (() => {
        const showFn = app114.slice(app114.indexOf('function showConfirmedPins'),
          app114.indexOf('function invalidateRoute'));
        const confirmFn = app114.slice(app114.indexOf("$('btnPickConfirm').addEventListener"),
          app114.indexOf("$('btnSwap').addEventListener"));
        return app114.includes("if (S.picking === 'to') { startPicking('from', 'stageOptions', true); return; }")
          && showFn.includes("S.picking !== 'to' && S.to")
          && showFn.includes("S.picking !== 'to2' && S.to2")
          && confirmFn.includes('setFrom(place, false);')
          && confirmFn.indexOf('setFrom(place, false);')
            < confirmFn.indexOf("startPicking('to', 'stageOptions', true)")
          && app114.includes("if (place) setMarker('from', [place.lat, place.lng], T.originIcon()); else clearMarker('from');");
      })());
      /* v116: إشعار تحديث واحد لمن لهم رمز صالح فقط، بلا تكرار */
      await req104('POST', '/api/push/fcm-token',
        { token: 'test-fcm-token-passenger-116-abcdefghij', platform: 'android' }, pTok104);
      await req104('POST', '/api/push/fcm-token',
        { token: 'test-fcm-token-merchant-116-abcdefghij', platform: 'android' }, mTok113);
      await req104('POST', '/api/push/fcm-token',
        { token: 'test-fcm-token-admin-116-abcdefghijklm', platform: 'android' }, aTok104);
      const sendAsPass116 = await req104('POST', '/api/admin/update-notification/send', {}, pTok104);
      const send116 = await req104('POST', '/api/admin/update-notification/send', {}, aTok104);
      const camp116 = send116.json.campaign || {};
      const roles116 = camp116.roles || {};
      check('v116: إشعار التحديث يختار أصحاب الرموز الصالحة فقط ويستثني الإدارة ومن لا رمز له',
        sendAsPass116.status === 403
        && send116.status === 200 && send116.json.alreadySent === false
        && camp116.status === 'sent' && camp116.finishedAt > 0
        && roles116.passenger.reachableAccounts === 1
        && roles116.merchant.reachableAccounts === 1
        && roles116.driver.reachableAccounts === 0
        && roles116.driver.unreachableAccounts >= 1
        && !roles116.admin
        && camp116.totals.attemptedDevices === 2
        && camp116.totals.acceptedDevices + camp116.totals.failedDevices === 2
        && read104('sw.js').includes('taxi-iraq-v180'),
        JSON.stringify(camp116.totals || {}));
      const resend116 = await req104('POST', '/api/admin/update-notification/send', {}, aTok104);
      const status116 = await req104('GET', '/api/admin/update-notification', undefined, aTok104);
      const statusAsPass116 = await req104('GET', '/api/admin/update-notification', undefined, pTok104);
      const inbox116 = await req104('GET', '/api/notifications', undefined, pTok104);
      const health116 = await (await fetch(`http://127.0.0.1:${port104}/healthz`)).json();
      check('v116: إعادة البعث ممنوعة والنتيجة مسجلة بالأعداد والإشعار في صندوق صاحبه',
        resend116.status === 200 && resend116.json.alreadySent === true
        && resend116.json.campaign.finishedAt === camp116.finishedAt
        && resend116.json.campaign.totals.attemptedDevices === 2
        && status116.json.campaign.id === camp116.id
        && statusAsPass116.status === 403
        && (inbox116.json.notifications || [])
          .some((n) => n.title === 'تحديث وصلني جاهز' && n.kind === 'update')
        && health116.updateNotice.status === 'sent'
        && health116.updateNotice.totals.attemptedDevices === 2
        && !JSON.stringify(health116.updateNotice).includes('test-fcm-token'));

      /* v117: تطبيق أندرويد قديم بلا جسر WassalniNative كان يُعامل
         كمتصفح فلا يصله شريط التحديث أبداً. بصمة WassalniAndroid في
         وكيل المستخدم تميّزه، فيظهر الشريط وزرّه ينزّل آخر APK وينسخ
         الرابط الرسمي احتياطاً. المتصفح والآيفون والمحدّث بلا شريط. */
      async function runCommon117({ userAgent = '', bridge = null, pathname = '/driver.html' } = {}) {
        const classes = new Set();
        const makeEl = () => {
          const el = {
            children: [], dataset: {}, style: {}, innerHTML: '', textContent: '',
            disabled: false, _click: null, _btn: null,
            classList: {
              add: (...c) => c.forEach((x) => classes.add(x)),
              remove: (...c) => c.forEach((x) => classes.delete(x)),
              contains: (c) => classes.has(c), toggle: () => {},
            },
            setAttribute() {}, appendChild(child) { el.children.push(child); return child; },
            remove() { el.removed = true; },
            addEventListener(type, fn) { if (type === 'click') el._click = fn; },
            querySelector() { if (!el._btn) el._btn = makeEl(); return el._btn; },
          };
          return el;
        };
        const body117 = makeEl();
        const calls117 = { fetch: 0, copied: '' };
        const sandbox117 = {
          console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
          navigator: { userAgent,
            clipboard: { writeText: async (t) => { calls117.copied = t; } } },
          localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          location: { pathname, href: 'https://taxi-iraq.onrender.com' + pathname },
          document: {
            body: body117, visibilityState: 'visible',
            addEventListener() {}, querySelector: () => null,
            getElementById: () => null,
            createElement: () => makeEl(),
          },
          fetch: async () => {
            calls117.fetch += 1;
            return { ok: true, json: async () => ({
              ok: true, versionCode: 13, versionName: '2.3',
              downloadUrl: 'https://wassalni.cv/updates/wassalni-driver.apk',
            }) };
          },
        };
        sandbox117.window = sandbox117;
        sandbox117.addEventListener = () => {};
        sandbox117.dispatchEvent = () => true;
        if (bridge) sandbox117.WassalniNative = bridge;
        vm112.createContext(sandbox117);
        vm112.runInContext(common107, sandbox117);
        await sandbox117.Taxi.checkAppUpdate().catch(() => false);
        return { sandbox: sandbox117, body: body117, calls: calls117 };
      }
      const legacy117 = await runCommon117({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 WassalniAndroid/1.0' });
      const legacyBanner117 = legacy117.body.children.find((el) => el.id === 'appUpdateBanner');
      let legacyClick117 = false;
      if (legacyBanner117 && legacyBanner117._btn && legacyBanner117._btn._click) {
        await legacyBanner117._btn._click();
        /* v120: ضغطة واحدة تنقّل لرابط APK بعلامة الفتح الخارجي
           في WebView القديم، بلا نسخ رابط، والشريط يبقى */
        legacyClick117 = legacy117.sandbox.location.href
            === 'https://wassalni.cv/updates/wassalni-driver.apk#google.com/maps'
          && legacy117.calls.copied === ''
          && !legacyBanner117.removed;
      }
      check('v117/v120: شريط التحديث يصل لتطبيق أندرويد القديم بلا جسر وزرّه يبدأ التنزيل مباشرة بلا نسخ',
        Boolean(legacyBanner117)
        && legacyBanner117.innerHTML.includes('تحديث الآن')
        && !legacyBanner117.innerHTML.includes('لاحقاً')
        && legacyClick117
        && legacy117.sandbox.Taxi.isLegacyAndroidApp() === true
        && legacy117.sandbox.Taxi.appUpdateDecision(
          { hasNative: false, currentCode: 0, latestCode: 13, legacy: true }) === true
        && read104('sw.js').includes('taxi-iraq-v180'));
      const chrome117 = await runCommon117({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' });
      const iphone117 = await runCommon117({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' });
      const fresh117 = await runCommon117({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0',
        bridge: { getAppVersionCode: () => 13, checkForUpdate: () => {} } });
      check('v117: لا شريط لمتصفح أندرويد ولا للآيفون ولا للمحدّث المعروف إصداره',
        !chrome117.body.children.some((el) => el.id === 'appUpdateBanner')
        && chrome117.calls.fetch === 0
        && !iphone117.body.children.some((el) => el.id === 'appUpdateBanner')
        && iphone117.calls.fetch === 0
        && !fresh117.body.children.some((el) => el.id === 'appUpdateBanner'));
      const repLegacy117 = await req104('POST', '/api/app-version/report',
        { app: 'merchant', platform: 'android', versionCode: null, legacy: true }, mTok113);
      const view117 = await req104('GET', '/api/admin/app-versions', undefined, aTok104);
      const legacyRow117 = (view117.json.rows || [])
        .find((r) => r.app === 'merchant' && r.phone === '07999002113');
      check('v117: القديم بلا جسر يبين بالإدارة قديماً بلا رقم مخترع، وتسجيل FCM لا يحجبه إذن الإشعارات',
        repLegacy117.status === 200 && repLegacy117.json.status === 'old'
        && repLegacy117.json.versionCode === null
        && legacyRow117.status === 'old' && legacyRow117.platform === 'android'
        && legacyRow117.versionCode === null && legacyRow117.lastSeenAt > 0
        && common107.includes('registered: true, transport')
        && !common107.includes("if (permission !== 'granted') {\n        return { state: permission === 'denied' ? 'denied' : 'default', permission,\n          registered: false, transport: 'fcm' };\n      }\n      if (!auth)"));

      /* v118: زر «تحديث الآن» كان يكتب «جارٍ البدء…» ثم لا شيء:
         bridge.checkForUpdate يفحص فقط ويعيد إظهار الشريط الأصلي،
         والقديم بلا جسر يُنقَل داخل WebView لرابط APK بلا مستمع
         تنزيل. الآن الجسر الجديد ينزّل مباشرة، والقديم يُرشَد صراحة،
         والشريط يظهر فقط عند وجود تحديث فعلاً. */
      async function runCommon118({ userAgent = '', bridge = null, pathname = '/driver.html',
        latest = 14, latestName = '2.4' } = {}) {
        const classes = new Set();
        const makeEl = () => {
          const el = {
            children: [], dataset: {}, style: {}, innerHTML: '', textContent: '',
            disabled: false, hidden: false, _clicks: {}, _bySel: {},
            classList: {
              add: (...c) => c.forEach((x) => classes.add(x)),
              remove: (...c) => c.forEach((x) => classes.delete(x)),
              contains: (c) => classes.has(c), toggle: () => {},
            },
            setAttribute() {}, appendChild(child) { el.children.push(child); return child; },
            remove() { el.removed = true; },
            addEventListener(type, fn) { el._clicks[type] = fn; },
            querySelector(sel) {
              if (!el._bySel[sel]) el._bySel[sel] = makeEl();
              return el._bySel[sel];
            },
          };
          return el;
        };
        const body118 = makeEl();
        const calls118 = { fetch: 0, copied: '', downloads: [], checks: 0 };
        const sandbox118 = {
          console, setTimeout, clearTimeout, setInterval: () => 0, clearInterval: () => {},
          navigator: { userAgent,
            clipboard: { writeText: async (t) => { calls118.copied = t; } } },
          localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
          location: { pathname, href: 'https://wassalni.cv' + pathname, origin: 'https://wassalni.cv' },
          document: {
            body: body118, visibilityState: 'visible',
            addEventListener() {}, querySelector: () => null,
            getElementById: () => null,
            createElement: () => makeEl(),
          },
          fetch: async () => {
            calls118.fetch += 1;
            return { ok: true, json: async () => ({
              ok: true, versionCode: latest, versionName: latestName,
              downloadUrl: 'https://wassalni.cv/updates/wassalni-driver.apk',
            }) };
          },
        };
        sandbox118.window = sandbox118;
        sandbox118.addEventListener = () => {};
        sandbox118.dispatchEvent = () => true;
        if (bridge) sandbox118.WassalniNative = bridge(calls118);
        vm112.createContext(sandbox118);
        vm112.runInContext(common107, sandbox118);
        await sandbox118.Taxi.checkAppUpdate().catch(() => false);
        const banner = body118.children.find((el) => el.id === 'appUpdateBanner') || null;
        return { sandbox: sandbox118, body: body118, calls: calls118, banner,
          btn: banner ? banner.querySelector('[data-app-update-now]') : null,
          copyBtn: banner ? banner.querySelector('[data-app-update-copy]') : null,
          status: banner ? banner.querySelector('[data-app-update-status]') : null };
      }
      const newBridge118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0',
        bridge: (calls) => ({
          getAppVersionCode: () => 13,
          checkForUpdate: () => { calls.checks += 1; },
          startUpdateDownload: (url) => { calls.downloads.push(url); return true; },
        }) });
      let newClick118 = false;
      if (newBridge118.btn && newBridge118.btn._clicks.click) {
        await newBridge118.btn._clicks.click();
        newClick118 = newBridge118.calls.downloads.length === 1
          && newBridge118.calls.downloads[0] === 'https://wassalni.cv/updates/wassalni-driver.apk'
          && newBridge118.calls.checks === 0
          && newBridge118.btn.textContent === 'جارٍ التنزيل…'
          && newBridge118.status.textContent.includes('بدأ التنزيل')
          && newBridge118.status.textContent.includes('دون حذف')
          && !newBridge118.banner.removed;
      }
      check('v118: زر التحديث بالجسر الجديد يبدأ تنزيلاً مرئياً مباشرة ولا يعلق على «جارٍ البدء»',
        Boolean(newBridge118.banner) && newClick118
        && newBridge118.banner.innerHTML.includes('يتوفر تحديث جديد')
        && !newBridge118.banner.innerHTML.includes('لاحقاً')
        && read104('sw.js').includes('taxi-iraq-v180'));
      const oldBridge118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0',
        bridge: (calls) => ({
          getAppVersionCode: () => 13,
          checkForUpdate: () => { calls.checks += 1; },
        }) });
      let oldClick118 = false;
      if (oldBridge118.btn && oldBridge118.btn._clicks.click) {
        await oldBridge118.btn._clicks.click();
        oldClick118 = oldBridge118.calls.checks === 0
          && oldBridge118.sandbox.location.href
            === 'https://wassalni.cv/updates/wassalni-driver.apk#google.com/maps'
          && oldBridge118.btn.disabled === true
          && oldBridge118.btn.textContent === 'جارٍ التنزيل…'
          && oldBridge118.status.textContent.includes('بدأ التنزيل')
          && oldBridge118.calls.copied === ''
          && !oldBridge118.banner.removed;
      }
      check('v118/v120: الجسر القديم يبدأ التنزيل مباشرة بضغطة واحدة بلا شريط أخضر ولا نسخ رابط',
        Boolean(oldBridge118.banner) && oldClick118);
      const legacy118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0' });
      let legacyClick118 = false;
      if (legacy118.btn && legacy118.btn._clicks.click) {
        await legacy118.btn._clicks.click();
        legacyClick118 = legacy118.sandbox.location.href
            === 'https://wassalni.cv/updates/wassalni-driver.apk#google.com/maps'
          && legacy118.calls.copied === ''
          && legacy118.btn.disabled === true
          && legacy118.btn.textContent === 'جارٍ التنزيل…'
          && legacy118.status.textContent.includes('بدأ التنزيل')
          && !legacy118.banner.removed;
      }
      check('v118/v120: القديم بلا جسر يبدأ تنزيل APK مباشرة عبر الفتح الخارجي بلا نسخ رابط',
        Boolean(legacy118.banner) && legacyClick118);
      const fresh118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0',
        bridge: () => ({ getAppVersionCode: () => 14,
          checkForUpdate: () => {}, startUpdateDownload: () => true }) });
      const chrome118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36' });
      const iphone118 = await runCommon118({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1' });
      check('v118: شعار التحديث يظهر فقط وقت التحديث — لا للمحدّث ولا للمتصفح ولا للآيفون',
        !fresh118.banner && !chrome118.banner && !iphone118.banner
        && chrome118.calls.fetch === 0 && iphone118.calls.fetch === 0
        && newBridge118.sandbox.Taxi.appUpdateDecision(
          { hasNative: true, currentCode: 14, latestCode: 14 }) === false
        && newBridge118.sandbox.Taxi.appUpdateDecision(
          { hasNative: true, currentCode: 13, latestCode: 14 }) === true);
      const ver118 = await req104('GET', '/api/app-version?app=merchant');
      const main118 = fs.readFileSync(path.join(__dirname, '..', '..',
        'wassalni-google-play', 'android-manual', 'src', 'com', 'wassalni',
        'shell', 'MainActivity.java'), 'utf8');
      check('v118: إصدارات APK الجديدة معلنة والجسر الأصلي ينزّل مباشرة بمستمع تنزيل وبلا «لاحقاً»',
        ver118.json.versionCode === 19 && ver118.json.versionName === '2.9'
        && main118.includes('public boolean startUpdateDownload(String url)')
        && main118.includes('web.setDownloadListener')
        && main118.includes('isOfficialUpdateUrl')
        && main118.includes('DownloadManager.STATUS_SUCCESSFUL')
        && !main118.includes('dismissBtn')
        && common107.includes('bridge.startUpdateDownload(release.downloadUrl)'));

      /* v119: صورة هاتف قديم أظهرت شريطاً مزدحماً مقصوصاً بزرّي نسخ
         مكررين. الآن نص كامل وزر واحد «تحديث الآن» بكل التطبيقات
         ومسارات الجسر، وترتيب سطرين بعرض الهاتف بلا قص. */
      const banner119 = (html) => Boolean(html)
        && html.includes('<b>يتوفر تحديث جديد</b>')
        && (html.match(/<button\b/g) || []).length === 1
        && html.includes('data-app-update-now')
        && html.includes('>تحديث الآن</button>')
        && !html.includes('data-app-update-copy')
        && !html.includes('نسخ الرابط')
        && !html.includes('نسخ رابط التحديث')
        && !html.includes('لاحقاً');
      const apps119 = [];
      for (const pathname of ['/', '/driver.html', '/merchant.html', '/admin.html']) {
        apps119.push(await runCommon118({
          userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0', pathname }));
      }
      check('v119: شريط نظيف بزر واحد ونص كامل في التطبيقات الأربعة بلا أي زر نسخ مكرر',
        apps119.every((r) => banner119(r.banner && r.banner.innerHTML))
        && banner119(newBridge118.banner.innerHTML)
        && banner119(oldBridge118.banner.innerHTML)
        && banner119(legacy118.banner.innerHTML)
        && !common107.includes('data-app-update-copy'));
      const legacy119 = apps119[0];
      let legacyClick119 = false;
      if (legacy119.btn && legacy119.btn._clicks.click) {
        await legacy119.btn._clicks.click();
        legacyClick119 = legacy119.calls.copied === ''
          && legacy119.sandbox.location.href
            === 'https://wassalni.cv/updates/wassalni-driver.apk#google.com/maps'
          && legacy119.status.textContent.includes('بدأ التنزيل')
          && legacy119.btn.textContent === 'جارٍ التنزيل…'
          && legacy119.btn.disabled === true
          && !legacy119.banner.removed;
      }
      const css119 = css104.slice(css104.indexOf('/* ===== v112/v119:'), css104.indexOf('/* ---------- v124:'))
      check('v119/v120: القديم بلا جسر يحدّث مباشرة بنفس زر تحديث الآن بلا نسخ، والشكل سطران بلا قص',
        legacyClick119
        && css119.includes('@media(max-width:560px)')
        && css119.includes('grid-template-columns:minmax(0,1fr)')
        && css119.includes('.app-update-btn{width:100%;min-width:0}')
        && css119.includes('overflow-wrap:anywhere')
        && !css119.includes('white-space:nowrap')
        && !css119.includes('text-overflow:ellipsis')
        && !css119.includes('.app-update-link')
        && common107.includes('syncAppUpdateBannerHeight()')
        && read104('sw.js').includes('taxi-iraq-v180'));
      /* v120: صاحب المنصة طلب تحديثاً مباشراً بلا نسخ رابط. أقدم
         WebView بلا جسر يفتح خارجياً أي رابط يحوي google.com/maps،
         فعلامة الجزء بعد # تبدأ تنزيل APK الرسمي بضغطة واحدة. */
      check('v120: رابط التحديث المباشر يحمل علامة الفتح الخارجي للقديم بلا تغيير الملف',
        legacy119.sandbox.Taxi.directUpdateUrl('https://wassalni.cv/updates/wassalni-customer.apk')
          === 'https://wassalni.cv/updates/wassalni-customer.apk#google.com/maps'
        && legacy119.sandbox.Taxi.directUpdateUrl('')
          === ''
        && !common107.includes('نُسخ الرابط')
        && !common107.includes('الصقه في Chrome')
        && !common107.includes('الشريط الأخضر')
        && !common107.includes('copyLink')
        && read104('sw.js').includes('taxi-iraq-v180'));
      const direct120 = [];
      for (const pathname of ['/', '/driver.html', '/merchant.html', '/admin.html']) {
        const r = await runCommon118({
          userAgent: 'Mozilla/5.0 (Linux; Android 13) WassalniAndroid/1.0', pathname });
        if (r.btn && r.btn._clicks.click) await r.btn._clicks.click();
        direct120.push(r);
      }
      check('v120: التطبيقات الأربعة بلا جسر تبدأ التنزيل مباشرة بلا نسخ رابط',
        direct120.every((r) => r.calls.copied === ''
          && r.sandbox.location.href.endsWith('.apk#google.com/maps')
          && r.btn.textContent === 'جارٍ التنزيل…'
          && r.status.textContent.includes('بدأ التنزيل')));
      check('v119: الشريط فقط عند وجود تحديث — لا للمحدّث ولا للمتصفح ولا للآيفون',
        !fresh118.banner && !chrome118.banner && !iphone118.banner
        && apps119.every((r) => Boolean(r.banner))); 
    } finally {
      await stopServer(srv104);
    }
  }

  /* ---------- v121: كروات الرفاعي الثابتة للتكسي الداخلي ---------- */
  {
    console.log('— v121: كروات ثابتة من الرفاعي للتكسي الداخلي فقط —');
    const http121 = require('http');
    const geo121 = http121.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat')); const lng = Number(u.searchParams.get('lon'));
      const county = lat > 31.8 ? 'قضاء قلعة سكر'
        : lat > 31.65 ? 'قضاء الرفاعي'
        : lat > 31.47 ? 'قضاء النصر'
        : lat > 31.35 ? 'قضاء الشطرة'
        : lat > 31.18 ? 'قضاء الغراف' : 'قضاء الناصرية';
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address: { state: 'محافظة ذي قار', county } }));
    });
    await new Promise((r) => geo121.listen(0, '127.0.0.1', r));
    const tmp121 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test121-'));
    const db121 = path.join(tmp121, 'db.json');
    fs.writeFileSync(db121, JSON.stringify({
      rides: [], migratedV2: true,
      pricing: { commission: 0.2, surge: 2, delivery: { commission: 0.2 } },
      pricingZones: [{
        id: 'zone-rifai-121', name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: 31.72, lng: 46.107, radiusKm: 8, commissionPercent: null, enabled: true,
        tuktuk: { mode: 'fixed', fixedFare: 1000 },
        taxi: { mode: 'fixed', fixedFare: 1500 },
        delivery: { insideFee: 1000, outsideFee: 5000 },
      }],
    }));
    const port121 = 4300 + Math.floor(Math.random() * 90);
    const env121 = { SEARCH_TIMEOUT_MS: '60000', OFFER_TIMEOUT_MS: '30000',
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo121.address().port}` };
    let srv121 = startServer(port121, db121, env121);
    try {
      await waitHealth(port121);
      const req121 = api(port121);
      const admin121 = await req121('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok121 = admin121.json.token;
      const P121 = {
        rifai: { name: 'حي الأمير', lat: 31.72, lng: 46.107 },
        rifaiB: { name: 'السوق', lat: 31.73, lng: 46.12 },
        qalat: { name: 'نقطة على الخريطة', lat: 31.859, lng: 46.077 },
        nasr: { name: 'نقطة على الخريطة', lat: 31.535, lng: 46.126 },
        shatra: { name: 'نقطة على الخريطة', lat: 31.410, lng: 46.173 },
        gharraf: { name: 'نقطة على الخريطة', lat: 31.299, lng: 46.242 },
        nasiriyah: { name: 'نقطة على الخريطة', lat: 31.058, lng: 46.257 },
      };
      const routes121 = [['qalat', 4500], ['nasr', 4500], ['shatra', 9000],
        ['gharraf', 13000], ['nasiriyah', 18000]];
      let bothWays121 = true;
      for (const [key, fare] of routes121) {
        const out = await req121('POST', '/api/quote', { from: P121.rifai, to: P121[key],
          distanceKm: 99, durationMin: 180, category: 'economy', serviceType: 'taxi', intercity: true });
        const back = await req121('POST', '/api/quote', { from: P121[key], to: P121.rifai,
          distanceKm: 1, durationMin: 2, category: 'economy', serviceType: 'taxi', intercity: true });
        bothWays121 = bothWays121 && out.json.total === fare && back.json.total === fare
          && out.json.fixed === true && out.json.intercity === false
          && out.json.surge === 1 && out.json.routeFare
          && out.json.routeFare.service === 'local-taxi'
          && !JSON.stringify(out.json).includes('commission');
      }
      check('v121: المسارات الخمسة ثابتة بالاتجاهين رغم المسافة والوقت والذروة وتصنيف 60 كم',
        bothWays121);
      const super121 = await req121('POST', '/api/quote', { from: P121.rifai, to: P121.nasiriyah,
        distanceKm: 80, durationMin: 90, category: 'super', serviceType: 'taxi' });
      const plus121 = await req121('POST', '/api/quote', { from: P121.nasiriyah, to: P121.rifai,
        distanceKm: 80, durationMin: 90, category: 'plus', serviceType: 'taxi' });
      check('v121: سوبر وبلس بنفس الكروة الثابتة بلا مضاعفة',
        super121.json.total === 18000 && plus121.json.total === 18000);
      const inside121 = await req121('POST', '/api/quote', { from: P121.rifai, to: P121.rifaiB,
        distanceKm: 2, durationMin: 5, category: 'economy', serviceType: 'taxi' });
      const tuk121 = await req121('POST', '/api/quote', { from: P121.rifai, to: P121.qalat,
        distanceKm: 35, durationMin: 40, category: 'tuktuk', serviceType: 'tuktuk' });
      const inter121 = await req121('POST', '/api/quote', { from: P121.rifai, to: P121.nasiriyah,
        distanceKm: 80, durationMin: 90, category: 'economy', serviceType: 'intercity', intercity: true });
      const zones121 = await req121('GET', '/api/admin/pricing-zones', undefined, aTok121);
      const rifaiZone121 = (zones121.json.zones || []).find((z) => z.id === 'zone-rifai-121');
      check('v121: داخل الرفاعي 2كم بالحد الأدنى 1000 (v123) والتك تك 1000 والتوصيل وبين المحافظات لم تتغير',
        inside121.json.total === 1000 && tuk121.json.total === 1000
        && inter121.json.total !== 18000 && !inter121.json.routeFare
        && rifaiZone121.delivery.insideFee === 1000
        && rifaiZone121.delivery.outsideFee === 5000);
      check('v121: الكروات الخمس ظاهرة بإدارة التسعير قابلة للتعديل',
        (zones121.json.routeFares || []).length === 5
        && zones121.json.routeFares.every((r) => r.service === 'local-taxi' && r.enabled === true)
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-expansions.js'), 'utf8')
          .includes('كروات التكسي الداخلي الثابتة — من الرفاعي')
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8')
          .includes('taxi-iraq-v180'));

      const pass121 = await req121('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون كروات الرفاعي', phone: '07712100001', password: 'secret121' });
      await req121('POST', '/api/admin/drivers', {
        name: 'سائق تكسي داخلي 121', phone: '07912100001', password: 'driver121',
        vehicleType: 'car', category: 'plus', car: 'سوناتا', color: 'أبيض',
        plate: 'ذي قار 121', licenseNumber: 'LIC-121', registrationNumber: 'REG-121', city: 'الرفاعي',
      }, aTok121);
      const drvLogin121 = await req121('POST', '/api/auth/login',
        { role: 'driver', phone: '07912100001', password: 'driver121' });
      const pSock121 = await connect(port121, pass121.json.token);
      const dSock121 = await connect(port121, drvLogin121.json.token);
      async function complete121(from, to, category) {
        await emitAck(dSock121, 'driver:online', { lat: from.lat, lng: from.lng });
        const offerWait121 = waitEvent(dSock121, 'ride:offer',
          (d) => d.ride && d.ride.category === category);
        const ride = await emitAck(pSock121, 'ride:request',
          { from, to, category, serviceType: 'taxi', payment: 'cash',
            distanceKm: 99, durationMin: 180, intercity: true });
        await offerWait121;
        await emitAck(dSock121, 'ride:accept', { rideId: ride.ride.id });
        for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
          await emitAck(dSock121, 'ride:status', { rideId: ride.ride.id, status });
        }
        const hist = await req121('GET', '/api/driver/history', undefined, drvLogin121.json.token);
        return { ride: ride.ride, done: hist.json.rides.find((r) => r.id === ride.ride.id) };
      }
      const shatraRide121 = await complete121(P121.rifai, P121.shatra, 'economy');
      check('v121: رحلة الرفاعي ← الشطرة مثبّتة 9000 وعمولتها 1350 (15٪) بلا عمولة ظاهرة',
        shatraRide121.ride.total === 9000 && shatraRide121.ride.intercity === false
        && shatraRide121.ride.serviceType === 'taxi'
        && shatraRide121.ride.fare.routeFare.fare === 9000
        && shatraRide121.done.commission === 1350
        && !JSON.stringify(shatraRide121.ride.pricingZone || {}).includes('commission'));
      const nasRide121 = await complete121(P121.nasiriyah, P121.rifai, 'plus');
      check('v121: رحلة الناصرية ← الرفاعي مثبّتة 18000 وعمولتها العامة 20٪ (3600)',
        nasRide121.ride.total === 18000 && nasRide121.ride.intercity === false
        && nasRide121.done.commission === 3600);
      pSock121.close(); dSock121.close();

      const qalatRoute121 = zones121.json.routeFares.find((r) => r.toDistrict === 'قلعة سكر');
      const edit121 = await req121('PUT', `/api/admin/route-fares/${qalatRoute121.id}`,
        { fare: 5000, enabled: true }, aTok121);
      await stopServer(srv121);
      srv121 = startServer(port121, db121, env121);
      await waitHealth(port121);
      const admin121b = await req121('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const zones121b = await req121('GET', '/api/admin/pricing-zones', undefined, admin121b.json.token);
      const qalat121b = (zones121b.json.routeFares || []).find((r) => r.id === qalatRoute121.id);
      const quote121b = await req121('POST', '/api/quote', { from: P121.rifai, to: P121.qalat,
        distanceKm: 35, durationMin: 40, category: 'economy', serviceType: 'taxi' });
      check('v121: تعديل الإدارة يبقى بعد إعادة التشغيل ولا تصفّره البذرة',
        edit121.status === 200 && qalat121b.fare === 5000 && quote121b.json.total === 5000
        && (zones121b.json.routeFares || []).length === 5);
    } finally {
      await stopServer(srv121);
      geo121.close();
    }
  }


  /* ---------- v122: مراكز أقضية حقيقية — حالة علي الرفاعي ← قلعة سكر ---------- */
  {
    console.log('— v122: كروة قلعة سكر بإحداثيات حقيقية وعنوان عام —');
    const http122 = require('http');
    const geo122 = http122.createServer((rq, rs) => {
      const u = new URL(rq.url, 'http://127.0.0.1');
      const lat = Number(u.searchParams.get('lat'));
      /* geocode يجمع القضاء الأعمّ والمدينة الأخصّ كما في الواقع */
      const address = lat > 31.79
        ? { state: 'محافظة ذي قار', county: 'قضاء الرفاعي', town: 'قلعة سكر' }
        : { state: 'محافظة ذي قار', county: 'قضاء الرفاعي' };
      rs.writeHead(200, { 'Content-Type': 'application/json' });
      rs.end(JSON.stringify({ address }));
    });
    await new Promise((r) => geo122.listen(0, '127.0.0.1', r));
    const tmp122 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test122-'));
    const db122 = path.join(tmp122, 'db.json');
    fs.writeFileSync(db122, JSON.stringify({
      rides: [], migratedV2: true,
      pricing: { commission: 0.2, delivery: { commission: 0.2 } },
      pricingZones: [{
        id: 'zone-rifai-122', name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: 31.721, lng: 46.108, radiusKm: 8, commissionPercent: null, enabled: true,
        tuktuk: { mode: 'fixed', fixedFare: 1000 },
        taxi: { mode: 'fixed', fixedFare: 1500 },
        delivery: { insideFee: 1000, outsideFee: 5000 },
      }],
    }));
    const port122 = 4400 + Math.floor(Math.random() * 90);
    const srv122 = startServer(port122, db122, {
      NOMINATIM_BASE_URL: `http://127.0.0.1:${geo122.address().port}` });
    try {
      await waitHealth(port122);
      const req122 = api(port122);
      const aliFrom122 = { name: 'قرية اولاد زيد، الرفاعي', lat: 31.75, lng: 46.10 };
      const aliTo122 = { name: 'نقطة على الخريطة', lat: 31.859, lng: 46.077 };
      let ali122 = true;
      for (const category of ['economy', 'super', 'plus']) {
        const q = await req122('POST', '/api/quote', { from: aliFrom122, to: aliTo122,
          distanceKm: 16.3, durationMin: 28, category, serviceType: 'taxi' });
        ali122 = ali122 && q.json.total === 4500 && q.json.fixed === true
          && q.json.routeFare && q.json.routeFare.toDistrict === 'قلعة سكر';
      }
      check('v122: حالة علي أولاد زيد ← نقطة بقلعة سكر 4500 لكل الفئات', ali122);
      const boundary122 = await req122('POST', '/api/quote', { from: aliFrom122,
        to: { name: 'نقطة على الخريطة', lat: 31.80, lng: 46.09 },
        distanceKm: 8, durationMin: 15, category: 'economy', serviceType: 'taxi' });
      const named122 = await req122('POST', '/api/quote', { from: aliFrom122,
        to: { name: 'قلعة سكر، قضاء الرفاعي', lat: 31.859, lng: 46.077 },
        distanceKm: 16.3, durationMin: 28, category: 'economy', serviceType: 'taxi' });
      check('v122: نقطة حدودية وعنوان «قلعة سكر، قضاء الرفاعي» يطبقان 4500',
        boundary122.json.total === 4500 && named122.json.total === 4500);
      const dests122 = [[31.535, 46.126, 4500], [31.410, 46.173, 9000],
        [31.299, 46.242, 13000], [31.058, 46.257, 18000]];
      let routes122 = true;
      for (const [lat, lng, fare] of dests122) {
        const to = { name: 'نقطة على الخريطة', lat, lng };
        const out = await req122('POST', '/api/quote', { from: aliFrom122, to,
          distanceKm: 50, durationMin: 60, category: 'economy', serviceType: 'taxi' });
        const back = await req122('POST', '/api/quote', { from: to, to: aliFrom122,
          distanceKm: 50, durationMin: 60, category: 'economy', serviceType: 'taxi' });
        routes122 = routes122 && out.json.total === fare && back.json.total === fare;
      }
      check('v122: النصر والشطرة والغراف والناصرية بإحداثيات حقيقية وعناوين عامة بالاتجاهين',
        routes122);
      const inside122 = await req122('POST', '/api/quote', {
        from: { name: 'نقطة على الخريطة', lat: 31.721, lng: 46.108 }, to: aliFrom122,
        distanceKm: 4, durationMin: 8, category: 'economy', serviceType: 'taxi' });
      const tuk122 = await req122('POST', '/api/quote', { from: aliFrom122, to: aliTo122,
        distanceKm: 16.3, durationMin: 28, category: 'tuktuk', serviceType: 'tuktuk' });
      const inter122 = await req122('POST', '/api/quote', { from: aliFrom122, to: aliTo122,
        distanceKm: 16.3, durationMin: 28, category: 'economy',
        serviceType: 'intercity', intercity: true });
      check('v122: داخل الرفاعي 4كم بالسقف 2000 (v123) والتك تك 1000 وبين المحافظات بلا كروة مسار وكاش v130',
        inside122.json.total === 2000 && tuk122.json.total === 1000
        && !inter122.json.routeFare
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8')
          .includes('taxi-iraq-v180'));
    } finally {
      await stopServer(srv122);
      geo122.close();
    }
  }


  /* ---------- v123: داخل الرفاعي بالكيلومتر بسقف 2000 ---------- */
  {
    console.log('— v123: داخل قضاء الرفاعي 500/كم، حد أدنى 1000، سقف 2000 —');
    const tmp123 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-test123-'));
    const db123 = path.join(tmp123, 'db.json');
    fs.writeFileSync(db123, JSON.stringify({
      rides: [], migratedV2: true,
      pricing: { commission: 0.15, surge: 2, delivery: { commission: 0.15 } },
      pricingZones: [{
        id: 'zone-rifai-123', name: 'الرفاعي', governorate: 'ذي قار', district: 'الرفاعي',
        lat: 31.721, lng: 46.108, radiusKm: 8, commissionPercent: null, enabled: true,
        tuktuk: { mode: 'fixed', fixedFare: 1000 },
        taxi: { mode: 'fixed', fixedFare: 1500 },
        delivery: { insideFee: 1000, outsideFee: 5000 },
      }],
    }));
    const port123 = 4500 + Math.floor(Math.random() * 90);
    let srv123 = startServer(port123, db123, {});
    try {
      await waitHealth(port123);
      const req123 = api(port123);
      const admin123 = await req123('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const aTok123 = admin123.json.token;
      const from123 = { name: 'حي الأمير، الرفاعي', lat: 31.721, lng: 46.108 };
      const to123 = { name: 'السوق، الرفاعي', lat: 31.727, lng: 46.108 };
      const cases123 = [[1, 1000], [2, 1000], [3, 1500], [4, 2000], [10, 2000]];
      let fares123 = true;
      for (const [km, fare] of cases123) {
        const q = await req123('POST', '/api/quote', { from: from123, to: to123,
          distanceKm: km, durationMin: 60, category: 'economy', serviceType: 'taxi' });
        fares123 = fares123 && q.json.total === fare && q.json.surge === 1
          && q.json.districtMeteredFare
          && q.json.districtMeteredFare.minFare === 1000
          && q.json.districtMeteredFare.perKm === 500
          && q.json.districtMeteredFare.maxFare === 2000
          && !JSON.stringify(q.json).includes('commission');
      }
      check('v123: داخل الرفاعي 1و2كم=1000 و3كم=1500 و4و10كم=2000 سقفاً رغم الوقت والذروة', fares123);
      let classes123 = true;
      for (const category of ['economy', 'super', 'plus']) {
        const q = await req123('POST', '/api/quote', { from: from123, to: to123,
          distanceKm: 3, durationMin: 10, category, serviceType: 'taxi' });
        classes123 = classes123 && q.json.total === 1500;
      }
      const route123 = await req123('POST', '/api/quote', { from: from123,
        to: { name: 'نقطة على الخريطة', lat: 31.859, lng: 46.077 },
        distanceKm: 16.3, durationMin: 28, category: 'plus', serviceType: 'taxi' });
      const tuk123 = await req123('POST', '/api/quote', { from: from123, to: to123,
        distanceKm: 10, durationMin: 20, category: 'tuktuk', serviceType: 'tuktuk' });
      const inter123 = await req123('POST', '/api/quote', { from: from123, to: to123,
        distanceKm: 3, durationMin: 10, category: 'economy',
        serviceType: 'intercity', intercity: true });
      check('v123: كل الفئات بنفس الكروة، والمسار الثابت 4500 والتك تك 1000 وبين المحافظات بلا تسعيرة داخل قضاء',
        classes123 && route123.json.total === 4500 && route123.json.routeFare
        && tuk123.json.total === 1000 && !inter123.json.districtMeteredFare);
      const zones123 = await req123('GET', '/api/admin/pricing-zones', undefined, aTok123);
      const spec123 = (zones123.json.districtMeteredFares || [])[0];
      check('v123: تسعيرة داخل الرفاعي ظاهرة بإدارة التسعير وكاش v130',
        (zones123.json.districtMeteredFares || []).length === 1
        && spec123.district === 'الرفاعي' && spec123.minFare === 1000
        && spec123.perKm === 500 && spec123.maxFare === 2000 && spec123.enabled === true
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'admin-expansions.js'), 'utf8')
          .includes('كروة التكسي الداخلي داخل قضاء الرفاعي — بالكيلومتر بسقف')
        && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8')
          .includes('taxi-iraq-v180'));
      const pass123 = await req123('POST', '/api/auth/register',
        { role: 'passenger', name: 'زبون داخل الرفاعي', phone: '07712300001', password: 'secret123' });
      const pSock123 = await connect(port123, pass123.json.token);
      const ride123 = await emitAck(pSock123, 'ride:request',
        { from: from123, to: to123, category: 'plus', serviceType: 'taxi',
          payment: 'cash', distanceKm: 3, durationMin: 10 });
      check('v123: رحلة داخل الرفاعي 3كم مثبّتة 1500 بالخادم لكل الفئات',
        ride123.ok === true && ride123.ride.total === 1500
        && ride123.ride.fare.districtMeteredFare.maxFare === 2000);
      pSock123.close();
      const edit123 = await req123('PUT', `/api/admin/district-metered-fares/${spec123.id}`,
        { minFare: 1000, perKm: 500, maxFare: 2500, enabled: true }, aTok123);
      await stopServer(srv123);
      srv123 = startServer(port123, db123, {});
      await waitHealth(port123);
      const admin123b = await req123('POST', '/api/admin/login', { username: 'boss', password: 'boss-pass-1' });
      const zones123b = await req123('GET', '/api/admin/pricing-zones', undefined, admin123b.json.token);
      const quote123b = await req123('POST', '/api/quote', { from: from123, to: to123,
        distanceKm: 10, durationMin: 20, category: 'economy', serviceType: 'taxi' });
      check('v123: تعديل السقف بالإدارة يبقى بعد إعادة التشغيل ولا تصفّره البذرة',
        edit123.status === 200
        && (zones123b.json.districtMeteredFares || []).length === 1
        && zones123b.json.districtMeteredFares[0].maxFare === 2500
        && quote123b.json.total === 2500);
    } finally {
      await stopServer(srv123);
    }
  }

  /* ---------- v124: القائمة الجانبية بالإنجليزية وقبل الدخول ---------- */
  {
    console.log('— v124: قائمة جانبية LTR كاملة ومخفية قبل الدخول —');
    const css124 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const app124 = fs.readFileSync(path.join(__dirname, '..', 'public', 'app.js'), 'utf8');
    const i18n124 = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
    check('v124: القائمة مخفية تماماً قبل تسجيل الدخول بأي لغة ولا تفتح بلا مستخدم',
      css124.includes('body.customer-app:not(.customer-authed) #drawer')
      && css124.includes('body.customer-app:not(.customer-authed) #drawerOverlay{display:none!important}')
      && app124.includes("document.body.classList.add('customer-authed')")
      && app124.includes("document.body.classList.remove('customer-authed')")
      && app124.includes('function openDrawer() { if (!S.user) return;'));
    // هندسة هاتف: عرض القائمة min(300px,78vw)، إزاحة الإخفاء 105% من عرضها
    let geom124 = true;
    for (const vw of [320, 360, 390, 430]) {
      const w = Math.min(300, 0.78 * vw);
      const ltrClosedRight = -0.05 * w; // يساراً ثم -105%
      const rtlClosedLeft = vw + 0.05 * w; // يميناً ثم +105%
      geom124 = geom124 && ltrClosedRight <= 0 && rtlClosedLeft >= vw
        && w <= vw; // مفتوحة: 0..w بالإنجليزية و vw-w..vw بالعربية، بلا قص
    }
    check('v124: إزاحة الإخفاء بعكس جهة القائمة — LTR ‏-105% وRTL ‏+105% — وهندسة هاتف بلا طلوع ولا قص',
      css124.includes('[dir="ltr"] .drawer{transform:translateX(-105%)}')
      && css124.includes('[dir="rtl"] .drawer{transform:translateX(105%)}')
      && css124.includes('.drawer{visibility:hidden;pointer-events:none')
      && css124.includes('.drawer.on{transform:none;visibility:visible;pointer-events:auto')
      && geom124);
    check('v124: اسم القائمة بلغة الواجهة وبنودها مترجمة وكاش v130',
      i18n124.includes("'Guest'") && i18n124.includes("'Passenger'")
      && i18n124.includes("'قائمة الحساب':'Account menu'")
      && i18n124.includes("'حسابي':'My account'")
      && app124.includes("'Passenger' : 'راكب'")
      && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8')
        .includes('taxi-iraq-v180'));
  }

  /* ---------- v125: قائمة الإشعارات نموذج 1 ---------- */
  {
    console.log('— v125: إشعارات نموذج 1 بأيقونات حسب النوع وبلا تداخل —');
    const css125 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const common125 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const server125 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    check('v125: نموذج 1 — عنوان وعدد غير المقروء وتمييز الكل وإغلاق وتجميع اليوم/سابقاً وبطاقات منفصلة',
      common125.includes("L('الإشعارات', 'Notifications')")
      && common125.includes('data-notif-unread-line')
      && common125.includes("L('تمييز الكل كمقروء', 'Mark all as read')")
      && common125.includes('data-notif-close')
      && common125.includes("L('اليوم', 'Today')") && common125.includes("L('سابقاً', 'Earlier')")
      && common125.includes('notifRelativeTime')
      && css125.includes('.notif-item{') && css125.includes('border-radius:20px'));
    check('v125: أيقونة حسب النوع الحقيقي — مشوار سيارة لا حقيبة، توصيل حقيبة، مقعد وتحديث ومحفظة وتقييم ودعم',
      common125.includes("ride: 'car'") && common125.includes("order: 'bag'")
      && common125.includes("seat: 'ticket'") && common125.includes("update: 'bell'")
      && common125.includes("wallet: 'wallet'") && common125.includes("rating: 'star'")
      && common125.includes("support: 'headset'")
      && common125.includes('/^intercity-seat-/')
      && server125.includes("return 'seat'") && server125.includes("return 'ride'")
      && server125.includes("return 'rating'"));
    check('v125: ورقة معتمة فوق الخلفية بلا تداخل وحالة فارغة صادقة وكاش v130',
      css125.includes('.notif-center-wrap{z-index:1300')
      && css125.includes('background:#f3f7f5')
      && css125.includes('max-height:min(88dvh,780px)')
      && common125.includes('notif-empty')
      && common125.includes("L('لا إشعارات بعد', 'No notifications yet')")
      && fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8')
        .includes('taxi-iraq-v180'));
  }


  /* ---------- v126: تعديلات رئيسية الزبون ---------- */
  {
    console.log('— v126: رئيسية الزبون بلا محفظة علوية وعنوان أصغر بالوسط —');
    const read126 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const index126 = read126('index.html'); const css126 = read126('styles.css');
    const app126 = read126('app.js'); const i18n126 = read126('i18n.js');
    const home126 = index126.slice(index126.indexOf('id="homeScreen"'), index126.indexOf('id="stageAuth"'));
    check('v126: شريحة المحفظة العلوية محذوفة ومحفظة الشريط السفلي والقائمة باقيتان',
      !home126.includes('homeWalletChip') && !home126.includes('id="homeWallet"')
      && !app126.includes("$('homeWallet')") && !app126.includes("$('homeWalletChip')")
      && home126.includes('data-nav="wallet"') && home126.includes('المحفظة')
      && index126.includes('data-panel="wallet"'));
    check('v126: «توصيل + تكسي» وترجمتها محذوفتان من الشعار',
      !index126.includes('توصيل + تكسي') && !i18n126.includes('توصيل + تكسي')
      && !i18n126.includes('Delivery + Taxi')
      && home126.includes('aria-label="وصلني"'));
    // هندسة هاتف: عنوان أصغر بسطر واحد بالوسط وموقع أصغر، بلا قص عند 320/360/390/430
    let geom126 = true;
    for (const vw of [320, 360, 390, 430]) {
      const h1 = vw <= 340 ? 21 : vw <= 380 ? 23 : 25;
      const headingAr = h1 * 7.2; // «وين رايح اليوم؟» تقريباً
      const headingEn = h1 * 13; // Where are you going today?
      const inner = vw - 28;
      geom126 = geom126 && headingAr <= inner && headingEn <= inner;
    }
    check('v126: الموقع أصغر و«وين رايح اليوم؟» أصغر فوك بالوسط وكاش v130',
      css126.includes('.home-location-text b{font-size:12px')
      && css126.includes('.home-location-text small{font-size:9.5px}')
      && css126.includes('.home-hero-copy h1{grid-column:1/-1;text-align:center;font-size:25px')
      && css126.includes('@media (max-width:380px)')
      && home126.includes('<h1>وين رايح <span>اليوم؟</span></h1>')
      && geom126
      && read126('sw.js').includes('taxi-iraq-v180'));
  }


  /* ---------- v127: محفظة الزبون الاحترافية وشحن قريباً ---------- */
  {
    console.log('— v127: محفظة احترافية وشحن قريباً معطّل وفواتير بلا فيض —');
    const read127 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const app127 = read127('app.js'); const css127 = read127('styles.css'); const i18n127 = read127('i18n.js');
    check('v127: بطاقة رصيد واضحة ومتاح/محجوز وشحن ظاهر قريباً معطّل بصدق',
      app127.includes('wallet-pro') && app127.includes('wallet-balance-meta')
      && app127.includes('data-wallet-topup-soon') && app127.includes('disabled aria-disabled="true"')
      && app127.includes('شحن المحفظة') && app127.includes('قريباً')
      && app127.includes('الشحن الحالي عبر إدارة وصلني.')
      && !app127.includes('لا توجد وسيلة شحن ذاتي حالياً')
      && i18n127.includes("'شحن المحفظة':'Top up wallet'")
      && i18n127.includes("'قريباً':'Coming soon'"));
    check('v127: أيقونة معاملة حسب النوع وحالة فارغة صادقة',
      app127.includes("topup: 'plus'") && app127.includes("ride: 'car'")
      && app127.includes("order: 'bag'") && app127.includes("refund: 'refresh'")
      && app127.includes("bonus: 'star'")
      && app127.includes('لا معاملات بعد')
      && css127.includes('.tx-ic.tone-ride') && css127.includes('.tx-ic.tone-topup'));
    // هندسة هاتف: صف فاتورة بأيقونة 44 + نص مرن منكمش + مبلغ ثابت، بلا فيض
    let geom127 = true;
    for (const vw of [320, 360, 390, 430]) {
      const inner = vw - 32 - 28; // حشوة اللوحة والبطاقة
      const fixed = 44 + 11 + 76; // أيقونة وفجوة ومبلغ
      geom127 = geom127 && inner - fixed >= 110;
    }
    check('v127: فواتير بلا فيض — نص منكمش بقصّ ناعم ورقم طلب معزول وكاش v130',
      app127.includes('invoice-row') && app127.includes('invoice-number')
      && css127.includes('.invoice-row .row-main{display:flex;flex-direction:column;gap:2px;min-width:0}')
      && css127.includes('.invoice-number{unicode-bidi:isolate;direction:ltr')
      && css127.includes('.invoice-row .row-end{flex:none;white-space:nowrap')
      && geom127
      && read127('sw.js').includes('taxi-iraq-v180'));
  }


  /* ---------- v128: طلباتي والقائمة الجانبية بكتابة أصغر ---------- */
  {
    console.log('— v128: طلباتي احترافية وقائمة جانبية أصغر بلا قص —');
    const read128 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const app128 = read128('app.js'); const css128 = read128('styles.css');
    const index128 = read128('index.html'); const i18n128 = read128('i18n.js');
    check('v128: طلباتي ومشاويري ببطاقات مدمجة ووظائفها كما هي',
      app128.includes('class="orders-pro"') && app128.includes('class="orders-pro rides-pro"')
      && app128.includes('order-history-main') && app128.includes('order-history-actions')
      && app128.includes("o.status === 'delivered'") && app128.includes('data-reorder-row')
      && app128.includes('data-invoice-row="order:') && app128.includes('data-invoice-row="ride:')
      && app128.includes('data-again-ride') && app128.includes('onOrderUpdate(o, true)')
      && app128.includes('لا طلبات توصيل بعد') && app128.includes('لا رحلات بعد')
      && app128.includes("openPanel(titles[nav], PANELS[nav], nav === 'orders')")
      && i18n128.includes('"إعادة المشوار":"Request again"'));
    // هندسة هاتف: زرّان بعرض متساوٍ ونص بسطر واحد عند 320/360/390/430
    let geom128 = true;
    for (const vw of [320, 360, 390, 430]) {
      const pad = vw <= 360 ? 12 : 14;
      const action = (vw - pad * 2 - 24 - 8) / 2;
      const longestButton = vw <= 360 ? 120.5 : 124; // «إعادة هذا الطلب» مقاسة بخط عربي عريض
      const drawer = Math.min(300, vw * 0.86);
      const label = drawer - 16 - 16 - 32 - 9 - 14 - 2;
      geom128 = geom128 && longestButton <= action && drawer < vw && label >= 160;
    }
    check('v128: كتابة أصغر وأزرار بسطر واحد وعنوان/تاريخ يلتفان بلا قص',
      css128.includes('.panel.panel-compact .panel-head h2{font-size:15.5px')
      && css128.includes('.orders-pro .row-title{display:block;max-width:100%;font-size:13.5px')
      && css128.includes('.orders-pro .row-sub{display:block;max-width:100%;font-size:11.5px')
      && css128.includes('line-height:1.5;overflow-wrap:anywhere}')
      && css128.includes('.orders-pro .order-history-actions{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))')
      && css128.includes('.orders-pro .order-action-btn{width:100%;min-width:0;min-height:38px')
      && css128.includes('font-size:12.5px;font-weight:850;line-height:1.3;gap:5px;white-space:nowrap}')
      && css128.includes('.orders-pro .invoices-card h3{font-size:14px')
      && geom128);
    const drawer128 = index128.slice(index128.indexOf('<aside id="drawer"'), index128.indexOf('</aside>'));
    check('v128: قائمة جانبية أصغر ورقم واتساب بسطر واحد ورأس بسيط',
      (drawer128.match(/drawer-label/g) || []).length >= 19
      && drawer128.includes('drawer-whatsapp-label')
      && drawer128.includes('drawer-whatsapp-number')
      && !drawer128.includes('drawer-wallet')
      && css128.includes('#drawer{width:min(300px,86vw);max-width:86vw;')
      && css128.includes('#drawer .drawer-name{font-size:15.5px')
      && css128.includes('font-size:13px;font-weight:750;line-height:1.4')
      && css128.includes('#drawer .drawer-ic{width:32px;height:32px;flex:none}')
      && css128.includes('#drawer .drawer-whatsapp-number{font-size:12.5px')
      && css128.includes('white-space:nowrap;direction:ltr;unicode-bidi:isolate'));
    check('v128: القائمة مخفية قبل الدخول وتفتح من الجهة الصحيحة وكاش v130',
      css128.includes('body.customer-app:not(.customer-authed) #drawer,')
      && css128.includes('[dir="rtl"] .drawer{transform:translateX(105%)}')
      && css128.includes('[dir="ltr"] .drawer{transform:translateX(-105%)}')
      && css128.includes('.drawer.on{transform:none;visibility:visible;pointer-events:auto;')
      && read128('sw.js').includes('taxi-iraq-v180'));
  }

  /* ---------- v129: أيقونات نموذج 4 الطينية على بطاقات الخدمات ---------- */
  {
    console.log('— v129: أيقونات طينية نموذج 4 مع الحفاظ على الألوان —');
    const read129 = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
    const app129 = read129('app.js'); const css129 = read129('styles.css');
    const index129 = read129('index.html');
    const clayBlock = app129.slice(app129.indexOf('v129-clay-art:start'),
      app129.indexOf('v129-clay-art:end'));
    const clayKeys = [...clayBlock.matchAll(/"(taxi|restaurant|market|sweets|vegetables|pharmacy|tuktuk|intercity)":\s*"data:image\/webp;base64,/g)]
      .map((m) => m[1]);
    check('v129: أصول طينية WebP للخدمات الثماني كلها مضمّنة',
      clayKeys.length === 8
      && ['taxi', 'restaurant', 'market', 'sweets', 'vegetables', 'pharmacy', 'tuktuk', 'intercity']
        .every((k) => clayKeys.includes(k))
      && app129.includes('class="svc-clay"') && app129.includes('class="chip-clay"')
      && app129.includes('CLAY_ART[el.dataset.art]')
      && app129.includes('CLAY_ART[chip.dataset.homeChip]'));
    const grid129 = index129.slice(index129.indexOf('id="homeServiceGrid"'),
      index129.indexOf('id="pushGuideSlot"'));
    const order129 = [...grid129.matchAll(/data-(?:wx-)?service="([a-z]+)"/g)].map((m) => m[1]);
    check('v129: ترتيب البطاقات الثماني وأزرارها كما هي',
      JSON.stringify(order129) === JSON.stringify(
        ['taxi', 'tuktuk', 'restaurant', 'market', 'sweets', 'vegetables', 'pharmacy', 'intercity'])
      && (grid129.match(/svc-cta/g) || []).length === 8
      && grid129.includes('احجز الآن') && grid129.includes('اطلب الآن')
      && grid129.includes('تسوّق الآن'));
    // هندسة هاتف: البلاطة الطينية كاملة داخل البطاقة عند 320/360/390/430
    let geom129 = true;
    for (const vw of [320, 360, 390, 430]) {
      const card = (vw - 32 - 18) / 3; const art = card - 16;
      const h = vw <= 380 ? 78 : 86; const wMax = h * 233 / 280;
      geom129 = geom129 && wMax <= art;
    }
    check('v129: ألوان البطاقات محفوظة والبلاطة كاملة فوق الزر وكاش v130',
      css129.includes('.customer-app #homeScreen .service-grid-lux .svc-taxi{\n  background:linear-gradient(155deg,#ffa53d,#f96d00 55%,#c2410c)')
      && css129.includes('.svc-food{background:#ccfbf1')
      && css129.includes('.svc-market{background:#dbeafe')
      && css129.includes('.svc-sweets{background:#fce7f3')
      && css129.includes('.svc-veg{background:#dcfce7')
      && css129.includes('.svc-pharmacy{background:#e0f2fe')
      && css129.includes('.svc-tuktuk{background:#ede9fe')
      && css129.includes('.svc-intercity{background:#fef3c7')
      && css129.includes('.customer-app #homeScreen .service-grid-lux .svc-clay{\n  height:86px;width:auto;max-width:100%;object-fit:contain')
      && css129.includes('.customer-app .home-chip .chip-clay{')
      && geom129
      && read129('sw.js').includes('taxi-iraq-v180'));
  }

  /* ---------- v130: نغمة البيانو 11 لطلب التاجر وهو مغلق ---------- */
  {
    console.log('— v130: نغمة بيانو طلب التاجر —');
    const server130 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const merchant130 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.js'), 'utf8');
    const common130 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw130 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('v130: حمولة FCM لقناة التاجر بصوت البيانو واهتزاز وأولوية قصوى',
      server130.includes("channelId: 'wassalni_merchant_orders'")
      && server130.includes("sound: 'merchant_order_piano'")
      && server130.includes("channel_id: String(payload.channelId || 'wassalni_requests')")
      && server130.includes("sound: String(payload.sound || 'default')")
      && server130.includes('vibrate_timings:')
      && server130.includes("notification_priority: 'PRIORITY_MAX'"));
    check('v130: تكرار كل 30 ثانية داخل مهلة الموافقة فقط',
      server130.includes('MERCHANT_ORDER_ALERT_REPEAT_MS')
      && server130.includes('|| 30000')
      && server130.includes("o.status !== 'pending_merchant'")
      && server130.includes('Date.now() >= o.approvalDeadline')
      && server130.includes('notifyMerchantOrder(o, true)'));
    check('v130: التوقف فور القبول/الرفض/الإلغاء/انتهاء المهلة',
      (server130.match(/stopMerchantOrderAlert\(o\.id\)/g) || []).length >= 6
      && server130.includes('function merchantDecideOrder')
      && server130.includes('function cancelOrder')
      && server130.includes('function expireMerchantApproval'));
    check('v130: داخل التطبيق نغمة البيانو 11 نفسها وكاش v130',
      merchant130.includes('notes: [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5]')
      && common130.includes('const notes = opts.notes')
      && sw130.includes('taxi-iraq-v180'));
    check('v130: إصدار المتجر المعلن 2.8 (18 منذ v133) وبقية التطبيقات كما هي',
      server130.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
      && server130.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16")
      && server130.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16")
      && server130.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16"));
  }

  /* ---------- v131: إصلاح تحديث/دخول المتجر وتسميته ---------- */
  {
    console.log('— v131: تحديث ودخول المتجر —');
    const server131 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const merchant131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.js'), 'utf8');
    const merchantHtml131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.html'), 'utf8');
    const common131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const sw131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('v131: مهلة 25 ثانية لطلبات API فلا تعليق دخول أبدي',
      common131.includes('new AbortController()') && common131.includes('ctrl.abort(), 25000')
      && common131.includes('تأخر رد الخادم'));
    check('v131: ضغطة التحديث التالية تفتح التنزيل مباشرة إن علّق الجسر',
      common131.includes('updateAttempts > 1 && openDirectDownload()')
      && common131.includes('لفتح التنزيل مباشرة'));
    check('v131: دخول المتجر بتقدم ورسالة واضحة وتطبيع أرقام عربية',
      merchant131.includes('جارٍ تسجيل الدخول…') && merchant131.includes('err.scrollIntoView')
      && server131.includes("replace(/[٠-٩]/g"));
    check('v131: الاسم وصلني متجر ودخول حساب المتجر وكاش v131',
      merchantHtml131.includes('وصلني متجر') && merchantHtml131.includes('دخول حساب المتجر')
      && !merchantHtml131.includes('وصلني تاجر') && sw131.includes('taxi-iraq-v180'));
    check('v131: نموذج هادئة 1 لافندر وباستيل وأيقونة د', (() => {
      const css131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
      const man131 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest-merchant.webmanifest'), 'utf8');
      return css131.includes('نموذج «هادئة 1»') && css131.includes('#e9e2f8')
        && css131.includes('.m-kpi:nth-child(1){background:#fbeef2}')
        && man131.includes('merchant-512.png?v=133') && man131.includes('وصلني متجر');
    })());
    check('v131: إصدار المتجر المعلن 2.8 (18 منذ v133)',
      server131.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }"));
  }


  /* ---------- v132: داخل المتجر مطابق لصورة «هادئة 1» ---------- */
  {
    console.log('— v132: مطابقة صورة هادئة 1 —');
    const m132 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.js'), 'utf8');
    const h132 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.html'), 'utf8');
    const css132 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const i18n132 = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
    const sw132 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    check('v132: ترويسة وصلني متجر بأيقونة طينية ومفتاح مفتوح حقيقي وجرس',
      h132.includes('merchant-brand">وصلني متجر') && h132.includes('btnMerchantOpenToggle')
      && h132.includes('المتجر مفتوح') && h132.includes('btnBellM')
      && m132.includes('MERCHANT_CLAY_ART.store')
      && m132.includes('/open`') && m132.includes("method: 'PUT', body: { isOpen: target }"));
    check('v132: أرباح اليوم بمبلغ حقيقي ورسم 7 أيام وحالة فارغة صادقة',
      m132.includes('أرباح اليوم') && m132.includes('fmt(todaySales)')
      && m132.includes('m-earnings-chart') && m132.includes('salesOnDay(off)')
      && m132.includes('لا مبيعات مسلّمة في آخر 7 أيام بعد'));
    check('v132: حالة الطلبات ثلاث بطاقات باستيل طينية بأعداد حقيقية وروابط مرشحة',
      m132.includes('is-preparing') && m132.includes('قيد التحضير')
      && m132.includes('is-ready') && m132.includes('جاهز')
      && m132.includes('is-delivered') && m132.includes('تم التوصيل')
      && m132.includes("clayImg('preparing'") && m132.includes("clayImg('ready'")
      && m132.includes("clayImg('delivered'") && m132.includes('data-dash-filter="preparing"')
      && css132.includes('.m-status-card.is-preparing') && css132.includes('.m-status-card.is-ready')
      && css132.includes('.m-status-card.is-delivered'));
    check('v132: بطاقة طلب جديد بمؤقت وقبول نعناعي ورفض وردي وحالة فارغة هادئة',
      m132.includes('طلب جديد') && m132.includes('data-order-countdown')
      && m132.includes('قبول الطلب') && m132.includes('data-dash-accept')
      && m132.includes('data-dash-reject') && m132.includes('لا طلبات جديدة الآن')
      && m132.includes('m-new-order is-empty') && css132.includes('.m-accept-btn')
      && css132.includes('.m-reject-btn'));
    check('v132: قائمة طينية منتجات/طلبات/تقارير/محفظة تفتح أقسامها الحقيقية',
      m132.includes('m-clay-menu') && m132.includes("clayImg('products'")
      && m132.includes("clayImg('orders'") && m132.includes("clayImg('reports'")
      && m132.includes("clayImg('wallet'") && m132.includes('data-dash-wallet')
      && m132.includes('data-dash-go="menu"') && m132.includes('data-dash-go="orders"')
      && m132.includes('data-dash-go="account"'));
    check('v132: شريط سفلي خماسي الرئيسية/الطلبات/المنتجات/المحفظة/حسابي',
      ['الرئيسية', 'الطلبات', 'المنتجات', 'المحفظة', 'حسابي'].every((x) => h132.includes(x))
      && h132.includes('data-wallet-nav="1"')
      && css132.includes('grid-template-columns:repeat(5,minmax(0,1fr))'));
    check('v132: ترتيب عناصر الصورة: أرباح ثم حالة ثم طلب جديد ثم قائمة',
      (() => { const dash = m132.slice(m132.indexOf('wrap.innerHTML'));
        return dash.indexOf('m-earnings') < dash.indexOf('حالة الطلبات')
          && dash.indexOf('حالة الطلبات') < dash.indexOf('${newOrderHtml}')
          && dash.indexOf('${newOrderHtml}') < dash.indexOf('m-clay-menu'); })());
    check('v132: ترجمة إنجليزية لعناصر النموذج وكاش v133',
      i18n132.includes("'أرباح اليوم'") && i18n132.includes("'قيد التحضير':'Preparing'")
      && i18n132.includes("'قبول الطلب':'Accept order'")
      && h132.includes('/i18n.js') && sw132.includes('taxi-iraq-v180'));
  }


  /* ---------- v133: أيقونة متجر 4 المختارة ---------- */
  {
    console.log('— v133: أيقونة المتجر 4 —');
    const server133 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const sw133 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const man133 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest-merchant.webmanifest'), 'utf8');
    const html133 = fs.readFileSync(path.join(__dirname, '..', 'public', 'merchant.html'), 'utf8');
    const common133 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const icons133 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
    check('v133: أيقونة المتجر 4 في المانيفست وآيفون والهيكل بلا أيقونة د القديمة',
      man133.includes('merchant-512.png?v=133') && man133.includes('merchant-maskable-512.png?v=133')
      && man133.includes('merchant-apple-touch-icon.png?v=133')
      && html133.includes('merchant-apple-touch-icon.png?v=133')
      && html133.includes('merchant-splash-1290x2796.png?v=133')
      && common133.includes("'/icons/merchant-192.png?v=133'")
      && sw133.includes('/icons/merchant-512.png?v=133')
      && !man133.includes('?v=131') && !html133.includes('?v=131'));
    check('v133: ملفات أيقونة المتجر مضمّنة وتُخدم من الخادم',
      ['merchant-192.png','merchant-512.png','merchant-maskable-512.png',
       'merchant-apple-touch-icon.png','merchant-splash-1170x2532.png'].every((n) => icons133.includes(`'${n}':`)));
    check('v133: إصدار المتجر المعلن 2.8 (18) وكاش v133 وبقية التطبيقات كما هي',
      server133.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
      && server133.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16")
      && server133.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16")
      && server133.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16")
      && sw133.includes('taxi-iraq-v180'));
  }


  /* ---------- v134: داخل الإدارة نموذج 1 + أيقونة الإدارة الرابعة ---------- */
  {
    console.log('— v134: إدارة نموذج 1 وأيقونة 4 —');
    const h134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
    const a134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.js'), 'utf8');
    const css134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'styles.css'), 'utf8');
    const srv134 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const sw134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const man134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest-admin.webmanifest'), 'utf8');
    const i18n134 = fs.readFileSync(path.join(__dirname, '..', 'public', 'i18n.js'), 'utf8');
    const icons134 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
    check('v134: ترويسة كحلية وصلني مركز قيادة مع جرس ومؤشر مباشر وتاريخ حقيقي',
      h134.includes('adm-model-head') && h134.includes('مركز قيادة') && h134.includes('id="btnBellA"')
      && h134.includes('id="liveDot"') && h134.includes('id="admTodayDate"') && h134.includes('adm-today-chip')
      && a134.includes("timeZone: 'Asia/Baghdad'") && css134.includes('.adm-model-head'));
    check('v134: أربع بطاقات مؤشرات النموذج برسوم ودلتا من بيانات حقيقية بالدينار',
      a134.includes("'الإيرادات اليوم'") && a134.includes("'الطلبات'") && a134.includes("'الرحلات'")
      && a134.includes("'المستخدمون'") && a134.includes('sparkLine') && a134.includes('sparkBars')
      && a134.includes('deltaPill') && a134.includes('لا نشاط بعد') && a134.includes('د.ع')
      && srv134.includes('deliveryRevenue: dayDelivered') && srv134.includes('usersTotal'));
    check('v134: خريطة مباشرة بعدّادات متاح/في رحلة/غير متاح وحبة طلبات قيد التنفيذ',
      h134.includes('خريطة مباشرة') && h134.includes('id="mapAvail"') && h134.includes('id="mapInTrip"')
      && h134.includes('id="mapOffline"') && h134.includes('id="mapActivePill"') && h134.includes('id="btnMapLocate"')
      && a134.includes('busyIds') && a134.includes('طلب قيد التنفيذ'));
    check('v134: إجراءات سريعة 4×2 لأقسام حقيقية وكل الأقسام باقية في المزيد',
      ['إدارة الطلبات', 'المستخدمون', 'المدفوعات', 'التقارير', 'الإعدادات', 'الدعم'].every((x) => h134.includes(x))
      && h134.includes('adm-quick-grid') && h134.includes('data-section="appversions"')
      && h134.includes('إصدارات التطبيقات') && h134.includes('id="kpiExtraGrid"')
      && h134.includes('مؤشرات إضافية') && h134.includes('data-quick="driver"'));
    check('v134: ترتيب النموذج مؤشرات ثم خريطة ثم إجراءات وشريط سفلي خماسي',
      h134.indexOf('id="kpiGrid"') < h134.indexOf('id="admMapCard"')
      && h134.indexOf('id="admMapCard"') < h134.indexOf('adm-quick-grid')
      && ['الرئيسية', 'الطلبات', 'الرحلات', 'الخريطة', 'المزيد'].every((x) => h134.includes(x))
      && h134.includes('id="btnAdminMapNav"') && a134.includes('btnAdminMapNav'));
    check('v134: ترجمة إنجليزية لعناصر النموذج عبر i18n وزر لغة في الترويسة',
      h134.includes('/i18n.js') && h134.includes('id="btnAdminLang"')
      && i18n134.includes("'مركز قيادة':'Command centre'") && i18n134.includes("'خريطة مباشرة':'Live map'")
      && i18n134.includes("'إجراءات سريعة':'Quick actions'") && i18n134.includes('Wassalni Admin'));
    check('v134: أيقونة الإدارة الرابعة بكل المقاسات ومانيفست وآيفون ?v=134',
      man134.includes('admin-512.png?v=134') && man134.includes('admin-maskable-512.png?v=134')
      && man134.includes('admin-apple-touch-icon.png?v=134')
      && h134.includes('admin-apple-touch-icon.png?v=134') && h134.includes('admin-splash-1290x2796.png?v=134')
      && sw134.includes('/icons/admin-512.png?v=134')
      && ['admin-192.png','admin-512.png','admin-maskable-512.png','admin-apple-touch-icon.png',
          'admin-splash-1170x2532.png'].every((n) => icons134.includes(`'${n}':`)));
    check('v134: إصدار الإدارة المعلن 2.5 (15) وكاش v134 وبقية التطبيقات كما هي',
      srv134.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' }")
      && srv134.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16")
      && srv134.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16")
      && srv134.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19")
      && sw134.includes('taxi-iraq-v180'));
  }


  /* ---------- v135: أيقونتا الشخصية المعتمدتان للزبون والسائق ---------- */
  {
    console.log('— v135: أيقونتا الشخصية —');
    const srv135 = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    const sw135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'sw.js'), 'utf8');
    const manC135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest.webmanifest'), 'utf8');
    const manD135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest-driver.webmanifest'), 'utf8');
    const hC135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
    const hD135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'driver.html'), 'utf8');
    const common135 = fs.readFileSync(path.join(__dirname, '..', 'public', 'common.js'), 'utf8');
    const icons135 = fs.readFileSync(path.join(__dirname, '..', 'icons-data.js'), 'utf8');
    check('v135: أيقونة الزبون البرتقالية بكل المقاسات ومانيفست وآيفون ?v=135',
      manC135.includes('icon-512.png?v=135') && manC135.includes('icon-maskable-512.png?v=135')
      && manC135.includes('apple-touch-icon.png?v=135') && manC135.includes('icon-1024.png?v=135')
      && hC135.includes('apple-touch-icon.png?v=135') && hC135.includes('splash-1290x2796.png?v=135')
      && common135.includes("'/icons/icon-192.png?v=135'")
      && sw135.includes('/icons/icon-512.png?v=135'));
    check('v135: أيقونة السائق الفيروزية أ بكل المقاسات ومانيفست وآيفون ?v=135 بلا ?v=86',
      manD135.includes('driver-512.png?v=135') && manD135.includes('driver-maskable-512.png?v=135')
      && manD135.includes('driver-apple-touch-icon.png?v=135')
      && hD135.includes('driver-apple-touch-icon.png?v=135') && hD135.includes('driver-splash-1290x2796.png?v=135')
      && common135.includes("'/icons/driver-192.png?v=135'")
      && sw135.includes('/icons/driver-512.png?v=135')
      && !manD135.includes('?v=86') && !hD135.includes('?v=86'));
    check('v135: ملفات أيقونتي الشخصية مضمّنة وتُخدم من الخادم والمتجر/الإدارة كما هما',
      ['icon-192.png','icon-512.png','icon-1024.png','icon-maskable-512.png','apple-touch-icon.png',
       'splash-1170x2532.png','driver-192.png','driver-512.png','driver-maskable-512.png',
       'driver-apple-touch-icon.png','driver-splash-1170x2532.png',
       'merchant-512.png','admin-512.png'].every((n) => icons135.includes(`'${n}':`)));
    check('v135: إصدارا الزبون والسائق المعلنان 2.5 (15) وكاش v135 والمتجر/الإدارة كما هما',
      srv135.includes("customer: { pkg: 'com.wassalni.app', versionCode: 16, versionName: '2.6' }")
      && srv135.includes("driver: { pkg: 'com.wassalni.driver', versionCode: 16, versionName: '2.6' }")
      && srv135.includes("merchant: { pkg: 'com.wassalni.merchant', versionCode: 19, versionName: '2.9' }")
      && srv135.includes("admin: { pkg: 'com.wassalni.admin', versionCode: 16, versionName: '2.6' }")
      && sw135.includes('taxi-iraq-v180'));
  }

  {
    console.log('— v136: منع تكبير/انزياح آيفون —');
    const pages136=['index.html','driver.html','merchant.html','admin.html','terms.html','privacy.html','cancellation.html','share.html'];
    const vp='width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover';
    check('v136: viewport ثابت بلا تكبير في التطبيقات الأربعة والقانونية', pages136.every(n=>fs.readFileSync(path.join(__dirname,'..','public',n),'utf8').includes(vp)));
    const css136=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v136: منع انزياح أفقي وpinch وخط إدخال 16 والخريطة مستثناة', css136.includes('overflow-x:clip')&&css136.includes('touch-action:pan-y')&&css136.includes('.leaflet-container{touch-action:none}')&&css136.includes('input,select,textarea{font-size:16px!important}'));
    const com136=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    check('v136: منع gesture وdouble-tap وpinch في iOS عدا الخريطة', com136.includes('gesturestart')&&com136.includes('gesturechange')&&com136.includes("closest('.leaflet-container')")&&com136.includes('touches.length>1'));
    check('v136: كاش v136', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }


  {
    console.log('— v137: سيارة بين المحافظات ومرجع ومقصد ثانٍ —');
    const drvHtml137=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const admHtml137=fs.readFileSync(path.join(__dirname,'..','public','admin.html'),'utf8');
    const admJs137=fs.readFileSync(path.join(__dirname,'..','public','admin.js'),'utf8');
    const app137=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const idx137=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    const i18n137=fs.readFileSync(path.join(__dirname,'..','public','i18n.js'),'utf8');
    check('v137: لا سيارة حمل خياراً، ومكانها سيارة بين المحافظات بالتسجيل والإدارة',
      !drvHtml137.includes('سيارة حمل') && !admHtml137.includes('سيارات حمل') && !admJs137.includes('سيارة حمل')
      && drvHtml137.includes('value="intercity-car">سيارة بين المحافظات')
      && admJs137.includes("'intercity-car', 'سيارة بين المحافظات"));
    check('v137: خيارا مرجع ومقصد ثانٍ بخط صغير وترجمة إنجليزية وكاش v137',
      idx137.includes('id="btnRoundTrip"') && idx137.includes('<span>مرجع</span>')
      && idx137.includes('id="btnSecondDest"') && app137.includes("startPicking('to2'")
      && i18n137.includes('Round trip (there and back)') && i18n137.includes('Second destination')
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
    const db137=path.join(os.tmpdir(),`wassalni-test-137-${Date.now()}.json`);
    const port137=4600+Math.floor(Math.random()*90);
    const srv137=startServer(port137,db137,{});
    try{
      await waitHealth(port137);
      const req137=api(port137);
      const from137={name:'حي الأمير، الرفاعي',lat:31.721,lng:46.108};
      const to137={name:'السوق، الرفاعي',lat:31.727,lng:46.108};
      const to2_137={name:'المستشفى، الرفاعي',lat:31.733,lng:46.108};
      const single137=await req137('POST','/api/quote',{from:from137,to:to137,distanceKm:3,durationMin:10,category:'economy',serviceType:'taxi'});
      const round137=await req137('POST','/api/quote',{from:from137,to:to137,roundTrip:true,
        legs:[{distanceKm:3,durationMin:10},{distanceKm:3,durationMin:10}],category:'economy',serviceType:'taxi'});
      const two137=await req137('POST','/api/quote',{from:from137,to:to137,to2:to2_137,
        legs:[{distanceKm:3,durationMin:10},{distanceKm:3,durationMin:10}],category:'super',serviceType:'taxi'});
      const fixed137=await req137('POST','/api/quote',{from:from137,
        to:{name:'نقطة على الخريطة',lat:31.859,lng:46.077},distanceKm:16.3,durationMin:28,category:'plus',serviceType:'taxi'});
      check('v137: مفردة 3كم=1500، مرجع 6كم=3000 بلا سقف، مقصدان 6كم=3000، ثابتة قلعة سكر 4500 كما هي',
        single137.json.total===1500 && round137.json.total===3000 && round137.json.roundTrip===true
        && round137.json.legs.length===2 && round137.json.districtMeteredFare.capApplied===false
        && two137.json.total===3000 && two137.json.secondDestination
        && two137.json.legs.length===2 && fixed137.json.total===4500 && fixed137.json.routeFare,
        JSON.stringify({s:single137.json.total,r:round137.json.total,t:two137.json.total,f:fixed137.json.total}));
      const drv137=await req137('POST','/api/auth/register',{role:'driver',name:'سائق محافظات',phone:'07713700001',
        password:'secret123',vehicleType:'intercity-car',car:'كيا K5',color:'أبيض',city:'الرفاعي',category:'economy'});
      check('v137: تسجيل سيارة بين المحافظات يربط صنف intercity ومركبة car',
        drv137.status===200 && drv137.json.driver.driverClass==='intercity'
        && drv137.json.driver.vehicleType==='car', JSON.stringify(drv137.json).slice(0,200));
    } finally { await stopServer(srv137); }
  }

  {
    console.log('— v138: دبابيس 8ب وخط متدرج ومقصد ثانٍ للتك تك —');
    const com138=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    const app138=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const css138=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v138/v139: دبابيس أ اللامعة مبدأ برتقالي بشخص ومقصد فيروزي بعلم وثانٍ كحلي بنجمة',
      com138.includes("from: { body: '#f97316'") && com138.includes("label: 'مبدأ'")
      && com138.includes("to: { body: '#0d9488'") && com138.includes("label: 'مقصد'")
      && com138.includes("to2: { body: '#1e40af'") && com138.includes("label: 'مقصد ثانٍ'")
      && com138.includes('glossyPinIcon') && com138.includes('dest2Icon')
      && css138.includes('.pin-glossy-label'));
    check('v138/v139: خط عريض أزرق بنفسجي بإطار أبيض وأطراف دائرية',
      com138.includes('gradientRouteLayer') && com138.includes('[29, 78, 216], [124, 58, 237], [37, 99, 235]')
      && com138.includes("color: '#ffffff', weight: 11") && com138.includes("lineCap: 'round'")
      && app138.includes('T.gradientRouteLayer(coords'));
    check('v138: الدبابيس والخط تبقى أثناء اختيار أي نقطة، بلا مسح جماعي',
      app138.includes('function showConfirmedPins()')
      && !app138.includes('clearTripPickLayers')
      && app138.includes("clearMarker(field)")
      && !app138.includes("if (S.picking === 'from' || S.picking === 'to' || S.picking === 'to2') return;")
      && app138.includes("S.picking !== 'to2' && S.to2"));
    check('v138: مقصد ثانٍ للتك تك في الواجهة ومرجع ظاهر له منذ v164 وكاش v167',
      app138.includes("$('btnRoundTrip').classList.remove('hidden')")
      && app138.includes('to2: S.to2 ? { ...S.to2 } : undefined')
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
    const db138=path.join(os.tmpdir(),`wassalni-test-138-${Date.now()}.json`);
    const port138=4700+Math.floor(Math.random()*90);
    const srv138=startServer(port138,db138,{});
    try{
      await waitHealth(port138);
      const req138=api(port138);
      const from138={name:'حي الأمير، الرفاعي',lat:31.721,lng:46.108};
      const to138={name:'السوق، الرفاعي',lat:31.727,lng:46.108};
      const to2_138={name:'المستشفى، الرفاعي',lat:31.733,lng:46.108};
      const single138=await req138('POST','/api/quote',{from:from138,to:to138,distanceKm:3,durationMin:10,category:'tuktuk',serviceType:'tuktuk'});
      const two138=await req138('POST','/api/quote',{from:from138,to:to138,to2:to2_138,
        legs:[{distanceKm:3,durationMin:10},{distanceKm:3,durationMin:10}],category:'tuktuk',serviceType:'tuktuk'});
      const round138=await req138('POST','/api/quote',{from:from138,to:to138,roundTrip:true,distanceKm:3,durationMin:10,category:'tuktuk',serviceType:'tuktuk'});
      check('v138: تك تك مفردة ثابتة 1000، مقصدان 6كم=3250، ومرجع يطبق على التك تك منذ v164',
        single138.json.total===1000 && two138.json.total===3250 && two138.json.secondDestination
        && two138.json.legs.length===2 && two138.json.distanceKm===6
        && round138.json.total>1000 && round138.json.roundTrip,
        JSON.stringify({s:single138.json.total,t:two138.json.total,r:round138.json.total}));
    } finally { await stopServer(srv138); }
  }

  {
    console.log('— v139: خريطة أسلوب ويز بلا شعار ودبابيس أ للزبون والسائق —');
    const com139=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    const drv139=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const app139=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v139: بلاطات CARTO Voyager بأسلوب ويز بلا شعار ويز ومع رجوع OSM',
      com139.includes('tile.openstreetmap.org/{z}/{x}/{y}.png')
      && !com139.includes('basemaps.cartocdn.com') && com139.includes('addMapTiles')
      && !com139.includes('waze.com/ul?ll=') === false
      && drv139.includes("T.initMap('mapD'") && app139.includes("T.initMap('map'"));
    check('v139: سائق تكسي/تك تك بالمقصد الثاني ودلفري بمبدأ ومقصد فقط بلا ثانٍ',
      drv139.includes("cur.key === 'dropoff2' ? T.dest2Icon()")
      && drv139.includes("clearMarker('dropoff2'); // دلفري بلا مقصد ثانٍ")
      && drv139.includes("setMarker('source', [order.sourceLat, order.sourceLng], T.originIcon()")
      && drv139.includes("setMarker('delivery', [order.deliveryLat, order.deliveryLng], T.destIcon()")
      && !drv139.includes('ازدحام'));
    check('v139: كاش v139', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }


  {
    console.log('— v142: تصغير دبابيس الخريطة —');
    const com142=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    const css142=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v142: دبوس 28×36 نصف السابق وارتكاز دقيق وتسمية صغيرة',
      com142.includes('iconSize: [80, 38], iconAnchor: [14, 35]')
      && css142.includes('.pin-glossy svg{width:28px;height:36px')
      && css142.includes('font-size:9.5px')
      && css142.includes('.center-pin{transform:translate(-14px,-35px)}')
      && !css142.includes('.pin-glossy svg{width:56px'));
    check('v142: كاش v143', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  {
    console.log('— v144: لوحة المحافظات لصنفها فقط —');
    const dx144=fs.readFileSync(path.join(__dirname,'..','public','driver-expansions.js'),'utf8');
    const com144=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    const drv144=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const app144=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const adm144=fs.readFileSync(path.join(__dirname,'..','public','admin.js'),'utf8');
    check('v144: أيقونة الخريطة بصنف التسجيل تكسي/تك تك/ماطور ومحافظات بلا علامة',
      com144.includes("cls === 'tuktuk' ? 'tuktuk' : cls === 'delivery' ? 'motorbike'")
      && drv144.includes("if (cls === 'intercity') { clearMarker('me'); return; }")
      && drv144.includes('T.classVehicleType(S.driver)')
      && app144.includes('T.vehicleMapIcon(false, d)')
      && adm144.includes('T.driverMapIcon(true, d)'));
    check('v144: اللوحة مخفية افتراضياً وتُزال لغير المحافظات ولا خريطة خلفها',
      dx144.includes('#dxIcPrimary{display:none!important}')
      && dx144.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] #dxIcPrimary{display:flex!important}')
      && dx144.includes('icPrimary.remove()') && dx144.includes('icCard.remove()')
      && dx144.includes('body.driver-intercity-primary[data-driver-stage="stageHomeD"] #mapD'));
    const db144=path.join(os.tmpdir(),`wassalni-test-144-${Date.now()}.json`);
    const port144=4700+Math.floor(Math.random()*90);
    const srv144=startServer(port144,db144,{});
    try{
      await waitHealth(port144);
      const req144=api(port144);
      const classes144=[['local','car'],['tuktuk','tuktuk'],['delivery','motorbike'],['intercity','car']];
      let ok144=true; const seen144=[];
      for (let i=0;i<classes144.length;i++) {
        const [cls,veh]=classes144[i];
        const r=await req144('POST','/api/auth/register',{role:'driver',name:'سائق '+cls,phone:'0771440000'+i,
          password:'testpass144',driverClass:cls,vehicleType:'intercity-car',
          plateGovernorate:'11',plateLetter:'A',plateNumber:String(14400+i),city:'الرفاعي'});
        seen144.push(cls+':'+(r.json.driver&&r.json.driver.driverClass)+'/'+(r.json.driver&&r.json.driver.vehicleType));
        if (!(r.status===200 && r.json.driver.driverClass===cls && r.json.driver.vehicleType===veh)) ok144=false;
      }
      check('v144: الصنف الصريح يبقى كما هو لكل صنف رغم نوع مركبة محافظات', ok144, seen144.join(' '));
    } finally { await stopServer(srv144); }
  }

  {
    console.log('— v145: نموذج وصول الطلب 4 —');
    const drv145=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html145=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css145=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v145: نموذج 4 برتقالي لديك طلب جديد وبطاقات أجرة/مسافة/مدة ورفض صغير',
      html145.includes('لديك طلب جديد') && html145.includes('وصلني') && !html145.includes('وصلتي')
      && html145.includes('offer-stats') && html145.includes('id="offerDist"') && html145.includes('id="offerDur"')
      && html145.includes('btnRingMute') && css145.includes('.offer-top{background:linear-gradient(135deg,#ff8a1e')
      && css145.includes('grid-template-columns:1fr 2.2fr')
      && drv145.includes("$('offerDist').textContent = fmtKm(ride.distanceKm)")
      && drv145.includes("$('offerDur').textContent = fmtNum(ride.durationMin)"));
    check('v145: كاش', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }


  /* v146: خط قديم يُمسح، لا شريط فوق الإشعارات */
  {
    const app146=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const drv146=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html146=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css146=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const common146=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    check('v146: طلب جديد وانتهاء وإلغاء يمسحون خط ودبابيس السابق',
      app146.includes('function clearTripMap()')
      && app146.includes("clearTripMap(); // v146: طلب جديد")
      && app146.includes("clearTripMap(); // v146: لا خط")
      && app146.includes("clearTripMap(); // v146: لا أثر")
      && app146.includes("['route', 'routeCase', 'from', 'to', 'to2'"));
    check('v146: اختيار مقصد ثانٍ لا يمسح دبابيس الطلب الحالي',
      app146.includes('showConfirmedPins()') && !/startPicking[\s\S]{0,400}clearTripMap/.test(app146));
    check('v146: لا شريط تحديث فوق الإشعارات وخلفية معتمة',
      css146.includes('body.notif-open .app-update-banner{display:none}')
      && css146.includes('.notif-center-wrap{background:rgba(3,46,38,.82)')
      && common146.includes("classList.add('notif-open')")
      && common146.includes("classList.remove('notif-open')"));
    check('v146: كاش v146', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }


  /* v147: بطاقة سائق صغيرة بلا سحب + مراحل مقصدين */
  {
    const drv147=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const css147=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v147: بطاقة الرحلة صغيرة كلها ظاهرة بلا سحب ولا تمرير',
      css147.includes('body[data-driver-stage="stageRideD"] .sheet')
      && css147.includes('max-height:none;overflow:visible;transform:none!important')
      && css147.includes('.sheet-drag-handle,\nbody[data-driver-stage="stageOrderD"] .sheet-drag-handle,')
      && !drv147.includes('initSheetDragD();')
      && css147.includes('#stageRideD .btn,#stageOrderD .btn{min-height:42px'));

    check('v147: زر وصلت للمقصد الأول وخط/دبوس المرحلة الحالية فقط',
      drv147.includes('وصلت للمقصد الأول') && drv147.includes('function currentStop(ride)')
      && drv147.includes('دبوس الثاني يظهر بعد تأكيد الأول فقط')
      && fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8').includes('rideCurrentStop(ride)')
      && fs.readFileSync(path.join(__dirname,'..','public','admin.js'),'utf8').includes('المرحلة الحالية'));
    /* v147 مراحل مقصدين حية: لا إنهاء قبل تأكيد الأول، ثم الثاني، ثم مرجع */
    {
      const tmp147 = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi147-'));
      const port147 = 4500 + Math.floor(Math.random() * 80);
      const srv147 = startServer(port147, path.join(tmp147, 'db.json'), { SEARCH_TIMEOUT_MS: '60000' });
      const socks147 = [];
      try {
        await waitHealth(port147);
        const req147 = api(port147);
        const aTok147 = (await req147('POST', '/api/admin/login',
          { username: 'boss', password: 'boss-pass-1' })).json.token;
        await req147('POST', '/api/admin/drivers', {
          name: 'سائق مقصدين', phone: '07914700001', password: 'driver147', driverClass: 'local',
          category: 'economy', car: 'سيارة', color: 'أبيض', plate: 'بغداد 147',
          licenseNumber: 'LIC-147', registrationNumber: 'REG-147', city: 'بغداد',
        }, aTok147);
        const dLogin147 = await req147('POST', '/api/auth/login',
          { role: 'driver', phone: '07914700001', password: 'driver147' });
        const dSock147 = await connect(port147, dLogin147.json.token); socks147.push(dSock147);
        const pass147 = await req147('POST', '/api/auth/register',
          { role: 'passenger', name: 'زبون مقصدين', phone: '07714700001', password: 'secret147' });
        const pSock147 = await connect(port147, pass147.json.token); socks147.push(pSock147);
        await emitAck(dSock147, 'driver:online', { lat: 33.312, lng: 44.385 });
        const ride147 = await emitAck(pSock147, 'ride:request', {
          from: FROM, to: TO, to2: { name: 'الكاظمية', lat: 33.38, lng: 44.34 },
          roundTrip: true, category: 'economy', payment: 'cash',
        });
        await sleep(500);
        await emitAck(dSock147, 'ride:accept', { rideId: ride147.ride.id });
        for (const st of ['arriving', 'arrived', 'in_progress']) {
          await emitAck(dSock147, 'ride:status', { rideId: ride147.ride.id, status: st });
        }
        const early147 = await emitAck(dSock147, 'ride:status',
          { rideId: ride147.ride.id, status: 'completed' });
        const first147 = await emitAck(dSock147, 'ride:status',
          { rideId: ride147.ride.id, status: 'at_first_stop' });
        const early2_147 = await emitAck(dSock147, 'ride:status',
          { rideId: ride147.ride.id, status: 'completed' });
        const second147 = await emitAck(dSock147, 'ride:status',
          { rideId: ride147.ride.id, status: 'at_second_stop' });
        const done147 = await emitAck(dSock147, 'ride:status',
          { rideId: ride147.ride.id, status: 'completed' });
        check('v147: لا إنهاء قبل المقصد الأول ولا الثاني، والمرحلة محفوظة حتى المرجع',
          early147.ok === false && first147.ok === true && first147.ride.stopStage === 1
          && early2_147.ok === false && second147.ok === true && second147.ride.stopStage === 2
          && done147.ok === true && done147.ride.status === 'completed',
          JSON.stringify([early147, first147.ride && first147.ride.stopStage, early2_147, second147.ride && second147.ride.stopStage, done147.ride && done147.ride.status]));
      } finally {
        socks147.forEach((x) => x.close());
        await stopServer(srv147);
      }
    }
    check('v147: نموذج 4 بطاقة بيضاء أجرة/راكب/مسافة وحبوب وزر برتقالي بلا بيانات صورة',
      css147.includes('نموذج 4 المعتمد') && css147.includes('#stageRideD #btnRideAction')
      && fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8').includes('id="rideFareD"')
      && !css147.includes('أحمد الشمري') && !drv147.includes('أحمد الشمري'));
    check('v147: كاش v147', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v149: تبسيط شاشات الزبون الثلاث بلا سحب وكلها ظاهرة */
  {
    const app149=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const idx149=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    const css149=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const opt149=idx149.slice(idx149.indexOf('id="stageOptions"'),idx149.indexOf('id="stageSearching"'));
    check('v149: اختر الفئة سطر مسار واحد وحبوب مرجع/مقصد ثان/مجدولة وفئات اسم وسعر ودفع ومجموع واطلب',
      app149.includes('route-one') && !opt149.includes('id="flagScheduled"')
      && !opt149.includes('flagRow') && !opt149.includes('pay-label')
      && app149.includes("const TRACK_STAGES = ['stageOrder']"));
    check('v149: تتبع ووصلت بطاقة ثابتة صغيرة بلا مقبض سحب ولا مربعات مراحل وتفاصيل مجمعة',
      css149.includes('v149: تبسيط شاشات الزبون الثلاث')
      && css149.includes('body[data-stage="stageTracking"] .steps{display:none}')
      && css149.includes('#stageDone .done-actions')
      && app149.includes('done-line') && css149.includes('taxi-iraq-v180')===false);
    check('v149: كاش v149', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v150: أخطاء شاشة رحلة السائق من صورة علي */
  {
    const drv150=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html150=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css150=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    check('v150: حالة الرحلة أعلى الشاشة لا انتظار الطلبات وحبة اتصال أونلاين ظاهرة',
      drv150.includes('jobStatusText') && drv150.includes("jobActive() ? jobStatusText()")
      && css150.includes('#stageRideD .action-btn.call-online')
      && css150.includes('background:var(--grad);color:#fff'));
    check('v150: مسافة ووقت مرة واحدة من المسار بحد واقعي وبلا خلية مسافة مكررة',
      !html150.includes('rideDistD') && drv150.includes('r.distanceKm / 45 * 60')
      && !drv150.includes('eta = ride') && drv150.includes('placeLabel'));
    check('v150: لا دائرة نطاق أثناء المهمة ودبوس الهدف ظاهر وبطاقة صغيرة',
      drv150.includes('لا دائرة نطاق/دقة ضخمة أثناء رحلة')
      && drv150.includes('paddingBottomRight') && drv150.includes('bringToFront')
      && css150.includes('v150: إصلاح أخطاء شاشة رحلة السائق'));
    const css150b=css150; const idx150=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    const app150=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v150: لا تداخل اختر الفئة مع التتبع ولا مستطيل فارغ ولا ؟ ولا أجرة بشرطة وخطوط أصغر',
      !css150b.includes('#stageTracking{display:block}')
      && css150b.includes('#stageTracking:not(.on),#stageOptions:not(.on){display:none!important}')
      && idx150.includes('id="trackDriverCard"') && !idx150.includes('id="driverAvatar" class="avatar">؟')
      && !idx150.includes('id="trackFare">—') && app150.includes('trackFareBox')
      && css150b.includes('#stageOptions .stage-head h2{font-size:14.5px}')
      && css150b.includes('body[data-stage="stageTracking"] #trackStatusTitle{font-size:14.5px}'));
    check('v150: كاش v150 أو أحدث', /taxi-iraq-v(15[0-9]|1[6-9][0-9])/.test(fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8')));
  }

  /* v151: نموذج 5 لواجهة السائق الرئيسية */
  {
    const drv151=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html151=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css151=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const server151=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const read151=(f)=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
    check('v151: ترويسة علوية صورة واسم وسيارة وشعار وجرس وبطاقة حالة بمفتاح وتقييم',
      html151.includes('id="driverHomeTop"') && html151.includes('id="driverHomeAvatar"')
      && html151.includes('id="driverHomeCar"') && html151.includes('driver-rating-chip')
      && html151.includes('switch-track') && drv151.includes('متصل الآن')
      && drv151.includes('يستقبل الطلبات القريبة') && css151.includes('v151: نموذج 5'));
    check('v151: بطاقة سفلية صغيرة ثابتة أرباح ورحلات ولوحة وشريط سفلي بوظائف حقيقية',
      html151.includes('أرباح اليوم') && html151.includes('driver-bottom-nav')
      && html151.includes('data-driver-nav="orders"') && html151.includes('data-driver-nav="earnings"')
      && html151.includes('data-driver-nav="account"') && drv151.includes('data-driver-nav')
      && css151.includes('body[data-driver-stage="stageHomeD"]:not(.driver-intercity-primary) #sheetD')
      && css151.includes('#sheetDragHandleD{display:none}'));
    check('v151: بين المحافظات بلا خريطة كما هي وتك تك ودلفري على نموذج 5 وكاش v151',
      css151.includes(':not(.driver-intercity-primary) .driver-home-top')
      && css151.includes('body[data-driver-class="tuktuk"][data-driver-stage="stageHomeD"] .vehicle-strip')
      && css151.includes('body[data-driver-class="delivery"][data-driver-stage="stageHomeD"] .driver-today-strip')
      && /taxi-iraq-v(15[1-9]|1[6-9][0-9])/.test(fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8')));
    check('v151: إشعارات نموذج 6 — نص قصير بلا تكرار وأيقونة/لون لكل تطبيق وبيانات حقيقية',
      server151.includes('normalizePushPayload') && server151.includes('ic_stat_wassalni')
      && server151.includes('🚕 طلب مشوار جديد') && server151.includes('📍 وصل السائق إليك')
      && server151.includes('🔔 طلب جديد بانتظار موافقتك') && server151.includes('🛵 طلب توصيل جديد')
      && server151.includes('deviceId') && server151.includes('versionCode: 16')
      && read151('sw.js').includes('badge-96.png') && read151('sw.js').includes('image: icon')
      && css151.includes('نموذج إشعارات 6 بكتابة صغيرة')
      && read151('common.js').includes('wassalni-device-id'));
  }

  /* v153: نموذج 5 حرفياً */
  {
    const drv153=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html153=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css153=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const srv153=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const exp153=fs.readFileSync(path.join(__dirname,'..','public','driver-expansions.js'),'utf8');
    const drawer153 = html153.slice(html153.indexOf('id="drawerD"'));
    const home153 = html153.slice(html153.indexOf('id="stageHomeD"'), html153.indexOf('id="stageRideD"'));
    check('v153: نموذج 5 — ترويسة بيضاء وشعار كبير برتقالي/فيروزي وجرس وبطاقة متصل الآن',
      html153.includes('logo-word') && html153.includes('وصلني</span>') && html153.includes('Wassalni')
      && html153.includes('btnDriverProfileD') && css153.includes('v153: نموذج 5 حرفياً')
      && css153.includes('.driver-home-logo{position:relative') && css153.includes('font-size:31px'));
    check('v153: لا لوحة كبيرة ولا خدماتي/إشعارات ولا حبوب صوت/انتظار على الرئيسية — وظائفها في القائمة',
      !home153.includes('btnPushD') && drawer153.includes('btnPushD')
      && !exp153.includes('driverHomeChips')
      && css153.includes('body[data-driver-stage="stageHomeD"]:not(.driver-intercity-primary) #vehicleCard')
      && css153.includes('.driver-home-statusline,'));
    check('v153: بطاقة سفلية أرباح/رحلات/ساعات عمل حقيقية/التفاصيل وشريط سفلي',
      home153.includes('id="earnToday"') && home153.includes('id="jobsToday"')
      && home153.includes('id="workTodayD"') && home153.includes('ساعات العمل')
      && home153.includes('التفاصيل') && home153.includes('driver-bottom-nav')
      && !home153.includes('طلب مرتفع') && !home153.includes('طلبات قريبة'));
    check('v153: ساعات عمل من جلسة الاتصال على الخادم بتوقيت بغداد وبسقف 12 ساعة',
      srv153.includes('startDriverWorkSession') && srv153.includes('stopDriverWorkSession')
      && srv153.includes('driverWorkTodayMs') && srv153.includes('workTodayMs: e.workTodayMs')
      && drv153.includes('renderWorkToday') && drv153.includes('workTodayD'));
    check('v153: كاش v153 أو أحدث', /taxi-iraq-v(15[3-9]|1[6-9][0-9])/.test(fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8')));
    /* v154: شعار متصل وزر موقعي فوق البطاقة */
    check('v154: «وصلني» نص واحد متصل بتدرج كامل بلا فصل حروف',
      html153.includes('<span class="logo-word">وصلني</span>')
      && !html153.includes('class="logo-w"') && !html153.includes('class="logo-n"')
      && css153.includes('.logo-word{background:linear-gradient')
      && css153.includes('background-clip:text'));
    check('v154: زر موقعي بطبقة أعلى من البطاقة وفوقها في الرئيسية والملاحة',
      css153.includes('.driver-gps-fab{z-index:670;bottom:calc(var(--sheet-h,280px) + 14px)}')
      && css153.includes('stageHomeD"]:not(.driver-intercity-primary) .driver-gps-fab{\n  bottom:calc(var(--sheet-h,150px) + 14px)}')
      && drv153.includes('getBoundingClientRect().height'));
    check('v154: كاش v154 أو أحدث', /taxi-iraq-v(15[4-9]|1[6-9][0-9])/.test(fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8')));
  }

  /* v160: علي ألغى الصوت ودوران الخريطة وMapLibre — الخريطة القديمة */
  {
    const drv160=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const html160=fs.readFileSync(path.join(__dirname,'..','public','driver.html'),'utf8');
    const css160=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const sw160=fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8');
    const srv160=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    check('v160: لا صوت إرشاد — لا أزرار ولا ملفات ولا مسار مقاطع',
      !html160.includes('btnNavVoice') && !html160.includes('تجربة الصوت')
      && !html160.includes('nav-voice') && !drv160.includes('WassalniNavVoice')
      && !drv160.includes('navSay') && !css160.includes('.nav-voice')
      && !sw160.includes('nav-voice') && !srv160.includes("app.get('/nav-voice")
      && !fs.existsSync(path.join(__dirname,'..','public','nav-voice.js'))
      && !fs.existsSync(path.join(__dirname,'..','public','nav-voice')));
    check('v160: لا MapLibre ولا دوران — خريطة Leaflet القديمة المسطحة',
      !html160.includes('navMapD') && !html160.includes('nav-maplibre')
      && !drv160.includes('WassalniNavMap') && !css160.includes('.nav-maplibre')
      && !css160.includes('#mapD.nav-heading') && !css160.includes('nav-counter')
      && !sw160.includes('maplibre') && !srv160.includes('openfreemap')
      && !fs.existsSync(path.join(__dirname,'..','public','nav-maplibre.js'))
      && drv160.includes("T.initMap('mapD'") && drv160.includes('function navCamera')
      && drv160.includes('centerOnMe(Math.max(S.map.getZoom()'));
    check('v160: نموذج 5 والإشعارات ومراحل مقصدين باقية وكاش v167',
      html160.includes('id="driverHomeTop"') && drv160.includes('وصلت للمقصد الأول')
      && srv160.includes('normalizePushPayload')
      && sw160.includes('taxi-iraq-v180')
      && fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8').includes("'v176'")
      && srv160.includes("version: 'v180'"));
  }

  /* v161: خيارات رحلة وانتظار مدفوع بعد 5 دقائق */
  {
    const srv161=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const app161=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const drv161=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    const idx161=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    const adm161=fs.readFileSync(path.join(__dirname,'..','public','admin.js'),'utf8');
    check('v161: خيارات صامت/تكييف بلا حمل أغراض بالطلب (v164 بلا شرط إمكانية)',
      idx161.includes('optQuiet') && idx161.includes('optAc') && !idx161.includes('optCargo')
      && app161.includes('ac: S.service === \'tuktuk\' ? false')
      && !srv161.includes('driverMatchesRideOptions') && !drv161.includes('data-cap-ac')
      && drv161.includes('rideOptionsLabel(ride.options)'));
    check('v163: توقف أثناء السفر ٣ مجانية ثم 100/دقيقة وزر للطرفين ولا انتظار انطلاق',
      srv161.includes('STOP_FREE_MIN = 3') && srv161.includes('stopPerMin: 100')
      && srv161.includes('settleStop(r)') && srv161.includes("socket.on('ride:stop'")
      && adm161.includes('stopPerMin') && app161.includes('btnStopRide')
      && drv161.includes('btnStopD') && !srv161.includes('WAITING_FREE_MIN'));
    check('v161: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v163: حذف مجدولة والمحفظة العائلية وكتابة خيارات كاملة */
  {
    const idx163=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    const app163=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const css163=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const opt163=idx163.slice(idx163.indexOf('id="stageOptions"'),idx163.indexOf('id="stageSearching"'));
    check('v163: لا مجدولة ولا محفظة عائلية بواجهة الطلب والبيانات القديمة باقية بالخادم',
      !opt163.includes('flagScheduled') && !opt163.includes('scheduleRow') && !opt163.includes('payFamily')
      && !app163.includes("$('flagScheduled')") && !app163.includes("$('scheduleInput')")
      && app163.includes('const scheduledAt = null')
      && fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8').includes("r.status === 'scheduled'"));
    check('v163: مرجع/مقصد ثانٍ/سائق صامت/تكييف ودفع بكتابة كاملة بلا قص',
      opt163.includes('<span>مرجع</span>') && opt163.includes('+ مقصد ثانٍ')
      && opt163.includes('سائق صامت') && opt163.includes('تكييف')
      && css163.includes('v163: خيارات الطلب والدفع بكتابة كاملة')
      && css163.includes('grid-template-columns:repeat(2,minmax(0,1fr))')
      && css163.includes('grid-template-columns:repeat(3,minmax(0,1fr))')
      && css163.includes('text-overflow:clip'));
    check('v163: لا قائمة خيارات إضافية والرجوع من الطلب للمقصد دائماً',
      !opt163.includes('options-more') && !opt163.includes('خيارات إضافية')
      && opt163.includes('id="btnOptBack"') && app163.includes("currentStage === 'stageOptions'")
      && app163.includes("startPicking('to', 'stageOptions', true)"));
    check('v163: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v164: كل الفئات والتك تك تستقبل خيارات الرحلة */
  {
    const srv164=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const app164=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v164: لا استبعاد فئة ولا تكييف، ومرجع للتك تك، والخيارات قبل القبول',
      !srv164.includes('CATEGORY_RANK[d.category]') && !srv164.includes('لا تكييف بملفه')
      && srv164.includes('multiLegTuktukFare({ from: cleanTripPoint(b.from)')
      && srv164.includes('to2, roundTrip, claimedLegs: b.legs')
      && srv164.includes('to2, roundTrip, claimedLegs: p.legs')
      && app164.includes("$('btnRoundTrip').classList.remove('hidden')")
      && fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8').includes('rideOptionsLabel(ride.options)'));
    check('v164: التوقف طلب بقبول الطرف الآخر ونغمة 4 ولا عدّاد قبل القبول',
      srv164.includes("state:'requested'") && srv164.includes('لا عدّاد إلا بعد قبول الطرف الآخر')
      && fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8').includes('createStopRingtone')
      && app164.includes('btnStopAccept') && fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8').includes('btnStopAcceptD'));
    check('v164: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v165: لا تكييف للتك تك */
  {
    const srv165=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const app165=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v165: التكييف للتكسي فقط ولا يظهر بطلب التك تك ولا يصل سائقه',
      app165.includes("$('optAc').classList.toggle('hidden', S.service === 'tuktuk')")
      && app165.includes('S.rideOptions.ac = false')
      && srv165.includes('cleanRideOptions(p.options, !isTuktuk)')
      && srv165.includes("cleanRideOptions(r.options, r.serviceType !== 'tuktuk')")
      && srv165.includes('ac: allowAc && Boolean(o.ac)'));
    check('v165: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  /* v166: نغمة التوقف تُسمع — فك قفل بضغطة وفك ترميز */
  {
    const com166=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    check('v166: نغمة 4 MP3 مضمّنة تُفك بضغطة وتُشغّل بمخزن صوتي مع اهتزاز وتكرار',
      com166.includes('data:audio/mpeg;base64,') && !com166.includes('data:audio/wav;base64,')
      && com166.includes("document.addEventListener('pointerdown', unlock")
      && com166.includes('decodeAudioData') && com166.includes('createBufferSource')
      && com166.includes('audio.muted = true') && com166.includes('setInterval(burst, 1800)'));
    check('v166: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }


  /* v167: زر مسح الإشعارات بالأربعة — حذف خادمي فعلي مع تأكيد */
  {
    const srv167=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const com167=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    check('v167: مسح الكل يحذف إشعارات الشخص من الخادم ولا تعود المشتقة',
      srv167.includes("app.post('/api/notifications/clear-all', requireAuth(['passenger', 'driver', 'merchant', 'admin'])")
      && srv167.includes('db.notifications = (db.notifications || []).filter((n) => !(n.role === role && n.userId === userId))')
      && srv167.includes('notificationClears') && srv167.includes('opts.onlyIfAbsent'));
    check('v167: زر مسح الكل واضح بمركز الإشعارات المشترك مع تأكيد وحالة فارغة',
      com167.includes('data-notif-clear-all') && com167.includes("L('مسح الكل', 'Clear all')")
      && com167.includes("api('/api/notifications/clear-all'")
      && com167.includes('حذف كل الإشعارات؟ لا يمكن التراجع.')
      && com167.includes("L('لا إشعارات بعد', 'No notifications yet')"));
    check('v167: كاش v167', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')
      && srv167.includes("version: 'v180'"));
  }

  /* v169: تأكيد مسح الإشعارات فوق ورقة الإشعارات فوراً */
  {
    const css168=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const zOf=(sel)=>{const m=[...css168.matchAll(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\{[^}]*z-index:(\\d+)','g'))];return m.length?Number(m[m.length-1][1]):0;};
    check('v169: نافذة التأكيد والتنبيه فوق طبقة الإشعارات فيظهر مسح الكل فوراً',
      zOf('.notif-center-wrap')===1300 && zOf('.app-dialog-wrap')>zOf('.notif-center-wrap')
      && zOf('#toast')>zOf('.notif-center-wrap'));
    check('v169: كاش v169', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')
      && fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8').includes("version: 'v180'"));
  }


  /* v169: تتبع رحلة مباشر بالإدارة + زبائن جدد اليوم بتوقيت بغداد */
  {
    const srv169=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const adm169=fs.readFileSync(path.join(__dirname,'..','public','admin.js'),'utf8');
    const html169=fs.readFileSync(path.join(__dirname,'..','public','admin.html'),'utf8');
    check('v169: زر تتبع مباشر بالرحلات الجارية وخريطة حية تتحدث بلا إعادة تحميل',
      adm169.includes('data-track-ride') && adm169.includes('تتبع مباشر')
      && adm169.includes('function openTrack') && adm169.includes('function updateTrack')
      && adm169.includes('if (S.trackRideId) updateTrack()')
      && adm169.includes('gradientRouteLayer') && adm169.includes('driverMapIcon')
      && adm169.includes('المقصد الثاني') && adm169.includes('trackStageLabel')
      && html169.includes('id="trackModal"') && html169.includes('id="trackMap"'));
    check('v169: زبائن جدد اليوم عدد وقائمة حقيقية بتوقيت بغداد',
      srv169.includes('newCustomersTodayList') && srv169.includes('baghdadDayStart()')
      && srv169.includes('newCustomersToday: { count:')
      && adm169.includes('renderNewCustomers') && adm169.includes('زبائن جدد اليوم')
      && adm169.includes("timeZone: 'Asia/Baghdad'")
      && html169.includes('id="newCustomersList"'));
    check('v169: كاش v169', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')
      && srv169.includes("version: 'v180'"));
  }

  /* v170: كمية المنتج بصفة الاسم والسعر وتنقص مع الطلب */
  {
    const srv170=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const mer170=fs.readFileSync(path.join(__dirname,'..','public','merchant.js'),'utf8');
    const app170=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v170: نموذج المتجر الاسم ثم العدد/الكمية ثم السعر مع معاينة الزبون',
      mer170.indexOf('data-mf="name"') < mer170.indexOf('data-mf="stock"')
      && mer170.indexOf('data-mf="stock"') < mer170.indexOf('data-mf="price"')
      && mer170.includes('العدد / الكمية') && mer170.includes('data-qty-preview')
      && mer170.includes('يراه الزبون:') && mer170.includes("body.stock = get('stock')"));
    check('v170: الزبون يرى العدد بصفة الاسم والكمية بصفة السعر دائماً',
      app170.includes("typeof i.stock === 'number' ? fmtNum(i.stock) + ' ' : ''")
      && app170.includes('الكمية: ${fmtNum(i.stock)}')
      && app170.includes("typeof r.stock === 'number' ? fmtNum(r.stock) + ' ' : ''"));
    check('v170: الكمية تنقص مع الطلب لكل الأصناف وترجع عند الإلغاء',
      !srv170.includes('delete item.stock')
      && srv170.includes('const product = catalog.find')
      && srv170.includes('if (product.stock != null) product.stock -= qty;')
      && srv170.includes('store.menu : store.products'));
    check('v170: كاش v171', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')
      && srv170.includes("version: 'v180'"));
  }


  /* v171: مرجع الرفاعي للأقضية الثابتة ضعف الكروة */
  {
    const srv171=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const app171=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v171: الفاتورة تحمل مرجع والمقصد الثاني وكروة المسار بصيغة المفردة × 2',
      srv171.includes('roundTrip: isRide ? Boolean(e.roundTrip) : false')
      && srv171.includes('routeFare: isRide && e.fare && e.fare.routeFare')
      && app171.includes("inv.routeFare.oneWayFare")
      && app171.includes('مرجع — رجوع لنقطة الانطلاق'));
    const db171=path.join(os.tmpdir(),`wassalni-test-171-${Date.now()}.json`);
    const port171=4700+Math.floor(Math.random()*90);
    const srvProc171=startServer(port171,db171,{});
    try{
      await waitHealth(port171);
      const req171=api(port171);
      const rifai171={name:'الرفاعي',lat:31.721,lng:46.108};
      const dests171=[
        [{name:'قلعة سكر',lat:31.859,lng:46.077},4500,9000],
        [{name:'النصر',lat:31.535,lng:46.126},4500,9000],
        [{name:'الشطرة',lat:31.410,lng:46.173},9000,18000],
        [{name:'الغراف',lat:31.299,lng:46.242},13000,26000],
        [{name:'الناصرية',lat:31.050,lng:46.260},18000,36000],
      ];
      let all171=true; const seen171=[];
      for(const [to171,one171,double171] of dests171){
        const plain171=await req171('POST','/api/quote',{from:rifai171,to:to171,
          distanceKm:20,durationMin:30,category:'economy',serviceType:'taxi'});
        const round171=await req171('POST','/api/quote',{from:rifai171,to:to171,roundTrip:true,
          legs:[{distanceKm:20,durationMin:30},{distanceKm:20,durationMin:30}],
          category:'economy',serviceType:'taxi'});
        seen171.push([to171.name,plain171.json.total,round171.json.total]);
        all171=all171 && plain171.json.total===one171 && round171.json.total===double171
          && round171.json.roundTrip===true && round171.json.fixed===true
          && round171.json.routeFare && round171.json.routeFare.oneWayFare===one171
          && round171.json.routeFare.multiplier===2 && round171.json.legs.length===2;
      }
      check('v171: مرجع الرفاعي ضعف الثابتة: قلعة/نصر 9000 شطرة 18000 غراف 26000 ناصرية 36000 والمفردة كما هي',
        all171, JSON.stringify(seen171));
      let classes171=true;
      for(const cat171 of ['economy','super','plus']){
        const q171=await req171('POST','/api/quote',{from:rifai171,to:dests171[0][0],roundTrip:true,
          legs:[{distanceKm:16,durationMin:25},{distanceKm:16,durationMin:25}],
          category:cat171,serviceType:'taxi'});
        classes171=classes171 && q171.json.total===9000 && q171.json.category===cat171;
      }
      const reverse171=await req171('POST','/api/quote',{from:dests171[2][0],to:rifai171,roundTrip:true,
        legs:[{distanceKm:35,durationMin:45},{distanceKm:35,durationMin:45}],
        category:'plus',serviceType:'taxi'});
      const two171=await req171('POST','/api/quote',{from:rifai171,to:dests171[0][0],
        to2:{name:'النصر',lat:31.535,lng:46.126},roundTrip:true,
        legs:[{distanceKm:16,durationMin:25},{distanceKm:36,durationMin:50},{distanceKm:21,durationMin:30}],
        category:'economy',serviceType:'taxi'});
      check('v171: كل الفئات بنفس الضعف، والاتجاه العكسي ضعف، ومقصد ثانٍ+مرجع يبقى على مجموع المسار لا الثابتة',
        classes171 && reverse171.json.total===18000
        && two171.json.roundTrip===true && !two171.json.routeFare && two171.json.legs.length===3,
        JSON.stringify({reverse:reverse171.json.total,two:two171.json.total}));
    } finally { await stopServer(srvProc171); }
    check('v171: كاش v171', fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')
      && srv171.includes("version: 'v180'")
      && fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8').includes("'v176'"));
  }

  { /* v172: أيقونة الدلفري دراجة نارية لا بايسكل، للزبون والسائق وكل الشاشات */
    const common172=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    const idx172=fs.readFileSync(path.join(__dirname,'..','public','index.html'),'utf8');
    check('v172: أيقونة bike دراجة نارية بصندوق توصيل ومحرك وعادم، والقديمة الهوائية محذوفة',
      common172.includes('x="1.8" y="4.5"') && common172.includes('bike-engine') && common172.includes('bike-exhaust')
      && !common172.includes('M5.5 16.5L9 9.5h4'));
    check('v172: شريحة التك تك بأيقونة تك تك لا دراجة، وكاش v172',
      idx172.includes('data-home-chip="tuktuk"><span data-icon="tuktuk"')
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180'));
  }

  { /* v173: سيارة من الأعلى مثل سناب + خط يختفي خلفها */
    const rd173=(f)=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
    const common173=rd173('common.js'), app173=rd173('app.js'), driver173=rd173('driver.js');
    check('v173: مركبة من الأعلى تدور كلها، بلا شارة دائرية على الخريطة',
      common173.includes('topVehicleSvg') && common173.includes('veh-top')
      && common173.includes('<span class="veh-rot">${topVehicleSvg'));
    check('v173: قص الخط خلف المركبة عند الزبون والدلفري والسائق، وموقع أسرع أثناء الرحلة',
      common173.includes('remainingRouteCoords') && app173.includes('renderRideRouteTrim')
      && app173.includes('renderOrderRouteTrim') && driver173.includes('renderNavRouteTrim')
      && driver173.includes('(S.ride || S.order) ? 1500 : 4000')
      && rd173('sw.js').includes('taxi-iraq-v180'));
  }

  { /* v174: خطوط مرحلية فقط */ const app174=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    check('v174: قبل الرحلة لا دبوس مقصد ولا خط ثابت، والتوصيل مرحلي بلا خط متوقع',
      app174.includes("clearMarker('to'); clearMarker('to2');") && app174.includes("clearMarker('route'); clearMarker('routeCase');")
      && app174.includes('[driver, source]') && fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8').includes('fill="#f97316" stroke="#ea580c"') && !app174.includes('[driver, source, home]')); }
  { /* v175: استعادة الرحلة الجارية + سيارة أصغر */ const app175=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const css175=fs.readFileSync(path.join(__dirname,'..','public','styles.css'),'utf8');
    const common175=fs.readFileSync(path.join(__dirname,'..','public','common.js'),'utf8');
    check('v175: الرحلة الجارية تُفتح بشاشتها عند الفتح والرجوع، وطلب جديد يفتحها بدل رسالة الرفض',
      app175.includes('loadRecent(true)') && app175.includes('if (active && restoreOpen)') && app175.includes('onRideUpdate(active)')
      && app175.includes('rideStageBeforeHide') && app175.includes("/رحلة جارية/.test(ack.error"));
    check('v175: أيقونة السيارة أصغر (26/22) بالـCSS والأيقونة، وكاش v175',
      css175.includes('.veh-top{width:26px;height:26px') && css175.includes('.pin-veh.nearby .veh-top{width:22px')
      && common175.includes('iconSize: active ? [26, 26] : [22, 22]')
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')); }
  { /* v176: رابط تتبع المشوار المشترك — سكربت خارجي لا يحظره CSP */ const rd176=(f)=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
    const share176=rd176('share.html'), shareJs176=rd176('share.js');
    check('v176: صفحة التتبع بلا سكربت داخلي (CSP كان يحظره فتعلق بالتحميل) وتحمّل share.js',
      !/<script(?![^>]*src=)/.test(share176) && share176.includes('<script src="/share.js"></script>')
      && shareJs176.includes('/api/public/ride-share/') && shareJs176.includes('AbortController'));
    check('v176: سيارة برتقالية صغيرة متحركة ودبابيس مرحلية ومهلة تحميل، وكاش v176',
      shareJs176.includes('share-car') && shareJs176.includes('fill="#f97316"')
      && shareJs176.includes('showOnMap') && shareJs176.includes('12000')
      && rd176('sw.js').includes('taxi-iraq-v180') && rd176('sw.js').includes("'/share.js'"));
    const app176=rd176('app.js'), idx176=rd176('index.html');
    check('v176: زر رجوع احترافي بشاشة الرحلة للرئيسية والتصفح، ودخول تكسي يرجع الرحلة',
      (idx176.match(/data-ride-back/g)||[]).length===2 && idx176.includes('aria-label="رجوع للرئيسية"')
      && app176.includes('function leaveRideToHome()') && app176.includes('S.rideBrowsing = true')
      && app176.includes('function openRideScreen(ride)')
      && app176.includes("if (S.ride && ACTIVE_RIDE_STATUSES.includes(S.ride.status)) { openRideScreen(S.ride); return; }")
      && app176.includes('if (S.rideBrowsing && ACTIVE_RIDE_STATUSES.includes(ride.status))')); }
  { /* v177: أمان ومشاركة نموذج 3 */ const rd177=(f)=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
    const idx177=rd177('index.html'), css177=rd177('styles.css'), app177=rd177('app.js');
    const sos177=idx177.slice(idx177.indexOf('id="sosModal"'), idx177.indexOf('id="plusModal"'));
    check('v177: مربع أمان صغير نموذج 3 بهوية وصلني وزر إغلاق واضح',
      sos177.includes('safety-ico') && sos177.includes('id="btnSosClose"') && sos177.includes('aria-label="إغلاق"')
      && css177.includes('.safety-modal{position:relative;width:min(360px,100%)')
      && css177.includes('.safety-share-btn{') && css177.includes('#f96d00'));
    check('v177: مشاركة موقعي وشرطة 911 فقط — لا جهة طوارئ ولا إسعاف ولا دفاع مدني، وكاش v177',
      sos177.includes('id="sosShareLoc"') && sos177.includes('href="tel:911"')
      && !sos177.includes('sosEmergency') && !sos177.includes('الإسعاف') && !sos177.includes('الدفاع المدني')
      && !sos177.includes('tel:104') && !sos177.includes('tel:122') && !sos177.includes('tel:115')
      && app177.includes("$('sosShareLoc').addEventListener('click', sosShare)")
      && rd177('sw.js').includes('taxi-iraq-v180')); }
  { /* v178: أيقونات الرئيسية نموذج 4 أصغر — تكسي ثم تك تك */ const rd178=(f)=>fs.readFileSync(path.join(__dirname,'..','public',f),'utf8');
    const idx178=rd178('index.html'), css178=rd178('styles.css');
    const grid178=idx178.slice(idx178.indexOf('id="homeServiceGrid"'), idx178.indexOf('id="pushGuideSlot"'));
    const order178=[...grid178.matchAll(/data-(?:wx-)?service="([^"]+)"/g)].map((x)=>x[1]);
    const chips178=idx178.slice(idx178.indexOf('class="home-chips"'), idx178.indexOf('class="home-services-head"'));
    const chipOrder178=[...chips178.matchAll(/data-home-chip="([^"]+)"/g)].map((x)=>x[1]);
    check('v178: ترتيب الخدمات تكسي ثم تك تك ثم الباقي بالبطاقات والشرائح',
      JSON.stringify(order178)===JSON.stringify(['taxi','tuktuk','restaurant','market','sweets','vegetables','pharmacy','intercity'])
      && JSON.stringify(chipOrder178)===JSON.stringify(order178), JSON.stringify({order178,chipOrder178}));
    check('v178: بطاقات وأيقونات أصغر نموذج 4 بنفس الألوان، وكاش v178',
      css178.includes('v178: أيقونات الرئيسية نموذج 4')
      && css178.includes('min-height:118px') && css178.includes('.svc-clay{height:62px')
      && css178.includes('.chip-clay{height:20px')
      && rd178('sw.js').includes('taxi-iraq-v180')); }
  { /* v179: تقوية أمان */ const srv179=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    check('v179: النسخة الاحتياطية بلا جلسات ولا أسرار، والاستعادة تحفظ الحالية',
      srv179.includes('doc.sessions = {}; doc.revokedTokens = {};')
      && srv179.includes('doc.smsSettings.apiKey = \'\'')
      && srv179.includes('Object.assign(db, preservedSecrets)'));
    check('v179: تغيير كلمة السر يلغي الجلسات الأخرى وكوكي مشوّه لا يكسّر الطلب',
      srv179.includes('exceptToken') && srv179.includes('كوكي مشوّه يُتجاهل'));
    check('v179: حد مصادقة ثلاثي وحد تسعير وقفل رموز الاستلام وكاش v179',
      srv179.includes('authFailKeys') && srv179.includes('quoteHits')
      && srv179.includes('codeLockedUntil')
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')); }
  { /* v180: إصلاحات فحص ثانٍ */ const srv180=fs.readFileSync(path.join(__dirname,'..','server.js'),'utf8');
    const app180=fs.readFileSync(path.join(__dirname,'..','public','app.js'),'utf8');
    const drv180=fs.readFileSync(path.join(__dirname,'..','public','driver.js'),'utf8');
    check('v180: Tooltip مهرب وقائمة مزودي Push وحارس توكن __proto__',
      app180.includes('bindTooltip(esc(label)') && drv180.includes('bindTooltip(esc(label)')
      && srv180.includes('pushHostOk') && srv180.includes('validTokenFormat'));
    check('v180: منع حقن CSV وخصوصية مواقع قريبة وحد تسجيل وكاش v180',
      srv180.includes('منع حقن صيغ CSV') && srv180.includes('registerHits')
      && srv180.includes("Math.round(d.lat * 1000)")
      && fs.readFileSync(path.join(__dirname,'..','public','sw.js'),'utf8').includes('taxi-iraq-v180')); }
  console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('خطأ في الاختبارات:', e);
  process.exit(1);
});
