/* English Learning App — Offline-First Cloud Account & 2-Way Sync Client (window.EngCloudSync)
 * - Client-side PBKDF2-SHA256 (600,000 iters, NFKC password, SHA-256 email salt -> 32B base64url)
 * - Client-side gzip via CompressionStream / DecompressionStream -> base64
 * - Strictly POST-only /api/* requests (bypasses legacy SW GET caches) with non-JSON resilience & backoff
 * - Single sync leader via Web Locks API (navigator.locks) + BroadcastChannel hint channel
 * - Safe changeSeq / syncedSeq dirty tracking, 409 convergence loop, 422 clock_skew recalibration
 * - 56 KB keepalive visibilitychange flush, deferred apply while lesson/SRS session is active
 * - Full 5-case account ownership matrix protecting shared-PC learners from cross-account merges
 * Works both in the browser (window.EngCloudSync) and in Node.js (module.exports).
 */
(function (root, factory) {
  var api = factory(root || globalThis);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EngCloudSync = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var KDF_VERSION = 'ela-v1';
  var PBKDF2_ITERATIONS = 600000;
  var CLIENT_KEY_BYTES = 32;
  var PAYLOAD_SCHEMA = 3;
  var MAX_COMPRESSED_BYTES = 256 * 1024;
  var MAX_KEEPALIVE_BYTES = 56 * 1024;
  var CONFLICT_BACKOFF_MS = [500, 1500, 4000];
  var PULL_THROTTLE_MS = 5 * 60 * 1000; // 5 minutes between automatic startup/focus pulls
  var DEBOUNCE_PUSH_MS = 4000;
  var STALE_DEVICE_MS = 90 * 24 * 60 * 60 * 1000;
  var LOCK_NAME = 'ela-cloud-sync';
  var HINT_CHANNEL_NAME = 'ela-cloud-sync-hint';

  var COMMON_WEAK_PASSWORDS = {
    '12345678': true, '123456789': true, '1234567890': true, 'password': true,
    'password1': true, 'password123': true, 'qwerty123': true, 'qwertyui': true,
    '11111111': true, '00000000': true, 'abcdefgh': true, 'iloveyou': true,
    'admin123': true, 'welcome1': true, 'letmein1': true, 'abc12345': true
  };

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  var customDeps = {
    db: null,
    fetch: null,
    apiBase: ''
  };

  var clockSamples = [];
  var syncState = 'idle'; // 'idle' | 'syncing' | 'synced' | 'offline' | 'error' | 'session_expired' | 'conflict'
  var lastError = '';
  var needsReauth = false;
  var sessionBusy = false;
  var pendingRemoteApply = null; // { rev, envelope, updatedAt }
  var pendingLoginContext = null; // { user, rev, updatedAt, decisionType, localOwnerId, localOwnerEmail }
  var lastPullAttemptAt = 0;
  var backoffUntil = 0;
  var consecutiveFailures = 0;
  var syncInFlight = false;
  var debounceTimer = null;
  var statusListeners = [];
  var hintChannel = null;
  var initialized = false;
  var unsubscribeDbLocalChange = null;

  function getDb() {
    if (customDeps.db) return customDeps.db;
    return (root && (root.EngDB || root.VocabDB)) || null;
  }

  function getFetch() {
    if (typeof customDeps.fetch === 'function') return customDeps.fetch;
    if (root && typeof root.fetch === 'function') return root.fetch.bind(root);
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function getCrypto() {
    if (root && root.crypto && root.crypto.subtle) return root.crypto;
    if (typeof crypto !== 'undefined' && crypto && crypto.subtle) return crypto;
    return null;
  }

  function isOnline() {
    try {
      if (root && root.navigator && root.navigator.onLine === false) return false;
    } catch (e) {}
    return true;
  }

  function getClientBuild() {
    try {
      if (root && root.EngData && typeof root.EngData.getBuildId === 'function') {
        return String(root.EngData.getBuildId() || '').slice(0, 64);
      }
      var doc = root && root.document;
      var el = doc && doc.documentElement;
      if (el && typeof el.getAttribute === 'function') {
        return String(el.getAttribute('data-build') || '').slice(0, 64);
      }
    } catch (e) {}
    return '';
  }

  function utf8Encode(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(String(str == null ? '' : str));
    }
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(String(str == null ? '' : str), 'utf8'));
    }
    var s = unescape(encodeURIComponent(String(str == null ? '' : str)));
    var arr = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i);
    return arr;
  }

  function utf8Decode(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('utf8');
    }
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(bin));
  }

  function uint8ToBase64(bytes) {
    var u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (typeof Buffer !== 'undefined' && typeof btoa !== 'function') {
      return Buffer.from(u8).toString('base64');
    }
    var CHUNK = 8192;
    var parts = [];
    for (var i = 0; i < u8.length; i += CHUNK) {
      var slice = u8.subarray(i, Math.min(u8.length, i + CHUNK));
      var bin = '';
      for (var j = 0; j < slice.length; j++) {
        bin += String.fromCharCode(slice[j]);
      }
      parts.push(bin);
    }
    return btoa(parts.join(''));
  }

  function base64ToUint8(b64) {
    if (typeof b64 !== 'string') throw new Error('Base64 đầu vào không hợp lệ.');
    var clean = b64.replace(/\s+/g, '');
    if (typeof Buffer !== 'undefined' && typeof atob !== 'function') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    var bin = atob(clean);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  function uint8ToBase64Url(bytes) {
    return uint8ToBase64(bytes)
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/g, '');
  }

  function isCompressionSupported() {
    var CS = (root && root.CompressionStream) || (typeof CompressionStream !== 'undefined' ? CompressionStream : null);
    var DS = (root && root.DecompressionStream) || (typeof DecompressionStream !== 'undefined' ? DecompressionStream : null);
    return typeof CS === 'function' && typeof DS === 'function';
  }

  function isWebCryptoSupported() {
    var c = getCrypto();
    return !!(c && c.subtle && typeof c.subtle.digest === 'function' && typeof c.subtle.importKey === 'function' && typeof c.subtle.deriveBits === 'function');
  }

  function isSupported() {
    return isWebCryptoSupported() && isCompressionSupported() && !!getFetch();
  }

  function validateEmail(email) {
    var clean = String(email == null ? '' : email).trim().toLowerCase();
    if (!clean || clean.length > 200 || !EMAIL_RE.test(clean)) {
      return { ok: false, email: '', error: 'Email không hợp lệ. Vui lòng nhập đúng định dạng email (dùng làm tên đăng nhập).' };
    }
    return { ok: true, email: clean, error: '' };
  }

  function validatePassword(password) {
    var raw = String(password == null ? '' : password);
    var norm = typeof raw.normalize === 'function' ? raw.normalize('NFKC') : raw;
    if (norm.length < 8) {
      return { ok: false, error: 'Mật khẩu cần tối thiểu 8 ký tự.' };
    }
    if (norm.length > 256) {
      return { ok: false, error: 'Mật khẩu quá dài (tối đa 256 ký tự).' };
    }
    if (Object.prototype.hasOwnProperty.call(COMMON_WEAK_PASSWORDS, norm.toLowerCase())) {
      return { ok: false, error: 'Mật khẩu này quá phổ biến và dễ đoán. Hãy chọn mật khẩu khác mạnh hơn.' };
    }
    return { ok: true, error: '' };
  }

  /* ==========================================================================
   * 1. Client-Side PBKDF2-SHA256 (600,000 iterations, Bitwarden pattern)
   * ========================================================================== */
  function deriveClientKey(email, password) {
    var cryptoApi = getCrypto();
    if (!cryptoApi || !cryptoApi.subtle) {
      return Promise.reject(new Error('Trình duyệt không hỗ trợ WebCrypto (HTTPS) để bảo vệ mật khẩu.'));
    }
    var emailNorm = String(email == null ? '' : email).trim().toLowerCase();
    var pwStr = String(password == null ? '' : password);
    var pwNorm = typeof pwStr.normalize === 'function' ? pwStr.normalize('NFKC') : pwStr;
    if (!emailNorm || !pwNorm) {
      return Promise.reject(new Error('Thiếu email hoặc mật khẩu.'));
    }

    var saltInput = utf8Encode(KDF_VERSION + '|' + emailNorm);
    var pwBytes = utf8Encode(pwNorm);

    return cryptoApi.subtle.digest('SHA-256', saltInput)
      .then(function (saltBuf) {
        return cryptoApi.subtle.importKey(
          'raw',
          pwBytes,
          { name: 'PBKDF2' },
          false,
          ['deriveBits']
        ).then(function (baseKey) {
          return cryptoApi.subtle.deriveBits(
            {
              name: 'PBKDF2',
              hash: 'SHA-256',
              salt: new Uint8Array(saltBuf),
              iterations: PBKDF2_ITERATIONS
            },
            baseKey,
            CLIENT_KEY_BYTES * 8
          );
        });
      })
      .then(function (bits) {
        return uint8ToBase64Url(new Uint8Array(bits));
      });
  }

  /* ==========================================================================
   * 2. Client-Side Gzip Compression / Decompression (CompressionStream)
   * ========================================================================== */
  function readStreamToUint8(readable) {
    var reader = readable.getReader();
    var chunks = [];
    var totalLen = 0;
    function pump() {
      return reader.read().then(function (res) {
        if (res.done) {
          var merged = new Uint8Array(totalLen);
          var offset = 0;
          for (var i = 0; i < chunks.length; i++) {
            merged.set(chunks[i], offset);
            offset += chunks[i].length;
          }
          return merged;
        }
        var part = res.value instanceof Uint8Array ? res.value : new Uint8Array(res.value);
        chunks.push(part);
        totalLen += part.length;
        return pump();
      });
    }
    return pump();
  }

  function compressBytesGzip(bytes) {
    var CS = (root && root.CompressionStream) || (typeof CompressionStream !== 'undefined' ? CompressionStream : null);
    if (typeof CS !== 'function') {
      var err = new Error('Trình duyệt hiện tại chưa hỗ trợ nén dữ liệu gzip (CompressionStream). Hãy cập nhật trình duyệt hoặc dùng Sao lưu JSON.');
      err.code = 'compression_unsupported';
      return Promise.reject(err);
    }
    var stream = new CS('gzip');
    var writer = stream.writable.getWriter();
    var writeP = writer.write(bytes).then(function () { return writer.close(); });
    return Promise.all([readStreamToUint8(stream.readable), writeP]).then(function (pair) {
      return pair[0];
    });
  }

  function decompressBytesGzip(bytes) {
    var DS = (root && root.DecompressionStream) || (typeof DecompressionStream !== 'undefined' ? DecompressionStream : null);
    if (typeof DS !== 'function') {
      var err = new Error('Trình duyệt hiện tại chưa hỗ trợ giải nén gzip (DecompressionStream).');
      err.code = 'compression_unsupported';
      return Promise.reject(err);
    }
    if (!bytes || bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      var bad = new Error('Dữ liệu đồng bộ không đúng định dạng gzip.');
      bad.code = 'invalid_gzip';
      return Promise.reject(bad);
    }
    var stream = new DS('gzip');
    var writer = stream.writable.getWriter();
    var writeP = writer.write(bytes).then(function () { return writer.close(); });
    return Promise.all([readStreamToUint8(stream.readable), writeP]).then(function (pair) {
      return pair[0];
    });
  }

  function compressJsonToBase64(obj) {
    var jsonStr;
    try {
      jsonStr = JSON.stringify(obj);
    } catch (e) {
      return Promise.reject(new Error('Không thể mã hoá gói đồng bộ JSON.'));
    }
    var rawBytes = utf8Encode(jsonStr);
    return compressBytesGzip(rawBytes).then(function (gzBytes) {
      if (gzBytes.length > MAX_COMPRESSED_BYTES) {
        var err = new Error('Dữ liệu đồng bộ vượt quá giới hạn 256 KB sau khi nén.');
        err.code = 'payload_too_large';
        throw err;
      }
      return {
        payloadBase64: uint8ToBase64(gzBytes),
        compressedBytes: gzBytes.length,
        rawBytes: rawBytes.length
      };
    });
  }

  function safeParseJson(text) {
    return JSON.parse(text, function (key, value) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        throw new Error('Forbidden prototype key in sync payload');
      }
      return value;
    });
  }

  function decompressBase64ToJson(b64) {
    if (!b64 || typeof b64 !== 'string') {
      return Promise.resolve(null);
    }
    var bytes;
    try {
      bytes = base64ToUint8(b64);
    } catch (e) {
      return Promise.reject(new Error('Không thể giải mã base64 gói đồng bộ.'));
    }
    return decompressBytesGzip(bytes).then(function (plainBytes) {
      var text = utf8Decode(plainBytes);
      return safeParseJson(text);
    });
  }

  /* ==========================================================================
   * 3. Clock Offset Median-of-3 & Resilient POST-Only API Client
   * ========================================================================== */
  function recordServerClock(serverNow, forceReset) {
    var sn = Number(serverNow);
    if (!Number.isFinite(sn) || sn <= 0) return;
    var sample = Math.round(sn - Date.now());
    if (forceReset) {
      clockSamples = [sample];
    } else {
      clockSamples.push(sample);
      if (clockSamples.length > 3) clockSamples.shift();
    }
    var sorted = clockSamples.slice().sort(function (a, b) { return a - b; });
    var median = sorted[Math.floor(sorted.length / 2)];
    var DB = getDb();
    if (DB && typeof DB.setSyncMeta === 'function') {
      DB.setSyncMeta({ clockOffset: median });
    }
    return median;
  }

  function noteBackoffFailure() {
    consecutiveFailures = Math.min(6, consecutiveFailures + 1);
    var delayMs = Math.min(300000, 5000 * Math.pow(2, consecutiveFailures - 1));
    backoffUntil = Date.now() + delayMs;
  }

  function resetBackoff() {
    consecutiveFailures = 0;
    backoffUntil = 0;
  }

  function apiPost(endpoint, payload, opts) {
    opts = opts || {};
    var fetchFn = getFetch();
    if (!fetchFn) {
      return Promise.resolve({ ok: false, status: 0, networkError: true, error: 'Trình duyệt không hỗ trợ fetch.' });
    }
    if (!isOnline() && !opts.ignoreOffline) {
      setSyncState('offline', '');
      return Promise.resolve({ ok: false, status: 0, offline: true, error: 'Đang ngoại tuyến. Tiến độ vẫn được lưu an toàn trên máy.' });
    }

    var url = (customDeps.apiBase || '') + endpoint;
    var bodyStr = JSON.stringify(payload || {});
    var reqInit = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: bodyStr
    };
    if (opts.keepalive) reqInit.keepalive = true;

    return fetchFn(url, reqInit)
      .then(function (res) {
        var status = res ? (res.status || 0) : 0;
        return res.text().then(function (rawText) {
          var data = null;
          var isJson = false;
          if (rawText) {
            try {
              data = safeParseJson(rawText);
              isJson = data !== null && typeof data === 'object';
            } catch (e) {
              isJson = false;
            }
          }

          if (isJson && data.serverNow !== undefined) {
            recordServerClock(data.serverNow, status === 422);
          }

          if (!isJson) {
            // Resilient to Cloudflare 1027 / 1102 / 502 / 503 non-JSON HTML error pages
            noteBackoffFailure();
            return {
              ok: false,
              status: status,
              nonJson: true,
              error: 'Dịch vụ đồng bộ tạm bận (' + (status || 'HTML') + '). Tiến độ vẫn được lưu an toàn offline trên máy.'
            };
          }

          if (status >= 500) {
            noteBackoffFailure();
          } else if (status >= 200 && status < 300) {
            resetBackoff();
          }

          return {
            ok: !!(res.ok && status >= 200 && status < 300),
            status: status,
            data: data,
            error: (data && (data.message || data.error)) || ''
          };
        });
      })
      .catch(function () {
        noteBackoffFailure();
        return {
          ok: false,
          status: 0,
          networkError: true,
          error: 'Không thể kết nối máy chủ đồng bộ. Tiến độ vẫn được lưu an toàn trên máy.'
        };
      });
  }

  /* ==========================================================================
   * 4. Status Subscription, Web Locks Single Leader & BroadcastChannel
   * ========================================================================== */
  function getStatus() {
    var DB = getDb();
    var meta = (DB && typeof DB.getSyncMeta === 'function') ? DB.getSyncMeta() : {};
    var changeSeq = Number(meta.changeSeq) || 0;
    var syncedSeq = Number(meta.syncedSeq) || 0;
    var dirty = changeSeq > syncedSeq;
    var authenticated = !!(meta.ownerUserId && !needsReauth);
    return {
      state: syncState,
      authenticated: authenticated,
      hasLocalOwner: !!meta.ownerUserId,
      ownerUserId: meta.ownerUserId || null,
      email: meta.email || '',
      displayName: meta.displayName || '',
      lastRev: Number(meta.lastRev) || 0,
      lastSyncedAt: meta.lastSyncedAt || null,
      dirty: dirty,
      pendingChanges: Math.max(0, changeSeq - syncedSeq),
      needsReauth: needsReauth,
      sessionBusy: sessionBusy,
      hasPendingRemoteApply: !!pendingRemoteApply,
      hasPendingLoginDecision: !!pendingLoginContext,
      clockOffset: Number(meta.clockOffset) || 0,
      lastError: lastError,
      online: isOnline(),
      supported: isSupported()
    };
  }

  function emitStatus() {
    var snap = getStatus();
    for (var i = 0; i < statusListeners.length; i++) {
      try { statusListeners[i](snap); } catch (e) {}
    }
  }

  function setSyncState(nextState, errMsg) {
    syncState = nextState;
    if (errMsg !== undefined) lastError = errMsg || '';
    emitStatus();
  }

  function onStatusChange(cb) {
    if (typeof cb === 'function' && statusListeners.indexOf(cb) === -1) {
      statusListeners.push(cb);
    }
    return function unsubscribe() {
      var idx = statusListeners.indexOf(cb);
      if (idx !== -1) statusListeners.splice(idx, 1);
    };
  }

  function setupHintChannel() {
    if (hintChannel) return;
    try {
      var BC = (root && root.BroadcastChannel) || (typeof BroadcastChannel !== 'undefined' ? BroadcastChannel : null);
      if (typeof BC === 'function') {
        hintChannel = new BC(HINT_CHANNEL_NAME);
        hintChannel.onmessage = function (ev) {
          var msg = ev && ev.data;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'sync-hint') {
            scheduleDebouncedSync(1200);
          } else if (msg.type === 'synced') {
            emitStatus();
          }
        };
        if (typeof hintChannel.unref === 'function') hintChannel.unref();
      }
    } catch (e) {
      hintChannel = null;
    }
  }

  function postHint(msg) {
    if (!hintChannel) return;
    try { hintChannel.postMessage(msg); } catch (e) {}
  }

  function withSyncLeader(fn) {
    var nav = root && root.navigator;
    if (nav && nav.locks && typeof nav.locks.request === 'function') {
      return nav.locks.request(LOCK_NAME, { ifAvailable: true }, function (lock) {
        if (!lock) {
          postHint({ type: 'sync-hint', at: Date.now() });
          return Promise.resolve({ ok: true, skipped: true, reason: 'other_tab_leader' });
        }
        return Promise.resolve().then(fn);
      }).catch(function () {
        // Fallback to in-tab mutex if Web Locks throws in restricted context
        return runWithInTabMutex(fn);
      });
    }
    return runWithInTabMutex(fn);
  }

  function runWithInTabMutex(fn) {
    if (syncInFlight) {
      return Promise.resolve({ ok: true, skipped: true, reason: 'in_flight' });
    }
    syncInFlight = true;
    return Promise.resolve()
      .then(fn)
      .then(function (res) {
        syncInFlight = false;
        return res;
      }, function (err) {
        syncInFlight = false;
        throw err;
      });
  }

  function scheduleDebouncedSync(delayMs) {
    var DB = getDb();
    if (!DB) return;
    var meta = DB.getSyncMeta();
    if (!meta.ownerUserId || needsReauth) return;
    if (debounceTimer !== null) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(function () {
      debounceTimer = null;
      var curMeta = DB.getSyncMeta();
      if (curMeta.ownerUserId && !needsReauth && (curMeta.changeSeq > curMeta.syncedSeq)) {
        syncNow({ reason: 'debounced' });
      }
    }, typeof delayMs === 'number' ? delayMs : DEBOUNCE_PUSH_MS);
    if (debounceTimer && typeof debounceTimer.unref === 'function') debounceTimer.unref();
  }

  /* ==========================================================================
   * 5. Pull, Deferred Apply, Push with 409 Convergence Loop & 422 Skew Retry
   * ========================================================================== */
  function sleep(ms) {
    return new Promise(function (resolve) {
      setTimeout(resolve, ms);
    });
  }

  function applyRemoteEnvelopeNow(envelope, remoteRev, updatedAt, opts) {
    var DB = getDb();
    if (!DB || typeof DB.mergeRemoteSyncEnvelope !== 'function') {
      return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });
    }
    var mergeRes = DB.mergeRemoteSyncEnvelope(envelope, opts);
    if (!mergeRes || !mergeRes.ok) {
      return Promise.resolve({ ok: false, error: (mergeRes && mergeRes.error) || 'Không thể gộp dữ liệu đám mây.' });
    }
    var waitP = mergeRes.persisted ? Promise.resolve(mergeRes.persisted) : Promise.resolve();
    return waitP.then(function () {
      DB.setSyncMeta({
        lastRev: Math.max(0, Number(remoteRev) || 0),
        lastSyncedAt: updatedAt || new Date().toISOString()
      });
      return mergeRes;
    });
  }

  function applyOrDeferRemoteEnvelope(envelope, remoteRev, updatedAt, opts) {
    if (sessionBusy && !(opts && opts.ignoreSessionBusy)) {
      pendingRemoteApply = {
        rev: remoteRev,
        envelope: envelope,
        updatedAt: updatedAt,
        opts: opts || {}
      };
      emitStatus();
      return Promise.resolve({ ok: true, deferred: true, changedLocal: false, differsFromRemote: false });
    }
    return applyRemoteEnvelopeNow(envelope, remoteRev, updatedAt, opts);
  }

  function setSessionBusy(busy) {
    var next = !!busy;
    if (sessionBusy === next) return Promise.resolve({ ok: true, appliedDeferred: false });
    sessionBusy = next;
    emitStatus();
    if (!sessionBusy && pendingRemoteApply) {
      var queued = pendingRemoteApply;
      pendingRemoteApply = null;
      return applyRemoteEnvelopeNow(queued.envelope, queued.rev, queued.updatedAt, queued.opts)
        .then(function (mergeRes) {
          emitStatus();
          if (mergeRes && mergeRes.ok && mergeRes.differsFromRemote) {
            scheduleDebouncedSync(500);
          }
          return { ok: !!(mergeRes && mergeRes.ok), appliedDeferred: true, merge: mergeRes };
        });
    }
    return Promise.resolve({ ok: true, appliedDeferred: false });
  }

  function isStaleDevice(meta) {
    if (!meta || !meta.lastSyncedAt) return false;
    var ts = Date.parse(meta.lastSyncedAt);
    if (Number.isNaN(ts)) return false;
    return (Date.now() - ts) > STALE_DEVICE_MS;
  }

  function pullInternal(opts) {
    opts = opts || {};
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });
    var meta = DB.getSyncMeta();
    if (!meta.ownerUserId) {
      return Promise.resolve({ ok: false, skipped: true, reason: 'guest' });
    }

    var body = opts.full ? {} : { sinceRev: Number(meta.lastRev) || 0 };
    return apiPost('/api/sync/pull', body).then(function (res) {
      if (res.status === 401) {
        needsReauth = true;
        setSyncState('session_expired', 'Phiên đăng nhập đã hết hạn hoặc bị thu hồi. Hãy đăng nhập lại để đồng bộ.');
        return { ok: false, status: 401, needsReauth: true, error: lastError };
      }
      if (!res.ok) {
        return { ok: false, status: res.status, error: res.error || 'Không thể tải dữ liệu đám mây.' };
      }
      var data = res.data || {};
      var serverRev = Number(data.rev) || 0;
      if (data.unchanged) {
        DB.setSyncMeta({ lastRev: serverRev, lastSyncedAt: data.updatedAt || new Date().toISOString() });
        return { ok: true, unchanged: true, rev: serverRev, differsFromRemote: false };
      }
      if (!data.payloadBase64) {
        // Empty snapshot on server (rev === 0)
        DB.setSyncMeta({ lastRev: serverRev });
        return {
          ok: true,
          emptyServer: true,
          rev: serverRev,
          differsFromRemote: DB.hasMeaningfulLocalProgress()
        };
      }
      return decompressBase64ToJson(data.payloadBase64).then(function (remoteEnv) {
        var serverWins = !!(opts.serverWins || isStaleDevice(meta));
        return applyOrDeferRemoteEnvelope(remoteEnv, serverRev, data.updatedAt, {
          serverWins: serverWins,
          ignoreSessionBusy: !!opts.ignoreSessionBusy
        }).then(function (mergeRes) {
          if (!mergeRes.ok) return mergeRes;
          return {
            ok: true,
            rev: serverRev,
            deferred: !!mergeRes.deferred,
            changedLocal: !!mergeRes.changedLocal,
            differsFromRemote: !!mergeRes.differsFromRemote,
            staleRebaseline: serverWins
          };
        });
      });
    });
  }

  function pushWithConvergence(opts) {
    opts = opts || {};
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var maxConflicts = CONFLICT_BACKOFF_MS.length;
    var skewRetried = false;

    function attemptPush(conflictRound, clampHlcTo) {
      var meta = DB.getSyncMeta();
      if (!meta.ownerUserId) {
        return Promise.resolve({ ok: false, skipped: true, reason: 'guest' });
      }
      // Capture changeSeq BEFORE building & encoding the snapshot (never blind dirty=false!)
      var seqAtSnapshot = Number(meta.changeSeq) || 0;
      var baseRev = Number(meta.lastRev) || 0;
      var envelope = DB.buildCompactSyncEnvelope();
      var maxHlc = envelope.maxHlc || 0;
      if (typeof clampHlcTo === 'number' && maxHlc > clampHlcTo) {
        maxHlc = clampHlcTo;
        envelope.maxHlc = clampHlcTo;
      }

      return compressJsonToBase64(envelope).then(function (packed) {
        return apiPost('/api/sync/push', {
          baseRev: baseRev,
          payloadBase64: packed.payloadBase64,
          payloadSchema: PAYLOAD_SCHEMA,
          clientBuild: getClientBuild(),
          maxHlc: maxHlc
        }).then(function (res) {
          if (res.ok) {
            var nextRev = (res.data && typeof res.data.rev === 'number') ? res.data.rev : (baseRev + 1);
            var syncedAt = (res.data && res.data.updatedAt) || new Date().toISOString();
            var latestMeta = DB.getSyncMeta();
            DB.setSyncMeta({
              lastRev: nextRev,
              syncedSeq: Math.max(Number(latestMeta.syncedSeq) || 0, seqAtSnapshot),
              lastSyncedAt: syncedAt
            });
            postHint({ type: 'synced', rev: nextRev });
            return {
              ok: true,
              rev: nextRev,
              pushed: true,
              compressedBytes: packed.compressedBytes,
              stillDirty: (Number(DB.getSyncMeta().changeSeq) || 0) > seqAtSnapshot
            };
          }

          if (res.status === 401) {
            needsReauth = true;
            setSyncState('session_expired', 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại để tiếp tục đồng bộ.');
            return { ok: false, status: 401, needsReauth: true, error: lastError };
          }

          // 422 clock_skew: recalibrate clockOffset & retry once
          if (res.status === 422 && res.data && res.data.error === 'clock_skew' && !skewRetried) {
            skewRetried = true;
            var srvNow = Number(res.data.serverNow) || Date.now();
            recordServerClock(srvNow, true);
            DB.setSyncMeta({ lastHlc: Math.min(Number(DB.getSyncMeta().lastHlc) || 0, srvNow) });
            return attemptPush(conflictRound, srvNow);
          }

          // 409 Conflict: merge returned server snapshot & retry up to 3 times with jittered backoff
          if (res.status === 409 && res.data) {
            var conflictRev = Number(res.data.rev) || baseRev;
            var conflictPayload = res.data.payloadBase64 || '';
            var conflictUpdatedAt = res.data.updatedAt || new Date().toISOString();

            var mergeStep = conflictPayload
              ? decompressBase64ToJson(conflictPayload).then(function (remoteEnv) {
                  return applyRemoteEnvelopeNow(remoteEnv, conflictRev, conflictUpdatedAt, {});
                })
              : Promise.resolve({ ok: true, changedLocal: false, differsFromRemote: true }).then(function (r) {
                  DB.setSyncMeta({ lastRev: conflictRev });
                  return r;
                });

            return mergeStep.then(function (mergeRes) {
              if (!mergeRes || !mergeRes.ok) {
                return { ok: false, status: 409, error: (mergeRes && mergeRes.error) || 'Không thể gộp dữ liệu khi xung đột 409.' };
              }
              if (!mergeRes.differsFromRemote) {
                // Converged cleanly: merged state equals server state, no need to push again!
                var curMeta = DB.getSyncMeta();
                DB.setSyncMeta({
                  lastRev: conflictRev,
                  syncedSeq: Math.max(Number(curMeta.syncedSeq) || 0, seqAtSnapshot),
                  lastSyncedAt: conflictUpdatedAt
                });
                postHint({ type: 'synced', rev: conflictRev });
                return { ok: true, rev: conflictRev, convergedWithoutPush: true };
              }
              if (conflictRound >= maxConflicts) {
                return { ok: false, status: 409, code: 'conflict_max_retries', error: 'Xung đột đồng bộ liên tiếp. Sẽ tự thử lại sau ít phút.' };
              }
              var baseDelay = CONFLICT_BACKOFF_MS[conflictRound] || 4000;
              var jittered = opts.noDelay ? 0 : Math.round(baseDelay * (0.8 + Math.random() * 0.4));
              return sleep(jittered).then(function () {
                return attemptPush(conflictRound + 1, clampHlcTo);
              });
            });
          }

          return {
            ok: false,
            status: res.status,
            error: res.error || 'Không thể đẩy dữ liệu lên đám mây.'
          };
        });
      });
    }

    return attemptPush(0, null);
  }

  function syncNow(opts) {
    opts = opts || {};
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    return Promise.resolve(DB.ready).then(function () {
      var meta = DB.getSyncMeta();
      if (!meta.ownerUserId) {
        return { ok: false, skipped: true, reason: 'guest' };
      }
      if (needsReauth && !opts.ignoreReauth) {
        return { ok: false, needsReauth: true, error: 'Phiên đăng nhập đã hết hạn.' };
      }
      if (!opts.force && backoffUntil > Date.now()) {
        return { ok: false, skipped: true, reason: 'backoff' };
      }
      if (!isOnline()) {
        setSyncState('offline', '');
        return { ok: false, offline: true, error: 'Đang ngoại tuyến.' };
      }

      return withSyncLeader(function () {
        setSyncState('syncing', '');
        var metaNow = DB.getSyncMeta();
        var dirtyBefore = (Number(metaNow.changeSeq) || 0) > (Number(metaNow.syncedSeq) || 0);

        // Step 1: Pull remote changes first (unless caller explicitly requests push-only)
        var pullStep = opts.skipPull
          ? Promise.resolve({ ok: true, unchanged: true, differsFromRemote: dirtyBefore })
          : pullInternal({ full: !!opts.full, ignoreSessionBusy: !!opts.ignoreSessionBusy });

        return pullStep.then(function (pullRes) {
          if (!pullRes || !pullRes.ok) {
            if (pullRes && pullRes.needsReauth) return pullRes;
            setSyncState('error', (pullRes && pullRes.error) || 'Lỗi đồng bộ.');
            return pullRes;
          }
          if (pullRes.deferred) {
            setSyncState('synced', '');
            return pullRes;
          }

          var curMeta = DB.getSyncMeta();
          var isDirtyNow = (Number(curMeta.changeSeq) || 0) > (Number(curMeta.syncedSeq) || 0);
          var shouldPush = !!(opts.forcePush || isDirtyNow || pullRes.differsFromRemote);

          if (!shouldPush) {
            setSyncState('synced', '');
            return { ok: true, rev: curMeta.lastRev, pulled: true, pushed: false };
          }

          return pushWithConvergence(opts).then(function (pushRes) {
            if (!pushRes || !pushRes.ok) {
              if (pushRes && pushRes.needsReauth) return pushRes;
              setSyncState(pushRes && pushRes.status === 409 ? 'conflict' : 'error', (pushRes && pushRes.error) || 'Lỗi đồng bộ.');
              return pushRes;
            }
            setSyncState('synced', '');
            return {
              ok: true,
              rev: pushRes.rev,
              pulled: !opts.skipPull,
              pushed: !!pushRes.pushed,
              convergedWithoutPush: !!pushRes.convergedWithoutPush
            };
          });
        });
      });
    });
  }

  function pullOnStartup(opts) {
    opts = opts || {};
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, skipped: true });
    return Promise.resolve(DB.ready).then(function () {
      var meta = DB.getSyncMeta();
      // NEVER call /api/auth/me or /api/sync/pull for guests on page navigation (Opus 2.6)
      if (!meta.ownerUserId || needsReauth) {
        return { ok: true, skipped: true, reason: meta.ownerUserId ? 'needs_reauth' : 'guest' };
      }
      var now = Date.now();
      var dirty = (Number(meta.changeSeq) || 0) > (Number(meta.syncedSeq) || 0);
      if (!opts.force && !dirty && (now - lastPullAttemptAt) < PULL_THROTTLE_MS) {
        return { ok: true, skipped: true, reason: 'throttled' };
      }
      lastPullAttemptAt = now;
      return syncNow({ reason: 'startup' });
    });
  }

  /* ==========================================================================
   * 6. Unload Safety: visibilitychange === 'hidden' keepalive flush (<= 56 KB)
   * ========================================================================== */
  function flushOnHidden() {
    var DB = getDb();
    if (!DB || sessionBusy || needsReauth || !isOnline()) return Promise.resolve(false);
    var meta = DB.getSyncMeta();
    if (!meta.ownerUserId) return Promise.resolve(false);
    var seqAtSnapshot = Number(meta.changeSeq) || 0;
    if (seqAtSnapshot <= (Number(meta.syncedSeq) || 0)) return Promise.resolve(false);

    var baseRev = Number(meta.lastRev) || 0;
    var envelope = DB.buildCompactSyncEnvelope();
    return compressJsonToBase64(envelope).then(function (packed) {
      var payloadObj = {
        baseRev: baseRev,
        payloadBase64: packed.payloadBase64,
        payloadSchema: PAYLOAD_SCHEMA,
        clientBuild: getClientBuild(),
        maxHlc: envelope.maxHlc || 0
      };
      var bodyBytes = utf8Encode(JSON.stringify(payloadObj)).length;
      if (bodyBytes > MAX_KEEPALIVE_BYTES) {
        // Leave changeSeq > syncedSeq so next launch pushes normally without hitting browser 64 KB cap
        return false;
      }
      return apiPost('/api/sync/push', payloadObj, { keepalive: true }).then(function (res) {
        if (res && res.ok) {
          var nextRev = (res.data && typeof res.data.rev === 'number') ? res.data.rev : (baseRev + 1);
          var latest = DB.getSyncMeta();
          DB.setSyncMeta({
            lastRev: nextRev,
            syncedSeq: Math.max(Number(latest.syncedSeq) || 0, seqAtSnapshot),
            lastSyncedAt: (res.data && res.data.updatedAt) || new Date().toISOString()
          });
          return true;
        }
        return false;
      });
    }).catch(function () {
      return false;
    });
  }

  /* ==========================================================================
   * 7. Auth & 5-Case Opus Account Ownership Matrix
   * ========================================================================== */
  function register(emailOrParams, password, displayName, opts) {
    var params = (emailOrParams && typeof emailOrParams === 'object')
      ? emailOrParams
      : Object.assign({ email: emailOrParams, password: password, displayName: displayName }, opts || {});
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var emailChk = validateEmail(params.email);
    if (!emailChk.ok) return Promise.resolve({ ok: false, error: emailChk.error });
    var pwChk = validatePassword(params.password);
    if (!pwChk.ok) return Promise.resolve({ ok: false, error: pwChk.error });

    return Promise.resolve(DB.ready).then(function () {
      var meta = DB.getSyncMeta();
      if (meta.ownerUserId && params.localStrategy !== 'wipe_and_adopt') {
        return {
          ok: false,
          needsDecision: true,
          decisionType: 'foreign_owner',
          localOwnerId: meta.ownerUserId,
          localOwnerEmail: meta.email || '',
          hasUnsyncedLocal: (Number(meta.changeSeq) || 0) > (Number(meta.syncedSeq) || 0),
          error: 'Thiết bị này đang chứa dữ liệu của tài khoản khác. Hãy xuất sao lưu trước rồi xác nhận xoá dữ liệu máy này để tạo tài khoản mới.'
        };
      }

      var displayName = String(params.displayName || DB.getProfile().name || '').trim().slice(0, 120);
      return deriveClientKey(emailChk.email, params.password).then(function (clientKey) {
        return apiPost('/api/auth/register', {
          email: emailChk.email,
          clientKey: clientKey,
          displayName: displayName,
          kdfVersion: KDF_VERSION
        }).then(function (res) {
          if (!res.ok) {
            return {
              ok: false,
              status: res.status,
              code: (res.data && res.data.error) || 'register_failed',
              error: mapAuthError(res)
            };
          }
          var data = res.data || {};
          var user = data.user || { id: data.userId, email: emailChk.email, displayName: displayName };
          needsReauth = false;
          pendingLoginContext = null;

          var prepP = (params.localStrategy === 'wipe_and_adopt' || params.localStrategy === 'cloud_only')
            ? DB.wipeLocalForAccountSwitch({ ownerUserId: user.id, email: user.email, displayName: user.displayName || displayName })
            : Promise.resolve({ ok: true }).then(function () {
                DB.setSyncMeta({
                  ownerUserId: user.id,
                  email: user.email,
                  displayName: user.displayName || displayName,
                  lastRev: Number(data.rev) || 0
                });
                if (displayName && !DB.getProfile().name) {
                  DB.updateProfile({ name: displayName });
                }
                return { ok: true };
              });

          return prepP.then(function () {
            var shouldUploadInitial = params.localStrategy !== 'cloud_only' &&
              params.localStrategy !== 'wipe_and_adopt' &&
              DB.hasMeaningfulLocalProgress();
            var initialPushP = shouldUploadInitial
              ? syncNow({ skipPull: true, forcePush: true, force: true })
              : Promise.resolve({ ok: true, rev: 0 });
            return initialPushP.then(function () {
              emitStatus();
              return {
                ok: true,
                user: user,
                rev: DB.getSyncMeta().lastRev,
                recoveryCode: data.recoveryCode || ''
              };
            });
          });
        });
      });
    });
  }

  function applyPostLoginOwnership(user, serverRev, updatedAt, localStrategy) {
    var DB = getDb();
    var meta = DB.getSyncMeta();
    var localOwner = meta.ownerUserId;
    var meaningful = DB.hasMeaningfulLocalProgress();
    var dirty = (Number(meta.changeSeq) || 0) > (Number(meta.syncedSeq) || 0);
    var serverHasData = (Number(serverRev) || 0) > 0;

    // Case 4: Owned by another user B -> NEVER merge!
    if (localOwner && localOwner !== user.id) {
      if (localStrategy !== 'wipe_and_adopt') {
        pendingLoginContext = {
          user: user,
          rev: serverRev,
          updatedAt: updatedAt,
          decisionType: 'foreign_owner',
          localOwnerId: localOwner,
          localOwnerEmail: meta.email || '',
          hasUnsyncedLocal: dirty
        };
        emitStatus();
        return Promise.resolve({
          ok: false,
          needsDecision: true,
          decisionType: 'foreign_owner',
          user: user,
          localOwnerId: localOwner,
          localOwnerEmail: meta.email || '',
          hasUnsyncedLocal: dirty,
          error: dirty
            ? 'Thiết bị này đang giữ dữ liệu chưa đồng bộ của tài khoản khác (' + (meta.email || localOwner) + '). Tuyệt đối không gộp chéo! Hãy xuất bản sao lưu trước rồi xác nhận xoá dữ liệu máy này để tải tài khoản mới.'
            : 'Thiết bị này đang giữ dữ liệu của tài khoản khác (' + (meta.email || localOwner) + '). Hãy xuất bản sao lưu (nếu cần) rồi xác nhận xoá dữ liệu máy này để tải tài khoản mới.'
        });
      }
      pendingLoginContext = null;
      return DB.wipeLocalForAccountSwitch({
        ownerUserId: user.id,
        email: user.email,
        displayName: user.displayName || ''
      }).then(function (wipeRes) {
        if (!wipeRes || !wipeRes.ok) return wipeRes;
        return syncNow({ full: true, force: true, ignoreSessionBusy: true }).then(function (sRes) {
          emitStatus();
          return { ok: true, action: 'wiped_and_adopted', user: user, sync: sRes };
        });
      });
    }

    // Case 5: Owned by the SAME user -> normal merge
    if (localOwner && localOwner === user.id) {
      pendingLoginContext = null;
      DB.setSyncMeta({
        email: user.email,
        displayName: user.displayName || meta.displayName || ''
      });
      return syncNow({ force: true, ignoreSessionBusy: true }).then(function (sRes) {
        emitStatus();
        return { ok: true, action: 'same_owner_merged', user: user, sync: sRes };
      });
    }

    // Guest cases (localOwner === null):
    // Case 1: Guest with empty or trivial local progress -> silently adopt server data
    if (!meaningful) {
      pendingLoginContext = null;
      DB.setSyncMeta({
        ownerUserId: user.id,
        email: user.email,
        displayName: user.displayName || '',
        lastRev: 0
      });
      return syncNow({ full: true, force: true, ignoreSessionBusy: true }).then(function (sRes) {
        emitStatus();
        return { ok: true, action: 'adopted_cloud', user: user, sync: sRes };
      });
    }

    // Case 2: Guest with meaningful progress + empty server (rev === 0) -> upload as initial snapshot
    if (!serverHasData) {
      pendingLoginContext = null;
      DB.setSyncMeta({
        ownerUserId: user.id,
        email: user.email,
        displayName: user.displayName || '',
        lastRev: 0
      });
      return syncNow({ skipPull: true, forcePush: true, force: true }).then(function (sRes) {
        emitStatus();
        return { ok: true, action: 'uploaded_guest_initial', user: user, sync: sRes };
      });
    }

    // Case 3: Guest with meaningful progress + server has data -> ask Merge vs Cloud-only!
    if (localStrategy !== 'merge' && localStrategy !== 'cloud_only') {
      pendingLoginContext = {
        user: user,
        rev: serverRev,
        updatedAt: updatedAt,
        decisionType: 'guest_merge_choice'
      };
      emitStatus();
      return Promise.resolve({
        ok: false,
        needsDecision: true,
        decisionType: 'guest_merge_choice',
        user: user,
        rev: serverRev,
        error: 'Máy này đang có tiến độ học cục bộ và tài khoản đám mây cũng đã có dữ liệu. Hãy chọn "Gộp tiến độ" hoặc "Chỉ dùng dữ liệu tài khoản".'
      });
    }

    pendingLoginContext = null;
    if (localStrategy === 'cloud_only') {
      return DB.wipeLocalForAccountSwitch({
        ownerUserId: user.id,
        email: user.email,
        displayName: user.displayName || ''
      }).then(function (wipeRes) {
        if (!wipeRes || !wipeRes.ok) return wipeRes;
        return syncNow({ full: true, force: true, ignoreSessionBusy: true }).then(function (sRes) {
          emitStatus();
          return { ok: true, action: 'guest_cloud_only', user: user, sync: sRes };
        });
      });
    }

    // localStrategy === 'merge'
    DB.setSyncMeta({
      ownerUserId: user.id,
      email: user.email,
      displayName: user.displayName || '',
      lastRev: 0
    });
    return syncNow({ full: true, force: true, ignoreSessionBusy: true }).then(function (sRes) {
      emitStatus();
      return { ok: true, action: 'guest_merged', user: user, sync: sRes };
    });
  }

  function login(emailOrParams, password, opts) {
    var params = (emailOrParams && typeof emailOrParams === 'object')
      ? emailOrParams
      : Object.assign({ email: emailOrParams, password: password }, opts || {});
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var emailChk = validateEmail(params.email);
    if (!emailChk.ok) return Promise.resolve({ ok: false, error: emailChk.error });
    if (!params.password) return Promise.resolve({ ok: false, error: 'Vui lòng nhập mật khẩu.' });

    return Promise.resolve(DB.ready).then(function () {
      return deriveClientKey(emailChk.email, params.password).then(function (clientKey) {
        return apiPost('/api/auth/login', {
          email: emailChk.email,
          clientKey: clientKey
        }).then(function (res) {
          if (!res.ok) {
            return {
              ok: false,
              status: res.status,
              code: (res.data && res.data.error) || 'login_failed',
              error: mapAuthError(res)
            };
          }
          var data = res.data || {};
          var user = data.user || { id: data.userId, email: emailChk.email, displayName: '' };
          needsReauth = false;
          return applyPostLoginOwnership(user, Number(data.rev) || 0, data.updatedAt, params.localStrategy);
        });
      });
    });
  }

  function resolvePendingLogin(localStrategy) {
    if (!pendingLoginContext) {
      return Promise.resolve({ ok: false, error: 'Không có phiên đăng nhập nào đang chờ xác nhận.' });
    }
    var ctx = pendingLoginContext;
    if (localStrategy === 'cancel') {
      pendingLoginContext = null;
      // Clear server cookie since user cancelled switching accounts
      return apiPost('/api/auth/logout', {}).catch(function () {}).then(function () {
        emitStatus();
        return { ok: true, cancelled: true };
      });
    }
    return applyPostLoginOwnership(ctx.user, ctx.rev, ctx.updatedAt, localStrategy);
  }

  function logout(opts) {
    opts = opts || {};
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });
    var clearLocal = opts.clearLocal !== false; // Default TRUE for shared-PC safety!

    return Promise.resolve(DB.ready).then(function () {
      var meta = DB.getSyncMeta();
      var dirty = (Number(meta.changeSeq) || 0) > (Number(meta.syncedSeq) || 0);
      var finalPushP = (meta.ownerUserId && dirty && !needsReauth && !opts.skipFinalPush)
        ? syncNow({ force: true, ignoreSessionBusy: true })
        : Promise.resolve({ ok: true });

      return finalPushP.then(function (pushRes) {
        var stillDirty = (Number(DB.getSyncMeta().changeSeq) || 0) > (Number(DB.getSyncMeta().syncedSeq) || 0);
        if (stillDirty && (!pushRes || !pushRes.ok) && !opts.force) {
          return {
            ok: false,
            code: 'unsynced_changes',
            error: 'Chưa thể đẩy các thay đổi cuối cùng lên đám mây. Hãy xuất bản sao lưu JSON trước khi đăng xuất hoặc chọn buộc đăng xuất.'
          };
        }

        return apiPost('/api/auth/logout', {}, { ignoreOffline: true })
          .catch(function () { return { ok: false }; })
          .then(function () {
            pendingLoginContext = null;
            pendingRemoteApply = null;
            if (clearLocal) {
              needsReauth = false;
              return DB.wipeLocalForAccountSwitch({ ownerUserId: null, email: '', displayName: '' }).then(function () {
                setSyncState('idle', '');
                return { ok: true, clearedLocal: true };
              });
            }
            // "Giữ lại trên máy này": KEEP ownerUserId = B! Never turn back into guest data!
            needsReauth = true;
            DB.setSyncMeta({ email: '', displayName: '' });
            setSyncState('idle', '');
            return { ok: true, clearedLocal: false, retainedOwnerUserId: meta.ownerUserId };
          });
      });
    });
  }

  function recover(emailOrParams, recoveryCode, newPassword, opts) {
    var params = (emailOrParams && typeof emailOrParams === 'object')
      ? emailOrParams
      : Object.assign({ email: emailOrParams, recoveryCode: recoveryCode, newPassword: newPassword }, opts || {});
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var emailChk = validateEmail(params.email);
    if (!emailChk.ok) return Promise.resolve({ ok: false, error: emailChk.error });
    var pwChk = validatePassword(params.newPassword);
    if (!pwChk.ok) return Promise.resolve({ ok: false, error: pwChk.error });
    var code = String(params.recoveryCode || '').trim().toUpperCase();
    if (code.length < 16) return Promise.resolve({ ok: false, error: 'Mã khôi phục không hợp lệ.' });

    return Promise.resolve(DB.ready).then(function () {
      return deriveClientKey(emailChk.email, params.newPassword).then(function (newClientKey) {
        return apiPost('/api/auth/recover', {
          email: emailChk.email,
          recoveryCode: code,
          newClientKey: newClientKey
        }).then(function (res) {
          if (!res.ok) {
            return {
              ok: false,
              status: res.status,
              code: (res.data && res.data.error) || 'recover_failed',
              error: mapAuthError(res)
            };
          }
          var data = res.data || {};
          var user = data.user || { id: data.userId, email: emailChk.email, displayName: '' };
          needsReauth = false;
          return applyPostLoginOwnership(user, Number(data.rev) || 0, data.updatedAt, params.localStrategy).then(function (ownRes) {
            return Object.assign({}, ownRes, { recoveryCode: data.recoveryCode || '' });
          });
        });
      });
    });
  }

  function changePassword(curOrParams, newPassword, opts) {
    var params = (curOrParams && typeof curOrParams === 'object')
      ? curOrParams
      : Object.assign({ currentPassword: curOrParams, newPassword: newPassword }, opts || {});
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var meta = DB.getSyncMeta();
    var email = String(params.email || meta.email || '').trim().toLowerCase();
    var emailChk = validateEmail(email);
    if (!emailChk.ok) return Promise.resolve({ ok: false, error: 'Không xác định được email tài khoản hiện tại.' });
    if (!params.currentPassword) return Promise.resolve({ ok: false, error: 'Vui lòng nhập mật khẩu hiện tại.' });
    var newPwChk = validatePassword(params.newPassword);
    if (!newPwChk.ok) return Promise.resolve({ ok: false, error: newPwChk.error });

    return Promise.all([
      deriveClientKey(emailChk.email, params.currentPassword),
      deriveClientKey(emailChk.email, params.newPassword)
    ]).then(function (pair) {
      return apiPost('/api/auth/password', {
        currentClientKey: pair[0],
        newClientKey: pair[1]
      }).then(function (res) {
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            code: (res.data && res.data.error) || 'password_change_failed',
            error: mapAuthError(res)
          };
        }
        needsReauth = false;
        emitStatus();
        return { ok: true };
      });
    });
  }

  function deleteAccount(pwOrParams, opts) {
    var params = (pwOrParams && typeof pwOrParams === 'object')
      ? pwOrParams
      : Object.assign({ password: pwOrParams }, opts || {});
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, error: 'EngDB chưa sẵn sàng.' });

    var meta = DB.getSyncMeta();
    var email = String(params.email || meta.email || '').trim().toLowerCase();
    var emailChk = validateEmail(email);
    if (!emailChk.ok) return Promise.resolve({ ok: false, error: 'Không xác định được email tài khoản.' });
    if (!params.password) return Promise.resolve({ ok: false, error: 'Vui lòng nhập mật khẩu để xác nhận xoá tài khoản.' });
    var clearLocal = params.clearLocal !== false;

    return deriveClientKey(emailChk.email, params.password).then(function (clientKey) {
      return apiPost('/api/account/delete', { clientKey: clientKey }).then(function (res) {
        if (!res.ok) {
          return {
            ok: false,
            status: res.status,
            code: (res.data && res.data.error) || 'delete_failed',
            error: mapAuthError(res)
          };
        }
        needsReauth = false;
        pendingLoginContext = null;
        pendingRemoteApply = null;
        if (clearLocal) {
          return DB.wipeLocalForAccountSwitch({ ownerUserId: null, email: '', displayName: '' }).then(function () {
            setSyncState('idle', '');
            return { ok: true, clearedLocal: true };
          });
        }
        DB.setSyncMeta({ ownerUserId: null, email: '', displayName: '', lastRev: 0, lastSyncedAt: null, syncedSeq: 0 });
        setSyncState('idle', '');
        return { ok: true, clearedLocal: false };
      });
    });
  }

  function checkSession() {
    var DB = getDb();
    if (!DB) return Promise.resolve({ ok: false, authenticated: false });
    return apiPost('/api/auth/me', {}).then(function (res) {
      if (!res.ok || !res.data || !res.data.authenticated) {
        if (DB.getSyncMeta().ownerUserId) {
          needsReauth = true;
          emitStatus();
        }
        return { ok: true, authenticated: false };
      }
      needsReauth = false;
      var u = res.data.user || {};
      if (u.id && (!DB.getSyncMeta().ownerUserId || DB.getSyncMeta().ownerUserId === u.id)) {
        DB.setSyncMeta({
          ownerUserId: u.id,
          email: u.email || '',
          displayName: u.displayName || ''
        });
      }
      emitStatus();
      return { ok: true, authenticated: true, user: u, rev: res.data.rev || 0 };
    });
  }

  function mapAuthError(res) {
    if (!res) return 'Lỗi kết nối máy chủ.';
    if (res.offline) return 'Đang ngoại tuyến. Vui lòng kết nối mạng để thực hiện thao tác tài khoản.';
    if (res.nonJson) return res.error;
    var code = res.data && res.data.error;
    if (res.status === 429 || code === 'rate_limited') {
      return 'Bạn thao tác quá nhanh. Vui lòng chờ khoảng 1 phút rồi thử lại.';
    }
    if (res.status === 409 || code === 'email_exists') {
      return 'Email này đã được đăng ký. Hãy chuyển sang Đăng nhập hoặc dùng Mã khôi phục.';
    }
    if (code === 'invalid_recovery_code') {
      return 'Mã khôi phục không đúng.';
    }
    if (res.status === 401 || code === 'invalid_credentials') {
      return 'Email hoặc mật khẩu không đúng.';
    }
    if (res.status === 403 || code === 'csrf_blocked') {
      return 'Yêu cầu bị từ chối bởi chính sách bảo mật trình duyệt. Hãy tải lại trang.';
    }
    return res.error || 'Thao tác tài khoản thất bại (' + (res.status || 'network') + ').';
  }

  /* ==========================================================================
   * 8. Auto-Wiring Lifecycle Listeners (visibilitychange, online, DB changes)
   * ========================================================================== */
  function init(opts) {
    if (opts && typeof opts === 'object') {
      if (opts.db) customDeps.db = opts.db;
      if (typeof opts.fetch === 'function') customDeps.fetch = opts.fetch;
      if (typeof opts.apiBase === 'string') customDeps.apiBase = opts.apiBase;
    }

    var DB = getDb();
    if (DB && typeof DB.onLocalChange === 'function' && !unsubscribeDbLocalChange) {
      unsubscribeDbLocalChange = DB.onLocalChange(function () {
        emitStatus();
        scheduleDebouncedSync(DEBOUNCE_PUSH_MS);
      });
    }

    if (initialized) return;
    initialized = true;
    setupHintChannel();

    try {
      if (root && root.document && typeof root.document.addEventListener === 'function') {
        root.document.addEventListener('visibilitychange', function () {
          if (root.document.visibilityState === 'hidden') {
            flushOnHidden();
          } else if (root.document.visibilityState === 'visible') {
            pullOnStartup();
          }
        });
      }
      if (root && typeof root.addEventListener === 'function') {
        root.addEventListener('online', function () {
          emitStatus();
          syncNow({ reason: 'online' });
        });
        root.addEventListener('offline', function () {
          setSyncState('offline', '');
        });
      }
    } catch (e) {}
  }

  // Auto-initialize in browser environments cleanly (no-op network calls until ownerUserId exists)
  if (root && root.document) {
    init();
  }

  function syncSoon(delayMs) {
    scheduleDebouncedSync(typeof delayMs === 'number' ? delayMs : 1200);
  }

  return {
    KDF_VERSION: KDF_VERSION,
    PBKDF2_ITERATIONS: PBKDF2_ITERATIONS,
    MAX_COMPRESSED_BYTES: MAX_COMPRESSED_BYTES,
    MAX_KEEPALIVE_BYTES: MAX_KEEPALIVE_BYTES,

    init: init,
    isSupported: isSupported,
    validateEmail: validateEmail,
    validatePassword: validatePassword,

    // Crypto & compression primitives
    deriveClientKey: deriveClientKey,
    uint8ToBase64: uint8ToBase64,
    base64ToUint8: base64ToUint8,
    compressJsonToBase64: compressJsonToBase64,
    decompressBase64ToJson: decompressBase64ToJson,

    // Auth & Ownership API
    register: register,
    login: login,
    resolvePendingLogin: resolvePendingLogin,
    logout: logout,
    recover: recover,
    changePassword: changePassword,
    deleteAccount: deleteAccount,
    checkSession: checkSession,

    // Sync lifecycle API
    syncNow: syncNow,
    syncSoon: syncSoon,
    pullOnStartup: pullOnStartup,
    flushOnHidden: flushOnHidden,
    setSessionBusy: setSessionBusy,
    getStatus: getStatus,
    onStatusChange: onStatusChange
  };
});
