'use strict';
/* وصلني v155 — ملاحة MapLibre GL JS لشاشة السائق فقط (تكسي/تك تك/دلفري).
   نموذج 3 الباستيل الهادئ من هوية وصلني برتقالي/فيروزي ولمسات ستيكر
   التطبيق. دوران heading-up وميلان أصليان ناعمان، سيارة أسفل الوسط،
   دبابيس أ، خط مسار برتقالي. بلاطات OpenFreeMap المجانية بلا مفتاح
   (قانونية تجارياً) مع احتياطي بلاطات OSM النقطية داخل MapLibre نفسه،
   ورجوع كامل لخريطة Leaflet الحالية عند غياب WebGL أو فشل التحميل.
   بلا ويز/لوغو/ازدحام وهمي/بيانات نموذج. بقية الشاشات Leaflet كما هي. */
(() => {
  /* v157: الأسلوب الباستيل مستضاف ذاتياً عندنا (/nav-style.json، مولّد
     من Liberty ومحوّل بألوان وصلني) فلا يعتمد بدء الخريطة على جلب
     أسلوب خارجي؛ البلاطات والخطوط وحدها من OpenFreeMap المجانية. */
  const STYLE_URLS = ['/nav-style.json?v=159'];
  /* أقصر فرق زاوي: عبور الشمال 359←1 درجتان لا لفّة كاملة */
  function shortestDelta(from, to) {
    return ((to - from) % 360 + 540) % 360 - 180;
  }
  /* bearing الهدف نسبة لاتجاه الخريطة الحالي حتى يدور بأقصر طريق */
  function bearingTarget(currentBearing, heading) {
    const h = ((heading % 360) + 360) % 360;
    return currentBearing + shortestDelta(currentBearing, h);
  }
  function zoomForSpeed(kmh) {
    const v = kmh || 0;
    return v < 15 ? 16.5 : v < 35 ? 16 : v < 60 ? 15.5 : v < 90 ? 15 : 14.5;
  }
  /* أسلوب باستيل هادئ من هوية وصلني: أرض كريمية، حدائق نعناعية،
     ماء فيروزي باستيل، طرق بيضاء/خوخية، رئيسية برتقالية فاتحة،
     مبانٍ رملية، تسميات رمادية مخضرة هادئة. يحوّل أسلوب OpenFreeMap
     (OpenMapTiles) بلا لمس مصادره أو طبقاته البنيوية. */
  function pastelStyle(style) {
    const s = JSON.parse(JSON.stringify(style));
    /* v159 تخفيف: حذف الطبقات الثقيلة — مبانٍ ثلاثية، نقاط اهتمام،
       أسماء شوارع صغيرة/ممرات، دروع، أسهم اتجاه واحد، تسميات ماء/بلدان،
       تهشير سكك، أنفاق، وإطارات طرق صغيرة (casing) — تبقى الطرق
       الرئيسية وأسماؤها والماء والحدائق والمدن. */
    const HEAVY = /^(natural_earth|building-3d|poi_|airport|road_one_way|highway-name-(path|minor)|highway-shield|road_shield|waterway_line_label|water_name|label_(other|village|state|country)|boundary_disputed|park_outline|road_area_pattern|tunnel_|aeroway_)/;
    const HEAVY2 = /(rail_hatching|_casing$)/;
    s.layers = (s.layers || []).filter((l) => !HEAVY.test(l.id || '')
      && !(HEAVY2.test(l.id || '') && !/motorway|trunk_primary|secondary_tertiary/.test(l.id || '')));
    const paint = (l, key, val) => { l.paint = l.paint || {}; l.paint[key] = val; };
    for (const l of s.layers) {
      const id = l.id || '';
      if (l.type === 'background') paint(l, 'background-color', '#f7f1e3');
      else if (/^park/.test(id)) paint(l, 'fill-color', '#c9e8b8');
      else if (/landcover_(wood|grass)/.test(id)) paint(l, 'fill-color', '#d3edc2');
      else if (/landcover_wetland/.test(id)) paint(l, 'fill-color', '#c4e8dd');
      else if (/landcover_sand/.test(id)) paint(l, 'fill-color', '#f6e7c8');
      else if (/landcover_ice/.test(id)) paint(l, 'fill-color', '#eef6f4');
      else if (/landuse_residential/.test(id)) paint(l, 'fill-color', '#f3ead9');
      else if (/landuse_(pitch|track)/.test(id)) paint(l, 'fill-color', '#cdeac0');
      else if (/landuse_cemetery/.test(id)) paint(l, 'fill-color', '#dceccf');
      else if (/landuse_hospital/.test(id)) paint(l, 'fill-color', '#f9e3e0');
      else if (/landuse_school/.test(id)) paint(l, 'fill-color', '#f7ecd2');
      else if (id === 'water') paint(l, 'fill-color', '#a5e3dc');
      else if (/^waterway/.test(id)) paint(l, 'line-color', '#7fd4cc');
      else if (/^building/.test(id)) {
        if (l.type === 'fill') { paint(l, 'fill-color', '#efe2cd'); paint(l, 'fill-outline-color', '#e0cdaa'); }
        if (l.type === 'fill-extrusion') paint(l, 'fill-extrusion-color', '#f2e6d2');
      } else if (/aeroway/.test(id) && l.type === 'fill') paint(l, 'fill-color', '#efe9dc');
      else if (/casing/.test(id)) paint(l, 'line-color', /motorway|trunk|primary/.test(id) ? '#ffd9ae' : '#ffffff');
      else if (/road_motorway|tunnel_motorway|bridge_motorway/.test(id)) paint(l, 'line-color', '#ffb066');
      else if (/trunk_primary/.test(id)) paint(l, 'line-color', '#ffcf8f');
      else if (/secondary_tertiary/.test(id)) paint(l, 'line-color', '#ffe9bd');
      else if (/road_(minor|link|service)|tunnel_(minor|link|service)|bridge_(minor|link|service)/.test(id)) paint(l, 'line-color', '#ffffff');
      else if (/path_pedestrian/.test(id)) paint(l, 'line-color', '#f0dfc2');
      else if (/rail/.test(id)) paint(l, 'line-color', '#d9cdb8');
      else if (l.type === 'symbol') {
        paint(l, 'text-color', /road|transportation/.test(id) ? '#97835f' : '#64766c');
        paint(l, 'text-halo-color', '#fff9ee');
        paint(l, 'text-halo-width', 1.2);
      }
    }
    return s;
  }
  /* احتياطي بلاطات OSM النقطية المجانية بلا مفتاح داخل MapLibre نفسه
     إن تعذر مصدر المتجهات — يبقى الدوران والميلان الأصليان */
  function rasterFallbackStyle() {
    return {
      version: 8,
      sources: {
        osm: {
          type: 'raster',
          tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
          tileSize: 256, maxzoom: 19,
          attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
        },
      },
      layers: [
        { id: 'bg', type: 'background', paint: { 'background-color': '#f7f1e3' } },
        { id: 'osm', type: 'raster', source: 'osm',
          paint: { 'raster-saturation': -0.25, 'raster-contrast': -0.05, 'raster-brightness-min': 0.04 } },
      ],
    };
  }
  const helpers = { shortestDelta, bearingTarget, zoomForSpeed, pastelStyle, rasterFallbackStyle, STYLE_URLS };
  if (typeof module !== 'undefined' && module.exports) { module.exports = helpers; return; }
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  let map = null, ready = false, loading = false, failed = false, shown = false, rendered = false;
  let routeCoords = null, routeEstimated = false, target = null, vehicle = null;
  let targetMarker = null, vehicleMarker = null, dragHandler = null, styleFallbackTried = false;
  let waiters = [], lastError = '', attempts = 0, statusHandler = null, cachedStyle = null;
  function notifyStatus() { if (statusHandler) { try { statusHandler(status()); } catch (_) {} } }
  function status() {
    return { ready, shown, loading, failed, attempts, lastError,
      engine: ready && shown && rendered ? 'maplibre' : loading || (ready && !rendered) ? 'loading' : failed ? 'leaflet-fallback' : 'idle' };
  }

  function supported() {
    try {
      const c = document.createElement('canvas');
      const gl = window.WebGLRenderingContext
        && (c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
      if (gl) { /* v157: حرّر سياق الفحص فوراً — iOS يحدّ عدد سياقات WebGL */
        const ext = gl.getExtension && gl.getExtension('WEBGL_lose_context');
        if (ext) ext.loseContext();
      }
      return Boolean(gl);
    } catch (_) { return false; }
  }
  function loadVendor(cb) {
    if (window.maplibregl) return cb(true);
    if (!document.querySelector('link[data-maplibre-css]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet'; link.href = '/vendor/maplibre-gl.css?v=159';
      link.dataset.maplibreCss = '1'; document.head.appendChild(link);
    }
    let done = false;
    const finish = (ok) => { if (!done) { done = true; cb(ok); } };
    const js = document.createElement('script');
    js.src = '/vendor/maplibre-gl.js?v=159';
    js.onload = () => finish(Boolean(window.maplibregl));
    js.onerror = () => finish(false);
    /* v157: مهلة تحميل — بلا مهلة كان التعليق يبقي Leaflet صامتاً للأبد */
    setTimeout(() => finish(Boolean(window.maplibregl)), 8000);
    document.head.appendChild(js);
  }
  async function fetchStyle() {
    if (cachedStyle) return JSON.parse(JSON.stringify(cachedStyle));
    for (const url of STYLE_URLS) {
      try {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 6000) : null;
        const res = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
        if (timer) clearTimeout(timer);
        if (!res.ok) continue;
        const style = await res.json();
        if (style && style.layers && style.sources) { cachedStyle = pastelStyle(style); return JSON.parse(JSON.stringify(cachedStyle)); }
      } catch (_) { /* جرّب التالي ثم الاحتياطي النقطي */ }
    }
    return rasterFallbackStyle();
  }
  function settle(ok) { notifyStatus(); const w = waiters; waiters = []; w.forEach((x) => { try { ok ? x[0] && x[0]() : x[1] && x[1](lastError); } catch (_) {} }); }
  function ensure(onReady, onFail) {
    if (ready && map) return onReady && onReady();
    waiters.push([onReady, onFail]);
    if (loading) return;
    if (!supported()) { lastError = 'webgl-unsupported'; failed = true; return settle(false); }
    failed = false; loading = true; attempts++; notifyStatus();
    loadVendor(async (ok) => {
      if (!ok) { loading = false; failed = true; lastError = 'vendor-load-failed'; return settle(false); }
      const el = document.getElementById('navMapD');
      if (!el) { loading = false; failed = true; lastError = 'container-missing'; return settle(false); }
      el.classList.remove('hidden'); // v156: حاوية ظاهرة قبل الإنشاء فلا canvas بارتفاع صفر على iOS
      const style = await fetchStyle();
      try {
        map = new window.maplibregl.Map({
          container: el, style,
          center: vehicle ? [vehicle.lng, vehicle.lat] : [44.3661, 33.3152],
          zoom: 16, pitch: 45, bearing: vehicle && typeof vehicle.heading === 'number' ? vehicle.heading : 0,
          maxPitch: 50, attributionControl: { compact: true },
          /* v159: دقة رسم محدودة — آيفون DPR3 كان يرسم 9 أضعاف البكسلات */
          pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
          maxTileCacheSize: 32, collectResourceTiming: false,
          dragRotate: false, pitchWithRotate: false, touchPitch: false,
          fadeDuration: 0,
        });
      } catch (e) { loading = false; failed = true; lastError = 'map-create:' + (e && e.message || e); return settle(false); }
      map.on('dragstart', () => { if (dragHandler) dragHandler(); });
      map.on('zoomstart', (e) => { if (e && e.originalEvent && dragHandler) dragHandler(); });
      map.on('error', (e) => { lastError = 'map-error:' + ((e && e.error && e.error.message) || 'tile/style');
        if (!ready && !styleFallbackTried) {
          styleFallbackTried = true;
          try { map.setStyle(rasterFallbackStyle()); } catch (_) { /* Leaflet احتياطاً */ }
        }
      });
      map.on('style.load', () => {
        addRouteLayers();
        ready = true; lastError = ''; notifyStatus();
        applyRoute(); applyTarget(); applyVehicle();
        /* v158: لا نجاح ولا شريحة MapLibre إلا بعد أول رسم فعلي
           لبلاطات الأسلوب — style.load وحده كان يكذب والمرئي Leaflet */
        const checkRendered = () => {
          if (rendered || !map) return;
          let tiles = false;
          try { tiles = map.areTilesLoaded(); } catch (_) {}
          if (tiles) { rendered = true; loading = false; notifyStatus(); settle(true); }
        };
        map.on('render', checkRendered);
        map.on('sourcedata', checkRendered);
        map.on('idle', checkRendered);
        checkRendered();
      });
      /* مهلة صدق: إن لم يجهز الأسلوب رجعنا Leaflet بلا شاشة فارغة */
      setTimeout(() => {
        if (!rendered) { loading = false; failed = true; ready = false; lastError = lastError || 'tiles-not-rendered'; if (map) { try { map.remove(); } catch (_) {} map = null; } hide(); settle(false); }
      }, 12000);
    });
  }
  function addRouteLayers() {
    if (!map || map.getSource('wassalni-route')) return;
    map.addSource('wassalni-route', {
      type: 'geojson', lineMetrics: true,
      data: { type: 'Feature', geometry: { type: 'LineString', coordinates: [] } },
    });
    map.addLayer({
      id: 'wassalni-route-case', type: 'line', source: 'wassalni-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#ffffff', 'line-width': 11 },
    });
    map.addLayer({
      id: 'wassalni-route-line', type: 'line', source: 'wassalni-route',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-width': 7.5,
        'line-gradient': ['interpolate', ['linear'], ['line-progress'],
          0, '#f96d00', 0.55, '#ff8a1e', 1, '#0ea5b7'],
      },
    });
  }
  let lastRouteKey = '';
  function applyRoute() {
    if (!ready || !map || !map.getSource('wassalni-route')) return;
    const rk = (routeCoords ? routeCoords.length + ':' + routeCoords[0] + ':' + routeCoords[routeCoords.length - 1] : '0')
      + ':' + (routeEstimated ? 1 : 0);
    if (rk === lastRouteKey) return; // v159: لا إعادة بناء مصدر بلا تغير
    lastRouteKey = rk;
    const coords = (routeCoords || []).filter((c) => c && isFinite(c[0]) && isFinite(c[1]))
      .map((c) => [c[1], c[0]]);
    map.getSource('wassalni-route').setData({
      type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
    });
    if (map.getLayer('wassalni-route-line')) {
      map.setPaintProperty('wassalni-route-line', 'line-dasharray',
        routeEstimated ? [0.4, 1.6] : null);
    }
  }
  function pinElement(kind) {
    const el = document.createElement('div');
    el.className = 'nav-ml-pin';
    el.innerHTML = window.Taxi && window.Taxi.glossyPinHtml
      ? window.Taxi.glossyPinHtml(kind) : '<div class="pin-glossy"></div>';
    return el;
  }
  function applyTarget() {
    if (!ready || !map) return;
    if (!target) { if (targetMarker) { targetMarker.remove(); targetMarker = null; } return; }
    if (!targetMarker || targetMarker._kind !== target.kind) {
      if (targetMarker) targetMarker.remove();
      targetMarker = new window.maplibregl.Marker({
        element: pinElement(target.kind), anchor: 'bottom', offset: [-26, 2],
      }).setLngLat([target.lng, target.lat]).addTo(map);
      targetMarker._kind = target.kind;
    } else targetMarker.setLngLat([target.lng, target.lat]);
  }
  function vehicleElement(vt) {
    const el = document.createElement('div');
    el.className = 'nav-ml-vehicle';
    const ic = window.Taxi && window.Taxi.icon
      ? window.Taxi.icon(vt === 'motorbike' ? 'bike' : vt === 'tuktuk' ? 'tuktuk' : 'car') : '';
    el.innerHTML = '<span class="nav-ml-veh-arrow" aria-hidden="true"></span>'
      + '<span class="nav-ml-veh-badge">' + ic + '</span>';
    return el;
  }
  function applyVehicle() {
    if (!ready || !map || !vehicle) return;
    if (!vehicleMarker || vehicleMarker._vt !== vehicle.vehicleType) {
      if (vehicleMarker) vehicleMarker.remove();
      vehicleMarker = new window.maplibregl.Marker({
        element: vehicleElement(vehicle.vehicleType),
        anchor: 'center', rotationAlignment: 'map', pitchAlignment: 'map',
      }).setLngLat([vehicle.lng, vehicle.lat]).addTo(map);
      vehicleMarker._vt = vehicle.vehicleType;
    } else vehicleMarker.setLngLat([vehicle.lng, vehicle.lat]);
    if (typeof vehicle.heading === 'number' && Number.isFinite(vehicle.heading)) {
      vehicleMarker.setRotation(((vehicle.heading % 360) + 360) % 360);
    }
  }
  function show() {
    const el = document.getElementById('navMapD');
    if (!el || !ready || !rendered) return false;
    el.classList.remove('hidden');
    document.body.classList.add('nav-maplibre-on');
    shown = true; notifyStatus();
    if (map) requestAnimationFrame(() => map.resize());
    return true;
  }
  function hide() {
    const el = document.getElementById('navMapD');
    if (el) el.classList.add('hidden');
    document.body.classList.remove('nav-maplibre-on');
    shown = false; notifyStatus();
  }
  /* كاميرا ملاحة: السيارة أسفل الوسط والمسار أمامها، اتجاه الحركة
     لأعلى الشاشة، ميلان ناعم، تقريب حسب السرعة */
  let lastCamAt = 0, lastCamKey = '';
  function camera(opts) {
    if (!ready || !map || !shown || !opts || !opts.loc) return false;
    const heading = typeof opts.heading === 'number' && Number.isFinite(opts.heading) ? opts.heading : 0;
    /* v159: كاميرا بمعدل أقل — تحديث كل 400ms كحد أقصى، وتخطي
       التغيرات التافهة، فلا أنيميشنات متداخلة تثقل الآيفون */
    const now = Date.now();
    const key = [opts.loc.lat.toFixed(4), opts.loc.lng.toFixed(4),
      Math.round(heading / 3), opts.zoom || 0].join('|');
    if (!opts.force && (now - lastCamAt < 400 || key === lastCamKey)) return true;
    lastCamAt = now; lastCamKey = key;
    map.easeTo({
      center: [opts.loc.lng, opts.loc.lat],
      bearing: bearingTarget(map.getBearing(), heading),
      pitch: 45,
      zoom: typeof opts.zoom === 'number' ? opts.zoom : zoomForSpeed(opts.speedKmh),
      padding: { top: 24, bottom: Math.max(0, (opts.sheetH || 0) + 96), left: 24, right: 24 },
      duration: opts.force ? 450 : 420,
      essential: true,
    });
    return true;
  }
  window.WassalniNavMap = {
    supported, ensure, show, hide, camera,
    /* v157: تجهيز مسبق عند فتح تطبيق السائق (مكتبة + أسلوب) حتى تظهر
       الخريطة فور قبول الطلب بلا انتظار تحميل */
    preload: () => { if (supported()) loadVendor(() => { fetchStyle().catch(() => {}); }); },
    active: () => Boolean(ready && shown && rendered), status,
    setStatusHandler: (fn) => { statusHandler = fn; notifyStatus(); },
    isReady: () => ready,
    setDragHandler: (fn) => { dragHandler = fn; },
    setRoute: (coords, estimated) => { routeCoords = coords; routeEstimated = Boolean(estimated); applyRoute(); },
    setTarget: (latlng, kind) => {
      target = latlng ? { lat: latlng.lat, lng: latlng.lng, kind: kind || 'to' } : null;
      applyTarget();
    },
    setVehicle: (latlng, heading, vehicleType) => {
      if (!latlng) return;
      vehicle = { lat: latlng[0], lng: latlng[1], heading, vehicleType };
      applyVehicle();
    },
    clear: () => { routeCoords = null; target = null; applyRoute(); applyTarget(); },
    helpers,
  };
})();
