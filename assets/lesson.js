/* English Learning App | Focused 4-Step Lesson Workbench Controller (lesson.html)
 * Supports: Odd Lesson Days, Even Practice/Review Hub Days, Milestone Exam Days, Stage Skip Challenge.
 * Features: Split-Data Async Loader, Media Prefetch, Documentary Photos + Brilliant SVG Diagrams,
 * Offline Learner Memory Anchor ("Đổi ảnh"), Visual Active Recall ("Ảnh → Từ"), 4-Rating SRS,
 * Quick Concept Check, Personal Notes, Roleplay, Dictation Cloze, Offline MediaRecorder,
 * Guided Practice (first-attempt scoring, Word-level Diff), Exam Mode (Palette, Flag, Timer), Draft Autosave.
 * Strictly CSP-safe: zero inline styles, zero inline event attributes.
 */
(function () {
  'use strict';

  var DB = window.EngDB;
  var DATA = window.EngData;
  var AUDIO = window.EngAudio;
  var RECORDER = window.EngRecorder;
  var VISUAL = window.EngVocabVisual;

  var PASS_RATIO = 0.7;
  var SKIP_PASS_RATIO = 0.8;
  var REVIEW_MODE_KEY = 'ela_review_mode';
  var MEDIA_PREFS_KEY = 'ela_media_prefs';
  var MAX_CUSTOM_IMG_BYTES = 80 * 1024;
  var SAFE_DATA_IMAGE_RE = /^data:image\/(?:webp|jpeg|jpg|png|gif);base64,[A-Za-z0-9+/=]+$/i;

  var TYPES = [
    { key: 'mc', field: 'multipleChoice', block: 'ex-block-mc', label: 'Trắc nghiệm' },
    { key: 'fill', field: 'fillBlank', block: 'ex-block-fill', label: 'Điền từ' },
    { key: 'build', field: 'sentenceBuild', block: 'ex-block-build', label: 'Ghép câu' },
    { key: 'trans', field: 'transformation', block: 'ex-block-transform', label: 'Viết lại câu' },
    { key: 'review', field: 'review', block: 'ex-block-review', label: 'Ôn tập' }
  ];

  var TAB_ORDER = ['vocab', 'grammar', 'dialogue', 'practice'];
  var BLANK_G = /_{2,}/g;
  var BLANK_RE = /_{2,}/;

  var STOPWORDS = {
    the: 1, and: 1, that: 1, this: 1, with: 1, from: 1, have: 1, has: 1, had: 1,
    will: 1, would: 1, could: 1, should: 1, are: 1, were: 1, was: 1, been: 1,
    for: 1, not: 1, you: 1, your: 1, they: 1, them: 1, their: 1, our: 1, his: 1,
    her: 1, she: 1, him: 1, its: 1, about: 1, into: 1, over: 1, very: 1, just: 1,
    like: 1, what: 1, when: 1, where: 1, which: 1, there: 1, here: 1, then: 1, than: 1
  };

  /* ---------- runtime state ---------- */
  var INDEX = null;
  var TOTAL_DAYS = 180;
  var D = null;
  var SKIP_STAGE = 0;
  var ALL_DAY_VOCAB = [];
  var CORE_VOCAB = [];
  var EXTENDED_VOCAB = [];
  var activeVocabTier = 'core';
  var isDebriefEvenDay = false;
  var VOCAB_ITEMS = [];
  var VOCAB_BY_WORD = {};
  var VOCAB_BY_VID = {};
  var HAS_DIALOGUE = false;

  var activeTab = 'vocab';
  var visitedTabs = { vocab: true };
  var vocabInteractedSet = new Set();
  var localStepDone = { vocab: false, grammar: false, dialogue: false, practice: false };
  var hasConceptCheckQuestion = false;
  var reviewMode = loadReviewMode();
  var deckRecallMode = 'word';
  var vocabViewMode = 'deck';
  var lastActiveSrsSurface = '';

  var customMediaMap = {};
  var mediaPrefs = loadMediaPrefs();
  var activeMediaVocab = null;
  var lastMediaOpener = null;

  var busyFlags = { warmup: false, evenSrs: false, practice: false };

  var warmupState = {
    queue: [], index: 0, open: false, revealed: false, feedback: null, pendingDecision: null,
    done: 0, parked: 0, initialCount: 0, streakBumped: false, typingInput: '', swipeRunEnd: 0
  };
  var evenSrsState = {
    queue: [], index: 0, revealed: false, feedback: null, pendingDecision: null,
    done: 0, parked: 0, initialCount: 0, streakBumped: false, typingInput: '', meta: null, swipeRunEnd: 0
  };

  var deckState = {
    queue: [], index: 0, flipped: false, completed: false,
    done: 0, parked: 0, initialCount: 0, typingFeedback: null, typingInput: '', pendingDecision: null
  };
  var deckSwipeCtrl = null;
  var warmupSwipeCtrl = null;
  var evenSwipeCtrl = null;
  var lessonToastTimer = null;
  var dayVocabSeeded = false;

  var dlgMode = 'listen';
  var dlgPlaying = false;
  var dlgSeqHandle = null;
  var roleplayToken = 0;
  var roleplayTimer = null;
  var roleplayContinueHandler = null;
  var mutedSpeaker = '';
  var dictationItems = [];
  var recTimerInterval = null;
  var recStartMs = 0;
  var recLastCleanup = null;

  var ALL_EX = { mc: [], fill: [], build: [], trans: [], review: [] };
  var EX = { mc: [], fill: [], build: [], trans: [], review: [] };
  var compactScope = false;
  var practiceMode = 'guided';
  var focusView = 'focus';
  var flatQuestions = [];
  var focusCursor = 0;
  var skippedQids = new Set();
  var deferredLoopActive = false;
  var victoryOpen = false;
  var comboCount = 0;
  var maxCombo = 0;
  var lastSubmitStats = null;
  var examStarted = false;
  var examSelectedScope = 'standard';
  var buildState = [];
  var firstAttempt = {};
  var latestAttempt = {};
  var promotedMistakes = {};
  var checkedMap = {};
  var flagsSet = new Set();
  var submitted = false;
  var submitCount = 0;
  var lastWrong = [];
  var focusedQ = null;

  var timerRunning = false;
  var timerSecondsLeft = 35 * 60;
  var timerInterval = null;

  var activeSecondsBuffer = 0;
  var studyTickInterval = null;

  var waitingSwWorker = null;
  var swReloading = false;

  /* ---------- helpers ---------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function pad2(n) { return n < 10 ? '0' + n : String(n); }
  function stripHtml(s) { return String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/\*\*/g, ''); }
  function mdInline(s) {
    return DB.sanitizeCurriculumHtml(esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>'));
  }
  function setText(id, v) { var el = $(id); if (el) el.textContent = v; }
  function setStatus(id, msg, kind) {
    var el = $(id);
    if (!el) return;
    el.textContent = msg || '';
    el.classList.remove('is-ok', 'is-error');
    if (kind === 'ok') el.classList.add('is-ok');
    else if (kind === 'error') el.classList.add('is-error');
  }
  function setLabel(el, txt) {
    if (!el) return;
    var l = el.querySelector('.btn-label');
    if (l) l.textContent = txt; else el.textContent = txt;
  }
  function each(list, fn) { Array.prototype.forEach.call(list, fn); }
  function closest(el, sel) { return el && el.closest ? el.closest(sel) : null; }
  function icon(name, cls) {
    return '<svg class="icon' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }
  function vocabKey(en) { return String(en || '').trim().toLowerCase(); }
  function vidOf(v) { return (v && (v.vid || vocabKey(v.en))) || ''; }
  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, ctx = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(ctx, args); }, ms);
    };
  }
  function countBlanks(s) { var m = String(s == null ? '' : s).match(BLANK_G); return m ? m.length : 0; }
  function promptOf(q) { return q.sentence || q.q || q.question || q.prompt || q.text || ''; }
  function questionKey(type, i, q) {
    if (q && q.qid) return String(q.qid);
    return 'd' + (D ? D.day : 1) + '-' + type + '-' + i;
  }
  function qEl(type, i) { return $('q-' + type + '-' + i); }
  function homeHref(hash) {
    return (DATA && typeof DATA.getCleanHomeUrl === 'function')
      ? DATA.getCleanHomeUrl(hash)
      : ('index.html' + (hash ? '#' + hash.replace(/^#/, '') : ''));
  }
  function lessonHref(dayNum, hash, extra) {
    return (DATA && typeof DATA.getCleanLessonUrl === 'function')
      ? DATA.getCleanLessonUrl(dayNum, hash, extra)
      : ('lesson.html?day=' + dayNum + (hash ? '#' + hash.replace(/^#/, '') : ''));
  }
  function speakText(text) {
    if (!text) return;
    stopDialogue();
    if (AUDIO && typeof AUDIO.speak === 'function') AUDIO.speak(stripHtml(text));
  }

  function stampStageOnDom(stageNum) {
    var st = Math.max(1, Math.min(6, parseInt(stageNum, 10) || 1));
    if (document.documentElement) document.documentElement.setAttribute('data-stage', String(st));
    if (document.body) document.body.setAttribute('data-stage', String(st));
    try { localStorage.setItem('ela_last_stage_v1', String(st)); } catch (e) {}
  }

  function setHiddenAndInert(el, hide) {
    if (!el) return;
    var h = !!hide;
    el.hidden = h;
    try { el.inert = h; } catch (e) {}
    if (h && typeof el.setAttribute === 'function') el.setAttribute('inert', '');
    else if (!h && typeof el.removeAttribute === 'function') el.removeAttribute('inert');
  }

  function pureEnglishSpeakText(rawEn) {
    var plain = stripHtml(rawEn || '').trim();
    var colonIdx = plain.indexOf(':');
    if (colonIdx > 0 && colonIdx < 42) {
      var prefix = plain.slice(0, colonIdx);
      if (/[\u00C0-\u1EF9]/.test(prefix)) {
        plain = plain.slice(colonIdx + 1).trim();
      }
    }
    return plain;
  }

  function speakerAvatar(name) {
    var raw = String(name || '').trim();
    if (!raw) return 'A';
    var parts = raw.split(/\s+/).map(function (p) {
      return p.replace(/[^A-Za-z0-9\u00C0-\u1EF9]/g, '');
    }).filter(Boolean);
    if (parts.length >= 2) {
      return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
    }
    var word = parts[0] || 'A';
    return word.length >= 2
      ? (word.charAt(0).toUpperCase() + word.charAt(1).toLowerCase())
      : word.charAt(0).toUpperCase();
  }

  function speakerTone(name, speakerIdx) {
    var s = String(name || '');
    var h = 0;
    for (var i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    return String(((h + (speakerIdx || 0)) % 6) + 1);
  }

  function getSwipeDeck() {
    return (window.EngSwipeDeck && typeof window.EngSwipeDeck.createController === 'function')
      ? window.EngSwipeDeck
      : null;
  }

  function showLessonToast(msg, kind) {
    if (!msg) return;
    var region = $('toast-region');
    if (!region && document && document.body && typeof document.createElement === 'function') {
      region = document.createElement('div');
      region.id = 'toast-region';
      region.className = 'toast-region';
      region.setAttribute('aria-live', 'polite');
      region.setAttribute('aria-atomic', 'true');
      document.body.appendChild(region);
    }
    if (!region) return;
    if (lessonToastTimer) clearTimeout(lessonToastTimer);
    region.innerHTML = '<div class="inline-toast' + (kind === 'error' ? ' is-error' : ' is-ok') + '">' + esc(msg) + '</div>';
    lessonToastTimer = setTimeout(function () {
      lessonToastTimer = null;
      if (region) region.innerHTML = '';
    }, 2800);
  }

  /* ---------- Cloud Sync Lifecycle Helpers ---------- */
  function getCloudSync() {
    return (window.EngCloudSync && typeof window.EngCloudSync === 'object') ? window.EngCloudSync : null;
  }

  function updateCloudSessionBusy() {
    var cs = getCloudSync();
    if (!cs || typeof cs.setSessionBusy !== 'function') return;
    var isBusy = !!(busyFlags.warmup || busyFlags.evenSrs || busyFlags.practice);
    try { cs.setSessionBusy(isBusy); } catch (e) {}
  }

  function setBusyFlag(key, val) {
    busyFlags[key] = !!val;
    updateCloudSessionBusy();
  }

  function triggerCloudSyncSoon() {
    var cs = getCloudSync();
    if (!cs) return;
    try {
      if (typeof cs.syncSoon === 'function') cs.syncSoon();
      else if (typeof cs.syncNow === 'function') cs.syncNow({ reason: 'lesson_activity' });
    } catch (e) {}
  }

  /* ---------- Review Mode & Media Prefs ---------- */
  function normalizeRecallMode(mode, fallback) {
    if (mode === 'visual' || mode === 'typing' || mode === 'word') return mode;
    return fallback || 'visual';
  }

  function recallModeLabel(mode) {
    if (mode === 'typing') return 'Nghe → Gõ từ';
    if (mode === 'word') return 'Từ → Nghĩa';
    return 'Ảnh → Từ';
  }

  function loadReviewMode() {
    try {
      var stored = localStorage.getItem(REVIEW_MODE_KEY);
      if (stored === 'word' || stored === 'visual' || stored === 'typing') return stored;
    } catch (e) {}
    return 'visual';
  }

  function saveReviewMode(mode) {
    reviewMode = normalizeRecallMode(mode, 'visual');
    try { localStorage.setItem(REVIEW_MODE_KEY, reviewMode); } catch (e) {}
    syncEvenReviewModeUI();
  }

  function syncEvenReviewModeUI() {
    var seg = $('even-review-mode-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-even-review-mode]'), function (b) {
        var on = b.getAttribute('data-even-review-mode') === reviewMode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    var warmStage = $('odd-warmup-stage');
    if (warmStage) {
      each(warmStage.querySelectorAll('[data-warmup-review-mode]'), function (b) {
        var on = b.getAttribute('data-warmup-review-mode') === reviewMode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
  }

  function loadMediaPrefs() {
    var fromDb = {};
    if (DB && typeof DB.getSetting === 'function') {
      try {
        var stored = DB.getSetting('mediaPrefs');
        if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
          fromDb = Object.assign({}, stored);
        }
      } catch (e) {}
    }
    try {
      var raw = localStorage.getItem(MEDIA_PREFS_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          var merged = Object.assign({}, parsed, fromDb);
          if (DB && typeof DB.setSetting === 'function') {
            var res = DB.setSetting('mediaPrefs', merged);
            if (res && res.ok) {
              try { localStorage.removeItem(MEDIA_PREFS_KEY); } catch (err) {}
            }
          }
          return merged;
        }
      }
    } catch (e) {}
    return fromDb;
  }

  function saveMediaPrefs() {
    if (DB && typeof DB.setSetting === 'function') {
      try {
        var res = DB.setSetting('mediaPrefs', Object.assign({}, mediaPrefs));
        if (res && res.ok) return;
      } catch (e) {}
    }
    try { localStorage.setItem(MEDIA_PREFS_KEY, JSON.stringify(mediaPrefs)); } catch (e) {}
  }

  /* ---------- Feature #5: Custom Media DB + Brilliant SVG Diagram Renderer ---------- */
  function getCustomMediaDb() {
    if (window.VocabDB && typeof window.VocabDB.getAllCustomVocabImages === 'function') return window.VocabDB;
    if (window.EngDB && typeof window.EngDB.getAllCustomVocabImages === 'function') return window.EngDB;
    return null;
  }

  function loadCustomMediaMap() {
    var api = getCustomMediaDb();
    if (!api || typeof api.getAllCustomVocabImages !== 'function') {
      return Promise.resolve(customMediaMap);
    }
    return Promise.resolve(api.getAllCustomVocabImages()).then(function (map) {
      customMediaMap = (map && typeof map === 'object') ? map : {};
      return customMediaMap;
    }).catch(function () {
      customMediaMap = {};
      return customMediaMap;
    });
  }

  function getConceptsApi() {
    if (window.VocabConcepts && typeof window.VocabConcepts.renderConceptSvg === 'function') {
      return window.VocabConcepts;
    }
    if (window.EngVocabVisual && typeof window.EngVocabVisual.renderConceptSvg === 'function') {
      return window.EngVocabVisual;
    }
    return null;
  }

  function buildManifestEntry(v) {
    return {
      vid: vidOf(v),
      kind: v.kind || (v.diagram ? 'diagram' : (v.concept ? 'concept' : (v.img ? 'photo' : 'diagram'))),
      diagram: v.diagram || null,
      concept: v.concept || null,
      en: v.en || '',
      vi: v.vi || '',
      pos: v.pos || '',
      cefr: v.cefr || ''
    };
  }

  function renderVocabDiagramHtml(v, opts) {
    var o = opts || {};
    var conceptsApi = getConceptsApi();
    var manifestEntry = buildManifestEntry(v);
    var vocabArg = o.hideWord ? Object.assign({}, v, { hideWord: true }) : v;

    if (conceptsApi && typeof conceptsApi.renderConceptSvg === 'function') {
      var svgMarkup = conceptsApi.renderConceptSvg(vocabArg, manifestEntry, { hideWord: !!o.hideWord });
      if (svgMarkup && typeof svgMarkup === 'string') {
        var cls = 'vocab-media vocab-media--diagram' +
          (o.compact ? ' vocab-media--compact' : '') +
          (o.hideWord ? ' vocab-media--clue' : '');
        return '<figure class="' + cls + '">' +
          svgMarkup +
        '</figure>';
      }
    }
    if (VISUAL && typeof VISUAL.renderConceptCard === 'function') {
      return VISUAL.renderConceptCard(v, o);
    }
    return '';
  }

  function renderCustomPhotoHtml(v, dataUrl, opts) {
    var o = opts || {};
    var cls = 'vocab-media vocab-media--custom' +
      (o.compact ? ' vocab-media--compact' : '') +
      (o.hideWord ? ' vocab-media--clue' : '');
    var altText = o.hideWord
      ? 'Ảnh ghi nhớ gợi ý từ vựng'
      : ('Ảnh ghi nhớ cá nhân: ' + (v.en || 'từ vựng'));
    return '<figure class="' + cls + '">' +
      '<img class="vocab-photo" src="' + esc(dataUrl) + '" width="480" height="320" alt="' + esc(altText) + '">' +
    '</figure>';
  }

  function renderVocabMediaHtml(v, opts) {
    if (!v) return '';
    var o = opts || {};
    var vid = vidOf(v);

    if (vid && mediaPrefs[vid] === 'diagram') {
      return renderVocabDiagramHtml(v, o);
    }

    var customRec = vid && customMediaMap[vid];
    if (customRec && typeof customRec.dataUrl === 'string' && SAFE_DATA_IMAGE_RE.test(customRec.dataUrl)) {
      return renderCustomPhotoHtml(v, customRec.dataUrl, o);
    }

    if (v.kind === 'diagram' || (v.diagram && !v.img)) {
      return renderVocabDiagramHtml(v, o);
    }

    if (v.img && VISUAL && typeof VISUAL.renderCardMedia === 'function') {
      return VISUAL.renderCardMedia(v, o);
    }

    return renderVocabDiagramHtml(v, o);
  }

  /* ---------- Client-Side Canvas Compression (480x320 <= 80KB) ---------- */
  function estimateDataUrlBytes(dataUrl) {
    var comma = dataUrl.indexOf(',');
    if (comma === -1) return dataUrl.length;
    var b64 = dataUrl.slice(comma + 1);
    return Math.ceil((b64.length * 3) / 4);
  }

  function compressImageToDataUrl(fileOrBlob) {
    return new Promise(function (resolve, reject) {
      if (!fileOrBlob || !fileOrBlob.type || fileOrBlob.type.indexOf('image/') !== 0) {
        reject(new Error('Tệp không phải định dạng hình ảnh hợp lệ.'));
        return;
      }
      var objUrl = URL.createObjectURL(fileOrBlob);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(objUrl);
        try {
          var targetW = 480;
          var targetH = 320;
          var canvas = document.createElement('canvas');
          canvas.width = targetW;
          canvas.height = targetH;
          var ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh cục bộ.'));
            return;
          }

          var sw = img.naturalWidth || img.width || targetW;
          var sh = img.naturalHeight || img.height || targetH;
          var targetRatio = targetW / targetH;
          var srcRatio = sw / sh;
          var sx = 0, sy = 0, cw = sw, ch = sh;
          if (srcRatio > targetRatio) {
            cw = Math.round(sh * targetRatio);
            sx = Math.round((sw - cw) / 2);
          } else if (srcRatio < targetRatio) {
            ch = Math.round(sw / targetRatio);
            sy = Math.round((sh - ch) / 2);
          }

          var isDarkTheme = document.documentElement && document.documentElement.getAttribute('data-theme') === 'dark';
          ctx.fillStyle = isDarkTheme ? '#131D31' : '#F1F4F7';
          ctx.fillRect(0, 0, targetW, targetH);
          ctx.drawImage(img, sx, sy, cw, ch, 0, 0, targetW, targetH);

          var qualities = [0.82, 0.72, 0.62, 0.50, 0.40, 0.32];
          var dataUrl = '';
          var probeWebp = canvas.toDataURL('image/webp', 0.8);
          var mime = probeWebp.indexOf('data:image/webp') === 0 ? 'image/webp' : 'image/jpeg';

          for (var i = 0; i < qualities.length; i++) {
            dataUrl = canvas.toDataURL(mime, qualities[i]);
            if (estimateDataUrlBytes(dataUrl) <= MAX_CUSTOM_IMG_BYTES) break;
          }

          if (!SAFE_DATA_IMAGE_RE.test(dataUrl) || estimateDataUrlBytes(dataUrl) > MAX_CUSTOM_IMG_BYTES) {
            reject(new Error('Ảnh sau khi nén vẫn vượt quá 80 KB. Hãy thử ảnh gọn hơn.'));
            return;
          }
          resolve({ dataUrl: dataUrl, bytes: estimateDataUrlBytes(dataUrl) });
        } catch (err) {
          reject(new Error('Không thể nén hình ảnh trên trình duyệt này.'));
        }
      };
      img.onerror = function () {
        URL.revokeObjectURL(objUrl);
        reject(new Error('Không thể đọc tệp hình ảnh đã chọn.'));
      };
      img.src = objUrl;
    });
  }

  /* ---------- Learner Memory Anchor Dialog ("Đổi ảnh") ---------- */
  function isMediaDialogOpen() {
    var dlg = $('vocab-media-dialog');
    return !!(dlg && (dlg.open || dlg.getAttribute('data-open') === '1'));
  }

  function renderMediaDialogPreview() {
    var prev = $('media-dialog-preview');
    if (!prev || !activeMediaVocab) return;
    prev.innerHTML = renderVocabMediaHtml(activeMediaVocab, { eager: true });
    if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
      VISUAL.attachImageFallbackHandler(prev);
    }
  }

  function openMediaDialogForVocab(v, opener) {
    var dlg = $('vocab-media-dialog');
    if (!dlg || !v) return;
    lastMediaOpener = opener || document.activeElement;
    activeMediaVocab = v;
    setText('media-dialog-word-meta', [v.en, v.vi].filter(Boolean).join(' · '));
    setStatus('media-dialog-status', '', '');
    renderMediaDialogPreview();

    if (typeof dlg.showModal === 'function') {
      try {
        if (!dlg.open) dlg.showModal();
      } catch (e) {
        dlg.setAttribute('open', '');
      }
    } else {
      dlg.setAttribute('open', '');
    }
    dlg.setAttribute('data-open', '1');
    document.body.classList.add('modal-open');
  }

  function closeMediaDialog() {
    var dlg = $('vocab-media-dialog');
    if (!dlg) return;
    var pasteZone = $('media-paste-zone');
    if (pasteZone) pasteZone.classList.remove('is-dragover');
    if (typeof dlg.close === 'function' && dlg.open) {
      try { dlg.close(); } catch (e) {}
    }
    dlg.removeAttribute('open');
    dlg.removeAttribute('data-open');
    activeMediaVocab = null;
    if (!document.querySelector('.modal:not([hidden])')) {
      document.body.classList.remove('modal-open');
    }
    var opener = lastMediaOpener;
    lastMediaOpener = null;
    if (opener && typeof opener.focus === 'function') {
      try {
        if (!document.body || typeof document.body.contains !== 'function' || document.body.contains(opener)) {
          opener.focus();
        }
      } catch (e) {}
    }
  }

  function refreshLessonMediaViews() {
    renderVocabGrid();
    var deck = $('vocab-deck');
    if (deck && !deck.hidden) {
      if (deckSwipeCtrl && typeof deckSwipeCtrl.refreshCurrentCard === 'function') {
        deckSwipeCtrl.refreshCurrentCard();
      } else {
        renderVocabDeck();
      }
    }
    var evenStage = $('even-srs-stage');
    if (evenStage && D && D.isPractice) {
      if (evenSwipeCtrl && typeof evenSwipeCtrl.refreshCurrentCard === 'function') {
        evenSwipeCtrl.refreshCurrentCard();
      } else {
        renderInlineSrsStage(evenStage, evenSrsState, 'even');
      }
    }
    var warmStage = $('odd-warmup-stage');
    if (warmStage && warmupState.open) {
      if (warmupSwipeCtrl && typeof warmupSwipeCtrl.refreshCurrentCard === 'function') {
        warmupSwipeCtrl.refreshCurrentCard();
      } else {
        renderInlineSrsStage(warmStage, warmupState, 'warmup');
      }
    }
  }

  function handleCustomImageFile(fileOrBlob) {
    if (!activeMediaVocab) return;
    var vid = vidOf(activeMediaVocab);
    if (!vid) return;
    setStatus('media-dialog-status', 'Đang nén ảnh về 480×320...', '');

    compressImageToDataUrl(fileOrBlob).then(function (res) {
      var api = getCustomMediaDb();
      var saveP = (api && typeof api.saveCustomVocabImage === 'function')
        ? Promise.resolve(api.saveCustomVocabImage(vid, res.dataUrl))
        : Promise.resolve({ ok: true });

      return saveP.then(function (saveRes) {
        if (saveRes && saveRes.ok === false) {
          throw new Error(saveRes.error || 'Không thể lưu ảnh vào bộ nhớ thiết bị.');
        }
        delete mediaPrefs[vid];
        saveMediaPrefs();
        customMediaMap[vid] = { vid: vid, dataUrl: res.dataUrl, updatedAt: new Date().toISOString() };
        renderMediaDialogPreview();
        refreshLessonMediaViews();
        var kb = Math.max(1, Math.round(res.bytes / 1024));
        setStatus('media-dialog-status', 'Đã lưu ảnh ghi nhớ (' + kb + ' KB, hoạt động 100% offline).', 'ok');
      });
    }).catch(function (err) {
      setStatus('media-dialog-status', (err && err.message) || 'Không thể lưu hình ảnh.', 'error');
    });
  }

  function initMediaDialogEvents() {
    var dlg = $('vocab-media-dialog');
    if (!dlg) return;

    var closeBtn = $('media-dialog-close');
    if (closeBtn) closeBtn.addEventListener('click', closeMediaDialog);
    dlg.addEventListener('cancel', function (ev) {
      ev.preventDefault();
      closeMediaDialog();
    });
    dlg.addEventListener('click', function (ev) {
      if (ev.target === dlg) closeMediaDialog();
    });

    var uploadBtn = $('media-upload-btn');
    var fileInp = $('media-file-input');
    if (uploadBtn && fileInp) {
      uploadBtn.addEventListener('click', function () {
        fileInp.value = '';
        fileInp.click();
      });
      fileInp.addEventListener('change', function () {
        var f = fileInp.files && fileInp.files[0];
        if (f) handleCustomImageFile(f);
      });
    }

    var diagBtn = $('media-diagram-btn');
    if (diagBtn) {
      diagBtn.addEventListener('click', function () {
        if (!activeMediaVocab) return;
        var vid = vidOf(activeMediaVocab);
        if (!vid) return;
        mediaPrefs[vid] = 'diagram';
        saveMediaPrefs();
        renderMediaDialogPreview();
        refreshLessonMediaViews();
        setStatus('media-dialog-status', 'Đã chuyển sang sơ đồ khái niệm cho từ này.', 'ok');
      });
    }

    var resetBtn = $('media-reset-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', function () {
        if (!activeMediaVocab) return;
        var vid = vidOf(activeMediaVocab);
        if (!vid) return;
        var prevPref = mediaPrefs[vid];
        var prevCustom = customMediaMap[vid];
        var api = getCustomMediaDb();
        var delP = (api && typeof api.deleteCustomVocabImage === 'function')
          ? Promise.resolve(api.deleteCustomVocabImage(vid))
          : Promise.resolve({ ok: true });
        delP.then(function (res) {
          if (res && res.ok === false) {
            throw new Error(res.error || 'Không thể xóa ảnh cá nhân khỏi thiết bị.');
          }
          delete mediaPrefs[vid];
          saveMediaPrefs();
          delete customMediaMap[vid];
          renderMediaDialogPreview();
          refreshLessonMediaViews();
          setStatus('media-dialog-status', 'Đã khôi phục ảnh mặc định.', 'ok');
        }).catch(function (err) {
          if (prevPref !== undefined) mediaPrefs[vid] = prevPref;
          if (prevCustom !== undefined) customMediaMap[vid] = prevCustom;
          renderMediaDialogPreview();
          refreshLessonMediaViews();
          setStatus('media-dialog-status', (err && err.message) || 'Không thể khôi phục ảnh mặc định. Vui lòng thử lại.', 'error');
        });
      });
    }

    var pasteZone = $('media-paste-zone');
    if (pasteZone) {
      pasteZone.addEventListener('dragenter', function (ev) {
        ev.preventDefault();
        pasteZone.classList.add('is-dragover');
      });
      pasteZone.addEventListener('dragover', function (ev) {
        ev.preventDefault();
        pasteZone.classList.add('is-dragover');
      });
      pasteZone.addEventListener('dragleave', function (ev) {
        if (ev.target === pasteZone || (pasteZone.contains && !pasteZone.contains(ev.relatedTarget))) {
          pasteZone.classList.remove('is-dragover');
        }
      });
      pasteZone.addEventListener('drop', function (ev) {
        ev.preventDefault();
        pasteZone.classList.remove('is-dragover');
        var files = ev.dataTransfer && ev.dataTransfer.files;
        if (files && files.length) {
          handleCustomImageFile(files[0]);
        }
      });
    }

    document.addEventListener('paste', function (ev) {
      if (!isMediaDialogOpen() || !activeMediaVocab) return;
      var items = ev.clipboardData && ev.clipboardData.items;
      if (!items || !items.length) return;
      for (var i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.indexOf('image/') === 0) {
          var blob = items[i].getAsFile();
          if (blob) {
            ev.preventDefault();
            handleCustomImageFile(blob);
            return;
          }
        }
      }
    });
  }

  /* ---------- Scrolled Header, Theme & Font Size ---------- */
  function initScrolledHeader() {
    var topbar = $('topbar');
    if (!topbar) return;
    function syncScroll() {
      topbar.classList.toggle('is-scrolled', (window.scrollY || 0) > 4);
    }
    syncScroll();
    window.addEventListener('scroll', syncScroll, { passive: true });
  }

  function applyTheme(t) {
    var theme = t === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', theme);
    var btn = $('theme-toggle');
    if (btn) btn.setAttribute('aria-pressed', theme === 'dark' ? 'true' : 'false');
    var moreMenu = $('lesson-more-menu');
    if (moreMenu) {
      var lbl = moreMenu.querySelector('[data-more-theme-label]');
      if (lbl) lbl.textContent = theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối';
    }
  }
  function applyFontSize(fs) {
    var size = (fs === 'sm' || fs === 'lg') ? fs : 'md';
    document.documentElement.setAttribute('data-font-size', size);
  }
  function initTheme() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t !== 'dark' && t !== 'light') t = DB.getTheme();
    applyTheme(t);
    var btn = $('theme-toggle');
    if (btn) {
      btn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        DB.setTheme(next);
        applyTheme(next);
      });
    }
  }

  /* ---------- PWA Update & DB Status Banners ---------- */
  function showPwaUpdateBanner(worker) {
    waitingSwWorker = worker;
    var b = $('pwa-update-banner');
    if (b) b.hidden = false;
  }
  function initServiceWorker() {
    var updBtn = $('pwa-update-btn');
    if (updBtn) {
      updBtn.addEventListener('click', function () {
        if (waitingSwWorker) waitingSwWorker.postMessage({ type: 'SKIP_WAITING' });
        else window.location.reload();
      });
    }
    var dis = $('pwa-update-dismiss');
    if (dis) dis.addEventListener('click', function () { var b = $('pwa-update-banner'); if (b) b.hidden = true; });

    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (swReloading) return;
      swReloading = true;
      window.location.reload();
    });
    navigator.serviceWorker.register('sw.js').then(function (reg) {
      if (!reg) return;
      if (reg.waiting) showPwaUpdateBanner(reg.waiting);
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state === 'installed' && navigator.serviceWorker.controller) showPwaUpdateBanner(nw);
        });
      });
      if (typeof reg.update === 'function') reg.update().catch(function () {});
    }).catch(function () {});
  }

  function initDbStatusBanner() {
    var rb = $('db-reload-btn');
    if (rb) rb.addEventListener('click', function () { window.location.reload(); });
    function onSt(st) {
      var b = $('db-status-banner');
      if (!b || !st) return;
      if (st.status === 'versionchange' || st.status === 'blocked' || st.status === 'error') {
        setText('db-status-msg', st.message || 'Cơ sở dữ liệu thay đổi từ tab khác. Hãy tải lại trang.');
        b.hidden = false;
      } else if (st.status === 'ready') {
        b.hidden = true;
      }
    }
    if (typeof DB.onStatusChange === 'function') DB.onStatusChange(onSt);
  }

  /* ---------- Active Study Time Tracker ---------- */
  function flushStudyTime(forcePartial) {
    if (activeSecondsBuffer >= 60) {
      var mins = Math.floor(activeSecondsBuffer / 60);
      activeSecondsBuffer -= mins * 60;
      DB.logStudyMinutes(mins);
    } else if (forcePartial && activeSecondsBuffer >= 30) {
      var frac = Math.round((activeSecondsBuffer / 60) * 10) / 10;
      activeSecondsBuffer = 0;
      DB.logStudyMinutes(frac);
    }
  }

  function startStudyTimer() {
    if (studyTickInterval) clearInterval(studyTickInterval);
    studyTickInterval = setInterval(function () {
      if (document.visibilityState === 'visible') {
        activeSecondsBuffer += 10;
        if (activeSecondsBuffer >= 60) flushStudyTime(false);
      }
    }, 10000);
  }

  /* ---------- Query Params ---------- */
  function parseParams() {
    var sp = new URLSearchParams(location.search || '');
    var dayNum = parseInt(sp.get('day') || '1', 10);
    if (!(dayNum >= 1 && dayNum <= TOTAL_DAYS)) dayNum = 1;
    var skip = parseInt(sp.get('skipStage') || '0', 10);
    if (!(skip >= 1 && skip <= 6)) skip = 0;
    return { day: dayNum, skipStage: skip };
  }

  /* ---------- Header, Bookmark & Cheat Sheet ---------- */
  function updateHeaderProgress() {
    var fill = $('lesson-header-progress-fill');
    if (!fill || !fill.style || typeof fill.style.setProperty !== 'function' || !D) return;
    var avail = availableTabs();
    var doneSteps = getMergedLessonSteps();
    var pct = 0;
    if (submitted) {
      pct = 100;
    } else if (activeTab === 'practice') {
      var totalQ = totalQuestions();
      if (totalQ > 0) {
        var doneQ = (practiceMode === 'guided')
          ? flatQuestions.filter(function (it) { return !!checkedMap[it.qidStr]; }).length
          : countAnswered();
        var prevStepsRatio = Math.max(0, avail.indexOf('practice')) / Math.max(1, avail.length);
        var practiceWeight = 1 / Math.max(1, avail.length);
        pct = Math.round((prevStepsRatio + (doneQ / totalQ) * practiceWeight) * 100);
      }
    } else if (avail.length > 0) {
      var doneCnt = avail.filter(function (t) { return !!doneSteps[t]; }).length;
      var activeRatio = Math.max(0, avail.indexOf(activeTab)) / avail.length;
      pct = Math.round(Math.max(doneCnt / avail.length, activeRatio * 0.85) * 100);
    }
    pct = Math.max(0, Math.min(100, pct));
    fill.style.setProperty('--p', pct + '%');
  }

  function closeMoreMenu(restoreFocus) {
    var menu = $('lesson-more-menu');
    var btn = $('lesson-more-btn');
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    if (btn) {
      btn.setAttribute('aria-expanded', 'false');
      if (restoreFocus && typeof btn.focus === 'function') {
        try { btn.focus(); } catch (e) {}
      }
    }
  }

  function renderHeader() {
    var back = $('back-to-roadmap');
    if (back) back.setAttribute('href', homeHref('/roadmap'));

    var dayLabelParts = ['Ngày ' + pad2(D.day), D.cefr];
    if (SKIP_STAGE) dayLabelParts.push('Vượt chặng ' + SKIP_STAGE);
    else if (D.isExam) dayLabelParts.push('Thi cột mốc');
    else if (isDebriefEvenDay) dayLabelParts.push('Tổng kết đề ' + pad2(D.reviewOfDay || (D.day - 1)));
    else if (D.isPractice) dayLabelParts.push('Ôn ngày ' + pad2(D.reviewOfDay || (D.day - 1)));

    var subParts = dayLabelParts.slice();
    if (D.titleEn) subParts.push(D.titleEn);

    setText('lesson-day-label', dayLabelParts.join(' · '));
    var shortTitle = D.titleShort || D.title || '';
    var titleEl = $('lesson-title');
    if (titleEl) {
      titleEl.textContent = shortTitle;
      titleEl.setAttribute('title', D.title || shortTitle);
    }
    setText('lesson-sheet-title', D.title || shortTitle);
    setText('lesson-sub', subParts.join(' · '));
    document.title = 'Ngày ' + pad2(D.day) + ' | ' + (D.title || '') + ' | English Learning App';

    renderScoreBadge();
    renderDayBookmark();
    syncCheatSheetAvailability();
    updateHeaderProgress();
  }

  function renderScoreBadge() {
    if (!D) return;
    var sc = DB.getDayScoresMap()[D.day];
    var txt = sc ? ('Cao nhất ' + sc.score + '/' + sc.total) : 'Chưa chấm điểm';
    var st = DB.getStreak();
    if (st > 0) txt += ' · Chuỗi ' + st;
    setText('lesson-score-badge', txt);
  }

  function renderDayBookmark() {
    var btn = $('day-bookmark-btn');
    var on = D ? DB.isBookmarked('day', String(D.day)) : false;
    if (btn && D) {
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      btn.innerHTML = icon(on ? 'bookmark-fill' : 'bookmark', 'icon-sm');
    }
    var moreMenu = $('lesson-more-menu');
    if (moreMenu) {
      var lbl = moreMenu.querySelector('[data-more-bookmark-label]');
      if (lbl) lbl.textContent = on ? 'Bỏ đánh dấu bài học' : 'Đánh dấu bài học';
    }
  }

  function syncCheatSheetAvailability() {
    var btn = $('open-cheat-sheet-btn');
    var modal = $('cheat-sheet-modal');
    var disable = (practiceMode === 'exam') || (SKIP_STAGE > 0);
    if (btn) {
      btn.hidden = disable;
      btn.disabled = disable;
    }
    var moreMenu = $('lesson-more-menu');
    if (moreMenu) {
      var csProxy = moreMenu.querySelector('[data-more-action="cheat-sheet"]');
      if (csProxy) {
        csProxy.hidden = disable;
        csProxy.disabled = disable;
      }
    }
    if (disable && modal && !modal.hidden) closeModal(modal);
  }

  var lastModalOpener = null;
  function getFocusableElements(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    var raw = container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
    return Array.prototype.filter.call(raw, function (el) {
      return !el.hidden && !el.disabled && el.getAttribute('aria-hidden') !== 'true';
    });
  }
  function trapModalFocus(modalEl, ev) {
    if (!modalEl || modalEl.hidden || ev.key !== 'Tab') return;
    var sheet = modalEl.querySelector('.modal-sheet') || modalEl;
    var items = getFocusableElements(sheet);
    if (!items.length) {
      ev.preventDefault();
      return;
    }
    var first = items[0];
    var last = items[items.length - 1];
    var active = document.activeElement;
    if (ev.shiftKey) {
      if (active === first || (sheet.contains && !sheet.contains(active))) {
        ev.preventDefault();
        if (last.focus) last.focus();
      }
    } else if (active === last || (sheet.contains && !sheet.contains(active))) {
      ev.preventDefault();
      if (first.focus) first.focus();
    }
  }
  function openModal(el, opener) {
    if (!el) return;
    lastModalOpener = opener || document.activeElement;
    el.hidden = false;
    document.body.classList.add('modal-open');
    var first = el.querySelector('button:not([data-close-modal])');
    if (first && first.focus) setTimeout(function () { first.focus(); }, 0);
  }
  function closeModal(el) {
    if (!el || el.hidden) return;
    el.hidden = true;
    if (!isMediaDialogOpen()) document.body.classList.remove('modal-open');
    var opener = lastModalOpener;
    lastModalOpener = null;
    if (opener && opener.focus) {
      try { opener.focus(); } catch (e) {}
    }
  }

  function populateCheatSheet() {
    var body = $('cheat-sheet-body');
    if (!body || !D) return;
    var g = D.grammar || {};
    var cm = g.commonMistake;
    body.innerHTML =
      '<h3 class="section-heading">' + esc(stripHtml(g.point || 'Ngữ pháp bài học')) + '</h3>' +
      '<div class="grammar-explanation">' + DB.sanitizeCurriculumHtml(g.explanation || '') + '</div>' +
      (cm ? (
        '<div class="mistake">' +
          '<p class="mistake-row mistake-wrong">' + mdInline(cm.wrong || '') + '</p>' +
          '<p class="mistake-row mistake-right">' + mdInline(cm.right || '') + '</p>' +
          (cm.note ? '<p class="mistake-note">' + mdInline(cm.note) + '</p>' : '') +
        '</div>'
      ) : '') +
      (g.memoryTip ? '<div class="tip"><p>' + mdInline(g.memoryTip) + '</p></div>' : '');
  }

  function initHeaderTools() {
    var bmBtn = $('day-bookmark-btn');
    if (bmBtn) {
      bmBtn.addEventListener('click', function () {
        if (!D) return;
        DB.toggleBookmark('day', String(D.day));
        renderDayBookmark();
      });
    }

    var csModal = $('cheat-sheet-modal');
    var openCs = $('open-cheat-sheet-btn');
    var closeCs = $('close-cheat-sheet-btn');
    if (openCs && csModal) {
      openCs.addEventListener('click', function () {
        if (practiceMode === 'exam' || SKIP_STAGE > 0) return;
        populateCheatSheet();
        openModal(csModal, openCs);
      });
    }
    if (closeCs && csModal) closeCs.addEventListener('click', function () { closeModal(csModal); });
    if (csModal) {
      each(csModal.querySelectorAll('[data-close-modal]'), function (el) {
        el.addEventListener('click', function () { closeModal(csModal); });
      });
    }
    document.addEventListener('keydown', function (ev) {
      if (!csModal || csModal.hidden) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        closeModal(csModal);
        return;
      }
      if (ev.key === 'Tab') {
        trapModalFocus(csModal, ev);
      }
    });

    var moreBtn = $('lesson-more-btn');
    var moreMenu = $('lesson-more-menu');
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var openNext = moreMenu.hidden;
        moreMenu.hidden = !openNext;
        moreBtn.setAttribute('aria-expanded', openNext ? 'true' : 'false');
      });
      moreMenu.addEventListener('click', function (ev) {
        var actBtn = closest(ev.target, '[data-more-action]');
        if (!actBtn) return;
        var act = actBtn.getAttribute('data-more-action');
        closeMoreMenu(false);
        if (act === 'cheat-sheet') {
          var csTarget = $('open-cheat-sheet-btn');
          if (csTarget && !csTarget.disabled) csTarget.click();
        } else if (act === 'bookmark') {
          var bmTarget = $('day-bookmark-btn');
          if (bmTarget) bmTarget.click();
        } else if (act === 'theme') {
          var thTarget = $('theme-toggle');
          if (thTarget) thTarget.click();
        }
      });
      document.addEventListener('click', function (ev) {
        if (moreMenu.hidden) return;
        if (closest(ev.target, '#lesson-more-menu') || closest(ev.target, '#lesson-more-btn')) return;
        closeMoreMenu(false);
      });
      document.addEventListener('keydown', function (ev) {
        if (ev.key === 'Escape' && !moreMenu.hidden) {
          ev.preventDefault();
          closeMoreMenu(true);
        }
      });
    }
  }

  /* ---------- Sticky 4-Step Stepper & Local Step Progress ---------- */
  function availableTabs() {
    return TAB_ORDER.filter(function (t) {
      if (t === 'vocab' && D && D.isExam) return false;
      if (t === 'dialogue' && !HAS_DIALOGUE) return false;
      if (t === 'grammar' && SKIP_STAGE > 0) return false;
      return true;
    });
  }

  function getMergedLessonSteps() {
    var dbSteps = (D && DB && typeof DB.getLessonProgress === 'function')
      ? (DB.getLessonProgress(D.day).steps || {})
      : {};
    return {
      vocab: !!(dbSteps.vocab || localStepDone.vocab),
      grammar: !!(dbSteps.grammar || localStepDone.grammar),
      dialogue: !!(dbSteps.dialogue || localStepDone.dialogue),
      practice: !!(dbSteps.practice || localStepDone.practice)
    };
  }

  function persistLessonStep(stepName, extraOpts) {
    if (!D || SKIP_STAGE > 0) return;
    if (stepName && Object.prototype.hasOwnProperty.call(localStepDone, stepName)) {
      localStepDone[stepName] = true;
    }
    if (!submitted && DB && typeof DB.markLessonStep === 'function') {
      var opts = Object.assign({
        contentVersion: (DATA && typeof DATA.getContentVersion === 'function') ? DATA.getContentVersion() : '',
        practiceTotal: totalQuestions()
      }, extraOpts || {});
      DB.markLessonStep(D.day, stepName || null, opts);
    }
    updateStepperCheckmarks();
  }

  function trackVocabInteraction(key) {
    if (!D || SKIP_STAGE > 0) return;
    var normKey = String(key || '').trim().toLowerCase();
    if (normKey) vocabInteractedSet.add(normKey);
    var threshold = Math.min(3, Math.max(1, VOCAB_ITEMS.length));
    if (vocabInteractedSet.size >= threshold) {
      persistLessonStep('vocab', { lastTab: activeTab });
    } else {
      persistLessonStep(null, { lastTab: activeTab });
    }
  }

  function updateStepperCheckmarks() {
    var tabs = $('lesson-tabs');
    if (!tabs) return;
    var doneSteps = getMergedLessonSteps();
    var visibleOrder = 0;
    each(tabs.querySelectorAll('[data-tab]'), function (btn) {
      var t = btn.getAttribute('data-tab');
      if (!btn.hidden) visibleOrder++;
      var isAct = t === activeTab;
      var isDone = !!doneSteps[t];
      var isVis = !!visitedTabs[t];
      btn.classList.toggle('is-active', isAct);
      btn.classList.toggle('is-step-done', isDone);
      btn.classList.toggle('is-visited', isVis && !isAct && !isDone);
      btn.setAttribute('aria-selected', isAct ? 'true' : 'false');
      btn.setAttribute('tabindex', isAct ? '0' : '-1');
      var badge = btn.querySelector('.tab-no');
      if (badge) {
        var stepNumStr = btn.hidden ? (badge.getAttribute('data-step-no') || '') : String(visibleOrder);
        badge.setAttribute('data-step-no', stepNumStr);
        badge.textContent = isDone ? '✓' : stepNumStr;
      }
    });
    updateHeaderProgress();
  }

  function showTab(name, scroll, opts) {
    var avail = availableTabs();
    if (avail.indexOf(name) === -1) name = avail[0];
    activeTab = name;
    visitedTabs[name] = true;
    if (document.body) document.body.setAttribute('data-active-tab', name);
    closeMoreMenu(false);

    TAB_ORDER.forEach(function (t) {
      var p = $('tab-' + t);
      if (p) p.hidden = (t !== name);
    });

    if (!(opts && opts.isInitial)) {
      persistLessonStep(null, { lastTab: name });
    } else {
      updateStepperCheckmarks();
    }

    if (name !== 'vocab') {
      if (deckSwipeCtrl && typeof deckSwipeCtrl.flush === 'function') deckSwipeCtrl.flush();
      if (evenSwipeCtrl && typeof evenSwipeCtrl.flush === 'function') evenSwipeCtrl.flush();
    }
    if (name !== 'dialogue') {
      stopDialogue();
      resetRecorderUi();
    }
    if (name === 'practice' && !submitted) {
      setBusyFlag('practice', true);
    }
    updateHeaderProgress();
    if (scroll) {
      var sheet = $('lesson-sheet');
      if (sheet && sheet.scrollIntoView) sheet.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function initStepper() {
    var tabs = $('lesson-tabs');
    if (D.isPractice) {
      setText('tablabel-vocab', isDebriefEvenDay ? 'Từ đề thi' : 'Ôn SRS');
      setText('tablabel-grammar', 'Tóm tắt');
      setText('tablabel-dialogue', 'Chép chính tả');
      setText('tablabel-practice', 'Thực hành');
    } else if (D.isExam) {
      setText('tablabel-grammar', 'Trọng tâm');
      setText('tablabel-practice', 'Làm đề');
    }

    if (D.isExam) {
      var vocabTabBtn = tabs && tabs.querySelector('[data-tab="vocab"]');
      if (vocabTabBtn) {
        vocabTabBtn.hidden = true;
        vocabTabBtn.disabled = true;
      }
      var vocabPanelEl = $('tab-vocab');
      if (vocabPanelEl) vocabPanelEl.hidden = true;
    }

    if (SKIP_STAGE > 0) {
      var gramBtn = tabs && tabs.querySelector('[data-tab="grammar"]');
      if (gramBtn) {
        gramBtn.disabled = true;
        gramBtn.setAttribute('aria-disabled', 'true');
        gramBtn.setAttribute('title', 'Tạm khóa bảng ngữ pháp khi đang thi vượt giai đoạn');
      }
      var vocabPanel = $('tab-vocab');
      if (vocabPanel) {
        var vNext = vocabPanel.querySelector('[data-next-tab="grammar"]');
        if (vNext) {
          vNext.setAttribute('data-next-tab', 'practice');
          setLabel(vNext, 'Sang bài thi vượt giai đoạn');
        }
      }
    }

    if (!HAS_DIALOGUE) {
      var dlgBtn = tabs && tabs.querySelector('[data-tab="dialogue"]');
      if (dlgBtn) { dlgBtn.hidden = true; dlgBtn.disabled = true; }
      var empty = $('dialogue-empty'); if (empty) empty.hidden = false;
      var gramPanel = $('tab-grammar');
      if (gramPanel) {
        var nb = gramPanel.querySelector('[data-next-tab="dialogue"]');
        if (nb) {
          nb.setAttribute('data-next-tab', 'practice');
          setLabel(nb, D.isExam ? 'Sang phần Làm đề thi' : 'Sang bước tiếp: Bài tập');
        }
      }
    }

    if (tabs) {
      tabs.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-tab]');
        if (b && !b.disabled) showTab(b.getAttribute('data-tab'), false);
      });
      tabs.addEventListener('keydown', function (ev) {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return;
        var list = availableTabs();
        var i = Math.max(0, list.indexOf(activeTab));
        i = ev.key === 'ArrowRight' ? Math.min(list.length - 1, i + 1) : Math.max(0, i - 1);
        showTab(list[i], false);
        var nb = tabs.querySelector('[data-tab="' + list[i] + '"]');
        if (nb) nb.focus();
      });
    }

    document.addEventListener('click', function (ev) {
      var b = closest(ev.target, '[data-next-tab]');
      if (!b) return;
      var nextTab = b.getAttribute('data-next-tab');
      if (closest(b, '#tab-grammar') && (D.isPractice || !hasConceptCheckQuestion)) {
        persistLessonStep('grammar', { lastTab: nextTab });
      }
      showTab(nextTab, true);
    });

    window.addEventListener('hashchange', function () {
      if (SKIP_STAGE > 0) return;
      var nextHash = (location.hash || '').replace(/^#/, '').toLowerCase();
      if (availableTabs().indexOf(nextHash) !== -1 && nextHash !== activeTab) {
        showTab(nextHash, false);
      }
    });

    var hash = (location.hash || '').replace(/^#/, '').toLowerCase();
    var availInit = availableTabs();
    var initialTab = D.isExam ? 'practice' : (availInit[0] || 'vocab');
    if (SKIP_STAGE > 0) {
      initialTab = 'practice';
    } else if (availInit.indexOf(hash) !== -1) {
      initialTab = hash;
    } else if (!D.isExam && DB && typeof DB.getLessonProgress === 'function') {
      var savedProg = DB.getLessonProgress(D.day);
      if (savedProg && savedProg.hasProgress && availInit.indexOf(savedProg.lastTab) !== -1) {
        initialTab = savedProg.lastTab;
      }
    }
    showTab(initialTab, false, { isInitial: true });
  }

  /* ---------- Shared Inline SRS Card Renderer (Visual / Typing / Word Recall) ---------- */
  function enrichVocabRecord(rec) {
    var hit = (rec.vid && VOCAB_BY_VID[rec.vid]) || VOCAB_BY_WORD[vocabKey(rec.word || rec.en)] || null;
    if (hit) {
      return Object.assign({}, hit, {
        word: rec.word || vocabKey(hit.en),
        box: rec.box,
        dueDate: rec.dueDate,
        intervalDays: rec.intervalDays,
        lapses: rec.lapses,
        reviewCount: rec.reviewCount
      });
    }
    return {
      vid: rec.vid || rec.word,
      word: rec.word || vocabKey(rec.en),
      en: rec.word || rec.en || '',
      pos: '',
      ipa: '',
      vi: '',
      example: '',
      day: rec.day || 1,
      cefr: rec.cefr || 'A1',
      box: rec.box || 1,
      intervalDays: rec.intervalDays,
      lapses: rec.lapses,
      reviewCount: rec.reviewCount
    };
  }

  function renderWordDiffHtml(userStr, acceptedList) {
    if (!DB || typeof DB.wordDiff !== 'function') return '';
    var diff = DB.wordDiff(userStr, acceptedList);
    if (!diff || !diff.tokens || !diff.tokens.length) return '';
    return '<div class="word-diff" aria-label="So sánh từng từ với đáp án đúng">' +
      diff.tokens.map(function (tk) {
        if (tk.kind === 'del') return '<del class="diff-del"><span class="sr-only">Dư hoặc sai: </span>' + esc(tk.text) + '</del>';
        if (tk.kind === 'ins') return '<ins class="diff-ins"><span class="sr-only">Cần thêm: </span>' + esc(tk.text) + '</ins>';
        return '<span>' + esc(tk.text) + '</span>';
      }).join(' ') +
    '</div>';
  }

  function renderMemoryStrengthHtml(box) {
    var level = Math.max(0, Math.min(5, parseInt(box, 10) || 0));
    var segs = '';
    for (var i = 1; i <= 5; i++) {
      segs += '<span class="mem-seg' + (i <= level ? ' is-filled' : '') + '"></span>';
    }
    return '<span class="memory-strength" role="img" aria-label="Mức độ ghi nhớ ' + level + ' trên 5" title="Mức độ ghi nhớ: ' + level + '/5">' + segs + '</span>';
  }

  function renderRecallModeSegHtml(dataAttr, activeMode, ariaLabel) {
    var modes = [
      { key: 'visual', label: 'Ảnh → Từ' },
      { key: 'typing', label: 'Nghe → Gõ từ' },
      { key: 'word', label: 'Từ → Nghĩa' }
    ];
    return '<div class="segmented" role="group" aria-label="' + esc(ariaLabel || 'Chế độ lật thẻ từ vựng') + '">' +
      modes.map(function (m) {
        var on = activeMode === m.key;
        return '<button class="seg' + (on ? ' is-active' : '') + '" type="button" ' + dataAttr + '="' + m.key + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + m.label + '</button>';
      }).join('') +
    '</div>';
  }

  function resolveMistakeExpected(m) {
    var qObj = { sentence: m.prompt, answer: m.answer, options: m.options };
    if (m.part === 'mc' && DB && typeof DB.resolveMcExpectedOption === 'function') {
      var resolved = DB.resolveMcExpectedOption(qObj);
      if (resolved) return resolved;
    }
    return DB.displayAnswer(qObj);
  }

  function gradeVocabTyping(inputStr, expectedWord) {
    var raw = String(inputStr || '').trim();
    if (!raw) {
      return {
        ok: false,
        exact: false,
        text: 'Bạn chưa nhập từ. Xem đáp án bên dưới.',
        diffHtml: ''
      };
    }
    var match = (DB && typeof DB.vocabMatches === 'function')
      ? DB.vocabMatches(raw, expectedWord)
      : { ok: DB.normalizeAnswer(raw) === DB.normalizeAnswer(expectedWord), exact: DB.normalizeAnswer(raw) === DB.normalizeAnswer(expectedWord), distance: 0 };

    if (match.ok && match.exact) {
      return { ok: true, exact: true, text: 'Chính xác.', diffHtml: '' };
    }
    if (match.ok && !match.exact) {
      return {
        ok: true,
        exact: false,
        text: 'Gần đúng (chấp nhận lệch 1 ký tự chính tả). Từ chuẩn: ' + expectedWord + '.',
        diffHtml: renderWordDiffHtml(raw, [expectedWord])
      };
    }
    return {
      ok: false,
      exact: false,
      text: 'Chưa đúng chính tả. Xem đối chiếu bên dưới.',
      diffHtml: renderWordDiffHtml(raw, [expectedWord])
    };
  }

  function getInlineSwipeCtrl(scopeKey) {
    return scopeKey === 'warmup' ? warmupSwipeCtrl : evenSwipeCtrl;
  }

  function setInlineSwipeCtrl(scopeKey, ctrl) {
    if (scopeKey === 'warmup') warmupSwipeCtrl = ctrl;
    else evenSwipeCtrl = ctrl;
  }

  function mapSwipeFallback(params) {
    var api = getSwipeDeck();
    if (api && typeof api.mapSwipe === 'function') return api.mapSwipe(params);
    if (params.dir === 'left') {
      if (params.isIntro && params.isNewWord) {
        return { rating: null, requeue: true, park: false, shouldLogCard: false };
      }
      if (!params.lapsedThisSession) return { rating: 1, requeue: true, park: false, shouldLogCard: true };
      if ((params.leftCountThisSession || 0) >= 2) return { rating: null, requeue: false, park: true, shouldLogCard: false };
      return { rating: null, requeue: true, park: false, shouldLogCard: false };
    }
    return params.lapsedThisSession
      ? { rating: 2, requeue: false, park: false, shouldLogCard: false }
      : { rating: 3, requeue: false, park: false, shouldLogCard: true };
  }

  function syncAndDestroyInlineSwipe(stateObj, scopeKey, syncRemaining) {
    var ctrl = getInlineSwipeCtrl(scopeKey);
    if (!ctrl) return;
    setInlineSwipeCtrl(scopeKey, null);
    if (syncRemaining && typeof ctrl.flush === 'function') {
      ctrl.flush();
      var st = typeof ctrl.getState === 'function' ? ctrl.getState() : null;
      var remEntries = typeof ctrl.getRemainingEntries === 'function' ? ctrl.getRemainingEntries() : [];
      var runEnd = Math.max(stateObj.index, Math.min(stateObj.queue.length, stateObj.swipeRunEnd || stateObj.index));
      var mappedRem = remEntries.map(function (ent) {
        var orig = ent.card;
        orig._swipeMeta = {
          lapsedThisSession: !!ent.lapsedThisSession,
          leftCountThisSession: ent.leftCountThisSession || 0,
          requeuedCount: ent.requeuedCount || 0,
          cardLogged: !!ent.cardLogged
        };
        return orig;
      });
      stateObj.queue.splice(stateObj.index, runEnd - stateObj.index);
      for (var ri = 0; ri < mappedRem.length; ri++) {
        stateObj.queue.splice(stateObj.index + ri, 0, mappedRem[ri]);
      }
      if (st) {
        stateObj.done += st.doneCount || 0;
        stateObj.parked = (stateObj.parked || 0) + (st.parkedCount || 0);
      }
      stateObj.swipeRunEnd = stateObj.index + mappedRem.length;
    }
    if (typeof ctrl.destroy === 'function') ctrl.destroy();
  }

  function syncAndDestroyDeckSwipe(syncRemaining) {
    if (!deckSwipeCtrl) return;
    var ctrl = deckSwipeCtrl;
    deckSwipeCtrl = null;
    if (syncRemaining && typeof ctrl.flush === 'function') {
      ctrl.flush();
      var st = typeof ctrl.getState === 'function' ? ctrl.getState() : null;
      var remEntries = typeof ctrl.getRemainingEntries === 'function' ? ctrl.getRemainingEntries() : [];
      deckState.queue = remEntries.map(function (ent) {
        var orig = ent.card;
        orig._swipeMeta = {
          lapsedThisSession: !!ent.lapsedThisSession,
          leftCountThisSession: ent.leftCountThisSession || 0,
          requeuedCount: ent.requeuedCount || 0,
          cardLogged: !!ent.cardLogged
        };
        return orig;
      });
      deckState.index = 0;
      if (st) {
        deckState.done += st.doneCount || 0;
        deckState.parked = (deckState.parked || 0) + (st.parkedCount || 0);
        if (st.completed) deckState.completed = true;
      }
    }
    if (typeof ctrl.destroy === 'function') ctrl.destroy();
  }

  function finishInlineSrsSession(stateObj, scopeKey) {
    if (scopeKey === 'warmup' && DB && typeof DB.markWarmupDone === 'function') {
      DB.markWarmupDone();
    }
    if (!stateObj.streakBumped && stateObj.done > 0) {
      stateObj.streakBumped = true;
      if (DB && typeof DB.bumpStreak === 'function') {
        DB.bumpStreak('srs');
      }
      renderScoreBadge();
    }
    if (scopeKey === 'even' && (!isDebriefEvenDay || !VOCAB_ITEMS.length) && (stateObj.done > 0 || (stateObj.parked || 0) > 0)) {
      persistLessonStep('vocab', { lastTab: activeTab });
    }
    setBusyFlag(scopeKey === 'warmup' ? 'warmup' : 'evenSrs', false);
    triggerCloudSyncSoon();
  }

  function renderInlineSrsStage(stageEl, stateObj, scopeKey) {
    if (!stageEl) return;
    syncAndDestroyInlineSwipe(stateObj, scopeKey, false);

    if (!stateObj.queue.length) {
      stageEl.innerHTML = '<p class="empty">Không có thẻ SRS nào đến hạn lúc này. Hãy ôn từ lõi bên dưới hoặc sang bước 2.</p>';
      return;
    }
    if (stateObj.index >= stateObj.queue.length) {
      var doneCount = stateObj.done || 0;
      var parkedCount = stateObj.parked || 0;
      var doneLine = 'Đã ôn xong ' + doneCount + ' thẻ' + (parkedCount > 0 ? (' · ' + parkedCount + ' thẻ tạm cất cho ngày mai') : '') + '.';
      stageEl.innerHTML = '<article class="srs-card"><div class="srs-card-front">' +
        '<h3 class="section-heading">Hoàn thành ôn SRS</h3>' +
        '<p class="meta-success">' + esc(doneLine) + '</p>' +
      '</div></article>';
      return;
    }

    var item = stateObj.queue[stateObj.index];
    var totalTarget = Math.max(1, stateObj.initialCount || stateObj.queue.length);
    var pct = Math.min(100, Math.round(((stateObj.done + (stateObj.parked || 0)) / totalTarget) * 100));
    var mode = normalizeRecallMode(reviewMode, 'visual');
    var warmupSegHtml = scopeKey === 'warmup'
      ? '<div class="subpanel-head"><span class="field-label">Chế độ ôn từ:</span>' + renderRecallModeSegHtml('data-warmup-review-mode', mode, 'Chế độ khởi động SRS') + '</div>'
      : '';

    if (item.kind === 'vocab' && mode !== 'typing') {
      var swipeApi = getSwipeDeck();
      if (swipeApi) {
        var runEnd = stateObj.index;
        while (runEnd < stateObj.queue.length && stateObj.queue[runEnd] && stateObj.queue[runEnd].kind === 'vocab') {
          runEnd++;
        }
        stateObj.swipeRunEnd = runEnd;
        var batchItems = stateObj.queue.slice(stateObj.index, runEnd).map(function (it) {
          var meta = it._swipeMeta || null;
          var rec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(it.record && (it.record.word || it.record.en)) : null;
          return {
            __swipeEntry: true,
            card: it,
            id: it.id || (it.record && (it.record.vid || it.record.word)) || '',
            isNewWord: false,
            box: (rec && typeof rec.box === 'number') ? rec.box : (it.box || 1),
            lapsedThisSession: !!(meta && meta.lapsedThisSession),
            leftCountThisSession: (meta && meta.leftCountThisSession) || 0,
            requeuedCount: (meta && meta.requeuedCount) || 0,
            cardLogged: !!(meta && meta.cardLogged)
          };
        });

        stageEl.innerHTML = warmupSegHtml + '<div class="inline-swipe-mount"></div>';
        var mountEl = stageEl.querySelector('.inline-swipe-mount');
        var afterRunCount = stateObj.queue.length - runEnd;

        var ctrl = swipeApi.createController({
          container: mountEl,
          items: batchItems,
          isIntro: false,
          autoAudio: false,
          isNewWord: function () { return false; },
          getBox: function (it) {
            var vEn = it && it.record ? (it.record.word || it.record.en) : '';
            var rec = (DB && typeof DB.getVocabSrsRecord === 'function' && vEn) ? DB.getVocabSrsRecord(vEn) : null;
            return (rec && typeof rec.box === 'number') ? rec.box : ((it && it.box) || 1);
          },
          getSpeakText: function (it) {
            var v = enrichVocabRecord(it.record);
            return v.en || '';
          },
          shouldAutoSpeakFront: function () {
            // Never auto-speak on review fronts
            return false;
          },
          speak: speakText,
          renderProgress: function (st) {
            var remAll = st.remaining + afterRunCount;
            var doneAll = stateObj.done + st.doneCount;
            var parkedAll = (stateObj.parked || 0) + st.parkedCount;
            return 'Còn ' + remAll + ' thẻ · Đã nhớ ' + doneAll + (parkedAll > 0 ? (' · Tạm cất ' + parkedAll) : '') + ' · ' + recallModeLabel(mode);
          },
          renderFront: function (it, entry) {
            var v = enrichVocabRecord(it.record);
            var liveRec = (DB && typeof DB.getVocabSrsRecord === 'function' ? DB.getVocabSrsRecord(v.en) : null) || it.record;
            var cardBox = (liveRec && liveRec.box) || it.box || 1;
            var isZeroRev = (!liveRec || (!liveRec.mastered && (Number(liveRec.reviewCount) || 0) === 0)) && !(entry && entry.requeuedCount > 0);
            var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');
            var head = '<div class="srs-card-head">' +
              '<span class="meta-text">Ngày ' + pad2(v.day) + ' · ' + esc(v.cefr) + (isZeroRev ? ' · Từ mới' : (' · Hộp ' + cardBox)) + '</span>' +
              renderMemoryStrengthHtml(isZeroRev ? 0 : cardBox) +
            '</div>';
            if (isZeroRev) {
              return head +
                '<div class="srs-card-front is-split-face">' +
                  renderVocabMediaHtml(v, { eager: true }) +
                  '<div class="swipe-face-copy">' +
                    '<p class="srs-word">' + esc(v.en) + '</p>' +
                    (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
                    '<div class="swipe-face-actions">' +
                      '<button class="text-action" type="button" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm</span></button>' +
                      '<button class="text-action" type="button" data-swipe-flip>' + icon('flip', 'icon-sm') + '<span>Lật xem nghĩa</span></button>' +
                    '</div>' +
                  '</div>' +
                '</div>';
            }
            if (mode === 'word') {
              return head +
                '<div class="srs-card-front">' +
                  '<p class="srs-word">' + esc(v.en) + '</p>' +
                  (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
                  '<div class="swipe-face-actions">' +
                    '<button class="text-action" type="button" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm</span></button>' +
                    '<button class="text-action" type="button" data-swipe-flip>' + icon('flip', 'icon-sm') + '<span>Lật xem nghĩa</span></button>' +
                  '</div>' +
                '</div>';
            }
            return head +
              '<div class="srs-card-front">' +
                renderVocabMediaHtml(v, { hideWord: true, eager: true }) +
                '<div class="swipe-face-actions">' +
                  '<button class="text-action" type="button" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm</span></button>' +
                  '<button class="text-action" type="button" data-swipe-flip>' + icon('flip', 'icon-sm') + '<span>Lật xem đáp án</span></button>' +
                '</div>' +
              '</div>';
          },
          renderBack: function (it) {
            var v = enrichVocabRecord(it.record);
            var vid = vidOf(v);
            var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');
            if (mode === 'word') {
              return '<div class="srs-card-back is-split-face">' +
                renderVocabMediaHtml(v, { eager: true }) +
                '<div class="swipe-face-copy">' +
                  (v.vi ? '<p class="srs-vi">' + esc(v.vi) + '</p>' : '') +
                  (v.example ? (
                    '<div class="vcard-ex-row">' +
                      '<p class="vocab-example">"' + esc(v.example) + '"</p>' +
                      '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.example) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' +
                    '</div>'
                  ) : '') +
                  (vid ? '<button type="button" class="text-action" data-change-media="' + esc(vid) + '">' + icon('image', 'icon-sm') + '<span>Đổi ảnh</span></button>' : '') +
                '</div>' +
              '</div>';
            }
            return '<div class="srs-card-back">' +
              '<p class="srs-word">' + esc(v.en) + '</p>' +
              (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
              (v.vi ? '<p class="srs-vi">' + esc(v.vi) + '</p>' : '') +
              (v.example ? (
                '<div class="vcard-ex-row">' +
                  '<p class="vocab-example">"' + esc(v.example) + '"</p>' +
                  '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.example) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' +
                '</div>'
              ) : '') +
              (vid ? '<button type="button" class="text-action" data-change-media="' + esc(vid) + '">' + icon('image', 'icon-sm') + '<span>Đổi ảnh</span></button>' : '') +
            '</div>';
          },
          onRenderCard: function (cardEl) {
            if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
              VISUAL.attachImageFallbackHandler(cardEl);
            }
          },
          onSwipe: function (_it, decision) {
            lastActiveSrsSurface = scopeKey;
            setBusyFlag(scopeKey === 'warmup' ? 'warmup' : 'evenSrs', true);
            if (decision && decision.park) {
              showLessonToast('Đã tạm cất từ này cho ngày mai.');
            }
          },
          onCommit: function (it, decision) {
            if (decision && decision.rating != null) {
              DB.reviewVocabCard(enrichVocabRecord(it.record), decision.rating, {
                skipCardLog: !decision.shouldLogCard
              });
            }
            if (scopeKey === 'even') {
              trackVocabInteraction('even-' + (it.id || ''));
            }
          },
          onComplete: function (summary) {
            setInlineSwipeCtrl(scopeKey, null);
            stateObj.done += (summary && summary.doneCount) || 0;
            stateObj.parked = (stateObj.parked || 0) + ((summary && summary.parkedCount) || 0);
            stateObj.index = runEnd;
            stateObj.revealed = false;
            stateObj.feedback = null;
            stateObj.pendingDecision = null;
            if (stateObj.index >= stateObj.queue.length) {
              finishInlineSrsSession(stateObj, scopeKey);
            }
            renderInlineSrsStage(stageEl, stateObj, scopeKey);
          },
          isActive: function () {
            if (isMediaDialogOpen()) return false;
            var csModal = $('cheat-sheet-modal');
            if (csModal && !csModal.hidden) return false;
            if (scopeKey === 'warmup') {
              if (!warmupState.open) return false;
              return !lastActiveSrsSurface || lastActiveSrsSurface === 'warmup';
            }
            if (activeTab !== 'vocab' || !D || !D.isPractice) return false;
            if (warmupState.open && lastActiveSrsSurface === 'warmup') return false;
            return lastActiveSrsSurface !== 'deck';
          }
        });
        setInlineSwipeCtrl(scopeKey, ctrl);
        return;
      }
    }

    if (item.kind === 'vocab') {
      // Typing recall mode ("Nghe -> Gõ từ"): auto-graded via vocabMatches -> single "Tiếp tục" button
      var v = enrichVocabRecord(item.record);
      var liveRec = (DB && typeof DB.getVocabSrsRecord === 'function' ? DB.getVocabSrsRecord(v.en) : null) || item.record;
      var cardBox = (liveRec && liveRec.box) || item.box || 1;
      var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');

      var frontHtml =
        '<button class="text-action" type="button" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm (R)</span></button>' +
        (v.vi ? '<p class="srs-vi">' + esc(v.vi) + '</p>' : '<p class="field-hint">Nghe âm thanh và gõ từ tiếng Anh chính xác.</p>') +
        (!stateObj.revealed ? (
          '<div class="srs-typing-wrap">' +
            '<input type="text" class="input srs-typing-input" data-inline-typing-input="' + scopeKey + '" value="' + esc(stateObj.typingInput || '') + '" placeholder="Gõ từ tiếng Anh rồi nhấn Enter..." autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Gõ từ tiếng Anh bạn nghe được">' +
            '<button class="btn btn-primary btn-sm" type="button" data-inline-typing-check="' + scopeKey + '">Kiểm tra</button>' +
          '</div>' +
          '<button class="text-action" type="button" data-inline-reveal="' + scopeKey + '">Xem đáp án</button>'
        ) : '');

      var backHtml =
        (stateObj.feedback ? '<p class="srs-recall-fb ' + (stateObj.feedback.ok ? 'is-ok' : 'is-bad') + '">' + esc(stateObj.feedback.text) + '</p>' : '') +
        (stateObj.feedback && stateObj.feedback.diffHtml ? stateObj.feedback.diffHtml : '') +
        '<p class="srs-word">' + esc(v.en) + '</p>' +
        (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
        (v.example ? '<p class="vocab-example">"' + esc(v.example) + '"</p>' : '') +
        renderVocabMediaHtml(v, { eager: true, compact: true });

      stageEl.innerHTML =
        warmupSegHtml +
        '<div class="srs-progress-row">' +
          '<span>Thẻ ' + (stateObj.index + 1) + ' / ' + stateObj.queue.length + ' · ' + recallModeLabel(mode) + '</span>' +
          '<progress class="meter-bar meter-compact" value="' + pct + '" max="100"></progress>' +
        '</div>' +
        '<article class="srs-card">' +
          '<div class="srs-card-head">' +
            '<span class="meta-text">Ngày ' + pad2(v.day) + ' · Trình độ ' + esc(v.cefr) + ' · Hộp ' + cardBox + '</span>' +
            renderMemoryStrengthHtml(cardBox) +
          '</div>' +
          '<div class="srs-card-front">' + frontHtml + '</div>' +
          (stateObj.revealed ? (
            '<div class="srs-card-back">' +
              backHtml +
              '<div class="q-action-row">' +
                '<button type="button" class="btn btn-primary btn-sm" data-inline-continue="' + scopeKey + '">Tiếp tục</button>' +
              '</div>' +
            '</div>'
          ) : '') +
          '<p class="kbd-hint">Phím tắt: Enter kiểm tra hoặc tiếp tục · R nghe phát âm</p>' +
        '</article>';
      if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
        VISUAL.attachImageFallbackHandler(stageEl);
      }
      return;
    }

    // Mistake Card (kind === 'mistake'): strictly non-swipeable, check -> wordDiff -> single "Tiếp tục" button
    var m = item.record;
    var mBox = m.box || 1;
    var isMc = m.part === 'mc' && Array.isArray(m.options) && m.options.length > 0;
    var inputArea = isMc
      ? '<div class="mistake-options">' + m.options.map(function (opt) {
          return '<label class="opt"><input type="radio" name="inl-mk-' + scopeKey + '" value="' + esc(opt) + '"><span>' + esc(opt) + '</span></label>';
        }).join('') + '</div>'
      : '<input type="text" class="input" data-inline-mk-input="' + scopeKey + '" placeholder="Nhập lại đáp án đúng rồi nhấn Enter..." autocomplete="off" spellcheck="false">';

    stageEl.innerHTML =
      warmupSegHtml +
      '<div class="srs-progress-row">' +
        '<span>Thẻ ' + (stateObj.index + 1) + ' / ' + stateObj.queue.length + ' · Câu sai cần ôn</span>' +
        '<progress class="meter-bar meter-compact" value="' + pct + '" max="100"></progress>' +
      '</div>' +
      '<article class="srs-card srs-card--mistake" data-card-kind="mistake">' +
        '<div class="srs-card-head">' +
          '<span class="meta-text">Ngày ' + pad2(m.day) + ' · Trình độ ' + esc(m.cefr) + ' · Hộp ' + mBox + '</span>' +
          renderMemoryStrengthHtml(mBox) +
        '</div>' +
        '<p class="mistake-prompt">' + esc(m.prompt) + '</p>' +
        (!stateObj.revealed ? (
          inputArea +
          '<div class="q-action-row">' +
            '<button type="button" class="btn btn-primary btn-sm" data-inline-mk-check="' + scopeKey + '">Kiểm tra</button>' +
            '<button type="button" class="text-action" data-inline-reveal="' + scopeKey + '">Xem đáp án</button>' +
          '</div>'
        ) : (
          '<div class="srs-card-back">' +
            (stateObj.feedback ? '<p class="srs-recall-fb ' + (stateObj.feedback.ok ? 'is-ok' : 'is-bad') + '">' + esc(stateObj.feedback.text) + '</p>' : '') +
            (stateObj.feedback && stateObj.feedback.diffHtml ? stateObj.feedback.diffHtml : '') +
            '<p class="mistake-sub">Đáp án: <strong>' + esc(resolveMistakeExpected(m)) + '</strong></p>' +
            (m.hint ? '<p class="field-hint">Gợi ý: ' + esc(m.hint) + '</p>' : '') +
            '<div class="q-action-row">' +
              '<button type="button" class="btn btn-primary btn-sm" data-inline-continue="' + scopeKey + '">Tiếp tục</button>' +
            '</div>' +
          '</div>'
        )) +
        '<p class="kbd-hint">Phím tắt: Enter kiểm tra hoặc tiếp tục</p>' +
      '</article>';
  }

  function gradeAndRecordInlineItem(cur, ok, isVocab) {
    if (!cur._swipeMeta) {
      cur._swipeMeta = { lapsedThisSession: false, leftCountThisSession: 0, requeuedCount: 0, cardLogged: false };
    }
    var meta = cur._swipeMeta;
    var decision = mapSwipeFallback({
      dir: ok ? 'right' : 'left',
      isIntro: false,
      isNewWord: false,
      lapsedThisSession: meta.lapsedThisSession,
      leftCountThisSession: meta.leftCountThisSession
    });
    if (!ok) {
      meta.leftCountThisSession += 1;
      if (decision.rating === 1) meta.lapsedThisSession = true;
    }
    if (decision.rating != null) {
      var skipLog = !decision.shouldLogCard || meta.cardLogged;
      if (!skipLog) meta.cardLogged = true;
      if (isVocab) {
        DB.reviewVocabCard(enrichVocabRecord(cur.record), decision.rating, { skipCardLog: skipLog });
      } else {
        DB.reviewMistakeCard(cur.id, decision.rating, { asRating: true, skipCardLog: skipLog });
      }
    }
    return decision;
  }

  function submitInlineVocabTyping(containerEl, stateObj, scopeKey, forceRevealMiss) {
    var cur = stateObj.queue[stateObj.index];
    if (!cur || cur.kind !== 'vocab' || stateObj.revealed) return;
    var v = enrichVocabRecord(cur.record);
    var inp = containerEl.querySelector('[data-inline-typing-input="' + scopeKey + '"]');
    var val = forceRevealMiss ? '' : (inp ? inp.value : (stateObj.typingInput || ''));
    stateObj.typingInput = val;
    var fb = gradeVocabTyping(val, v.en);
    var decision = gradeAndRecordInlineItem(cur, !!fb.ok, true);
    stateObj.feedback = fb;
    stateObj.pendingDecision = decision;
    stateObj.revealed = true;
    setBusyFlag(scopeKey === 'warmup' ? 'warmup' : 'evenSrs', true);
    renderInlineSrsStage(containerEl, stateObj, scopeKey);
    var contBtn = containerEl.querySelector('[data-inline-continue="' + scopeKey + '"]');
    if (contBtn && typeof contBtn.focus === 'function') {
      try { contBtn.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function submitInlineMistakeCheck(containerEl, stateObj, scopeKey, forceRevealMiss) {
    var mItem = stateObj.queue[stateObj.index];
    if (!mItem || mItem.kind !== 'mistake' || stateObj.revealed) return;
    var m = mItem.record;
    var tInp = containerEl.querySelector('[data-inline-mk-input="' + scopeKey + '"]');
    var val = forceRevealMiss ? '' : (tInp ? tInp.value : ((containerEl.querySelector('input[name="inl-mk-' + scopeKey + '"]:checked') || {}).value || ''));
    var qObj = { sentence: m.prompt, answer: m.answer, options: m.options };
    var expectedOpt = resolveMistakeExpected(m);
    var ok = !forceRevealMiss && (m.part === 'mc'
      ? (val !== '' && DB.normalizeAnswer(val) === DB.normalizeAnswer(expectedOpt))
      : DB.textMatches(val, qObj));
    var decision = gradeAndRecordInlineItem(mItem, ok, false);
    stateObj.revealed = true;
    stateObj.pendingDecision = decision;
    stateObj.feedback = {
      ok: ok,
      text: ok ? 'Chính xác. Đã nâng cấp ghi nhớ.' : (forceRevealMiss ? 'Xem lại đáp án bên dưới.' : 'Chưa đúng. Xem đối chiếu bên dưới.'),
      diffHtml: (!ok && m.part !== 'mc' && val.trim()) ? renderWordDiffHtml(val, DB.acceptedAnswers(qObj)) : ''
    };
    setBusyFlag(scopeKey === 'warmup' ? 'warmup' : 'evenSrs', true);
    renderInlineSrsStage(containerEl, stateObj, scopeKey);
    var contBtn = containerEl.querySelector('[data-inline-continue="' + scopeKey + '"]');
    if (contBtn && typeof contBtn.focus === 'function') {
      try { contBtn.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function advanceInlineSrsCard(containerEl, stateObj, scopeKey) {
    var cur = stateObj.queue[stateObj.index];
    if (!cur) return;
    lastActiveSrsSurface = scopeKey;
    var decision = stateObj.pendingDecision || { rating: 3, requeue: false, park: false };
    var maxQueueLen = (stateObj.initialCount || 10) + 25;

    if (decision.park) {
      stateObj.parked = (stateObj.parked || 0) + 1;
      showLessonToast('Đã tạm cất thẻ này cho ngày mai.');
    } else if (decision.requeue && stateObj.queue.length < maxQueueLen) {
      var remainingAfter = stateObj.queue.length - (stateObj.index + 1);
      var offset = Math.min(remainingAfter, 3 + (((cur._swipeMeta && cur._swipeMeta.leftCountThisSession) || 1) % 3));
      stateObj.queue.splice(stateObj.index + 1 + offset, 0, cur);
    } else {
      stateObj.done++;
    }
    stateObj.index++;
    stateObj.revealed = false;
    stateObj.feedback = null;
    stateObj.pendingDecision = null;
    stateObj.typingInput = '';

    if (stateObj.index >= stateObj.queue.length) {
      finishInlineSrsSession(stateObj, scopeKey);
    } else if (scopeKey === 'even') {
      trackVocabInteraction('even-' + (cur.id || stateObj.index));
    }
    renderInlineSrsStage(containerEl, stateObj, scopeKey);
    if (stateObj.index < stateObj.queue.length && reviewMode === 'typing') {
      var nextItem = stateObj.queue[stateObj.index];
      if (nextItem && nextItem.kind === 'vocab') {
        var nextV = enrichVocabRecord(nextItem.record);
        if (nextV.en) speakText(nextV.en);
        var nextInp = containerEl.querySelector('[data-inline-typing-input="' + scopeKey + '"]');
        if (nextInp && nextInp.focus) setTimeout(function () { nextInp.focus(); }, 0);
      }
    }
  }

  function wireInlineSrsContainer(containerEl, stateObj, scopeKey) {
    if (!containerEl) return;

    containerEl.addEventListener('pointerdown', function () {
      lastActiveSrsSurface = scopeKey;
    });

    containerEl.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Enter') return;
      var tInp = closest(ev.target, '[data-inline-typing-input="' + scopeKey + '"]');
      if (tInp) {
        ev.preventDefault();
        lastActiveSrsSurface = scopeKey;
        submitInlineVocabTyping(containerEl, stateObj, scopeKey, false);
        return;
      }
      var mInp = closest(ev.target, '[data-inline-mk-input="' + scopeKey + '"]');
      if (mInp) {
        ev.preventDefault();
        lastActiveSrsSurface = scopeKey;
        submitInlineMistakeCheck(containerEl, stateObj, scopeKey, false);
      }
    });

    containerEl.addEventListener('click', function (ev) {
      lastActiveSrsSurface = scopeKey;

      var wm = closest(ev.target, '[data-warmup-review-mode]');
      if (wm && scopeKey === 'warmup') {
        syncAndDestroyInlineSwipe(stateObj, scopeKey, true);
        saveReviewMode(wm.getAttribute('data-warmup-review-mode'));
        stateObj.revealed = false;
        stateObj.feedback = null;
        stateObj.pendingDecision = null;
        stateObj.typingInput = '';
        renderInlineSrsStage(containerEl, stateObj, scopeKey);
        if (reviewMode === 'typing') {
          var curW = stateObj.queue[stateObj.index];
          if (curW && curW.kind === 'vocab') speakText(enrichVocabRecord(curW.record).en);
        }
        return;
      }

      var sp = closest(ev.target, '[data-speak]');
      if (sp) { speakText(sp.getAttribute('data-speak')); return; }

      var cm = closest(ev.target, '[data-change-media]');
      if (cm) {
        var cmVid = cm.getAttribute('data-change-media');
        var vObj = findVocabItemByVid(cmVid);
        if (vObj) openMediaDialogForVocab(vObj, cm);
        return;
      }

      if (closest(ev.target, '[data-inline-typing-check="' + scopeKey + '"]')) {
        submitInlineVocabTyping(containerEl, stateObj, scopeKey, false);
        return;
      }

      if (closest(ev.target, '[data-inline-reveal="' + scopeKey + '"]')) {
        var curRev = stateObj.queue[stateObj.index];
        if (curRev && curRev.kind === 'mistake') {
          submitInlineMistakeCheck(containerEl, stateObj, scopeKey, true);
        } else if (curRev && curRev.kind === 'vocab') {
          submitInlineVocabTyping(containerEl, stateObj, scopeKey, true);
        }
        return;
      }

      if (closest(ev.target, '[data-inline-mk-check="' + scopeKey + '"]')) {
        submitInlineMistakeCheck(containerEl, stateObj, scopeKey, false);
        return;
      }

      if (closest(ev.target, '[data-inline-continue="' + scopeKey + '"]')) {
        advanceInlineSrsCard(containerEl, stateObj, scopeKey);
      }
    });
  }

  function initOddWarmup() {
    if (D.isPractice || D.isExam || SKIP_STAGE > 0) return;
    if (DB && typeof DB.isWarmupDoneToday === 'function' && DB.isWarmupDoneToday()) return;
    var minDue = (DB && Number(DB.WARMUP_MIN_DUE) > 0) ? Number(DB.WARMUP_MIN_DUE) : 3;
    var cap = (DB && Number(DB.WARMUP_CAP) > 0) ? Number(DB.WARMUP_CAP) : 6;
    var dueSum = (DB && typeof DB.getDueSummary === 'function') ? DB.getDueSummary() : null;
    if (dueSum && Number(dueSum.totalDue || 0) < minDue) return;
    var q = DB.getUnifiedReviewQueue({ cap: cap, maxMinutes: 2 });
    if (!q.items.length || q.items.length < minDue) return;
    warmupState.queue = q.items.slice();
    warmupState.index = 0;
    warmupState.done = 0;
    warmupState.parked = 0;
    warmupState.initialCount = q.items.length;
    warmupState.streakBumped = false;
    warmupState.typingInput = '';
    warmupState.pendingDecision = null;

    var banner = $('odd-warmup-banner');
    var stage = $('odd-warmup-stage');
    if (!banner || !stage) return;
    setText('warmup-sub', 'Có ' + q.items.length + ' thẻ đến hạn (khoảng ' + Math.max(1, q.estimatedMinutes || 2) + ' phút) nên ôn nhanh trước bài mới.');
    banner.hidden = false;

    var toggleBtn = $('warmup-toggle-btn');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        warmupState.open = !warmupState.open;
        stage.hidden = !warmupState.open;
        toggleBtn.textContent = warmupState.open ? 'Thu gọn khởi động' : 'Mở thẻ khởi động';
        if (warmupState.open) {
          lastActiveSrsSurface = 'warmup';
          if (warmupState.index < warmupState.queue.length) setBusyFlag('warmup', true);
          renderInlineSrsStage(stage, warmupState, 'warmup');
        } else {
          syncAndDestroyInlineSwipe(warmupState, 'warmup', true);
          setBusyFlag('warmup', false);
        }
      });
    }
    var skipBtn = $('warmup-skip-btn');
    if (skipBtn) {
      skipBtn.addEventListener('click', function () {
        syncAndDestroyInlineSwipe(warmupState, 'warmup', true);
        warmupState.open = false;
        setBusyFlag('warmup', false);
        if (DB && typeof DB.markWarmupDone === 'function') DB.markWarmupDone();
        banner.hidden = true;
        stage.hidden = true;
      });
    }
    wireInlineSrsContainer(stage, warmupState, 'warmup');
  }

  /* ---------- STEP 1: VOCABULARY & EVEN-DAY SRS REVIEW HUB ---------- */
  function getVocabReviewCount(v) {
    if (!v || !DB || typeof DB.getVocabSrsRecord !== 'function') return 0;
    var rec = DB.getVocabSrsRecord(v.en || v.word);
    if (!rec) return 0;
    if (rec.mastered) return Math.max(1, Number(rec.reviewCount) || 1);
    return Number(rec.reviewCount) || 0;
  }

  function exposeVocabItem(v, markSeen) {
    if (!v || !D || D.isExam || SKIP_STAGE > 0 || !DB) return;
    var oDay = originDayForVocab(v);
    var oCefr = v.cefr || D.cefr || 'A1';
    if (typeof DB.seedVocabItem === 'function') {
      DB.seedVocabItem(v, oDay, oCefr, { seen: !!markSeen });
    } else if (markSeen && typeof DB.seedVocabForDay === 'function') {
      DB.seedVocabForDay([v], oDay, oCefr, { seen: true });
    }
  }

  function seedCurrentTierVocabSeen() {
    if (!D || D.isExam || SKIP_STAGE > 0 || !VOCAB_ITEMS.length || !DB) return;
    if (typeof DB.seedVocabForDay === 'function') {
      DB.seedVocabForDay(VOCAB_ITEMS, D.day, D.cefr, { seen: true });
    }
    dayVocabSeeded = true;
  }

  function seedDayVocabOnce() {
    // Opus P0-4: Bulk passive seeding disabled; words seed strictly on exposure / completion of active tier.
  }

  function originDayForVocab(v) {
    if (v && Number(v.day) > 0) return Number(v.day);
    if (D && D.isPractice) return D.reviewOfDay || Math.max(1, D.day - 1);
    return (D && D.day) || 1;
  }

  function syncVocabTierBar() {
    var bar = $('vocab-tier-bar');
    var seg = $('vocab-tier-seg');
    var prog = $('vocab-tier-progress');
    var hasSplit = (!D.isPractice && !D.isExam && SKIP_STAGE === 0 && EXTENDED_VOCAB.length > 0);
    if (bar) bar.hidden = !hasSplit;
    if (!hasSplit) return;
    if (seg) {
      each(seg.querySelectorAll('[data-vocab-tier]'), function (btn) {
        var tier = btn.getAttribute('data-vocab-tier');
        var on = tier === activeVocabTier;
        btn.classList.toggle('is-active', on);
        btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        if (tier === 'core') btn.textContent = 'Từ cốt lõi (' + CORE_VOCAB.length + ')';
        else if (tier === 'extended') btn.textContent = 'Từ mở rộng (+' + EXTENDED_VOCAB.length + ')';
        else if (tier === 'all') btn.textContent = 'Tất cả (' + ALL_DAY_VOCAB.length + ')';
      });
    }
    if (prog) {
      var coreLearned = CORE_VOCAB.filter(function (v) {
        return DB.isVocabMastered(v.en) || getVocabReviewCount(v) > 0;
      }).length;
      prog.textContent = 'Nhóm cốt lõi: ' + coreLearned + '/' + CORE_VOCAB.length + ' đã học';
    }
  }

  function setVocabTier(tier, forceDeck) {
    if (tier !== 'core' && tier !== 'extended' && tier !== 'all') tier = 'core';
    if (tier === 'extended' && !EXTENDED_VOCAB.length) tier = 'core';
    activeVocabTier = tier;
    if (tier === 'core') VOCAB_ITEMS = CORE_VOCAB.slice();
    else if (tier === 'extended') VOCAB_ITEMS = EXTENDED_VOCAB.slice();
    else VOCAB_ITEMS = ALL_DAY_VOCAB.slice();

    syncVocabTierBar();
    deckRecallMode = resolveInitialDeckRecallMode();
    resetDeckSession();
    renderVocabGrid();
    updateMasteredCounter();
    if (forceDeck || vocabViewMode === 'deck') {
      setVocabMode('deck');
    } else {
      var listFoot = $('vocab-list-foot');
      if (listFoot) listFoot.hidden = !VOCAB_ITEMS.length;
    }
  }

  function updateMasteredCounter() {
    var pool = (!D.isPractice && ALL_DAY_VOCAB.length) ? VOCAB_ITEMS : VOCAB_ITEMS;
    var n = pool.filter(function (v) { return DB.isVocabMastered(v.en); }).length;
    setText('vocab-mastered-count', n + '/' + pool.length + ' đã thuộc');
    syncVocabTierBar();
  }

  function syncSpeedButtons() {
    var r = (AUDIO ? AUDIO.getRate() : (DB.getSetting('ttsRate') || 1)) <= 0.82 ? 0.75 : 1;
    ['tts-speed-seg', 'dialogue-tts-speed-seg'].forEach(function (segId) {
      var seg = $(segId);
      if (!seg) return;
      each(seg.querySelectorAll('[data-speed]'), function (b) {
        var on = Number(b.getAttribute('data-speed')) === r;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
  }

  function setTtsSpeed(rate) {
    var clean = Number(rate) || 1;
    if (AUDIO && typeof AUDIO.setRate === 'function') AUDIO.setRate(clean);
    else if (DB && typeof DB.setSetting === 'function') DB.setSetting('ttsRate', clean);
    syncSpeedButtons();
  }

  function findVocabItemByVid(vid) {
    if (!vid) return null;
    for (var i = 0; i < VOCAB_ITEMS.length; i++) {
      if (vidOf(VOCAB_ITEMS[i]) === vid) return VOCAB_ITEMS[i];
    }
    return VOCAB_BY_VID[vid] || VOCAB_BY_WORD[vid] || null;
  }

  function renderVocabGrid() {
    var grid = $('vocab-grid');
    if (!grid) return;
    var showImages = !!DB.getSetting('showVocabImages');
    grid.classList.toggle('hide-vocab-images', !showImages);

    if (!VOCAB_ITEMS.length) {
      grid.innerHTML = '<p class="empty">Ngày thi này không có danh sách từ mới riêng. Hãy chuyển sang bước 2 hoặc bước 4.</p>';
      return;
    }

    grid.innerHTML = VOCAB_ITEMS.map(function (v) {
      var on = DB.isVocabMastered(v.en);
      var vid = vidOf(v);
      var isBm = DB.isBookmarked('vocab', String(vid));
      var mediaHtml = showImages ? renderVocabMediaHtml(v) : '';
      var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');

      return '<article class="vcard' + (on ? ' is-mastered' : '') + '" data-en="' + esc(v.en) + '" data-vid="' + esc(vid) + '">' +
        mediaHtml +
        '<div class="vcard-top">' +
          '<div class="vcard-head">' +
            '<strong class="vcard-en">' + esc(v.en) + '</strong>' +
            (metaLine ? '<span class="meta-line">' + esc(metaLine) + '</span>' : '') +
          '</div>' +
          '<div class="vcard-tools">' +
            '<button type="button" class="icon-btn icon-btn-sm' + (isBm ? ' is-active' : '') + '" data-bm-vocab="' + esc(vid) + '" aria-pressed="' + (isBm ? 'true' : 'false') + '" aria-label="Đánh dấu từ ' + esc(v.en) + '">' + icon(isBm ? 'bookmark-fill' : 'bookmark', 'icon-sm') + '</button>' +
            '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.en) + '" aria-label="Phát âm ' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '</button>' +
          '</div>' +
        '</div>' +
        '<p class="vcard-vi">' + esc(v.vi || '') + '</p>' +
        (v.example ? (
          '<div class="vcard-ex-row">' +
            '<p class="vcard-ex">"' + esc(v.example) + '"</p>' +
            '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.example) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' +
          '</div>'
        ) : '') +
        '<div class="vcard-foot">' +
          '<button type="button" class="text-action" data-change-media="' + esc(vid) + '">' +
            icon('image', 'icon-sm') + '<span>Đổi ảnh</span>' +
          '</button>' +
          '<button type="button" class="vcard-master' + (on ? ' is-on' : '') + '" data-master="' + esc(v.en) + '" data-vid="' + esc(vid) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
            (on ? 'Đã thuộc' : 'Đánh dấu thuộc') +
          '</button>' +
        '</div>' +
      '</article>';
    }).join('');

    if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
      VISUAL.attachImageFallbackHandler(grid);
    }
  }

  function resetDeckSession() {
    syncAndDestroyDeckSwipe(false);
    deckState = {
      queue: VOCAB_ITEMS.map(function (v) { return Object.assign({}, v); }),
      index: 0,
      flipped: false,
      completed: false,
      done: 0,
      parked: 0,
      initialCount: VOCAB_ITEMS.length,
      typingFeedback: null,
      typingInput: '',
      pendingDecision: null
    };
  }

  function isNewVocabWordForDeck(v) {
    if (!v) return false;
    return getVocabReviewCount(v) === 0;
  }

  function renderDeckCompletionBanner(modeBarHtml) {
    var doneNum = deckState.done || 0;
    var parkedNum = deckState.parked || 0;
    var nextTabTarget = SKIP_STAGE > 0 ? 'practice' : 'grammar';
    var nextTabText = SKIP_STAGE > 0 ? 'Sang bài thi vượt giai đoạn →' : 'Sang bước 2: Ngữ pháp →';
    var summaryLine = 'Đã hoàn thành ' + doneNum + ' từ' +
      (parkedNum > 0 ? (' · ' + parkedNum + ' từ tạm cất cho ngày mai') : '');
    var canLoadExtended = (!D.isPractice && !D.isExam && SKIP_STAGE === 0 && activeVocabTier === 'core' && EXTENDED_VOCAB.length > 0);
    var headingText = canLoadExtended
      ? ('Hoàn thành ' + CORE_VOCAB.length + ' từ cốt lõi')
      : (isDebriefEvenDay ? 'Hoàn thành bộ từ cốt lõi từ đề thi' : 'Hoàn thành bộ Flashcard');

    return modeBarHtml +
      '<article class="srs-card">' +
        '<div class="srs-card-front">' +
          '<h3 class="section-heading">' + esc(headingText) + '</h3>' +
          '<p class="meta-success">' + esc(summaryLine) + '</p>' +
          '<div class="q-action-row">' +
            '<button type="button" class="btn btn-primary btn-sm" data-next-tab="' + nextTabTarget + '">' + esc(nextTabText) + '</button>' +
            (canLoadExtended
              ? '<button type="button" class="btn btn-ghost btn-sm" data-deck="load-extended">Học thêm ' + EXTENDED_VOCAB.length + ' từ mở rộng</button>'
              : '') +
            '<button type="button" class="btn btn-ghost btn-sm" data-deck="restart">Ôn lại bộ thẻ</button>' +
            '<button type="button" class="text-action" data-deck="to-grid">Xem danh sách từ</button>' +
          '</div>' +
        '</div>' +
      '</article>';
  }

  function completeDeckSession(doneDelta, parkedDelta) {
    deckState.completed = true;
    if (typeof doneDelta === 'number') deckState.done += doneDelta;
    if (typeof parkedDelta === 'number') deckState.parked = (deckState.parked || 0) + parkedDelta;
    persistLessonStep('vocab', { lastTab: activeTab });
    if (DB && typeof DB.bumpStreak === 'function' && deckState.done > 0) {
      DB.bumpStreak('srs');
    }
    renderScoreBadge();
    updateMasteredCounter();
    renderVocabGrid();
    triggerCloudSyncSoon();
  }

  function syncDeckRecallSlot(mode) {
    var slot = $('vocab-recall-slot');
    var showSlot = (vocabViewMode === 'deck') && VOCAB_ITEMS.length > 0;
    if (!slot) {
      return showSlot
        ? ('<div class="subpanel-head">' + renderRecallModeSegHtml('data-deck-recall-mode', mode, 'Chế độ học flashcard') + '</div>')
        : '';
    }
    slot.hidden = !showSlot;
    slot.innerHTML = showSlot
      ? renderRecallModeSegHtml('data-deck-recall-mode', mode, 'Chế độ học flashcard')
      : '';
    return '';
  }

  function renderVocabDeck() {
    var deck = $('vocab-deck');
    if (!deck) return;
    syncAndDestroyDeckSwipe(false);
    var mode = normalizeRecallMode(deckRecallMode, 'word');
    var modeBarHtml = syncDeckRecallSlot(mode);
    if (!VOCAB_ITEMS.length) { deck.innerHTML = ''; return; }
    if (!deckState.queue.length && !deckState.completed) resetDeckSession();

    if (deckState.completed || deckState.index >= deckState.queue.length) {
      deckState.completed = true;
      deck.innerHTML = renderDeckCompletionBanner(modeBarHtml);
      return;
    }

    if (mode !== 'typing') {
      var swipeApi = getSwipeDeck();
      if (swipeApi) {
        var hasIntroWords = false;
        var deckEntries = deckState.queue.slice(deckState.index).map(function (v) {
          var meta = v._swipeMeta || null;
          var revCnt = getVocabReviewCount(v);
          if (revCnt === 0) hasIntroWords = true;
          var rec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
          var cardCopy = Object.assign({}, v, { reviewCount: revCnt, isIntro: revCnt === 0 });
          return {
            __swipeEntry: true,
            card: cardCopy,
            id: vidOf(v),
            isNewWord: revCnt === 0,
            box: (rec && typeof rec.box === 'number') ? rec.box : 0,
            lapsedThisSession: !!(meta && meta.lapsedThisSession),
            leftCountThisSession: (meta && meta.leftCountThisSession) || 0,
            requeuedCount: (meta && meta.requeuedCount) || 0,
            cardLogged: !!(meta && meta.cardLogged)
          };
        });

        deck.innerHTML = modeBarHtml + '<div class="vocab-swipe-mount"></div>';
        var mountEl = deck.querySelector('.vocab-swipe-mount');
        var isIntroDeck = !D.isPractice || isDebriefEvenDay || hasIntroWords;

        deckSwipeCtrl = swipeApi.createController({
          container: mountEl,
          items: deckEntries,
          isIntro: isIntroDeck,
          isNewWord: function (v) { return isNewVocabWordForDeck(v); },
          getBox: function (v) {
            var rec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
            return (rec && typeof rec.box === 'number') ? rec.box : 0;
          },
          getSpeakText: function (v) { return (v && v.en) || ''; },
          shouldAutoSpeakFront: function (v, entry) {
            // Only auto-speak on intro fronts showing the English word; NEVER on hidden recall/visual fronts
            var isZeroRev = getVocabReviewCount(v) === 0 && (entry.requeuedCount || 0) === 0;
            return !!((isZeroRev || (isIntroDeck && mode === 'word')) && entry.requeuedCount === 0);
          },
          speak: speakText,
          onExposeCard: function (v) {
            exposeVocabItem(v, false);
          },
          renderProgress: function (st) {
            var totalDone = deckState.done + st.doneCount;
            var totalParked = (deckState.parked || 0) + st.parkedCount;
            return 'Còn ' + st.remaining + ' thẻ · Đã nhớ ' + totalDone +
              (totalParked > 0 ? (' · Tạm cất ' + totalParked) : '') +
              ' · ' + recallModeLabel(mode);
          },
          renderFront: function (v, entry, ctx) {
            var rec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
            var cardBox = (rec && rec.box) || 0;
            var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');
            var isZeroRev = getVocabReviewCount(v) === 0 && (entry.requeuedCount || 0) === 0;
            var isRecallPass = !isZeroRev && ((mode === 'visual') || (entry.requeuedCount > 0));
            var cueAttr = (ctx && ctx.needsActivationCue) ? ' data-swipe-activate-audio' : '';
            var speakLbl = (ctx && ctx.needsActivationCue) ? 'Chạm để nghe' : 'Nghe phát âm';
            var head = '<div class="srs-card-head">' +
              '<span class="meta-text">' + (entry.requeuedCount > 0 ? 'Hỏi lại · Nhớ lại từ' : ('Ngày ' + pad2(originDayForVocab(v)) + ' · ' + esc(v.cefr || D.cefr) + (isZeroRev ? ' · Làm quen từ mới' : ''))) + '</span>' +
              renderMemoryStrengthHtml(isZeroRev ? 0 : cardBox) +
            '</div>';

            if (isRecallPass) {
              // Recall pass (Ảnh -> Từ, or re-queued left card): Image (word hidden) + Speaker -> Word + Meaning on back
              return head +
                '<div class="srs-card-front">' +
                  renderVocabMediaHtml(v, { hideWord: true, eager: true }) +
                  '<div class="swipe-face-actions">' +
                    '<button type="button" class="text-action" data-speak="' + esc(v.en) + '"' + cueAttr + '>' + icon('speaker', 'icon-sm') + '<span>' + speakLbl + '</span></button>' +
                    '<button type="button" class="text-action" data-swipe-flip>' + icon('flip', 'icon-sm') + '<span>Lật xem đáp án</span></button>' +
                  '</div>' +
                '</div>';
            }

            // Intro Face (always shown when reviewCount === 0 or Từ -> Nghĩa): 35mm Photo/Diagram + English Word + IPA + Speaker
            return head +
              '<div class="srs-card-front is-split-face">' +
                renderVocabMediaHtml(v, { eager: true }) +
                '<div class="swipe-face-copy">' +
                  '<p class="srs-word">' + esc(v.en) + '</p>' +
                  (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
                  '<div class="swipe-face-actions">' +
                    '<button type="button" class="text-action" data-speak="' + esc(v.en) + '"' + cueAttr + '>' + icon('speaker', 'icon-sm') + '<span>' + speakLbl + '</span></button>' +
                    '<button type="button" class="text-action" data-swipe-flip>' + icon('flip', 'icon-sm') + '<span>Lật xem nghĩa</span></button>' +
                  '</div>' +
                '</div>' +
              '</div>';
          },
          renderBack: function (v, entry) {
            var vid = vidOf(v);
            var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');
            var isZeroRev = getVocabReviewCount(v) === 0 && (entry.requeuedCount || 0) === 0;
            var isRecallPass = !isZeroRev && ((mode === 'visual') || (entry.requeuedCount > 0));

            return '<div class="srs-card-back">' +
              (isRecallPass ? (
                '<p class="srs-word">' + esc(v.en) + '</p>' +
                (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '')
              ) : '') +
              '<p class="srs-vi">' + esc(v.vi || '') + '</p>' +
              (v.example ? (
                '<div class="vcard-ex-row">' +
                  '<p class="vocab-example">"' + esc(v.example) + '"</p>' +
                  '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(v.example) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' +
                '</div>'
              ) : '') +
              (vid ? (
                '<button type="button" class="text-action" data-change-media="' + esc(vid) + '">' +
                  icon('image', 'icon-sm') + '<span>Đổi ảnh</span>' +
                '</button>'
              ) : '') +
            '</div>';
          },
          onRenderCard: function (cardEl) {
            if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
              VISUAL.attachImageFallbackHandler(cardEl);
            }
          },
          onSwipe: function (v, decision) {
            lastActiveSrsSurface = 'deck';
            if (decision && decision.park) {
              showLessonToast('Đã tạm cất "' + (v.en || '') + '" cho ngày mai.');
            }
          },
          onCommit: function (v, decision) {
            trackVocabInteraction(v.vid || v.en);
            if (decision && decision.rating != null) {
              DB.reviewVocabCard({
                en: v.en,
                vid: v.vid,
                day: originDayForVocab(v),
                cefr: v.cefr || D.cefr
              }, decision.rating, { skipCardLog: !decision.shouldLogCard });
              updateMasteredCounter();
              renderVocabGrid();
            }
          },
          onComplete: function (summary) {
            deckSwipeCtrl = null;
            completeDeckSession((summary && summary.doneCount) || 0, (summary && summary.parkedCount) || 0);
            deck.innerHTML = renderDeckCompletionBanner(modeBarHtml);
          },
          isActive: function () {
            if (activeTab !== 'vocab') return false;
            var deckBox = $('vocab-deck');
            if (!deckBox || deckBox.hidden || deckState.completed) return false;
            if (isMediaDialogOpen()) return false;
            var csModal = $('cheat-sheet-modal');
            if (csModal && !csModal.hidden) return false;
            if (warmupState.open && warmupState.index < warmupState.queue.length && lastActiveSrsSurface === 'warmup') return false;
            if (D && D.isPractice && evenSrsState.index < evenSrsState.queue.length && lastActiveSrsSurface === 'even') return false;
            return true;
          }
        });
        return;
      }
    }

    // Typing Mode ("Nghe -> Gõ từ") inside Step 1 Flashcard deck
    deckState.index = Math.max(0, Math.min(deckState.queue.length - 1, deckState.index));
    var v = deckState.queue[deckState.index];
    var srsRec = (DB && typeof DB.getVocabSrsRecord === 'function') ? DB.getVocabSrsRecord(v.en) : null;
    var cardBox = (srsRec && srsRec.box) || 0;
    var metaLine = [v.pos, v.ipa].filter(Boolean).join(' · ');

    var frontBody =
      '<button type="button" class="text-action" data-speak="' + esc(v.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe phát âm (R)</span></button>' +
      (v.vi ? '<p class="srs-vi">' + esc(v.vi) + '</p>' : '<p class="field-hint">Nghe âm thanh và gõ từ tiếng Anh chính xác.</p>') +
      (!deckState.flipped ? (
        '<div class="srs-typing-wrap">' +
          '<input type="text" class="input srs-typing-input" data-deck-typing-input value="' + esc(deckState.typingInput || '') + '" placeholder="Gõ từ tiếng Anh rồi nhấn Enter..." autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Gõ từ tiếng Anh bạn nghe được">' +
          '<button type="button" class="btn btn-primary btn-sm" data-deck-typing-check>Kiểm tra</button>' +
        '</div>' +
        '<button type="button" class="text-action" data-deck="reveal-typing">' + icon('flip', 'icon-sm') + '<span>Xem đáp án</span></button>'
      ) : '');

    var backBody =
      (deckState.typingFeedback ? '<p class="srs-recall-fb ' + (deckState.typingFeedback.ok ? 'is-ok' : 'is-bad') + '">' + esc(deckState.typingFeedback.text) + '</p>' : '') +
      (deckState.typingFeedback && deckState.typingFeedback.diffHtml ? deckState.typingFeedback.diffHtml : '') +
      '<p class="srs-word">' + esc(v.en) + '</p>' +
      (metaLine ? '<p class="meta-line">' + esc(metaLine) + '</p>' : '') +
      (v.example ? '<p class="vocab-example">"' + esc(v.example) + '"</p>' : '') +
      renderVocabMediaHtml(v, { eager: true, compact: true }) +
      '<div class="q-action-row">' +
        '<button type="button" class="btn btn-primary btn-sm" data-deck-typing-next>Tiếp tục</button>' +
      '</div>';

    deck.innerHTML =
      modeBarHtml +
      '<div class="srs-progress-row">' +
        '<span class="deck-count" aria-live="polite">Còn ' + (deckState.queue.length - deckState.index) + ' thẻ · Đã nhớ ' + deckState.done + ' · ' + recallModeLabel(mode) + '</span>' +
        renderMemoryStrengthHtml(cardBox) +
      '</div>' +
      '<article class="srs-card">' +
        '<div class="srs-card-front">' + frontBody + '</div>' +
        (deckState.flipped ? '<div class="srs-card-back">' + backBody + '</div>' : '') +
      '</article>' +
      '<p class="kbd-hint">Phím tắt: Enter kiểm tra hoặc tiếp tục · R nghe phát âm</p>';

    if (VISUAL && typeof VISUAL.attachImageFallbackHandler === 'function') {
      VISUAL.attachImageFallbackHandler(deck);
    }
  }

  function submitDeckTyping(forceRevealMiss) {
    var deck = $('vocab-deck');
    if (!deck || deckState.completed || deckState.index >= deckState.queue.length || deckState.flipped) return;
    var v = deckState.queue[deckState.index];
    var inp = deck.querySelector('[data-deck-typing-input]');
    var val = forceRevealMiss ? '' : (inp ? inp.value : (deckState.typingInput || ''));
    deckState.typingInput = val;
    var fb = gradeVocabTyping(val, v.en);
    if (!v._swipeMeta) {
      v._swipeMeta = { lapsedThisSession: false, leftCountThisSession: 0, requeuedCount: 0, cardLogged: false };
    }
    var meta = v._swipeMeta;
    var decision = mapSwipeFallback({
      dir: fb.ok ? 'right' : 'left',
      isIntro: !D.isPractice,
      isNewWord: isNewVocabWordForDeck(v),
      lapsedThisSession: meta.lapsedThisSession,
      leftCountThisSession: meta.leftCountThisSession
    });
    if (!fb.ok) {
      meta.leftCountThisSession += 1;
      if (decision.rating === 1) meta.lapsedThisSession = true;
    }
    trackVocabInteraction(v.vid || v.en);
    if (decision.rating != null) {
      var skipLog = !decision.shouldLogCard || meta.cardLogged;
      if (!skipLog) meta.cardLogged = true;
      DB.reviewVocabCard({
        en: v.en,
        vid: v.vid,
        day: originDayForVocab(v),
        cefr: v.cefr || D.cefr
      }, decision.rating, { skipCardLog: skipLog });
      updateMasteredCounter();
      renderVocabGrid();
    }
    deckState.typingFeedback = fb;
    deckState.pendingDecision = decision;
    deckState.flipped = true;
    renderVocabDeck();
    var nextBtn = deck.querySelector('[data-deck-typing-next]');
    if (nextBtn && typeof nextBtn.focus === 'function') {
      try { nextBtn.focus({ preventScroll: true }); } catch (e) {}
    }
  }

  function advanceDeckTypingCard() {
    if (deckState.completed || deckState.index >= deckState.queue.length) return;
    var curV = deckState.queue[deckState.index];
    var decision = deckState.pendingDecision || { rating: 3, requeue: false, park: false };
    var maxLen = VOCAB_ITEMS.length + 25;
    if (decision.park) {
      deckState.parked = (deckState.parked || 0) + 1;
      showLessonToast('Đã tạm cất "' + (curV.en || '') + '" cho ngày mai.');
    } else if (decision.requeue && deckState.queue.length < maxLen) {
      var rem = deckState.queue.length - (deckState.index + 1);
      var offset = Math.min(rem, 3 + (((curV._swipeMeta && curV._swipeMeta.leftCountThisSession) || 1) % 3));
      deckState.queue.splice(deckState.index + 1 + offset, 0, curV);
    } else {
      deckState.done++;
    }
    deckState.index++;
    deckState.flipped = false;
    deckState.typingFeedback = null;
    deckState.typingInput = '';
    deckState.pendingDecision = null;
    if (deckState.index >= deckState.queue.length) {
      completeDeckSession(0, 0);
    }
    renderVocabDeck();
    if (!deckState.completed && deckRecallMode === 'typing') {
      var nextV = deckState.queue[deckState.index];
      if (nextV && nextV.en) speakText(nextV.en);
      var deck = $('vocab-deck');
      var nextInp = deck && deck.querySelector('[data-deck-typing-input]');
      if (nextInp && nextInp.focus) setTimeout(function () { nextInp.focus(); }, 0);
    }
  }

  function setVocabMode(mode) {
    var isDeck = mode === 'deck';
    vocabViewMode = isDeck ? 'deck' : 'grid';
    var grid = $('vocab-grid'), deck = $('vocab-deck');
    var listFoot = $('vocab-list-foot');
    var recallSlot = $('vocab-recall-slot');
    var gb = $('vocab-mode-grid'), db = $('vocab-mode-deck');
    if (!isDeck && deckSwipeCtrl) {
      syncAndDestroyDeckSwipe(true);
    }
    if (grid) grid.hidden = isDeck;
    if (deck) deck.hidden = !isDeck;
    if (listFoot) listFoot.hidden = isDeck || !VOCAB_ITEMS.length;
    if (recallSlot) recallSlot.hidden = !isDeck || !VOCAB_ITEMS.length;
    if (gb) { gb.classList.toggle('is-active', !isDeck); gb.setAttribute('aria-pressed', !isDeck ? 'true' : 'false'); }
    if (db) { db.classList.toggle('is-active', isDeck); db.setAttribute('aria-pressed', isDeck ? 'true' : 'false'); }
    if (isDeck) {
      lastActiveSrsSurface = 'deck';
      deckState.flipped = false;
      renderVocabDeck();
    }
  }

  function resolveInitialDeckRecallMode() {
    if (!D || D.isExam) return normalizeRecallMode(reviewMode, 'visual');
    var hasUnseen = VOCAB_ITEMS.some(function (v) { return getVocabReviewCount(v) === 0; });
    if (hasUnseen || isDebriefEvenDay) return 'word';
    if (D.isPractice) return normalizeRecallMode(reviewMode, 'visual');
    var reviewedAny = VOCAB_ITEMS.some(function (v) { return getVocabReviewCount(v) > 0; });
    return reviewedAny ? normalizeRecallMode(reviewMode, 'visual') : 'word';
  }

  function initSrsKeyboardShortcuts() {
    // Non-swipeable SRS surfaces (typing mode + mistake cards): Enter to continue, R to replay vocab audio.
    // Swipeable vocab cards are handled directly by EngSwipeDeck (Space/Arrows/Z/R).
    document.addEventListener('keydown', function (ev) {
      if (ev.defaultPrevented || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      if (isMediaDialogOpen()) return;
      var csModal = $('cheat-sheet-modal');
      if (csModal && !csModal.hidden) return;

      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      var isTextField = (tag === 'input' && t.type !== 'radio' && t.type !== 'checkbox') ||
        tag === 'textarea' || tag === 'select' || (t && t.isContentEditable);
      if (isTextField) return;

      var target = '';
      var warmupActive = warmupState.open && warmupState.index < warmupState.queue.length && !warmupSwipeCtrl;
      var evenActive = activeTab === 'vocab' && D && D.isPractice && evenSrsState.queue.length > 0 && evenSrsState.index < evenSrsState.queue.length && !evenSwipeCtrl;
      var deckEl = $('vocab-deck');
      var deckActive = activeTab === 'vocab' && deckEl && !deckEl.hidden && !deckState.completed && deckState.queue.length > 0 && !deckSwipeCtrl;

      if (lastActiveSrsSurface === 'warmup' && warmupActive) target = 'warmup';
      else if (lastActiveSrsSurface === 'deck' && deckActive) target = 'deck';
      else if (lastActiveSrsSurface === 'even' && evenActive) target = 'even';
      else if (warmupActive) target = 'warmup';
      else if (evenActive) target = 'even';
      else if (deckActive) target = 'deck';
      if (!target) return;

      if (ev.key === 'r' || ev.key === 'R') {
        if (target === 'deck') {
          var dv = deckState.queue[deckState.index];
          if (dv && dv.en) { ev.preventDefault(); speakText(dv.en); }
        } else {
          var sObj = target === 'warmup' ? warmupState : evenSrsState;
          var curItem = sObj.queue[sObj.index];
          if (curItem && curItem.kind === 'vocab') {
            var vv = enrichVocabRecord(curItem.record);
            if (vv.en) { ev.preventDefault(); speakText(vv.en); }
          }
        }
        return;
      }

      if (ev.key === 'Enter' && tag !== 'button' && tag !== 'a') {
        if (target === 'deck' && deckState.flipped) {
          ev.preventDefault();
          advanceDeckTypingCard();
        } else if (target === 'warmup' && warmupState.revealed) {
          ev.preventDefault();
          advanceInlineSrsCard($('odd-warmup-stage'), warmupState, 'warmup');
        } else if (target === 'even' && evenSrsState.revealed) {
          ev.preventDefault();
          advanceInlineSrsCard($('even-srs-stage'), evenSrsState, 'even');
        }
      }
    });
  }

  function initStep1Vocab() {
    if (D.isExam) {
      ALL_DAY_VOCAB = [];
      CORE_VOCAB = [];
      EXTENDED_VOCAB = [];
      VOCAB_ITEMS = [];
      return;
    }

    var revDay = Number(D.reviewOfDay) || Math.max(1, D.day - 1);
    var rawList = D.isPractice
      ? (Array.isArray(D.reviewVocab) ? D.reviewVocab.slice() : [])
      : (Array.isArray(D.vocab) ? D.vocab.slice() : []);

    if (D.isPractice && isDebriefEvenDay && !rawList.length) {
      rawList = Object.keys(VOCAB_BY_VID || {}).map(function (k) {
        return VOCAB_BY_VID[k];
      }).filter(function (v) {
        return v && Number(v.day) === revDay;
      });
    }

    ALL_DAY_VOCAB = rawList.slice();
    if (!D.isPractice && SKIP_STAGE === 0) {
      var hasExplicitTiers = ALL_DAY_VOCAB.some(function (v) {
        return v && (v.tier === 'core' || v.tier === 'extended');
      });
      if (hasExplicitTiers) {
        CORE_VOCAB = ALL_DAY_VOCAB.filter(function (v) { return v.tier !== 'extended'; });
        EXTENDED_VOCAB = ALL_DAY_VOCAB.filter(function (v) { return v.tier === 'extended'; });
      } else if (ALL_DAY_VOCAB.length > 8) {
        var coreCap = Math.min(8, Math.ceil(ALL_DAY_VOCAB.length * 0.55));
        CORE_VOCAB = ALL_DAY_VOCAB.slice(0, coreCap);
        EXTENDED_VOCAB = ALL_DAY_VOCAB.slice(coreCap);
      } else {
        CORE_VOCAB = ALL_DAY_VOCAB.slice();
        EXTENDED_VOCAB = [];
      }
      if (!CORE_VOCAB.length) {
        CORE_VOCAB = ALL_DAY_VOCAB.slice();
        EXTENDED_VOCAB = [];
      }
      activeVocabTier = 'core';
      VOCAB_ITEMS = CORE_VOCAB.slice();
    } else {
      CORE_VOCAB = ALL_DAY_VOCAB.slice();
      EXTENDED_VOCAB = [];
      activeVocabTier = 'all';
      if (D.isPractice && !isDebriefEvenDay) {
        // Prioritize unseen / unmastered Set B or weak words first on regular Even Days
        VOCAB_ITEMS = ALL_DAY_VOCAB.slice().sort(function (a, b) {
          var aZero = getVocabReviewCount(a) === 0 ? 0 : 1;
          var bZero = getVocabReviewCount(b) === 0 ? 0 : 1;
          if (aZero !== bZero) return aZero - bZero;
          var aMast = DB.isVocabMastered(a.en) ? 1 : 0;
          var bMast = DB.isVocabMastered(b.en) ? 1 : 0;
          return aMast - bMast;
        });
      } else {
        VOCAB_ITEMS = ALL_DAY_VOCAB.slice();
      }
    }

    syncVocabTierBar();
    deckRecallMode = resolveInitialDeckRecallMode();
    resetDeckSession();

    if (D.isPractice) {
      if (isDebriefEvenDay) {
        setText('step1-title', 'Từ vựng cốt lõi từ đề cột mốc Ngày ' + pad2(revDay) + ' và Ôn SRS');
        setText('step1-hint', 'Làm quen bộ từ cốt lõi xuất hiện trong đề thi cột mốc trước khi ôn hàng đợi SRS đến hạn.');
      } else {
        setText('step1-title', 'Ôn SRS hợp nhất và từ ngày ' + pad2(revDay));
        setText('step1-hint', 'Ngày thực hành tập trung ôn hàng đợi SRS hợp nhất (tối đa 40 thẻ) và truy hồi từ ngày hôm trước.');
      }
      var evenSec = $('even-srs-section');
      var evenStage = $('even-srs-stage');
      var evenHead = $('even-review-vocab-head');
      var collWrap = $('vocab-collection-wrap');
      var tabVocabEl = $('tab-vocab');
      if (isDebriefEvenDay && VOCAB_ITEMS.length && tabVocabEl && collWrap && evenSec && collWrap.parentNode === tabVocabEl && evenSec.parentNode === tabVocabEl) {
        tabVocabEl.insertBefore(collWrap, evenSec);
      }
      if (evenSec) evenSec.hidden = false;
      if (evenHead) {
        evenHead.hidden = false;
        setText('even-review-vocab-title', isDebriefEvenDay
          ? ('Bộ thẻ từ mới từ đề thi Ngày ' + pad2(revDay) + ' (' + VOCAB_ITEMS.length + ' từ bắt buộc làm quen)')
          : ('Từ vựng ôn lại từ ngày ' + pad2(revDay) + ' (' + VOCAB_ITEMS.length + ' từ)'));
      }
      var q = DB.getUnifiedReviewQueue({ cap: 40, catchUp: true });
      evenSrsState = {
        queue: q.items.slice(), index: 0, revealed: false, feedback: null, pendingDecision: null,
        done: 0, parked: 0, initialCount: q.items.length, streakBumped: false, typingInput: '', meta: q, swipeRunEnd: 0
      };
      if (isDebriefEvenDay && VOCAB_ITEMS.length) lastActiveSrsSurface = 'deck';
      else if (q.items.length) lastActiveSrsSurface = 'even';
      setText('even-srs-meta', q.totalDue
        ? ('Hàng đợi hôm nay: ' + q.items.length + ' thẻ (khoảng ' + q.estimatedMinutes + ' phút).' + (q.catchUpActive ? ' Đang bật chế độ bắt kịp.' : ''))
        : 'Hiện chưa có thẻ SRS đến hạn. Hãy học bộ thẻ từ bên trên.');
      syncEvenReviewModeUI();
      renderInlineSrsStage(evenStage, evenSrsState, 'even');
      wireInlineSrsContainer(evenStage, evenSrsState, 'even');

      var evenSeg = $('even-review-mode-seg');
      if (evenSeg) {
        evenSeg.addEventListener('click', function (ev) {
          var b = closest(ev.target, '[data-even-review-mode]');
          if (!b) return;
          lastActiveSrsSurface = 'even';
          syncAndDestroyInlineSwipe(evenSrsState, 'even', true);
          saveReviewMode(b.getAttribute('data-even-review-mode'));
          evenSrsState.revealed = false;
          evenSrsState.feedback = null;
          evenSrsState.pendingDecision = null;
          evenSrsState.typingInput = '';
          renderInlineSrsStage(evenStage, evenSrsState, 'even');
          if (reviewMode === 'typing') {
            var curE = evenSrsState.queue[evenSrsState.index];
            if (curE && curE.kind === 'vocab') speakText(enrichVocabRecord(curE.record).en);
          }
        });
      }
    }

    syncSpeedButtons();
    renderVocabGrid();
    updateMasteredCounter();
    var hasEvenIntroCards = D.isPractice && (isDebriefEvenDay || VOCAB_ITEMS.some(function (v) { return getVocabReviewCount(v) === 0; }));
    var defaultMode = ((!D.isPractice || hasEvenIntroCards) && VOCAB_ITEMS.length > 0) ? 'deck' : 'grid';
    setVocabMode(defaultMode);

    var tierSeg = $('vocab-tier-seg');
    if (tierSeg) {
      tierSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-vocab-tier]');
        if (!b) return;
        setVocabTier(b.getAttribute('data-vocab-tier'), false);
      });
    }

    var speedSeg = $('tts-speed-seg');
    if (speedSeg) {
      speedSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-speed]');
        if (!b) return;
        setTtsSpeed(b.getAttribute('data-speed'));
      });
    }

    var gb = $('vocab-mode-grid'), db = $('vocab-mode-deck');
    if (gb) gb.addEventListener('click', function () { setVocabMode('grid'); });
    if (db) db.addEventListener('click', function () { setVocabMode('deck'); });

    var listDoneBtn = $('vocab-list-done-btn');
    if (listDoneBtn) {
      listDoneBtn.addEventListener('click', function () {
        seedCurrentTierVocabSeen();
        persistLessonStep('vocab', { lastTab: activeTab });
        updateMasteredCounter();
        showLessonToast('Đã đánh dấu hoàn thành bước 1: Từ vựng.');
      });
    }

    var recallSlot = $('vocab-recall-slot');
    if (recallSlot) {
      recallSlot.addEventListener('pointerdown', function () {
        lastActiveSrsSurface = 'deck';
      });
    }

    var deckEl = $('vocab-deck');
    if (deckEl) {
      deckEl.addEventListener('pointerdown', function () {
        lastActiveSrsSurface = 'deck';
      });
      deckEl.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        var tInp = closest(ev.target, '[data-deck-typing-input]');
        if (tInp) {
          ev.preventDefault();
          lastActiveSrsSurface = 'deck';
          submitDeckTyping(false);
        }
      });
    }

    var tab = $('tab-vocab');
    if (tab) {
      tab.addEventListener('click', function (ev) {
        var dm = closest(ev.target, '[data-deck-recall-mode]');
        if (dm) {
          lastActiveSrsSurface = 'deck';
          syncAndDestroyDeckSwipe(true);
          deckRecallMode = normalizeRecallMode(dm.getAttribute('data-deck-recall-mode'), 'word');
          deckState.flipped = false;
          deckState.typingFeedback = null;
          deckState.typingInput = '';
          deckState.pendingDecision = null;
          renderVocabDeck();
          if (deckRecallMode === 'typing' && !deckState.completed && deckState.queue[deckState.index]) {
            speakText(deckState.queue[deckState.index].en);
          }
          return;
        }

        var dChk = closest(ev.target, '[data-deck-typing-check]');
        if (dChk) {
          lastActiveSrsSurface = 'deck';
          submitDeckTyping(false);
          return;
        }

        var dNext = closest(ev.target, '[data-deck-typing-next]');
        if (dNext) {
          lastActiveSrsSurface = 'deck';
          advanceDeckTypingCard();
          return;
        }

        var sp = closest(ev.target, '[data-speak]');
        if (sp) {
          var spText = sp.getAttribute('data-speak');
          var spCard = closest(sp, '.vcard');
          trackVocabInteraction((spCard && (spCard.getAttribute('data-vid') || spCard.getAttribute('data-en'))) || spText);
          speakText(spText);
          return;
        }

        var cm = closest(ev.target, '[data-change-media]');
        if (cm) {
          var cmVid = cm.getAttribute('data-change-media');
          var vObj = findVocabItemByVid(cmVid);
          if (vObj) openMediaDialogForVocab(vObj, cm);
          return;
        }

        var bm = closest(ev.target, '[data-bm-vocab]');
        if (bm) {
          var vid = bm.getAttribute('data-bm-vocab');
          var on = DB.toggleBookmark('vocab', vid);
          bm.classList.toggle('is-active', on);
          bm.setAttribute('aria-pressed', on ? 'true' : 'false');
          bm.innerHTML = icon(on ? 'bookmark-fill' : 'bookmark', 'icon-sm');
          return;
        }

        var mb = closest(ev.target, '[data-master]');
        if (mb) {
          var en = mb.getAttribute('data-master');
          var mVid = mb.getAttribute('data-vid');
          var vItem = findVocabItemByVid(mVid) || VOCAB_BY_WORD[vocabKey(en)];
          if (vItem) exposeVocabItem(vItem, true);
          var isOn = DB.toggleVocabMastered(en, {
            vid: mVid,
            day: originDayForVocab(vItem),
            cefr: (vItem && vItem.cefr) || D.cefr
          });
          mb.classList.toggle('is-on', isOn);
          mb.setAttribute('aria-pressed', isOn ? 'true' : 'false');
          mb.textContent = isOn ? 'Đã thuộc' : 'Đánh dấu thuộc';
          var card = closest(mb, '.vcard');
          if (card) card.classList.toggle('is-mastered', isOn);
          trackVocabInteraction(mVid || en);
          updateMasteredCounter();
          return;
        }

        var dk = closest(ev.target, '[data-deck]');
        if (dk) {
          lastActiveSrsSurface = 'deck';
          var act = dk.getAttribute('data-deck');
          if (act === 'reveal-typing') {
            submitDeckTyping(true);
          } else if (act === 'load-extended') {
            setVocabTier('extended', true);
          } else if (act === 'restart') {
            resetDeckSession();
            renderVocabDeck();
          } else if (act === 'to-grid') {
            setVocabMode('grid');
          }
          return;
        }
      });
    }

    initSrsKeyboardShortcuts();
  }

  /* ---------- STEP 2: GRAMMAR + QUICK CONCEPT CHECK + PERSONAL NOTE ---------- */
  function initStep2Grammar() {
    var g = D.grammar || {};
    setText('grammar-point', stripHtml(g.point || 'Điểm ngữ pháp trọng tâm'));
    var ex = $('grammar-explanation');
    if (ex) ex.innerHTML = DB.sanitizeCurriculumHtml(g.explanation || '');

    var exs = $('grammar-examples');
    if (exs) {
      exs.innerHTML = (g.examples || []).map(function (e) {
        var en = typeof e === 'string' ? e : (e.en || '');
        var vi = (typeof e === 'object' && e.vi) ? '<span class="ex-vi">' + esc(e.vi) + '</span>' : '';
        var html = en.indexOf('<') !== -1 ? DB.sanitizeCurriculumHtml(en) : mdInline(en);
        var speakStr = pureEnglishSpeakText(en);
        return '<li class="ex-item">' +
          '<button type="button" class="icon-btn icon-btn-sm" data-speak="' + esc(speakStr) + '" aria-label="Nghe câu ví dụ">' + icon('speaker', 'icon-sm') + '</button>' +
          '<span class="ex-text"><span>' + html + '</span>' + vi + '</span></li>';
      }).join('');
    }

    var mk = $('grammar-mistake');
    var cm = g.commonMistake;
    var cleanWrong = (cm && cm.wrong) ? stripHtml(cm.wrong).trim() : '';
    var cleanRight = (cm && cm.right) ? stripHtml(cm.right).trim() : '';
    var hasConceptCheck = !!(cleanWrong && cleanRight && cleanWrong !== cleanRight);
    hasConceptCheckQuestion = hasConceptCheck;

    if (mk) {
      var mistakeRowsHtml = cm ? (
        '<p class="mistake-row mistake-wrong"><span class="mistake-text">' + mdInline(cm.wrong || '') + '</span></p>' +
        '<p class="mistake-row mistake-right"><span class="mistake-text">' + mdInline(cm.right || '') + '</span></p>' +
        (cm.note ? '<p class="mistake-note">' + mdInline(cm.note) + '</p>' : '')
      ) : '';
      if (hasConceptCheck && mistakeRowsHtml) {
        mk.innerHTML =
          '<details class="section-collapse" id="grammar-mistake-details">' +
            '<summary class="collapse-summary">Xem lỗi thường gặp và đáp án mẫu (nên làm kiểm tra nhanh bên dưới trước)</summary>' +
            '<div class="collapse-body">' + mistakeRowsHtml + '</div>' +
          '</details>';
      } else {
        mk.innerHTML = mistakeRowsHtml;
      }
    }

    var tip = $('grammar-tip');
    if (tip) tip.innerHTML = g.memoryTip ? '<p>' + mdInline(g.memoryTip) + '</p>' : '';

    var ccCard = $('grammar-concept-check');
    var ccOpts = $('concept-check-options');
    var ccFb = $('concept-check-fb');
    if (ccCard && ccOpts && hasConceptCheck) {
      ccCard.hidden = false;
      var hashVal = (typeof Math.imul === 'function' ? Math.imul(D.day, 2654435761) : ((D.day * 2654435761) | 0)) >>> 0;
      var rightFirst = (((hashVal >>> 16) ^ (hashVal >>> 1)) % 2) === 0;
      var pairs = rightFirst
        ? [{ text: cleanRight, ok: true }, { text: cleanWrong, ok: false }]
        : [{ text: cleanWrong, ok: false }, { text: cleanRight, ok: true }];
      ccOpts.innerHTML = pairs.map(function (p, idx) {
        return '<button type="button" class="concept-opt-btn" data-cc-ok="' + (p.ok ? '1' : '0') + '">' +
          '<strong>' + (idx === 0 ? 'A. ' : 'B. ') + '</strong>' + esc(p.text) +
        '</button>';
      }).join('');
      ccOpts.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-cc-ok]');
        if (!b) return;
        var ok = b.getAttribute('data-cc-ok') === '1';
        each(ccOpts.querySelectorAll('[data-cc-ok]'), function (btn) {
          btn.disabled = true;
          var isRight = btn.getAttribute('data-cc-ok') === '1';
          if (isRight) btn.classList.add('is-correct');
          else if (btn === b && !ok) btn.classList.add('is-wrong');
        });
        var mkDet = $('grammar-mistake-details');
        if (mkDet) mkDet.open = true;
        if (ccFb) {
          ccFb.className = 'q-feedback ' + (ok ? 'fb-ok' : 'fb-bad');
          ccFb.innerHTML = '<span class="fb-mark">' + (ok ? 'Chính xác.' : 'Chưa đúng. Câu đúng đã được đánh dấu.') + '</span>' +
            (cm.note ? ' <span class="fb-note">' + mdInline(cm.note) + '</span>' : '');
        }
        persistLessonStep('grammar', { lastTab: 'grammar' });
      });
    }

    var noteInp = $('lesson-note-input');
    var noteStatus = $('lesson-note-status');
    var noteDet = $('lesson-note-details');
    if (noteInp) {
      var existing = DB.getAnnotation('day', String(D.day));
      if (existing && existing.note) {
        noteInp.value = existing.note;
        if (noteDet && existing.note.trim()) noteDet.open = true;
      }
      var saveNote = debounce(function () {
        DB.setAnnotation('day', String(D.day), { note: noteInp.value });
        persistLessonStep((D.isPractice || !hasConceptCheck) ? 'grammar' : null, { lastTab: 'grammar' });
        if (noteStatus) noteStatus.textContent = 'Đã lưu ghi chú lúc ' + new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
      }, 500);
      noteInp.addEventListener('input', function () {
        if (noteStatus) noteStatus.textContent = 'Đang lưu...';
        saveNote();
      });
    }

    var tab = $('tab-grammar');
    if (tab) {
      tab.addEventListener('click', function (ev) {
        var sp = closest(ev.target, '[data-speak]');
        if (sp) {
          persistLessonStep((D.isPractice || !hasConceptCheck) ? 'grammar' : null, { lastTab: 'grammar' });
          speakText(sp.getAttribute('data-speak'));
        }
      });
    }
  }

  /* ---------- STEP 3: DIALOGUE, ROLEPLAY, DICTATION CLOZE & OFFLINE RECORDER ---------- */
  function highlightDialogueLine(idx) {
    var box = $('dialogue-lines');
    if (!box) return;
    var rows = box.querySelectorAll('.dlg-line');
    each(rows, function (el, i) { el.classList.toggle('is-speaking', i === idx); });
    if (idx >= 0 && rows[idx] && rows[idx].scrollIntoView) {
      rows[idx].scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function hideRoleplayContinue() {
    roleplayContinueHandler = null;
    var row = $('roleplay-continue-row');
    if (row) row.hidden = true;
  }

  function stopDialogue() {
    roleplayToken++;
    if (roleplayTimer !== null) {
      clearTimeout(roleplayTimer);
      roleplayTimer = null;
    }
    hideRoleplayContinue();
    if (dlgSeqHandle && typeof dlgSeqHandle.stop === 'function') dlgSeqHandle.stop();
    dlgSeqHandle = null;
    if (AUDIO && typeof AUDIO.stop === 'function') AUDIO.stop();
    if (dlgPlaying) {
      dlgPlaying = false;
      highlightDialogueLine(-1);
      var b = $('dialogue-play-all');
      if (b) { setLabel(b, 'Nghe toàn hội thoại'); b.setAttribute('aria-pressed', 'false'); }
    }
  }

  function playDialogue() {
    var lines = (D.dialogue && D.dialogue.lines) || [];
    if (!AUDIO || !AUDIO.isSupported() || !lines.length) return;
    if (dlgPlaying) { stopDialogue(); return; }
    dlgPlaying = true;
    persistLessonStep(null, { lastTab: 'dialogue' });
    var playBtn = $('dialogue-play-all');
    if (playBtn) { setLabel(playBtn, 'Dừng nghe'); playBtn.setAttribute('aria-pressed', 'true'); }

    if (mutedSpeaker) {
      var token = ++roleplayToken;
      var pitchPalette = [1.0, 1.12, 0.92, 1.06];
      var speakerPitchMap = {};
      var speakerCount = 0;

      function pitchForSpeaker(sp) {
        var key = String(sp || '').trim().toLowerCase();
        if (!key) return 1.0;
        if (!Object.prototype.hasOwnProperty.call(speakerPitchMap, key)) {
          speakerPitchMap[key] = pitchPalette[speakerCount % pitchPalette.length];
          speakerCount++;
        }
        return speakerPitchMap[key];
      }

      function finishRoleplay() {
        if (token !== roleplayToken) return;
        dlgPlaying = false;
        hideRoleplayContinue();
        highlightDialogueLine(-1);
        if (playBtn) { setLabel(playBtn, 'Nghe toàn hội thoại'); playBtn.setAttribute('aria-pressed', 'false'); }
        persistLessonStep('dialogue', { lastTab: activeTab });
      }

      function runRoleplayTurn(idx) {
        if (token !== roleplayToken || !dlgPlaying) return;
        if (idx >= lines.length) { finishRoleplay(); return; }
        var line = lines[idx];
        highlightDialogueLine(idx);

        if (line.speaker === mutedSpeaker) {
          var row = $('roleplay-continue-row');
          var hint = $('roleplay-turn-hint');
          var contBtn = $('roleplay-continue-btn');
          if (hint) {
            hint.textContent = 'Lượt của bạn (' + mutedSpeaker + '). Đọc to câu đang đánh dấu rồi bấm Tiếp tục.';
          }
          if (row) row.hidden = false;
          roleplayContinueHandler = function () {
            if (token !== roleplayToken || !dlgPlaying) return;
            hideRoleplayContinue();
            runRoleplayTurn(idx + 1);
          };
          if (contBtn && contBtn.focus) setTimeout(function () { contBtn.focus(); }, 0);
          return;
        }

        hideRoleplayContinue();
        var doneTurn = false;
        function advanceTurn() {
          if (doneTurn || token !== roleplayToken || !dlgPlaying) return;
          doneTurn = true;
          roleplayTimer = setTimeout(function () {
            roleplayTimer = null;
            runRoleplayTurn(idx + 1);
          }, 320);
        }
        AUDIO.speak(line.en, {
          pitch: pitchForSpeaker(line.speaker),
          onEnd: advanceTurn,
          onError: advanceTurn
        });
      }

      runRoleplayTurn(0);
      return;
    }

    var seqLines = lines.map(function (l) {
      return {
        text: l.en,
        speaker: l.speaker,
        muted: false
      };
    });

    dlgSeqHandle = AUDIO.playSequence(seqLines, {
      onLineStart: function (i) { highlightDialogueLine(i); },
      onDone: function () {
        dlgPlaying = false;
        highlightDialogueLine(-1);
        if (playBtn) { setLabel(playBtn, 'Nghe toàn hội thoại'); playBtn.setAttribute('aria-pressed', 'false'); }
        persistLessonStep('dialogue', { lastTab: activeTab });
      }
    });
  }

  function buildDictationForLines(lines) {
    return lines.map(function (line, lineIdx) {
      var text = String(line.en || '');
      var tokens = text.split(/(\s+)/);
      var candidateWordIndices = [];
      for (var i = 0; i < tokens.length; i++) {
        var pure = tokens[i].replace(/^[^A-Za-z]+|[^A-Za-z'-]+$/g, '');
        if (pure.length >= 4 && !STOPWORDS[pure.toLowerCase()]) {
          candidateWordIndices.push(i);
        }
      }
      var picked = [];
      if (candidateWordIndices.length >= 2) {
        var p1 = candidateWordIndices[(D.day + lineIdx) % candidateWordIndices.length];
        var p2 = candidateWordIndices[(D.day + lineIdx + Math.ceil(candidateWordIndices.length / 2)) % candidateWordIndices.length];
        picked = p1 === p2 ? [p1] : [p1, p2].sort(function (a, b) { return a - b; });
      } else if (candidateWordIndices.length === 1) {
        picked = [candidateWordIndices[0]];
      }

      var blanks = [];
      var parts = tokens.map(function (tok, idx) {
        if (picked.indexOf(idx) === -1) return { kind: 'text', text: tok };
        var m = /^([^A-Za-z]*)([A-Za-z][A-Za-z'-]*)([^A-Za-z]*)$/.exec(tok);
        if (!m) return { kind: 'text', text: tok };
        var blankIdx = blanks.length;
        blanks.push(m[2]);
        return { kind: 'blank', lead: m[1], word: m[2], trail: m[3], blankIdx: blankIdx };
      });
      return { lineIdx: lineIdx, speaker: line.speaker, en: text, vi: line.vi || '', parts: parts, blanks: blanks };
    });
  }

  function renderDictation() {
    var box = $('dialogue-dictation');
    if (!box) return;
    if (!dictationItems.length) {
      box.innerHTML = '<p class="empty">Không có hội thoại để chép chính tả.</p>';
      return;
    }
    box.innerHTML = dictationItems.map(function (it, idx) {
      var sentenceHtml = it.parts.map(function (p) {
        if (p.kind === 'text') return esc(p.text);
        return esc(p.lead) +
          '<input type="text" class="dictation-input" data-dict-line="' + idx + '" data-dict-blank="' + p.blankIdx + '" aria-label="Điền từ câu ' + (idx + 1) + ', chỗ trống ' + (p.blankIdx + 1) + '" autocomplete="off" autocapitalize="off" spellcheck="false">' +
          esc(p.trail);
      }).join('');

      return '<div class="dictation-row" id="dict-row-' + idx + '">' +
        '<div class="dictation-top">' +
          '<span class="meta-text">' + esc(it.speaker) + ' · Câu ' + (idx + 1) + '</span>' +
          '<div class="panel-tools">' +
            '<button type="button" class="text-action" data-speak="' + esc(it.en) + '">' + icon('speaker', 'icon-sm') + '<span>Nghe câu</span></button>' +
            '<button type="button" class="text-action" data-dict-check="' + idx + '">Kiểm tra</button>' +
            '<button type="button" class="text-action" data-dict-reveal="' + idx + '">Hiện đáp án</button>' +
          '</div>' +
        '</div>' +
        '<p class="dictation-sentence">' + sentenceHtml + '</p>' +
        '<div class="q-feedback" data-dict-fb="' + idx + '" aria-live="polite"></div>' +
      '</div>';
    }).join('');
  }

  function checkDictationLine(idx) {
    var it = dictationItems[idx];
    var row = $('dict-row-' + idx);
    var fb = row && row.querySelector('[data-dict-fb]');
    if (!it || !row) return;
    var inps = row.querySelectorAll('.dictation-input');
    var allOk = true;
    var blankDiffParts = [];
    each(inps, function (inp, bi) {
      var expected = it.blanks[bi] || '';
      var blankOk = DB.textMatches(inp.value, { answer: expected });
      inp.classList.toggle('is-correct', blankOk);
      inp.classList.toggle('is-wrong', !blankOk);
      if (!blankOk) {
        allOk = false;
        var label = inps.length > 1 ? ('Ô ' + (bi + 1) + ': ') : '';
        if (inp.value.trim()) {
          var diff = renderWordDiffHtml(inp.value, [expected]);
          blankDiffParts.push(diff ? ('<div class="word-diff-line"><span>' + label + '</span>' + diff + '</div>') : ('<span>' + label + 'chưa khớp.</span>'));
        } else {
          blankDiffParts.push('<div class="word-diff-line"><span>' + label + 'chưa điền.</span></div>');
        }
      }
    });
    row.classList.remove('is-correct', 'is-wrong');
    row.classList.add(allOk ? 'is-correct' : 'is-wrong');
    if (fb) {
      fb.className = 'q-feedback ' + (allOk ? 'fb-ok' : 'fb-bad');
      if (allOk) {
        fb.textContent = 'Chính xác. Bạn đã nghe và chép đúng toàn bộ từ khóa.';
      } else {
        fb.innerHTML = '<span>Chưa khớp hết. Hãy thử tốc độ 0.75× ở trên rồi nghe lại.</span>' + blankDiffParts.join('');
      }
    }
    persistLessonStep('dialogue', { lastTab: 'dialogue' });
  }

  function resetRecorderUi(statusMsg) {
    if (recTimerInterval !== null) {
      clearInterval(recTimerInterval);
      recTimerInterval = null;
    }
    if (RECORDER && typeof RECORDER.isRecording === 'function' && RECORDER.isRecording()) {
      try { RECORDER.cancel(); } catch (e) {}
    }
    if (recLastCleanup) {
      try { recLastCleanup(); } catch (e) {}
      recLastCleanup = null;
    }
    var recAudio = $('recorder-audio');
    if (recAudio) {
      try { if (typeof recAudio.pause === 'function') recAudio.pause(); } catch (e) {}
      recAudio.removeAttribute('src');
      try { if (typeof recAudio.load === 'function') recAudio.load(); } catch (e) {}
      recAudio.hidden = true;
    }
    var recTimer = $('recorder-timer');
    if (recTimer) recTimer.textContent = '00:00';
    var recToggleBtn = $('recorder-toggle-btn');
    if (recToggleBtn) {
      recToggleBtn.classList.remove('is-recording');
      setLabel(recToggleBtn, 'Bắt đầu ghi âm');
    }
    var playTakeBtn = $('recorder-play-take-btn');
    if (playTakeBtn) playTakeBtn.disabled = true;
    var recStatus = $('recorder-status');
    if (recStatus && (!RECORDER || RECORDER.isSupported())) {
      recStatus.className = 'sync-status';
      recStatus.textContent = statusMsg || '';
    }
  }

  function handleRecorderFinished(res, isAutoStop) {
    if (recTimerInterval !== null) {
      clearInterval(recTimerInterval);
      recTimerInterval = null;
    }
    var recToggleBtn = $('recorder-toggle-btn');
    var recAudio = $('recorder-audio');
    var recStatus = $('recorder-status');
    var recTimer = $('recorder-timer');
    var playTakeBtn = $('recorder-play-take-btn');

    if (recToggleBtn) recToggleBtn.classList.remove('is-recording');

    if (res && res.blobUrl && recAudio) {
      if (recLastCleanup && recLastCleanup !== res.cleanup) {
        try { recLastCleanup(); } catch (e) {}
      }
      recLastCleanup = typeof res.cleanup === 'function' ? res.cleanup : null;
      recAudio.src = res.blobUrl;
      recAudio.hidden = false;
      if (playTakeBtn) playTakeBtn.disabled = false;
      if (recToggleBtn) setLabel(recToggleBtn, 'Ghi âm lại');
      if (recStatus) {
        setStatus('recorder-status', isAutoStop
          ? 'Đã tự động dừng sau 60 giây. Bấm Nghe mẫu hoặc Nghe lại bản ghi để so sánh.'
          : ('Đã ghi xong (' + (Math.round((res.durationMs || 0) / 100) / 10) + ' giây). Bấm Nghe mẫu hoặc Nghe lại bản ghi để so sánh.'), 'ok');
      }
      persistLessonStep('dialogue', { lastTab: 'dialogue' });
      return;
    }

    if (recToggleBtn) setLabel(recToggleBtn, 'Bắt đầu ghi âm');
    if (recTimer) recTimer.textContent = '00:00';
    if (playTakeBtn) playTakeBtn.disabled = true;
    if (recStatus) {
      setStatus('recorder-status', 'Không thu được dữ liệu âm thanh. Hãy kiểm tra micro và thử ghi lại.', 'error');
    }
  }

  function syncTtsVoiceNotice() {
    var notice = $('step3-tts-notice');
    if (!notice) return;
    if (!AUDIO || !AUDIO.isSupported()) {
      notice.textContent = 'Trình duyệt này chưa hỗ trợ phát âm TTS. Bạn vẫn có thể đọc hội thoại và luyện ghi âm.';
      notice.hidden = false;
      return;
    }
    if (typeof AUDIO.hasOfflineEnglishVoice === 'function' && AUDIO.hasOfflineEnglishVoice() === false) {
      notice.textContent = 'Thiết bị chưa cài giọng tiếng Anh offline; khi mất mạng phần đọc mẫu có thể không phát tiếng.';
      notice.hidden = false;
      return;
    }
    notice.hidden = true;
    notice.textContent = '';
  }

  function isDesktopDialogueWorkbench() {
    return !!(typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(min-width: 1060px)').matches);
  }

  function setDialogueMode(mode) {
    dlgMode = mode;
    stopDialogue();
    if (mode !== 'record') resetRecorderUi();
    var tabDlg = $('tab-dialogue');
    if (tabDlg) {
      tabDlg.classList.toggle('is-mode-record', mode === 'record');
      tabDlg.setAttribute('data-dlg-mode-active', mode);
    }
    var seg = $('dialogue-mode-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-dlg-mode]'), function (b) {
        var on = b.getAttribute('data-dlg-mode') === mode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    var railEl = $('dialogue-rail');
    var toolbar = $('dialogue-toolbar');
    var listenTools = $('dialogue-listen-tools');
    var roleplayWrap = $('roleplay-wrap');
    var linesEl = $('dialogue-lines');
    var dictEl = $('dialogue-dictation');
    var recEl = $('dialogue-recorder');
    var showScript = (mode === 'listen') || (mode === 'record' && isDesktopDialogueWorkbench());
    if (railEl) railEl.hidden = !HAS_DIALOGUE;
    if (toolbar) toolbar.hidden = !HAS_DIALOGUE;
    if (listenTools) listenTools.hidden = !HAS_DIALOGUE || !showScript;
    if (roleplayWrap) roleplayWrap.hidden = !HAS_DIALOGUE || !showScript;
    if (linesEl) linesEl.hidden = !HAS_DIALOGUE || !showScript;
    if (dictEl) dictEl.hidden = !HAS_DIALOGUE || (mode !== 'dictation');
    if (recEl) {
      recEl.classList.toggle('is-mode-record', mode === 'record');
      recEl.hidden = !HAS_DIALOGUE;
    }
  }

  function formatMmSs(totalSec) {
    var m = Math.floor(totalSec / 60);
    var s = totalSec % 60;
    return pad2(m) + ':' + pad2(s);
  }

  function initStep3Dialogue() {
    if (!HAS_DIALOGUE) {
      var seg = $('dialogue-mode-seg');
      var tb = $('dialogue-toolbar');
      var rail = $('dialogue-rail');
      var recBox = $('dialogue-recorder');
      if (seg) seg.hidden = true;
      if (tb) tb.hidden = true;
      if (rail) rail.hidden = true;
      if (recBox) recBox.hidden = true;
      return;
    }

    var dlg = D.dialogue;
    var lines = dlg.lines || [];
    setText('dialogue-title', dlg.titleVi || dlg.title || 'Hội thoại ngữ cảnh');

    var dlgSpeedSeg = $('dialogue-tts-speed-seg');
    if (dlgSpeedSeg) {
      dlgSpeedSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-speed]');
        if (!b) return;
        setTtsSpeed(b.getAttribute('data-speed'));
      });
    }
    syncSpeedButtons();
    syncTtsVoiceNotice();
    if (AUDIO && typeof AUDIO.onVoicesChanged === 'function') {
      AUDIO.onVoicesChanged(syncTtsVoiceNotice);
    }

    var contBtn = $('roleplay-continue-btn');
    if (contBtn) {
      contBtn.addEventListener('click', function () {
        if (typeof roleplayContinueHandler === 'function') {
          var fn = roleplayContinueHandler;
          roleplayContinueHandler = null;
          fn();
        }
      });
    }

    var speakers = [];
    lines.forEach(function (l) { if (speakers.indexOf(l.speaker) === -1) speakers.push(l.speaker); });

    var muteSel = $('roleplay-mute-select');
    var rolePills = $('roleplay-pills');
    function applyMutedSpeaker(nextSpeaker) {
      mutedSpeaker = nextSpeaker || '';
      if (muteSel && muteSel.value !== mutedSpeaker) muteSel.value = mutedSpeaker;
      if (rolePills) {
        each(rolePills.querySelectorAll('[data-roleplay-speaker]'), function (btn) {
          var on = (btn.getAttribute('data-roleplay-speaker') || '') === mutedSpeaker;
          btn.classList.toggle('is-active', on);
          btn.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      }
      stopDialogue();
      var dlgBox = $('dialogue-lines');
      if (dlgBox) {
        each(dlgBox.querySelectorAll('.dlg-line'), function (row, i) {
          var sp = lines[i] && lines[i].speaker;
          row.classList.toggle('is-muted-role', !!(mutedSpeaker && sp === mutedSpeaker));
        });
      }
    }

    if (muteSel) {
      muteSel.innerHTML = '<option value="">Nghe đủ các vai</option>' +
        speakers.map(function (sp) { return '<option value="' + esc(sp) + '">Tắt tiếng vai ' + esc(sp) + ' (bạn đóng vai này)</option>'; }).join('');
      muteSel.addEventListener('change', function () {
        applyMutedSpeaker(muteSel.value || '');
      });
    }
    if (rolePills) {
      rolePills.innerHTML = '<button type="button" class="btn btn-ghost btn-sm is-active" data-roleplay-speaker="" aria-pressed="true">Nghe đủ vai</button>' +
        speakers.map(function (sp) {
          return '<button type="button" class="btn btn-ghost btn-sm" data-roleplay-speaker="' + esc(sp) + '" aria-pressed="false">Đóng vai ' + esc(sp) + '</button>';
        }).join('');
      rolePills.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-roleplay-speaker]');
        if (!b) return;
        applyMutedSpeaker(b.getAttribute('data-roleplay-speaker') || '');
      });
    }

    var box = $('dialogue-lines');
    var recSel = $('recorder-line-select');
    var recSample = $('recorder-sample-text');
    var recPlayBtn = $('recorder-play-sample-btn');
    var recPlayTakeBtn = $('recorder-play-take-btn');
    var recToggleBtn = $('recorder-toggle-btn');
    var recStatus = $('recorder-status');
    var recAudio = $('recorder-audio');
    var recTimer = $('recorder-timer');

    function syncActiveRecorderLineHighlight(activeIdx) {
      if (!box) return;
      each(box.querySelectorAll('.dlg-line'), function (row, idx) {
        row.classList.toggle('is-recorder-target', idx === activeIdx);
      });
    }

    function selectRecorderLineIndex(lineIdx, shouldReset) {
      if (!lines[lineIdx]) return;
      if (recSel) recSel.value = String(lineIdx);
      if (recSample) recSample.textContent = lines[lineIdx].en;
      syncActiveRecorderLineHighlight(lineIdx);
      if (shouldReset) resetRecorderUi();
    }

    if (box) {
      box.innerHTML = lines.map(function (l, i) {
        var spIdx = Math.max(0, speakers.indexOf(l.speaker));
        var right = (spIdx % 2 === 1);
        var tone = speakerTone(l.speaker, spIdx);
        var avatarTxt = speakerAvatar(l.speaker);
        return '<div class="dlg-line dlg-row' + (right ? ' is-right' : ' is-left') + (i === 0 ? ' is-recorder-target' : '') + '" data-i="' + i + '" data-speaker-idx="' + Math.min(2, spIdx) + '">' +
          '<span class="dlg-speaker" data-avatar-tone="' + tone + '" title="' + esc(l.speaker) + '">' + esc(avatarTxt) + '</span>' +
          '<div class="dlg-bubble">' +
            '<span class="dlg-speaker-name">' + esc(l.speaker) + '</span>' +
            '<p class="dlg-en">' + esc(l.en) + '</p>' +
            '<p class="dlg-vi" hidden>' + esc(l.vi || '') + '</p>' +
          '</div>' +
          '<button type="button" class="icon-btn icon-btn-sm" data-speak-line="' + i + '" aria-label="Nghe câu của ' + esc(l.speaker) + '">' + icon('speaker', 'icon-sm') + '</button>' +
        '</div>';
      }).join('');

      box.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-speak-line]');
        var row = closest(ev.target, '.dlg-line[data-i]');
        var lineIdx = b ? parseInt(b.getAttribute('data-speak-line'), 10) : (row ? parseInt(row.getAttribute('data-i'), 10) : -1);
        if (lineIdx < 0 || !lines[lineIdx]) return;
        var isRecBusy = RECORDER && typeof RECORDER.isRecording === 'function' && RECORDER.isRecording();
        if (!isRecBusy) {
          var changedLine = !!(recSel && String(recSel.value) !== String(lineIdx));
          selectRecorderLineIndex(lineIdx, changedLine);
        }
        if (isRecBusy && !b) return;
        stopDialogue();
        persistLessonStep(null, { lastTab: 'dialogue' });
        highlightDialogueLine(lineIdx);
        if (AUDIO) {
          AUDIO.speak(lines[lineIdx].en, {
            onEnd: function () { highlightDialogueLine(-1); },
            onError: function () { highlightDialogueLine(-1); }
          });
        }
      });
    }

    var playBtn = $('dialogue-play-all');
    if (playBtn) {
      playBtn.addEventListener('click', playDialogue);
      if (!AUDIO || !AUDIO.isSupported()) playBtn.disabled = true;
    }
    var tgVi = $('dialogue-toggle-vi');
    if (tgVi) {
      tgVi.addEventListener('click', function () {
        var on = tgVi.getAttribute('aria-pressed') !== 'true';
        if (box) each(box.querySelectorAll('.dlg-vi'), function (p) { p.hidden = !on; });
        setLabel(tgVi, on ? 'Ẩn dịch tiếng Việt' : 'Hiện dịch tiếng Việt');
        tgVi.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    dictationItems = buildDictationForLines(lines);
    renderDictation();
    var dictBox = $('dialogue-dictation');
    if (dictBox) {
      dictBox.addEventListener('keydown', function (ev) {
        if (ev.key !== 'Enter') return;
        var inp = closest(ev.target, '.dictation-input');
        if (!inp) return;
        ev.preventDefault();
        var idx = parseInt(inp.getAttribute('data-dict-line'), 10);
        if (!Number.isNaN(idx)) checkDictationLine(idx);
      });

      dictBox.addEventListener('click', function (ev) {
        var sp = closest(ev.target, '[data-speak]');
        if (sp) {
          persistLessonStep(null, { lastTab: 'dialogue' });
          speakText(sp.getAttribute('data-speak'));
          return;
        }

        var chk = closest(ev.target, '[data-dict-check]');
        if (chk) {
          var idx = parseInt(chk.getAttribute('data-dict-check'), 10);
          if (!Number.isNaN(idx)) checkDictationLine(idx);
          return;
        }

        var rev = closest(ev.target, '[data-dict-reveal]');
        if (rev) {
          var rIdx = parseInt(rev.getAttribute('data-dict-reveal'), 10);
          var rIt = dictationItems[rIdx];
          var rRow = $('dict-row-' + rIdx);
          if (!rIt || !rRow) return;
          each(rRow.querySelectorAll('.dictation-input'), function (inp, bi) {
            inp.value = rIt.blanks[bi] || '';
            inp.classList.remove('is-correct', 'is-wrong');
          });
          var rFb = rRow.querySelector('[data-dict-fb]');
          if (rFb) { rFb.className = 'q-feedback'; rFb.textContent = 'Đáp án đầy đủ: ' + rIt.en; }
        }
      });
    }

    if (recSel) {
      recSel.innerHTML = lines.map(function (l, i) {
        return '<option value="' + i + '">Câu ' + (i + 1) + ' (' + esc(l.speaker) + '): ' + esc(l.en.slice(0, 64)) + (l.en.length > 64 ? '…' : '') + '</option>';
      }).join('');
      selectRecorderLineIndex(0, false);
      recSel.addEventListener('change', function () {
        var idx = parseInt(recSel.value, 10) || 0;
        selectRecorderLineIndex(idx, true);
      });
    }

    if (recPlayBtn) {
      recPlayBtn.addEventListener('click', function () {
        if (recAudio && typeof recAudio.pause === 'function') {
          try { recAudio.pause(); } catch (e) {}
        }
        var idx = parseInt((recSel && recSel.value) || '0', 10) || 0;
        if (lines[idx]) speakText(lines[idx].en);
      });
    }

    if (recPlayTakeBtn) {
      recPlayTakeBtn.addEventListener('click', function () {
        if (!recAudio || recAudio.hidden || !recAudio.getAttribute('src')) return;
        stopDialogue();
        try {
          recAudio.currentTime = 0;
          var p = recAudio.play();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      });
    }

    if (recToggleBtn) {
      if (!RECORDER || !RECORDER.isSupported()) {
        recToggleBtn.disabled = true;
        if (recStatus) recStatus.textContent = 'Trình duyệt này chưa hỗ trợ MediaRecorder offline.';
      } else {
        recToggleBtn.addEventListener('click', function () {
          if (RECORDER.isRecording()) {
            RECORDER.stop().then(function (res) {
              handleRecorderFinished(res, false);
            }).catch(function () {
              handleRecorderFinished(null, false);
            });
          } else {
            stopDialogue();
            if (recAudio && typeof recAudio.pause === 'function') {
              try { recAudio.pause(); } catch (e) {}
            }
            if (recStatus) { recStatus.className = 'sync-status'; recStatus.textContent = 'Đang xin quyền micro cục bộ...'; }
            RECORDER.start({
              maxDurationMs: 60000,
              onAutoStop: function (res) {
                handleRecorderFinished(res, true);
              }
            }).then(function () {
              recStartMs = Date.now();
              if (recTimer) recTimer.textContent = '00:00';
              recToggleBtn.classList.add('is-recording');
              setLabel(recToggleBtn, 'Dừng ghi âm');
              if (recStatus) { recStatus.className = 'sync-status'; recStatus.textContent = 'Đang ghi âm 100% offline trên thiết bị...'; }
              clearInterval(recTimerInterval);
              recTimerInterval = setInterval(function () {
                var sec = Math.floor((Date.now() - recStartMs) / 1000);
                if (recTimer) recTimer.textContent = formatMmSs(sec);
              }, 250);
            }).catch(function (err) {
              recToggleBtn.classList.remove('is-recording');
              setLabel(recToggleBtn, 'Bắt đầu ghi âm');
              if (recStatus) {
                recStatus.className = 'sync-status is-error';
                recStatus.textContent = (err && err.message) || 'Không thể bắt đầu ghi âm.';
              }
            });
          }
        });
      }
    }

    var modeSeg = $('dialogue-mode-seg');
    if (modeSeg) {
      modeSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-dlg-mode]');
        if (b) setDialogueMode(b.getAttribute('data-dlg-mode'));
      });
    }

    if (typeof window !== 'undefined' && window.matchMedia) {
      var dlgMq = window.matchMedia('(min-width: 1060px)');
      var onDlgMqChange = function () {
        if (!HAS_DIALOGUE || dlgMode !== 'record') return;
        var showScriptNow = isDesktopDialogueWorkbench();
        var lTools = $('dialogue-listen-tools');
        var rWrap = $('roleplay-wrap');
        var lBox = $('dialogue-lines');
        if (lTools) lTools.hidden = !showScriptNow;
        if (rWrap) rWrap.hidden = !showScriptNow;
        if (lBox) lBox.hidden = !showScriptNow;
      };
      if (dlgMq && typeof dlgMq.addEventListener === 'function') {
        dlgMq.addEventListener('change', onDlgMqChange);
      }
    }

    setDialogueMode(D.isPractice ? 'dictation' : 'listen');
  }

  /* ---------- STEP 4: DUAL PRACTICE ENGINE ---------- */
  function sentenceWithInput(sentence, makeInput) {
    var s = String(sentence);
    var segs = s.split(BLANK_G);
    var n = segs.length - 1;
    function inp(k, total) { return typeof makeInput === 'function' ? makeInput(k, total) : String(makeInput); }
    if (n < 1) return '<span class="q-seg">' + esc(s) + '</span> ' + inp(0, 1);
    var out = '';
    for (var k = 0; k < segs.length; k++) {
      out += '<span class="q-seg">' + esc(segs[k]) + '</span>';
      if (k < n) out += inp(k, n);
    }
    return out;
  }

  function inputHtml(cls, type, i, part, total) {
    part = part || 0; total = total || 1;
    var multi = total > 1;
    return '<input type="text" class="' + cls + (multi ? ' fill-input-part' : '') + '" data-type="' + type + '" data-i="' + i + '" data-part="' + part + '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" aria-label="Đáp án câu ' + (i + 1) + (multi ? ', ô ' + (part + 1) + '/' + total : '') + '">';
  }

  function inputMaker(cls, type, i) {
    return function (part, total) { return inputHtml(cls, type, i, part, total); };
  }

  function resolveMcAnswerIndex(q) {
    var opts = q.options || q.choices || [];
    var a = q.answer != null ? q.answer : (q.correct != null ? q.correct : q.correctIndex);
    if (typeof a === 'number') return a;
    var s = String(a).trim();
    var idx = -1;
    opts.forEach(function (o, k) { if (idx === -1 && String(o).trim() === s) idx = k; });
    if (idx === -1) opts.forEach(function (o, k) { if (idx === -1 && DB.normalizeAnswer(o) === DB.normalizeAnswer(s)) idx = k; });
    if (idx === -1 && /^[A-Da-d]$/.test(s)) idx = s.toUpperCase().charCodeAt(0) - 65;
    return idx;
  }

  function computeTotalRawQuestions() {
    return TYPES.reduce(function (n, t) { return n + ALL_EX[t.key].length; }, 0);
  }

  function selectEvenStrideItems(arr, quota) {
    if (!Array.isArray(arr) || arr.length <= quota) return (arr || []).slice();
    if (quota <= 0) return [];
    var picked = [];
    var used = {};
    for (var k = 0; k < quota; k++) {
      var idx = Math.min(arr.length - 1, Math.floor((k * arr.length) / quota));
      while (used[idx] && idx < arr.length - 1) idx++;
      while (used[idx] && idx > 0) idx--;
      if (!used[idx]) {
        used[idx] = true;
        picked.push({ idx: idx, item: arr[idx] });
      }
    }
    picked.sort(function (a, b) { return a.idx - b.idx; });
    return picked.map(function (x) { return x.item; });
  }

  function selectVocabCoverageItems(arr, quota, vocabTerms, coveredSet) {
    if (!Array.isArray(arr) || arr.length <= quota) {
      (arr || []).forEach(function (q) {
        var blob = (promptOf(q) + ' ' + DB.displayAnswer(q)).toLowerCase();
        vocabTerms.forEach(function (term) {
          if (term && blob.indexOf(term) !== -1) coveredSet.add(term);
        });
      });
      return (arr || []).slice();
    }
    if (quota <= 0) return [];
    var chosenIdx = [];
    var used = {};
    for (var pick = 0; pick < quota; pick++) {
      var targetPos = Math.floor((pick * arr.length) / quota);
      var bestIdx = -1;
      var bestScore = -1;
      for (var i = 0; i < arr.length; i++) {
        if (used[i]) continue;
        var q = arr[i];
        var blob = (promptOf(q) + ' ' + DB.displayAnswer(q)).toLowerCase();
        var covScore = 0;
        for (var vt = 0; vt < vocabTerms.length; vt++) {
          var term = vocabTerms[vt];
          if (term && blob.indexOf(term) !== -1) {
            covScore += coveredSet.has(term) ? 2 : 10;
          }
        }
        var strideBonus = Math.max(0, 3 - Math.abs(i - targetPos) * 0.25);
        var totalScore = covScore + strideBonus;
        if (totalScore > bestScore) {
          bestScore = totalScore;
          bestIdx = i;
        }
      }
      if (bestIdx !== -1) {
        used[bestIdx] = true;
        chosenIdx.push(bestIdx);
        var pickedBlob = (promptOf(arr[bestIdx]) + ' ' + DB.displayAnswer(arr[bestIdx])).toLowerCase();
        vocabTerms.forEach(function (term) {
          if (term && pickedBlob.indexOf(term) !== -1) coveredSet.add(term);
        });
      }
    }
    chosenIdx.sort(function (a, b) { return a - b; });
    return chosenIdx.map(function (idx) { return arr[idx]; });
  }

  function computeBalancedExercises() {
    var totalAll = computeTotalRawQuestions();
    // Opus §5 Ruling: Even Practice Days & Stage Skip ALWAYS run 100% of their pool
    if (!compactScope || D.isPractice || SKIP_STAGE > 0) {
      TYPES.forEach(function (t) { EX[t.key] = ALL_EX[t.key].slice(); });
      return;
    }

    // Milestone Exam Day (S1-S4 60Q -> 32Q standard option; S5-S6 34Q -> full)
    if (D.isExam) {
      if (totalAll <= 40) {
        TYPES.forEach(function (t) { EX[t.key] = ALL_EX[t.key].slice(); });
        return;
      }
      var examCoreArr = Array.isArray(D.examCoreQids) && D.examCoreQids.length >= 20
        ? D.examCoreQids
        : (Array.isArray(D.practiceCoreQids) && D.practiceCoreQids.length >= 20 ? D.practiceCoreQids : null);
      if (examCoreArr) {
        var examCoreSet = new Set(examCoreArr.map(String));
        var matchedExam = 0;
        TYPES.forEach(function (t) {
          EX[t.key] = ALL_EX[t.key].filter(function (q, origIdx) {
            return examCoreSet.has(questionKey(t.key, origIdx, q));
          });
          matchedExam += EX[t.key].length;
        });
        if (matchedExam >= 20) return;
      }
      var examQuotas = { mc: 10, fill: 8, build: 6, trans: 4, review: 4 };
      TYPES.forEach(function (t) {
        EX[t.key] = selectEvenStrideItems(ALL_EX[t.key], examQuotas[t.key] || 4);
      });
      return;
    }

    // Odd New-Lesson Day (34-35Q -> 14 curated core questions)
    if (totalAll <= 16) {
      TYPES.forEach(function (t) { EX[t.key] = ALL_EX[t.key].slice(); });
      return;
    }
    if (Array.isArray(D.practiceCoreQids) && D.practiceCoreQids.length > 0) {
      var coreSet = new Set(D.practiceCoreQids.map(String));
      var matchedOdd = 0;
      TYPES.forEach(function (t) {
        EX[t.key] = ALL_EX[t.key].filter(function (q, origIdx) {
          return coreSet.has(questionKey(t.key, origIdx, q));
        });
        matchedOdd += EX[t.key].length;
      });
      if (matchedOdd > 0) return;
    }

    var oddQuotas = { mc: 4, fill: 3, build: 3, trans: 2, review: 2 };
    var vocabTerms = (Array.isArray(D.vocab) ? D.vocab : []).map(function (v) {
      return vocabKey(v && v.en);
    }).filter(Boolean);
    var coveredTerms = new Set();
    TYPES.forEach(function (t) {
      EX[t.key] = selectVocabCoverageItems(ALL_EX[t.key], oddQuotas[t.key] || 2, vocabTerms, coveredTerms);
    });
  }

  function totalQuestions() {
    return TYPES.reduce(function (n, t) { return n + EX[t.key].length; }, 0);
  }

  function rebuildFlatQuestions() {
    flatQuestions = [];
    var g = 0;
    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        var idx = flatQuestions.length;
        g++;
        flatQuestions.push({
          idx: idx,
          gnum: g,
          type: t.key,
          i: i,
          q: q,
          qidStr: questionKey(t.key, i, q),
          partLabel: t.label,
          blockId: t.block
        });
      });
    });
    if (focusCursor >= flatQuestions.length) {
      focusCursor = Math.max(0, flatQuestions.length - 1);
    }
    if (focusCursor < 0) focusCursor = 0;
  }

  function shuffledWords(arr, seed) {
    var a = arr.slice();
    var s = seed * 9301 + 49297;
    function rnd() { s = (s * 9301 + 49297) % 233280; return s / 233280; }
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    if (a.length > 1 && a.every(function (x, k) { return x.w === arr[k].w; })) a.push(a.shift());
    return a;
  }

  function initBuildState() {
    buildState = EX.build.map(function (q, i) {
      var words = Array.isArray(q.words) && q.words.length
        ? q.words
        : String(DB.displayAnswer(q)).split(/\s+/).filter(Boolean);
      var objs = words.map(function (w, k) { return { id: k, w: String(w) }; });
      return { words: shuffledWords(objs, D.day * 31 + i + 1), chosen: [] };
    });
  }

  function qHeaderControls(type, i, q) {
    var qidStr = questionKey(type, i, q);
    var isFlagged = flagsSet.has(qidStr);
    return '<div class="q-tools">' +
      '<button type="button" class="flag-btn' + (isFlagged ? ' is-flagged' : '') + '" data-flag-q="' + esc(qidStr) + '" aria-pressed="' + (isFlagged ? 'true' : 'false') + '">' +
        icon('flag', 'icon-sm') + '<span>Cờ</span>' +
      '</button>' +
    '</div>';
  }

  function qActionRowHtml(type, i, q) {
    var hasHint = !!(q && q.hint);
    var qidStr = questionKey(type, i, q);
    var showCheck = practiceMode === 'guided';
    return '<div class="q-action-row">' +
      (showCheck ? '<button type="button" class="text-action" data-check-one="' + type + ':' + i + '">Kiểm tra câu này</button>' : '') +
      (type === 'build' ? '<button type="button" class="text-action" data-build-reset="' + i + '" disabled>Đặt lại câu</button>' : '') +
      (hasHint ? '<button type="button" class="text-action" data-toggle-hint="' + esc(qidStr) + '" aria-expanded="false">' + icon('bulb', 'icon-sm') + '<span>Xem gợi ý (H)</span></button>' : '') +
    '</div>' +
    (hasHint ? '<p class="q-hint" data-hint-body="' + esc(qidStr) + '" hidden><span class="q-hint-label">Gợi ý:</span> ' + esc(q.hint) + '</p>' : '');
  }

  function renderBuildQuestion(i) {
    var st = buildState[i];
    if (!st) return;
    var q = EX.build[i];
    var qidStr = questionKey('build', i, q);
    var isLocked = !!checkedMap[qidStr] && (submitted || practiceMode === 'guided');
    var byId = {};
    st.words.forEach(function (o) { byId[o.id] = o; });
    var el = qEl('build', i);
    if (!el) return;
    var slots = el.querySelector('.build-answer');
    var pool = el.querySelector('.build-pool');
    var resetBtn = el.querySelector('[data-build-reset]');
    if (slots) {
      slots.innerHTML = st.chosen.length
        ? st.chosen.map(function (id) {
          return '<button type="button" class="word-chip" data-build-remove="' + id + '"' + (isLocked ? ' disabled' : '') + '>' + esc(byId[id].w) + '</button>';
        }).join('')
        : '<span class="build-placeholder">Bấm các từ bên dưới để ghép câu</span>';
    }
    if (pool) {
      pool.innerHTML = st.words.filter(function (o) { return st.chosen.indexOf(o.id) === -1; }).map(function (o) {
        return '<button type="button" class="word-chip" data-build-add="' + o.id + '"' + (isLocked ? ' disabled' : '') + '>' + esc(o.w) + '</button>';
      }).join('');
    }
    if (resetBtn) {
      resetBtn.disabled = isLocked || st.chosen.length === 0;
    }
  }

  function renderAllPracticeBlocks() {
    initBuildState();

    TYPES.forEach(function (t) {
      var blk = $(t.block);
      if (blk) setHiddenAndInert(blk, EX[t.key].length === 0);
    });

    var globalIdx = 0;

    var mcBox = $('eng-mc');
    if (mcBox) {
      mcBox.innerHTML = EX.mc.map(function (q, i) {
        globalIdx++;
        var qidStr = questionKey('mc', i, q);
        var opts = q.options || q.choices || [];
        return '<div class="q-item" data-type="mc" data-i="' + i + '" data-qid="' + esc(qidStr) + '" data-gnum="' + globalIdx + '" id="q-mc-' + i + '">' +
          '<div class="q-head">' +
            '<p class="q-text"><span class="q-num">' + globalIdx + '.</span>' + esc(promptOf(q)) + '</p>' +
            qHeaderControls('mc', i, q) +
          '</div>' +
          '<div class="q-options opts-grid' + (opts.length === 4 ? ' is-2x2' : '') + '" role="radiogroup" aria-label="Câu ' + globalIdx + '">' + opts.map(function (o, j) {
            return '<label class="opt opt-tile">' +
              '<input type="radio" name="mc-' + i + '" value="' + j + '">' +
              '<span class="opt-keycap tabular-num" aria-hidden="true">' + (j + 1) + '</span>' +
              '<span>' + esc(o) + '</span>' +
            '</label>';
          }).join('') + '</div>' +
          qActionRowHtml('mc', i, q) +
          '<div class="q-feedback" aria-live="polite"></div>' +
        '</div>';
      }).join('');
    }

    var fillBox = $('eng-fill');
    if (fillBox) {
      fillBox.innerHTML = EX.fill.map(function (q, i) {
        globalIdx++;
        var qidStr = questionKey('fill', i, q);
        return '<div class="q-item" data-type="fill" data-i="' + i + '" data-qid="' + esc(qidStr) + '" data-gnum="' + globalIdx + '" id="q-fill-' + i + '">' +
          '<div class="q-head">' +
            '<p class="q-text"><span class="q-num">' + globalIdx + '.</span>' + sentenceWithInput(promptOf(q), inputMaker('fill-input', 'fill', i)) + '</p>' +
            qHeaderControls('fill', i, q) +
          '</div>' +
          qActionRowHtml('fill', i, q) +
          '<div class="q-feedback" aria-live="polite"></div>' +
        '</div>';
      }).join('');
    }

    var buildBox = $('eng-build');
    if (buildBox) {
      buildBox.innerHTML = EX.build.map(function (q, i) {
        globalIdx++;
        var qidStr = questionKey('build', i, q);
        var vi = q.vi || q.translation || '';
        return '<div class="q-item" data-type="build" data-i="' + i + '" data-qid="' + esc(qidStr) + '" data-gnum="' + globalIdx + '" id="q-build-' + i + '">' +
          '<div class="q-head">' +
            '<p class="q-text"><span class="q-num">' + globalIdx + '.</span>' + (vi ? esc(vi) : 'Ghép các từ thành câu hoàn chỉnh.') + '</p>' +
            qHeaderControls('build', i, q) +
          '</div>' +
          '<div class="build-answer" aria-label="Câu đang ghép" aria-live="polite"></div>' +
          '<div class="build-pool" aria-label="Kho từ"></div>' +
          qActionRowHtml('build', i, q) +
          '<div class="q-feedback" aria-live="polite"></div>' +
        '</div>';
      }).join('');
      EX.build.forEach(function (q, i) { renderBuildQuestion(i); });
    }

    [
      { key: 'trans', boxId: 'eng-transform', cls: 'trans-input' },
      { key: 'review', boxId: 'eng-review', cls: 'review-input' }
    ].forEach(function (cfg) {
      var box = $(cfg.boxId);
      if (!box) return;
      box.innerHTML = EX[cfg.key].map(function (q, i) {
        globalIdx++;
        var qidStr = questionKey(cfg.key, i, q);
        var p = promptOf(q);
        var inline = BLANK_RE.test(p);
        return '<div class="q-item" data-type="' + cfg.key + '" data-i="' + i + '" data-qid="' + esc(qidStr) + '" data-gnum="' + globalIdx + '" id="q-' + cfg.key + '-' + i + '">' +
          '<div class="q-head">' +
            '<p class="q-text"><span class="q-num">' + globalIdx + '.</span>' + (inline ? sentenceWithInput(p, inputMaker(cfg.cls, cfg.key, i)) : esc(p)) + '</p>' +
            qHeaderControls(cfg.key, i, q) +
          '</div>' +
          (inline ? '' : '<div class="q-answer-row">' + inputHtml(cfg.cls, cfg.key, i, 0, 1) + '</div>') +
          qActionRowHtml(cfg.key, i, q) +
          '<div class="q-feedback" aria-live="polite"></div>' +
        '</div>';
      }).join('');
    });

    rebuildFlatQuestions();
    renderExamPalette();
    updatePracticeProgress();
    syncFocusModeLayout();
  }

  function readUserValue(type, i) {
    var el = qEl(type, i);
    if (!el) return '';
    if (type === 'mc') {
      var chk = el.querySelector('input[type="radio"]:checked');
      return chk ? String(chk.value) : '';
    }
    if (type === 'build') {
      var st = buildState[i];
      if (!st || !st.chosen.length) return '';
      var byId = {};
      st.words.forEach(function (o) { byId[o.id] = o; });
      return st.chosen.map(function (id) { return byId[id].w; }).join(' ');
    }
    var inps = Array.prototype.slice.call(el.querySelectorAll('input[type="text"]'));
    return inps.map(function (x) { return x.value.trim(); }).join(' ||| ');
  }

  function applySavedValue(type, i, savedVal) {
    var el = qEl(type, i);
    if (!el || !savedVal) return;
    if (type === 'mc') {
      var rad = el.querySelector('input[type="radio"][value="' + savedVal + '"]');
      if (rad) rad.checked = true;
      return;
    }
    if (type === 'build') {
      var st = buildState[i];
      if (!st) return;
      var targetWords = String(savedVal).split(/\s+/).filter(Boolean);
      var used = {};
      st.chosen = [];
      targetWords.forEach(function (tw) {
        for (var k = 0; k < st.words.length; k++) {
          if (!used[st.words[k].id] && st.words[k].w === tw) {
            used[st.words[k].id] = true;
            st.chosen.push(st.words[k].id);
            break;
          }
        }
      });
      renderBuildQuestion(i);
      return;
    }
    var parts = String(savedVal).split(' ||| ');
    var inps = el.querySelectorAll('input[type="text"]');
    each(inps, function (inp, idx) {
      if (parts[idx] !== undefined) inp.value = parts[idx];
    });
  }

  function isAnswered(type, i) {
    var el = qEl(type, i);
    if (!el) return false;
    if (type === 'mc') return !!el.querySelector('input[type="radio"]:checked');
    if (type === 'build') {
      var st = buildState[i];
      return st && st.chosen.length > 0 && st.chosen.length === st.words.length;
    }
    var inps = el.querySelectorAll('input[type="text"]');
    if (!inps.length) return false;
    if (inps.length === 1) return !!inps[0].value.trim();
    var all = true;
    each(inps, function (x) { if (!x.value.trim()) all = false; });
    return all || inps[0].value.trim().split(/\s+/).length > 1;
  }

  function countAnswered() {
    var n = 0;
    TYPES.forEach(function (t) { EX[t.key].forEach(function (q, i) { if (isAnswered(t.key, i)) n++; }); });
    return n;
  }

  function renderExamPalette() {
    var pal = $('exam-palette');
    var grid = $('exam-palette-grid');
    if (!pal || !grid) return;
    var total = totalQuestions();
    pal.hidden = (total <= 0);
    if (pal.hidden) return;

    var btns = [];
    var gNum = 0;
    var answeredCount = 0;
    var flaggedCount = 0;
    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        gNum++;
        var qidStr = questionKey(t.key, i, q);
        var ans = isAnswered(t.key, i);
        var flg = flagsSet.has(qidStr);
        if (ans) answeredCount++;
        if (flg) flaggedCount++;
        var cls = 'pal-btn';
        var showGraded = submitted || (practiceMode === 'guided' && !!checkedMap[qidStr]);
        var graded = latestAttempt[qidStr] || firstAttempt[qidStr];
        if (showGraded && graded) {
          cls += graded.ok ? ' is-correct' : ' is-wrong';
        } else {
          if (flg) cls += ' is-flagged';
          else if (ans) cls += ' is-answered';
        }
        btns.push('<button type="button" class="' + cls + '" data-jump-q="q-' + t.key + '-' + i + '" aria-label="Câu ' + gNum + (flg ? ', đã gắn cờ' : '') + '">' + gNum + (flg ? '*' : '') + '</button>');
      });
    });
    grid.innerHTML = btns.join('');
    setText('exam-palette-legend', 'Đã trả lời: ' + answeredCount + '/' + gNum + ' · Gắn cờ: ' + flaggedCount);
  }

  function updatePracticeProgress() {
    var total = totalQuestions();
    var answered = countAnswered();
    var pct = total ? Math.round((answered / total) * 100) : 0;
    setText('practice-progress-text', 'Đã trả lời ' + answered + ' trên ' + total + ' câu');
    var bar = $('practice-progress-bar');
    if (bar) bar.value = pct;
    renderExamPalette();
    updateFocusProgressBar();
    updateHeaderProgress();
  }

  function collectDraftAnswers() {
    var answers = {};
    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        var val = readUserValue(t.key, i);
        if (val) answers[questionKey(t.key, i, q)] = val;
      });
    });
    return answers;
  }

  var saveDraftDebounced = debounce(function () {
    if (!D || submitted) return;
    var answers = collectDraftAnswers();
    DB.saveDraft(D.day, {
      contentVersion: DATA.getContentVersion(),
      answers: answers,
      firstAttempt: firstAttempt,
      flags: Array.from(flagsSet),
      mode: practiceMode,
      lastTab: activeTab,
      practiceTotal: totalQuestions()
    }).then(function () {
      setText('draft-status', 'Đã tự động lưu nháp lúc ' + new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }));
    });
  }, 500);

  function restoreDraftIfPresent() {
    var dr = DB.getDraft(D.day, DATA.getContentVersion());
    if (!dr) return;
    if (dr.mode === 'exam' || dr.mode === 'guided') {
      if (!D.isExam && !SKIP_STAGE) practiceMode = dr.mode;
    }
    firstAttempt = Object.assign({}, dr.firstAttempt || {});
    flagsSet = new Set(Array.isArray(dr.flags) ? dr.flags : []);

    var savedKeys = Object.keys(dr.answers || {});
    if (D.isExam && SKIP_STAGE === 0 && (savedKeys.length > 0 || Object.keys(firstAttempt).length > 0)) {
      examStarted = true;
    }
    if (compactScope && (savedKeys.length || (D.isExam && Number(dr.practiceTotal) > 40))) {
      var inCompact = new Set();
      TYPES.forEach(function (t) { EX[t.key].forEach(function (q, i) { inCompact.add(questionKey(t.key, i, q)); }); });
      var needsExpand = (D.isExam && Number(dr.practiceTotal) > 40) || savedKeys.some(function (k) { return !inCompact.has(k); });
      if (needsExpand) {
        compactScope = false;
        examSelectedScope = 'full';
        computeBalancedExercises();
      }
    }

    syncPracticeModeUI();
    renderAllPracticeBlocks();

    comboCount = 0;
    maxCombo = 0;
    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        var qidStr = questionKey(t.key, i, q);
        if (dr.answers && dr.answers[qidStr]) {
          applySavedValue(t.key, i, dr.answers[qidStr]);
        }
        if (practiceMode === 'guided' && firstAttempt[qidStr]) {
          var res = gradeOne(t.key, i);
          latestAttempt[qidStr] = { ok: !!res.ok, given: res.given };
          checkedMap[qidStr] = true;
          showFeedback(t.key, i, res, true);
          lockQuestion(t.key, i, true);
          if (firstAttempt[qidStr].ok) {
            comboCount++;
            if (comboCount > maxCombo) maxCombo = comboCount;
          } else {
            comboCount = 0;
          }
        }
      });
    });

    // Advance focusCursor to first unchecked question in restored draft
    var firstUnchecked = -1;
    for (var fi = 0; fi < flatQuestions.length; fi++) {
      if (!checkedMap[flatQuestions[fi].qidStr]) {
        firstUnchecked = fi;
        break;
      }
    }
    if (firstUnchecked >= 0) focusCursor = firstUnchecked;

    renderComboStatus();
    updatePracticeProgress();
    syncFocusModeLayout();
    setText('draft-status', 'Đã khôi phục bản nháp lưu trước đó.');
  }

  function gradeOne(type, i) {
    var q = EX[type][i];
    var el = qEl(type, i);
    var ok = false, expected = '', given = '';
    if (type === 'mc') {
      var opts = q.options || q.choices || [];
      var chk = el ? el.querySelector('input[type="radio"]:checked') : null;
      var correctIdx = resolveMcAnswerIndex(q);
      var sel = chk ? parseInt(chk.value, 10) : -1;
      given = sel >= 0 ? String(opts[sel] || '') : '';
      ok = sel !== -1 && sel === correctIdx;
      expected = opts[correctIdx] != null ? String(opts[correctIdx]) : DB.displayAnswer(q);
    } else if (type === 'build') {
      var st = buildState[i], byId = {};
      st.words.forEach(function (o) { byId[o.id] = o; });
      given = st.chosen.map(function (id) { return byId[id].w; }).join(' ');
      ok = st.chosen.length > 0 && DB.textMatches(given, q);
      expected = DB.displayAnswer(q);
    } else {
      var inputs = el ? Array.prototype.slice.call(el.querySelectorAll('input[type="text"]')) : [];
      given = inputs.map(function (x) { return x.value.trim(); }).filter(Boolean).join(' ');
      ok = DB.textMatches(given, q);
      expected = DB.displayAnswer(q);
    }
    return { ok: ok, expected: String(expected), given: String(given) };
  }

  function buildMistakePrompt(type, i, q) {
    if (type === 'build') {
      var st = buildState[i];
      var wordsText = st ? st.words.map(function (o) { return o.w; }).join(' / ') : (q.words || []).join(' / ');
      var lead = q.vi || q.translation || 'Sắp xếp từ thành câu hoàn chỉnh';
      return lead + ' [' + wordsText + ']';
    }
    return promptOf(q);
  }

  function buildFeedbackHtml(type, q, res, isRestored, qidStr) {
    var note = q.explanation || q.note || q.why || '';
    var fa = firstAttempt[qidStr];
    var faNote = (!isRestored && fa && !fa.ok && res.ok)
      ? ' <span class="fb-note">(Đúng ở lần thử lại. Đã tính đạt câu này; thống kê giữ lần thử đầu.)</span>'
      : '';

    if (res.ok) {
      return '<span><span class="fb-mark">Chính xác.</span>' + faNote + (note ? ' <span class="fb-note">' + esc(note) + '</span>' : '') + '</span>';
    }
    var diffHtml = ((type === 'build' || type === 'trans' || type === 'fill' || type === 'review') && res.given && type !== 'mc')
      ? renderWordDiffHtml(res.given, DB.acceptedAnswers(q))
      : '';
    return '<span><span class="fb-mark">Chưa đúng.</span> ' +
      (res.given ? 'Bạn trả lời: <s>' + esc(res.given) + '</s>. ' : 'Bạn chưa trả lời. ') +
      'Đáp án đúng: <b>' + esc(res.expected) + '</b>.' +
      (note ? ' <span class="fb-note">' + esc(note) + '</span>' : '') +
    '</span>' +
    diffHtml;
  }

  function showFeedback(type, i, res, isRestored) {
    var el = qEl(type, i);
    var q = EX[type][i];
    if (!el || !q) return;
    el.classList.remove('is-correct', 'is-wrong');
    el.classList.add(res.ok ? 'is-correct' : 'is-wrong');

    if (type === 'mc') {
      var correctIdx = resolveMcAnswerIndex(q);
      each(el.querySelectorAll('.opt-tile, .opt'), function (lbl, optIdx) {
        lbl.classList.remove('is-correct', 'is-wrong');
        var rad = lbl.querySelector('input[type="radio"]');
        var isSel = !!(rad && rad.checked);
        if (optIdx === correctIdx) lbl.classList.add('is-correct');
        else if (isSel && !res.ok) lbl.classList.add('is-wrong');
      });
    }

    var fb = el.querySelector('.q-feedback');
    if (!fb) return;
    fb.classList.remove('fb-ok', 'fb-bad');
    fb.classList.add(res.ok ? 'fb-ok' : 'fb-bad');

    var qidStr = questionKey(type, i, q);
    fb.innerHTML = buildFeedbackHtml(type, q, res, isRestored, qidStr);
  }

  function recordFirstAttemptOnce(type, i, res) {
    var q = EX[type][i];
    var qidStr = questionKey(type, i, q);
    if (firstAttempt[qidStr]) return false;
    firstAttempt[qidStr] = { ok: !!res.ok, given: res.given };

    var allAccepted = type === 'mc' ? [] : DB.acceptedAnswers(q);
    var payload = res.ok ? null : {
      id: qidStr,
      qid: qidStr,
      day: D.day,
      cefr: D.cefr,
      part: type,
      prompt: buildMistakePrompt(type, i, q),
      userAnswer: res.given,
      answer: type === 'mc' ? res.expected : (allAccepted.length ? allAccepted.join(' | ') : res.expected),
      hint: q.hint || q.note || '',
      options: type === 'mc' ? (q.options || q.choices) : undefined
    };
    DB.recordPracticeAttempt(D.day, type, qidStr, true, res.ok, payload);
    return true;
  }

  function renderComboStatus() {
    var hideCombo = (practiceMode === 'exam') || (SKIP_STAGE > 0) || (comboCount < 2);
    var tier = comboCount >= 7 ? 'blazing' : (comboCount >= 4 ? 'hot' : 'warm');
    var isHot = comboCount >= 4;
    var label = 'Combo ×' + comboCount;

    ['focus-combo-status', 'practice-combo-status'].forEach(function (pillId) {
      var pill = $(pillId);
      if (!pill) return;
      pill.hidden = hideCombo;
      pill.classList.toggle('is-hot', !hideCombo && isHot);
      pill.setAttribute('data-combo-tier', hideCombo ? 'none' : tier);
    });
    setText('focus-combo-text', label);
    setText('practice-combo-text', label);
  }

  function checkSingleGuided(type, i) {
    var q = EX[type][i];
    if (!q) return null;
    var qidStr = questionKey(type, i, q);
    var wasFirst = !firstAttempt[qidStr];
    var res = gradeOne(type, i);
    recordFirstAttemptOnce(type, i, res);
    if (wasFirst && practiceMode === 'guided') {
      if (res.ok) {
        comboCount++;
        if (comboCount > maxCombo) maxCombo = comboCount;
      } else {
        comboCount = 0;
      }
      renderComboStatus();
    }
    latestAttempt[qidStr] = { ok: !!res.ok, given: res.given };
    checkedMap[qidStr] = true;
    skippedQids.delete(qidStr);
    showFeedback(type, i, res, false);
    lockQuestion(type, i, true);
    renderExamPalette();
    updateFocusProgressBar();
    updateHeaderProgress();
    syncFocusActionDock();
    saveDraftDebounced();
    return res;
  }

  function lockQuestion(type, i, on) {
    var el = qEl(type, i);
    if (!el) return;
    var useReadOnly = (practiceMode === 'guided' && !submitted);
    each(el.querySelectorAll('input'), function (inp) {
      if (inp.type === 'text') {
        if (!on) {
          inp.readOnly = false;
          inp.disabled = false;
        } else if (useReadOnly) {
          inp.readOnly = true;
          inp.disabled = false;
        } else {
          inp.readOnly = true;
          inp.disabled = true;
        }
      } else {
        inp.disabled = !!on;
      }
    });
    if (type === 'build') renderBuildQuestion(i);
  }

  function isExamIntroPending() {
    return !!(D && D.isExam && SKIP_STAGE === 0 && !examStarted && !submitted);
  }

  function isFocusCardActive() {
    return !!(practiceMode === 'guided' && focusView === 'focus' && !isExamIntroPending() && flatQuestions.length > 0);
  }

  function countCheckedQuestions() {
    var c = 0;
    for (var i = 0; i < flatQuestions.length; i++) {
      if (checkedMap[flatQuestions[i].qidStr]) c++;
    }
    return c;
  }

  function updateFocusProgressBar() {
    var cur = flatQuestions[focusCursor];
    var total = flatQuestions.length;
    var checkedCnt = countCheckedQuestions();
    var pct = total ? Math.round((checkedCnt / total) * 100) : 0;
    if (cur && total > 0) {
      setText('focus-progress-text', 'Câu ' + (focusCursor + 1) + ' trên ' + total + ' · ' + cur.partLabel);
    }
    var progTrack = $('focus-progress');
    var progFill = $('focus-progress-fill');
    if (progTrack) progTrack.setAttribute('aria-valuenow', String(pct));
    if (progFill && progFill.style && typeof progFill.style.setProperty === 'function') {
      progFill.style.setProperty('--p', pct + '%');
    }
  }

  function syncFocusActionDock() {
    var dock = $('focus-action-bar');
    if (!dock) return;
    if (!isFocusCardActive() || (submitted && victoryOpen)) {
      setHiddenAndInert(dock, true);
      return;
    }
    var cur = flatQuestions[focusCursor];
    if (!cur) {
      setHiddenAndInert(dock, true);
      return;
    }
    setHiddenAndInert(dock, false);

    var isChecked = !!checkedMap[cur.qidStr];
    var graded = latestAttempt[cur.qidStr] || firstAttempt[cur.qidStr] || null;
    dock.classList.remove('is-correct', 'is-wrong');
    if (isChecked && graded) {
      dock.classList.add(graded.ok ? 'is-correct' : 'is-wrong');
    }

    var fbBox = $('focus-feedback-box');
    if (fbBox) {
      if (isChecked && graded) {
        var expectedRes = gradeOne(cur.type, cur.i);
        fbBox.innerHTML = buildFeedbackHtml(cur.type, cur.q, {
          ok: !!graded.ok,
          given: graded.given != null ? graded.given : expectedRes.given,
          expected: expectedRes.expected
        }, false, cur.qidStr);
      } else {
        fbBox.innerHTML = '';
      }
    }

    var hintBtn = $('focus-hint-btn');
    if (hintBtn) {
      var hasHint = !!(cur.q && cur.q.hint);
      hintBtn.hidden = !hasHint;
      if (hasHint) {
        var qNode = qEl(cur.type, cur.i);
        var hintBody = qNode && qNode.querySelector('[data-hint-body]');
        hintBtn.setAttribute('aria-expanded', (hintBody && !hintBody.hidden) ? 'true' : 'false');
      }
    }

    var flagBtn = $('focus-flag-btn');
    if (flagBtn) {
      var flg = flagsSet.has(cur.qidStr);
      flagBtn.classList.toggle('is-flagged', flg);
      flagBtn.setAttribute('aria-pressed', flg ? 'true' : 'false');
    }

    var skipBtn = $('focus-skip-btn');
    if (skipBtn) skipBtn.hidden = isChecked || submitted;

    var checkBtn = $('focus-check-btn');
    if (checkBtn) checkBtn.hidden = isChecked || submitted;

    var nextBtn = $('focus-next-btn');
    if (nextBtn) {
      nextBtn.hidden = !isChecked && !submitted;
      var remUnchecked = flatQuestions.filter(function (it) { return !checkedMap[it.qidStr]; }).length;
      nextBtn.textContent = (!submitted && remUnchecked === 0) ? 'Hoàn thành bài tập' : 'Tiếp tục';
    }
  }

  function focusActiveCardControl() {
    if (!isFocusCardActive() || (submitted && victoryOpen)) return;
    var cur = flatQuestions[focusCursor];
    if (!cur) return;
    if (checkedMap[cur.qidStr]) {
      var nxt = $('focus-next-btn');
      if (nxt && !nxt.hidden && typeof nxt.focus === 'function') {
        try { nxt.focus({ preventScroll: true }); } catch (e) { try { nxt.focus(); } catch (err) {} }
      }
      return;
    }
    var qNode = qEl(cur.type, cur.i);
    if (!qNode) return;
    var target = null;
    if (cur.type === 'fill' || cur.type === 'trans' || cur.type === 'review') {
      target = qNode.querySelector('input[type="text"]:not([readonly]):not([disabled])');
    } else if (cur.type === 'build') {
      target = qNode.querySelector('.build-pool .word-chip:not([disabled])') || qNode.querySelector('.build-answer .word-chip:not([disabled])');
    } else if (cur.type === 'mc') {
      target = qNode.querySelector('input[type="radio"]:checked:not([disabled])') || qNode.querySelector('input[type="radio"]:not([disabled])');
    }
    if (target && typeof target.focus === 'function') {
      setTimeout(function () {
        try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (err) {} }
      }, 0);
    }
  }

  function renderFocusVictoryCard() {
    var card = $('focus-victory-card');
    if (!card || !D) return;
    var stats = lastSubmitStats || {
      total: totalQuestions(),
      currentCorrect: totalQuestions() - lastWrong.length,
      currentPct: 100,
      firstPct: 100,
      masteryPassed: true
    };
    var totalAll = computeTotalRawQuestions();
    var extraCount = (!D.isPractice && !D.isExam && SKIP_STAGE === 0 && compactScope)
      ? Math.max(0, totalAll - stats.total)
      : 0;
    var nextDayHref = D.day < TOTAL_DAYS
      ? lessonHref(D.day + 1, ((D.day + 1) % 10 === 9) ? 'practice' : 'vocab')
      : homeHref('/today');
    var nextDayLabel = D.day < TOTAL_DAYS
      ? ('Học tiếp Ngày ' + pad2(D.day + 1) + ' →')
      : 'Về bàn học Hôm nay';

    var actionsHtml = '';
    if (lastWrong.length > 0 && SKIP_STAGE === 0) {
      actionsHtml += '<button type="button" class="btn btn-primary" data-victory-action="retry-wrong">Làm lại ' + lastWrong.length + ' câu sai</button>';
      if (stats.masteryPassed) {
        actionsHtml += '<a class="btn btn-ghost" href="' + esc(nextDayHref) + '">' + esc(nextDayLabel) + '</a>';
      }
    } else {
      actionsHtml += '<a class="btn btn-primary" href="' + esc(nextDayHref) + '">' + esc(nextDayLabel) + '</a>';
      actionsHtml += '<a class="btn btn-ghost" href="' + esc(homeHref('/today')) + '">Về trang Hôm nay</a>';
    }
    if (extraCount > 0) {
      actionsHtml += '<button type="button" class="btn btn-ghost" data-victory-action="expand-scope">Luyện thêm chuyên sâu (+' + extraCount + ' câu)</button>';
    }
    actionsHtml += '<button type="button" class="text-action" data-victory-action="view-all">Xem lại toàn bộ lời giải</button>';

    card.innerHTML =
      '<div class="victory-emblem" aria-hidden="true">' + icon('trophy', '') + '</div>' +
      '<h2 class="panel-title" id="focus-victory-title">' +
        esc(stats.masteryPassed ? ('Hoàn thành bài tập Ngày ' + pad2(D.day)) : ('Kết quả bài tập Ngày ' + pad2(D.day))) +
      '</h2>' +
      '<p class="field-hint">' +
        esc(stats.masteryPassed
          ? 'Bạn đã vượt mốc yêu cầu 70%. Tiến độ và khu vườn chuỗi học đã được cập nhật.'
          : ('Cần đạt tối thiểu ' + Math.ceil(stats.total * PASS_RATIO) + '/' + stats.total + ' câu đúng để đánh dấu hoàn thành ngày này.')) +
      '</p>' +
      '<div class="exam-breakdown">' +
        '<div class="breakdown-cell"><span>Điểm đạt</span><strong class="tabular-num">' + stats.currentCorrect + '/' + stats.total + ' (' + stats.currentPct + '%)</strong></div>' +
        '<div class="breakdown-cell"><span>Đúng ngay lần đầu</span><strong class="tabular-num">' + stats.firstPct + '%</strong></div>' +
        '<div class="breakdown-cell"><span>Combo cao nhất</span><strong class="tabular-num">×' + maxCombo + '</strong></div>' +
      '</div>' +
      '<div class="q-action-row">' + actionsHtml + '</div>';
  }

  function renderExamIntroCard() {
    var intro = $('exam-intro-card');
    if (!intro || !D || !D.isExam) return;
    var totalAll = computeTotalRawQuestions();
    var hasDualScope = totalAll > 40 && SKIP_STAGE === 0;
    setText('exam-intro-title', 'Bài kiểm tra cột mốc · Ngày ' + pad2(D.day) + ' (' + (D.cefr || '') + ')');

    var optsWrap = $('exam-scope-options');
    if (optsWrap) {
      if (hasDualScope) {
        var stdChecked = examSelectedScope !== 'full';
        optsWrap.innerHTML =
          '<label class="opt opt-tile' + (stdChecked ? ' is-selected' : '') + '">' +
            '<input type="radio" name="exam-scope-choice" value="standard"' + (stdChecked ? ' checked' : '') + '>' +
            '<span><strong>Đề chuẩn 32 câu · 25 phút</strong><br><span class="meta-text">Bao phủ trọn 5 dạng bài cốt lõi của chặng</span></span>' +
          '</label>' +
          '<label class="opt opt-tile' + (!stdChecked ? ' is-selected' : '') + '">' +
            '<input type="radio" name="exam-scope-choice" value="full"' + (!stdChecked ? ' checked' : '') + '>' +
            '<span><strong>Đề toàn phần ' + totalAll + ' câu · 40 phút</strong><br><span class="meta-text">Làm toàn bộ ngân hàng câu hỏi mở rộng</span></span>' +
          '</label>';
      } else {
        optsWrap.innerHTML =
          '<label class="opt opt-tile is-selected">' +
            '<input type="radio" name="exam-scope-choice" value="full" checked>' +
            '<span><strong>Đề chuẩn ' + totalAll + ' câu · 30 phút</strong><br><span class="meta-text">Bao phủ trọn 5 dạng bài kiểm tra cột mốc</span></span>' +
          '</label>';
      }
    }

    var targetQ = hasDualScope ? (examSelectedScope === 'full' ? totalAll : 32) : totalAll;
    var targetMins = hasDualScope ? (examSelectedScope === 'full' ? 40 : 25) : 30;
    setText('exam-intro-meta', 'Thời lượng: ' + targetMins + ' phút · Mốc đạt yêu cầu: tối thiểu ' + Math.ceil(targetQ * PASS_RATIO) + '/' + targetQ + ' câu đúng (70%).');
  }

  function syncFocusModeLayout(focusBehavior) {
    var tabPrac = $('tab-practice');
    var wb = $('practice-workbench');
    var rail = $('practice-rail');
    var topBar = $('focus-top-bar');
    var viewSeg = $('practice-view-seg');
    var introCard = $('exam-intro-card');
    var victoryCard = $('focus-victory-card');
    var dock = $('focus-action-bar');
    var bdEl = $('exam-breakdown');

    var introOpen = isExamIntroPending();
    var isGuided = (practiceMode === 'guided') && !introOpen;
    var isFocus = isFocusCardActive();
    var showVictory = !!(isFocus && submitted && victoryOpen);

    if (introCard) {
      if (introOpen) renderExamIntroCard();
      setHiddenAndInert(introCard, !introOpen);
    }

    if (tabPrac) {
      tabPrac.classList.toggle('is-focus-mode', isFocus && !showVictory);
    }
    if (wb) {
      wb.setAttribute('data-layout', practiceMode === 'exam' ? 'exam' : (focusView === 'focus' ? 'focus' : 'all'));
    }

    if (viewSeg) {
      each(viewSeg.querySelectorAll('[data-pview]'), function (b) {
        var on = b.getAttribute('data-pview') === focusView;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }

    if (topBar) {
      setHiddenAndInert(topBar, !isGuided || showVictory);
      var progText = $('focus-progress-text');
      var progTrack = $('focus-progress');
      if (progText) progText.hidden = (focusView !== 'focus');
      if (progTrack) progTrack.hidden = (focusView !== 'focus');
    }

    setHiddenAndInert(rail, introOpen || isFocus);
    if (bdEl) setHiddenAndInert(bdEl, !submitted || isFocus || introOpen);

    if (introOpen) {
      TYPES.forEach(function (t) { setHiddenAndInert($(t.block), true); });
      setHiddenAndInert(dock, true);
      setHiddenAndInert(victoryCard, true);
      return;
    }

    if (showVictory) {
      TYPES.forEach(function (t) { setHiddenAndInert($(t.block), true); });
      flatQuestions.forEach(function (it) {
        var qNode = qEl(it.type, it.i);
        if (qNode) {
          qNode.classList.remove('is-active');
          setHiddenAndInert(qNode, true);
        }
      });
      setHiddenAndInert(dock, true);
      renderFocusVictoryCard();
      setHiddenAndInert(victoryCard, false);
      if (focusBehavior === 'victory' && victoryCard) {
        var primaryCta = victoryCard.querySelector('button, a');
        if (primaryCta && typeof primaryCta.focus === 'function') {
          setTimeout(function () {
            try { primaryCta.focus({ preventScroll: true }); } catch (e) {}
          }, 0);
        }
      }
      return;
    }

    setHiddenAndInert(victoryCard, true);

    if (isFocus) {
      var cur = flatQuestions[focusCursor];
      if (!cur) return;
      focusedQ = { type: cur.type, i: cur.i, qidStr: cur.qidStr };

      TYPES.forEach(function (t) {
        var blk = $(t.block);
        if (!blk) return;
        setHiddenAndInert(blk, t.key !== cur.type);
        var titleEl = blk.querySelector('.ex-title');
        if (titleEl) titleEl.hidden = true;
      });

      flatQuestions.forEach(function (it) {
        var qNode = qEl(it.type, it.i);
        if (!qNode) return;
        var isCur = (it.idx === focusCursor);
        qNode.classList.toggle('is-active', isCur);
        setHiddenAndInert(qNode, !isCur);
        var inlineFb = qNode.querySelector('.q-feedback');
        var qTools = qNode.querySelector('.q-tools');
        var chkOne = qNode.querySelector('[data-check-one]');
        var tgHint = qNode.querySelector('[data-toggle-hint]');
        if (inlineFb) inlineFb.hidden = true;
        if (qTools) qTools.hidden = true;
        if (chkOne) chkOne.hidden = true;
        if (tgHint) tgHint.hidden = true;
      });

      updateFocusProgressBar();
      syncFocusActionDock();

      if (focusBehavior === 'question') {
        focusActiveCardControl();
      } else if (focusBehavior === 'next') {
        var nxtBtn = $('focus-next-btn');
        if (nxtBtn && !nxtBtn.hidden && typeof nxtBtn.focus === 'function') {
          setTimeout(function () {
            try { nxtBtn.focus({ preventScroll: true }); } catch (e) {}
          }, 0);
        }
      }
      return;
    }

    // All-questions view ('all' in Guided mode, or Exam mode)
    setHiddenAndInert(dock, true);
    TYPES.forEach(function (t) {
      var blk = $(t.block);
      if (!blk) return;
      setHiddenAndInert(blk, EX[t.key].length === 0);
      var titleEl = blk.querySelector('.ex-title');
      if (titleEl) titleEl.hidden = false;
    });
    flatQuestions.forEach(function (it) {
      var qNode = qEl(it.type, it.i);
      if (!qNode) return;
      qNode.classList.remove('is-active');
      setHiddenAndInert(qNode, false);
      var inlineFb = qNode.querySelector('.q-feedback');
      var qTools = qNode.querySelector('.q-tools');
      var chkOne = qNode.querySelector('[data-check-one]');
      var tgHint = qNode.querySelector('[data-toggle-hint]');
      if (inlineFb) inlineFb.hidden = false;
      if (qTools) qTools.hidden = false;
      if (chkOne) chkOne.hidden = (practiceMode !== 'guided');
      if (tgHint) tgHint.hidden = false;
    });
  }

  function toggleHintForQuestion(item) {
    if (!item) return;
    var tab = $('tab-practice');
    if (!tab) return;
    var body = tab.querySelector('[data-hint-body="' + item.qidStr + '"]');
    if (!body) return;
    body.hidden = !body.hidden;
    var inlineBtn = tab.querySelector('[data-toggle-hint="' + item.qidStr + '"]');
    if (inlineBtn) inlineBtn.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
    var dockHint = $('focus-hint-btn');
    if (dockHint) dockHint.setAttribute('aria-expanded', body.hidden ? 'false' : 'true');
  }

  function toggleFlagForQuestion(qidStr) {
    if (!qidStr) return;
    if (flagsSet.has(qidStr)) flagsSet.delete(qidStr);
    else flagsSet.add(qidStr);
    var on = flagsSet.has(qidStr);
    var tab = $('tab-practice');
    if (tab) {
      var inlineFlag = tab.querySelector('[data-flag-q="' + qidStr + '"]');
      if (inlineFlag) {
        inlineFlag.classList.toggle('is-flagged', on);
        inlineFlag.setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    syncFocusActionDock();
    renderExamPalette();
    saveDraftDebounced();
  }

  function handleFocusCheckCurrent() {
    if (!isFocusCardActive() || submitted) return;
    var cur = flatQuestions[focusCursor];
    if (!cur || checkedMap[cur.qidStr]) return;
    setBusyFlag('practice', true);
    checkSingleGuided(cur.type, cur.i);
    syncFocusModeLayout('next');
  }

  function advanceFocusCard(isSkip) {
    if (!isFocusCardActive()) return;
    var cur = flatQuestions[focusCursor];
    if (!cur) return;

    if (submitted) {
      if (focusCursor < flatQuestions.length - 1) {
        focusCursor++;
        syncFocusModeLayout('question');
      } else {
        victoryOpen = true;
        syncFocusModeLayout('victory');
      }
      return;
    }

    if (isSkip && !checkedMap[cur.qidStr]) {
      skippedQids.add(cur.qidStr);
    }

    var unchecked = flatQuestions.filter(function (it) { return !checkedMap[it.qidStr]; });
    if (!unchecked.length) {
      submitPractice();
      victoryOpen = true;
      syncFocusModeLayout('victory');
      return;
    }

    // Find next unchecked question after focusCursor that hasn't been skipped in this pass
    var nextIdx = -1;
    for (var step = 1; step <= flatQuestions.length; step++) {
      var candIdx = (focusCursor + step) % flatQuestions.length;
      var cand = flatQuestions[candIdx];
      if (!checkedMap[cand.qidStr] && !skippedQids.has(cand.qidStr)) {
        // Avoid wrapping backwards in first pass unless no forward unskipped item exists
        if (candIdx > focusCursor) {
          nextIdx = candIdx;
          break;
        }
      }
    }

    if (nextIdx === -1) {
      // Check if there is any unskipped unchecked item anywhere before focusCursor
      for (var pre = 0; pre < focusCursor; pre++) {
        if (!checkedMap[flatQuestions[pre].qidStr] && !skippedQids.has(flatQuestions[pre].qidStr)) {
          nextIdx = pre;
          break;
        }
      }
    }

    if (nextIdx === -1) {
      // Every remaining unchecked item was skipped!
      if (deferredLoopActive && isSkip && skippedQids.size >= unchecked.length) {
        if (window.confirm('Bạn còn ' + unchecked.length + ' câu bỏ qua chưa làm. Nộp bài ngay và tính các câu bỏ qua là sai?')) {
          submitPractice();
          victoryOpen = true;
          syncFocusModeLayout('victory');
          return;
        }
      }
      skippedQids.clear();
      deferredLoopActive = true;
      nextIdx = unchecked[0].idx;
      showLessonToast('Quay lại ' + unchecked.length + ' câu bạn đã tạm bỏ qua.');
    }

    focusCursor = nextIdx;
    syncFocusModeLayout('question');
  }

  function toggleOddPracticeScope(forceExpandFromVictory) {
    if (!D || D.isPractice || D.isExam || SKIP_STAGE > 0) return;
    if ((submitted || submitCount > 0) && !forceExpandFromVictory && !compactScope) return;

    var snapAnswers = collectDraftAnswers();
    var snapChecked = Object.assign({}, checkedMap);
    var snapLatest = Object.assign({}, latestAttempt);

    if (forceExpandFromVictory) {
      if (!compactScope) return;
      compactScope = false;
      submitted = false;
      victoryOpen = false;
      setBusyFlag('practice', true);
      var subBtn = $('eng-submit');
      if (subBtn) subBtn.disabled = false;
    } else {
      if (submitted) return;
      compactScope = !compactScope;
    }

    skippedQids.clear();
    deferredLoopActive = false;
    computeBalancedExercises();
    renderAllPracticeBlocks();

    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        var qidStr = questionKey(t.key, i, q);
        if (snapAnswers[qidStr]) applySavedValue(t.key, i, snapAnswers[qidStr]);
        if (practiceMode === 'guided' && snapChecked[qidStr]) {
          var res = gradeOne(t.key, i);
          checkedMap[qidStr] = true;
          latestAttempt[qidStr] = snapLatest[qidStr] || { ok: !!res.ok, given: res.given };
          showFeedback(t.key, i, res, true);
          lockQuestion(t.key, i, true);
        }
      });
    });

    var firstOpen = -1;
    for (var fi = 0; fi < flatQuestions.length; fi++) {
      if (!checkedMap[flatQuestions[fi].qidStr]) {
        firstOpen = fi;
        break;
      }
    }
    focusCursor = firstOpen >= 0 ? firstOpen : 0;

    syncOddScopeButtonLabel();
    syncPostSubmitControls();
    updatePracticeProgress();
    syncFocusModeLayout('question');
  }

  function syncOddScopeButtonLabel() {
    var scopeBtn = $('practice-scope-btn');
    if (!scopeBtn) return;
    var totalAll = computeTotalRawQuestions();
    if (D.isPractice || D.isExam || SKIP_STAGE > 0 || totalAll <= 16) {
      scopeBtn.hidden = true;
      return;
    }
    scopeBtn.hidden = false;
    var curTotal = totalQuestions();
    var extra = Math.max(0, totalAll - curTotal);
    scopeBtn.textContent = compactScope
      ? ('Luyện thêm chuyên sâu (+' + extra + ' câu)')
      : 'Thu gọn về 14 câu cốt lõi';
  }

  function syncPostSubmitControls() {
    var locked = submitted || submitCount > 0;
    var scopeBtn = $('practice-scope-btn');
    if (scopeBtn) {
      // Allow expanding from 14 -> 35 even after completing the 14 core questions!
      scopeBtn.disabled = locked && !compactScope;
    }
    var seg = $('practice-mode-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-pmode]'), function (b) {
        if (locked || (SKIP_STAGE > 0 && b.getAttribute('data-pmode') === 'guided') || (D && D.isExam && b.getAttribute('data-pmode') === 'guided')) {
          b.disabled = true;
        } else {
          b.disabled = false;
        }
      });
    }
  }

  function submitPractice() {
    var total = totalQuestions();
    if (!total) return;
    stopExamTimer();
    var timeupBanner = $('exam-timeup-banner');
    if (timeupBanner) timeupBanner.hidden = true;

    var isResubmit = submitCount > 0;
    var firstCorrect = 0;
    var currentCorrect = 0;
    var breakdown = { mc: [0, 0], fill: [0, 0], build: [0, 0], trans: [0, 0], review: [0, 0] };
    lastWrong = [];

    TYPES.forEach(function (t) {
      EX[t.key].forEach(function (q, i) {
        var qidStr = questionKey(t.key, i, q);
        var res = gradeOne(t.key, i);
        recordFirstAttemptOnce(t.key, i, res);
        latestAttempt[qidStr] = { ok: !!res.ok, given: res.given };
        checkedMap[qidStr] = true;

        var firstOk = firstAttempt[qidStr] ? !!firstAttempt[qidStr].ok : res.ok;
        var currOk = !!res.ok;
        breakdown[t.key][1]++;
        if (firstOk) firstCorrect++;
        if (currOk) {
          currentCorrect++;
          breakdown[t.key][0]++;
          if (!firstOk && !promotedMistakes[qidStr] && typeof DB.promoteMistakeFromLesson === 'function') {
            promotedMistakes[qidStr] = true;
            DB.promoteMistakeFromLesson(qidStr);
          }
        }
        if (!res.ok) lastWrong.push({ type: t.key, i: i });
        showFeedback(t.key, i, res, false);
        lockQuestion(t.key, i, true);
      });
    });

    submitted = true;
    submitCount++;
    localStepDone.practice = true;
    syncPostSubmitControls();

    var firstPct = Math.round((firstCorrect / total) * 100);
    var currentPct = Math.round((currentCorrect / total) * 100);
    var masteryPassed = (currentCorrect / total) >= PASS_RATIO;
    var skipPassed = SKIP_STAGE > 0 ? ((firstCorrect / total) >= SKIP_PASS_RATIO) : false;
    lastSubmitStats = {
      total: total,
      firstCorrect: firstCorrect,
      currentCorrect: currentCorrect,
      firstPct: firstPct,
      currentPct: currentPct,
      masteryPassed: SKIP_STAGE > 0 ? skipPassed : masteryPassed
    };

    if (SKIP_STAGE > 0) {
      DB.recordDayScore(D.day, firstCorrect, total, skipPassed, isResubmit ? { skipLog: true } : undefined);
    } else {
      DB.recordDayScore(D.day, currentCorrect, total, masteryPassed, isResubmit ? { skipLog: true } : undefined);
    }
    DB.logStudyMinutes(1, { sessionComplete: false });
    DB.clearDraft(D.day);
    setText('draft-status', 'Đã nộp bài và xóa bản nháp.');
    updateStepperCheckmarks();

    if ((!SKIP_STAGE && masteryPassed) || (SKIP_STAGE > 0 && skipPassed)) {
      try { sessionStorage.setItem('ela:celebrate', String(D.day)); } catch (e) {}
    }

    var out = $('eng-result');
    if (SKIP_STAGE > 0) {
      var skipHtml = '';
      if (skipPassed) {
        var stageVocab = Object.keys(VOCAB_BY_VID || {})
          .map(function (k) { return VOCAB_BY_VID[k]; })
          .filter(function (v) { return v && Number(v.stage) === SKIP_STAGE; });
        var skipRes = DB.markStageSkipped(SKIP_STAGE, firstCorrect, total, stageVocab.length ? stageVocab : undefined);
        if (!stageVocab.length && (!skipRes || !skipRes.seededVocab) && DATA && typeof DATA.getVocabIndex === 'function') {
          DATA.getVocabIndex().then(function (list) {
            var delayed = (list || []).filter(function (v) { return v && Number(v.stage) === SKIP_STAGE; });
            if (delayed.length && typeof DB.seedVocabForDay === 'function') {
              DB.seedVocabForDay(delayed, D.day, D.cefr, { lowPriority: true });
            }
          }).catch(function () {});
        }
        skipHtml = '<p><strong>' + firstCorrect + '/' + total + ' (' + firstPct + '%)</strong>. ' +
          '<span class="meta-success">Vượt giai đoạn ' + SKIP_STAGE + ' thành công.</span> ' +
          (skipRes && skipRes.seededVocab ? ('Đã rải ' + skipRes.seededVocab + ' từ vựng vào SRS ưu tiên thấp.') : '') + '</p>' +
          '<div class="q-action-row">' +
            '<a class="btn btn-primary btn-sm" href="' + esc(homeHref('/today')) + '">Về trang Hôm nay</a>' +
            '<a class="text-link" href="' + esc(homeHref('/roadmap')) + '">Về lộ trình sang giai đoạn tiếp theo →</a>' +
          '</div>';
      } else {
        skipHtml = '<strong>' + firstCorrect + '/' + total + ' (' + firstPct + '%)</strong>. ' +
          'Chưa đạt mốc 80% để vượt giai đoạn ' + SKIP_STAGE + ' (cần tối thiểu ' + Math.ceil(total * SKIP_PASS_RATIO) + '/' + total + ').';
      }
      if (out) {
        out.classList.toggle('is-pass', skipPassed);
        out.classList.toggle('is-fail', !skipPassed);
        out.innerHTML = skipHtml;
      }
    } else if (out) {
      out.classList.toggle('is-pass', masteryPassed);
      out.classList.toggle('is-fail', !masteryPassed);
      var scoreHeadline = (currentCorrect !== firstCorrect)
        ? ('<strong>' + currentCorrect + '/' + total + ' (' + currentPct + '% · lần thử đầu ' + firstCorrect + '/' + total + ', ' + firstPct + '%)</strong>. ')
        : ('<strong>' + currentCorrect + '/' + total + ' (' + currentPct + '%)</strong>. ');
      if (masteryPassed) {
        var nextHash = ((D.day + 1) % 10 === 9) ? 'practice' : 'vocab';
        var nextDayLinkHtml = D.day < TOTAL_DAYS
          ? ('<a class="text-link" href="' + esc(lessonHref(D.day + 1, nextHash)) + '">Học tiếp Ngày ' + pad2(D.day + 1) + ' →</a>')
          : '';
        out.innerHTML =
          '<p>' + scoreHeadline + 'Đạt yêu cầu. Ngày ' + pad2(D.day) + ' đã hoàn thành.</p>' +
          '<div class="q-action-row">' +
            '<a class="btn btn-primary btn-sm" href="' + esc(homeHref('/today')) + '">Về trang Hôm nay</a>' +
            nextDayLinkHtml +
          '</div>';
      } else {
        out.innerHTML = scoreHeadline +
          'Cần đạt tối thiểu ' + Math.ceil(total * PASS_RATIO) + '/' + total + ' để hoàn thành bài.';
      }
    }

    var bdEl = $('exam-breakdown');
    if (bdEl) {
      bdEl.hidden = isFocusCardActive();
      bdEl.innerHTML = TYPES.filter(function (t) { return breakdown[t.key][1] > 0; }).map(function (t) {
        var r = breakdown[t.key][0], tot = breakdown[t.key][1];
        var p = Math.round((r / tot) * 100);
        return '<div class="breakdown-cell"><span>' + esc(t.label) + '</span><strong>' + r + '/' + tot + ' (' + p + '%)</strong></div>';
      }).join('');
    }

    var subBtn = $('eng-submit');
    if (subBtn) subBtn.disabled = true;
    var retryBtn = $('eng-retry-wrong');
    if (retryBtn) {
      retryBtn.hidden = (lastWrong.length === 0) || (SKIP_STAGE > 0);
      retryBtn.textContent = 'Làm lại ' + lastWrong.length + ' câu sai';
    }

    setBusyFlag('practice', false);
    triggerCloudSyncSoon();

    renderScoreBadge();
    renderExamPalette();

    if (isFocusCardActive()) {
      victoryOpen = true;
      syncFocusModeLayout('victory');
    } else if (out && out.scrollIntoView) {
      out.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  function retryWrong() {
    if (!lastWrong.length) return;
    var firstWrongQid = null;
    lastWrong.forEach(function (w, idx) {
      var el = qEl(w.type, w.i);
      if (!el) return;
      var q = EX[w.type] && EX[w.type][w.i];
      if (q) {
        var qidStr = questionKey(w.type, w.i, q);
        if (idx === 0) firstWrongQid = qidStr;
        delete checkedMap[qidStr];
        delete latestAttempt[qidStr];
      }
      el.classList.remove('is-correct', 'is-wrong');
      each(el.querySelectorAll('.opt-tile, .opt'), function (lbl) {
        lbl.classList.remove('is-correct', 'is-wrong');
      });
      var fb = el.querySelector('.q-feedback');
      if (fb) { fb.innerHTML = ''; fb.className = 'q-feedback'; }
      if (w.type === 'build') buildState[w.i].chosen = [];
      else each(el.querySelectorAll('input'), function (inp) { if (inp.type === 'radio') inp.checked = false; else inp.value = ''; });
      lockQuestion(w.type, w.i, false);
    });
    var first = qEl(lastWrong[0].type, lastWrong[0].i);
    lastWrong = [];
    submitted = false;
    victoryOpen = false;
    skippedQids.clear();
    deferredLoopActive = false;
    comboCount = 0;
    renderComboStatus();
    setBusyFlag('practice', true);
    var subBtn = $('eng-submit');
    if (subBtn) subBtn.disabled = false;
    var retryBtn = $('eng-retry-wrong');
    if (retryBtn) retryBtn.hidden = true;
    if (firstWrongQid) {
      for (var fi = 0; fi < flatQuestions.length; fi++) {
        if (flatQuestions[fi].qidStr === firstWrongQid) {
          focusCursor = fi;
          break;
        }
      }
    }
    syncPostSubmitControls();
    updatePracticeProgress();
    syncFocusModeLayout('question');
    if (!isFocusCardActive() && first && first.scrollIntoView) {
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /* ---------- Practice Mode, Scope & Countdown Timer ---------- */
  function stopExamTimer() {
    timerRunning = false;
    clearInterval(timerInterval);
    timerInterval = null;
    var btn = $('exam-timer-toggle');
    if (btn) btn.textContent = 'Bật giờ';
  }

  function toggleExamTimer() {
    var disp = $('exam-timer-display');
    var btn = $('exam-timer-toggle');
    var wrap = $('exam-timer-wrap');
    if (timerRunning) { stopExamTimer(); return; }
    if (timerSecondsLeft <= 0) {
      var resetMins = (D && Number(D.estimatedMinutes) > 0) ? Math.round(Number(D.estimatedMinutes)) : 35;
      timerSecondsLeft = Math.max(5, Math.min(180, resetMins)) * 60;
      if (disp) disp.textContent = formatMmSs(timerSecondsLeft);
    }
    if (wrap) wrap.classList.remove('is-expired');
    var timeupBanner = $('exam-timeup-banner');
    if (timeupBanner) timeupBanner.hidden = true;
    timerRunning = true;
    if (btn) btn.textContent = 'Tạm dừng';
    timerInterval = setInterval(function () {
      if (timerSecondsLeft <= 1) {
        timerSecondsLeft = 0;
        stopExamTimer();
        if (disp) disp.textContent = '00:00';
        if (wrap) wrap.classList.add('is-expired');
        var banner = $('exam-timeup-banner');
        if (banner && !submitted) {
          banner.hidden = false;
          if (banner.scrollIntoView) banner.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        return;
      }
      timerSecondsLeft--;
      if (disp) disp.textContent = formatMmSs(timerSecondsLeft);
    }, 1000);
  }

  function syncPracticeModeUI() {
    var seg = $('practice-mode-seg');
    if (seg) {
      each(seg.querySelectorAll('[data-pmode]'), function (b) {
        var on = b.getAttribute('data-pmode') === practiceMode;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        if ((SKIP_STAGE > 0 || (D && D.isExam)) && b.getAttribute('data-pmode') === 'guided') {
          b.disabled = true;
        }
      });
    }
    if (practiceMode === 'exam') {
      focusView = 'all';
    }
    var timerWrap = $('exam-timer-wrap');
    if (timerWrap) timerWrap.hidden = (practiceMode !== 'exam');
    renderComboStatus();
    syncCheatSheetAvailability();
    syncPostSubmitControls();
  }

  function initStep4Practice() {
    TYPES.forEach(function (t) {
      var list = D.exercises && D.exercises[t.field];
      ALL_EX[t.key] = Array.isArray(list) ? list : [];
    });

    var totalAll = computeTotalRawQuestions();
    practiceMode = (D.isExam || SKIP_STAGE > 0) ? 'exam' : 'guided';
    focusView = (practiceMode === 'guided') ? 'focus' : 'all';
    focusCursor = 0;
    skippedQids.clear();
    deferredLoopActive = false;
    victoryOpen = false;
    comboCount = 0;
    maxCombo = 0;
    lastSubmitStats = null;
    examStarted = !(D.isExam && SKIP_STAGE === 0);
    examSelectedScope = (D.isExam && totalAll > 40 && SKIP_STAGE === 0) ? 'standard' : 'full';

    if (D.isExam && SKIP_STAGE === 0) {
      compactScope = (totalAll > 40);
      var initExamMins = totalAll > 40 ? 25 : 30;
      timerSecondsLeft = initExamMins * 60;
    } else {
      compactScope = (!D.isPractice && !D.isExam && SKIP_STAGE === 0 && totalAll > 16);
      var estMins = (D && Number(D.estimatedMinutes) > 0) ? Math.round(Number(D.estimatedMinutes)) : 35;
      timerSecondsLeft = Math.max(5, Math.min(180, estMins)) * 60;
    }
    var timerDisp = $('exam-timer-display');
    if (timerDisp) timerDisp.textContent = formatMmSs(timerSecondsLeft);

    if (SKIP_STAGE > 0) {
      var skipBanner = $('skip-challenge-banner');
      if (skipBanner) skipBanner.hidden = false;
      setText('skip-challenge-title', 'Kiểm tra vượt giai đoạn ' + SKIP_STAGE + ' · Đạt từ 80% để đánh dấu đã vượt');
    }

    computeBalancedExercises();
    syncOddScopeButtonLabel();
    syncPracticeModeUI();
    renderAllPracticeBlocks();
    restoreDraftIfPresent();
    syncOddScopeButtonLabel();

    var scopeBtn = $('practice-scope-btn');
    if (scopeBtn) {
      scopeBtn.addEventListener('click', function () {
        toggleOddPracticeScope(false);
      });
    }

    var viewSeg = $('practice-view-seg');
    if (viewSeg) {
      viewSeg.addEventListener('click', function (ev) {
        var b = closest(ev.target, '[data-pview]');
        if (!b || practiceMode !== 'guided') return;
        var nextView = b.getAttribute('data-pview') === 'all' ? 'all' : 'focus';
        if (nextView === focusView) return;
        focusView = nextView;
        if (focusView === 'focus' && submitted) victoryOpen = false;
        syncFocusModeLayout(focusView === 'focus' ? 'question' : '');
      });
    }

    var introOpts = $('exam-scope-options');
    if (introOpts) {
      introOpts.addEventListener('change', function (ev) {
        if (!ev.target || ev.target.name !== 'exam-scope-choice') return;
        examSelectedScope = ev.target.value === 'full' ? 'full' : 'standard';
        renderExamIntroCard();
      });
    }

    var examStartBtn = $('exam-start-btn');
    if (examStartBtn) {
      examStartBtn.addEventListener('click', function () {
        if (!D || !D.isExam || examStarted) return;
        var rawTotal = computeTotalRawQuestions();
        examStarted = true;
        compactScope = (rawTotal > 40 && examSelectedScope === 'standard');
        var mins = rawTotal > 40 ? (compactScope ? 25 : 40) : 30;
        timerSecondsLeft = mins * 60;
        var disp = $('exam-timer-display');
        if (disp) disp.textContent = formatMmSs(timerSecondsLeft);
        computeBalancedExercises();
        renderAllPracticeBlocks();
        syncFocusModeLayout();
        if (!timerRunning) toggleExamTimer();
      });
    }

    var focusHintBtn = $('focus-hint-btn');
    if (focusHintBtn) {
      focusHintBtn.addEventListener('click', function () {
        if (!isFocusCardActive()) return;
        toggleHintForQuestion(flatQuestions[focusCursor]);
      });
    }

    var focusFlagBtn = $('focus-flag-btn');
    if (focusFlagBtn) {
      focusFlagBtn.addEventListener('click', function () {
        if (!isFocusCardActive()) return;
        var cur = flatQuestions[focusCursor];
        if (cur) toggleFlagForQuestion(cur.qidStr);
      });
    }

    var focusSkipBtn = $('focus-skip-btn');
    if (focusSkipBtn) {
      focusSkipBtn.addEventListener('click', function () {
        advanceFocusCard(true);
      });
    }

    var focusCheckBtn = $('focus-check-btn');
    if (focusCheckBtn) {
      focusCheckBtn.addEventListener('click', function () {
        handleFocusCheckCurrent();
      });
    }

    var focusNextBtn = $('focus-next-btn');
    if (focusNextBtn) {
      focusNextBtn.addEventListener('click', function () {
        advanceFocusCard(false);
      });
    }

    var victoryCardEl = $('focus-victory-card');
    if (victoryCardEl) {
      victoryCardEl.addEventListener('click', function (ev) {
        var actBtn = closest(ev.target, '[data-victory-action]');
        if (!actBtn) return;
        var act = actBtn.getAttribute('data-victory-action');
        if (act === 'retry-wrong') {
          retryWrong();
        } else if (act === 'expand-scope') {
          toggleOddPracticeScope(true);
        } else if (act === 'view-all') {
          victoryOpen = false;
          focusView = 'all';
          syncFocusModeLayout();
        }
      });
    }

    var modeSeg = $('practice-mode-seg');
    if (modeSeg) {
      modeSeg.addEventListener('click', function (ev) {
        if (submitted || submitCount > 0) return;
        var b = closest(ev.target, '[data-pmode]');
        if (!b || b.disabled) return;
        var nextMode = b.getAttribute('data-pmode');
        if (nextMode === practiceMode) return;
        var snap = collectDraftAnswers();
        practiceMode = nextMode;
        focusView = (practiceMode === 'guided') ? 'focus' : 'all';
        syncPracticeModeUI();
        renderAllPracticeBlocks();
        TYPES.forEach(function (t) {
          EX[t.key].forEach(function (q, i) {
            var qidStr = questionKey(t.key, i, q);
            if (snap[qidStr]) applySavedValue(t.key, i, snap[qidStr]);
            if (practiceMode === 'guided' && checkedMap[qidStr]) {
              var res = gradeOne(t.key, i);
              showFeedback(t.key, i, res, true);
              lockQuestion(t.key, i, true);
            }
          });
        });
        updatePracticeProgress();
        syncFocusModeLayout();
        saveDraftDebounced();
      });
    }

    var timerBtn = $('exam-timer-toggle');
    if (timerBtn) timerBtn.addEventListener('click', toggleExamTimer);

    var timeupSubmit = $('exam-timeup-submit-btn');
    if (timeupSubmit) {
      timeupSubmit.addEventListener('click', function () {
        if (!submitted) submitPractice();
      });
    }
    var timeupDismiss = $('exam-timeup-dismiss-btn');
    if (timeupDismiss) {
      timeupDismiss.addEventListener('click', function () {
        var b = $('exam-timeup-banner');
        if (b) b.hidden = true;
      });
    }

    var tab = $('tab-practice');
    if (tab) {
      tab.addEventListener('focusin', function (ev) {
        var qi = closest(ev.target, '.q-item');
        if (qi) {
          focusedQ = {
            type: qi.getAttribute('data-type'),
            i: parseInt(qi.getAttribute('data-i'), 10),
            qidStr: qi.getAttribute('data-qid')
          };
        }
      });

      tab.addEventListener('input', function () {
        if (!submitted) setBusyFlag('practice', true);
        updatePracticeProgress();
        saveDraftDebounced();
      });

      tab.addEventListener('change', function (ev) {
        if (ev.target && ev.target.name === 'exam-scope-choice') return;
        if (!submitted) setBusyFlag('practice', true);
        updatePracticeProgress();
        saveDraftDebounced();
      });

      tab.addEventListener('click', function (ev) {
        var qi = closest(ev.target, '.q-item');
        if (qi) {
          focusedQ = {
            type: qi.getAttribute('data-type'),
            i: parseInt(qi.getAttribute('data-i'), 10),
            qidStr: qi.getAttribute('data-qid')
          };
        }

        var jump = closest(ev.target, '[data-jump-q]');
        if (jump) {
          var targetId = jump.getAttribute('data-jump-q');
          var targetEl = $(targetId);
          if (isFocusCardActive() && targetEl) {
            var qidJump = targetEl.getAttribute('data-qid');
            for (var fi = 0; fi < flatQuestions.length; fi++) {
              if (flatQuestions[fi].qidStr === qidJump) {
                focusCursor = fi;
                victoryOpen = false;
                syncFocusModeLayout('question');
                break;
              }
            }
          } else if (targetEl && targetEl.scrollIntoView) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          }
          return;
        }

        var flagBtn = closest(ev.target, '[data-flag-q]');
        if (flagBtn) {
          toggleFlagForQuestion(flagBtn.getAttribute('data-flag-q'));
          return;
        }

        var hintBtn = closest(ev.target, '[data-toggle-hint]');
        if (hintBtn) {
          var hq = hintBtn.getAttribute('data-toggle-hint');
          var foundItem = flatQuestions.find(function (it) { return it.qidStr === hq; });
          if (foundItem) toggleHintForQuestion(foundItem);
          return;
        }

        var chkOne = closest(ev.target, '[data-check-one]');
        if (chkOne) {
          var p = chkOne.getAttribute('data-check-one').split(':');
          checkSingleGuided(p[0], parseInt(p[1], 10));
          return;
        }

        var bReset = closest(ev.target, '[data-build-reset]');
        if (bReset) {
          if (submitted) return;
          var rIdx = parseInt(bReset.getAttribute('data-build-reset'), 10);
          var rq = EX.build[rIdx];
          var rQid = rq ? questionKey('build', rIdx, rq) : '';
          if (!Number.isNaN(rIdx) && buildState[rIdx] && !(practiceMode === 'guided' && checkedMap[rQid])) {
            buildState[rIdx].chosen = [];
            renderBuildQuestion(rIdx);
            updatePracticeProgress();
            saveDraftDebounced();
          }
          return;
        }

        var add = closest(ev.target, '[data-build-add]');
        var rem = closest(ev.target, '[data-build-remove]');
        var chip = add || rem;
        if (chip && qi) {
          var idx = parseInt(qi.getAttribute('data-i'), 10);
          var bq = EX.build[idx];
          var bQid = bq ? questionKey('build', idx, bq) : '';
          if (submitted || (practiceMode === 'guided' && checkedMap[bQid])) return;
          setBusyFlag('practice', true);
          var st = buildState[idx];
          if (add) st.chosen.push(parseInt(add.getAttribute('data-build-add'), 10));
          else {
            var id = parseInt(rem.getAttribute('data-build-remove'), 10);
            var pos = st.chosen.indexOf(id);
            if (pos !== -1) st.chosen.splice(pos, 1);
          }
          renderBuildQuestion(idx);
          updatePracticeProgress();
          saveDraftDebounced();
          // Opus P0-10: When final chip is placed in Focus Mode, hand focus cleanly to Check button
          if (add && isFocusCardActive() && st.chosen.length === st.words.length) {
            var chkBtn = $('focus-check-btn');
            if (chkBtn && !chkBtn.hidden && typeof chkBtn.focus === 'function') {
              setTimeout(function () {
                try { chkBtn.focus({ preventScroll: true }); } catch (e) {}
              }, 0);
            }
          }
        }
      });
    }

    document.addEventListener('keydown', function (ev) {
      if (activeTab !== 'practice' || ev.defaultPrevented || ev.ctrlKey || ev.metaKey) return;
      if (isMediaDialogOpen() || isExamIntroPending()) return;
      var csModal = $('cheat-sheet-modal');
      if (csModal && !csModal.hidden) return;
      var moreMenu = $('lesson-more-menu');
      if (moreMenu && !moreMenu.hidden) return;

      var t = ev.target;
      var tag = t && t.tagName ? t.tagName.toLowerCase() : '';
      var activeItem = isFocusCardActive()
        ? flatQuestions[focusCursor]
        : (focusedQ ? flatQuestions.find(function (it) { return it.qidStr === focusedQ.qidStr; }) : null);

      // Alt+H toggles hint anywhere (even inside text inputs)
      if (ev.altKey && (ev.key === 'h' || ev.key === 'H')) {
        if (activeItem && activeItem.q && activeItem.q.hint) {
          ev.preventDefault();
          toggleHintForQuestion(activeItem);
        }
        return;
      }
      if (ev.altKey) return;

      // Opus P0-10 STRICT GUARD: Never intercept Enter when focus is inside a button, link, or summary
      if (ev.key === 'Enter' && closest(t, 'button, a, summary')) {
        return;
      }

      if (ev.key === 'Enter' && practiceMode === 'guided' && activeItem && !(submitted && victoryOpen)) {
        if (checkedMap[activeItem.qidStr]) {
          if (isFocusCardActive()) {
            ev.preventDefault();
            advanceFocusCard(false);
          }
          return;
        }
        if (!submitted) {
          var qNodeEnter = qEl(activeItem.type, activeItem.i);
          if (tag === 'input' && t.type === 'text' && qNodeEnter) {
            var allTextInps = Array.prototype.slice.call(qNodeEnter.querySelectorAll('input[type="text"]'));
            var curInpIdx = allTextInps.indexOf(t);
            if (curInpIdx !== -1 && curInpIdx < allTextInps.length - 1 && !allTextInps[curInpIdx + 1].value.trim()) {
              ev.preventDefault();
              try { allTextInps[curInpIdx + 1].focus(); } catch (e) {}
              return;
            }
          }
          ev.preventDefault();
          if (isFocusCardActive()) {
            handleFocusCheckCurrent();
          } else {
            checkSingleGuided(activeItem.type, activeItem.i);
          }
          return;
        }
      }

      var isTextField = (tag === 'input' && t.type !== 'radio' && t.type !== 'checkbox') ||
        tag === 'textarea' || tag === 'select' || (t && t.isContentEditable);
      if (isTextField) return;
      if (!activeItem) return;

      var qItem = qEl(activeItem.type, activeItem.i);
      if (!qItem) return;

      if (/^[1-4]$/.test(ev.key) && activeItem.type === 'mc' && !checkedMap[activeItem.qidStr] && !submitted) {
        var rads = qItem.querySelectorAll('input[type="radio"]');
        var rIdx = parseInt(ev.key, 10) - 1;
        if (rads[rIdx] && !rads[rIdx].disabled) {
          ev.preventDefault();
          rads[rIdx].checked = true;
          updatePracticeProgress();
          saveDraftDebounced();
        }
        return;
      }

      if (ev.key === 'h' || ev.key === 'H') {
        if (activeItem.q && activeItem.q.hint) {
          ev.preventDefault();
          toggleHintForQuestion(activeItem);
        }
        return;
      }

      if (isFocusCardActive() && !(submitted && victoryOpen) && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
        if (closest(t, '[role="tablist"], .segmented') || (tag === 'input' && t.type === 'radio')) return;
        ev.preventDefault();
        if (ev.key === 'ArrowLeft') {
          if (focusCursor > 0) {
            focusCursor--;
            syncFocusModeLayout('question');
          }
        } else if (focusCursor < flatQuestions.length - 1) {
          focusCursor++;
          syncFocusModeLayout('question');
        } else if (submitted) {
          victoryOpen = true;
          syncFocusModeLayout('victory');
        }
      }
    });

    var submitBtn = $('eng-submit');
    if (submitBtn) {
      submitBtn.addEventListener('click', function () {
        if (submitted) return;
        var total = totalQuestions(), ans = countAnswered();
        if (ans < total && !window.confirm('Bạn mới trả lời ' + ans + ' trên ' + total + ' câu. Câu bỏ trống sẽ tính là sai. Nộp bài ngay?')) return;
        submitPractice();
      });
    }
    var retryBtn = $('eng-retry-wrong');
    if (retryBtn) retryBtn.addEventListener('click', retryWrong);
  }

  /* ---------- Bottom Prev / Home / Next Nav ---------- */
  function renderBottomNav() {
    var nav = $('lesson-nav');
    if (!nav || !D || !INDEX) return;
    var days = INDEX.days || [];
    var prevD = days.find(function (x) { return x.day === D.day - 1; });
    var nextD = days.find(function (x) { return x.day === D.day + 1; });

    function linkHtml(cls, href, label, title) {
      return '<a class="nav-link ' + cls + '" href="' + esc(href) + '">' +
        '<span class="nav-day">' + esc(label) + '</span>' +
        '<span class="nav-title">' + esc(title) + '</span></a>';
    }

    var prevHash = (prevD && prevD.isExam) ? 'practice' : '';
    var nextHash = (nextD && nextD.isExam) ? 'practice' : '';

    nav.innerHTML =
      (prevD ? linkHtml('nav-prev', lessonHref(prevD.day, prevHash), '← Ngày ' + pad2(prevD.day), prevD.titleShort || prevD.title) : linkHtml('nav-prev', homeHref('/today'), '← Hôm nay', 'Về bàn học')) +
      linkHtml('nav-home', homeHref('/roadmap'), 'Lộ trình', '180 ngày A1 đến B2') +
      (nextD ? linkHtml('nav-next', lessonHref(nextD.day, nextHash), 'Ngày ' + pad2(nextD.day) + ' →', nextD.titleShort || nextD.title) : linkHtml('nav-next', homeHref('/profile'), 'Hoàn thành →', 'Xem thống kê'));
  }

  /* ---------- Mobile Keyboard Viewport Guard ---------- */
  function initMobileKeyboardGuard() {
    document.addEventListener('focusin', function (ev) {
      var tag = ev.target && ev.target.tagName ? ev.target.tagName.toLowerCase() : '';
      if ((tag === 'input' && ev.target.type !== 'radio' && ev.target.type !== 'checkbox') || tag === 'textarea') {
        document.body.classList.add('is-input-focused');
      }
    });
    document.addEventListener('focusout', function () {
      setTimeout(function () {
        var el = document.activeElement;
        var tag = el && el.tagName ? el.tagName.toLowerCase() : '';
        if (tag !== 'input' && tag !== 'textarea') {
          document.body.classList.remove('is-input-focused');
        }
      }, 60);
    });
  }

  /* ---------- Bootstrap ---------- */
  function init() {
    initScrolledHeader();
    initTheme();
    initServiceWorker();
    initDbStatusBanner();
    initHeaderTools();
    initMediaDialogEvents();
    initMobileKeyboardGuard();

    var params = parseParams();
    SKIP_STAGE = params.skipStage;
    var estStage = SKIP_STAGE || ((DB && typeof DB.stageForDay === 'function') ? DB.stageForDay(params.day) : 1);
    stampStageOnDom(estStage);

    Promise.all([DATA.getIndex(), DB.ready]).then(function (pair) {
      INDEX = pair[0];
      TOTAL_DAYS = (INDEX && INDEX.days && INDEX.days.length) || 180;
      if (params.day > TOTAL_DAYS) params.day = 1;

      if (INDEX && INDEX.qidRevisions && DB && typeof DB.reconcileQidRevisions === 'function') {
        try { DB.reconcileQidRevisions(INDEX.qidRevisions); } catch (e) {}
      }

      applyTheme(DB.getTheme());
      applyFontSize(DB.getSetting('fontSize'));
      mediaPrefs = loadMediaPrefs();
      var cs = getCloudSync();
      if (cs && typeof cs.pullOnStartup === 'function') {
        try { cs.pullOnStartup(); } catch (e) {}
      }

      return Promise.all([
        DATA.getDay(params.day),
        DATA.getVocabIndex().catch(function () { return []; }),
        loadCustomMediaMap()
      ]);
    }).then(function (triple) {
      D = triple[0];
      var vocabIdx = triple[1] || [];
      vocabIdx.forEach(function (v) {
        if (!v) return;
        if (v.vid) VOCAB_BY_VID[v.vid] = v;
        var wk = vocabKey(v.en);
        if (wk && !VOCAB_BY_WORD[wk]) VOCAB_BY_WORD[wk] = v;
      });

      var resolvedStage = SKIP_STAGE || Number(D.stage) || ((DB && typeof DB.stageForDay === 'function') ? DB.stageForDay(D.day) : 1);
      stampStageOnDom(resolvedStage);

      if (D && D.qidRev && typeof D.qidRev === 'object' && DB && typeof DB.reconcileQidRevisions === 'function') {
        try { DB.reconcileQidRevisions(D.qidRev); } catch (e) {}
      }
      if (D && DB && typeof DB.hydrateMistakesFromDayData === 'function') {
        try { DB.hydrateMistakesFromDayData(D); } catch (e) {}
      }

      isDebriefEvenDay = false;
      if (D && D.isPractice) {
        var revDayNum = Number(D.reviewOfDay) || Math.max(1, D.day - 1);
        var priorMeta = (INDEX && Array.isArray(INDEX.days))
          ? INDEX.days.find(function (x) { return x.day === revDayNum; })
          : null;
        isDebriefEvenDay = priorMeta ? !!priorMeta.isExam : (revDayNum % 10 === 9);
      }

      var statusBox = $('lesson-status-box');
      if (statusBox) statusBox.hidden = true;
      var tabsEl = $('lesson-tabs');
      if (tabsEl) tabsEl.hidden = false;
      var sheetEl = $('lesson-sheet');
      if (sheetEl) sheetEl.hidden = false;

      DB.setLastDay(D.day);
      HAS_DIALOGUE = !!(D.dialogue && Array.isArray(D.dialogue.lines) && D.dialogue.lines.length);

      renderHeader();
      initOddWarmup();
      initStep1Vocab();
      initStep2Grammar();
      initStep3Dialogue();
      initStep4Practice();
      initStepper();
      renderBottomNav();
      startStudyTimer();

      DATA.prefetchDayMedia(D.day);

      DB.subscribe(function () {
        applyTheme(DB.getTheme());
        applyFontSize(DB.getSetting('fontSize'));
        mediaPrefs = loadMediaPrefs();
        syncSpeedButtons();
        renderScoreBadge();
        renderDayBookmark();
        updateMasteredCounter();
        updateStepperCheckmarks();
      });
    }).catch(function (err) {
      var statusBox = $('lesson-status-box');
      if (statusBox) {
        statusBox.hidden = false;
        statusBox.classList.add('notice-error');
        statusBox.innerHTML = 'Không thể tải bài học: ' + esc((err && err.message) || 'Lỗi mạng hoặc chưa lưu offline.') +
          ' <a class="text-link" href="' + esc(homeHref('/roadmap')) + '">Về lộ trình →</a>';
      }
    });

    window.addEventListener('pagehide', function () {
      if (deckSwipeCtrl && typeof deckSwipeCtrl.destroy === 'function') { deckSwipeCtrl.destroy(); deckSwipeCtrl = null; }
      if (warmupSwipeCtrl && typeof warmupSwipeCtrl.destroy === 'function') { warmupSwipeCtrl.destroy(); warmupSwipeCtrl = null; }
      if (evenSwipeCtrl && typeof evenSwipeCtrl.destroy === 'function') { evenSwipeCtrl.destroy(); evenSwipeCtrl = null; }
      stopDialogue();
      stopExamTimer();
      flushStudyTime(true);
      busyFlags.warmup = false;
      busyFlags.evenSrs = false;
      busyFlags.practice = false;
      updateCloudSessionBusy();
      if (RECORDER) RECORDER.cleanup();
      if (recLastCleanup) { try { recLastCleanup(); } catch (e) {} }
    });

    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') {
        stopDialogue();
        flushStudyTime(true);
        DB.syncOnHidden(TOTAL_DAYS);
      }
    });
  }

  window.EngLesson = {
    normalizeAnswer: DB.normalizeAnswer,
    textMatches: DB.textMatches,
    sentenceWithInput: sentenceWithInput,
    countBlanks: countBlanks,
    sanitizeCurriculumHtml: DB.sanitizeCurriculumHtml
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
