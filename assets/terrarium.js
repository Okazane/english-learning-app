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
    { stage: 0, name: 'Hạt mầm',       nextMilestone: 1,    nextName: 'Mầm non' },
    { stage: 1, name: 'Mầm non',       nextMilestone: 3,    nextName: 'Cây con' },
    { stage: 2, name: 'Cây con',       nextMilestone: 7,    nextName: 'Cây ra nụ' },
    { stage: 3, name: 'Cây ra nụ',     nextMilestone: 14,   nextName: 'Cây nở hoa' },
    { stage: 4, name: 'Cây nở hoa',    nextMilestone: 30,   nextName: 'Cổ thụ rực rỡ' },
    { stage: 5, name: 'Cổ thụ rực rỡ', nextMilestone: null, nextName: null }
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
      [16, 26], [38, 12], [62, 34], [24, 68], [52, 84],
      [74, 52], [18, 114], [46, 128], [68, 108],
      [252, 24], [276, 46], [302, 18], [260, 74], [288, 92],
      [308, 66], [250, 118], [278, 134], [300, 110]
    ];
    var out = '<g class="t-rain" aria-hidden="true">';
    for (var i = 0; i < drops.length; i++) {
      var x = drops[i][0];
      var y = drops[i][1];
      var cls = (i % 2 === 0) ? 't-rain-drop t-rain-a' : 't-rain-drop t-rain-b';
      out += '<line class="' + cls + '" x1="' + x + '" y1="' + y + '" x2="' + (x - 5) + '" y2="' + (y + 13) + '" stroke="var(--t-rain)" stroke-width="1.4" stroke-linecap="round"/>';
    }
    out += '</g>';
    return out;
  }

  function buildSnowLayerSvg() {
    var flakes = [
      [22, 34, 2.2], [48, 22, 1.7], [68, 56, 2.4], [32, 86, 1.8],
      [60, 112, 2.1], [20, 134, 1.6], [256, 28, 2.0], [284, 48, 2.5],
      [304, 26, 1.7], [264, 84, 2.1], [292, 106, 1.8], [248, 128, 2.3]
    ];
    var out = '<g class="t-snow" aria-hidden="true">';
    for (var i = 0; i < flakes.length; i++) {
      var cls = (i % 2 === 0) ? 't-snow-flake t-snow-a' : 't-snow-flake t-snow-b';
      out += '<circle class="' + cls + '" cx="' + flakes[i][0] + '" cy="' + flakes[i][1] + '" r="' + flakes[i][2] + '" fill="var(--t-snow)"/>';
    }
    out += '</g>';
    return out;
  }

  function buildTreeStage0Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="0">' +
        '<ellipse cx="160" cy="176" rx="16" ry="5" fill="var(--t-soil-dark)" opacity="0.78"/>' +
        '<ellipse cx="160" cy="175" rx="13" ry="3.8" fill="var(--t-moss-dark)"/>' +
        '<path d="M148 174 C146 161, 153 151, 160 148 C167 151, 174 161, 172 174 C168 178, 152 178, 148 174 Z" fill="var(--t-seed-shell)"/>' +
        '<path d="M153 171 C152 162, 156 154, 160 152 C163 156, 163 165, 160 172 Z" fill="var(--t-seed-light)" opacity="0.78"/>' +
        '<path d="M149 172 Q160 177 171 172 L170 175 Q160 179 150 175 Z" fill="var(--t-bark-dark)"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M160 149 C160 144, 162 140, 165 138 C165 143, 163 147, 160 149 Z" fill="var(--t-leaf-tip)"/>' +
        '</g>' +
        '<circle cx="166" cy="162" r="1.9" fill="#FFFFFF" opacity="0.82"/>' +
        '<circle cx="139" cy="176" r="2.3" fill="var(--t-leaf-mid)"/>' +
        '<circle cx="143" cy="175" r="1.8" fill="var(--t-leaf-light)"/>' +
      '</g>'
    );
  }

  function buildTreeStage1Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="1">' +
        '<ellipse cx="160" cy="175" rx="9" ry="3.2" fill="var(--t-soil-dark)" opacity="0.65"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M160 175 C159 163, 157 150, 160 135" fill="none" stroke="var(--t-leaf-dark)" stroke-width="3.2" stroke-linecap="round"/>' +
          '<path d="M160 174 C159.5 163, 158 151, 160.5 137" fill="none" stroke="var(--t-leaf-mid)" stroke-width="1.4" stroke-linecap="round"/>' +
          '<path d="M159 142 C148 140, 138 134, 135 124 C146 123, 156 130, 159 142 Z" fill="var(--t-leaf-mid)"/>' +
          '<path d="M159 142 C149 136, 141 130, 137 125 C146 125, 155 131, 159 142 Z" fill="var(--t-leaf-light)"/>' +
          '<path d="M158 141 C150 136, 143 131, 138 126" fill="none" stroke="var(--t-leaf-dark)" stroke-width="0.9" opacity="0.55" stroke-linecap="round"/>' +
          '<path d="M160 138 C170 135, 181 128, 184 118 C173 118, 163 126, 160 138 Z" fill="var(--t-leaf-light)"/>' +
          '<path d="M160 138 C169 132, 177 125, 182 119 C173 120, 164 127, 160 138 Z" fill="var(--t-leaf-tip)"/>' +
          '<path d="M161 137 C169 132, 176 126, 180 120" fill="none" stroke="var(--t-leaf-dark)" stroke-width="0.9" opacity="0.5" stroke-linecap="round"/>' +
          '<path d="M160 136 C158 128, 160 121, 163 117 C164 123, 163 130, 160 136 Z" fill="var(--t-leaf-tip)"/>' +
          '<circle cx="145" cy="129" r="1.8" fill="#FFFFFF" opacity="0.86"/>' +
        '</g>' +
      '</g>'
    );
  }

  function buildTreeStage2Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="2">' +
        '<path d="M154 176 Q158 164 157 148 Q156 132 160 116 L164 116 Q162 133 163 149 Q164 165 167 176 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M154 176 Q158 164 157 148 Q156 132 160 116 L161.5 116 Q159 133 160 149 Q160 165 159 176 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M158 139 Q146 132 136 124" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.6" stroke-linecap="round"/>' +
        '<path d="M162 132 Q174 125 184 118" fill="none" stroke="var(--t-bark-mid)" stroke-width="2.4" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<g>' +
            '<circle cx="134" cy="123" r="14" fill="var(--t-leaf-dark)"/>' +
            '<circle cx="127" cy="119" r="10.5" fill="var(--t-leaf-mid)"/>' +
            '<circle cx="138" cy="115" r="11" fill="var(--t-leaf-light)"/>' +
            '<circle cx="134" cy="112" r="7" fill="var(--t-leaf-tip)" opacity="0.8"/>' +
          '</g>' +
          '<g>' +
            '<circle cx="185" cy="117" r="13.5" fill="var(--t-leaf-dark)"/>' +
            '<circle cx="191" cy="113" r="9.5" fill="var(--t-leaf-mid)"/>' +
            '<circle cx="181" cy="109" r="10.5" fill="var(--t-leaf-light)"/>' +
            '<circle cx="184" cy="106" r="6.5" fill="var(--t-leaf-tip)" opacity="0.82"/>' +
          '</g>' +
          '<g>' +
            '<circle cx="161" cy="103" r="17" fill="var(--t-leaf-dark)"/>' +
            '<circle cx="152" cy="99" r="12" fill="var(--t-leaf-mid)"/>' +
            '<circle cx="168" cy="96" r="12.5" fill="var(--t-leaf-mid)"/>' +
            '<circle cx="160" cy="92" r="12" fill="var(--t-leaf-light)"/>' +
            '<circle cx="162" cy="88" r="7" fill="var(--t-leaf-tip)" opacity="0.85"/>' +
          '</g>' +
        '</g>' +
      '</g>'
    );
  }

  function buildTreeStage3Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="3">' +
        '<path d="M148 176 C154 170, 154 159, 150 148 C147 137, 158 124, 162 110 C163 102, 159 95, 156 89 L161 88 C166 96, 169 105, 167 115 C163 128, 156 138, 159 149 C162 160, 164 170, 171 176 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M148 176 C154 170, 154 159, 150 148 C147 137, 158 124, 162 110 L164 111 C160 125, 152 138, 155 150 C158 161, 158 170, 154 176 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M153 134 C144 132, 134 129, 126 123" fill="none" stroke="var(--t-bark-dark)" stroke-width="3.2" stroke-linecap="round"/>' +
        '<path d="M164 123 C174 120, 184 117, 192 112" fill="none" stroke="var(--t-bark-mid)" stroke-width="2.8" stroke-linecap="round"/>' +
        '<path d="M160 144 C172 142, 182 138, 191 134" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.6" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M110 126 C110 116, 122 111, 132 114 C141 114, 146 121, 144 128 C134 131, 118 131, 110 126 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M113 123 C114 114, 125 110, 133 113 C140 114, 143 120, 141 124 C131 126, 120 126, 113 123 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="127" cy="117" rx="10" ry="4.5" fill="var(--t-leaf-light)"/>' +
          '<path d="M174 136 C174 127, 184 123, 194 125 C202 126, 206 132, 204 138 C194 140, 182 140, 174 136 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M177 133 C178 125, 187 122, 195 124 C201 125, 203 130, 201 134 C192 136, 183 136, 177 133 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="189" cy="128" rx="9" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M174 114 C174 104, 184 99, 194 102 C202 103, 206 109, 204 115 C195 118, 183 118, 174 114 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M177 111 C178 103, 187 99, 195 101 C201 103, 203 108, 200 112 C192 114, 184 114, 177 111 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="189" cy="105" rx="8.5" ry="3.8" fill="var(--t-leaf-light)"/>' +
          '<path d="M134 94 C134 80, 146 72, 160 74 C174 73, 184 82, 182 95 C168 99, 146 99, 134 94 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M137 90 C138 78, 150 71, 161 73 C173 73, 180 81, 178 90 C166 93, 148 93, 137 90 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="158" cy="80" rx="14" ry="6" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="156" cy="77" rx="8" ry="3.2" fill="var(--t-leaf-tip)" opacity="0.8"/>' +
          '<g class="t-buds">' +
            '<circle cx="122" cy="115" r="2.8" fill="var(--t-bloom-main)"/><circle cx="122" cy="114.5" r="1.1" fill="var(--t-bloom-core)"/>' +
            '<circle cx="147" cy="79" r="3.0" fill="var(--t-bloom-main)"/><circle cx="147" cy="78.5" r="1.2" fill="var(--t-bloom-core)"/>' +
            '<circle cx="166" cy="77" r="2.8" fill="var(--t-bloom-soft)"/><circle cx="166" cy="76.5" r="1.1" fill="var(--t-bloom-core)"/>' +
            '<circle cx="192" cy="103" r="2.7" fill="var(--t-bloom-main)"/><circle cx="192" cy="102.5" r="1.0" fill="var(--t-bloom-core)"/>' +
            '<circle cx="188" cy="127" r="2.7" fill="var(--t-bloom-soft)"/><circle cx="188" cy="126.5" r="1.0" fill="var(--t-bloom-core)"/>' +
          '</g>' +
        '</g>' +
      '</g>'
    );
  }

  function blossomRosette(cx, cy, r) {
    var d = r * 0.85;
    return (
      '<g>' +
        '<circle cx="' + cx + '" cy="' + (cy - d) + '" r="' + r + '" fill="var(--t-bloom-soft)"/>' +
        '<circle cx="' + (cx + d) + '" cy="' + (cy - d * 0.2) + '" r="' + r + '" fill="var(--t-bloom-main)"/>' +
        '<circle cx="' + (cx - d) + '" cy="' + (cy - d * 0.2) + '" r="' + r + '" fill="var(--t-bloom-main)"/>' +
        '<circle cx="' + (cx + d * 0.55) + '" cy="' + (cy + d * 0.75) + '" r="' + r + '" fill="var(--t-bloom-soft)"/>' +
        '<circle cx="' + (cx - d * 0.55) + '" cy="' + (cy + d * 0.75) + '" r="' + r + '" fill="var(--t-bloom-soft)"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r * 0.55) + '" fill="var(--t-bloom-core)"/>' +
      '</g>'
    );
  }

  function buildTreeStage4Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="4">' +
        '<path d="M144 176 C152 170, 152 157, 148 144 C144 131, 156 116, 161 100 C162 92, 159 86, 156 80 L163 79 C168 88, 170 98, 167 110 C162 125, 155 135, 159 148 C163 160, 167 170, 176 176 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M144 176 C152 170, 152 157, 148 144 C144 131, 156 116, 161 100 L163 102 C159 117, 150 132, 154 146 C158 159, 157 170, 151 176 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M151 130 C140 128, 128 124, 118 117" fill="none" stroke="var(--t-bark-dark)" stroke-width="3.5" stroke-linecap="round"/>' +
        '<path d="M164 117 C176 114, 188 109, 198 102" fill="none" stroke="var(--t-bark-mid)" stroke-width="3.2" stroke-linecap="round"/>' +
        '<path d="M159 141 C172 138, 185 134, 195 128" fill="none" stroke="var(--t-bark-dark)" stroke-width="2.8" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M104 120 C104 108, 116 102, 128 105 C139 105, 145 113, 142 122 C131 125, 114 125, 104 120 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M107 116 C109 107, 120 102, 130 105 C138 106, 141 113, 138 118 C128 120, 116 120, 107 116 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="123" cy="110" rx="11" ry="4.5" fill="var(--t-leaf-light)"/>' +
          '<path d="M174 131 C174 121, 186 116, 197 119 C206 120, 211 127, 208 134 C197 137, 184 137, 174 131 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M177 128 C179 120, 189 116, 198 118 C204 120, 207 125, 204 130 C195 132, 185 132, 177 128 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="191" cy="122" rx="10" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M172 106 C172 95, 184 89, 196 92 C206 94, 211 101, 208 108 C197 111, 183 111, 172 106 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M175 103 C177 94, 188 89, 197 92 C204 94, 207 99, 204 104 C194 106, 184 106, 175 103 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="190" cy="97" rx="10" ry="4" fill="var(--t-leaf-light)"/>' +
          '<path d="M128 86 C128 70, 144 61, 160 63 C176 62, 189 72, 187 87 C171 92, 143 92, 128 86 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M132 82 C133 69, 147 61, 161 63 C175 63, 184 72, 182 82 C168 86, 145 86, 132 82 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="158" cy="70" rx="16" ry="6.5" fill="var(--t-leaf-light)"/>' +
          blossomRosette(145, 70, 3.2) +
          blossomRosette(166, 67, 3.4) +
          blossomRosette(176, 78, 2.9) +
          blossomRosette(119, 111, 3.1) +
          blossomRosette(132, 108, 2.7) +
          blossomRosette(190, 96, 3.2) +
          blossomRosette(200, 102, 2.7) +
          blossomRosette(192, 123, 3.0) +
        '</g>' +
        '<g class="t-petals" aria-hidden="true">' +
          '<ellipse class="t-petal t-petal-1" cx="128" cy="134" rx="2.6" ry="1.5" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-petal t-petal-2" cx="170" cy="116" rx="2.4" ry="1.4" fill="var(--t-bloom-main)"/>' +
          '<ellipse class="t-petal t-petal-3" cx="144" cy="150" rx="2.5" ry="1.4" fill="var(--t-bloom-soft)"/>' +
          '<ellipse class="t-petal t-petal-4" cx="182" cy="148" rx="2.4" ry="1.4" fill="var(--t-bloom-main)"/>' +
        '</g>' +
      '</g>'
    );
  }

  function buildTreeStage5Svg() {
    return (
      '<g class="terrarium-tree" data-tree-stage="5">' +
        '<path d="M140 177 C149 171, 151 156, 149 140 C147 124, 152 106, 156 88 L167 88 C168 106, 171 124, 170 142 C169 158, 172 171, 181 177 Q160 181 140 177 Z" fill="var(--t-bark-mid)"/>' +
        '<path d="M140 177 C149 171, 151 156, 149 140 C147 124, 152 106, 156 88 L160 88 C156 107, 154 125, 156 142 C157 158, 155 171, 148 177 Z" fill="var(--t-bark-dark)"/>' +
        '<path d="M161 168 C162 150, 161 128, 162 106" fill="none" stroke="var(--t-bark-light)" stroke-width="2" stroke-linecap="round" opacity="0.65"/>' +
        '<path d="M153 122 C138 118, 124 112, 112 103" fill="none" stroke="var(--t-bark-dark)" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M166 116 C181 112, 194 106, 206 97" fill="none" stroke="var(--t-bark-mid)" stroke-width="3.8" stroke-linecap="round"/>' +
        '<path d="M155 102 C144 92, 136 84, 128 76" fill="none" stroke="var(--t-bark-dark)" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M165 100 C176 90, 184 82, 192 75" fill="none" stroke="var(--t-bark-mid)" stroke-width="3" stroke-linecap="round"/>' +
        '<g class="terrarium-foliage">' +
          '<path d="M98 109 C98 94, 114 86, 128 90 C138 91, 146 99, 142 110 C128 114, 110 114, 98 109 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M102 105 C104 93, 118 87, 130 90 C138 92, 141 99, 138 106 C125 108, 112 108, 102 105 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="120" cy="97" rx="12" ry="5" fill="var(--t-leaf-light)"/>' +
          '<path d="M178 106 C178 92, 192 84, 206 88 C216 90, 222 98, 218 108 C206 112, 190 112, 178 106 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M181 102 C184 91, 196 86, 206 88 C214 91, 217 97, 214 103 C203 106, 191 106, 181 102 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="199" cy="95" rx="12" ry="4.8" fill="var(--t-leaf-light)"/>' +
          '<path d="M116 83 C116 64, 136 52, 160 54 C184 52, 204 64, 202 83 C184 89, 136 89, 116 83 Z" fill="var(--t-leaf-dark)"/>' +
          '<path d="M120 79 C122 63, 140 53, 160 55 C180 54, 196 63, 196 79 C179 84, 139 84, 120 79 Z" fill="var(--t-leaf-mid)"/>' +
          '<ellipse cx="159" cy="64" rx="22" ry="8.5" fill="var(--t-leaf-light)"/>' +
          '<ellipse cx="158" cy="60" rx="12" ry="4.2" fill="var(--t-leaf-tip)" opacity="0.85"/>' +
          blossomRosette(142, 62, 3.3) +
          blossomRosette(162, 57, 3.6) +
          blossomRosette(179, 66, 3.2) +
          blossomRosette(130, 74, 3.0) +
          blossomRosette(190, 76, 3.0) +
          blossomRosette(112, 97, 3.2) +
          blossomRosette(126, 94, 2.8) +
          blossomRosette(195, 95, 3.2) +
          blossomRosette(208, 98, 2.8) +
          '<g class="t-milestone-extras" aria-hidden="true">' +
            blossomRosette(152, 74, 2.9) +
            blossomRosette(171, 74, 2.9) +
            '<circle cx="137" cy="99" r="2.6" fill="var(--t-bloom-core)"/>' +
            '<circle cx="183" cy="97" r="2.6" fill="var(--t-bloom-core)"/>' +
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
        '<circle cx="138" cy="178" r="2.0" fill="var(--t-bloom-soft)"/>' +
        '<circle cx="184" cy="178" r="2.0" fill="var(--t-bloom-main)"/>' +
      '</g>'
    );
  }

  function buildSceneSvg() {
    return (
      '<svg class="terrarium-svg" viewBox="0 0 320 220" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">' +
        // 1. Outside Sky Window Backdrop (behind the sealed glass dome)
        '<g class="t-backdrop">' +
          '<rect x="-180" y="-20" width="680" height="260" fill="var(--t-sky-top)"/>' +
          '<rect x="-180" y="70" width="680" height="84" fill="var(--t-sky-mid)"/>' +
          '<rect x="-180" y="128" width="680" height="92" fill="var(--t-sky-low)"/>' +

          // Sun (Dawn / Day / Dusk)
          '<g class="t-sun-group">' +
            '<circle cx="60" cy="48" r="26" fill="var(--t-sun-halo)" opacity="0.28"/>' +
            '<circle cx="60" cy="48" r="18" fill="var(--t-sun-halo)" opacity="0.46"/>' +
            '<circle cx="60" cy="48" r="12" fill="var(--t-sun)"/>' +
          '</g>' +

          // Crescent Moon & Stars (Night - positioned clear of horizon clouds)
          '<g class="t-night-group">' +
            '<circle cx="72" cy="30" r="18" fill="var(--t-moon)" opacity="0.14"/>' +
            '<path d="M74 19 A11 11 0 1 0 83 36 A9.2 9.2 0 1 1 74 19 Z" fill="var(--t-moon)"/>' +
            '<circle class="t-star t-star-1" cx="24" cy="24" r="1.5" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-2" cx="108" cy="20" r="1.3" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-3" cx="250" cy="24" r="1.6" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-1" cx="286" cy="20" r="1.4" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-2" cx="300" cy="54" r="1.2" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-3" cx="36" cy="76" r="1.2" fill="var(--t-star)"/>' +
            '<circle class="t-star t-star-1" cx="272" cy="72" r="1.3" fill="var(--t-star)"/>' +
          '</g>' +

          // Distant & Mid Rolling Horizon Hills
          '<path d="M-180 166 Q30 132 160 156 T500 152 L500 240 L-180 240 Z" fill="var(--t-hill-far)"/>' +
          '<path d="M-180 182 Q70 166 175 180 T500 174 L500 240 L-180 240 Z" fill="var(--t-hill-near)"/>' +

          // Outside Clouds (partly_cloudy / cloudy / rain / storm)
          '<g class="t-clouds">' +
            '<g class="t-cloud-a">' +
              '<path d="M18 54 H72 C77 54 80 50 80 46 C80 41 76 38 71 38 C69 31 62 27 54 27 C45 27 38 33 36 40 C30 39 24 43 24 49 C20 49 18 51 18 54 Z" fill="var(--t-cloud)"/>' +
            '</g>' +
            '<g class="t-cloud-b">' +
              '<path d="M236 62 H296 C301 62 305 58 305 53 C305 48 300 44 295 45 C292 37 284 32 275 32 C266 32 259 38 257 46 C250 45 244 49 243 55 C239 55 236 58 236 62 Z" fill="var(--t-cloud-alt)"/>' +
            '</g>' +
            '<g class="t-cloud-a t-cloud-extra">' +
              '<path d="M210 38 H262 C266 38 269 35 269 31 C269 27 265 24 261 24 C259 18 253 15 246 15 C239 15 233 19 231 25 C225 25 220 28 219 33 C214 33 210 35 210 38 Z" fill="var(--t-cloud)"/>' +
            '</g>' +
            '<path class="t-storm-bolt" d="M52 57 L46 69 H53 L48 80" fill="none" stroke="var(--t-storm-bolt)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</g>' +

          // Outside Mist Ribbons (fog)
          '<g class="t-fog" aria-hidden="true">' +
            '<rect class="t-fog-band t-fog-a" x="-20" y="138" width="110" height="8" rx="4" fill="var(--t-fog)" opacity="0.55"/>' +
            '<rect class="t-fog-band t-fog-b" x="216" y="146" width="124" height="8" rx="4" fill="var(--t-fog)" opacity="0.5"/>' +
            '<rect class="t-fog-band t-fog-a" x="-10" y="160" width="96" height="7" rx="3.5" fill="var(--t-fog)" opacity="0.45"/>' +
          '</g>' +

          // Outside Rain & Snow
          buildRainLayerSvg() +
          buildSnowLayerSvg() +

          // Grounded Table Ledge
          '<rect x="-180" y="196" width="680" height="48" fill="var(--t-ledge)"/>' +
          '<line x1="-180" y1="196" x2="500" y2="196" stroke="var(--t-ledge-line)" stroke-width="1.2"/>' +
        '</g>' +

        // 2. Isometric Walnut Pedestal & Sculpted Moss Terrarium Base
        '<g class="terrarium-base">' +
          '<ellipse cx="160" cy="204" rx="76" ry="8.5" fill="var(--t-shadow)" opacity="0.24"/>' +
          '<path d="M90 190 L94 200 Q160 211 226 200 L230 190 Z" fill="var(--t-wood-dark)"/>' +
          '<path d="M88 186 Q160 197 232 186 L230 191 Q160 202 90 191 Z" fill="var(--t-wood-mid)"/>' +
          '<ellipse cx="160" cy="185" rx="72" ry="13" fill="var(--t-wood-light)" stroke="var(--t-wood-stroke)" stroke-width="1.2"/>' +
          '<ellipse cx="160" cy="184" rx="64" ry="10.5" fill="var(--t-soil-dark)"/>' +
          '<path d="M97 183 Q160 194 223 183 Q160 189 97 183 Z" fill="var(--t-soil-mid)"/>' +
          '<path d="M100 183 C112 169, 140 165, 162 167 C188 164, 210 170, 220 183 Q160 192 100 183 Z" fill="var(--t-moss-dark)"/>' +
          '<path d="M106 184 C120 171, 146 168, 162 170 C182 168, 202 173, 214 184 Q160 191 106 184 Z" fill="var(--t-moss-mid)"/>' +
          '<ellipse cx="144" cy="179" rx="22" ry="5.5" fill="var(--t-moss-light)" opacity="0.85"/>' +
          '<ellipse cx="182" cy="180" rx="16" ry="4.5" fill="var(--t-moss-light)" opacity="0.72"/>' +
          '<ellipse cx="120" cy="182" rx="6.2" ry="3.5" fill="var(--t-pebble-1)"/>' +
          '<ellipse cx="129" cy="184" rx="4.0" ry="2.4" fill="var(--t-pebble-2)"/>' +
          '<ellipse cx="199" cy="182" rx="5.8" ry="3.2" fill="var(--t-pebble-1)"/>' +
          '<ellipse cx="191" cy="184.5" rx="3.4" ry="2.1" fill="var(--t-pebble-3)"/>' +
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
          '<path d="M161 104 C158 109, 159 113, 162 113 C165 113, 166 109, 161 104 Z" fill="var(--t-water)"/>' +
          '<path d="M183 120 C180 125, 181 129, 184 129 C187 129, 188 125, 183 120 Z" fill="var(--t-water)"/>' +
        '</g>' +

        // 4. Crystal Glass Cloche Dome (zero gradients, crisp wall-hugging specular crescents)
        '<g class="terrarium-dome-group" aria-hidden="true">' +
          '<path d="M92 184 L92 114 C92 58, 120 34, 160 34 C200 34, 228 58, 228 114 L228 184 Q160 194 92 184 Z" fill="var(--t-glass-fill)"/>' +
          '<path d="M99 168 L99 114 C99 70, 117 47, 141 40 C122 50, 106 74, 106 114 L106 168 Z" fill="#FFFFFF" opacity="0.24"/>' +
          '<path d="M218 140 L218 113 C218 82, 205 58, 188 47 C201 60, 212 83, 212 113 L212 140 Z" fill="#FFFFFF" opacity="0.16"/>' +
          '<path d="M92 184 L92 114 C92 58, 120 34, 160 34 C200 34, 228 58, 228 114 L228 184" fill="none" stroke="var(--t-glass-stroke)" stroke-width="1.3"/>' +
          '<path d="M92 184 Q160 194 228 184" fill="none" stroke="var(--t-glass-rim)" stroke-width="1.3"/>' +
          '<rect x="155" y="29" width="10" height="5.5" rx="2" fill="var(--t-glass-fill)" stroke="var(--t-glass-stroke)" stroke-width="1.2"/>' +
          '<circle cx="160" cy="23.5" r="6.5" fill="var(--t-glass-fill)" stroke="var(--t-glass-stroke)" stroke-width="1.2"/>' +
          '<path d="M156 21.5 A4.5 4.5 0 0 1 161 19" fill="none" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" opacity="0.52"/>' +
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

  function triggerWateringPulse(containerEl, rec) {
    if (!containerEl || !containerEl.classList) return;
    if (rec.waterTimer) {
      clearTimeout(rec.waterTimer);
      rec.waterTimer = null;
    }
    containerEl.classList.remove('is-watering');
    try { void containerEl.offsetWidth; } catch (e) {}
    containerEl.classList.add('is-watering');
    rec.waterTimer = setTimeout(function () {
      rec.waterTimer = null;
      if (containerEl.classList) containerEl.classList.remove('is-watering');
    }, 450);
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
    var bananaSrc = resolveBananaSrc(stage);

    rec.lastState = s;
    rec.weather = weatherObj;

    containerEl.setAttribute('data-stage', String(stage));
    containerEl.setAttribute('data-vitality', vitality);
    containerEl.setAttribute('data-sky', sky);
    containerEl.setAttribute('data-weather', weatherCond);
    containerEl.setAttribute('data-milestone', milestone);
    if (bananaSrc) {
      containerEl.setAttribute('data-banana', '1');
    } else {
      containerEl.removeAttribute('data-banana');
    }

    var sceneEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-scene') : null;
    if (sceneEl) {
      var aria = 'Lồng kính thực vật: ' + stageInfo.name + ' (giai đoạn ' + stage + ')';
      if (stage > 0) aria += ', ' + totalDays + ' ngày học';
      if (vitality === 'dry') aria += ', cây hơi khô, học 1 bài để tưới xanh lại cây';
      aria += ', ' + weatherLabel;
      sceneEl.setAttribute('aria-label', aria);

      var existingImg = sceneEl.querySelector('.terrarium-banana-img');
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

    var stageLabelEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-stage-label') : null;
    if (stageLabelEl) {
      stageLabelEl.textContent = stageInfo.name + ' · ' + weatherLabel;
    }

    var hintEl = containerEl.querySelector ? containerEl.querySelector('.terrarium-hint') : null;
    if (hintEl) {
      if (vitality === 'dry') {
        hintEl.textContent = 'Học 1 bài để tưới xanh lại cây';
        if (hintEl.classList) hintEl.classList.add('is-dry');
      } else {
        hintEl.textContent = stageInfo.caption;
        if (hintEl.classList) hintEl.classList.remove('is-dry');
      }
    }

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
        '<div class="terrarium-scene" role="img" aria-label="Lồng kính thực vật">' +
          buildSceneSvg() +
        '</div>' +
        '<div class="terrarium-meta-bar">' +
          '<span class="terrarium-stage-label"></span>' +
          '<span class="terrarium-hint"></span>' +
        '</div>';

      attachObservers(containerEl, rec);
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
    stageForDays: stageForDays,
    getStageInfo: getStageInfo,
    getSkyPeriod: getSkyPeriod,
    formatWeatherLabel: formatWeatherLabel,
    fetchWeatherCached: fetchWeatherCached,
    mount: mount,
    update: update
  };
});
