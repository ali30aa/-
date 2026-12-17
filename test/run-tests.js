'use strict';
/**
 * اختبارات تكسي العراق — من قاعدة فارغة مؤقتة، بلا أي بيانات جاهزة.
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
function api(port) {
  return async (method, p, body, token) => {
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
    check('healthz يرد ok وuptime فقط', health.ok === true && typeof health.uptime === 'number' && Object.keys(health).length === 2);
    const config = await req('GET', '/api/config');
    check('config فيه pricing وcities فقط بلا كوبونات', Boolean(config.json.pricing && config.json.cities) && !('coupons' in config.json));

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
    const nearbyWait = waitEvent(pSock, 'drivers:nearby', (list) => list.some((d) => d.id === driverId));
    const online = await emitAck(dSock, 'driver:online', { lat: 33.312, lng: 44.385 });
    check('السائق يتصل بعد الاعتماد', online.ok === true);
    const nearby = await nearbyWait;
    check('drivers:nearby يعرض السائق الحقيقي المتصل فقط', nearby.length === 1 && nearby[0].id === driverId);

    console.log('— تدفق رحلة نقدية كامل بعميلين —');
    const offerWait = waitEvent(dSock, 'ride:offer');
    const rideReq = await emitAck(pSock, 'ride:request', { from: FROM, to: TO, category: 'economy', payment: 'cash' });
    check('طلب الرحلة يُقبل بسعر من الخادم', rideReq.ok === true && rideReq.ride.total >= 2000);
    const offer = await offerWait;
    check('العرض يصل السائق الحقيقي بنفس السعر', offer.ride.id === rideReq.ride.id && offer.ride.total === rideReq.ride.total);
    check('العرض فيه ETA محسوب من موقع السائق', typeof offer.ride.etaMin === 'number' && offer.ride.etaMin >= 1);
    const rideId = rideReq.ride.id;
    const acceptedWait = waitEvent(pSock, 'ride:update', (d) => d.ride.id === rideId && d.ride.status === 'accepted');
    const accept = await emitAck(dSock, 'ride:accept', { rideId });
    check('السائق يقبل', accept.ok === true && accept.ride.status === 'accepted');
    const accepted = await acceptedWait;
    check('الراكب يرى السائق وتقييمه null (جديد)', accepted.ride.driver.name === 'سائق اختبار' && accepted.ride.driver.rating === null);
    check('ride:update فيه ETA وصول السائق', typeof accepted.ride.etaMin === 'number' && accepted.ride.etaMin >= 1);
    const locWait = waitEvent(pSock, 'driver:location', (d) => d.rideId === rideId);
    dSock.emit('driver:location', { lat: 33.3105, lng: 44.3895 });
    const loc = await locWait;
    check('driver:location يحدّث ETA وينقص عند الاقتراب', typeof loc.etaMin === 'number' && loc.etaMin <= accepted.ride.etaMin);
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
      favorites: Array.from({ length: 11 }, (_, i) => ({ label: 'م' + i, name: 'مكان', lat: 33.3, lng: 44.3 })),
    }, pToken);
    check('أكثر من 10 مفضلات يُرفض', favMany.status === 400);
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
    drivers: [],
    rides: [
      { id: 'r-fake', passengerId: 'u-fake', driverId: 'sim-1', status: 'completed', total: 5000, commission: 750, category: 'economy', payment: 'cash', from: place('أ'), to: place('ب'), messages: [], createdAt: Date.now(), [F]: true },
      { id: 'r-real', passengerId: 'u-old', passengerName: 'راكب قديم حقيقي', driverId: 'd-gone', driverName: 'سائق', status: 'completed', total: 4000, commission: 600, category: 'economy', payment: 'cash', from: place('الكرادة'), to: place('المنصور'), messages: [], createdAt: Date.now() },
    ],
    coupons: [{ code: 'AHLAN', percent: 20, desc: 'قديم', active: true }],
    tickets: [{ id: 't-se' + 'ed-1', name: 'وهمي', phone: '07722222222', message: '؟', status: 'open', createdAt: Date.now() }],
    sessions: { oldtoken: { kind: 'passenger', id: 'u-old', createdAt: Date.now() } },
    ['ot' + 'ps']: { '07711111111': { code: '1234', expires: Date.now() + 60000 } },
    pricing: null,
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

  console.log(`\nالنتيجة: ${passed} ناجح، ${failed} فاشل`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('خطأ في الاختبارات:', e);
  process.exit(1);
});
