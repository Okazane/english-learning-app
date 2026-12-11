/* English Learning App | Shared Tinder-Style Swipe Flashcard Engine (v7)
 * Exposes window.EngSwipeDeck (UMD: browser global + Node CommonJS).
 *
 * Strictly CSP-safe:
 * - Uses ONLY CSSOM custom properties (--drag-x, --drag-y, --drag-rot, --stamp-left, --stamp-right, --p).
 * - Implements session-aware mapSwipe(), 5s Pending-Commit Buffer for sync-safe Undo,
 *   two-layer drag/flip transforms, 10px intent lock, 700ms flash-reveal guard,
 *   1-card-left 1.5s dwell guard, +3..+5 requeue spacing, auto-audio userActivation guard,
 *   keyboard shortcuts (without Backspace Undo), and clean destroy().
 */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EngSwipeDeck = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  var AUTO_AUDIO_KEY = 'ela_swipe_auto_audio';
  var DEFAULT_PENDING_MS = 5000;
  var DEFAULT_FLASH_REVEAL_MS = 700;
  var DEFAULT_DWELL_MS = 1500;
  var FLY_FALLBACK_MS = 400;
  var REDUCED_FADE_MS = 140;
  var EDGE_DEADZONE_PX = 24;
  var INTENT_LOCK_PX = 10;
  var STAMP_START_PX = 35;
  var COMMIT_MIN_PX = 96;
  var COMMIT_WIDTH_RATIO = 0.28;
  var VELOCITY_MIN_PX_MS = 0.6;
  var VELOCITY_MIN_DX = 40;
  var INTERACTIVE_SELECTOR = 'button, a, input, textarea, select, label, [data-speak], [data-change-media], [contenteditable]';

  function getDoc() {
    if (root && root.document) return root.document;
    if (typeof document !== 'undefined') return document;
    return null;
  }

  function getWin() {
    if (root && root.window) return root.window;
    if (typeof window !== 'undefined') return window;
    return root || null;
  }

  function getNav() {
    if (root && root.navigator) return root.navigator;
    if (typeof navigator !== 'undefined') return navigator;
    return null;
  }

  function getStorage() {
    try {
      if (root && root.localStorage) return root.localStorage;
      if (typeof localStorage !== 'undefined') return localStorage;
    } catch (e) {}
    return null;
  }

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function setCssVar(el, name, value) {
    if (el && el.style && typeof el.style.setProperty === 'function') {
      el.style.setProperty(name, String(value));
    }
  }

  function prefersReducedMotion() {
    try {
      var w = getWin();
      if (w && typeof w.matchMedia === 'function') {
        return !!w.matchMedia('(prefers-reduced-motion: reduce)').matches;
      }
    } catch (e) {}
    return false;
  }

  function isEditableElement(el) {
    if (!el) return false;
    var tag = el.tagName ? String(el.tagName).toLowerCase() : '';
    if (tag === 'textarea' || tag === 'select') return true;
    if (tag === 'input') {
      var t = String(el.type || 'text').toLowerCase();
      if (t !== 'radio' && t !== 'checkbox' && t !== 'button' && t !== 'submit' && t !== 'reset') {
        return true;
      }
    }
    if (el.isContentEditable) return true;
    return false;
  }

  function matchesClosest(el, sel) {
    return !!(el && typeof el.closest === 'function' && el.closest(sel));
  }

  function loadAutoAudioPref(fallbackVal) {
    var ls = getStorage();
    if (ls) {
      try {
        var raw = ls.getItem(AUTO_AUDIO_KEY);
        if (raw === '1' || raw === 'true') return true;
        if (raw === '0' || raw === 'false') return false;
      } catch (e) {}
    }
    return !!fallbackVal;
  }

  function saveAutoAudioPref(enabled) {
    var ls = getStorage();
    if (!ls) return;
    try {
      ls.setItem(AUTO_AUDIO_KEY, enabled ? '1' : '0');
    } catch (e) {}
  }

  function defaultSpeak(text) {
    if (!text) return;
    var w = getWin();
    if (w && w.EngAudio && typeof w.EngAudio.speak === 'function') {
      try {
        w.EngAudio.speak(String(text));
      } catch (e) {}
      return;
    }
    if (w && w.speechSynthesis && typeof w.SpeechSynthesisUtterance === 'function') {
      try {
        w.speechSynthesis.cancel();
        var utt = new w.SpeechSynthesisUtterance(String(text));
        utt.lang = 'en-US';
        utt.onerror = function () {};
        w.speechSynthesis.speak(utt);
      } catch (e) {}
    }
  }

  /* ==========================================================================
   * 1. Pure Session-Aware Swipe -> SRS Rating Mapper (Opus §1.1 & v9 P0-4)
   * ========================================================================== */
  function hasZeroReviewCount(card) {
    if (!card || typeof card !== 'object') return false;
    if (card.isIntro === true) return true;
    if (typeof card.reviewCount === 'number' && card.reviewCount === 0) return true;
    if (card.record && typeof card.record === 'object' && typeof card.record.reviewCount === 'number' && card.record.reviewCount === 0) {
      return true;
    }
    return false;
  }

  function hasPositiveReviewCount(card) {
    if (!card || typeof card !== 'object') return false;
    if (typeof card.reviewCount === 'number' && card.reviewCount > 0) return true;
    if (card.record && typeof card.record === 'object' && typeof card.record.reviewCount === 'number' && card.record.reviewCount > 0) {
      return true;
    }
    return false;
  }

  function extractCardVocabFields(card) {
    var src = (card && card.record && typeof card.record === 'object') ? card.record : (card || {});
    return {
      en: String(src.en || src.word || (card && (card.en || card.word)) || ''),
      vi: String(src.vi || (card && card.vi) || ''),
      pos: String(src.pos || ''),
      ipa: String(src.ipa || ''),
      example: String(src.example || src.ex || '')
    };
  }

  function mapSwipe(params) {
    var p = params && typeof params === 'object' ? params : {};
    var dir = p.dir;
    var zeroRev = (typeof p.reviewCount === 'number' && p.reviewCount === 0) || hasZeroReviewCount(p.card);
    var isIntro = !!(p.isIntro || p.mode === 'intro' || zeroRev);
    var isNewWord = !!(p.isNewWord || zeroRev);
    var lapsedThisSession = !!p.lapsedThisSession;
    var leftCount = Math.max(0, parseInt(p.leftCountThisSession, 10) || 0);

    if (dir === 'left') {
      if (isIntro && isNewWord) {
        if (leftCount >= 2) {
          return { rating: null, requeue: false, park: true, shouldLogCard: false };
        }
        return { rating: null, requeue: true, park: false, shouldLogCard: false };
      }
      if (!lapsedThisSession) {
        return { rating: 1, requeue: true, park: false, shouldLogCard: true };
      }
      if (leftCount >= 2) {
        return { rating: null, requeue: false, park: true, shouldLogCard: false };
      }
      return { rating: null, requeue: true, park: false, shouldLogCard: false };
    }

    if (dir === 'right') {
      if (lapsedThisSession) {
        return { rating: 2, requeue: false, park: false, shouldLogCard: false };
      }
      return { rating: 3, requeue: false, park: false, shouldLogCard: true };
    }

    return { rating: null, requeue: false, park: false, shouldLogCard: false };
  }

  /* ==========================================================================
   * 2. Pending-Commit Buffer (Opus §1.2 - Sync-Safe Undo, 0 DB Writes on Undo)
   * ========================================================================== */
  function createPendingBuffer(opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var delayMs = (typeof o.delayMs === 'number' && o.delayMs >= 0) ? o.delayMs : DEFAULT_PENDING_MS;
    var onCommit = typeof o.onCommit === 'function' ? o.onCommit : (typeof o.onFlush === 'function' ? o.onFlush : null);
    var pending = null;
    var timerId = null;

    function clearPendingTimer() {
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    }

    function flush() {
      if (!pending) return false;
      var item = pending;
      pending = null;
      clearPendingTimer();
      if (onCommit) {
        onCommit(item);
      }
      return true;
    }

    function stage(item) {
      if (pending) {
        flush();
      }
      pending = item;
      clearPendingTimer();
      if (delayMs > 0) {
        timerId = setTimeout(function () {
          timerId = null;
          flush();
        }, delayMs);
        if (timerId && typeof timerId.unref === 'function') {
          try { timerId.unref(); } catch (e) {}
        }
      }
      return pending;
    }

    function cancel() {
      if (!pending) return null;
      var dropped = pending;
      pending = null;
      clearPendingTimer();
      return dropped;
    }

    function hasPending() {
      return pending !== null;
    }

    function peek() {
      return pending;
    }

    function destroy() {
      flush();
    }

    return {
      stage: stage,
      flush: flush,
      cancel: cancel,
      undo: cancel,
      hasPending: hasPending,
      peek: peek,
      destroy: destroy
    };
  }

  /* ==========================================================================
   * 3. Shared Interactive Swipe Deck Controller (lesson.js & app.js)
   * ========================================================================== */
  function createController(opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var container = o.container || null;
    var isIntro = !!o.isIntro;
    var rawItems = Array.isArray(o.items) ? o.items : [];
    var pendingDelayMs = (typeof o.pendingDelayMs === 'number' && o.pendingDelayMs >= 0) ? o.pendingDelayMs : DEFAULT_PENDING_MS;
    var flashRevealMs = (typeof o.flashRevealMs === 'number' && o.flashRevealMs >= 0) ? o.flashRevealMs : DEFAULT_FLASH_REVEAL_MS;
    var dwellMs = (typeof o.dwellMs === 'number' && o.dwellMs >= 0) ? o.dwellMs : DEFAULT_DWELL_MS;
    var animate = o.animate !== false;
    var showAutoAudioToggle = o.showAutoAudioToggle !== false;

    var isNewWordFn = typeof o.isNewWord === 'function' ? o.isNewWord : function () { return isIntro; };
    var getBoxFn = typeof o.getBox === 'function' ? o.getBox : function (card) { return (card && typeof card.box === 'number') ? card.box : 0; };
    var getCardIdFn = typeof o.getCardId === 'function' ? o.getCardId : function (card, idx) {
      return (card && (card.vid || card.id || card.word || card.en)) ? String(card.vid || card.id || card.word || card.en) : ('card-' + idx);
    };
    var getSpeakTextFn = typeof o.getSpeakText === 'function' ? o.getSpeakText : function (card) {
      return (card && (card.en || card.word)) ? String(card.en || card.word) : '';
    };
    var shouldAutoSpeakFrontFn = typeof o.shouldAutoSpeakFront === 'function'
      ? o.shouldAutoSpeakFront
      : function (_card, entry) { return !!((isIntro || (entry && entry.isIntroCard)) && entry.requeuedCount === 0); };
    var speakFn = typeof o.speak === 'function' ? o.speak : defaultSpeak;
    var renderIntroFrontFn = typeof o.renderIntroFront === 'function' ? o.renderIntroFront : null;
    var renderFrontFn = typeof o.renderFront === 'function' ? o.renderFront : function (card) { return '<p class="srs-word">' + escapeHtml((card && (card.en || card.word)) || '') + '</p>'; };
    var renderBackFn = typeof o.renderBack === 'function' ? o.renderBack : function (card) { return '<p class="srs-vi">' + escapeHtml((card && card.vi) || '') + '</p>'; };
    var renderUnderFn = typeof o.renderUnder === 'function' ? o.renderUnder : null;
    var renderProgressFn = typeof o.renderProgress === 'function' ? o.renderProgress : null;
    var onExposeCardFn = typeof o.onExposeCard === 'function' ? o.onExposeCard : null;
    var isActiveFn = typeof o.isActive === 'function' ? o.isActive : function () { return true; };

    var autoAudio = (typeof o.autoAudio === 'boolean') ? o.autoAudio : loadAutoAudioPref(isIntro);
    var userInteracted = false;
    var exposedIds = {};

    function buildEntry(raw, idx) {
      if (raw && raw.__swipeEntry && raw.card !== undefined) {
        var zeroRevEntry = hasZeroReviewCount(raw.card);
        var posRevEntry = !zeroRevEntry && hasPositiveReviewCount(raw.card);
        var forcedIntro = !!(zeroRevEntry || raw.isIntroCard || (isIntro && !posRevEntry && raw.isNewWord !== false));
        return {
          __swipeEntry: true,
          card: raw.card,
          id: raw.id || getCardIdFn(raw.card, idx),
          isIntroCard: forcedIntro,
          isNewWord: !!(zeroRevEntry || (raw.isNewWord !== undefined ? raw.isNewWord : forcedIntro)),
          box: typeof raw.box === 'number' ? raw.box : getBoxFn(raw.card),
          lapsedThisSession: !!raw.lapsedThisSession,
          leftCountThisSession: Math.max(0, parseInt(raw.leftCountThisSession, 10) || 0),
          requeuedCount: Math.max(0, parseInt(raw.requeuedCount, 10) || 0),
          cardLogged: !!raw.cardLogged
        };
      }
      var unseenIntro = hasZeroReviewCount(raw);
      var posRevRaw = !unseenIntro && hasPositiveReviewCount(raw);
      var entry = {
        __swipeEntry: true,
        card: raw,
        id: getCardIdFn(raw, idx),
        isIntroCard: !!(unseenIntro || (isIntro && !posRevRaw)),
        isNewWord: false,
        box: 0,
        lapsedThisSession: false,
        leftCountThisSession: 0,
        requeuedCount: 0,
        cardLogged: false
      };
      entry.isNewWord = !!(unseenIntro || isNewWordFn(raw, entry));
      entry.box = Math.max(0, parseInt(getBoxFn(raw, entry), 10) || 0);
      return entry;
    }

    var queue = rawItems.map(buildEntry);
    var initialCount = queue.length;
    var maxRequeues = initialCount + 25;
    var doneCount = 0;
    var parkedCount = 0;
    var parkedCards = [];
    var totalRequeues = 0;
    var isFlipped = false;
    var didSpeakFront = false;
    var isAnimating = false;
    var dwellLocked = false;
    var completed = queue.length === 0;
    var destroyed = false;

    var flashTimer = null;
    var flyTimer = null;
    var dwellTimer = null;
    var suppressClickUntil = 0;
    var pendingFlyCleanup = null;

    var buffer = createPendingBuffer({
      delayMs: pendingDelayMs,
      onCommit: function (item) {
        if (!item) return;
        if (typeof o.onCommit === 'function') {
          o.onCommit(item.entry.card, item.decision, {
            entry: item.entry,
            dir: item.dir,
            doneCount: doneCount,
            parkedCount: parkedCount,
            remaining: queue.length,
            initialCount: initialCount
          });
        }
        syncUndoButton();
      }
    });

    function clearTransientTimers() {
      if (flashTimer !== null) { clearTimeout(flashTimer); flashTimer = null; }
      if (flyTimer !== null) { clearTimeout(flyTimer); flyTimer = null; }
      if (dwellTimer !== null) { clearTimeout(dwellTimer); dwellTimer = null; }
      if (pendingFlyCleanup) {
        var fn = pendingFlyCleanup;
        pendingFlyCleanup = null;
        try { fn(); } catch (e) {}
      }
      dwellLocked = false;
    }

    function hasUserActivation() {
      if (userInteracted) return true;
      var nav = getNav();
      if (nav && nav.userActivation) {
        return !!nav.userActivation.hasBeenActive;
      }
      return true;
    }

    function markUserActivated() {
      userInteracted = true;
      if (!container || !container.querySelector) return;
      var cue = container.querySelector('[data-swipe-activate-audio]');
      if (cue) cue.hidden = true;
    }

    function getState() {
      return {
        remaining: queue.length,
        initialCount: initialCount,
        doneCount: doneCount,
        parkedCount: parkedCount,
        parkedCards: parkedCards.slice(),
        totalRequeues: totalRequeues,
        isFlipped: isFlipped,
        hasPending: buffer.hasPending(),
        completed: completed,
        autoAudio: autoAudio,
        dwellLocked: dwellLocked,
        currentCard: queue.length ? queue[0].card : null,
        currentEntry: queue.length ? queue[0] : null
      };
    }

    function announce(msg) {
      if (!container || !container.querySelector) return;
      var live = container.querySelector('.swipe-live');
      if (!live) return;
      live.textContent = '';
      if (msg) {
        live.textContent = String(msg);
      }
    }

    function resetCardVars(cardEl) {
      if (!cardEl) return;
      setCssVar(cardEl, '--drag-x', '0px');
      setCssVar(cardEl, '--drag-y', '0px');
      setCssVar(cardEl, '--drag-rot', '0deg');
      setCssVar(cardEl, '--stamp-left', '0');
      setCssVar(cardEl, '--stamp-right', '0');
      if (cardEl.classList) {
        cardEl.classList.remove('is-dragging', 'is-flying-left', 'is-flying-right', 'is-fading-out');
      }
    }

    function syncFaceInert() {
      if (!container || !container.querySelector) return;
      var front = container.querySelector('.swipe-face-front');
      var back = container.querySelector('.swipe-face-back');
      if (front) {
        front.inert = !!isFlipped;
        if (isFlipped) front.setAttribute('inert', '');
        else front.removeAttribute('inert');
        front.setAttribute('aria-hidden', isFlipped ? 'true' : 'false');
      }
      if (back) {
        back.inert = !isFlipped;
        if (!isFlipped) back.setAttribute('inert', '');
        else back.removeAttribute('inert');
        back.setAttribute('aria-hidden', !isFlipped ? 'true' : 'false');
      }
    }

    function syncUndoButton() {
      if (!container || !container.querySelector) return;
      var btn = container.querySelector('[data-swipe-action="undo"]');
      if (btn) {
        btn.disabled = !buffer.hasPending();
      }
    }

    function syncDwellUi() {
      if (!container || !container.querySelector) return;
      var rBtn = container.querySelector('[data-swipe-action="right"]');
      if (rBtn) {
        rBtn.disabled = !!dwellLocked;
        if (rBtn.classList) rBtn.classList.toggle('is-dwell-locked', !!dwellLocked);
      }
      var hint = container.querySelector('.swipe-dwell-hint');
      if (hint) {
        hint.hidden = !dwellLocked;
      }
    }

    function syncAudioToggleUi() {
      if (!container || !container.querySelector) return;
      var btn = container.querySelector('[data-swipe-audio]');
      if (!btn) return;
      btn.classList.toggle('is-active', !!autoAudio);
      btn.setAttribute('aria-pressed', autoAudio ? 'true' : 'false');
      var lbl = btn.querySelector('.swipe-audio-label');
      if (lbl) lbl.textContent = autoAudio ? 'Tự đọc: Bật' : 'Tự đọc: Tắt';
    }

    function updateProgressUi() {
      if (!container || !container.querySelector) return;
      var counterEl = container.querySelector('.swipe-counter');
      if (!counterEl) return;
      var st = getState();
      if (renderProgressFn) {
        counterEl.textContent = renderProgressFn(st);
      } else {
        var txt = 'Còn ' + st.remaining + ' thẻ · Đã nhớ ' + st.doneCount;
        if (st.parkedCount > 0) txt += ' · Tạm cất ' + st.parkedCount;
        counterEl.textContent = txt;
      }
    }

    function speakCurrent() {
      if (!queue.length) return;
      var entry = queue[0];
      var txt = getSpeakTextFn(entry.card, entry);
      if (txt) speakFn(txt);
    }

    function maybeAutoSpeakFront() {
      didSpeakFront = false;
      if (!queue.length || !autoAudio) return;
      var entry = queue[0];
      var allowed = !!shouldAutoSpeakFrontFn(entry.card, entry);
      if (!allowed) return;
      if (!hasUserActivation()) return;
      var txt = getSpeakTextFn(entry.card, entry);
      if (txt) {
        didSpeakFront = true;
        speakFn(txt);
      }
    }

    function maybeAutoSpeakOnFlip() {
      if (!queue.length || !autoAudio || !isFlipped || didSpeakFront) return;
      if (!hasUserActivation()) return;
      var entry = queue[0];
      var txt = getSpeakTextFn(entry.card, entry);
      if (txt) {
        didSpeakFront = true;
        speakFn(txt);
      }
    }

    /* ---------- Pointer Gesture Engine (2-Layer Transform + 10px Intent Lock) ---------- */
    var drag = {
      active: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      startTime: 0,
      lastX: 0,
      lastTime: 0,
      vx: 0,
      dx: 0,
      dy: 0,
      maxMove: 0,
      intent: 'none',
      cardEl: null
    };

    function resetDragState() {
      drag.active = false;
      drag.pointerId = null;
      drag.dx = 0;
      drag.dy = 0;
      drag.vx = 0;
      drag.maxMove = 0;
      drag.intent = 'none';
      drag.cardEl = null;
    }

    function onCardPointerDown(ev) {
      if (destroyed || isAnimating || !queue.length) return;
      if (ev.isPrimary === false) return;
      if (ev.pointerType === 'mouse' && ev.button !== 0) return;

      var w = getWin();
      var vw = (w && typeof w.innerWidth === 'number') ? w.innerWidth : 0;
      if (vw > 0 && (ev.clientX < EDGE_DEADZONE_PX || ev.clientX > vw - EDGE_DEADZONE_PX)) {
        return;
      }

      if (matchesClosest(ev.target, INTERACTIVE_SELECTOR)) {
        return;
      }

      var cardEl = container && container.querySelector ? container.querySelector('.swipe-card') : null;
      if (!cardEl) return;

      markUserActivated();
      drag.active = true;
      drag.pointerId = ev.pointerId;
      drag.startX = ev.clientX;
      drag.startY = ev.clientY;
      drag.startTime = Date.now();
      drag.lastX = ev.clientX;
      drag.lastTime = drag.startTime;
      drag.vx = 0;
      drag.dx = 0;
      drag.dy = 0;
      drag.maxMove = 0;
      drag.intent = 'none';
      drag.cardEl = cardEl;
    }

    function onCardPointerMove(ev) {
      if (!drag.active || ev.pointerId !== drag.pointerId || !drag.cardEl) return;
      var now = Date.now();
      var dx = ev.clientX - drag.startX;
      var dy = ev.clientY - drag.startY;
      var dist = Math.sqrt(dx * dx + dy * dy);
      if (dist > drag.maxMove) drag.maxMove = dist;

      var dt = Math.max(1, now - drag.lastTime);
      var instVx = (ev.clientX - drag.lastX) / dt;
      drag.vx = drag.vx * 0.4 + instVx * 0.6;
      drag.lastX = ev.clientX;
      drag.lastTime = now;
      drag.dx = dx;
      drag.dy = dy;

      if (drag.intent === 'none') {
        if (dist < INTENT_LOCK_PX) return;
        if (Math.abs(dx) > 1.2 * Math.abs(dy)) {
          drag.intent = 'horizontal';
          if (drag.cardEl.classList) drag.cardEl.classList.add('is-dragging');
          if (typeof drag.cardEl.setPointerCapture === 'function') {
            try { drag.cardEl.setPointerCapture(ev.pointerId); } catch (e) {}
          }
        } else {
          drag.intent = 'vertical';
          resetDragState();
          return;
        }
      }

      if (drag.intent === 'horizontal') {
        var reduced = prefersReducedMotion();
        setCssVar(drag.cardEl, '--drag-x', (reduced ? Math.max(-48, Math.min(48, dx)) : dx).toFixed(1) + 'px');
        setCssVar(drag.cardEl, '--drag-y', (reduced ? 0 : dy * 0.18).toFixed(1) + 'px');
        var rot = reduced ? 0 : Math.max(-18, Math.min(18, dx * 0.045));
        setCssVar(drag.cardEl, '--drag-rot', rot.toFixed(2) + 'deg');

        var stampRight = dx >= STAMP_START_PX ? Math.min(1, (dx - STAMP_START_PX) / 75) : 0;
        var stampLeft = dx <= -STAMP_START_PX ? Math.min(1, (-dx - STAMP_START_PX) / 75) : 0;
        setCssVar(drag.cardEl, '--stamp-right', stampRight.toFixed(3));
        setCssVar(drag.cardEl, '--stamp-left', stampLeft.toFixed(3));
      }
    }

    function releasePointerSafely(cardEl, pointerId) {
      if (cardEl && typeof cardEl.releasePointerCapture === 'function' && pointerId != null) {
        try { cardEl.releasePointerCapture(pointerId); } catch (e) {}
      }
    }

    function onCardPointerCancel(ev) {
      if (!drag.active || ev.pointerId !== drag.pointerId) return;
      var cardEl = drag.cardEl;
      releasePointerSafely(cardEl, drag.pointerId);
      resetDragState();
      resetCardVars(cardEl);
    }

    function onCardPointerUp(ev) {
      if (!drag.active || ev.pointerId !== drag.pointerId) return;
      var cardEl = drag.cardEl;
      var dx = drag.dx;
      var maxMove = drag.maxMove;
      var intent = drag.intent;
      var duration = Math.max(1, Date.now() - drag.startTime);
      var vx = drag.vx;
      var avgVx = dx / duration;

      releasePointerSafely(cardEl, drag.pointerId);
      if (cardEl && cardEl.classList) cardEl.classList.remove('is-dragging');
      resetDragState();

      if (maxMove > 6) {
        suppressClickUntil = Date.now() + 350;
      }

      if (intent === 'horizontal') {
        var rect = (cardEl && typeof cardEl.getBoundingClientRect === 'function') ? cardEl.getBoundingClientRect() : null;
        var cardW = (rect && rect.width > 0) ? rect.width : 340;
        var distThreshold = Math.max(COMMIT_MIN_PX, cardW * COMMIT_WIDTH_RATIO);
        var byDist = Math.abs(dx) >= distThreshold;
        var byVel = Math.abs(dx) >= VELOCITY_MIN_DX &&
          ((Math.abs(vx) >= VELOCITY_MIN_PX_MS && vx * dx > 0) || Math.abs(avgVx) >= VELOCITY_MIN_PX_MS);

        if (byDist || byVel) {
          var dir = dx > 0 ? 'right' : 'left';
          if (dir === 'right' && dwellLocked) {
            resetCardVars(cardEl);
            return;
          }
          commitDirection(dir);
          return;
        }
        resetCardVars(cardEl);
        return;
      }

      if (intent === 'none' && maxMove < 6 && duration < 300) {
        suppressClickUntil = Date.now() + 350;
        flip();
        return;
      }

      resetCardVars(cardEl);
    }

    /* ---------- DOM Rendering ---------- */
    function renderShell() {
      if (!container) return;
      var headerExtra = o.headerExtraHtml ? String(o.headerExtraHtml) : '';
      var audioBtnHtml = showAutoAudioToggle
        ? '<button type="button" class="swipe-audio-toggle' + (autoAudio ? ' is-active' : '') + '" data-swipe-audio aria-pressed="' + (autoAudio ? 'true' : 'false') + '">' +
            '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-speaker"/></svg>' +
            '<span class="swipe-audio-label">' + (autoAudio ? 'Tự đọc: Bật' : 'Tự đọc: Tắt') + '</span>' +
          '</button>'
        : '';

      container.innerHTML =
        '<div class="swipe-deck-shell">' +
          '<div class="swipe-progress-row">' +
            '<span class="swipe-counter tabular-num"></span>' +
            '<div class="swipe-progress-tools">' + headerExtra + audioBtnHtml + '</div>' +
          '</div>' +
          '<div class="swipe-stack"></div>' +
          '<p class="swipe-dwell-hint field-hint" hidden>Xem lại đáp án một chút trước khi chuyển tiếp...</p>' +
          '<div class="swipe-controls" role="group" aria-label="Điều khiển vuốt thẻ từ vựng">' +
            '<button type="button" class="swipe-btn swipe-btn-left" data-swipe-action="left">← Chưa nhớ</button>' +
            '<button type="button" class="swipe-btn swipe-btn-undo" data-swipe-action="undo" disabled>' +
              '<svg class="icon icon-sm" aria-hidden="true"><use href="#i-undo"/></svg>' +
              '<span>Hoàn tác</span>' +
            '</button>' +
            '<button type="button" class="swipe-btn swipe-btn-right" data-swipe-action="right">Đã nhớ →</button>' +
          '</div>' +
          '<p class="kbd-hint">Space lật thẻ · ← Chưa nhớ · → Đã nhớ · Z hoàn tác · R nghe lại</p>' +
          '<div class="sr-only swipe-live" aria-live="polite" aria-atomic="true"></div>' +
        '</div>';

      attachContainerListeners();
      renderCurrentCard({ autoSpeak: true, focusCard: false });
    }

    function renderCurrentCard(renderOpts) {
      var ro = renderOpts || {};
      updateProgressUi();
      syncUndoButton();
      syncDwellUi();
      syncAudioToggleUi();

      if (!container || !container.querySelector) return;
      var stackEl = container.querySelector('.swipe-stack');
      if (!stackEl) return;

      if (!queue.length) {
        stackEl.innerHTML = '';
        return;
      }

      var entry = queue[0];
      var nextEntry = queue.length > 1 ? queue[1] : null;
      var isUnseenZeroRev = hasZeroReviewCount(entry.card) && (entry.requeuedCount || 0) === 0;
      var posRevCard = !isUnseenZeroRev && hasPositiveReviewCount(entry.card);
      var isCardIntro = !!(isUnseenZeroRev || (entry.isIntroCard && !posRevCard) || (isIntro && !posRevCard && entry.isNewWord));
      entry.isIntroCard = isCardIntro;
      if (isUnseenZeroRev) entry.isNewWord = true;
      var showIntroFront = !!(isCardIntro && (entry.requeuedCount || 0) === 0);
      var allowFrontAudio = !!shouldAutoSpeakFrontFn(entry.card, entry);
      var needsActivationCue = !!(autoAudio && allowFrontAudio && !hasUserActivation());

      var ctx = {
        isIntro: isIntro,
        isIntroCard: isCardIntro,
        isRequeued: entry.requeuedCount > 0,
        needsActivationCue: needsActivationCue,
        remaining: queue.length,
        doneCount: doneCount,
        parkedCount: parkedCount,
        initialCount: initialCount
      };

      var underHtml = '';
      if (nextEntry) {
        var underInner = renderUnderFn
          ? renderUnderFn(nextEntry.card, nextEntry)
          : '<div class="swipe-under-inner"></div>';
        underHtml = '<div class="swipe-card-under" aria-hidden="true">' + underInner + '</div>';
      }

      var baseFrontHtml = (showIntroFront && renderIntroFrontFn)
        ? renderIntroFrontFn(entry.card, entry, ctx)
        : renderFrontFn(entry.card, entry, ctx);

      // Universal Opus P0-4 safeguard: ANY first-exposure card with reviewCount === 0 MUST show its Intro Face (never hidden-word recall)
      if ((isUnseenZeroRev || (showIntroFront && !posRevCard)) && baseFrontHtml.indexOf('srs-word') === -1) {
        var vf = extractCardVocabFields(entry.card);
        if (vf.en) {
          var metaBits = [];
          if (vf.pos) metaBits.push(vf.pos);
          if (vf.ipa) metaBits.push(vf.ipa);
          baseFrontHtml +=
            '<div class="swipe-face-copy">' +
              '<p class="srs-word">' + escapeHtml(vf.en) + '</p>' +
              (metaBits.length ? '<p class="meta-line">' + escapeHtml(metaBits.join(' · ')) + '</p>' : '') +
              (vf.vi ? '<p class="srs-vi">' + escapeHtml(vf.vi) + '</p>' : '') +
              (vf.example ? '<p class="vocab-example">"' + escapeHtml(vf.example) + '"</p>' : '') +
            '</div>';
        }
      }

      var hasInlineAudioCue = baseFrontHtml.indexOf('data-swipe-activate-audio') !== -1 || baseFrontHtml.indexOf('data-speak') !== -1;
      var cueHtml = (needsActivationCue && !hasInlineAudioCue)
        ? '<button type="button" class="text-action swipe-activate-cue" data-swipe-activate-audio>Chạm để nghe</button>'
        : '';

      var frontHtml = baseFrontHtml + cueHtml;
      var backHtml = renderBackFn(entry.card, entry, ctx);

      stackEl.innerHTML =
        underHtml +
        '<article class="swipe-card" data-card-mode="' + (isCardIntro ? 'intro' : 'review') + '" tabindex="0" role="region" aria-label="Thẻ từ vựng. Nhấn Space để lật, mũi tên trái chưa nhớ, mũi tên phải đã nhớ">' +
          '<span class="swipe-stamp swipe-stamp-left" aria-hidden="true">Chưa nhớ · Hỏi lại</span>' +
          '<span class="swipe-stamp swipe-stamp-right" aria-hidden="true">Đã nhớ · Lên cấp</span>' +
          '<div class="swipe-flipper' + (isFlipped ? ' is-flipped' : '') + '">' +
            '<div class="swipe-face swipe-face-front">' + frontHtml + '</div>' +
            '<div class="swipe-face swipe-face-back">' + backHtml + '</div>' +
          '</div>' +
        '</article>';

      var cardEl = stackEl.querySelector('.swipe-card');
      if (cardEl) {
        resetCardVars(cardEl);
        cardEl.addEventListener('pointerdown', onCardPointerDown);
        cardEl.addEventListener('pointermove', onCardPointerMove);
        cardEl.addEventListener('pointerup', onCardPointerUp);
        cardEl.addEventListener('pointercancel', onCardPointerCancel);
      }

      syncFaceInert();
      if (onExposeCardFn && !exposedIds[entry.id]) {
        exposedIds[entry.id] = true;
        try { onExposeCardFn(entry.card, entry); } catch (e) {}
      }
      if (typeof o.onRenderCard === 'function' && cardEl) {
        o.onRenderCard(cardEl, entry.card, entry);
      }

      if (ro.focusCard && cardEl && typeof cardEl.focus === 'function') {
        try { cardEl.focus({ preventScroll: true }); } catch (e) {}
      }

      if (ro.autoSpeak !== false) {
        maybeAutoSpeakFront();
      }
    }

    function setFlipped(nextVal) {
      if (!queue.length) return;
      isFlipped = !!nextVal;
      if (container && container.querySelector) {
        var flipper = container.querySelector('.swipe-flipper');
        if (flipper && flipper.classList) {
          flipper.classList.toggle('is-flipped', isFlipped);
        }
        syncFaceInert();
      }
      if (isFlipped) {
        maybeAutoSpeakOnFlip();
      }
      if (typeof o.onFlip === 'function') {
        o.onFlip(isFlipped, queue[0].card, queue[0]);
      }
    }

    function flip() {
      if (destroyed || isAnimating || !queue.length) return false;
      markUserActivated();
      setFlipped(!isFlipped);
      return isFlipped;
    }

    function computeRequeueOffset(entry, queueLen) {
      if (queueLen <= 0) return 0;
      var step = 3 + ((entry.leftCountThisSession + totalRequeues) % 3); // 3, 4, or 5
      return Math.min(queueLen, step);
    }

    function snapshotPreSwipe(entry) {
      return {
        queue: queue.slice(),
        entryRef: entry,
        entryLapsed: entry.lapsedThisSession,
        entryLeftCount: entry.leftCountThisSession,
        entryRequeuedCount: entry.requeuedCount,
        entryCardLogged: entry.cardLogged,
        doneCount: doneCount,
        parkedCount: parkedCount,
        parkedCardsLen: parkedCards.length,
        totalRequeues: totalRequeues,
        completed: completed
      };
    }

    function finishSessionIfEmpty() {
      if (queue.length > 0) return false;
      completed = true;
      buffer.flush();
      updateProgressUi();
      syncUndoButton();
      announce('Hoàn thành phiên học ' + doneCount + ' từ.');
      if (typeof o.onComplete === 'function') {
        o.onComplete({
          doneCount: doneCount,
          parkedCount: parkedCount,
          parkedCards: parkedCards.slice(),
          initialCount: initialCount
        });
      }
      return true;
    }

    function executeSwipeCommit(dir, focusNext) {
      if (destroyed || !queue.length) {
        isAnimating = false;
        return;
      }

      // Flush any previous buffered swipe BEFORE staging the new swipe
      buffer.flush();

      var entry = queue[0];
      var decision = mapSwipe({
        dir: dir,
        card: entry.card,
        isIntro: !!(isIntro || entry.isIntroCard),
        isNewWord: !!(entry.isNewWord || hasZeroReviewCount(entry.card)),
        lapsedThisSession: entry.lapsedThisSession,
        leftCountThisSession: entry.leftCountThisSession
      });

      var prevSnapshot = snapshotPreSwipe(entry);

      // 1-card-left left-swipe guard: dwell 1.5s on back instead of jarring loop (unless 3rd left -> park!)
      if (dir === 'left' && queue.length === 1 && !decision.park && decision.requeue) {
        entry.leftCountThisSession += 1;
        if (decision.rating === 1) entry.lapsedThisSession = true;
        if (decision.shouldLogCard) entry.cardLogged = true;
        entry.requeuedCount += 1;
        totalRequeues += 1;

        buffer.stage({
          entry: entry,
          decision: Object.assign({}, decision, { dir: dir }),
          dir: dir,
          prevSnapshot: prevSnapshot
        });

        isAnimating = false;
        var cardElDwell = container && container.querySelector ? container.querySelector('.swipe-card') : null;
        resetCardVars(cardElDwell);
        setFlipped(true);
        syncUndoButton();

        if (dwellMs > 0 && animate) {
          dwellLocked = true;
          syncDwellUi();
          dwellTimer = setTimeout(function () {
            dwellTimer = null;
            dwellLocked = false;
            syncDwellUi();
          }, dwellMs);
          if (dwellTimer && typeof dwellTimer.unref === 'function') {
            try { dwellTimer.unref(); } catch (e) {}
          }
        }

        announce('Chưa nhớ. Xem đáp án rồi bấm Đã nhớ khi sẵn sàng.');
        if (typeof o.onSwipe === 'function') {
          o.onSwipe(entry.card, Object.assign({}, decision, { dir: dir }), getState());
        }
        return;
      }

      // Mutate queue & session counters
      queue.shift();
      var finalDecision = Object.assign({}, decision, { dir: dir });

      if (dir === 'left') {
        entry.leftCountThisSession += 1;
        if (finalDecision.rating === 1) entry.lapsedThisSession = true;
        if (finalDecision.shouldLogCard) entry.cardLogged = true;

        if (finalDecision.park || (finalDecision.requeue && totalRequeues >= maxRequeues)) {
          finalDecision.requeue = false;
          finalDecision.park = true;
          parkedCount += 1;
          parkedCards.push(entry.card);
        } else if (finalDecision.requeue) {
          entry.requeuedCount += 1;
          totalRequeues += 1;
          var insertAt = computeRequeueOffset(entry, queue.length);
          queue.splice(insertAt, 0, entry);
        }
      } else {
        if (finalDecision.shouldLogCard) entry.cardLogged = true;
        doneCount += 1;
      }

      // Stage into Pending-Commit Buffer immediately (Undo cancels cleanly!)
      buffer.stage({
        entry: entry,
        decision: finalDecision,
        dir: dir,
        prevSnapshot: prevSnapshot
      });

      if (typeof o.onSwipe === 'function') {
        o.onSwipe(entry.card, finalDecision, getState());
      }

      function afterFlyOut() {
        isAnimating = false;
        isFlipped = false;
        if (queue.length === 0) {
          finishSessionIfEmpty();
          return;
        }
        renderCurrentCard({ autoSpeak: true, focusCard: !!focusNext });
        if (finalDecision.park) {
          announce('Để dành ngày mai, còn ' + queue.length + ' thẻ.');
        } else if (dir === 'left') {
          announce('Chưa nhớ, hỏi lại sau, còn ' + queue.length + ' thẻ.');
        } else {
          announce('Đã nhớ, còn ' + queue.length + ' thẻ.');
        }
      }

      var cardEl = container && container.querySelector ? container.querySelector('.swipe-card') : null;
      if (!animate || !cardEl) {
        afterFlyOut();
        return;
      }

      isAnimating = true;
      var reduced = prefersReducedMotion();
      if (dir === 'left') {
        setCssVar(cardEl, '--stamp-left', '1');
        setCssVar(cardEl, '--stamp-right', '0');
      } else {
        setCssVar(cardEl, '--stamp-right', '1');
        setCssVar(cardEl, '--stamp-left', '0');
      }

      var doneCalled = false;
      var finishFly = function () {
        if (doneCalled) return;
        doneCalled = true;
        if (flyTimer !== null) {
          clearTimeout(flyTimer);
          flyTimer = null;
        }
        if (cardEl && typeof cardEl.removeEventListener === 'function') {
          cardEl.removeEventListener('transitionend', onTransEnd);
        }
        pendingFlyCleanup = null;
        if (!destroyed) afterFlyOut();
      };
      var onTransEnd = function (ev) {
        if (ev && ev.target !== cardEl) return;
        finishFly();
      };
      pendingFlyCleanup = function () {
        doneCalled = true;
        if (cardEl && typeof cardEl.removeEventListener === 'function') {
          cardEl.removeEventListener('transitionend', onTransEnd);
        }
      };

      if (typeof cardEl.addEventListener === 'function') {
        cardEl.addEventListener('transitionend', onTransEnd);
      }
      if (cardEl.classList) {
        if (reduced) {
          cardEl.classList.add('is-fading-out');
        } else {
          cardEl.classList.add(dir === 'left' ? 'is-flying-left' : 'is-flying-right');
        }
      }

      flyTimer = setTimeout(finishFly, reduced ? REDUCED_FADE_MS : FLY_FALLBACK_MS);
      if (flyTimer && typeof flyTimer.unref === 'function') {
        try { flyTimer.unref(); } catch (e) {}
      }
    }

    function commitDirection(dir, commitOpts) {
      if (destroyed || isAnimating || !queue.length) return false;
      if (dir !== 'left' && dir !== 'right') return false;
      if (dir === 'right' && dwellLocked) return false;
      markUserActivated();

      var co = commitOpts || {};
      var entry = queue[0];

      // 700ms flash-reveal guard: pre-flip right swipe on new or young card (box <= 2)
      var needsFlashReveal = dir === 'right' &&
        !isFlipped &&
        (entry.isNewWord || entry.box <= 2) &&
        !co.skipFlashReveal &&
        animate &&
        flashRevealMs > 0;

      if (needsFlashReveal) {
        isAnimating = true;
        var cardEl = container && container.querySelector ? container.querySelector('.swipe-card') : null;
        resetCardVars(cardEl);
        setFlipped(true);
        flashTimer = setTimeout(function () {
          flashTimer = null;
          if (destroyed) return;
          executeSwipeCommit(dir, !!co.focusNext);
        }, flashRevealMs);
        if (flashTimer && typeof flashTimer.unref === 'function') {
          try { flashTimer.unref(); } catch (e) {}
        }
        return true;
      }

      executeSwipeCommit(dir, !!co.focusNext);
      return true;
    }

    function undo() {
      if (destroyed) return false;
      var dropped = buffer.cancel();
      if (!dropped || !dropped.prevSnapshot) return false;

      clearTransientTimers();
      isAnimating = false;

      var snap = dropped.prevSnapshot;
      queue = snap.queue.slice();
      snap.entryRef.lapsedThisSession = snap.entryLapsed;
      snap.entryRef.leftCountThisSession = snap.entryLeftCount;
      snap.entryRef.requeuedCount = snap.entryRequeuedCount;
      snap.entryRef.cardLogged = snap.entryCardLogged;
      doneCount = snap.doneCount;
      parkedCount = snap.parkedCount;
      parkedCards.length = snap.parkedCardsLen;
      totalRequeues = snap.totalRequeues;
      completed = snap.completed;
      isFlipped = false;

      renderCurrentCard({ autoSpeak: false, focusCard: true });
      announce('Đã hoàn tác');
      if (typeof o.onUndo === 'function') {
        o.onUndo(snap.entryRef.card, getState());
      }
      return true;
    }

    function flush() {
      // If a flash-reveal timer was mid-flight during navigation/mode-switch, finish committing synchronously
      if (flashTimer !== null) {
        clearTimeout(flashTimer);
        flashTimer = null;
        isAnimating = false;
        if (queue.length > 0) {
          var prevAnimate = animate;
          animate = false;
          executeSwipeCommit('right', false);
          animate = prevAnimate;
        }
      }
      return buffer.flush();
    }

    function setAutoAudio(enabled) {
      autoAudio = !!enabled;
      saveAutoAudioPref(autoAudio);
      syncAudioToggleUi();
      return autoAudio;
    }

    function refreshCurrentCard() {
      if (destroyed || !queue.length) return;
      renderCurrentCard({ autoSpeak: false, focusCard: false });
    }

    function getRemainingEntries() {
      return queue.slice();
    }

    /* ---------- Event Listeners & Cleanup ---------- */
    var onContainerClick = function (ev) {
      if (destroyed) return;

      if (Date.now() < suppressClickUntil && !matchesClosest(ev.target, INTERACTIVE_SELECTOR)) {
        ev.preventDefault();
        ev.stopPropagation();
        return;
      }

      var actCue = ev.target && ev.target.closest ? ev.target.closest('[data-swipe-activate-audio]') : null;
      if (actCue) {
        markUserActivated();
        if (!actCue.hasAttribute('data-speak')) {
          speakCurrent();
        }
        return;
      }

      var speakTrigger = ev.target && ev.target.closest ? ev.target.closest('[data-speak]') : null;
      if (speakTrigger) {
        markUserActivated();
        return;
      }

      var audBtn = ev.target && ev.target.closest ? ev.target.closest('[data-swipe-audio]') : null;
      if (audBtn) {
        markUserActivated();
        setAutoAudio(!autoAudio);
        if (autoAudio && queue.length) {
          var cur = queue[0];
          if (isFlipped || shouldAutoSpeakFrontFn(cur.card, cur)) {
            speakCurrent();
          }
        }
        return;
      }

      var actionBtn = ev.target && ev.target.closest ? ev.target.closest('[data-swipe-action]') : null;
      if (actionBtn) {
        markUserActivated();
        var act = actionBtn.getAttribute('data-swipe-action');
        if (act === 'left') commitDirection('left', { focusNext: false });
        else if (act === 'right') commitDirection('right', { focusNext: false });
        else if (act === 'undo') undo();
        return;
      }

      var flipTrigger = ev.target && ev.target.closest ? ev.target.closest('[data-swipe-flip]') : null;
      if (flipTrigger) {
        markUserActivated();
        flip();
      }
    };

    var onDocumentKeydown = function (ev) {
      if (destroyed || ev.defaultPrevented) return;
      if (!isActiveFn()) return;
      if (isEditableElement(ev.target)) return;

      var key = ev.key || '';
      var code = ev.code || '';

      // NEVER bind Backspace as Undo! Only KeyZ (with or without Ctrl/Meta)
      if ((code === 'KeyZ' || key === 'z' || key === 'Z') && !ev.altKey) {
        if (buffer.hasPending()) {
          ev.preventDefault();
          markUserActivated();
          undo();
        }
        return;
      }

      if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
      if (!queue.length) return;

      var tag = ev.target && ev.target.tagName ? String(ev.target.tagName).toLowerCase() : '';
      if (code === 'Space' || key === ' ') {
        if (tag === 'button' || tag === 'a') return;
        ev.preventDefault();
        markUserActivated();
        flip();
        return;
      }

      if (key === 'ArrowLeft') {
        if (matchesClosest(ev.target, '[role="tablist"]')) return;
        ev.preventDefault();
        markUserActivated();
        commitDirection('left', { focusNext: true });
        return;
      }

      if (key === 'ArrowRight') {
        if (matchesClosest(ev.target, '[role="tablist"]')) return;
        ev.preventDefault();
        markUserActivated();
        commitDirection('right', { focusNext: true });
        return;
      }

      if (code === 'KeyR' || key === 'r' || key === 'R') {
        ev.preventDefault();
        markUserActivated();
        speakCurrent();
      }
    };

    var onVisibilityChange = function () {
      var doc = getDoc();
      if (doc && doc.visibilityState === 'hidden') {
        flush();
      }
    };

    var onPageHide = function () {
      flush();
    };

    var containerBound = false;
    function attachContainerListeners() {
      if (!container || containerBound) return;
      containerBound = true;
      if (typeof container.addEventListener === 'function') {
        container.addEventListener('click', onContainerClick, true);
      }
    }

    var docRef = getDoc();
    var winRef = getWin();
    if (docRef && typeof docRef.addEventListener === 'function') {
      docRef.addEventListener('keydown', onDocumentKeydown);
      docRef.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (winRef && typeof winRef.addEventListener === 'function') {
      winRef.addEventListener('pagehide', onPageHide);
    }

    if (container && queue.length > 0) {
      renderShell();
    }

    function destroy() {
      if (destroyed) return;
      flush();
      destroyed = true;
      clearTransientTimers();
      if (container && containerBound && typeof container.removeEventListener === 'function') {
        container.removeEventListener('click', onContainerClick, true);
      }
      containerBound = false;
      if (docRef && typeof docRef.removeEventListener === 'function') {
        docRef.removeEventListener('keydown', onDocumentKeydown);
        docRef.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (winRef && typeof winRef.removeEventListener === 'function') {
        winRef.removeEventListener('pagehide', onPageHide);
      }
    }

    return {
      swipe: function (dir, swipeOpts) { return commitDirection(dir, swipeOpts); },
      flip: flip,
      undo: undo,
      flush: flush,
      speakCurrent: speakCurrent,
      setAutoAudio: setAutoAudio,
      refreshCurrentCard: refreshCurrentCard,
      getRemainingEntries: getRemainingEntries,
      getState: getState,
      destroy: destroy
    };
  }

  return {
    mapSwipe: mapSwipe,
    createPendingBuffer: createPendingBuffer,
    createController: createController
  };
});
