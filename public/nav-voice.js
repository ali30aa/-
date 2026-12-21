'use strict';
/* وصلني v140 — إرشاد صوتي بالفصحى الهادئة للسائق بأسلوب العينة 6 التي اختارها علي (صوت وصلني الخاص،
   بأسلوب إرشاد خطوة بخطوة، بلا أي صوت أو شعار لغيرنا).
   منطق نقي قابل للاختبار + نطق Web Speech بصوت عربي نسائي إن توفر. */
(function (root) {
  function distM(a, b) {
    const R = 6371000, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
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
  /* آلة إعلانات: كل إعلان مرة عند عتبته، أولوية للأقرب، بلا تداخل */
  function createGuide(opts) {
    const say = (opts && opts.say) || function () {};
    let leg = null; // {key,label,steps,coords,target,announced:Set,nearSaid,arrived}
    let offCount = 0, lastRerouteAt = 0;
    function startLeg(key, label, steps, coords, target, opening) {
      leg = { key, label, steps: steps || [], coords: coords || [], target,
        announced: new Set(), nearSaid: false, arrived: false, idx: 0 };
      offCount = 0;
      if (opening) say(opening);
      return leg;
    }
    function stop() { leg = null; }
    /* يعيد: null أو 'arrived' أو 'reroute' */
    function update(loc, now) {
      if (!leg || !loc) return null;
      now = now || Date.now();
      const toTarget = distM(loc, leg.target);
      if (!leg.arrived && toTarget <= 45) {
        leg.arrived = true;
        say(leg.label === 'المقصد' || leg.label === 'المقصد الثاني' || leg.label === 'نقطة الانطلاق' ? 'لقد وصلت إلى وجهتك.' : `لقد وصلت إلى ${leg.label}.`);
        return 'arrived';
      }
      if (!leg.nearSaid && toTarget <= 320 && toTarget > 45) {
        leg.nearSaid = true;
        say(`لقد أصبحت قريباً جداً من ${leg.label}.`);
      }
      /* الخروج عن المسار: مرتين متتاليتين أبعد من 70م */
      if (leg.coords.length > 1 && distToLineM(loc, leg.coords) > 70) {
        offCount += 1;
        if (offCount >= 2 && now - lastRerouteAt > 45000) {
          lastRerouteAt = now; offCount = 0;
          say('لقد خرجت عن المسار. جارٍ إعادة حساب الطريق.');
          return 'reroute';
        }
      } else offCount = 0;
      /* المناورات القادمة */
      while (leg.idx < leg.steps.length) {
        const step = leg.steps[leg.idx];
        const locStep = step.maneuver && step.maneuver.location;
        if (!locStep) { leg.idx += 1; continue; }
        const d = distM(loc, { lat: locStep[1], lng: locStep[0] });
        if (d <= 35) { // عند المنعطف
          if (isTurn(step) && !leg.announced.has(leg.idx + ':at')) {
            leg.announced.add(leg.idx + ':at');
            say(`الآن ${maneuverPhrase(step)}، ثم استمر مباشرة.`);
          }
          leg.idx += 1;
          continue;
        }
        if (isTurn(step)) {
          if (d <= 230 && !leg.announced.has(leg.idx + ':200')) {
            leg.announced.add(leg.idx + ':200');
            say(`بعد ${distanceWords(d)} ${maneuverPhrase(step)}، ثم استمر مباشرة.`);
          } else if (d <= 550 && d > 230 && !leg.announced.has(leg.idx + ':500')) {
            leg.announced.add(leg.idx + ':500');
            say(`بعد ${distanceWords(d)} ${maneuverPhrase(step)}.`);
          }
        }
        break;
      }
      return null;
    }
    return { startLeg, stop, update, get leg() { return leg; } };
  }

  /* ---------- النطق ---------- */
  let enabled = true;
  try { enabled = localStorage.getItem('wassalni-nav-voice') !== '0'; } catch (_) { /* */ }
  let voiceCache = null, warnedNoArabic = false;
  function pickVoice() {
    if (!('speechSynthesis' in root)) return null;
    const voices = root.speechSynthesis.getVoices() || [];
    if (!voices.length) return null;
    const arabic = voices.filter((v) => /^ar([-_]|$)/i.test(v.lang || ''));
    if (!arabic.length) return null;
    const female = /(female|salma|hoda|amira|layla|laila|zeina|mariam|noura|zira)/i;
    return arabic.find((v) => /^ar[-_]IQ/i.test(v.lang) && female.test(v.name))
      || arabic.find((v) => female.test(v.name))
      || arabic.find((v) => /^ar[-_]IQ/i.test(v.lang))
      || arabic[0];
  }
  function hasArabicVoice() { return Boolean(pickVoice()); }
  function speak(text, onNoArabic) {
    if (!enabled || !text) return false;
    if (!('speechSynthesis' in root)) {
      if (!warnedNoArabic) { warnedNoArabic = true; if (onNoArabic) onNoArabic(); }
      return false;
    }
    const voice = voiceCache || (voiceCache = pickVoice());
    if (!voice) {
      if (!warnedNoArabic) { warnedNoArabic = true; if (onNoArabic) onNoArabic(); }
      return false;
    }
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.voice = voice; u.lang = voice.lang || 'ar-IQ';
      u.rate = 0.98; u.pitch = 1.0; u.volume = 1; // بنية هادئة واضحة بالفصحى، أسلوب العينة 6
      root.speechSynthesis.speak(u);
      return true;
    } catch (_) { return false; }
  }
  function setEnabled(on) {
    enabled = Boolean(on);
    try { localStorage.setItem('wassalni-nav-voice', enabled ? '1' : '0'); } catch (_) { /* */ }
    if (!enabled && 'speechSynthesis' in root) { try { root.speechSynthesis.cancel(); } catch (_) { /* */ } }
    return enabled;
  }
  function cancel() {
    if ('speechSynthesis' in root) { try { root.speechSynthesis.cancel(); } catch (_) { /* */ } }
  }
  if ('speechSynthesis' in root && root.speechSynthesis.addEventListener) {
    root.speechSynthesis.addEventListener('voiceschanged', () => { voiceCache = null; });
  }

  const api = { distM, distanceWords, maneuverPhrase, isTurn, distToLineM,
    createGuide, speak, setEnabled, cancel, hasArabicVoice,
    get enabled() { return enabled; } };
  root.WassalniNavVoice = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
