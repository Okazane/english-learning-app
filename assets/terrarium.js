/* English Learning App - Isometric Botanical Glass Terrarium & Sky/Weather Widget (v7)
 * Exposes window.EngTerrarium (UMD: browser global + Node CommonJS).
 *
 * Strictly CSP-safe (`style-src 'self'`, `script-src 'self'`, `img-src 'self' data: blob:`):
 * - Uses only data attributes and CSS classes (no inline styles or direct CSSOM mutations).
 * - Uses pure flat layered SVG geometry (no SVG or CSS gradients, no blur filters).
 * - Growth stage derives strictly from cumulative study days (monotonic, never shrinks).
 * - Vitality derives from current streak / freeze protection (`fresh` vs `dry`).
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EngTerrarium = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  var WEATHER_CACHE_KEY = 'ela_weather_cache_v1';
  var WEATHER_CACHE_TTL_MS = 60 * 60 * 1000;
  var WEATHER_TIMEOUT_MS = 4500;

  var VALID_SKIES = {
    dawn: true,
    day: true,
    dusk: true,
    night: true
  };

  var VALID_WEATHERS = {
    clear: true,
    partly_cloudy: true,
    cloudy: true,
    rain: true,
    storm: true,
    fog: true,
    snow: true
  };

  var STAGE_CATALOG = [
    { stage: 0, name: 'Hạt mầm',       minDays: 0,  nextMilestone: 1,    nextName: 'Mầm non' },
    { stage: 1, name: 'Mầm non',       minDays: 1,  nextMilestone: 3,    nextName: 'Cây con' },
    { stage: 2, name: 'Cây con',       minDays: 3,  nextMilestone: 7,    nextName: 'Cây ra nụ' },
    { stage: 3, name: 'Cây ra nụ',     minDays: 7,  nextMilestone: 14,   nextName: 'Cây nở hoa' },
    { stage: 4, name: 'Cây nở hoa',    minDays: 14, nextMilestone: 30,   nextName: 'Cổ thụ rực rỡ' },
    { stage: 5, name: 'Cổ thụ rực rỡ', minDays: 30, nextMilestone: null, nextName: null }
  ];

  var SKY_LABELS = {
    dawn: 'Bình minh',
    day: 'Ban ngày',
    dusk: 'Hoàng hôn',
    night: 'Đêm quang'
  };

  var WEATHER_LABELS = {
    clear: 'Trời quang',
    partly_cloudy: 'Có mây',
    cloudy: 'Nhiều mây',
    rain: 'Mưa nhẹ',
    storm: 'Mưa dông',
    fog: 'Sương mù',
    snow: 'Tuyết rơi'
  };

  var mountedRecords = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  var activeRecords = [];
  var globalVisBound = false;
  var inflightWeather = null;

  function toNonNegInt(val) {
    var n = Number(val);
    if (!isFinite(n) || n <= 0) return 0;
    return Math.floor(n);
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function stageForDays(totalDays) {
    var days = toNonNegInt(totalDays);
    if (days === 0) return 0;
    if (days <= 2) return 1;
    if (days <= 6) return 2;
    if (days <= 13) return 3;
    if (days <= 29) return 4;
    return 5;
  }

  function getStageInfo(totalDays) {
    var days = toNonNegInt(totalDays);
    var st = stageForDays(days);
    var cfg = STAGE_CATALOG[st] || STAGE_CATALOG[0];
    var remainingDays = cfg.nextMilestone !== null ? Math.max(0, cfg.nextMilestone - days) : 0;
    var caption = '';
    if (st === 0) {
      caption = 'Hạt mầm đang chờ bài học đầu tiên';
    } else if (st === 5) {
      caption = 'Khu vườn đã nở rộ · ' + days + ' ngày học';
    } else {
      caption = 'Còn ' + remainingDays + ' ngày học nữa để lên ' + cfg.nextName;
    }
    return {
      stage: cfg.stage,
      name: cfg.name,
      nextMilestone: cfg.nextMilestone,
      remainingDays: remainingDays,
      caption: caption
    };
  }

  function milestoneForDays(totalDays) {
    var days = toNonNegInt(totalDays);
    if (days >= 180) return '180';
    if (days >= 120) return '120';
    if (days >= 60) return '60';
    return '0';
  }

  function getSkyPeriod(dateObj) {
    var d = (dateObj instanceof Date && !isNaN(dateObj.getTime())) ? dateObj : new Date();
    var h = d.getHours();
    if (h >= 5 && h <= 7) return 'dawn';
    if (h >= 8 && h <= 15) return 'day';
    if (h >= 16 && h <= 18) return 'dusk';
    return 'night';
  }

  function normalizeSky(sky, fallbackDate) {
    return (typeof sky === 'string' && VALID_SKIES[sky]) ? sky : getSkyPeriod(fallbackDate);
  }

  function normalizeWeatherCondition(cond) {
    return (typeof cond === 'string' && VALID_WEATHERS[cond]) ? cond : 'clear';
  }

  function formatWeatherLabel(weatherData, skyPeriod) {
    var sky = normalizeSky(skyPeriod);
    var skyText = SKY_LABELS[sky] || SKY_LABELS.day;

    if (!weatherData || typeof weatherData !== 'object' || weatherData.fallback === true || !weatherData.condition) {
      return skyText;
    }

    var cond = normalizeWeatherCondition(weatherData.condition);
    var baseLabel = WEATHER_LABELS[cond] || WEATHER_LABELS.clear;
    if (cond === 'clear' && (sky === 'night' || weatherData.isDay === false)) {
      baseLabel = SKY_LABELS.night;
    }

    if (typeof weatherData.tempC === 'number' && isFinite(weatherData.tempC)) {
      return baseLabel + ' · ' + Math.round(weatherData.tempC) + '°';
    }
    return baseLabel;
  }

  function getStorage() {
    try {
      if (root && root.localStorage) return root.localStorage;
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) {}
    return null;
  }

  function makeFallbackWeather() {
    return {
      ok: true,
      fallback: true,
      condition: 'clear',
      tempC: null,
      isDay: null
    };
  }

  function sanitizeWeatherPayload(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var cond = normalizeWeatherCondition(raw.condition);
    var temp = (typeof raw.tempC === 'number' && isFinite(raw.tempC) && raw.tempC >= -60 && raw.tempC <= 60)
      ? Math.round(raw.tempC)
      : null;
    return {
      ok: true,
      fallback: !!raw.fallback,
      condition: cond,
      tempC: temp,
      isDay: typeof raw.isDay === 'boolean' ? raw.isDay : null,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null
    };
  }

  function readCachedWeatherSync() {
    var ls = getStorage();
    if (!ls) return null;
    try {
      var raw = ls.getItem(WEATHER_CACHE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || typeof parsed.fetchedAt !== 'number') return null;
      var age = Date.now() - parsed.fetchedAt;
      if (age < 0 || age >= WEATHER_CACHE_TTL_MS) return null;
      var payload = sanitizeWeatherPayload(parsed.payload);
      return payload;
    } catch (e) {
      return null;
    }
  }

  function writeCachedWeather(payload) {
    var ls = getStorage();
    if (!ls || !payload) return;
    try {
      ls.setItem(WEATHER_CACHE_KEY, JSON.stringify({
        fetchedAt: Date.now(),
        payload: payload
      }));
    } catch (e) {}
  }

  function isTabVisible() {
    try {
      var doc = (root && root.document) || (typeof document !== 'undefined' ? document : null);
      if (!doc || typeof doc.visibilityState !== 'string') return true;
      return doc.visibilityState !== 'hidden';
    } catch (e) {
      return true;
    }
  }

  function isNavigatorOnline() {
    try {
      var nav = (root && root.navigator) || (typeof navigator !== 'undefined' ? navigator : null);
      if (!nav || typeof nav.onLine !== 'boolean') return true;
      return nav.onLine !== false;
    } catch (e) {
      return true;
    }
  }

  function getFetchFn() {
    if (root && typeof root.fetch === 'function') return root.fetch.bind(root);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function fetchWeatherCached() {
    var cached = readCachedWeatherSync();
    if (cached) {
      return Promise.resolve(cached);
    }
    var fetchFn = getFetchFn();
    if (!fetchFn || !isNavigatorOnline() || !isTabVisible()) {
      return Promise.resolve(makeFallbackWeather());
    }
    if (inflightWeather) {
      return inflightWeather;
    }

    var controller = null;
    var timerId = null;
    if (typeof AbortController !== 'undefined') {
      try {
        controller = new AbortController();
        timerId = setTimeout(function () {
          try { controller.abort(); } catch (e) {}
        }, WEATHER_TIMEOUT_MS);
      } catch (e) {
        controller = null;
      }
    }

    var fetchOpts = {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    };
    if (controller) fetchOpts.signal = controller.signal;

    inflightWeather = Promise.resolve()
      .then(function () {
        return fetchFn('/api/weather', fetchOpts);
      })
      .then(function (res) {
        if (!res || !res.ok) return null;
        return res.json();
      })
      .then(function (json) {
        var clean = sanitizeWeatherPayload(json);
        if (!clean) return makeFallbackWeather();
        writeCachedWeather(clean);
        return clean;
      })
      .catch(function () {
        return makeFallbackWeather();
      });

    var cleanup = function () {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
      inflightWeather = null;
    };
    inflightWeather.then(cleanup, cleanup);
    return inflightWeather;
  }

  function resolveVitality(state) {
    if (!state || typeof state !== 'object') return 'fresh';
    if (state.vitality === 'dry' || state.vitality === 'fresh') return state.vitality;
    var cumDays = toNonNegInt(state.cumulativeDays);
    if (state.isNew || cumDays === 0) return 'fresh';
    var lapsed = Math.max(0, Number(state.lapsedDays) || 0);
    if (lapsed < 2) return 'fresh';
    if (state.protectedByFreeze === true) return 'fresh';
    var streak = Math.max(0, Number(state.streak) || 0);
    var freezes = Math.max(0, Number(state.freezes) || 0);
    if (streak > 0 && freezes >= (lapsed - 1)) return 'fresh';
    return 'dry';
  }

  function resolveBananaSrc(stage) {
    try {
      var manifest = root && root.ELA_TERRARIUM_MANIFEST;
      if (!manifest || typeof manifest !== 'object') return '';
      var entry = manifest[stage] !== undefined ? manifest[stage] : manifest[String(stage)];
      var raw = typeof entry === 'string' ? entry : (entry && typeof entry.src === 'string' ? entry.src : '');
      if (!raw) return '';
      raw = raw.trim();
      if (/^(?:\/|assets\/)[A-Za-z0-9._\-\/]+$/.test(raw)) return raw;
    } catch (e) {}
    return '';
  }

  function buildRainLayerSvg() {
    var drops = [
      [-18, 36, 14], [14, 24, 13], [38, 12, 15], [62, 34, 13], [22, 68, 14], [52, 84, 12],
      [74, 52, 13], [16, 114, 14], [46, 128, 13], [68, 108, 12], [-8, 96, 13],
      [252, 24, 13], [276, 46, 14], [302, 18, 13], [332, 38, 14], [260, 74, 12], [288, 92, 14],
      [308, 66, 13], [340, 88, 13], [250, 118, 14], [278, 134, 12], [300, 110, 14], [334, 126, 13]
    ];
    var out = '<g class="t-rain" aria-hidden="true">';
    for (var i = 0; i < drops.length; i++) {
      var x = drops[i][0];
      var y = drops[i][1];
      var len = drops[i][2];
      var dx = Math.round(len * 0.38);
      var cls = (i % 2 === 0) ? 't-rain-drop t-rain-a' : 't-rain-drop t-rain-b';
      out += '<line class="' + cls + '" x1="' + x + '" y1="' + y + '" x2="' + (x - dx) + '" y2="' + (y + len) + '" stroke="var(--t-rain)" stroke-width="1.35" stroke-linecap="round"/>';
    }
    out += '</g>';
    return out;
  }

  function buildSnowLayerSvg() {
    var flakes = [
      [-14, 42, 1.9], [22, 34, 2.2], [48, 22, 1.6], [68, 56, 2.4], [32, 86, 1.8],
      [60, 112, 2.1], [16, 134, 1.5], [-6, 104, 1.8],
      [256, 28, 2.0], [284, 48, 2.4], [304, 26, 1.7], [336, 44, 1.9],
      [264, 84, 2.1], [292, 106, 1.8], [248, 128, 2.2], [328, 116, 1.6]
    ];
    var out = '<g class="t-snow" aria-hidden="true">';
    for (var i = 0; i < flakes.length; i++) {
      var cls = (i % 2 === 0) ? 't-snow-flake t-snow-a' : 't-snow-flake t-snow-b';
      out += '<circle class="' + cls + '" cx="' + flakes[i][0] + '" cy="' + flakes[i][1] + '" r="' + flakes[i][2] + '" fill="var(--t-snow)"/>';
    }
    out += '</g>';
    return out;
  }

  function buildPebbleSvg(cx, cy, rx, ry, toneDark, toneLight) {
    return (
      '<g>' +
        '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + rx + '" ry="' + ry + '" fill="' + toneDark + '"/>' +
        '<ellipse cx="' + (cx - rx * 0.16) + '" cy="' + (cy - ry * 0.18) + '" rx="' + (rx * 0.72) + '" ry="' + (ry * 0.64) + '" fill="' + toneLight + '"/>' +
      '</g>'
    );
  }

  function buildFloralBudSvg(cx, cy, tiltDeg, mainFill, softFill) {
    var rot = tiltDeg ? (' transform="rotate(' + tiltDeg + ' ' + cx + ' ' + cy + ')"') : '';
    return (
      '<g' + rot + '>' +
        '<path d="M' + (cx - 2.3) + ' ' + (cy + 1.2) + ' Q' + cx + ' ' + (cy + 4.2) + ' ' + (cx + 2.3) + ' ' + (cy + 1.2) + ' L' + cx + ' ' + (cy + 3.8) + ' Z" fill="var(--t-leaf-dark)"/>' +
        '<path d="M' + cx + ' ' + (cy - 4.2) + ' C' + (cx + 2.8) + ' ' + (cy - 2.2) + ', ' + (cx + 2.6) + ' ' + (cy + 1.8) + ', ' + cx + ' ' + (cy + 2.2) + ' C' + (cx - 2.6) + ' ' + (cy + 1.8) + ', ' + (cx - 2.8) + ' ' + (cy - 2.2) + ', ' + cx + ' ' + (cy - 4.2) + ' Z" fill="' + mainFill + '"/>' +
        '<ellipse cx="' + (cx - 0.6) + '" cy="' + (cy - 1.1) + '" rx="1.1" ry="1.8" fill="' + softFill + '" opacity="0.88"/>' +
        '<circle cx="' + cx + '" cy="' + (cy - 3.0) + '" r="0.9" fill="var(--t-bloom-core)"/>' +
      '</g>'
    );
  }

  function buildTreeStage0Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="0">' +
        '<ellipse cx="160" cy="176.5" rx="18" ry="5.2" fill="var(--t-soil-dark)" opacity="0.72"/>' +
        '<path d="M142 175.5 C146 169, 154 168.5, 160 170 C166 168.5, 174 169, 178 175.5 Q160 179.5 142 175.5 Z" fill="var(--t-moss-dark)"/>' +
        '<path d="M148 174 C146 160, 153 150, 160 147 C167 150, 174 160, 172 174 C168 178, 152 178, 148 174 Z" fill="var(--t-seed-shell)"/>' +
        '<path d="M151.5 171 C150.5 161, 154.5 153, 159.5 150.5 C161.5 155, 161.5 165, 158.5 172.5 Z" fill="var(--t-seed-light)" opacity="0.82"/>' +
        '<path d="M160 147.5 C160.2 154, 160.4 160, 160 165" fill="none" stroke="var(--t-bark-dark)" stroke-width="1.1" opacity="0.55" stroke-linecap="round"/>' +
        '<path d="M148.5 170 Q160 175.5 171.5 170 L171 174.5 Q160 179 149 174.5 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M151 172.5 L154 175 M157 173.5 L160 176 M163 173.5 L166 176 M169 172.5 L167 175" fill="none" stroke="var(--t-bark-mid)" stroke-width="0.9" stroke-linecap="round" opacity="0.72"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M160 148.5 C159.5 143, 161.5 138.5, 164.5 136" fill="none" stroke="var(--t-leaf-dark)" stroke-width="2" stroke-linecap="round"/>' +
          '<path d="M161 143 C156 141, 152.5 138, 152 134 C156.5 134, 160 137.5, 161 143 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M162.5 140 C166.5 136.5, 170.5 135, 172 131.5 C168 132, 164 135.5, 162.5 140 Z" fill="var(--t-leaf-tip)"/>' +
        '</g>' +
        '<circle cx="166.5" cy="161" r="1.8" fill="#FFFFFF" opacity="0.86"/>' +
        '<circle cx="164" cy="164.5" r="0.95" fill="#FFFFFF" opacity="0.68"/>' +
        '<path d="M137 176 C135 172.5, 136 169.5, 138.5 168.5 C139.5 171.5, 139 174.5, 137 176 Z" fill="var(--t-leaf-mid)"/>' +
        '<path d="M139 176.5 C140.5 173, 143 171.5, 145 171.5 C144 174, 141.5 176, 139 176.5 Z" fill="var(--t-leaf-light)"/>' +
        '<path d="M180 176 C181.5 172.5, 184 171, 186 171 C185 173.8, 182.5 175.8, 180 176 Z" fill="var(--t-leaf-mid)"/>' +
      '</g>'
    );
  }

  function buildTreeStage1Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="1">' +
        '<ellipse cx="160" cy="175.5" rx="11.5" ry="3.6" fill="var(--t-soil-dark)" opacity="0.68"/>' +
        '<path d="M153 175.5 C155 171.5, 158 171, 160 172.5 C162 171, 165 171.5, 167 175.5 Z" fill="var(--t-moss-dark)"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M160 175 C158.5 163, 157 149, 160 133" fill="none" stroke="var(--t-leaf-dark)" stroke-width="3.4" stroke-linecap="round"/>' +
          '<path d="M160.2 174 C159.5 163, 158 150, 160.6 135" fill="none" stroke="var(--t-leaf-mid)" stroke-width="1.5" stroke-linecap="round"/>' +
          '<path d="M159 143 C147 141.5, 136.5 135, 133 124 C145 122.5, 156 130, 159 143 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M159 142 C148 139, 138.5 133, 135 124 C146 123.5, 155.5 130.5, 159 142 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M158.5 141 C149 135.5, 141.5 129.5, 137 125 C146 125.2, 154.5 131, 158.5 141 Z" fill="var(--t-leaf-light)"/>' +
          '<path d="M158 140.5 C150 135.5, 143 130.5, 138 126" fill="none" stroke="var(--t-leaf-dark)" stroke-width="0.9" opacity="0.58" stroke-linecap="round"/>' +
          '<path d="M151 136 L147.5 131 M146 132 L143 128" fill="none" stroke="var(--t-leaf-dark)" stroke-width="0.75" opacity="0.45" stroke-linecap="round"/>' +
          '<path d="M160 138.5 C171 136, 182.5 129, 186 118 C174 117.5, 163.5 125.5, 160 138.5 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M160 138 C169.5 132.5, 178 125.5, 183 119 C173.5 119.5, 164.5 126.5, 160 138 Z" fill="var(--t-leaf-light)"/>' +
          '<path d="M160.5 137 C168.5 131, 175.5 124.5, 180.5 120 C172.5 121.5, 165 127.5, 160.5 137 Z" fill="var(--t-leaf-tip)" opacity="0.88"/>' +
          '<path d="M161 137 C169 131.5, 176 125.5, 181 120" fill="none" stroke="var(--t-leaf-dark)" stroke-width="0.9" opacity="0.5" stroke-linecap="round"/>' +
          '<path d="M160 135.5 C158 127, 160 119.5, 163.5 115.5 C164.5 122, 163 129.5, 160 135.5 Z" fill="var(--t-leaf-tip)"/>' +
          '<circle cx="145" cy="129.5" r="1.7" fill="#FFFFFF" opacity="0.88"/>' +
          '<circle cx="174" cy="123" r="1.2" fill="#FFFFFF" opacity="0.78"/>' +
        '</g>' +
      '</g>'
    );
  }

  function buildTreeStage2Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="2">' +
        '<path d="M151.5 176 C155 171, 157.5 162, 157 148 C156.5 134, 157.5 122, 160 112 L164 112 C162.5 123, 162.5 135, 163 149 C163.5 163, 165.5 171, 169.5 176 Q160.5 178.5 151.5 176 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M151.5 176 C155 171, 157.5 162, 157 148 C156.5 134, 157.5 122, 160 112 L161.6 112 C159.5 123, 159.5 135, 160 149 C160.2 162, 158.5 171, 156 176 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M161 167 C161.2 154, 160.8 140, 161.5 126" fill="none" stroke="var(--t-bark-light)" stroke-width="1.2" stroke-linecap="round" opacity="0.62"/>' +
        '<path d="M158 140 Q146 133, 134 123" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.8" stroke-linecap="round"/>' +
        '<path d="M162 132 Q174 125, 186 117" fill="none" stroke="var(--t-bark-mid)" stroke-width="2.5" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M114 126 C113 116, 122 108, 132 109.5 C140.5 108.5, 149 115, 147.5 125.5 C138 131, 122 131.5, 114 126 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M116.5 122.5 C117 113.5, 125 107.5, 133 109 C140 109, 145.5 114.5, 144.5 122 C136 126, 123.5 126, 116.5 122.5 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="131" cy="114.5" rx="10" ry="4.6" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="133" cy="111.5" rx="5.5" ry="2.4" fill="var(--t-leaf-tip)" opacity="0.82"/>' +
          '<path d="M171 120 C170 111, 178 103.5, 187.5 104.5 C196.5 104, 204 111, 202.5 120.5 C193 125.5, 179 125.5, 171 120 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M173.5 117 C174 109, 181 103, 188.5 104 C195.5 104.5, 200.5 110, 199.5 117 C191.5 120.5, 180.5 120.5, 173.5 117 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="187" cy="109.5" rx="9.5" ry="4.4" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="188.5" cy="106.5" rx="5" ry="2.2" fill="var(--t-leaf-tip)" opacity="0.82"/>' +
          '<path d="M137 104.5 C135.5 91, 146.5 81, 160.5 82.5 C175 81.5, 186 91, 184 104.5 C171.5 111, 149 111, 137 104.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M140 100.5 C140.5 89, 150.5 81.5, 161 83 C172.5 82.5, 181.5 90, 180.5 100.5 C169.5 105.5, 150.5 105.5, 140 100.5 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="160.5" cy="90" rx="14" ry="6.2" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="160" cy="86" rx="8" ry="3.2" fill="var(--t-leaf-tip)" opacity="0.88"/>' +
        '</g>' +
      '</g>'
    );
  }

  function buildTreeStage3Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="3">' +
        '<path d="M145 176.5 C152 170.5, 153 159, 150 148 C147 137, 158 124, 162 110 C163 102, 159 95, 156 89 L161.5 88 C166.5 96, 169 105, 167 115 C163 128, 156 138, 159 149 C162 160, 165.5 170.5, 174 176.5 Q159.5 179.5 145 176.5 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M145 176.5 C152 170.5, 153 159, 150 148 C147 137, 158 124, 162 110 L164 111 C160 125, 152 138, 155 150 C158 161, 158 170, 153 176.5 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M159.5 166 C159 154, 156.5 142, 160 128" fill="none" stroke="var(--t-bark-light)" stroke-width="1.3" stroke-linecap="round" opacity="0.62"/>' +
        '<path d="M153 134 C144 132, 134 129, 126 123" fill="none" stroke="var(--t-bark-dark)" stroke-width="3.2" stroke-linecap="round"/>' +
        '<path d="M164 123 C174 120, 184 117, 192 112" fill="none" stroke="var(--t-bark-mid)" stroke-width="2.8" stroke-linecap="round"/>' +
        '<path d="M160 144 C172 142, 182 138, 191 134" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.6" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M108 126 C108 115, 120 110, 131 113 C140.5 113, 146 120.5, 144 128 C134 131.5, 117 131.5, 108 126 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M111.5 122.5 C113 113.5, 124 109.5, 132.5 112.5 C139.5 113.5, 143 119.5, 141 124 C131 126.5, 119 126.5, 111.5 122.5 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="126.5" cy="116.5" rx="10.5" ry="4.6" fill="var(--t-leaf-light)"/>' +
          '<path d="M174 136.5 C174 127, 184 122.5, 194 125 C202.5 126, 207 132, 204.5 138.5 C194 141, 182 141, 174 136.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M177 133 C178 125, 187 122, 195 124 C201 125, 203.5 130, 201 134 C192 136.5, 183 136.5, 177 133 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="189" cy="128" rx="9" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M173.5 114 C173.5 103.5, 184 98.5, 194.5 101.5 C202.5 103, 206.5 109, 204.5 115.5 C195 118.5, 182.5 118.5, 173.5 114 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M176.5 111 C178 102.5, 187 99, 195 101 C201 103, 203 108, 200.5 112 C192 114.5, 183.5 114.5, 176.5 111 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="189" cy="105" rx="8.8" ry="3.8" fill="var(--t-leaf-light)"/>' +
          '<path d="M132 94.5 C132 79.5, 145 71, 160 73 C175 72, 185 81.5, 183 95 C169 99.5, 145 99.5, 132 94.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M135.5 90 C137 78, 149 71, 161 73 C173 73, 180.5 81, 179 90 C166.5 93.5, 147.5 93.5, 135.5 90 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="158" cy="80" rx="14.5" ry="6" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="156" cy="76.5" rx="8" ry="3.2" fill="var(--t-leaf-tip)" opacity="0.85"/>' +
          '<g class="t-buds">' +
            buildFloralBudSvg(120, 115.5, -14, 'var(--t-bloom-main)', 'var(--t-bloom-soft)') +
            buildFloralBudSvg(146, 78, -10, 'var(--t-bloom-main)', 'var(--t-bloom-soft)') +
            buildFloralBudSvg(166, 75.5, 10, 'var(--t-bloom-soft)', '#FFFFFF') +
            buildFloralBudSvg(156, 86, 0, 'var(--t-bloom-main)', 'var(--t-bloom-soft)') +
            buildFloralBudSvg(192, 102.5, 16, 'var(--t-bloom-main)', 'var(--t-bloom-soft)') +
            buildFloralBudSvg(189, 126.5, 12, 'var(--t-bloom-soft)', '#FFFFFF') +
          '</g>' +
        '</g>' +
      '</g>'
    );
  }

  function blossomRosette(cx, cy, r) {
    var out = '<g>';
    out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 1.48).toFixed(2) + '" fill="var(--t-leaf-dark)" opacity="0.28"/>';
    var petalAngles = [-90, -18, 54, 126, 198];
    var dist = r * 0.72;
    var prx = (r * 0.68).toFixed(2);
    var pry = (r * 0.92).toFixed(2);
    for (var i = 0; i < petalAngles.length; i++) {
      var deg = petalAngles[i];
      var rad = (deg * Math.PI) / 180;
      var px = (cx + Math.cos(rad) * dist).toFixed(2);
      var py = (cy + Math.sin(rad) * dist).toFixed(2);
      var fill = (i % 2 === 0) ? 'var(--t-bloom-main)' : 'var(--t-bloom-soft)';
      out += '<ellipse cx="' + px + '" cy="' + py + '" rx="' + prx + '" ry="' + pry + '" transform="rotate(' + (deg + 90) + ' ' + px + ' ' + py + ')" fill="' + fill + '"/>';
    }
    out += '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.56).toFixed(2) + '" fill="var(--t-bloom-core)"/>';
    out += '<circle cx="' + (cx - r * 0.14).toFixed(2) + '" cy="' + (cy - r * 0.14).toFixed(2) + '" r="' + Math.max(0.7, r * 0.2).toFixed(2) + '" fill="#FFFFFF" opacity="0.72"/>';
    out += '</g>';
    return out;
  }

  function buildTreeStage4Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="4">' +
        '<path d="M141 176.5 C150 170.5, 151.5 157, 148 144 C144 131, 156 116, 161 100 C162 92, 159 86, 156 80 L163 79 C168 88, 170 98, 167 110 C162 125, 155 135, 159 148 C163 160, 168 170.5, 178 176.5 Q159.5 180 141 176.5 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M141 176.5 C150 170.5, 151.5 157, 148 144 C144 131, 156 116, 161 100 L163 102 C159 117, 150 132, 154 146 C158 159, 157 170.5, 150 176.5 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M159 166 C159.5 153, 157.5 140, 161 124" fill="none" stroke="var(--t-bark-light)" stroke-width="1.4" stroke-linecap="round" opacity="0.65"/>' +
        '<path d="M151 130 C140 128, 128 124, 118 117" fill="none" stroke="var(--t-bark-dark)" stroke-width="3.5" stroke-linecap="round"/>' +
        '<path d="M164 117 C176 114, 188 109, 198 102" fill="none" stroke="var(--t-bark-mid)" stroke-width="3.2" stroke-linecap="round"/>' +
        '<path d="M159 141 C172 138, 185 134, 195 128" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.8" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M102 120 C102 107.5, 115 101.5, 128 104.5 C139 105, 145.5 113, 142.5 122 C131 125.5, 113 125.5, 102 120 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M106 116 C108 106.5, 120 101.5, 130 104.5 C138 106, 141 113, 138 118 C128 120.5, 115 120.5, 106 116 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="122.5" cy="110" rx="11.5" ry="4.5" fill="var(--t-leaf-light)"/>' +
          '<path d="M174 131.5 C174 121, 186 116, 197.5 119 C206.5 120, 211.5 127, 208.5 134 C197 137.5, 184 137.5, 174 131.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M177 128 C179 120, 189 116, 198 118 C204 120, 207 125, 204 130 C195 132.5, 185 132.5, 177 128 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="191" cy="122" rx="10" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M172 106.5 C172 95, 184 89, 196 92 C206 94, 211 101, 208 108.5 C197 111.5, 183 111.5, 172 106.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M175 103 C177 94, 188 89, 197 92 C204 94, 207 99, 204 104 C194 106.5, 184 106.5, 175 103 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="190" cy="97" rx="10" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M127 86.5 C127 69.5, 144 60.5, 160 62.5 C176 61.5, 190 72, 188 87.5 C171.5 92.5, 142.5 92.5, 127 86.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M131 82 C132.5 68.5, 147 61, 161 63 C175 63, 184.5 72, 182.5 82.5 C168 86.5, 144.5 86.5, 131 82 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="158" cy="70" rx="16.5" ry="6.5" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="157" cy="66.5" rx="9" ry="3.2" fill="var(--t-leaf-tip)" opacity="0.8"/>' +
          blossomRosette(144, 70, 3.3) +
          blossomRosette(166, 67, 3.5) +
          blossomRosette(176, 78.5, 2.9) +
          blossomRosette(118, 111, 3.2) +
          blossomRosette(131.5, 108, 2.7) +
          blossomRosette(190, 96, 3.2) +
          blossomRosette(200.5, 102, 2.7) +
          blossomRosette(192, 123, 3.0) +
        '</g>' +
        '<g class="t-petals" aria-hidden="true">' +
          '<ellipse class="t-petal t-petal-1" cx="128" cy="134" rx="2.6" ry="1.5" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-petal t-petal-2" cx="170" cy="116" rx="2.4" ry="1.4" fill="var(--t-bloom-main)"/>' +
          '<ellipse class="t-petal t-petal-3" cx="144" cy="150" rx="2.5" ry="1.4" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-petal t-petal-4" cx="182" cy="148" rx="2.4" ry="1.4" fill="var(--t-bloom-main)"/>' +
        '</g>' +
        '<ellipse cx="143" cy="178" rx="2.4" ry="1.3" fill="var(--t-bloom-soft)" opacity="0.9"/>' +
        '<ellipse cx="179" cy="177.5" rx="2.2" ry="1.2" fill="var(--t-bloom-main)" opacity="0.9"/>' +
      '</g>'
    );
  }

  function buildTreeStage5Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="5">' +
        '<path d="M137 177.5 C147 171.5, 150.5 156, 148.5 140 C146.5 124, 152 106, 156 88 L167.5 88 C168 106, 171 124, 170 142 C169 158, 173 171.5, 183 177.5 Q160 181.5 137 177.5 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M137 177.5 C147 171.5, 150.5 156, 148.5 140 C146.5 124, 152 106, 156 88 L160 88 C156 107, 154 125, 156 142 C157 158, 154.5 171.5, 146 177.5 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M161 169 C162.5 151, 161 129, 162.5 106" fill="none" stroke="var(--t-bark-light)" stroke-width="2" stroke-linecap="round" opacity="0.68"/>' +
        '<path d="M155 173 C152 167, 153 160, 152 153" fill="none" stroke="var(--t-bark-dark)" stroke-width="1.2" stroke-linecap="round" opacity="0.55"/>' +
        '<path d="M166 173.5 C168 167, 166.5 160, 167 152" fill="none" stroke="var(--t-bark-dark)" stroke-width="1.2" stroke-linecap="round" opacity="0.5"/>' +
        '<path d="M153 122 C138 118, 124 112, 112 103" fill="none" stroke="var(--t-bark-dark)" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M166 116 C181 112, 194 106, 206 97" fill="none" stroke="var(--t-bark-mid)" stroke-width="3.8" stroke-linecap="round"/>' +
        '<path d="M155 102 C144 92, 136 84, 128 76" fill="none" stroke="var(--t-bark-dark)" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M165 100 C176 90, 184 82, 192 75" fill="none" stroke="var(--t-bark-mid)" stroke-width="3" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          // Subtle deep rear foliage silhouette for layered botanical depth
          '<path d="M110 88 C110 72, 134 61, 160 63 C186 61, 210 72, 208 88 C188 94, 130 94, 110 88 Z" fill="var(--t-leaf-dark)" opacity="0.72"/>' +
          // Left lower pad
          '<path d="M97 109.5 C97 94, 114 86, 128 90 C138.5 91, 146 99, 142 110 C128 114.5, 109.5 114.5, 97 109.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M101.5 105 C103.5 93, 118 87, 130 90 C138 92, 141 99, 138 106 C125 108.5, 111.5 108.5, 101.5 105 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="120" cy="97" rx="12" ry="5" fill="var(--t-leaf-light)"/>' +
          // Right mid pad
          '<path d="M177 106.5 C177 92, 192 84, 206 88 C216 90, 222.5 98, 218.5 108 C206 112.5, 189.5 112.5, 177 106.5 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M180.5 102 C183.5 91, 196 86, 206 88 C214 91, 217 97, 214 103 C203 106, 190.5 106, 180.5 102 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="199" cy="95" rx="12" ry="4.8" fill="var(--t-leaf-light)"/>' +
          // Upper-left crown cushion
          '<path d="M114 85 C115 70, 128 63, 141 66 C150 67, 155 75, 152 84 C140 87.5, 124 87.5, 114 85 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M117.5 81.5 C119 69.5, 130 63.5, 141 66 C148 67.5, 151 74, 148.5 80.5 C138 83.5, 126 83.5, 117.5 81.5 Z" fill="var(--t-leaf-mid)"/>' +
          // Grand central apex crown
          '<path d="M120 79 C120 60, 139 49.5, 161 51.5 C183 50, 201 61, 199 79.5 C182 85.5, 139 85.5, 120 79 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M124 75 C126 59.5, 142.5 50.5, 161 52.5 C179.5 51.5, 194.5 60.5, 194 75 C178 80.5, 142 80.5, 124 75 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="160" cy="61.5" rx="22" ry="8.5" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="159" cy="57.5" rx="12" ry="4.2" fill="var(--t-leaf-tip)" opacity="0.88"/>' +
          blossomRosette(142, 61, 3.3) +
          blossomRosette(162, 56, 3.6) +
          blossomRosette(180, 65, 3.2) +
          blossomRosette(129, 73.5, 3.0) +
          blossomRosette(190, 76, 3.0) +
          blossomRosette(112, 97, 3.2) +
          blossomRosette(126, 94, 2.8) +
          blossomRosette(195, 95, 3.2) +
          blossomRosette(208, 98, 2.8) +
          '<g class="t-milestone-extras" aria-hidden="true">' +
            blossomRosette(152, 72.5, 2.9) +
            blossomRosette(171, 72.5, 2.9) +
            '<circle cx="137" cy="99" r="2.5" fill="var(--t-bloom-core)"/>' +
            '<circle cx="183" cy="97" r="2.5" fill="var(--t-bloom-core)"/>' +
          '</g>' +
        '</g>' +
        '<g class="t-petals" aria-hidden="true">' +
          '<ellipse class="t-petal t-petal-1" cx="124" cy="128" rx="2.6" ry="1.5" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-petal t-petal-2" cx="192" cy="124" rx="2.5" ry="1.4" fill="var(--t-bloom-main)"/>' +
        '</g>' +
        '<g class="t-fireflies" aria-hidden="true">' +
          '<circle class="t-firefly t-firefly-1" cx="118" cy="142" r="2.2" fill="var(--t-firefly)"/>' +
          '<circle class="t-firefly t-firefly-2" cx="198" cy="136" r="2.0" fill="var(--t-firefly)"/>' +
          '<circle class="t-firefly t-firefly-3" cx="138" cy="108" r="1.9" fill="var(--t-firefly)"/>' +
          '<circle class="t-firefly t-firefly-4" cx="184" cy="112" r="2.1" fill="var(--t-firefly)"/>' +
          '<circle class="t-firefly t-firefly-5" cx="158" cy="150" r="1.8" fill="var(--t-firefly)"/>' +
        '</g>' +
        '<ellipse cx="136" cy="178.5" rx="2.3" ry="1.2" fill="var(--t-bloom-soft)" opacity="0.92"/>' +
        '<ellipse cx="184.5" cy="178" rx="2.4" ry="1.3" fill="var(--t-bloom-main)" opacity="0.92"/>' +
        '<ellipse cx="174" cy="180" rx="1.9" ry="1.1" fill="var(--t-bloom-soft)" opacity="0.86"/>' +
      '</g>'
    );
  }

  function buildSceneSvg() {
    return (
      '<svg class="terrarium-svg" viewBox="0 0 320 220" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">' +
        // 1. Outside Sky Window Backdrop (behind the sealed glass dome, bleeding seamlessly across wide companion cards)
        '<g class="t-backdrop">' +
          '<rect x="-220" y="-60" width="760" height="340" fill="var(--t-sky-top)"/>' +
          '<rect x="-220" y="66" width="760" height="72" fill="var(--t-sky-mid)"/>' +
          '<rect x="-220" y="106" width="760" height="24" fill="var(--t-sky-low)" opacity="0.48"/>' +
          '<rect x="-220" y="128" width="760" height="78" fill="var(--t-sky-low)"/>' +

          // Sun (Dawn / Day / Dusk - positioned via CSS translate on .t-sun-group)
          '<g class="t-sun-group">' +
            '<circle cx="60" cy="48" r="28" fill="var(--t-sun-halo)" opacity="0.22"/>' +
            '<circle cx="60" cy="48" r="19" fill="var(--t-sun-halo)" opacity="0.44"/>' +
            '<circle cx="60" cy="48" r="12.2" fill="var(--t-sun)"/>' +
            '<path d="M53.2 44.5 A8.5 8.5 0 0 1 63.5 39.8" fill="none" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" opacity="0.38"/>' +
          '</g>' +

          // Crescent Moon & Stars (Night - clear of all cloud silhouettes & dome finial)
          '<g class="t-night-group">' +
            '<circle cx="72" cy="24" r="17" fill="var(--t-moon)" opacity="0.10"/>' +
            '<circle cx="72" cy="24" r="12.5" fill="var(--t-moon)" opacity="0.16"/>' +
            '<path d="M74 13.5 A10.5 10.5 0 1 0 82.5 30 A8.8 8.8 0 1 1 74 13.5 Z" fill="var(--t-moon)"/>' +
            '<path class="t-star t-star-1" d="M24 16 L25.2 19.3 L28.5 20.5 L25.2 21.7 L24 25 L22.8 21.7 L19.5 20.5 L22.8 19.3 Z" fill="var(--t-star)"/>' +
            '<path class="t-star t-star-2" d="M286 14 L287.1 17 L290 18.1 L287.1 19.2 L286 22.2 L284.9 19.2 L282 18.1 L284.9 17 Z" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-3" cx="-14" cy="34" r="1.4" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-2" cx="110" cy="18" r="1.3" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-1" cx="123" cy="43" r="1.1" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-3" cx="248" cy="22" r="1.5" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-2" cx="312" cy="46" r="1.3" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-1" cx="342" cy="28" r="1.4" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-3" cx="34" cy="76" r="1.2" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-1" cx="274" cy="74" r="1.3" fill="var(--t-star)"/>' +
          '</g>' +

          // Layered Distant Mountain Range + Atmospheric Ridge Depth + Near Rolling Horizon
          '<path d="M-220 156 Q-75 130 48 148 Q125 160 198 152 Q305 136 420 148 L540 144 L540 240 L-220 240 Z" fill="var(--t-hill-far)" opacity="0.45"/>' +
          '<path d="M-220 164 Q-40 136 62 152 Q122 162 175 158 Q250 144 334 150 Q425 142 540 154 L540 240 L-220 240 Z" fill="var(--t-hill-far)"/>' +
          '<path d="M-220 182 Q-35 162 66 173 Q132 181 196 178 Q284 166 376 174 Q455 168 540 176 L540 240 L-220 240 Z" fill="var(--t-hill-near)"/>' +
          '<path d="M-220 189 Q10 177 160 185 Q310 177 540 187 L540 240 L-220 240 Z" fill="var(--t-shadow)" opacity="0.06"/>' +
          // Quiet distant horizon botanical ridge tufts framing left & right flanks
          '<path d="M16 171 C16 165, 24 163, 29 166 C33 162, 41 163, 43 169 C48 167, 54 169, 55 174 L16 174 Z" fill="var(--t-hill-near)"/>' +
          '<path d="M266 174 C267 168, 274 166, 279 169 C283 164, 292 165, 295 171 C299 169, 305 171, 306 176 L266 176 Z" fill="var(--t-hill-near)"/>' +

          // Sculpted Two-Tone Outside Clouds (partly_cloudy / cloudy / rain / storm)
          '<g class="t-clouds">' +
            '<g class="t-cloud-a">' +
              '<path d="M6 60 H60 C65 60 68 56 68 52 C68 47 64 44 59 44 C57 37 50 33 42 33 C33 33 26 39 24 46 C18 45 12 49 12 55 C8 55 6 57 6 60 Z" fill="var(--t-cloud)"/>' +
              '<path d="M8 60 H60 C64 60 67 57 67.5 54 C60 56.5 22 57 8 56 Z" fill="var(--t-cloud-alt)" opacity="0.65"/>' +
            '</g>' +
            '<g class="t-cloud-b">' +
              '<path d="M242 66 H302 C307 66 311 62 311 57 C311 52 306 48 301 49 C298 41 290 36 281 36 C272 36 265 42 263 50 C256 49 250 53 249 59 C245 59 242 62 242 66 Z" fill="var(--t-cloud-alt)"/>' +
              '<path d="M244 63 H299 C304 63 308 60 309 56 C306 50 301 48 296 49 C293 41 286 37 279 37 C271 37 265 43 263 50 C257 49 251 53 250 58 Z" fill="var(--t-cloud)" opacity="0.82"/>' +
            '</g>' +
            '<g class="t-cloud-a t-cloud-extra">' +
              '<path d="M210 39 H262 C266 39 269 36 269 32 C269 28 265 25 261 25 C259 19 253 16 246 16 C239 16 233 20 231 26 C225 26 220 29 219 34 C214 34 210 36 210 39 Z" fill="var(--t-cloud)"/>' +
              '<path d="M212 39 H262 C265 39 268 37 268.5 34.5 C256 36.5 225 36.5 212 36 Z" fill="var(--t-cloud-alt)" opacity="0.58"/>' +
            '</g>' +
            '<path class="t-storm-bolt" d="M40 62 L34 74 H41 L36 85" fill="none" stroke="var(--t-storm-bolt)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</g>' +

          // Outside Mist Ribbons (fog)
          '<g class="t-fog" aria-hidden="true">' +
            '<rect class="t-fog-band t-fog-a" x="-34" y="138" width="122" height="7.5" rx="3.75" fill="var(--t-fog)" opacity="0.56"/>' +
            '<rect class="t-fog-band t-fog-b" x="220" y="146" width="136" height="7.5" rx="3.75" fill="var(--t-fog)" opacity="0.52"/>' +
            '<rect class="t-fog-band t-fog-a" x="-16" y="160" width="102" height="6.5" rx="3.25" fill="var(--t-fog)" opacity="0.46"/>' +
            '<rect class="t-fog-band t-fog-b" x="234" y="166" width="104" height="6.5" rx="3.25" fill="var(--t-fog)" opacity="0.42"/>' +
          '</g>' +

          // Outside Rain & Snow
          buildRainLayerSvg() +
          buildSnowLayerSvg() +

          // Architectural Windowsill / Study Desk Ledge
          '<rect x="-220" y="196" width="760" height="84" fill="var(--t-ledge)"/>' +
          '<rect x="-220" y="196" width="760" height="2" fill="#FFFFFF" opacity="0.34"/>' +
          '<line x1="-220" y1="196" x2="540" y2="196" stroke="var(--t-ledge-line)" stroke-width="1.2"/>' +
          '<rect x="-220" y="206" width="760" height="3.5" fill="var(--t-shadow)" opacity="0.07"/>' +
          '<line x1="-220" y1="206" x2="540" y2="206" stroke="var(--t-ledge-line)" stroke-width="0.9" opacity="0.72"/>' +
        '</g>' +

        // 2. Faceted Isometric Walnut Pedestal & Micro-Textured Moss Terrarium Base
        '<g class="terrarium-base">' +
          '<ellipse cx="160" cy="204.5" rx="80" ry="8.5" fill="var(--t-shadow)" opacity="0.15"/>' +
          '<ellipse cx="160" cy="203.5" rx="66" ry="5.5" fill="var(--t-shadow)" opacity="0.22"/>' +
          '<path d="M94 195 L98 202 Q160 212 222 202 L226 195 Z" fill="var(--t-wood-dark)"/>' +
          '<path d="M90 189 L94 198 Q160 209 226 198 L230 189 Z" fill="var(--t-wood-mid)"/>' +
          '<path d="M90 189 L94 198 Q126 205 156 205 L156 194 Q122 194 90 189 Z" fill="var(--t-wood-dark)" opacity="0.76"/>' +
          '<path d="M174 194 Q205 193.5 230 189 L226 198 Q204 203.5 174 204.5 Z" fill="var(--t-wood-light)" opacity="0.26"/>' +
          '<path d="M114 193 L115.5 200 M138 195.5 L139 203 M184 195.5 L183 203 M208 193 L206.5 200" fill="none" stroke="var(--t-wood-stroke)" stroke-width="1" stroke-linecap="round" opacity="0.45"/>' +
          '<path d="M88 186 Q160 197 232 186 L230 191 Q160 202 90 191 Z" fill="var(--t-wood-mid)"/>' +
          '<path d="M89 187 Q122 193 152 194 L152 197 Q121 196 90 190 Z" fill="var(--t-wood-light)" opacity="0.34"/>' +
          '<ellipse cx="160" cy="185" rx="73" ry="13" fill="var(--t-wood-light)" stroke="var(--t-wood-stroke)" stroke-width="1.2"/>' +
          '<ellipse cx="160" cy="184.8" rx="67.5" ry="11.4" fill="none" stroke="var(--t-wood-dark)" stroke-width="1" opacity="0.52"/>' +
          '<ellipse cx="160" cy="184" rx="64" ry="10.2" fill="var(--t-soil-dark)"/>' +
          '<path d="M97 183 Q160 194 223 183 Q160 189 97 183 Z" fill="var(--t-soil-mid)"/>' +
          '<circle cx="111" cy="186" r="1.1" fill="var(--t-pebble-2)" opacity="0.55"/>' +
          '<circle cx="152" cy="190" r="1.0" fill="var(--t-pebble-3)" opacity="0.6"/>' +
          '<circle cx="169" cy="189.5" r="1.2" fill="var(--t-pebble-2)" opacity="0.55"/>' +
          '<circle cx="209" cy="186" r="1.0" fill="var(--t-pebble-3)" opacity="0.55"/>' +
          // Sculpted 3-tier botanical moss cushion
          '<path d="M100 183 C110 171, 126 167.5, 138 168.5 C146 165, 160 165, 174 167.5 C192 164.5, 210 170, 220 183 Q160 192 100 183 Z" fill="var(--t-moss-dark)"/>' +
          '<path d="M105 184 C117 172.5, 134 169.5, 148 171 C156 168.5, 169 169, 180 171 C196 170, 206 174.5, 215 184 Q160 191 105 184 Z" fill="var(--t-moss-mid)"/>' +
          '<ellipse cx="143" cy="178.5" rx="21" ry="5.2" fill="var(--t-moss-light)" opacity="0.86"/>' +
          '<ellipse cx="183" cy="179.5" rx="16" ry="4.4" fill="var(--t-moss-light)" opacity="0.74"/>' +
          '<circle cx="136" cy="175" r="1.4" fill="var(--t-moss-light)" opacity="0.82"/>' +
          '<circle cx="141" cy="174.2" r="1.1" fill="var(--t-moss-dark)" opacity="0.4"/>' +
          '<circle cx="178" cy="175.5" r="1.3" fill="var(--t-moss-light)" opacity="0.78"/>' +
          // Botanical micro-ferns & grass blades flanking the moss cushion
          '<path d="M109 180 C106 175.5, 107.5 171.5, 110.5 170 C111.5 173.5, 110.5 177.5, 109 180 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M111 180.5 C112 175.5, 114.5 172.5, 117 172.5 C116 176, 113.5 179, 111 180.5 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M207 180 C205.5 176, 207 172.5, 209.5 171.5 C210.5 174.5, 209 178, 207 180 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M209.5 180.5 C211.5 176.5, 214 174.5, 216 175 C215 178, 212 180, 209.5 180.5 Z" fill="var(--t-leaf-light)"/>' +
          // Faceted river pebbles
          buildPebbleSvg(120, 182, 6.2, 3.5, 'var(--t-pebble-2)', 'var(--t-pebble-1)') +
          buildPebbleSvg(129, 184.5, 4.0, 2.4, 'var(--t-pebble-3)', 'var(--t-pebble-2)') +
          buildPebbleSvg(199, 182, 5.8, 3.2, 'var(--t-pebble-2)', 'var(--t-pebble-1)') +
          buildPebbleSvg(190.5, 184.8, 3.5, 2.1, 'var(--t-pebble-3)', 'var(--t-pebble-2)') +
          buildPebbleSvg(146, 185.5, 2.8, 1.7, 'var(--t-pebble-3)', 'var(--t-pebble-1)') +
        '</g>' +

        // 3. 6 Botanical Tree Stages
        '<g class="terrarium-tree-stack">' +
          buildTreeStage0Svg() +
          buildTreeStage1Svg() +
          buildTreeStage2Svg() +
          buildTreeStage3Svg() +
          buildTreeStage4Svg() +
          buildTreeStage5Svg() +
        '</g>' +

        // 3b. One-shot watering droplets
        '<g class="t-water-droplets" aria-hidden="true">' +
          '<path d="M138 118 C135 123, 136 127, 139 127 C142 127, 143 123, 138 118 Z" fill="var(--t-water)"/>' +
          '<circle cx="137.8" cy="124" r="0.8" fill="#FFFFFF" opacity="0.85"/>' +
          '<path d="M161 104 C158 109, 159 113, 162 113 C165 113, 166 109, 161 104 Z" fill="var(--t-water)"/>' +
          '<circle cx="160.8" cy="110" r="0.8" fill="#FFFFFF" opacity="0.85"/>' +
          '<path d="M183 120 C180 125, 181 129, 184 129 C187 129, 188 125, 183 120 Z" fill="var(--t-water)"/>' +
          '<circle cx="182.8" cy="126" r="0.8" fill="#FFFFFF" opacity="0.85"/>' +
        '</g>' +

        // 3c. One-shot interactive tap dewdrop & botanical petal burst
        '<g class="t-tap-burst" aria-hidden="true">' +
          '<path class="t-burst-drop" d="M120 96 C117.5 100.5, 118.5 104, 121 104 C123.5 104, 124.5 100.5, 120 96 Z" fill="var(--t-water)"/>' +
          '<path class="t-burst-drop" d="M201 94 C198.5 98.5, 199.5 102, 202 102 C204.5 102, 205.5 98.5, 201 94 Z" fill="var(--t-water)"/>' +
          '<path class="t-burst-drop" d="M160 49 C158 53, 159 56, 161 56 C163 56, 164 53, 160 49 Z" fill="var(--t-water)"/>' +
          '<ellipse class="t-burst-petal" cx="116" cy="128" rx="3.4" ry="1.9" transform="rotate(-24 116 128)" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-burst-petal" cx="204" cy="124" rx="3.4" ry="1.9" transform="rotate(22 204 124)" fill="var(--t-bloom-main)"/>' +
          '<ellipse class="t-burst-petal" cx="144" cy="60" rx="2.9" ry="1.7" transform="rotate(-14 144 60)" fill="var(--t-leaf-tip)"/>' +
          '<ellipse class="t-burst-petal" cx="181" cy="61" rx="2.9" ry="1.7" transform="rotate(16 181 61)" fill="var(--t-bloom-soft)"/>' +
          '<path class="t-burst-spark" d="M132 72 L133.4 75.6 L137 77 L133.4 78.4 L132 82 L130.6 78.4 L127 77 L130.6 75.6 Z" fill="#FFFFFF"/>' +
          '<path class="t-burst-spark" d="M190 74 L191.2 77.2 L194.4 78.4 L191.2 79.6 L190 82.8 L188.8 79.6 L185.6 78.4 L188.8 77.2 Z" fill="#FFFFFF"/>' +
        '</g>' +

        // 4. Crystal Glass Cloche Dome (zero gradients, crisp dual wall-hugging specular highlights & sculpted crown knob)
        '<g class="terrarium-dome-group" aria-hidden="true">' +
          '<path d="M92 184 L92 114 C92 58, 120 34, 160 34 C200 34, 228 58, 228 114 L228 184 Q160 194 92 184 Z" fill="var(--t-glass-fill)"/>' +
          '<path d="M98.5 144 L98.5 114 C98.5 70, 117 47, 140.5 40 C121.5 50, 105.5 74, 105.5 114 L105.5 144 Z" fill="#FFFFFF" opacity="0.25"/>' +
          '<path d="M98.5 170 L98.5 152 L104.5 152 L104.5 170 Z" fill="#FFFFFF" opacity="0.20"/>' +
          '<path d="M219 142 L219 113 C219 82, 206 58, 189 47 C202 60, 213 83, 213 113 L213 142 Z" fill="#FFFFFF" opacity="0.16"/>' +
          '<path d="M118 187.8 Q160 193 202 187.8" fill="none" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round" opacity="0.24"/>' +
          '<path d="M92 184 L92 114 C92 58, 120 34, 160 34 C200 34, 228 58, 228 114 L228 184" fill="none" stroke="var(--t-glass-stroke)" stroke-width="1.3"/>' +
          '<path d="M92 184 Q160 194 228 184" fill="none" stroke="var(--t-glass-rim)" stroke-width="1.3"/>' +
          '<ellipse cx="160" cy="34" rx="7.5" ry="2.1" fill="var(--t-glass-fill)" stroke="var(--t-glass-stroke)" stroke-width="1.15"/>' +
          '<rect x="155.5" y="28.5" width="9" height="5.5" rx="2" fill="var(--t-glass-fill)" stroke="var(--t-glass-stroke)" stroke-width="1.2"/>' +
          '<circle cx="160" cy="22.8" r="6.2" fill="var(--t-glass-fill)" stroke="var(--t-glass-stroke)" stroke-width="1.2"/>' +
          '<path d="M156.2 21 A4.2 4.2 0 0 1 161 18.6" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" opacity="0.58"/>' +
          '<circle cx="162.8" cy="20.2" r="0.85" fill="#FFFFFF" opacity="0.65"/>' +
        '</g>' +
      '</svg>'
    );
  }

  function getRecord(containerEl) {
    if (mountedRecords) return mountedRecords.get(containerEl) || null;
    for (var i = 0; i < activeRecords.length; i++) {
      if (activeRecords[i].el === containerEl) return activeRecords[i];
    }
    return null;
  }

  function setRecord(containerEl, rec) {
    if (mountedRecords) {
      mountedRecords.set(containerEl, rec);
    } else {
      var found = false;
      for (var i = 0; i < activeRecords.length; i++) {
        if (activeRecords[i].el === containerEl) {
          activeRecords[i] = rec;
          found = true;
          break;
        }
      }
      if (!found) activeRecords.push(rec);
    }
  }

  function syncPausedState(rec) {
    if (!rec || !rec.el) return;
    var paused = !isTabVisible() || !rec.visible;
    if (rec.el.classList) {
      rec.el.classList.toggle('is-paused', paused);
    }
  }

  function ensureGlobalVisibilityListener() {
    if (globalVisBound) return;
    var doc = (root && root.document) || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.addEventListener !== 'function') return;
    globalVisBound = true;
    doc.addEventListener('visibilitychange', function () {
      for (var i = activeRecords.length - 1; i >= 0; i--) {
        var r = activeRecords[i];
        if (!r || !r.el || r.el.isConnected === false) {
          activeRecords.splice(i, 1);
          continue;
        }
        syncPausedState(r);
      }
    });
  }

  function attachObservers(containerEl, rec) {
    if (activeRecords.indexOf(rec) === -1) activeRecords.push(rec);
    ensureGlobalVisibilityListener();

    var IO = (root && root.IntersectionObserver) || (typeof IntersectionObserver !== 'undefined' ? IntersectionObserver : null);
    if (IO && !rec.observer) {
      try {
        rec.observer = new IO(function (entries) {
          for (var i = 0; i < entries.length; i++) {
            var ent = entries[i];
            if (ent.target === containerEl) {
              rec.visible = typeof ent.intersectionRatio === 'number'
                ? !!(ent.isIntersecting && ent.intersectionRatio >= 0.15)
                : !!ent.isIntersecting;
              syncPausedState(rec);
            }
          }
        }, { threshold: 0.15 });
        rec.observer.observe(containerEl);
      } catch (e) {
        rec.observer = null;
      }
    }
    syncPausedState(rec);
  }

  function safeUnref(timerId) {
    if (timerId && typeof timerId.unref === 'function') {
      try { timerId.unref(); } catch (e) {}
    }
    return timerId;
  }

  function triggerWateringPulse(containerEl, rec) {
    if (!containerEl || !containerEl.classList) return;
    if (rec.waterTimer) {
      clearTimeout(rec.waterTimer);
      rec.waterTimer = null;
    }
    containerEl.classList.remove('is-watering');
    try { void containerEl.offsetWidth; } catch (e) {}
    containerEl.classList.add('is-watering');
    rec.waterTimer = safeUnref(setTimeout(function () {
      rec.waterTimer = null;
      if (containerEl.classList) containerEl.classList.remove('is-watering');
    }, 450));
  }

  function restoreDefaultHint(containerEl, rec) {
    if (!containerEl || !containerEl.querySelector) return;
    var hintEl = containerEl.querySelector('.terrarium-hint');
    var stageLabelEl = containerEl.querySelector('.terrarium-stage-label');
    var s = rec.lastState || {};
    var totalDays = toNonNegInt(s.cumulativeDays);
    var realInfo = getStageInfo(totalDays);
    var vitality = resolveVitality(s);
    var sky = normalizeSky(s.sky, s.now);
    var weatherObj = (s.weather && typeof s.weather === 'object') ? s.weather : (rec.weather || readCachedWeatherSync() || makeFallbackWeather());
    var weatherLabel = formatWeatherLabel(weatherObj, sky);

    if (rec.previewStage !== null && rec.previewStage !== rec.realStage) {
      var pCfg = STAGE_CATALOG[rec.previewStage] || STAGE_CATALOG[0];
      var dayReq = pCfg.stage === 5 ? '30+ ngày học' : (pCfg.minDays + ' ngày học');
      if (stageLabelEl) {
        stageLabelEl.textContent = pCfg.name + ' · Xem trước';
      }
      if (hintEl) {
        hintEl.textContent = 'Mốc cấp ' + pCfg.stage + '/5 · Mở khóa từ ' + dayReq;
        if (hintEl.classList) hintEl.classList.remove('is-dry');
      }
      return;
    }

    if (stageLabelEl) {
      stageLabelEl.textContent = realInfo.name + ' · ' + weatherLabel;
    }
    if (hintEl) {
      if (vitality === 'dry') {
        hintEl.textContent = 'Học 1 bài để tưới xanh lại cây';
        if (hintEl.classList) hintEl.classList.add('is-dry');
      } else {
        hintEl.textContent = realInfo.caption;
        if (hintEl.classList) hintEl.classList.remove('is-dry');
      }
    }
  }

  function buildBotanicalMicroNotes(rec) {
    var s = rec.lastState || {};
    var totalDays = toNonNegInt(s.cumulativeDays);
    var info = getStageInfo(totalDays);
    var vitality = resolveVitality(s);

    if (vitality === 'dry') {
      return [
        'Đất hơi khô nhẹ · Học 1 bài hôm nay để tưới xanh lại cây nhé',
        'Hạt sương đang chờ · Chỉ cần 1 bài học để cây tươi xanh trở lại',
        'Khu vườn vẫn giữ nguyên mốc ' + info.name + ' · Không bao giờ mất tiến độ'
      ];
    }

    var notes = [];
    if (info.stage === 0) {
      notes.push('Hạt mầm đang ngủ yên · Sẵn sàng nảy mầm ở bài đầu tiên');
      notes.push('Mỗi ngày học là một giọt nước cho khu vườn nhỏ của bạn');
      notes.push('Lồng kính đang ấm áp · Hoàn thành 1 bài để mọc Mầm non');
    } else if (info.stage === 5) {
      notes.push('Cổ thụ đang vươn tán · Khu vườn đã đồng hành ' + totalDays + ' ngày');
      notes.push('Tán lá xanh mướt · Tiếp tục giữ nhịp học nhẹ mỗi ngày nhé');
      notes.push('Ánh nắng dịu qua vòm kính · Bạn đã xây nền tảng rất bền bỉ');
    } else {
      notes.push('Lá non đang đón nắng · Còn ' + info.remainingDays + ' ngày nữa lên ' + STAGE_CATALOG[info.stage + 1].name);
      notes.push('Lồng kính đang ẩm mát · Cây lớn lên từ từng ngày bạn học');
      notes.push('Nhịp học đều đặn giúp rễ bám sâu và từ vựng nhớ lâu hơn');
      notes.push('Chạm nhẹ lên vòm kính · Giọt sương buổi sáng đang đọng trên lá');
    }
    return notes;
  }

  function renderJourneyDrawer(containerEl, rec) {
    if (!containerEl || !containerEl.querySelector) return;
    var drawerEl = containerEl.querySelector('.terrarium-journey-drawer');
    var toggleBtn = containerEl.querySelector('.terrarium-stages-toggle');
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', rec.drawerOpen ? 'true' : 'false');
      toggleBtn.textContent = rec.drawerOpen ? 'Thu gọn 6 mốc' : '6 mốc cây';
    }
    if (!drawerEl) return;
    drawerEl.hidden = !rec.drawerOpen;
    if (!rec.drawerOpen) return;

    var activeDisplayStage = rec.previewStage !== null ? rec.previewStage : rec.realStage;
    var chipsHtml = STAGE_CATALOG.map(function (cfg) {
      var isUnlocked = cfg.stage <= rec.realStage;
      var isCurrentReal = cfg.stage === rec.realStage;
      var isPreviewing = cfg.stage === activeDisplayStage;
      var reqText = cfg.stage === 5 ? '30+ ngày' : (cfg.minDays + ' ngày');
      var cls = 'terrarium-stage-chip';
      if (isUnlocked) cls += ' is-unlocked';
      if (isCurrentReal) cls += ' is-current-real';
      if (isPreviewing) cls += ' is-previewing';
      return (
        '<button type="button" class="' + cls + '" data-preview-stage="' + cfg.stage + '" aria-pressed="' + (isPreviewing ? 'true' : 'false') + '">' +
          '<span class="terrarium-chip-top">' +
            '<span class="terrarium-chip-dot" aria-hidden="true"></span>' +
            '<span class="terrarium-chip-name">' + escapeHtml(cfg.name) + '</span>' +
          '</span>' +
          '<span class="terrarium-chip-req tabular-num">' + escapeHtml(reqText) + '</span>' +
        '</button>'
      );
    }).join('');

    var isDifferentPreview = rec.previewStage !== null && rec.previewStage !== rec.realStage;
    var footHtml = isDifferentPreview
      ? '<div class="terrarium-drawer-foot">' +
          '<button type="button" class="terrarium-preview-reset">Quay lại cây của bạn</button>' +
        '</div>'
      : '';

    drawerEl.innerHTML =
      '<div class="terrarium-journey-grid" role="group" aria-label="Xem trước 6 giai đoạn phát triển của cây">' +
        chipsHtml +
      '</div>' +
      footHtml;
  }

  function syncDisplayedStage(containerEl, rec) {
    if (!containerEl) return;
    var displayStage = rec.previewStage !== null ? rec.previewStage : rec.realStage;
    containerEl.setAttribute('data-stage', String(displayStage));
    if (rec.previewStage !== null && rec.previewStage !== rec.realStage) {
      containerEl.setAttribute('data-previewing', '1');
    } else {
      containerEl.removeAttribute('data-previewing');
    }
    var bananaSrc = resolveBananaSrc(displayStage);
    if (bananaSrc) {
      containerEl.setAttribute('data-banana', '1');
    } else {
      containerEl.removeAttribute('data-banana');
    }
    var sceneEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-scene') : null;
    if (sceneEl && typeof sceneEl.querySelector === 'function') {
      var existingImg = typeof sceneEl.querySelector === 'function' ? sceneEl.querySelector('.terrarium-banana-img') : null;
      if (bananaSrc) {
        if (!existingImg && containerEl.ownerDocument && containerEl.ownerDocument.createElement) {
          existingImg = containerEl.ownerDocument.createElement('img');
          existingImg.className = 'terrarium-banana-img';
          existingImg.setAttribute('alt', '');
          existingImg.setAttribute('decoding', 'async');
          sceneEl.appendChild(existingImg);
        }
        if (existingImg) existingImg.setAttribute('src', bananaSrc);
      } else if (existingImg && existingImg.parentNode) {
        existingImg.parentNode.removeChild(existingImg);
      }
    }
    restoreDefaultHint(containerEl, rec);
    renderJourneyDrawer(containerEl, rec);
  }

  function triggerTapReaction(containerEl, rec, opts) {
    if (!containerEl) return;
    var o = opts || {};
    if (rec.tapTimer) {
      clearTimeout(rec.tapTimer);
      rec.tapTimer = null;
    }
    if (rec.hintTimer) {
      clearTimeout(rec.hintTimer);
      rec.hintTimer = null;
    }

    if (containerEl.classList) {
      containerEl.classList.remove('is-tapped');
    }
    containerEl.removeAttribute('data-react');
    try { void containerEl.offsetWidth; } catch (e) {}
    if (containerEl.classList) {
      containerEl.classList.add('is-tapped');
    }
    containerEl.setAttribute('data-react', 'pulse');

    rec.tapTimer = safeUnref(setTimeout(function () {
      rec.tapTimer = null;
      if (containerEl.classList) containerEl.classList.remove('is-tapped');
      containerEl.removeAttribute('data-react');
    }, 760));

    if (!o.keepPreviewNote) {
      var hintEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-hint') : null;
      if (hintEl) {
        var notes = buildBotanicalMicroNotes(rec);
        var note = notes[rec.tapCount % notes.length];
        rec.tapCount++;
        hintEl.textContent = note;
        if (hintEl.classList) hintEl.classList.remove('is-dry');
      }
      rec.hintTimer = safeUnref(setTimeout(function () {
        rec.hintTimer = null;
        restoreDefaultHint(containerEl, rec);
      }, 2800));
    }
  }

  function bindInteractiveEvents(containerEl, rec) {
    if (!containerEl || typeof containerEl.addEventListener !== 'function') return;
    var sceneEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-scene') : null;
    if (sceneEl && typeof sceneEl.addEventListener === 'function') {
      sceneEl.addEventListener('click', function () {
        triggerTapReaction(containerEl, rec);
      });
      sceneEl.addEventListener('keydown', function (ev) {
        if (!ev) return;
        if (ev.key === 'Enter' || ev.key === ' ') {
          if (typeof ev.preventDefault === 'function') ev.preventDefault();
          triggerTapReaction(containerEl, rec);
        }
      });
    }

    containerEl.addEventListener('click', function (ev) {
      var target = ev && ev.target;
      if (!target || typeof target.closest !== 'function') return;

      var toggleBtn = target.closest('.terrarium-stages-toggle');
      if (toggleBtn) {
        rec.drawerOpen = !rec.drawerOpen;
        renderJourneyDrawer(containerEl, rec);
        return;
      }

      var chipBtn = target.closest('[data-preview-stage]');
      if (chipBtn) {
        var picked = parseInt(chipBtn.getAttribute('data-preview-stage'), 10);
        if (!(picked >= 0 && picked <= 5)) return;
        if (rec.previewStage === picked || (rec.previewStage === null && picked === rec.realStage)) {
          rec.previewStage = null;
        } else {
          rec.previewStage = picked;
        }
        syncDisplayedStage(containerEl, rec);
        triggerTapReaction(containerEl, rec, { keepPreviewNote: rec.previewStage !== null && rec.previewStage !== rec.realStage });
        return;
      }

      var resetBtn = target.closest('.terrarium-preview-reset');
      if (resetBtn) {
        rec.previewStage = null;
        syncDisplayedStage(containerEl, rec);
        triggerTapReaction(containerEl, rec, { keepPreviewNote: false });
      }
    });
  }

  function applyStateToDom(containerEl, rec, state) {
    var s = state && typeof state === 'object' ? state : {};
    var totalDays = toNonNegInt(s.cumulativeDays);
    var stageInfo = getStageInfo(totalDays);
    var stage = stageInfo.stage;
    var vitality = resolveVitality(s);
    var sky = normalizeSky(s.sky, s.now);
    var weatherObj = (s.weather && typeof s.weather === 'object') ? s.weather : (rec.weather || readCachedWeatherSync() || makeFallbackWeather());
    var weatherCond = normalizeWeatherCondition(weatherObj.condition);
    var weatherLabel = formatWeatherLabel(weatherObj, sky);
    var milestone = milestoneForDays(totalDays);

    rec.lastState = s;
    rec.realState = s;
    rec.realStage = stage;
    rec.weather = weatherObj;
    if (s.celebrate) {
      rec.previewStage = null;
    }

    var displayStage = rec.previewStage !== null ? rec.previewStage : stage;
    var bananaSrc = resolveBananaSrc(displayStage);

    containerEl.setAttribute('data-stage', String(displayStage));
    containerEl.setAttribute('data-vitality', vitality);
    containerEl.setAttribute('data-sky', sky);
    containerEl.setAttribute('data-weather', weatherCond);
    containerEl.setAttribute('data-milestone', milestone);
    if (rec.previewStage !== null && rec.previewStage !== rec.realStage) {
      containerEl.setAttribute('data-previewing', '1');
    } else {
      containerEl.removeAttribute('data-previewing');
    }
    if (bananaSrc) {
      containerEl.setAttribute('data-banana', '1');
    } else {
      containerEl.removeAttribute('data-banana');
    }

    var sceneEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-scene') : null;
    if (sceneEl) {
      var aria = 'Chạm vào lồng kính cây xanh để tương tác: ' + stageInfo.name + ' (giai đoạn ' + stage + ')';
      if (stage > 0) aria += ', ' + totalDays + ' ngày học';
      if (vitality === 'dry') aria += ', cây hơi khô, học 1 bài để tưới xanh lại cây';
      aria += ', ' + weatherLabel;
      sceneEl.setAttribute('aria-label', aria);

      var existingImg = typeof sceneEl.querySelector === 'function' ? sceneEl.querySelector('.terrarium-banana-img') : null;
      if (bananaSrc) {
        if (!existingImg && containerEl.ownerDocument && containerEl.ownerDocument.createElement) {
          existingImg = containerEl.ownerDocument.createElement('img');
          existingImg.className = 'terrarium-banana-img';
          existingImg.setAttribute('alt', '');
          existingImg.setAttribute('decoding', 'async');
          sceneEl.appendChild(existingImg);
        }
        if (existingImg) existingImg.setAttribute('src', bananaSrc);
      } else if (existingImg && existingImg.parentNode) {
        existingImg.parentNode.removeChild(existingImg);
      }
    }

    restoreDefaultHint(containerEl, rec);
    renderJourneyDrawer(containerEl, rec);

    if (s.celebrate) {
      triggerWateringPulse(containerEl, rec);
    }

    if (!s.weather && !s.skipWeatherFetch && !rec.weatherRequested) {
      rec.weatherRequested = true;
      var token = ++rec.weatherToken;
      fetchWeatherCached().then(function (w) {
        if (!w || rec.weatherToken !== token || containerEl.isConnected === false) return;
        rec.weather = w;
        var merged = {};
        var prev = rec.lastState || {};
        for (var k in prev) {
          if (Object.prototype.hasOwnProperty.call(prev, k) && k !== 'celebrate') {
            merged[k] = prev[k];
          }
        }
        merged.weather = w;
        merged.celebrate = false;
        applyStateToDom(containerEl, rec, merged);
      });
    }
  }

  function mount(containerEl, state) {
    if (!containerEl) return null;
    var rec = getRecord(containerEl);
    var alreadyMounted = !!(rec && containerEl.querySelector && containerEl.querySelector('.terrarium-svg'));

    if (!alreadyMounted) {
      if (rec && rec.observer && typeof rec.observer.disconnect === 'function') {
        try { rec.observer.disconnect(); } catch (e) {}
      }
      rec = {
        el: containerEl,
        visible: true,
        observer: null,
        waterTimer: null,
        tapTimer: null,
        hintTimer: null,
        tapCount: 0,
        drawerOpen: false,
        previewStage: null,
        realStage: 0,
        realState: null,
        weather: null,
        weatherRequested: false,
        weatherToken: 0,
        lastState: null
      };
      setRecord(containerEl, rec);

      containerEl.className = containerEl.className && containerEl.className.indexOf('terrarium-stage') !== -1
        ? containerEl.className
        : (containerEl.className ? containerEl.className + ' terrarium-stage' : 'terrarium-stage');

      containerEl.innerHTML =
        '<div class="terrarium-scene" role="button" tabindex="0" aria-label="Chạm vào lồng kính cây xanh để tương tác">' +
          buildSceneSvg() +
        '</div>' +
        '<div class="terrarium-meta-bar">' +
          '<div class="terrarium-meta-copy">' +
            '<span class="terrarium-stage-label"></span>' +
            '<span class="terrarium-hint"></span>' +
          '</div>' +
          '<button type="button" class="terrarium-stages-toggle" aria-expanded="false">6 mốc cây</button>' +
        '</div>' +
        '<div class="terrarium-journey-drawer" hidden></div>';

      attachObservers(containerEl, rec);
      bindInteractiveEvents(containerEl, rec);
    }

    applyStateToDom(containerEl, rec, state);
    return containerEl;
  }

  function update(containerEl, state) {
    if (!containerEl) return null;
    var rec = getRecord(containerEl);
    if (!rec || !(containerEl.querySelector && containerEl.querySelector('.terrarium-svg'))) {
      return mount(containerEl, state);
    }
    if (state && typeof state === 'object' && !state.weather && !readCachedWeatherSync()) {
      rec.weatherRequested = false;
    }
    applyStateToDom(containerEl, rec, state);
    return containerEl;
  }

  return {
    STAGE_CATALOG: STAGE_CATALOG.slice(),
    stageForDays: stageForDays,
    getStageInfo: getStageInfo,
    getSkyPeriod: getSkyPeriod,
    formatWeatherLabel: formatWeatherLabel,
    fetchWeatherCached: fetchWeatherCached,
    mount: mount,
    update: update
  };
});
