'use strict';
/* وصلني v153 — إرشاد صوتي بملفات MP3 منفصلة بصوت بنية الفصحى نفسه (العينة 6):
   علي سمع صوت رجل من نطق هاتفه فأُلغي نطق الجهاز نهائياً، ثم لم يعمل
   زر التجربة لأن مستمعاته كانت داخل ضغطة زر الموقع. الآن كل مقطع ملف
   /nav-voice/<id>.mp3 يقدّمه الخادم ويُشغَّل بعنصر Audio مباشرة. */
(function (root) {
  function distM(a, b) {
    const R = 6371000, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  /* v153: رياضيات heading-up. الزاوية المعروضة مستمرة غير مطبّعة:
     359←1 تصبح 359←361 فتدور الخريطة درجتين فقط، لا لفّة 358 درجة. */
  function normalizeHeading(deg) {
    const n = Number(deg);
    return Number.isFinite(n) ? ((n % 360) + 360) % 360 : 0;
  }
  function shortestAngleDelta(fromDeg, toDeg) {
    return ((normalizeHeading(toDeg) - normalizeHeading(fromDeg) + 540) % 360) - 180;
  }
  function continuousHeading(previousContinuous, targetDeg, factor) {
    const prev = Number.isFinite(Number(previousContinuous)) ? Number(previousContinuous) : normalizeHeading(targetDeg);
    const f = Math.max(0, Math.min(1, Number.isFinite(Number(factor)) ? Number(factor) : 1));
    return prev + shortestAngleDelta(prev, targetDeg) * f;
  }
  function mapRotationDeg(continuous) { return -Number(continuous || 0); }
  function counterRotationDeg(continuous) { return Number(continuous || 0); }
  function bearingDeg(a, b) {
    if (!a || !b) return null;
    const lat1 = a.lat * Math.PI / 180, lat2 = b.lat * Math.PI / 180;
    const dLng = (b.lng - a.lng) * Math.PI / 180;
    const y = Math.sin(dLng) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
    return normalizeHeading(Math.atan2(y, x) * 180 / Math.PI);
  }
  function headingFromMovement(previous, next, minDistanceM) {
    if (!previous || !next || distM(previous, next) < (minDistanceM || 10)) return null;
    return bearingDeg(previous, next);
  }
  /* مسافة منطوقة بالفصحى */
  function distanceWords(m) {
    if (m < 60) return 'الآن';
    if (m < 150) return 'مئة متر';
    if (m < 250) return 'مئتي متر';
    if (m < 350) return 'ثلاثمئة متر';
    if (m < 450) return 'أربعمئة متر';
    if (m < 650) return 'خمسمئة متر';
    if (m < 900) return 'سبعمئة متر';
    if (m < 1400) return 'كيلومتر واحد';
    if (m < 2400) return 'كيلومترين';
    return Math.round(m / 1000) + ' كيلومترات';
  }
  /* مناورة OSRM ← عبارة فصحى قصيرة */
  function maneuverPhrase(step) {
    const man = (step && step.maneuver) || {};
    const type = man.type || '', mod = man.modifier || '';
    const exit = man.exit;
    if (type === 'arrive') return 'لقد وصلت';
    if (type === 'depart') return 'استمر مباشرة';
    if (type === 'roundabout' || type === 'rotary') {
      return exit ? `عند الدوار خذ المخرج رقم ${exit}` : 'ادخل الدوار';
    }
    if (type === 'fork') return mod.includes('left') ? 'خذ الاتجاه الأيسر' : 'خذ الاتجاه الأيمن';
    if (type === 'merge') return 'اندمج مع الطريق';
    if (type === 'end of road') return mod.includes('left') ? 'في نهاية الطريق انعطف يساراً' : 'في نهاية الطريق انعطف يميناً';
    if (mod === 'uturn') return 'استدر وارجع';
    if (mod.includes('sharp left')) return 'انعطف يساراً بحدة';
    if (mod.includes('sharp right')) return 'انعطف يميناً بحدة';
    if (mod.includes('slight left')) return 'انحرف قليلاً إلى اليسار';
    if (mod.includes('slight right')) return 'انحرف قليلاً إلى اليمين';
    if (mod.includes('left')) return 'انعطف يساراً';
    if (mod.includes('right')) return 'انعطف يميناً';
    return 'استمر مباشرة';
  }
  function isTurn(step) {
    const p = maneuverPhrase(step);
    return p !== 'استمر مباشرة' && p !== 'لقد وصلت';
  }
  /* مقطع صوتي لكل مناورة/مسافة/هدف — كلها بصوت العينة 6 المضمّن */
  function maneuverClip(step) {
    const man = (step && step.maneuver) || {};
    const type = man.type || '', mod = man.modifier || '';
    if (type === 'roundabout' || type === 'rotary') return man.exit >= 1 && man.exit <= 5 ? 'exit' + man.exit : 'roundabout';
    if (type === 'fork') return mod.includes('left') ? 'fork-left' : 'fork-right';
    if (type === 'merge') return 'merge';
    if (type === 'end of road') return mod.includes('left') ? 'end-left' : 'end-right';
    if (mod === 'uturn') return 'uturn';
    if (mod.includes('sharp left')) return 'sharp-left';
    if (mod.includes('sharp right')) return 'sharp-right';
    if (mod.includes('slight left')) return 'slight-left';
    if (mod.includes('slight right')) return 'slight-right';
    if (mod.includes('left')) return 'left';
    if (mod.includes('right')) return 'right';
    return 'straight';
  }
  function distanceClip(m) {
    if (m < 75) return 'd50';
    if (m < 150) return 'd100';
    if (m < 250) return 'd200';
    if (m < 350) return 'd300';
    if (m < 450) return 'd400';
    if (m < 650) return 'd500';
    if (m < 900) return 'd700';
    if (m < 1400) return 'd1000';
    return 'd2000';
  }
  const LABEL_CLIP = { 'الزبون': 'customer', 'المتجر': 'store', 'المقصد': 'destination',
    'المقصد الثاني': 'second', 'نقطة الانطلاق': 'pickup' };
  /* أقرب مسافة من نقطة لخط المسار (متر) — لكشف الخروج عن المسار */
  function distToLineM(pt, coords) {
    if (!coords || coords.length < 2) return 0;
    let best = Infinity;
    const kx = 111320 * Math.cos(pt.lat * Math.PI / 180), ky = 110540;
    const px = pt.lng * kx, py = pt.lat * ky;
    for (let i = 0; i < coords.length - 1; i++) {
      const ax = coords[i][1] * kx, ay = coords[i][0] * ky;
      const bx = coords[i + 1][1] * kx, by = coords[i + 1][0] * ky;
      const dx = bx - ax, dy = by - ay;
      const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      best = Math.min(best, Math.hypot(ex, ey));
    }
    return best;
  }
  /* آلة إعلانات v148: التقدم على خط المسار نفسه لا المسافة المستقيمة.
     سبب صمت المنعطفات عند علي: خطوة depart الأولى عند نقطة الانطلاق،
     فإن بدأت المرحلة والسائق أبعد من 35م عنها علق المؤشر عليها للأبد
     ولم يصل لأي منعطف. الآن نتخطى depart/arrive وكل خطوة تجاوزناها
     على الخط، ونعلن قبل المنعطف وعنده مرة واحدة بلا تكرار. */
  function projectOnRoute(pt, coords, cum) {
    if (!coords || coords.length < 2) return null;
    const kx = 111320 * Math.cos(pt.lat * Math.PI / 180), ky = 110540;
    const px = pt.lng * kx, py = pt.lat * ky;
    let best = null;
    for (let i = 0; i < coords.length - 1; i++) {
      const ax = coords[i][1] * kx, ay = coords[i][0] * ky;
      const bx = coords[i + 1][1] * kx, by = coords[i + 1][0] * ky;
      const dx = bx - ax, dy = by - ay;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = Math.hypot(ex, ey);
      if (!best || d < best.dist) best = { dist: d, along: cum[i] + t * Math.sqrt(len2) };
    }
    return best;
  }
  /* v152: سجل إعلانات دائم لكل مرحلة — إعادة رسم المسار أو إعادة
     الحساب أو تحديث GPS لا تعيد أي إعلان قيل من قبل أبداً */
  const spokenRegistry = new Map();
  function registryFor(key) {
    if (!spokenRegistry.has(key)) spokenRegistry.set(key, { announced: new Set(), near: false, arrived: false, hazards: new Set(), reroutes: 0 });
    return spokenRegistry.get(key);
  }
  function createGuide(opts) {
    const say = (opts && opts.say) || function () {};
    let leg = null;
    let offCount = 0, lastRerouteAt = 0;
    function prepareHazards(list) {
      if (!leg) return [];
      return (list || []).filter((h) => h && isFinite(h.lat) && isFinite(h.lng)).map((h) => {
        const pr = projectOnRoute(h, leg.coords, leg.cum);
        const hid = String(h.id || (h.lat + ',' + h.lng));
        return { id: hid, lat: h.lat, lng: h.lng,
          along: pr ? pr.along : null, off: pr ? pr.dist : Infinity, said: leg.reg.hazards.has(hid) };
      }).filter((h) => h.along !== null && h.off <= 30);
    }
    function startLeg(key, label, steps, coords, target, opening, hazards) {
      const cum = [0];
      (coords || []).forEach((c, i) => {
        if (i) cum.push(cum[i - 1] + distM({ lat: coords[i - 1][0], lng: coords[i - 1][1] }, { lat: c[0], lng: c[1] }));
      });
      const reg = registryFor(key);
      leg = { key, label, steps: steps || [], coords: coords || [], cum, target,
        announced: reg.announced, nearSaid: reg.near, arrived: reg.arrived, idx: 0, hazards: [], reg, maxAlong: -Infinity };
      leg.stepAlong = leg.steps.map((step) => {
        const l = step.maneuver && step.maneuver.location;
        if (!l) return null;
        const pr = projectOnRoute({ lat: l[1], lng: l[0] }, leg.coords, cum);
        return pr ? pr.along : null;
      });
      leg.hazards = prepareHazards(hazards);
      offCount = 0;
      if (opening) say(opening);
      return leg;
    }
    function stepSig(step) {
      const l = (step && step.maneuver && step.maneuver.location) || [0, 0];
      return maneuverClip(step) + '@' + Number(l[1]).toFixed(4) + ',' + Number(l[0]).toFixed(4);
    }
    function setHazards(list) { if (leg) leg.hazards = prepareHazards(list); }
    /* المنعطف القادم لشريط الملاحة العلوي: سهم ومسافة حقيقيان */
    function nextManeuver(loc) {
      if (!leg || !loc) return null;
      const proj = projectOnRoute(loc, leg.coords, leg.cum);
      for (let i = leg.idx; i < leg.steps.length; i++) {
        const step = leg.steps[i];
        const type = (step.maneuver && step.maneuver.type) || '';
        if (type === 'depart') continue;
        const l = step.maneuver && step.maneuver.location;
        if (!l) continue;
        const along = leg.stepAlong[i];
        const rem = (proj && along !== null) ? along - proj.along
          : distM(loc, { lat: l[1], lng: l[0] });
        if (rem < -35) continue;
        if (type === 'arrive') return { clip: 'arrived', phrase: 'الوصول إلى ' + leg.label, distanceM: Math.max(0, Math.round(rem)) };
        if (!isTurn(step) && (step.distance || 0) < 400) continue;
        return { clip: maneuverClip(step), phrase: maneuverPhrase(step), distanceM: Math.max(0, Math.round(rem)) };
      }
      return { clip: 'straight', phrase: 'استمر مباشرة إلى ' + leg.label,
        distanceM: Math.round(distM(loc, leg.target)) };
    }
    function stop() { leg = null; }
    function update(loc, now) {
      if (!leg || !loc) return null;
      now = now || Date.now();
      const toTarget = distM(loc, leg.target);
      if (!leg.arrived && toTarget <= 45) {
        leg.arrived = true; leg.reg.arrived = true;
        say(['arrived-' + (LABEL_CLIP[leg.label] || 'destination')]);
        return 'arrived';
      }
      if (!leg.nearSaid && toTarget <= 320 && toTarget > 45) {
        leg.nearSaid = true; leg.reg.near = true;
        say(['near-' + (LABEL_CLIP[leg.label] || 'destination')]);
      }
      let proj = projectOnRoute(loc, leg.coords, leg.cum);
      if (proj) { // تقدم لا يرجع للخلف باهتزاز GPS فلا يتكرر إعلان
        if (proj.along < leg.maxAlong - 15 && proj.dist <= 70) proj = { ...proj, along: leg.maxAlong };
        else leg.maxAlong = Math.max(leg.maxAlong, proj.along);
      }
      if (leg.coords.length > 1 && proj && proj.dist > 70) {
        offCount += 1;
        if (offCount >= 2 && now - lastRerouteAt > 45000) {
          lastRerouteAt = now; offCount = 0;
          say(['reroute']);
          return 'reroute';
        }
      } else offCount = 0;
      /* مطبات حقيقية من OSM على المسار فقط: تنبيه قبلها بنحو 100م */
      if (proj) leg.hazards.forEach((h) => {
        const rem = h.along - proj.along;
        if (!h.said && rem >= 55 && rem <= 165) { h.said = true; leg.reg.hazards.add(h.id); say(['d100', 'speed-bump']); }
        else if (rem < 55) { h.said = true; leg.reg.hazards.add(h.id); }
      });
      while (leg.idx < leg.steps.length) {
        const step = leg.steps[leg.idx];
        const type = (step.maneuver && step.maneuver.type) || '';
        if (type === 'depart' || type === 'arrive') { leg.idx += 1; continue; }
        const locStep = step.maneuver && step.maneuver.location;
        if (!locStep) { leg.idx += 1; continue; }
        const along = leg.stepAlong[leg.idx];
        const rem = (proj && along !== null) ? along - proj.along
          : distM(loc, { lat: locStep[1], lng: locStep[0] });
        if (rem < -35) { leg.idx += 1; continue; } // تجاوزناها: لا تعليق ولا إعلان متأخر
        const turn = isTurn(step);
        const longStraight = !turn && (step.distance || 0) >= 400;
        if (rem <= 35) {
          if ((turn || longStraight) && !leg.announced.has(stepSig(step) + ':at')) {
            leg.announced.add(stepSig(step) + ':at');
            say(turn ? ['now', maneuverClip(step), 'then-straight'] : ['straight']);
          }
          leg.idx += 1;
          continue;
        }
        if (turn || longStraight) {
          if (rem <= 230 && !leg.announced.has(stepSig(step) + ':200')) {
            leg.announced.add(stepSig(step) + ':200');
            say(turn ? [distanceClip(rem), maneuverClip(step), 'then-straight']
              : [distanceClip(rem), 'straight']);
          } else if (rem <= 550 && rem > 230 && !leg.announced.has(stepSig(step) + ':500')) {
            leg.announced.add(stepSig(step) + ':500');
            say([distanceClip(rem), maneuverClip(step)]);
          }
        }
        break;
      }
      return null;
    }
    return { startLeg, setHazards, stop, update, nextManeuver, get leg() { return leg; } };
  }

  /* ---------- تشغيل ملفات MP3 المنفصلة (لا نطق جهاز أبداً) ----------
     v147: سبب فشل زر التجربة عند علي أن مستمعات الصوت كانت مسجلة
     داخل معالج ضغطة زر الموقع في driver.js فلا تُربط أبداً قبلها.
     الآن الربط مباشر عند بدء التطبيق، وكل مقطع ملف MP3 منفصل من
     الخادم يُشغَّل بعنصر Audio واحد مشترك فُتح بلمسة حقيقية. */
  const CLIP_IDS = new Set(('accepted-customer accepted-store trip-start picked-up trip-end second-stop voice-on '
    + 'near-customer near-store near-destination near-second near-pickup arrived-customer arrived-store '
    + 'arrived-destination arrived-second arrived-pickup reroute d50 d100 d200 d300 d400 d500 d700 d1000 d2000 '
    + 'now right left sharp-right sharp-left slight-right slight-left uturn fork-right fork-left merge '
    + 'end-right end-left roundabout exit1 exit2 exit3 exit4 exit5 straight then-straight speed-bump').split(' '));
  function clipUrl(id) { return '/nav-voice/' + id + '.mp3?v=148'; }
  let enabled = true;
  try { enabled = localStorage.getItem('wassalni-nav-voice') !== '0'; } catch (_) { /* */ }
  let queue = [], playing = false, player = null, unlocked = false, onError = null;
  function ensurePlayer() {
    if (player || typeof Audio === 'undefined') return player;
    player = new Audio();
    player.preload = 'auto';
    player.volume = 1;
    player.setAttribute('playsinline', '');
    player.addEventListener('ended', () => { playing = false; playNext(); });
    player.addEventListener('error', () => {
      if (!playing) return;
      playing = false;
      if (onError) onError();
      playNext();
    });
    return player;
  }
  function playClipNow(id) {
    const p = ensurePlayer();
    if (!p || !CLIP_IDS.has(id)) return Promise.resolve(false);
    try {
      playing = true;
      p.muted = false;
      p.volume = 1;
      p.src = clipUrl(id);
      const pr = p.play();
      if (pr && pr.then) return pr.then(() => { unlocked = true; return true; })
        .catch(() => { playing = false; return false; });
      unlocked = true;
      return Promise.resolve(true);
    } catch (_) { playing = false; return Promise.resolve(false); }
  }
  /* يُستدعى داخل لمسة قبول الطلب نفسها: يشغّل مقطعاً صامتاً قصيراً
     على العنصر نفسه فيسمح iOS بتشغيل الإعلانات التالية عليه */
  function unlock() {
    const p = ensurePlayer();
    if (!p) return Promise.resolve(false);
    if (unlocked) return Promise.resolve(true);
    try {
      p.src = clipUrl('now');
      p.muted = true;
      const pr = p.play();
      const finish = (ok) => {
        try { p.pause(); p.currentTime = 0; } catch (_) { /* */ }
        p.muted = false;
        unlocked = Boolean(ok);
        return unlocked;
      };
      if (pr && pr.then) return pr.then(() => finish(true)).catch(() => finish(false));
      return Promise.resolve(finish(true));
    } catch (_) { return Promise.resolve(false); }
  }
  function playNext() {
    if (playing || !queue.length) return;
    const id = queue.shift();
    playClipNow(id).then((ok) => {
      if (!ok) { if (onError) onError(); playNext(); }
    });
  }
  /* تجربة صوت عند الضغط: تشغيل مباشر مسموع داخل اللمسة نفسها،
     بلا انتظار فتح قفل وبلا احترام كتم قديم — الزر للتجربة أصلاً */
  function test() {
    queue = [];
    playing = false;
    return playClipNow('voice-on').then((ok) => {
      if (!ok && onError) onError();
      return ok;
    });
  }
  /* speak(['accepted-customer']) أو speak('voice-on') — ملفات العينة 6 فقط */
  function speak(ids) {
    if (!enabled || !ids) return false;
    const list = (Array.isArray(ids) ? ids : [ids]).filter((id) => CLIP_IDS.has(id));
    if (!list.length) return false;
    queue.push(...list);
    playNext();
    return true;
  }
  function cancel() {
    queue = [];
    playing = false;
    if (player) { try { player.pause(); } catch (_) { /* */ } }
  }
  function setEnabled(on) {
    enabled = Boolean(on);
    try { localStorage.setItem('wassalni-nav-voice', enabled ? '1' : '0'); } catch (_) { /* */ }
    if (!enabled) cancel();
    return enabled;
  }
  function hasArabicVoice() { return CLIP_IDS.size > 0; }

  const api = { normalizeHeading, shortestAngleDelta, continuousHeading, mapRotationDeg, counterRotationDeg, bearingDeg, headingFromMovement, distM, distanceWords, maneuverPhrase, maneuverClip, distanceClip, isTurn, distToLineM,
    createGuide, projectOnRoute, speak, setEnabled, cancel, hasArabicVoice, unlock, test, clipUrl, clipIds: CLIP_IDS,
    set onError(fn) { onError = fn; },
    get unlocked() { return unlocked; },
    get enabled() { return enabled; } };
  root.WassalniNavVoice = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
