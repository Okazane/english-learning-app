/* English Learning App — Offline-First SpeechSynthesis Audio Engine (window.EngAudio)
 * - Prefers localService === true voices when offline (!navigator.onLine) so TTS never silently fails.
 * - Exposes getAvailableAccents() reflecting only accents actually installed on the device.
 * - Persists ttsRate (0.75 / 1.0) and ttsAccent via window.EngDB settings when available.
 * - Supports speak(), stop(), and playSequence() (including muted lines for Roleplay/Shadowing).
 * Works both in the browser (window.EngAudio) and in Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root || globalThis);
  } else {
    root.EngAudio = factory(root);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var DEFAULT_RATE = 1.0;
  var DEFAULT_ACCENT = 'en-US';
  var KEEPALIVE_INTERVAL_MS = 10000;
  var ACCENT_CATALOG = [
    { code: 'en-US', re: /^en[-_]US$/i, label: 'Anh - Mỹ (US)' },
    { code: 'en-GB', re: /^en[-_]GB$/i, label: 'Anh - Anh (UK)' }
  ];

  var cachedVoices = [];
  var voiceListeners = [];
  var speakTimer = null;
  var seqTimer = null;
  var keepAliveTimer = null;
  var playToken = 0;
  var playing = false;
  var fallbackRate = DEFAULT_RATE;
  var fallbackAccent = DEFAULT_ACCENT;

  function isSupported() {
    return !!(root && root.speechSynthesis && typeof root.SpeechSynthesisUtterance !== 'undefined');
  }

  function isOffline() {
    try {
      return !!(root && root.navigator && root.navigator.onLine === false);
    } catch (e) {
      return false;
    }
  }

  function stripMarkup(text) {
    return String(text == null ? '' : text)
      .replace(/<[^>]*>/g, ' ')
      .replace(/\*\*/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function refreshVoices() {
    if (!isSupported()) {
      cachedVoices = [];
      return cachedVoices;
    }
    try {
      var list = root.speechSynthesis.getVoices();
      if (Array.isArray(list)) cachedVoices = list;
    } catch (e) {
      cachedVoices = [];
    }
    return cachedVoices;
  }

  if (isSupported()) {
    refreshVoices();
    try {
      var handleVoicesChanged = function () {
        refreshVoices();
        for (var i = 0; i < voiceListeners.length; i++) {
          try { voiceListeners[i](getAvailableAccents()); } catch (e) {}
        }
      };
      if (typeof root.speechSynthesis.addEventListener === 'function') {
        root.speechSynthesis.addEventListener('voiceschanged', handleVoicesChanged);
      } else {
        root.speechSynthesis.onvoiceschanged = handleVoicesChanged;
      }
    } catch (e) {}
  }

  function onVoicesChanged(cb) {
    if (typeof cb === 'function' && voiceListeners.indexOf(cb) === -1) {
      voiceListeners.push(cb);
    }
    return function unsubscribe() {
      var idx = voiceListeners.indexOf(cb);
      if (idx !== -1) voiceListeners.splice(idx, 1);
    };
  }

  function getRate() {
    try {
      if (root && root.EngDB && typeof root.EngDB.getSetting === 'function') {
        var r = root.EngDB.getSetting('ttsRate');
        if (typeof r === 'number' && Number.isFinite(r) && r >= 0.5 && r <= 1.5) return r;
      }
    } catch (e) {}
    return fallbackRate;
  }

  function setRate(rate) {
    var num = Number(rate);
    if (!Number.isFinite(num)) return getRate();
    var clamped = Math.round(Math.max(0.5, Math.min(1.5, num)) * 100) / 100;
    fallbackRate = clamped;
    try {
      if (root && root.EngDB && typeof root.EngDB.setSetting === 'function') {
        root.EngDB.setSetting('ttsRate', clamped);
      }
    } catch (e) {}
    return clamped;
  }

  function getAccent() {
    try {
      if (root && root.EngDB && typeof root.EngDB.getSetting === 'function') {
        var a = root.EngDB.getSetting('ttsAccent');
        if (typeof a === 'string' && /^en[-_][A-Za-z]{2,4}$/i.test(a)) return a;
      }
    } catch (e) {}
    return fallbackAccent;
  }

  function setAccent(accent) {
    var clean = String(accent || '').trim().replace('_', '-');
    if (!/^en-[A-Za-z]{2,4}$/i.test(clean)) return getAccent();
    var parts = clean.split('-');
    var normalized = parts[0].toLowerCase() + '-' + parts[1].toUpperCase();
    fallbackAccent = normalized;
    try {
      if (root && root.EngDB && typeof root.EngDB.setSetting === 'function') {
        root.EngDB.setSetting('ttsAccent', normalized);
      }
    } catch (e) {}
    return normalized;
  }

  function normalizeLang(lang) {
    return String(lang || '').trim().replace('_', '-').toLowerCase();
  }

  function pickVoice(accentOverride) {
    if (!isSupported()) return null;
    var vs = refreshVoices();
    if (!vs.length) return null;

    var target = normalizeLang(accentOverride || getAccent() || DEFAULT_ACCENT);
    var offline = isOffline();
    var i;

    // 1. Exact accent + localService === true (reliable both online & offline)
    for (i = 0; i < vs.length; i++) {
      if (vs[i] && vs[i].localService === true && normalizeLang(vs[i].lang) === target) {
        return vs[i];
      }
    }

    // 2. When offline: ANY English voice with localService === true takes priority over remote cloud voices!
    if (offline) {
      for (i = 0; i < vs.length; i++) {
        if (vs[i] && vs[i].localService === true && /^en(?:-|$)/.test(normalizeLang(vs[i].lang))) {
          return vs[i];
        }
      }
    }

    // 3. Exact accent (any service)
    for (i = 0; i < vs.length; i++) {
      if (vs[i] && normalizeLang(vs[i].lang) === target) {
        return vs[i];
      }
    }

    // 4. Any local English voice
    for (i = 0; i < vs.length; i++) {
      if (vs[i] && vs[i].localService === true && /^en(?:-|$)/.test(normalizeLang(vs[i].lang))) {
        return vs[i];
      }
    }

    // 5. Fallback: any English voice
    for (i = 0; i < vs.length; i++) {
      if (vs[i] && /^en(?:-|$)/.test(normalizeLang(vs[i].lang))) {
        return vs[i];
      }
    }

    return null;
  }

  function hasLocalVoice(accentOverride) {
    if (!isSupported()) return false;
    var vs = refreshVoices();
    var target = accentOverride ? normalizeLang(accentOverride) : '';
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (!v || v.localService !== true) continue;
      var l = normalizeLang(v.lang);
      if (target ? (l === target) : /^en(?:-|$)/.test(l)) return true;
    }
    return false;
  }

  function hasOfflineEnglishVoice(accentOverride) {
    return hasLocalVoice(accentOverride);
  }

  function getVoiceDiagnostic() {
    var supported = isSupported();
    var offline = isOffline();
    var vs = supported ? refreshVoices() : [];
    var enCount = 0;
    var localEnCount = 0;
    for (var i = 0; i < vs.length; i++) {
      var v = vs[i];
      if (!v) continue;
      var l = normalizeLang(v.lang);
      if (/^en(?:-|$)/.test(l)) {
        enCount++;
        if (v.localService === true) localEnCount++;
      }
    }
    var accent = getAccent();
    var picked = supported ? pickVoice(accent) : null;
    var warning = '';
    if (!supported) {
      warning = 'Trình duyệt hiện tại không hỗ trợ đọc phát âm (Web Speech API).';
    } else if (offline && localEnCount === 0) {
      warning = 'Đang ngoại tuyến và thiết bị chưa cài giọng tiếng Anh offline (localService). Hãy bật mạng hoặc cài gói giọng tiếng Anh của hệ điều hành.';
    } else if (vs.length > 0 && enCount === 0) {
      warning = 'Không tìm thấy giọng đọc tiếng Anh trên thiết bị này.';
    }
    return {
      supported: supported,
      offline: offline,
      totalVoices: vs.length,
      englishVoices: enCount,
      offlineEnglishVoices: localEnCount,
      hasOfflineEnglishVoice: localEnCount > 0,
      currentAccent: accent,
      currentRate: getRate(),
      selectedVoice: picked
        ? { name: String(picked.name || ''), lang: String(picked.lang || ''), localService: !!picked.localService }
        : null,
      availableAccents: getAvailableAccents(),
      warning: warning
    };
  }

  // Only list US / UK accents that the current device actually has voices for
  function getAvailableAccents() {
    if (!isSupported()) return [];
    var vs = refreshVoices();
    var offline = isOffline();
    var out = [];

    for (var c = 0; c < ACCENT_CATALOG.length; c++) {
      var entry = ACCENT_CATALOG[c];
      var hasAny = false;
      var hasLocal = false;
      for (var i = 0; i < vs.length; i++) {
        var v = vs[i];
        if (!v || !entry.re.test(v.lang || '')) continue;
        hasAny = true;
        if (v.localService === true) hasLocal = true;
      }
      if (offline ? hasLocal : hasAny) {
        out.push({
          code: entry.code,
          label: entry.label,
          hasLocal: hasLocal
        });
      }
    }
    return out;
  }

  function clearKeepAlive() {
    if (keepAliveTimer !== null) {
      clearInterval(keepAliveTimer);
      keepAliveTimer = null;
    }
  }

  function startKeepAlive(token) {
    clearKeepAlive();
    if (!isSupported()) return;
    var ua = '';
    try { ua = String((root && root.navigator && root.navigator.userAgent) || ''); } catch (e) {}
    var isDesktopChromium = /Chrome|Chromium|Edg\//i.test(ua) && !/Android|iPhone|iPad|Mobile/i.test(ua);
    keepAliveTimer = setInterval(function () {
      if (token !== playToken || !playing || !isSupported()) {
        clearKeepAlive();
        return;
      }
      try {
        var synth = root.speechSynthesis;
        if (synth && synth.speaking) {
          if (isDesktopChromium && typeof synth.pause === 'function' && typeof synth.resume === 'function') {
            synth.pause();
            synth.resume();
          } else if (synth.paused && typeof synth.resume === 'function') {
            synth.resume();
          }
        } else {
          clearKeepAlive();
        }
      } catch (e) {
        clearKeepAlive();
      }
    }, KEEPALIVE_INTERVAL_MS);
    if (keepAliveTimer && typeof keepAliveTimer.unref === 'function') keepAliveTimer.unref();
  }

  function clearPendingTimers() {
    if (speakTimer !== null) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }
    if (seqTimer !== null) {
      clearTimeout(seqTimer);
      seqTimer = null;
    }
    clearKeepAlive();
  }

  function stop() {
    playToken++;
    playing = false;
    clearPendingTimers();
    if (isSupported()) {
      try { root.speechSynthesis.cancel(); } catch (e) {}
    }
  }

  function speakInternal(text, opts, token) {
    opts = opts || {};
    var cleanText = stripMarkup(text);
    if (!isSupported() || !cleanText) {
      return Promise.resolve({ ok: false, reason: !cleanText ? 'empty' : 'unsupported' });
    }

    return new Promise(function (resolve) {
      var settled = false;
      function finish(res) {
        if (settled) return;
        settled = true;
        resolve(res);
      }

      speakTimer = setTimeout(function () {
        speakTimer = null;
        if (token !== playToken) {
          finish({ ok: false, cancelled: true });
          return;
        }
        try {
          var u = new root.SpeechSynthesisUtterance(cleanText);
          var accent = opts.accent || getAccent() || DEFAULT_ACCENT;
          var rate = (typeof opts.rate === 'number' && Number.isFinite(opts.rate))
            ? Math.max(0.5, Math.min(1.5, opts.rate))
            : getRate();
          u.lang = accent;
          u.rate = rate;
          if (typeof opts.pitch === 'number' && Number.isFinite(opts.pitch)) {
            u.pitch = Math.max(0.5, Math.min(2, opts.pitch));
          }
          var voice = pickVoice(accent);
          if (voice) {
            try { u.voice = voice; } catch (e) {}
          }
          u.onstart = function () {
            if (token === playToken) {
              startKeepAlive(token);
              if (typeof opts.onStart === 'function') {
                try { opts.onStart(); } catch (e) {}
              }
            }
          };
          u.onend = function () {
            clearKeepAlive();
            if (token === playToken) {
              if (typeof opts.onEnd === 'function') {
                try { opts.onEnd(); } catch (e) {}
              }
              finish({ ok: true });
            } else {
              finish({ ok: false, cancelled: true });
            }
          };
          u.onerror = function (ev) {
            clearKeepAlive();
            var code = (ev && ev.error) || 'speech_error';
            var isCancel = code === 'canceled' || code === 'interrupted' || token !== playToken;
            if (!isCancel && typeof opts.onError === 'function') {
              try { opts.onError(ev); } catch (e) {}
            }
            finish({ ok: false, cancelled: isCancel, reason: code });
          };
          if (root.speechSynthesis.paused && typeof root.speechSynthesis.resume === 'function') {
            root.speechSynthesis.resume();
          }
          startKeepAlive(token);
          root.speechSynthesis.speak(u);
        } catch (err) {
          if (typeof opts.onError === 'function') {
            try { opts.onError(err); } catch (e) {}
          }
          finish({ ok: false, reason: 'exception' });
        }
      }, opts.delayMs != null ? opts.delayMs : 45);
    });
  }

  function speak(text, opts) {
    stop();
    if (!isSupported()) {
      return Promise.resolve({ ok: false, reason: 'unsupported' });
    }
    var token = playToken;
    playing = true;
    return speakInternal(text, opts, token).then(function (res) {
      if (token === playToken) playing = false;
      return res;
    });
  }

  function playSequence(lines, callbacks) {
    stop();
    callbacks = callbacks || {};
    var items = Array.isArray(lines) ? lines : [];
    var token = playToken;
    if (!items.length) {
      if (typeof callbacks.onDone === 'function') {
        try { callbacks.onDone(); } catch (e) {}
      }
      return { stop: stop, promise: Promise.resolve({ ok: true, completed: true }) };
    }

    playing = true;
    var speakerPitchMap = {};
    var pitchPalette = [1.0, 1.12, 0.92, 1.06];
    var speakerCount = 0;

    function resolvePitch(lineObj) {
      if (typeof lineObj.pitch === 'number') return lineObj.pitch;
      if (!lineObj.speaker) return 1.0;
      var sp = String(lineObj.speaker).trim().toLowerCase();
      if (!Object.prototype.hasOwnProperty.call(speakerPitchMap, sp)) {
        speakerPitchMap[sp] = pitchPalette[speakerCount % pitchPalette.length];
        speakerCount++;
      }
      return speakerPitchMap[sp];
    }

    function runIndex(idx) {
      if (token !== playToken) {
        return Promise.resolve({ ok: false, cancelled: true });
      }
      if (idx >= items.length) {
        playing = false;
        if (typeof callbacks.onDone === 'function') {
          try { callbacks.onDone(); } catch (e) {}
        }
        return Promise.resolve({ ok: true, completed: true });
      }

      var raw = items[idx];
      var lineObj = typeof raw === 'string' ? { text: raw } : (raw || { text: '' });
      var cleanText = stripMarkup(lineObj.text || lineObj.en || '');
      var gapMs = typeof lineObj.pauseMs === 'number'
        ? lineObj.pauseMs
        : (typeof callbacks.pauseMs === 'number' ? callbacks.pauseMs : 320);

      if (typeof callbacks.onLineStart === 'function') {
        try { callbacks.onLineStart(idx, raw); } catch (e) {}
      }

      var stepPromise;
      if (lineObj.muted || !cleanText || !isSupported()) {
        // Muted roleplay / shadowing turn: wait long enough for learner to speak aloud
        var wordCount = cleanText ? cleanText.split(/\s+/).length : 3;
        var waitMs = typeof lineObj.mutePauseMs === 'number'
          ? lineObj.mutePauseMs
          : Math.max(1600, Math.min(7000, wordCount * 420));
        stepPromise = new Promise(function (resolve) {
          seqTimer = setTimeout(function () {
            seqTimer = null;
            resolve({ ok: token === playToken, cancelled: token !== playToken });
          }, waitMs);
        });
      } else {
        stepPromise = speakInternal(cleanText, {
          rate: lineObj.rate != null ? lineObj.rate : callbacks.rate,
          accent: lineObj.accent || callbacks.accent,
          pitch: resolvePitch(lineObj),
          delayMs: idx === 0 ? 45 : 20,
          onError: callbacks.onError
        }, token);
      }

      return stepPromise.then(function (res) {
        if (token !== playToken) return { ok: false, cancelled: true };
        if (typeof callbacks.onLineEnd === 'function') {
          try { callbacks.onLineEnd(idx, raw); } catch (e) {}
        }
        if (idx + 1 >= items.length) {
          return runIndex(idx + 1);
        }
        return new Promise(function (resolve) {
          seqTimer = setTimeout(function () {
            seqTimer = null;
            resolve(runIndex(idx + 1));
          }, Math.max(0, gapMs));
        });
      });
    }

    var seqPromise = runIndex(0).then(function (res) {
      if (token === playToken) playing = false;
      return res;
    });

    return {
      stop: stop,
      promise: seqPromise
    };
  }

  function isPlaying() {
    return playing;
  }

  return {
    DEFAULT_RATE: DEFAULT_RATE,
    isSupported: isSupported,
    isPlaying: isPlaying,
    isOffline: isOffline,
    hasLocalVoice: hasLocalVoice,
    hasOfflineEnglishVoice: hasOfflineEnglishVoice,
    getVoiceDiagnostic: getVoiceDiagnostic,
    pickVoice: pickVoice,
    getAvailableAccents: getAvailableAccents,
    onVoicesChanged: onVoicesChanged,
    getRate: getRate,
    setRate: setRate,
    getAccent: getAccent,
    setAccent: setAccent,
    speak: speak,
    stop: stop,
    playSequence: playSequence
  };
});
