/* English Learning App — 100% Offline Client-Side Voice Recorder (window.EngRecorder)
 * - Uses native MediaRecorder API (Chrome, Firefox, Safari 14.1+): zero audio leaves the device.
 * - Requests microphone permission ONLY inside start() triggered by explicit user click.
 * - Automatically revokes previous ObjectURLs and stops mic tracks to prevent leaks.
 * Works both in the browser (window.EngRecorder) and in Node.js (module.exports).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root || globalThis);
  } else {
    root.EngRecorder = factory(root);
  }
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
  'use strict';

  var PREFERRED_MIME_TYPES = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
    'audio/ogg'
  ];
  var DEFAULT_MAX_DURATION_MS = 60000; // 60s safety cap
  var STOP_WATCHDOG_MS = 3000;         // Failsafe if browser fails to fire onstop

  var activeStream = null;
  var activeRecorder = null;
  var activeChunks = [];
  var activeMimeType = '';
  var activeObjectUrl = null;
  var startedAt = 0;
  var maxTimer = null;
  var stopWatchdog = null;
  var stopResolver = null;
  var stopPromise = null;
  var autoStopCallback = null;
  var autoStopTriggered = false;
  var cancelled = false;
  var sessionToken = 0;

  function isSupported() {
    try {
      var nav = root && root.navigator;
      return !!(
        nav &&
        nav.mediaDevices &&
        typeof nav.mediaDevices.getUserMedia === 'function' &&
        typeof root.MediaRecorder !== 'undefined'
      );
    } catch (e) {
      return false;
    }
  }

  function isRecording() {
    return !!(activeRecorder && (activeRecorder.state === 'recording' || activeRecorder.state === 'paused'));
  }

  function getSupportedMimeType() {
    if (!isSupported()) return '';
    var MR = root.MediaRecorder;
    if (typeof MR.isTypeSupported !== 'function') return '';
    for (var i = 0; i < PREFERRED_MIME_TYPES.length; i++) {
      try {
        if (MR.isTypeSupported(PREFERRED_MIME_TYPES[i])) {
          return PREFERRED_MIME_TYPES[i];
        }
      } catch (e) {}
    }
    return '';
  }

  function makeError(code, message) {
    var err = new Error(message);
    err.code = code;
    return err;
  }

  function revokeUrl(url) {
    if (!url) return;
    try {
      if (root && root.URL && typeof root.URL.revokeObjectURL === 'function') {
        root.URL.revokeObjectURL(url);
      }
    } catch (e) {}
    if (activeObjectUrl === url) {
      activeObjectUrl = null;
    }
  }

  function stopMediaTracks(stream) {
    if (!stream) return;
    try {
      var tracks = stream.getTracks ? stream.getTracks() : [];
      for (var i = 0; i < tracks.length; i++) {
        try { tracks[i].stop(); } catch (e) {}
      }
    } catch (e) {}
  }

  function clearMaxTimer() {
    if (maxTimer !== null) {
      clearTimeout(maxTimer);
      maxTimer = null;
    }
  }

  function clearStopWatchdog() {
    if (stopWatchdog !== null) {
      clearTimeout(stopWatchdog);
      stopWatchdog = null;
    }
  }

  function resetRecorderState() {
    clearMaxTimer();
    clearStopWatchdog();
    stopMediaTracks(activeStream);
    activeStream = null;
    activeRecorder = null;
    activeChunks = [];
    startedAt = 0;
    autoStopCallback = null;
    autoStopTriggered = false;
    stopPromise = null;
  }

  function start(opts) {
    opts = opts || {};
    if (!isSupported()) {
      return Promise.reject(makeError('unsupported', 'Trình duyệt hiện tại không hỗ trợ ghi âm offline (MediaRecorder).'));
    }
    if (activeRecorder && activeRecorder.state !== 'inactive') {
      return Promise.reject(makeError('busy', 'Đang ghi âm. Hãy dừng bản ghi hiện tại trước khi bắt đầu bản mới.'));
    }

    // Revoke any previous recording ObjectURL before starting a fresh take
    if (activeObjectUrl) {
      revokeUrl(activeObjectUrl);
    }

    sessionToken++;
    var myToken = sessionToken;
    cancelled = false;
    autoStopTriggered = false;
    activeChunks = [];
    autoStopCallback = typeof opts.onAutoStop === 'function' ? opts.onAutoStop : null;
    var maxMs = (typeof opts.maxDurationMs === 'number' && opts.maxDurationMs >= 1000)
      ? Math.min(300000, opts.maxDurationMs)
      : DEFAULT_MAX_DURATION_MS;

    return root.navigator.mediaDevices.getUserMedia({ audio: true })
      .then(function (stream) {
        if (myToken !== sessionToken || cancelled) {
          // Caller cancelled/navigated while mic permission dialog was open
          stopMediaTracks(stream);
          resetRecorderState();
          throw makeError('cancelled', 'Đã huỷ ghi âm.');
        }

        activeStream = stream;
        var mimeType = getSupportedMimeType();
        var recOpts = mimeType ? { mimeType: mimeType } : undefined;
        var recorder;
        try {
          recorder = recOpts ? new root.MediaRecorder(stream, recOpts) : new root.MediaRecorder(stream);
        } catch (e) {
          recorder = new root.MediaRecorder(stream);
        }

        activeRecorder = recorder;
        activeMimeType = recorder.mimeType || mimeType || 'audio/webm';
        startedAt = Date.now();

        recorder.ondataavailable = function (ev) {
          if (ev && ev.data && ev.data.size > 0) {
            activeChunks.push(ev.data);
          }
        };

        recorder.onstop = function () {
          var durationMs = startedAt ? Math.max(0, Date.now() - startedAt) : 0;
          var chunks = activeChunks.slice();
          var mime = activeMimeType;
          var wasCancelled = cancelled;
          var wasAuto = autoStopTriggered;
          var onAuto = autoStopCallback;
          var resolveStop = stopResolver;
          stopResolver = null;
          resetRecorderState();

          if (wasCancelled) {
            if (resolveStop) resolveStop(null);
            return;
          }

          // Automatically revoke any previous ObjectURL before creating a new one
          if (activeObjectUrl) {
            revokeUrl(activeObjectUrl);
          }

          var result = null;
          try {
            var blob = new root.Blob(chunks, { type: mime || 'audio/webm' });
            var blobUrl = root.URL.createObjectURL(blob);
            activeObjectUrl = blobUrl;

            var cleaned = false;
            result = {
              blob: blob,
              blobUrl: blobUrl,
              url: blobUrl,
              durationMs: durationMs,
              mimeType: blob.type || mime,
              size: blob.size || 0,
              autoStopped: wasAuto,
              cleanup: function () {
                if (cleaned) return;
                cleaned = true;
                revokeUrl(blobUrl);
              }
            };
          } catch (e) {
            result = null;
          }

          if (resolveStop) {
            resolveStop(result);
          }
          if (wasAuto && onAuto) {
            try { onAuto(result); } catch (e) {}
          } else if (!resolveStop && onAuto) {
            try { onAuto(result); } catch (e) {}
          }
        };

        recorder.onerror = function () {
          var wasAuto = autoStopTriggered;
          var onAuto = autoStopCallback;
          var resolveStop = stopResolver;
          stopResolver = null;
          resetRecorderState();
          if (resolveStop) resolveStop(null);
          if (wasAuto && onAuto) {
            try { onAuto(null); } catch (e) {}
          }
        };

        recorder.start(250);

        maxTimer = setTimeout(function () {
          maxTimer = null;
          if (myToken !== sessionToken) return;
          if (activeRecorder && activeRecorder.state !== 'inactive') {
            autoStopTriggered = true;
            try {
              if (typeof activeRecorder.requestData === 'function') {
                try { activeRecorder.requestData(); } catch (e) {}
              }
              activeRecorder.stop();
            } catch (e) {
              var onAuto = autoStopCallback;
              var resolveStop = stopResolver;
              stopResolver = null;
              resetRecorderState();
              if (resolveStop) resolveStop(null);
              if (onAuto) {
                try { onAuto(null); } catch (err) {}
              }
            }
          }
        }, maxMs);

        return { ok: true, mimeType: activeMimeType };
      })
      .catch(function (err) {
        resetRecorderState();
        if (err && err.code) throw err;
        var name = err && err.name;
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          throw makeError('permission_denied', 'Chưa được cấp quyền truy cập micro. Hãy bật quyền micro cho trang này rồi thử lại.');
        }
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          throw makeError('no_microphone', 'Không tìm thấy micro trên thiết bị này.');
        }
        throw makeError('start_failed', 'Không thể khởi động ghi âm: ' + ((err && err.message) || 'Lỗi thiết bị.'));
      });
  }

  function stop() {
    clearMaxTimer();
    if (stopPromise) return stopPromise;
    if (!activeRecorder || activeRecorder.state === 'inactive') {
      var dangling = stopResolver;
      stopResolver = null;
      resetRecorderState();
      if (dangling) dangling(null);
      return Promise.resolve(null);
    }
    var recRef = activeRecorder;
    stopPromise = new Promise(function (resolve) {
      stopResolver = resolve;
      clearStopWatchdog();
      stopWatchdog = setTimeout(function () {
        stopWatchdog = null;
        if (stopResolver) {
          var r = stopResolver;
          stopResolver = null;
          resetRecorderState();
          r(null);
        }
      }, STOP_WATCHDOG_MS);
      if (stopWatchdog && typeof stopWatchdog.unref === 'function') stopWatchdog.unref();

      try {
        if (typeof recRef.requestData === 'function') {
          try { recRef.requestData(); } catch (e) {}
        }
        recRef.stop();
      } catch (e) {
        var r = stopResolver;
        stopResolver = null;
        resetRecorderState();
        if (r) r(null);
      }
    });
    return stopPromise;
  }

  function cancel() {
    sessionToken++;
    cancelled = true;
    clearMaxTimer();
    clearStopWatchdog();
    var pendingResolve = stopResolver;
    stopResolver = null;
    if (activeRecorder && activeRecorder.state !== 'inactive') {
      try {
        activeRecorder.stop();
      } catch (e) {
        resetRecorderState();
      }
    } else {
      resetRecorderState();
    }
    if (pendingResolve) pendingResolve(null);
  }

  function cleanup() {
    cancel();
    if (activeObjectUrl) {
      revokeUrl(activeObjectUrl);
    }
  }

  // Ensure mic stream & ObjectURLs are released if user navigates away
  try {
    if (root && typeof root.addEventListener === 'function') {
      root.addEventListener('pagehide', cleanup);
    }
  } catch (e) {}

  return {
    isSupported: isSupported,
    isRecording: isRecording,
    getSupportedMimeType: getSupportedMimeType,
    start: start,
    stop: stop,
    cancel: cancel,
    cleanup: cleanup
  };
});
